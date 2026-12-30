import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CanonicalStore } from "../../src/db/canonical-store";
import { runScheduled, SOURCE_CRON } from "../../src/ingestion";
import {
  MAX_CONSECUTIVE_UNREACHABLE,
  MIN_SOURCE_INTERVAL_SECONDS,
  MISSING_RUNS_THRESHOLD,
  pickDueSource,
  runIngestion,
  type IngestionDeps,
} from "../../src/ingestion/run-ingestion";
import { enabledSources, getSource } from "../../src/ingestion/source-registry";
import { makeOdt } from "../helpers/attachment-fixtures";
import { TestD1 } from "../helpers/d1-shim";
import { FakeStrapi, FixedClock, MemoryRawArchive, publication, routedFetch } from "../helpers/fixtures";
import { FakeSites, lcId } from "../helpers/html-fixtures";

/**
 * 2026-12-30：資管所網站從 Cloudflare 疑似整站逾時，22 頁各等滿 20 秒約 7.7 分鐘，
 * 排程執行到一半被終止，連失敗結果都沒有寫入。
 */

const MIS = "mis-site-pages";
const mis = getSource(MIS)!;
const PAGES = mis.entrypoints.length;
const STOPPED = /source stopped after 3 consecutive timeouts\/connection failures, \d+ queued requests not sent/;

type Behaviour = "ok" | "timeout" | "network" | "badPage" | number;
let db: TestD1;
let clock: FixedClock;
let sites: FakeSites;
let deps: IngestionDeps;
/** 送到資管所與語言中心的請求；behave 決定第幾個請求（從 0 起算）怎麼回應。 */
let requests: string[];
let behave: (index: number, path: string) => Behaviour;
const originalTimeout = mis.fetch.timeoutMs;

beforeEach(() => {
  mis.fetch.timeoutMs = 5; // 真的走 fetchSource 的逾時，不必等 20 秒
  db = new TestD1();
  clock = new FixedClock();
  sites = new FakeSites();
  requests = [];
  behave = () => "ok";
  const normal = routedFetch(new FakeStrapi([]), sites);
  deps = {
    store: new CanonicalStore(db.asD1()),
    archive: new MemoryRawArchive(),
    fetch: async (request) => {
      const url = new URL(request.url);
      if (!["www.mis.ntpu.edu.tw", "lc.ntpu.edu.tw"].includes(url.hostname)) return normal(request);
      const kind = behave(requests.length, url.pathname);
      requests.push(url.pathname);
      if (kind === "timeout") return new Promise<Response>(() => {});
      if (kind === "network") throw new TypeError("connection refused");
      if (typeof kind === "number") return new Response("err", { status: kind });
      if (kind === "badPage") return new Response("<html></html>", { headers: { "content-type": "text/html" } });
      return normal(request);
    },
    clock,
    environment: "test",
    sleep: async () => undefined,
  };
});
afterEach(() => {
  mis.fetch.timeoutMs = originalTimeout;
});

const run = (id = MIS) => runIngestion(deps, { sourceIds: [id], trigger: "test" });
const sourceRow = (id = MIS) =>
  db.rows<{ last_run_status: string; last_attempt_at: string; last_success_at: string | null; pending_count: number }>(
    `SELECT last_run_status, last_attempt_at, last_success_at, pending_count FROM sources WHERE id = '${id}'`,
  )[0]!;
const pages = () => db.rows<{ status: string; missing_runs: number }>("SELECT status, missing_runs FROM entities WHERE source_unit = 'mis'");

