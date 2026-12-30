import { parse, type HTMLElement } from "node-html-parser";
import { IngestionError } from "../../shared/errors";
import type { FetchPolicy, PersonalDataGuard, SourceDefinition } from "../types";
import type { HtmlSite, ListItem } from "./html-sites";

const listPath = "/page.php";
const detailPath = "/pages_detail.php";

function dom(html: string) {
  return parse(html, { blockTextElements: { script: false, style: false, noscript: false } });
}

function label(el?: HTMLElement | null) {
  return (el?.text ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
}

function files(content: HTMLElement, origin: string) {
  const found = new Map<string, string>();
  for (const a of content.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")!;
    if (!URL.canParse(href, origin)) continue;
    const url = new URL(href, origin);
    if (url.origin !== origin || url.username || url.password || !/\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|7z|csv|txt)$/i.test(url.pathname)) continue;
    found.set(url.href, label(a) || url.pathname.split("/").pop()!);
  }
  return Array.from(found, ([url, name]) => ({ name, url }));
}

function siteFor(unit: string, origin: string): HtmlSite {
  function number(id: string) {
    const q = Number(id.slice(unit.length));
    if (!id.startsWith(unit) || !/^\d{7}$/.test(id.slice(unit.length)) || !q) throw new IngestionError("INTERNAL_ERROR", "invalid PHP news id");
    return String(q);
  }

  return {
    origin, listPath, detailPath,
    listRequest() {
      return { target: `${listPath}?id=102&ids=1`, path: listPath, query: { id: "102", ids: "1" }, method: "GET" };
    },
    detailRequest(id) {
      const q = number(id);
      return { target: `${detailPath}?q=${q}`, path: detailPath, query: { q }, method: "GET" };
    },
    detailUrl(id) {
      return `${origin + detailPath}?q=${number(id)}`;
    },
    // 一次回傳所有分類，包含非 active 的分頁。跨分類重複由 html-news 依 id 合併。
    parseList(html) {
      const rows = dom(html).querySelectorAll(".tab-pane .list a[href]");
      if (!rows.length) throw new IngestionError("PARSER_DRIFT", "missing PHP news list");
      const items: ListItem[] = [];
      let external = 0;
      for (const a of rows) {
        const m = /^\/?pages_detail\.php\?q=([1-9]\d{0,6})$/.exec(a.getAttribute("href")!);
        if (!m) {
          external++;
          continue;
        }
        const stamp = a.querySelector(".span_date");
        const date = label(stamp);
        stamp?.remove();
        const pin = a.querySelector("font");
        if (label(pin) === "TOP") pin?.remove();
        items.push({ id: unit + m[1]!.padStart(7, "0"), title: label(a), date });
      }
      if (!items.length) throw new IngestionError("PARSER_DRIFT", "no PHP news links");
      return { items, external, totalPages: 1 };
    },
    parseDetail(html) {
      const box = dom(html).querySelector(".content-wrap .content-box");
      const content = box?.querySelector(".content");
      if (!content) throw new IngestionError("PARSER_DRIFT", "missing PHP news content");
      const date = /^刊登時間\s*：\s*(\d{4}-\d\d-\d\d)/.exec(label(content))?.[1] ?? "";
      return { title: label(box?.querySelector("h3")), date, bodyHtml: content.innerHTML, attachments: files(content, origin) };
    },
  };
}

export const newsSites = {
  history: siteFor("history", "https://history.ntpu.edu.tw"),
  dafl: siteFor("dafl", "https://www.dafl.ntpu.edu.tw"),
};

function parsePage(html: string, _path: string, query?: Record<string, string>) {
  const root = dom(html);
  const tab = `#tabsNavigation${query?.ids}`;
  const pane = root.querySelector(tab);
  // 部分師資與課程分頁沒有 .content 或 h1，標題取自左側選單。
  const title = label(root.querySelector(`a[href="${tab}"]`)) || label(pane?.querySelector("h1"));
  if (!pane || !title) throw new IngestionError("PARSER_DRIFT", `missing PHP page tab ${tab}`);
  pane.querySelector("h1")?.remove();
  return { title, bodyHtml: pane.innerHTML };
}

export const pageParsers = { history: parsePage, dafl: parsePage };

// 官網選單：主選單 id → 依序編號的子分頁數量；102 最新消息另抓。
const sections = {
  history: { 101: 3, 103: 4, 104: 5, 105: 2, 106: 3, 107: 3, 108: 3, 109: 4 },
  dafl: { 101: 3, 103: 3, 106: 3, 108: 3, 109: 2, 110: 2 },
};

export function sources(fetch: FetchPolicy, personalDataGuard: PersonalDataGuard, freshness: SourceDefinition["freshness"]): SourceDefinition[] {
  return (["history", "dafl"] as const).flatMap((site): SourceDefinition[] => {
    const { origin } = newsSites[site];
    const common = {
      sourceUnit: site, sourceType: "official_web", trustLevel: "official", origin,
      enabled: true, fetch: { ...fetch, methods: ["GET"] as FetchPolicy["methods"] }, freshness,
    } as const;
    const pages = Object.entries(sections[site]).flatMap(([id, count]) =>
      Array.from({ length: count }, (_, index) => ({ path: listPath, query: { id, ids: String(index + 1) } })),
    );
    return [
      {
        ...common,
        id: `${site}-announcements`,
        homepageUrl: `${origin + listPath}?id=102&ids=1`,
        newsUrlBase: origin + detailPath,
        allowedPathPrefixes: [listPath, detailPath],
        entrypoints: [listPath, detailPath],
        queryRules: { [listPath]: { id: /^102$/, ids: /^1$/ }, [detailPath]: { q: /^[1-9]\d{0,6}$/ } },
        parser: "html-news",
        adapter: { kind: "html-news", site, maxDetailsPerRun: 150, reverifyAfterSeconds: 30 * 86_400, personalDataGuard },
        entityType: "announcement",
      },
      {
        ...common,
        id: `${site}-site-pages`,
        homepageUrl: `${origin + listPath}?id=101&ids=1`,
        newsUrlBase: origin,
        allowedPathPrefixes: [listPath],
        entrypoints: [listPath],
        queryRules: { [listPath]: {
          id: new RegExp(`^(${Object.keys(sections[site]).join("|")})$`),
          ids: site === "history" ? /^[1-5]$/ : /^[1-3]$/,
        } },
        parser: "html-pages",
        adapter: { kind: "html-pages", site, pages },
        entityType: "page",
      },
    ];
  });
}
