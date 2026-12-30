import { beforeEach, describe, expect, it } from "vitest";
import { CanonicalStore, REVERIFY_WRITE_INTERVAL_SECONDS } from "../../src/db/canonical-store";
import { runScheduled, SOURCE_CRON } from "../../src/ingestion";
import { LIST_MISMATCH_COOLDOWN_SECONDS } from "../../src/ingestion/adapters/html-news";
import { MIN_SOURCE_INTERVAL_SECONDS, runIngestion, type IngestionDeps } from "../../src/ingestion/run-ingestion";
import { enabledSources } from "../../src/ingestion/source-registry";
import { TestD1 } from "../helpers/d1-shim";
import { FakeStrapi, FixedClock, MemoryRawArchive, routedFetch } from "../helpers/fixtures";
import { FakeSites, lcId, type FakeNews } from "../helpers/html-fixtures";

/**
 * 2026-12-30：少數「永遠待續」的來源佔滿每小時的請求額度，124 個來源有 97 個超過 24 小時沒執行。
 * 原因一：列表標題與內文標題本來就不同的公告，每輪都被當成有變動而重抓。
 * 原因二：待續來源固定排在到期來源前面。
 */

const HOUR = 3600;
let db: TestD1;
let clock: FixedClock;
let sites: FakeSites;
let deps: IngestionDeps;

/** 列表標題與內文標題長期不同（例：列表「【徵才】誠徵助理教授」，內文「犯罪學研究所誠徵助理教授」）。 */
function mismatched(n: number, overrides: Partial<FakeNews> = {}): FakeNews {
  return {
    id: lcId(n),
    title: `語言中心誠徵助理教授 ${n}`,
    listTitle: `【徵才】誠徵助理教授 ${n}`,
    date: "2026-09-01",
    body: `<p>第 ${n} 則內文。</p>`,
    ...overrides,
  };
}

beforeEach(() => {
  db = new TestD1();
  clock = new FixedClock();
  sites = new FakeSites();
  deps = {
    store: new CanonicalStore(db.asD1()),
    archive: new MemoryRawArchive(),
    fetch: routedFetch(new FakeStrapi([]), sites),
    clock,
    environment: "test",
    sleep: async () => undefined,
  };
});

const runLc = () => runIngestion(deps, { sourceIds: ["lc-announcements"], trigger: "test" });
const detailRequests = () => sites.requests.filter((r) => r.includes("news_in.jsp")).length;
const lcEntity = (n: number) =>
  db.rows<{ version: number; title: string; published_at: string }>(
    `SELECT version, title, published_at FROM entities WHERE stable_key = 'lc:${lcId(n)}'`,
  )[0]!;

describe("list titles that always differ from the detail titles", () => {
  it("more mismatches than the per-run limit: the source still completes, then stops re-fetching", async () => {
    sites.lc = Array.from({ length: 62 }, (_, i) => mismatched(i + 1)); // 單次上限 60 則
    expect(await runLc()).toMatchObject({ status: "partial", published: 60, deferred: 2 });
    clock.advance(HOUR);
    expect(await runLc()).toMatchObject({ status: "success", published: 2, deferred: 0 });

    clock.advance(HOUR);
    sites.requests = [];
    expect(await runLc()).toMatchObject({ status: "success", deferred: 0 });
    expect(detailRequests()).toBe(0);
  });

  it("the next daily cycle completes again instead of staying partial", async () => {
    sites.lc = Array.from({ length: 62 }, (_, i) => mismatched(i + 1));
    await runLc();
    clock.advance(HOUR);
    await runLc();
    for (let day = 0; day < 3; day++) {
      clock.advance(MIN_SOURCE_INTERVAL_SECONDS);
      expect(await runLc()).toMatchObject({ status: "partial", published: 0, deferred: 2 });
      clock.advance(HOUR);
      expect(await runLc()).toMatchObject({ status: "success", published: 0, deferred: 0 });
    }
  });

  it("a real title or date change, and a new announcement, are picked up by the next daily run", async () => {
    const normal = (n: number, o: Partial<FakeNews> = {}) => mismatched(n, { listTitle: undefined, ...o });
    sites.lc = [mismatched(1), normal(2), normal(3)];
    await runLc();

    // 剛驗證完就改：下一次每日執行（最短間隔）就要抓到
    clock.advance(60);
    sites.lc = [
      mismatched(1, { title: "語言中心誠徵助理教授（延長收件）", listTitle: "【徵才】誠徵助理教授（延長收件）" }),
      normal(2, { title: "語言中心公告（更正）" }),
      normal(3, { date: "2026-09-15" }),
      normal(4),
    ];
    clock.advance(MIN_SOURCE_INTERVAL_SECONDS - 60);
    expect(await runLc()).toMatchObject({ status: "success", published: 4 });
    expect(lcEntity(1)).toMatchObject({ version: 2, title: "語言中心誠徵助理教授（延長收件）" });
    expect(lcEntity(2)).toMatchObject({ version: 2, title: "語言中心公告（更正）" });
    expect(lcEntity(3)).toMatchObject({ version: 2, published_at: "2026-09-14T16:00:00.000Z" });
    expect(lcEntity(4).version).toBe(1);
  });

  it("new announcements do not wait for the cooldown", async () => {
    sites.lc = [mismatched(1)];
    await runLc();
    clock.advance(HOUR);
    sites.lc.push(mismatched(2));
    sites.requests = [];
    expect(await runLc()).toMatchObject({ status: "success", published: 1 });
    expect(detailRequests()).toBe(1);
  });

  it("a forced re-verification still re-fetches records inside the cooldown", async () => {
    sites.lc = [mismatched(1), mismatched(2)];
    await runLc();
    clock.advance(HOUR);
    sites.requests = [];
    await runIngestion(deps, { sourceIds: ["lc-announcements"], trigger: "test", reverifyBefore: clock.nowIso() });
    expect(detailRequests()).toBe(2);
  });

  it("the cooldown ends before the next daily run and after verified_at becomes writable", () => {
    // 太長：每日執行時還在冷卻，真的變更要多等一天；太短：重抓後 verified_at 不會更新，又回到每輪重抓
    expect(LIST_MISMATCH_COOLDOWN_SECONDS).toBeLessThan(MIN_SOURCE_INTERVAL_SECONDS);
    expect(LIST_MISMATCH_COOLDOWN_SECONDS).toBeGreaterThan(REVERIFY_WRITE_INTERVAL_SECONDS);
  });
});