describe("a whole site that cannot be reached", () => {
  for (const kind of ["timeout", "network"] as const) {
    it(`stops after ${MAX_CONSECUTIVE_UNREACHABLE} requests and still records the result (${kind})`, async () => {
      behave = () => kind;
      const summary = await run();
      expect(requests).toHaveLength(MAX_CONSECUTIVE_UNREACHABLE);
      expect(summary).toMatchObject({ status: "failed", requests: 3, fetched: 0, failed: 3 });
      expect(summary.errors.at(-1)!.message).toMatch(STOPPED);
      expect(summary.errors.at(-1)!.message).toContain(`${PAGES - 3} queued requests not sent`);
      expect(sourceRow()).toEqual({ last_run_status: "failed", last_attempt_at: clock.nowIso(), last_success_at: null, pending_count: 0 });
      const items = db.rows<{ error_code: string; error_message: string }>("SELECT error_code, error_message FROM ingestion_items");
      expect(items).toHaveLength(3);
      expect(items.every((i) => i.error_code === (kind === "timeout" ? "FETCH_TIMEOUT" : "DEPENDENCY_UNAVAILABLE"))).toBe(true);
      expect(items.filter((i) => STOPPED.test(i.error_message))).toHaveLength(1);
      expect(db.rows("SELECT status FROM ingestion_runs")).toEqual([{ status: "failed" }]);
    });
  }

  for (const status of [521, 522, 523, 524]) {
    it(`HTTP ${status} is Cloudflare failing to reach the site: stops and records the result`, async () => {
      behave = () => status;
      const summary = await run();
      expect(requests).toHaveLength(MAX_CONSECUTIVE_UNREACHABLE);
      expect(summary).toMatchObject({ status: "failed", requests: 3, fetched: 0, failed: 3 });
      expect(summary.errors.at(-1)).toMatchObject({ code: "FETCH_HTTP_ERROR", message: expect.stringMatching(STOPPED) });
      expect(summary.errors[0]!.message).toBe(`HTTP ${status}`);
      expect(sourceRow()).toEqual({ last_run_status: "failed", last_attempt_at: clock.nowIso(), last_success_at: null, pending_count: 0 });
      expect(db.rows("SELECT error_code FROM ingestion_items")).toHaveLength(3);
    });
  }

  it("timeouts, connection failures and HTTP 521-524 add up to one count", async () => {
    const mixed: Behaviour[] = ["ok", "timeout", 522, "network"];
    behave = (i) => mixed[i] ?? "ok";
    const summary = await run();
    expect(requests).toHaveLength(4);
    expect(summary).toMatchObject({ status: "partial", fetched: 1, failed: 3 });
    expect(summary.errors.at(-1)!.message).toMatch(STOPPED);
  });

  it("never marks collected pages as missing, however many days it lasts, and recovers by itself", async () => {
    expect((await run()).status).toBe("success");
    const collected = pages();
    expect(collected.length).toBeGreaterThan(15);
    const lastSuccess = sourceRow().last_success_at;

    behave = () => "timeout";
    for (let day = 0; day <= MISSING_RUNS_THRESHOLD; day++) {
      clock.advance(86_400);
      expect((await run()).metrics.missing_count).toBe(0);
    }
    expect(pages()).toEqual(collected);
    expect(sourceRow()).toMatchObject({ last_run_status: "failed", last_success_at: lastSuccess });

    behave = () => "ok";
    clock.advance(86_400);
    expect((await run()).status).toBe("success");
  });

  it("pages collected before the site went away are kept: partial", async () => {
    behave = (i) => (i < 5 ? "ok" : "timeout");
    const summary = await run();
    expect(requests).toHaveLength(5 + 3);
    expect(summary).toMatchObject({ status: "partial", fetched: 5, published: 5 });
    expect(sourceRow()).toMatchObject({ last_run_status: "partial", last_success_at: null, pending_count: 0 });
  });
});

describe("a complete list followed by unreachable detail pages", () => {
  it("does not judge what disappeared, not even a record gone from the list, until a run that is not cut short", async () => {
    const news = (n: number) => ({ id: lcId(n), title: `公告 ${n}`, date: "2026-09-01", body: "<p>內文。</p>" });
    const gone = () => db.rows(`SELECT status, missing_runs FROM entities WHERE stable_key = 'lc:${lcId(2)}'`)[0];
    sites.lc = [news(1), news(2)];
    await run("lc-announcements");
    sites.lc = [news(1), ...Array.from({ length: 10 }, (_, i) => news(i + 3))];
    clock.advance(86_400);
    behave = (_, path) => (path.endsWith("news_in.jsp") ? "network" : "ok");
    const summary = await run("lc-announcements");
    expect(summary.errors.at(-1)!.message).toMatch(STOPPED);
    expect(summary.metrics.missing_count).toBe(0);
    expect(gone()).toEqual({ status: "active", missing_runs: 0 });

    clock.advance(86_400);
    behave = () => "ok";
    await run("lc-announcements");
    expect(gone()).toEqual({ status: "active", missing_runs: 1 });
  });
});

