import { recordKey, type CanonicalInput, type CanonicalStore } from "../db/canonical-store";
import type { Clock } from "../shared/clock";
import { errorCodeOf, IngestionError, safeMessage } from "../shared/errors";
import { contentHash } from "../shared/hash";
import { newId } from "../shared/ids";
import { isManualSource } from "./types";
import { adapterFor } from "./adapters";
import type { KnownRecord, Step, StepContext } from "./adapters/types";
import type { VisionModel } from "./extract/ocr";
import { fetchSource } from "./fetch-source";
import { enabledSources, getSource } from "./source-registry";
import type { FetchLike, ManualInbox, RawArchive, RawSnapshot, SourceDefinition } from "./types";

/** 連續幾次完整抓取都沒看到，才把資料標成 inactive。 */
export const MISSING_RUNS_THRESHOLD = 3;
/** 一頁裡不合格的資料超過這個比例，就判定解析可能出錯，整頁不寫入。 */
const MAX_INVALID_RATIO = 0.2;
/**
 * 單次執行最多送出幾個請求。每個請求另有 R2 寫入與 D1 查詢，Cloudflare 對單次執行的
 * 子請求數有上限（付費方案 1000）；超過的內文留到下一次執行。
 */
export const MAX_REQUESTS_PER_RUN = 200;
/**
 * 同一來源連續幾次逾時或無法連線（見 isUnreachable），就停止這個來源剩下的請求。整個網站連不上時，每頁都會等滿 timeoutMs：
 * 22 頁約 7.7 分鐘、56 頁約 19.6 分鐘，可能超過 Cron 單次 15 分鐘上限而被終止，連結果都沒有寫入。
 */
export const MAX_CONSECUTIVE_UNREACHABLE = 3;
/**
 * Cloudflare 連不到來源主機（521 拒絕連線、522 連線逾時、523 無法到達）或等不到回應（524）時代為回的狀態碼，
 * 不是官網自己的回應。其他 4xx／5xx（含 520）視為主機有回應。
 */
const UNREACHABLE_HTTP_STATUS: ReadonlySet<number> = new Set([521, 522, 523, 524]);

/** 抓取階段的錯誤是否代表連不上官網（逾時、連線失敗，或上面四個狀態碼）。 */
function isUnreachable(err: unknown): boolean {
  if (!(err instanceof IngestionError)) return false;
  if (err.code === "FETCH_HTTP_ERROR") return err.httpStatus !== undefined && UNREACHABLE_HTTP_STATUS.has(err.httpStatus);
  return err.code === "FETCH_TIMEOUT" || err.code === "DEPENDENCY_UNAVAILABLE";
}

export interface IngestionDeps {
  store: CanonicalStore;
  archive: RawArchive;
  fetch: FetchLike;
  clock: Clock;
  environment: string;
  /** 人工整理檔（R2 manual/）；只有人工來源會用到。 */
  manual?: ManualInbox;
  /** 請求之間的等待；測試可換成不等待。 */
  sleep?: (ms: number) => Promise<void>;
  /** Workers AI（附件圖片 OCR）。 */
  ai?: VisionModel;
}

export interface IngestionRunOptions {
  sourceIds?: string[];
  /**
   * 重新驗證在這個時間之前驗證過的所有內文（例如過濾規則更新後，填規則更新的時間）。
   * 仍受每次上限限制，分批完成；同一個時間重複執行，直到 deferred 為 0。
   */
  reverifyBefore?: string;
  trigger?: "scheduled" | "manual" | "test";
  /** 這次執行最多送出幾個請求（預設 MAX_REQUESTS_PER_RUN）；排程一次跑多個來源時分配剩餘額度。 */
  maxRequests?: number;
}

