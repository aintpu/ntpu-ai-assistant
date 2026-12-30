import { expect, it } from "vitest";
import { CanonicalStore } from "../../src/db/canonical-store";
import { newsSites, pageParsers } from "../../src/ingestion/adapters/php-academic";
import { runIngestion } from "../../src/ingestion/run-ingestion";
import { TestD1 } from "../helpers/d1-shim";
import { FakeStrapi, FixedClock, MemoryRawArchive, routedFetch } from "../helpers/fixtures";
import { FakeSites } from "../helpers/html-fixtures";
import { academicFixture } from "../helpers/php-academic-fixtures";

it.each(["history", "dafl"] as const)("%s ingests all tabs, deduplicates posts and resolves attachments", async (unit) => {
  const db = new TestD1();
  const deps = {
    store: new CanonicalStore(db.asD1()),
    archive: new MemoryRawArchive(),
    fetch: routedFetch(new FakeStrapi([]), new FakeSites()),
    clock: new FixedClock(),
    environment: "test",
    sleep: async () => {},
  };
  const summary = await runIngestion(deps, { sourceIds: [`${unit}-announcements`, `${unit}-site-pages`], trigger: "test" });
  expect(summary).toMatchObject({ status: "success", failed: 0 });
  const rows = db.rows<{ entity_type: string; payload_json: string }>("SELECT entity_type, payload_json FROM entities WHERE status = 'active' ORDER BY stable_key");
  const news = rows.filter((row) => row.entity_type === "announcement").map((row) => JSON.parse(row.payload_json));
  expect(news.map((post) => post.id)).toEqual([`${unit}0000290`, `${unit}0000291`]);
  const site = newsSites[unit];
  expect(news[0]).toMatchObject({
    sourceUrl: `${site.origin}/pages_detail.php?q=290`,
    publishedAt: "2026-10-05T16:00:00.000Z",
    attachments: [{ name: "報名表", url: `${site.origin}/uploads/file/form.pdf` }],
  });
  const pages = rows.filter((row) => row.entity_type === "page").map((row) => JSON.parse(row.payload_json));
  expect(pages).toHaveLength(unit === "history" ? 27 : 16);
  expect(pages.every((page) => !/其他分頁|頁尾/.test(page.bodyText))).toBe(true);
  const list = site.parseList(await academicFixture(new URL("/page.php?id=102&ids=1", site.origin))!.text());
  expect(list.external).toBe(1);
  expect(list.items[0]!.title).toBe(news[0].title);
});

it("rejects unrecognized layouts instead of returning another tab or an empty list", () => {
  expect(academicFixture(new URL("https://example.org/page.php"))).toBeUndefined();
  expect(() => pageParsers.history('<div id="tabsNavigation1"><h1>第一頁</h1></div>', "/page.php", { ids: "2" })).toThrow(/missing PHP page/);
  expect(() => newsSites.dafl.parseList("<html></html>")).toThrow(/missing PHP news/);
});
