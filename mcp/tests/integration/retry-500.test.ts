import { expect, it } from "vitest";
import { CanonicalStore } from "../../src/db/canonical-store";
import { runIngestion } from "../../src/ingestion/run-ingestion";
import { enabledSources } from "../../src/ingestion/source-registry";
import { TestD1 } from "../helpers/d1-shim";
import { FixedClock, MemoryRawArchive } from "../helpers/fixtures";
import { academicFixture } from "../helpers/wp-academic-fixtures";

/** 每個網址的前 failures 次請求回 status，之後正常。 */
function setup(failures: number, status = 500) {
  const db = new TestD1();
  const seen = new Map<string, number>();
  const sleeps: number[] = [];
  const deps = {
    store: new CanonicalStore(db.asD1()), archive: new MemoryRawArchive(), clock: new FixedClock(), environment: "test",
    sleep: async (ms: number) => void sleeps.push(ms),
    fetch: async (request: Request) => {
      const n = (seen.get(request.url) ?? 0) + 1;
      seen.set(request.url, n);
      return n <= failures ? new Response("error", { status }) : academicFixture(new URL(request.url))!;
    },
  };
  const run = (id: string, maxRequests?: number) => runIngestion(deps, { sourceIds: [id], trigger: "test", maxRequests });
  return { db, seen, sleeps, run };
}

it("recovers from intermittent 500s on the CL site at the normal pace", async () => {
  const t = setup(1);
  expect(await t.run("cl-announcements")).toMatchObject({ status: "success", failed: 0 });
  expect(t.db.count("entities")).toBe(2);
  const requests = [...t.seen.values()].reduce((a, b) => a + b, 0);
  expect(t.sleeps).toEqual(Array(requests - 1).fill(1000));
});

it("gives up after three retries and publishes nothing", async () => {
  const t = setup(99);
  expect(await t.run("cl-announcements")).toMatchObject({ status: "failed" });
  expect([...t.seen.values()]).toEqual([4]);
  expect(t.db.count("entities")).toBe(0);
});

it.each([403, 429, 503])("never retries HTTP %i", async (status) => {
  const t = setup(1, status);
  expect(await t.run("cl-announcements")).toMatchObject({ status: "failed" });
  expect([...t.seen.values()]).toEqual([1]);
});

it("counts retries toward the request limit", async () => {
  const t = setup(99);
  await t.run("cl-announcements", 2);
  expect([...t.seen.values()]).toEqual([2]);
});

it("is off for every other source", async () => {
  expect(enabledSources().filter((s) => s.fetch.retriesOn500).map((s) => s.id).sort()).toEqual(["cl-announcements", "cl-site-pages"]);
  const t = setup(1);
  expect(await t.run("ipug-announcements")).toMatchObject({ status: "failed" });
  expect([...t.seen.values()]).toEqual([1]);
});