export interface IngestionRunSummary {
  type: "ingestion_run";
  runId: string;
  environment: string;
  status: "success" | "partial" | "failed";
  startedAt: string;
  finishedAt: string;
  sourceCount: number;
  /** 實際送出的請求數（含失敗）；排程用來分配剩餘額度。 */
  requests: number;
  fetched: number;
  published: number;
  unchanged: number;
  /** 抓取、解析或寫入失敗的數量（頁面或資料筆數）。 */
  failed: number;
  /** 驗證不通過或含個人資料、未寫入正式資料而記在 quarantined_records 的筆數。 */
  quarantined: number;
  /** 依來源規則排除、本來就不是公告的項目（例如首頁輪播 banner、連到外部網站的列表項目）。 */
  skipped: number;
  /** 需要抓內文但超過單次上限、留到下一次執行的數量。 */
  deferred: number;
  errors: { sourceId: string; target: string; code: string; message: string }[];
  /** 可觀測性指標（也寫入 ingestion_runs.metrics_json）。 */
  metrics: IngestionMetrics;
}

export interface IngestionMetrics {
  /** 這次執行送出的 D1 查詢回報的讀寫列數（計費依據）。 */
  rows_read: number;
  rows_written: number;
  unchanged_count: number;
  inserted_count: number;
  updated_count: number;
  /** 這次完整抓取沒看到、missing_runs 加一的筆數。 */
  missing_count: number;
  /** 之前被算過消失或已 inactive、這次又出現而恢復的筆數。 */
  reactivated_count: number;
  ingestion_duration_ms: number;
  /** 來源層級：完整成功、部分成功、失敗的來源數。 */
  successful_runs: number;
  partial_runs: number;
  failed_runs: number;
}

