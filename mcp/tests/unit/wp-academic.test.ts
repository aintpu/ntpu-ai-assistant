import { describe, expect, it } from "vitest";
import { adapterFor } from "../../src/ingestion/adapters";
import { newsSites, pageParsers } from "../../src/ingestion/adapters/wp-academic";
import { getSource } from "../../src/ingestion/source-registry";
import { resolveRequestUrl } from "../../src/ingestion/url-policy";
import { academicFixture, clStory, clTimeline } from "../helpers/wp-academic-fixtures";

describe("academic WordPress", () => {
  it.each(Object.keys(newsSites))("ingests every fixture for %s", async (unit) => {
    for (const suffix of ["announcements", "site-pages"]) {
      const source = getSource(`${unit}-${suffix}`)!;
      const nowIso = "2026-12-30T00:00:00Z";
      const ctx = { source, nowIso, activeCount: async () => 0, known: async () => new Map() };
      const steps = [...adapterFor(source).start(source, nowIso)];
      let records = 0;
      for (const step of steps) {
        const url = resolveRequestUrl(source, step.request);
        const response = academicFixture(url)!;
        expect(response.ok).toBe(true);
        expect(source.fetch.acceptedContentTypes).toContain(response.headers.get("content-type")?.split(";")[0]);
        const outcome = await step.handle(new Uint8Array(await response.arrayBuffer()), ctx);
        expect(outcome.rejected).toEqual([]);
        records += outcome.records.length;
        steps.push(...(outcome.next ?? []));
      }
      expect(records).toBeGreaterThan(0);
      const cfg = source.adapter;
      if (cfg.kind === "html-pages" && "pages" in cfg) expect(records).toBe(cfg.pages.length);
    }
  });

  it("reads EE dates and pagination without following off-site links", () => {
    const list = newsSites.ee.parseList(`<table><tbody>
      <tr><td>2026年3月8日</td><td><a href="https://ee.ntpu.edu.tw/?p=7436">招生</a></td></tr>
      <tr><td><a href="https://other.example/?p=1">外部</a></td></tr></tbody></table>
      <ul class="pagination"><li><a href="/?page_id=1503&n=20">末頁</a></li></ul>`);
    expect(list).toEqual({ items: [{ id: "ee0007436", title: "招生", date: "2026-03-08" }], external: 1, totalPages: 20 });
    expect(() => newsSites.ee.detailRequest("cl0007436")).toThrow();
    expect(academicFixture(new URL("https://other.example/"))).toBeUndefined();
  });

  it("preserves the www.cl permalink and strips editor markup", () => {
    const url = "https://www.cl.ntpu.edu.tw/about-us/";
    const page = pageParsers.cl(JSON.stringify({
      title: { rendered: "About &amp; News" }, link: url, modified_gmt: "2026-10-01T00:00:00",
      content: { rendered: "<style>ignore</style><p>中文系</p>" },
    }));
    expect(page).toMatchObject({ title: "About & News", url, updatedAt: "2026-10-01T00:00:00.000Z", bodyHtml: "<p>中文系</p>" });
    expect(() => newsSites.fach.parseList("<html/>")).toThrow();
  });

  describe("CL timeline announcements", () => {
    const source = getSource("cl-announcements")!;
    const nowIso = "2026-12-30T00:00:00Z";

    /** 依序走完整個來源；pages 是目前官網列表各頁的內容。 */
    async function crawl(pages: string[], known = new Map()) {
      const ctx = { source, nowIso, activeCount: async () => known.size, known: async () => known };
      const steps = [...adapterFor(source).start(source, nowIso)];
      const paths: string[] = [];
      const seen: string[] = [];
      const records = [];
      for (const step of steps) {
        const url = resolveRequestUrl(source, step.request);
        paths.push(url.pathname);
        const list = /^\/announcements-2\/(?:page\/(\d+)\/)?$/.exec(url.pathname);
        const text = list ? pages[Number(list[1] ?? 1) - 1]! : await academicFixture(url)!.text();
        const outcome = await step.handle(new TextEncoder().encode(text), ctx);
        expect(outcome.rejected).toEqual([]);
        records.push(...outcome.records);
        seen.push(...(outcome.seenIds ?? []));
        steps.push(...(outcome.next ?? []));
      }
      return { paths, seen, records };
    }

    it("discovers a new story without a code change and fetches only that one", async () => {
      const before = await crawl([clTimeline([{ id: 9670 }])]);
      expect(before.records.map((r) => r.id)).toEqual(["cl0009670", "cl0008554"]);
      const known = new Map(before.records.map((r) => [r.id, { title: r.title, publishedAt: r.publishedAt, verifiedAt: nowIso }]));
      const after = await crawl([clTimeline([{ id: 9999, date: "2026-12-29" }, { id: 9670 }])], known);
      expect(after.records.map((r) => r.id)).toEqual(["cl0009999"]);
      expect(after.records[0]).toMatchObject({
        publishedAt: "2026-12-28T16:00:00.000Z", sourceUrl: "https://www.cl.ntpu.edu.tw/timeline/9999/",
      });
      // 沒重抓的舊公告仍算存在，不會被當成下架。
      expect(after.seen).toEqual(expect.arrayContaining(["cl0009670", "cl0008554"]));
    });

    it("follows every list page and keeps one copy of a repeated story", async () => {
      const { paths, records } = await crawl([clTimeline([{ id: 9732 }, { id: 9670 }], 2), clTimeline([{ id: 9670 }, { id: 9100 }], 2)]);
      expect(paths.slice(0, 2)).toEqual(["/announcements-2/", "/announcements-2/page/2/"]);
      expect(records.map((r) => r.id)).toEqual(["cl0009732", "cl0009670", "cl0009100", "cl0008554"]);
    });

    it("excludes header, footer, author and off-site links", () => {
      const list = newsSites.cl.parseList(clTimeline([{ id: 9732 }, { id: 9000, href: "https://other.example/timeline/9000/" }]));
      expect(list.items.map((i) => i.id)).toEqual(["cl0009732"]);
      expect(list.external).toBe(1);
      const detail = newsSites.cl.parseDetail(clStory(9732, "<p>內文</p>"), "cl0009732");
      expect(detail).toMatchObject({ title: "申請公告", bodyHtml: "<p>內文</p>" });
    });

    it("keeps the poster of an image-only story", async () => {
      const poster = "https://www.cl.ntpu.edu.tw/wp-content/uploads/2026/12/招生.png";
      const { records } = await crawl([clTimeline([{ id: 9732, poster }, { id: 9670 }])]);
      expect(records[0]!.payload).toMatchObject({ attachments: [{ name: "招生.png", url: new URL(poster).href }] });
      expect(records[1]!.payload).toMatchObject({ attachments: [] });
    });

    it("reports drift instead of silently returning nothing", () => {
      expect(() => newsSites.cl.parseList("<main>改版</main>")).toThrow("CL stories");
      expect(() => newsSites.cl.parseList(clTimeline([{ id: 9732, date: "昨天" }]))).toThrow("CL story date");
      expect(() => newsSites.cl.parseDetail(clStory(1), "cl0009732")).toThrow("CL story");
    });

    it("registers only list pages and story paths", () => {
      for (const path of ["/", "/checkout/", "/announcements-2/page/0/", "/timeline/", "/timeline/a/b/", "/timeline/../wp-admin/"]) {
        expect(() => resolveRequestUrl(source, { path }), path).toThrow();
      }
    });
  });
});