describe("failures that must not stop the source", () => {
  it("one page timing out does not affect the others", async () => {
    behave = (i) => (i === 4 ? "timeout" : "ok");
    const summary = await run();
    expect(requests).toHaveLength(PAGES);
    expect(summary).toMatchObject({ status: "partial", failed: 1, published: PAGES - 1 });
    expect(summary.errors[0]!.message).toBe("timed out after 5ms");
  });

  it("a success in between restarts the count", async () => {
    behave = (i) => (i % 3 === 2 ? "ok" : "timeout");
    await run();
    expect(requests).toHaveLength(PAGES);
  });

  for (const kind of [404, 500, 502, 503, 520, 525, "badPage"] as const) {
    it(`${kind} means the host answered: every page is still tried`, async () => {
      behave = () => kind;
      await run();
      expect(requests).toHaveLength(PAGES);
      requests = [];
      behave = (i) => (i % 3 === 2 ? kind : "timeout");
      await run();
      expect(requests).toHaveLength(PAGES);
    });
  }

  it("manual files are read from R2, not from a website: every file is still tried", async () => {
    // 沒有設定 R2 manual/：每個檔案都是 DEPENDENCY_UNAVAILABLE，但不是連不上官網
    // （目前的人工來源都不到 4 個檔案，暫時把 FAQ 檔案清單加長才驗得到）
    const source = enabledSources().find((s) => s.adapter.kind === "manual-faq")!;
    const adapter = source.adapter;
    if (adapter.kind !== "manual-faq") throw new Error("no manual-faq source");
    const original = adapter.files;
    adapter.files = Array(5).fill(original[0]!);
    try {
      const summary = await run(source.id);
      expect(summary.requests).toBe(5);
      expect(summary.errors.map((e) => e.code)).toEqual(Array(5).fill("DEPENDENCY_UNAVAILABLE"));
    } finally {
      adapter.files = original;
    }
  });

  it("Workers AI failing after a successful download is not the site being unreachable", async () => {
    const files = Array.from({ length: 6 }, (_, i) => ({ name: `poster_${i}.png`, url: `/uploads/poster_${i}.png` }));
    const strapi = new FakeStrapi([], { ord_ntpu: [publication(1, { files })] });
    let downloads = 0;
    deps.fetch = async (request) => {
      if (new URL(request.url).hostname === "api-carrier.ntpu.edu.tw") return strapi.fetch(request);
      downloads++;
      return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } });
    };
    await run("ord-announcements");
    const summary = await run("announcement-attachments"); // deps.ai 沒有設定
    expect(downloads).toBe(6);
    expect(summary.errors.map((e) => e.code)).toEqual(Array(6).fill("DEPENDENCY_UNAVAILABLE"));
  });

  it("three timeouts on the last pages leave nothing to stop", async () => {
    behave = (i) => (i >= PAGES - 3 ? "timeout" : "ok");
    const summary = await run();
    expect(requests).toHaveLength(PAGES);
    expect(summary.errors.some((e) => STOPPED.test(e.message))).toBe(false);
  });
});

