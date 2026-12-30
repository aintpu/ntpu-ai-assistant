import { CanonicalStore } from "../db/canonical-store";
import { systemClock } from "../shared/clock";
import { R2ManualInbox } from "./manual-inbox";
import { R2RawArchive } from "./raw-archive";
import { MAX_REQUESTS_PER_RUN, MIN_SOURCE_INTERVAL_SECONDS, pickDueSource, runIngestion, type IngestionDeps, type IngestionRunSummary } from "./run-ingestion";
import { assertRegistryValid, getSource } from "./source-registry";

export interface IngestEnv {
  DB: D1Database;
  RAW: R2Bucket;
  /** Workers AI：公告附件圖片 OCR。 */
  AI?: Ai;
  ENVIRONMENT: string;
}

/**
 * 排程（2026-12-06 起每小時一次，原本每 10 分鐘；見 wrangler.ingest.jsonc）：
 * 整點挑到期的來源，一次依序跑多個，直到請求額度、時間或來源數用完；半點專門處理公告附件。
 */
export const SOURCE_CRON = "0 * * * *";
export const ATTACHMENT_CRON = "30 * * * *";
export const ATTACHMENT_SOURCE_ID = "announcement-attachments";
/** 一次排程最多跑幾個來源、最多花多久（Cron 單次執行上限 15 分鐘）。請求總數不超過 MAX_REQUESTS_PER_RUN。 */
export const MAX_SOURCES_PER_INVOCATION = 12;
export const INVOCATION_TIME_BUDGET_MS = 10 * 60 * 1000;
/** 剩餘請求額度低於這個數就不再挑新來源（避免來源只抓到一兩頁就被切斷）。 */
const MIN_REQUESTS_FOR_NEXT_SOURCE = 20;

/**
 * 一次排程要做的事。cron 為 source:<來源 id> 或 reverify:<來源 id>:<ISO 時間> 時只跑指定來源
 * （本機或 staging 手動執行用；正式環境的 cron 字串只來自 wrangler 設定，無法帶入）。
 */
export async function runScheduled(cron: string, deps: IngestionDeps, now: () => number = Date.now): Promise<IngestionRunSummary[]> {
  const [mode, id, ...rest] = cron.split(":") as [string, string | undefined, ...string[]];
  const reverifyBefore = mode === "reverify" ? rest.join(":") : "";
  if (mode === "reverify" && Number.isNaN(Date.parse(reverifyBefore))) {
    console.error(JSON.stringify({ type: "ingestion_error", reason: "reverify needs an ISO time" }));
    return [];
  }
  const requested =
    cron === ATTACHMENT_CRON
      ? getSource(ATTACHMENT_SOURCE_ID)
      : mode === "source" || mode === "reverify"
        ? getSource(id ?? "")
        : undefined;
  if (requested) {
    const summary = await runIngestion(deps, {
      sourceIds: [requested.id],
      trigger: cron === ATTACHMENT_CRON ? "scheduled" : "manual",
      reverifyBefore: mode === "reverify" ? reverifyBefore : undefined,
    });
    console.log(JSON.stringify(summary));
    return [summary];
  }
  if (mode === "source" || mode === "reverify") {
    console.error(JSON.stringify({ type: "ingestion_error", reason: "unknown source" }));
    return [];
  }
  const deadline = now() + INVOCATION_TIME_BUDGET_MS;
  let remaining = MAX_REQUESTS_PER_RUN;
  const summaries: IngestionRunSummary[] = [];
  while (summaries.length < MAX_SOURCES_PER_INVOCATION && remaining >= MIN_REQUESTS_FOR_NEXT_SOURCE && now() < deadline) {
    // 挑到的來源開始時就記下 last_started_at，下一圈不會再挑到同一個。
    // 只有第一個名額讓待續來源優先，其餘先給到期的來源；沒有到期來源時，待續來源仍可用完剩餘額度。
    const pendingFirst = summaries.length === 0;
    const source = await pickDueSource(deps.store, deps.clock.nowIso(), MIN_SOURCE_INTERVAL_SECONDS, pendingFirst);
    if (!source) break;
    const summary = await runIngestion(deps, { sourceIds: [source.id], trigger: "scheduled", maxRequests: remaining });
    // 每次執行輸出一筆結構化摘要（規格 06 §25），不含回應內容或任何金鑰。
    console.log(JSON.stringify(summary));
    summaries.push(summary);
    remaining -= Math.max(1, summary.requests);
  }
  if (summaries.length === 0) console.log(JSON.stringify({ type: "ingestion_idle", reason: "no source due" }));
  return summaries;
}

assertRegistryValid();

/**
 * 抓取 Worker：只有排程入口，沒有任何公開的 HTTP 觸發點（避免被當成任意抓取服務）。
 * 本機測試用 `npm run dev:ingest` 後打 /__scheduled。
 */
export default {
  async fetch(): Promise<Response> {
    return new Response("Not Found", { status: 404 });
  },

  async scheduled(controller: ScheduledController, env: IngestEnv, ctx: ExecutionContext): Promise<void> {
    const deps = {
      store: new CanonicalStore(env.DB),
      archive: new R2RawArchive(env.RAW),
      manual: new R2ManualInbox(env.RAW),
      fetch: (request: Request) => fetch(request),
      clock: systemClock,
      environment: env.ENVIRONMENT,
      ai: env.AI,
    };
    ctx.waitUntil(runScheduled(controller.cron, deps).then(() => undefined));
  },
} satisfies ExportedHandler<IngestEnv>;
