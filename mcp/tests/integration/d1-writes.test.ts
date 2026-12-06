import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CanonicalStore } from "../../src/db/canonical-store";
import { ATTACHMENT_CRON, MAX_SOURCES_PER_INVOCATION, runScheduled, SOURCE_CRON } from "../../src/ingestion";
import { MAX_REQUESTS_PER_RUN, MISSING_RUNS_THRESHOLD, runIngestion, type IngestionDeps } from "../../src/ingestion/run-ingestion";
import { TestD1 } from "../helpers/d1-shim";
import { FakeStrapi, FixedClock, MemoryRawArchive, publication } from "../helpers/fixtures";

/**
 * 降低 D1 寫入量（2026-12-06 老師查 D1 insights：九成以上寫入是每輪對沒變的資料重寫「已看過」）。
 * 這裡驗證：沒變的資料不寫入，但新增、更新、消失、重新出現、不完整抓取的判斷都和以前一樣。
 */

let db: TestD1;
let strapi: FakeStrapi;
let clock: FixedClock;
let deps: IngestionDeps;

beforeEach(() => {
  db = new TestD1();
  strapi = new FakeStrapi([publication(1), publication(2), publication(3)]);
  clock = new FixedClock();
  deps = { store: new CanonicalStore(db.asD1()), archive: new MemoryRawArchive(), fetch: strapi.fetch, clock, environment: "test" };
});

const run = (maxRequests?: number) =>
  runIngestion(deps, { sourceIds: ["ord-announcements"], trigger: "test", ...(maxRequests ? { maxRequests } : {}) });

/** entities 的完整內容（判斷有沒有任何一列被寫過）。 */
const snapshot = () => JSON.stringify(db.rows("SELECT * FROM entities ORDER BY id"));
const row = (n: number) =>
  db.rows<{ status: string; missing_runs: number }>(
    `SELECT status, missing_runs FROM entities WHERE stable_key = 'ord:${publication(n)._id}'`,
  )[0]!;

describe("D1 writes: unchanged data is not rewritten", () => {
  it("same source data twice: the second run writes no entity row, only run bookkeeping", async () => {
    const first = await run();
    expect(first.metrics).toMatchObject({ inserted_count: 3, updated_count: 0, unchanged_count: 0 });
    const before = snapshot();
    clock.advance(600);
    const second = await run();
    expect(snapshot()).toBe(before);
    expect(second.metrics).toMatchObject({ inserted_count: 0, updated_count: 0, unchanged_count: 3, missing_count: 0, reactivated_count: 0 });
    // 只剩執行紀錄：ingestion_runs 新增與完成、sources 開始與結果、ingestion_items 一列
    expect(second.metrics.rows_written).toBeLessThanOrEqual(6);
    expect(second.metrics.rows_written).toBeLessThan(first.metrics.rows_written);
  });

  it("rows written per run no longer grows with the number of unchanged records", async () => {
    strapi.items = Array.from({ length: 230 }, (_, i) => publication(i + 1));
    await run();
    clock.advance(600);
    const second = await run();
    expect(second.metrics.unchanged_count).toBe(230);
    // 改版前每輪至少寫 230 列（每筆沒變的資料一列）；現在只剩 3 頁的執行紀錄
    expect(second.metrics.rows_written).toBeLessThanOrEqual(8);
  });

  it("new data is inserted", async () => {
    await run();
    strapi.items = [...strapi.items, publication(4)];
    clock.advance(600);
    const summary = await run();
    expect(summary.metrics).toMatchObject({ inserted_count: 1, unchanged_count: 3 });
    expect(db.count("entities")).toBe(4);
  });

  it("changed content is updated with a new version", async () => {
    await run();
    strapi.items[1] = publication(2, { title: "研發處公告 2（更正）" });
    clock.advance(600);
    const summary = await run();
    expect(summary.metrics).toMatchObject({ updated_count: 1, unchanged_count: 2 });
    expect(db.count("record_versions")).toBe(1);
  });

  it("disappearance and reappearance: missing counted only for unseen rows; reappearing rows recover even when unchanged", async () => {
    await run();
    strapi.items = [publication(1), publication(2)];
    for (let i = 0; i < MISSING_RUNS_THRESHOLD; i++) {
      clock.advance(86_400);
      const s = await run();
      expect(s.metrics.missing_count).toBe(1);
    }
    expect(row(3)).toEqual({ status: "inactive", missing_runs: MISSING_RUNS_THRESHOLD });
    expect(row(1)).toEqual({ status: "active", missing_runs: 0 });
    // 已下架的資料之後每輪不再寫入
    clock.advance(86_400);
    const after = await run();
    expect(after.metrics.missing_count).toBe(0);
    expect(row(3)).toEqual({ status: "inactive", missing_runs: MISSING_RUNS_THRESHOLD });
    // 內容完全沒變地重新出現：恢復 active、missing_runs 歸零
    strapi.items = [publication(1), publication(2), publication(3)];
    clock.advance(600);
    const back = await run();
    expect(row(3)).toEqual({ status: "active", missing_runs: 0 });
    expect(back.metrics).toMatchObject({ missing_count: 0, updated_count: 0 });
    expect(db.count("entities")).toBe(3);
  });

  it("a row missing once and back the next run is reset", async () => {
    await run();
    strapi.items = [publication(1), publication(2)];
    clock.advance(86_400);
    await run();
    expect(row(3).missing_runs).toBe(1);
    strapi.items = [publication(1), publication(2), publication(3)];
    clock.advance(600);
    await run();
    expect(row(3)).toEqual({ status: "active", missing_runs: 0 });
  });
});