describe("scheduling after an early stop", () => {
  it("a source with a backlog waits for the next daily run instead of retrying as pending", async () => {
    sites.lc = Array.from({ length: 130 }, (_, i) => ({ id: lcId(i + 1), title: `公告 ${i + 1}`, date: "2026-09-01", body: "<p>內文。</p>" }));
    for (const s of enabledSources()) {
      await deps.store.ensureSource(s, clock.nowIso());
      await deps.store.markStarted(s.id, clock.nowIso());
    }
    const lc = "lc-announcements";
    behave = (_, path) => (path.endsWith("news_in.jsp") ? "network" : "ok");
    const summary = await run(lc);
    // 列表成功、內文連不上：摘要仍看得到還有 70 則沒輪到，但不記待續
    expect(summary).toMatchObject({ status: "partial", published: 0, failed: 3, deferred: 70 });
    expect(sourceRow(lc)).toMatchObject({ last_run_status: "partial", pending_count: 0 });
    clock.advance(16 * 60);
    expect(await pickDueSource(deps.store, clock.nowIso())).toBeNull();

    // 下一次每日排程會再挑到，沒抓的內文也會重新挑出
    clock.advance(MIN_SOURCE_INTERVAL_SECONDS);
    behave = () => "ok";
    expect(await run(lc)).toMatchObject({ status: "partial", published: 60, deferred: 70 });
    expect(sourceRow(lc).pending_count).toBe(70);
  });

  it("the sources after it in the same hourly run are still processed", async () => {
    const now = Date.parse(clock.nowIso());
    const hoursAgo: Record<string, number> = { [MIS]: 48, "ord-announcements": 40, "lc-site-pages": 30 };
    for (const s of enabledSources()) {
      const at = new Date(now - (hoursAgo[s.id] ?? 0.1) * 3_600_000).toISOString();
      await deps.store.ensureSource(s, at);
      await deps.store.markStarted(s.id, at);
      await deps.store.setSourceResult(s.id, "success", at, 0);
    }
    behave = (_, path) => (mis.entrypoints.includes(path) ? "timeout" : "ok");
    const summaries = await runScheduled(SOURCE_CRON, deps);
    expect(summaries.map((s) => s.requests).slice(0, 1)).toEqual([3]);
    expect(summaries).toHaveLength(3);
    for (const id of Object.keys(hoursAgo)) expect(sourceRow(id).last_attempt_at).toBe(clock.nowIso());
    expect(sourceRow(MIS).last_run_status).toBe("failed");
    expect(sourceRow("lc-site-pages").last_run_status).toBe("success");
  });
});

describe("announcement attachments (all on one file host)", () => {
  const SOURCE = "announcement-attachments";
  let fileRequests: string[];
  let hostUp: boolean;

  beforeEach(async () => {
    fileRequests = [];
    hostUp = true;
    const file = (n: number) => ({ name: `file_${n}.odt`, url: `/uploads/file_${n}.odt` });
    const first = publication(1, { files: [1, 2].map(file) });
    const strapi = new FakeStrapi([], { ord_ntpu: [first] });
    deps.fetch = async (request) => {
      const url = new URL(request.url);
      if (url.hostname === "api-carrier.ntpu.edu.tw") return strapi.fetch(request);
      fileRequests.push(url.pathname);
      if (!hostUp) throw new TypeError("connection refused");
      return new Response(makeOdt([`附件內容 ${url.pathname}`]), { headers: { "content-type": "application/vnd.oasis.opendocument.text" } });
    };
    await run("ord-announcements");
    await run(SOURCE);
    // 之後又多了 8 個附件，檔案主機連不上
    strapi.bySite = { ord_ntpu: [first, publication(2, { files: [3, 4, 5, 6, 7, 8, 9, 10].map(file) })] };
    clock.advance(86_400);
    await run("ord-announcements");
    fileRequests = [];
    hostUp = false;
  });

  it("stops early, keeps collected attachments, and leaves the untried files for the next run", async () => {
    const before = db.rows("SELECT stable_key, status, missing_runs FROM entities WHERE entity_type = 'attachment'");
    expect(before).toHaveLength(2);
    const summary = await run(SOURCE);
    expect(fileRequests).toHaveLength(3);
    expect(summary).toMatchObject({ status: "failed", metrics: { missing_count: 0 } });
    expect(summary.errors.at(-1)!.message).toMatch(STOPPED);
    expect(db.rows("SELECT stable_key, status, missing_runs FROM entities WHERE entity_type = 'attachment'")).toEqual(before);

    // 沒送出的 5 個不算失敗，主機恢復後下一輪就抓；失敗的 3 個依既有規則隔一天再試
    hostUp = true;
    clock.advance(3600);
    fileRequests = [];
    await run(SOURCE);
    expect(fileRequests).toHaveLength(5);
    clock.advance(86_400);
    fileRequests = [];
    await run(SOURCE);
    expect(fileRequests).toHaveLength(3);
  });
});
