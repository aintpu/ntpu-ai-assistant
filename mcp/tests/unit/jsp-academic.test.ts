import { describe, expect, it } from "vitest";
import { newsSites, pageParsers, sources } from "../../src/ingestion/adapters/jsp-academic";
import { htmlToText } from "../../src/ingestion/html-text";
import { resolveRequestUrl } from "../../src/ingestion/url-policy";
import { academicFixture } from "../helpers/jsp-academic-fixtures";

const definitions = sources({
  methods: ["GET"], timeoutMs: 10000, maxResponseBytes: 1000000, acceptedContentTypes: ["text/html"],
  userAgent: "test", followRedirects: false, maxRedirects: 0, minIntervalMs: 500,
}, "all", { schedule: "daily", maxStalenessSeconds: 86400 });

describe("academic JSP", () => {
  it("only serves the five configured hosts", () => {
    expect(definitions).toHaveLength(10);
    expect(academicFixture(new URL("https://www.gmba.ntpu.edu.tw/"))).toBeUndefined();
  });

  it.each(definitions)("resolves and parses every fixture for $id", async (source) => {
    const unit = source.sourceUnit as keyof typeof newsSites;
    const read = async (request: { path: string; query?: Record<string, string> }) => {
      const url = resolveRequestUrl(source, request);
      const response = academicFixture(url);
      expect(response?.ok, url.href).toBe(true);
      return response!.text();
    };
    if (source.adapter.kind === "html-pages" && source.adapter.site === unit) {
      for (const p of source.adapter.pages) {
        const result = pageParsers[unit](await read(p));
        expect(result.title).toContain("課程介紹");
        expect(htmlToText(result.bodyHtml).length).toBeGreaterThan(50);
      }
      return;
    }
    const site = newsSites[unit];
    for (let i = 0; i < site.listCount!; i++) {
      const list = site.parseList(await read(site.listRequest(1, i)));
      expect(list.external).toBe(0);
      expect(list.items).toHaveLength(1);
      const item = list.items[0]!;
      expect(item.date).toBe("2026-10-13");
      const request = site.detailRequest(item.id);
      expect(resolveRequestUrl(source, request).href).toBe(site.detailUrl(item.id));
      const detail = site.parseDetail(await read(request), item.id);
      expect(detail.title).toBe(item.title);
      expect(detail.date).toBe(item.date);
      expect(detail.bodyHtml).toContain("申請資格");
    }
  });

  it("deduplicates, ignores sidebar stories and reads pagination even from script handlers", () => {
    const card = (href: string) => `<div class="indexNewsBottom"><a href="${href}"><div class="indexNewsTit">News</div></a></div>`;
    const href = "../news/news_in.jsp?np_id=NP1798006316518";
    const result = newsSites.aiam.parseList(`<div class="right"><div class="inNewsArea">
      ${card(href)}${card(href)}${card("https://example.org/web/news/news_in.jsp?np_id=NP1798006316518")}
      </div>${card("news_in.jsp?np_id=NP1791871722992")}</div><script>goselectedpage(9)</script>`);
    expect(result).toEqual({ items: [{ id: "NP1798006316518", title: "News", date: "2026-12-23" }], external: 1, totalPages: 9 });
  });

  it("keeps both languages, resolves attachments and uses the published date", () => {
    const result = newsSites.clc.parseDetail(`<div class="right"><div class="right_title">
      <h2>Course</h2><span>課程</span><div class="news_date">2026/10/05</div></div>
      <div class="right_contentBg"><section class="text_area">Schedule</section>
      <section class="text_area">課表<a href="/schedule.pdf">下載</a><script>alert(1)</script></section></div></div>`, "NP1798006316518");
    expect(result.title).toBe("Course 課程");
    expect(result.date).toBe("2026-10-05");
    expect(result.bodyHtml).toMatch(/Schedule.*課表/s);
    expect(result.bodyHtml).not.toContain("alert");
    expect(result.attachments).toEqual([{ name: "下載", url: "https://clc.ntpu.edu.tw/schedule.pdf" }]);
  });

  it("distinguishes an empty category from parser drift", () => {
    expect(newsSites.ssdm.parseList('<div class="right"><div class="inNewsArea"></div></div>').items).toEqual([]);
    expect(() => newsSites.ssdm.parseList("<div></div>")).toThrow();
    expect(() => pageParsers.icsi("<div></div>")).toThrow();
  });
});
