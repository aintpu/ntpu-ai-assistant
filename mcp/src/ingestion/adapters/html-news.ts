import { CENTER_SITES } from "./centers";
import { IngestionError } from "../../shared/errors";
import { AnnouncementSchema } from "../../shared/schemas";
import { personalDataReason } from "../personal-data";
import type { HtmlNewsConfig, SourceDefinition } from "../types";
import { bodyText, clean, HTML_SITES, taiwanDateToIso, type HtmlSite, type ListItem } from "./html-sites";
import type { Adapter, AdapterRecord, KnownRecord, Step, StepOutcome } from "./types";
import { decodeUtf8 } from "./types";

const SITES = { ...HTML_SITES, ...CENTER_SITES };

/** 列表最多翻幾頁（語言中心目前約 73 頁）。 */
const MAX_LIST_PAGES = 200;
/**
 * 列表與資料庫的標題或日期不一致、但內文在這段時間內才驗證過，就先不重抓。
 * 有些網站的列表標題本來就和內文標題不同（例如犯罪所、不動產系），沒有這個間隔會每輪都重抓、
 * 永遠抓不完。要短於 MIN_SOURCE_INTERVAL_SECONDS（每日執行時一定已過，真的變更不會多等一天），
 * 並長於 REVERIFY_WRITE_INTERVAL_SECONDS（重抓後才會更新 verified_at）。
 */
export const LIST_MISMATCH_COOLDOWN_SECONDS = 19 * 3600;

function stripEllipsis(title: string): string {
  return title.replace(/(\.{3}|…)$/, "").trim();
}

/** 列表上的標題或日期跟資料庫不一致：官網可能改過，也可能列表標題本來就和內文不同。 */
function changedOnList(item: ListItem, known: KnownRecord): boolean {
  if (known.title !== null && !known.title.includes(stripEllipsis(item.title))) return true;
  if (item.date && known.publishedAt !== null && taiwanDateToIso(item.date) !== known.publishedAt) return true;
  return false;
}

interface Candidate {
  item: ListItem;
  rank: number;
  verifiedAt: string;
}

/** 依優先順序挑出這次要抓內文的公告：新的 → 列表有變動的 → 最久沒驗證的。 */
export function selectDetails(
  items: ListItem[],
  known: Map<string, KnownRecord>,
  config: HtmlNewsConfig,
  nowIso: string,
  reverifyBefore?: string,
): { chosen: ListItem[]; deferred: number } {
  // 一般情況：超過 reverifyAfterSeconds 沒驗證的才重抓。指定 reverifyBefore 時，
  // 在那之前驗證過的也重抓；分批執行時，已重新驗證過的不會再被挑到，留到下一次的數量會逐次減少。
  const normal = Date.parse(nowIso) - config.reverifyAfterSeconds * 1000;
  const forced = reverifyBefore ? Date.parse(reverifyBefore) : Number.NEGATIVE_INFINITY;
  const staleBefore = Math.max(normal, Number.isNaN(forced) ? Number.NEGATIVE_INFINITY : forced);
  const mismatchBefore = Date.parse(nowIso) - LIST_MISMATCH_COOLDOWN_SECONDS * 1000;
  const candidates: Candidate[] = [];
  for (const item of items) {
    const k = known.get(item.id);
    if (!k) candidates.push({ item, rank: 0, verifiedAt: "" });
    else if (changedOnList(item, k) && Date.parse(k.verifiedAt) < mismatchBefore) candidates.push({ item, rank: 1, verifiedAt: k.verifiedAt });
    else if (Date.parse(k.verifiedAt) < staleBefore) candidates.push({ item, rank: 2, verifiedAt: k.verifiedAt });
  }
  candidates.sort((a, b) => a.rank - b.rank || a.verifiedAt.localeCompare(b.verifiedAt));
  const chosen = candidates.slice(0, config.maxDetailsPerRun).map((c) => c.item);
  return { chosen, deferred: candidates.length - chosen.length };
}

