import { describe, expect, it } from "vitest";
import { adapterFor } from "../../src/ingestion/adapters";
import { newsSites, pageParsers } from "../../src/ingestion/adapters/wp-academic";
import { getSource } from "../../src/ingestion/source-registry";
import { resolveRequestUrl } from "../../src/ingestion/url-policy";
import { academicFixture } from "../helpers/wp-academic-fixtures";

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
});