interface SourceResult {
  status: "success" | "partial" | "failed";
  fetched: number;
  published: number;
  unchanged: number;
  failed: number;
  quarantined: number;
  skipped: number;
  deferred: number;
  inserted: number;
  updated: number;
  missing: number;
  reactivated: number;
  /** 實際送出的請求數（含失敗）。 */
  requests?: number;
  errors: IngestionRunSummary["errors"];
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function ingestSource(
  source: SourceDefinition,
  runId: string,
  deps: IngestionDeps,
  reverifyBefore?: string,
  maxRequests = MAX_REQUESTS_PER_RUN,
): Promise<SourceResult> {
  const { store, clock } = deps;
  const sleep = deps.sleep ?? realSleep;
  const result: SourceResult = {
    status: "failed",
    fetched: 0,
    published: 0,
    unchanged: 0,
    failed: 0,
    quarantined: 0,
    skipped: 0,
    deferred: 0,
    inserted: 0,
    updated: 0,
    missing: 0,
    reactivated: 0,
    errors: [],
  };
  await store.ensureSource(source, clock.nowIso());
  await store.markStarted(source.id, clock.nowIso());
  const quarantined = await store.quarantinedRecords(source.id);

  const ctx: StepContext = {
    source,
    nowIso: clock.nowIso(),
    reverifyBefore,
    activeCount: () => store.countActive(source.id),
    ai: deps.ai,
    async known(ids) {
      const map = new Map<string, KnownRecord>();
      const stored = await store.knownRecords(source.entityType, ids.map((id) => recordKey(source, id)));
      for (const id of ids) {
        const row = stored.get(recordKey(source, id));
        if (row) map.set(id, row);
        else {
          const q = quarantined.get(id);
          if (q) map.set(id, { title: null, publishedAt: null, verifiedAt: q });
        }
      }
      return map;
    },
  };

  // 這輪看到的資料（正式資料的 stable_key、隔離區的來源編號）：判斷消失與清理隔離區用，不逐筆寫回資料庫
  const seenEntities = new Set<string>();
  const seenQuarantine = new Set<string>();
  const seeIds = (ids: { stableKey: string; sourceKey: string }[]) => {
    for (const i of ids) {
      seenEntities.add(i.stableKey);
      seenQuarantine.add(i.sourceKey);
    }
  };

  const adapter = adapterFor(source);
  let listComplete = false;
  let listedSince: string | undefined;
  let queue: Step[];
  if (adapter.plan) {
    // 要抓什麼由資料庫決定（例如公告附件）：沒輪到的仍存在、不算消失；全部處理完才算列表完整。
    const plan = await adapter.plan(source, clock.nowIso(), store);
    queue = plan.steps;
    result.deferred += plan.deferred;
    listComplete = plan.deferred === 0;
    if (plan.seen.length) {
      const ids = plan.seen.map((r) => ({ stableKey: recordKey(source, r.id, r.unit), sourceKey: `${r.unit}:${r.id}` }));
      seeIds(ids);
      result.reactivated += await store.markSeen(source.id, source.entityType, ids, runId);
    }
  } else {
    queue = adapter.start(source, clock.nowIso());
  }
  let fatalFailure = false;
  let failedSteps = 0;
  let requests = 0;
  let unreachableInARow = 0;
  let stoppedUnreachable = false;

  while (queue.length > 0) {
    if (requests >= maxRequests) {
      result.deferred += queue.length;
      break;
    }
    const step = queue.shift()!;
    let unreachable = false;
    if (requests > 0 && source.fetch.minIntervalMs > 0) await sleep(source.fetch.minIntervalMs);
    requests++;
    const startedAt = clock.nowIso();
    const item = {
      id: newId("item"),
      runId,
      sourceId: source.id,
      target: step.request.target,
      status: "failed",
      httpStatus: null as number | null,
      rawSnapshotKey: null as string | null,
      rawHash: null as string | null,
      parsed: 0,
      published: 0,
      unchanged: 0,
      quarantined: 0,
      skipped: 0,
      errorCode: null as string | null,
      errorMessage: null as string | null,
      startedAt,
      finishedAt: startedAt,
    };
    // 由資料庫排程的來源（公告附件）：處理前先記一筆失敗。Worker 若因記憶體上限被直接終止，這筆留著，
    // 下一輪依「最近失敗」跳過它，不會每輪都卡在同一個檔案（2026-12-06：附件排程從 11/28 起每輪都被終止）。
    if (adapter.plan) {
      await store.recordItem({ ...item, errorCode: "INTERRUPTED", errorMessage: "worker stopped before this item finished (e.g. memory limit)" });
    }
    try {
      // 1. 抓取（只會連到來源設定允許的網址）
      const fetchStep = async (retriesLeft: number): Promise<RawSnapshot> => {
        try {
          return await fetchSource(source, step.request, deps);
        } catch (err) {
          const retry = err instanceof IngestionError && err.httpStatus === 500 && retriesLeft > 0 && requests < maxRequests;
          if (!retry) throw err;
          await sleep(source.fetch.minIntervalMs);
          requests++;
          return fetchStep(retriesLeft - 1);
        }
      };
      const snapshot = await fetchStep(source.fetch.retriesOn500 ?? 0);
      item.httpStatus = snapshot.httpStatus;
      item.rawHash = snapshot.rawHash;
      result.fetched++;

      // 2. 原始檔先存，存不進去就不往下做（規格 06 §9.1）
      const archived = await deps.archive.put(snapshot).catch((err: unknown) => {
        if (err instanceof IngestionError) throw err;
        throw new IngestionError("RAW_ARCHIVE_FAILED", `raw archive failed: ${safeMessage(err)}`);
      });
      item.rawSnapshotKey = archived.key;

      // 3. 解析、正規化與驗證：全部驗完再決定要不要寫入
      const outcome = await step.handle(snapshot.bytes, ctx);
      item.parsed = outcome.parsed;
      item.skipped = outcome.skipped;
      result.skipped += outcome.skipped;
      const invalid = outcome.rejected.filter((r) => r.countsTowardDrift).length;
      const candidates = outcome.parsed - outcome.skipped;
      if (invalid > Math.max(5, candidates * MAX_INVALID_RATIO)) {
        throw new IngestionError("PARSER_DRIFT", `${invalid}/${candidates} records failed validation`);
      }

      // 不合格或含個人資料：不寫入正式資料，記到隔離區，原始檔仍可追溯。
      await store.quarantineMany(
        outcome.rejected.map((r) => ({
          sourceId: source.id,
          stableKey: r.unit ? `${r.unit}:${r.id}` : r.id,
          reason: r.reason,
          rawSnapshotKey: archived.key,
        })),
        runId,
        clock.nowIso(),
      );
      // 之前已收錄、這次被擋下的資料：不再提供（例如規則更新後才發現含個人資料）。
      await store.withhold(
        source.entityType,
        outcome.rejected.map((r) => recordKey(source, r.id, r.unit)),
        runId,
        clock.nowIso(),
      );
      item.quarantined = outcome.rejected.length;
      result.quarantined += outcome.rejected.length;

      // 列表上看到、這次沒重抓內文的資料：仍在官網上，不算消失。
      if (outcome.seenIds?.length) {
        const ids = outcome.seenIds.map((id) => ({ stableKey: recordKey(source, id), sourceKey: id }));
        seeIds(ids);
        result.reactivated += await store.markSeen(source.id, source.entityType, ids, runId);
      }

      // 4. 算 hash、比對、有變動才寫新版本；整頁一個交易。
      // stable_key 用「處室:編號」：同一則公告刊在多個處室時，各處室各自一筆、各自追蹤。
      const inputs: CanonicalInput[] = [];
      for (const record of outcome.records) {
        inputs.push({
          entityType: source.entityType,
          stableKey: recordKey(source, record.id, record.unit),
          sourceUnit: record.unit ?? source.sourceUnit,
          payload: record.payload,
          title: record.title,
          searchText: record.searchText,
          sourceId: source.id,
          sourceUrl: record.sourceUrl,
          rawSnapshotKey: archived.key,
          contentHash: await contentHash(record.payload),
          publishedAt: record.publishedAt,
        });
      }
      let publishFailures = 0;
      try {
        const counts = await store.publishPage(inputs, runId, clock.nowIso(), reverifyBefore);
        item.published = counts.created + counts.updated;
        item.unchanged = counts.unchanged;
        result.inserted += counts.created;
        result.updated += counts.updated;
        // 這頁寫入（或確認沒變）的資料都算這輪看到；沒變的不一定寫入資料庫
        for (const input of inputs) seenEntities.add(input.stableKey);
        await store.releaseFromQuarantine(
          source.id,
          outcome.records.map((r) => (r.unit ? `${r.unit}:${r.id}` : r.id)).filter((key) => quarantined.has(key)),
        );
      } catch (err) {
        publishFailures = outcome.records.length;
        failedSteps++;
        result.errors.push({
          sourceId: source.id,
          target: step.request.target,
          code: "PUBLISH_FAILED",
          message: safeMessage(err),
        });
      }
      result.failed += publishFailures;
      result.published += item.published;
      result.unchanged += item.unchanged;
      item.status = publishFailures > 0 ? "failed" : "success";
      if (publishFailures > 0) {
        item.errorCode = "PUBLISH_FAILED";
        item.errorMessage = result.errors.at(-1)?.message ?? null;
      } else if (outcome.rejected.length > 0) {
        item.errorCode = "VALIDATION_FAILED";
        item.errorMessage = `quarantined ${outcome.rejected.length}: ${outcome.rejected
          .map((r) => r.id)
          .join(", ")}`.slice(0, 500);
      }
      if (publishFailures > 0 && step.fatal) fatalFailure = true;
      if (outcome.listComplete) {
        listComplete = true;
        listedSince = outcome.listedSince;
      }
      result.deferred += outcome.deferred ?? 0;
      queue.push(...(outcome.next ?? []));
    } catch (err) {
      item.status = "failed";
      item.errorCode = errorCodeOf(err);
      item.errorMessage = safeMessage(err);
      failedSteps++;
      result.errors.push({
        sourceId: source.id,
        target: step.request.target,
        code: item.errorCode,
        message: item.errorMessage,
      });
      if (step.fatal) fatalFailure = true;
      // item.httpStatus 只有抓取成功才有值（失敗的狀態碼在 err.httpStatus）：處理階段的 DEPENDENCY_UNAVAILABLE
      // （例如 Workers AI）不算連不上官網。人工整理檔讀 R2、不連網站，不適用。
      unreachable = !isManualSource(source) && item.httpStatus === null && isUnreachable(err);
    }
    unreachableInARow = unreachable ? unreachableInARow + 1 : 0;
    if (unreachableInARow >= MAX_CONSECUTIVE_UNREACHABLE && queue.length > 0) {
      stoppedUnreachable = true;
      item.errorMessage = `${item.errorMessage}; source stopped after ${unreachableInARow} consecutive timeouts/connection failures, ${queue.length} queued requests not sent`;
      result.errors.at(-1)!.message = item.errorMessage;
    }
    item.finishedAt = clock.nowIso();
    await store.recordItem(item);
    if (fatalFailure || stoppedUnreachable) break;
  }

  // 列表完整走完、且列表頁都成功，才判斷哪些資料從官網消失（規格 06 §37）。
  // 完整成功＝列表走完、每個請求都成功、沒有留到下一次的內文；只有完整成功才更新 last_success_at。
  // 連續逾時而提早停止時也不判斷：附件來源的 listComplete 在開始抓之前就可能是 true。
  if (listComplete && !fatalFailure && !stoppedUnreachable) {
    result.missing += await store.markUnseen(source.id, runId, MISSING_RUNS_THRESHOLD, seenEntities, listedSince);
    await store.pruneQuarantine(source.id, runId, seenQuarantine);
  }
  const okSteps = result.fetched - failedSteps;
  if (listComplete && failedSteps === 0 && result.failed === 0 && result.deferred === 0) {
    result.status = "success";
  } else {
    result.status = okSteps > 0 || result.published + result.unchanged > 0 ? "partial" : "failed";
  }
  // 連不上而提早停止的來源不記待續，否則每小時都會優先重試；等下一次每日排程，沒抓的內文屆時會重新挑出。
  await store.setSourceResult(source.id, result.status, clock.nowIso(), stoppedUnreachable ? 0 : result.deferred);
  result.requests = requests;
  return result;
}

/** 同一來源兩次抓取之間至少間隔多久（每天一次，留緩衝）。 */
export const MIN_SOURCE_INTERVAL_SECONDS = 20 * 60 * 60;
/** 上次還有內文沒抓完的來源，隔多久可以接著抓（大於單次執行時間，避免同時執行）。 */
export const PENDING_RETRY_SECONDS = 15 * 60;

/**
 * 挑下一個要跑的來源（一次一個；整點排程會依序呼叫多次，見 index.ts）。從沒跑過的優先；
 * pendingFirst 時其次是上次還有內文沒抓完的（待續），再來是到期、最久沒跑的。
 * pendingFirst 為 false 時待續來源排在到期來源後面，避免少數待續來源佔滿額度，讓其他來源一直輪不到；
 * 待續來源等超過 minIntervalSeconds 也算到期。都還沒到期就回傳 null。
 */
export async function pickDueSource(
  store: CanonicalStore,
  now: string,
  minIntervalSeconds = MIN_SOURCE_INTERVAL_SECONDS,
  pendingFirst = true,
): Promise<SourceDefinition | null> {
  const rows = new Map((await store.sourceSchedule()).map((r) => [r.id, r]));
  const nowMs = Date.parse(now);
  let best: { source: SourceDefinition; rank: number; at: number } | null = null;
  for (const source of enabledSources()) {
    // 公告附件由專用排程處理（index.ts 的 ATTACHMENT_CRON），一般排程不挑，避免兩邊同時處理同一批。
    if (source.adapter.kind === "attachments") continue;
    const row = rows.get(source.id);
    const at = row?.last_started_at ? Date.parse(row.last_started_at) : Number.NEGATIVE_INFINITY;
    const pending = (row?.pending_count ?? 0) > 0 && at <= nowMs - PENDING_RETRY_SECONDS * 1000;
    let rank: number;
    if (at === Number.NEGATIVE_INFINITY) rank = 0;
    else if (pending && pendingFirst) rank = 1;
    else if (at <= nowMs - minIntervalSeconds * 1000) rank = 2;
    else if (pending) rank = 3;
    else continue;
    if (!best || rank < best.rank || (rank === best.rank && at < best.at)) best = { source, rank, at };
  }
  return best?.source ?? null;
}

export async function runIngestion(
  deps: IngestionDeps,
  options: IngestionRunOptions = {},
): Promise<IngestionRunSummary> {
  const sources = options.sourceIds
    ? options.sourceIds.map((id) => {
        const source = getSource(id);
        if (!source) throw new IngestionError("SOURCE_NOT_REGISTERED", `unknown source: ${id}`);
        if (!source.enabled) throw new IngestionError("SOURCE_DISABLED", `source disabled: ${id}`);
        return source;
      })
    : enabledSources();

  const runId = newId("run");
  const startedAt = deps.clock.nowIso();
  const startedMs = Date.now();
  const usageBefore = { ...deps.store.usage };
  await deps.store.createRun(runId, deps.environment, options.trigger ?? "manual", startedAt);

  const totals = { fetched: 0, published: 0, unchanged: 0, failed: 0, quarantined: 0, skipped: 0, deferred: 0 };
  const counts = { inserted: 0, updated: 0, missing: 0, reactivated: 0 };
  let requestsUsed = 0;
  const errors: IngestionRunSummary["errors"] = [];
  let okSources = 0;
  let partialSources = 0;
  let failedSources = 0;

  // 來源之間互不影響；排程每次只跑一個來源，依序執行即為有界的並行度。
  for (const source of sources) {
    try {
      // 指定 maxRequests 時所有來源共用這個額度；沒指定時每個來源各自最多 MAX_REQUESTS_PER_RUN
      const budget =
        options.maxRequests === undefined
          ? MAX_REQUESTS_PER_RUN
          : Math.min(options.maxRequests, MAX_REQUESTS_PER_RUN) - requestsUsed;
      if (budget <= 0) break;
      const r = await ingestSource(source, runId, deps, options.reverifyBefore, budget);
      requestsUsed += r.requests ?? 0;
      totals.fetched += r.fetched;
      totals.published += r.published;
      totals.unchanged += r.unchanged;
      totals.failed += r.errors.length;
      totals.quarantined += r.quarantined;
      totals.skipped += r.skipped;
      totals.deferred += r.deferred;
      counts.inserted += r.inserted;
      counts.updated += r.updated;
      counts.missing += r.missing;
      counts.reactivated += r.reactivated;
      errors.push(...r.errors);
      if (r.status === "success") okSources++;
      else if (r.status === "partial") partialSources++;
      else failedSources++;
    } catch (err) {
      failedSources++;
      totals.failed++;
      errors.push({ sourceId: source.id, target: "*", code: errorCodeOf(err), message: safeMessage(err) });
    }
  }

  const status: IngestionRunSummary["status"] =
    failedSources === 0 && partialSources === 0
      ? "success"
      : okSources === 0 && partialSources === 0
        ? "failed"
        : "partial";
  const finishedAt = deps.clock.nowIso();
  const metrics: IngestionMetrics = {
    rows_read: 0,
    rows_written: 0,
    unchanged_count: totals.unchanged,
    inserted_count: counts.inserted,
    updated_count: counts.updated,
    missing_count: counts.missing,
    reactivated_count: counts.reactivated,
    ingestion_duration_ms: Date.now() - startedMs,
    successful_runs: okSources,
    partial_runs: partialSources,
    failed_runs: failedSources,
  };
  // 讀寫列數含 createRun 與 finishRun 本身（finishRun 估 1 列：它只更新這次執行的那一列）
  metrics.rows_read = deps.store.usage.rowsRead - usageBefore.rowsRead;
  metrics.rows_written = deps.store.usage.rowsWritten - usageBefore.rowsWritten + 1;
  const summary: IngestionRunSummary = {
    requests: requestsUsed,
    type: "ingestion_run",
    runId,
    environment: deps.environment,
    status,
    startedAt,
    finishedAt,
    sourceCount: sources.length,
    ...totals,
    errors,
    metrics,
  };
  await deps.store.finishRun(runId, { ...summary, errors }, finishedAt);
  return summary;
}