function detailStep(source: SourceDefinition, site: HtmlSite, config: HtmlNewsConfig, item: ListItem): Step {
  return {
    request: site.detailRequest(item.id, item),
    fatal: false,
    async handle(bytes): Promise<StepOutcome> {
      const outcome: StepOutcome = { parsed: 1, records: [], rejected: [], skipped: 0 };
      let detail: ReturnType<HtmlSite["parseDetail"]>;
      try {
        detail = site.parseDetail(decodeUtf8(bytes), item.id);
      } catch (err) {
        // 單一則的版面解不開（例如金融系 #2373 從 Cloudflare 抓到的頁面沒有 div.main）：記入隔離區，
        // 依 reverifyAfterSeconds 才再試，不讓同一則每輪都讓整個來源 partial。仍計入解析器漂移判斷：
        // 整站改版時多數內文都會失敗，照樣中止並告警。
        if (!(err instanceof IngestionError) || err.code !== "PARSER_DRIFT") throw err;
        outcome.rejected.push({ id: item.id, reason: `unparseable detail: ${err.message}`.slice(0, 200), countsTowardDrift: true });
        return outcome;
      }
      const text = bodyText(detail.bodyHtml);
      if (!detail.title && !item.title) {
        // 已刪除或不存在的編號（商學院依流水號補齊時會遇到）：記入隔離區，不算解析錯誤，之後不再重抓
        outcome.rejected.push({ id: item.id, reason: "not found (blank page)", countsTowardDrift: false });
        return outcome;
      }
      const guard = config.personalDataGuard;
      const privacy = guard === "off" ? null : personalDataReason(detail.title, text, guard);
      if (privacy) {
        outcome.rejected.push({ id: item.id, reason: privacy, countsTowardDrift: false });
        return outcome;
      }
      const candidate = {
        id: item.id,
        unit: source.sourceUnit,
        title: detail.title || item.title,
        publishedAt: taiwanDateToIso(detail.date || item.date),
        bodyText: text,
        attachments: [...detail.attachments, ...(item.attachments ?? [])].sort((a, b) =>
          a.url === b.url ? a.name.localeCompare(b.name) : a.url < b.url ? -1 : 1,
        ),
        sourceUrl: site.detailUrl(item.id, item),
      };
      const parsed = AnnouncementSchema.safeParse(candidate);
      if (!parsed.success) {
        const fields = parsed.error.issues.map((i) => i.path.join(".") || "(root)").join(", ");
        outcome.rejected.push({ id: item.id, reason: `invalid: ${fields}`, countsTowardDrift: true });
        return outcome;
      }
      const a = parsed.data;
      const record: AdapterRecord = {
        id: a.id,
        payload: a,
        title: a.title,
        searchText: [a.title, a.bodyText, ...a.attachments.map((f) => f.name)].join("\n"),
        sourceUrl: a.sourceUrl,
        publishedAt: a.publishedAt,
      };
      outcome.records.push(record);
      return outcome;
    },
  };
}

/**
 * 伺服器端產生 HTML 的公告網站（圖書館、語言中心）。
 * 每次執行都翻完整個列表（有 maxAgeDays 時只翻到期限為止；判斷哪些公告還在），再依優先順序抓有限數量的內文，
 * 其餘留到下一次；沒有變動的公告不重抓，只記為「仍在官網上」。
 */
export const htmlNewsAdapter: Adapter = {
  start(source) {
    if (source.adapter.kind !== "html-news") throw new IngestionError("INTERNAL_ERROR", "wrong adapter");
    const config = source.adapter;
    const site = SITES[config.site];
    const listed = new Map<string, ListItem>();

    const listCount = site.listCount ?? 1;
    const isOld = (item: ListItem, since: string | undefined) => {
      const at = since && item.date ? taiwanDateToIso(item.date) : "";
      return at !== "" && at < since!;
    };
    // 多個分類列表：一個翻完再翻下一個，全部走完才決定要抓哪些內文
    const listStep = (page: number, listIndex = 0): Step => ({
      request: site.listRequest(page, listIndex),
      fatal: true,
      async handle(bytes, ctx): Promise<StepOutcome> {
        const list = site.parseList(decodeUtf8(bytes), page);
        if (page === 1 && listIndex === 0 && list.items.length === 0 && (await ctx.activeCount()) > 0) {
          throw new IngestionError("PARSER_DRIFT", "list returned zero items but canonical data exists");
        }
        for (const item of list.items) if (!listed.has(item.id)) listed.set(item.id, item);
        const outcome: StepOutcome = {
          parsed: list.items.length + list.external,
          records: [],
          rejected: [],
          skipped: list.external,
          seenIds: list.items.map((i) => i.id),
        };
        const since =
          config.maxAgeDays === undefined ? undefined : new Date(Date.parse(ctx.nowIso) - config.maxAgeDays * 86_400_000).toISOString();
        // 整頁都早於期限：這個分類後面只會更舊，不再翻（沒有日期的項目不當成過期）
        const pastWindow = list.items.length > 0 && list.items.every((i) => isOld(i, since));
        if (page < list.totalPages && !pastWindow) {
          if (page + 1 > MAX_LIST_PAGES) throw new IngestionError("PARSER_DRIFT", "list has too many pages");
          outcome.next = [listStep(page + 1, listIndex)];
          return outcome;
        }
        if (listIndex + 1 < listCount) {
          outcome.next = [listStep(1, listIndex + 1)];
          return outcome;
        }
        // 列表走完：決定這次要抓哪些內文。
        const items = [...listed.values()];
        const known = await ctx.known(items.map((i) => i.id));
        const wanted = items.filter((i) => known.has(i.id) || !isOld(i, since));
        const { chosen, deferred } = selectDetails(wanted, known, config, ctx.nowIso, ctx.reverifyBefore);
        outcome.listComplete = true;
        outcome.listedSince = since;
        outcome.deferred = deferred;
        outcome.next = chosen.map((item) => detailStep(source, site, config, { ...item, title: clean(item.title) }));
        return outcome;
      },
    });

    return [listStep(1)];
  },
};