describe("hourly run: pending sources do not starve due sources", () => {
  /** 所有來源都在 startedAgo 前跑過；pending 指定還有內文沒抓完的來源。 */
  async function seed(overrides: Record<string, { hoursAgo: number; pending?: number }>) {
    const now = Date.parse(clock.nowIso());
    for (const s of enabledSources()) {
      const o = overrides[s.id] ?? { hoursAgo: 0.1 };
      const at = new Date(now - o.hoursAgo * HOUR * 1000).toISOString();
      await deps.store.ensureSource(s, at);
      await deps.store.markStarted(s.id, at);
      await deps.store.setSourceResult(s.id, o.pending ? "partial" : "success", at, o.pending ?? 0);
    }
  }
  /** 這次排程實際執行的來源，依執行順序。 */
  async function runOrder(): Promise<string[]> {
    const summaries = await runScheduled(SOURCE_CRON, deps);
    return summaries.map(
      (s) => db.rows<{ source_id: string }>(`SELECT source_id FROM ingestion_items WHERE run_id = '${s.runId}' LIMIT 1`)[0]!.source_id,
    );
  }

  it("one pending source goes first, then the longest-overdue sources, then the other pending ones", async () => {
    await seed({
      "osa-announcements": { hoursAgo: 3, pending: 5 },
      "oaa-announcements": { hoursAgo: 2, pending: 5 },
      "oa-announcements": { hoursAgo: 1, pending: 5 },
      "ord-announcements": { hoursAgo: 30 },
      "oga-announcements": { hoursAgo: 48 },
    });
    expect(await runOrder()).toEqual([
      "osa-announcements",
      "oga-announcements",
      "ord-announcements",
      "oaa-announcements",
      "oa-announcements",
    ]);
  });

  it("with nothing due, pending sources can use the whole run", async () => {
    await seed({
      "osa-announcements": { hoursAgo: 3, pending: 5 },
      "oaa-announcements": { hoursAgo: 2, pending: 5 },
      "oa-announcements": { hoursAgo: 1, pending: 5 },
    });
    expect(await runOrder()).toEqual(["osa-announcements", "oaa-announcements", "oa-announcements"]);
  });

  it("a pending source that has waited longer than the daily interval queues with the due ones", async () => {
    await seed({
      "osa-announcements": { hoursAgo: 60, pending: 5 },
      "oaa-announcements": { hoursAgo: 40, pending: 5 },
      "ord-announcements": { hoursAgo: 30 },
      "oga-announcements": { hoursAgo: 50 },
    });
    expect(await runOrder()).toEqual(["osa-announcements", "oga-announcements", "oaa-announcements", "ord-announcements"]);
  });
});