describe("D1 writes: incomplete runs never mark data as gone", () => {
  beforeEach(() => {
    strapi.items = Array.from({ length: 230 }, (_, i) => publication(i + 1));
  });

  it("partial crawl failure (one list page fails): nothing counted missing", async () => {
    await run();
    strapi.items = strapi.items.slice(0, 150); // 後面 80 則「消失」，但第二頁抓取失敗
    const inner = strapi.fetch;
    deps.fetch = async (request) => ((await request.clone().text()).includes("start:100") ? new Response("busy", { status: 503 }) : inner(request));
    clock.advance(86_400);
    const summary = await run();
    expect(summary.status).toBe("partial");
    expect(summary.metrics.missing_count).toBe(0);
    expect(db.rows<{ n: number }>("SELECT COUNT(*) AS n FROM entities WHERE missing_runs > 0")[0]!.n).toBe(0);
  });

  it("unfinished pagination (request budget used up): nothing counted missing", async () => {
    await run();
    strapi.items = strapi.items.slice(0, 150); // 第一頁滿 100 則，還要翻頁；額度只夠一個請求
    clock.advance(86_400);
    const summary = await run(1);
    expect(summary.deferred).toBeGreaterThan(0);
    expect(summary.metrics.missing_count).toBe(0);
    expect(db.rows<{ n: number }>("SELECT COUNT(*) AS n FROM entities WHERE missing_runs > 0")[0]!.n).toBe(0);
  });

  it("source temporarily unreachable: run fails, nothing counted missing", async () => {
    await run();
    deps.fetch = async () => new Response("", { status: 530 });
    clock.advance(86_400);
    const summary = await run();
    expect(summary.status).toBe("failed");
    expect(summary.metrics).toMatchObject({ failed_runs: 1, missing_count: 0 });
  });
});

describe("D1 writes: retries, duplicates and concurrency", () => {
  it("worker retry / duplicate run at the same moment: no extra entity writes or versions", async () => {
    await run();
    const before = snapshot();
    await run();
    await run();
    expect(snapshot()).toBe(before);
    expect(db.count("record_versions")).toBe(0);
  });

  it("two ingestion runs at the same time: no false disappearance, no duplicate rows", async () => {
    await run();
    clock.advance(86_400);
    const [a, b] = await Promise.all([run(), run()]);
    expect(a.metrics.missing_count + b.metrics.missing_count).toBe(0);
    expect(db.count("entities")).toBe(3);
    expect(db.rows<{ n: number }>("SELECT MAX(missing_runs) AS n FROM entities")[0]!.n).toBe(0);
  });
});

describe("schedule", () => {
  const config = () =>
    JSON.parse(
      readFileSync(join(import.meta.dirname, "../../wrangler.ingest.jsonc"), "utf8")
        .split("\n")
        .filter((l) => !/^\s*\/\//.test(l))
        .join("\n"),
    ) as { env: Record<string, { triggers: { crons: string[] }; vars: { ENVIRONMENT: string } }> };

  it("staging has no automatic schedule; production runs hourly with the crons the code expects", () => {
    const { env } = config();
    expect(env.staging!.triggers.crons).toEqual([]);
    expect(env.production!.triggers.crons).toEqual([SOURCE_CRON, ATTACHMENT_CRON]);
    expect(env.staging!.vars.ENVIRONMENT).not.toBe(env.production!.vars.ENVIRONMENT);
  });

  it("staging manual run: source:<id> runs only that source", async () => {
    deps.environment = "staging";
    const summaries = await runScheduled("source:ord-announcements", deps);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ environment: "staging", status: "success", published: 3 });
    expect(db.rows<{ trigger_type: string }>("SELECT trigger_type FROM ingestion_runs")).toEqual([{ trigger_type: "manual" }]);
  });

  it("hourly run: picks several due sources in turn, each once, within the request budget", async () => {
    const summaries = await runScheduled(SOURCE_CRON, deps);
    expect(summaries.length).toBeGreaterThan(1);
    expect(summaries.length).toBeLessThanOrEqual(MAX_SOURCES_PER_INVOCATION);
    const ids = summaries.map((s) => s.errors[0]?.sourceId ?? s.runId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(summaries.reduce((n, s) => n + s.requests, 0)).toBeLessThanOrEqual(MAX_REQUESTS_PER_RUN);
  });

  it("an unknown manual source does nothing", async () => {
    expect(await runScheduled("source:no-such-source", deps)).toEqual([]);
    expect(db.count("ingestion_runs")).toBe(0);
  });
});
