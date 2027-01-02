import { beforeEach, describe, expect, it } from "vitest";
import { CanonicalStore } from "../../src/db/canonical-store";
import { runIngestion, type IngestionDeps } from "../../src/ingestion/run-ingestion";
import { gmbaDate } from "../../src/ingestion/adapters/html-sites";
import { TestD1 } from "../helpers/d1-shim";
import { FakeStrapi, FixedClock, MemoryRawArchive, routedFetch } from "../helpers/fixtures";
import { FakeSites } from "../helpers/html-fixtures";

// 2026-11-03 加入的商學院單位：IEMBA、金融科技中心（/fintech/ 子目錄）、GMBA（JSP）、電子商務研究中心（Google 協作平台）、
// 企業永續發展研究中心（靜態頁＋data.json）
let db: TestD1;
let deps: IngestionDeps;

beforeEach(() => {
  db = new TestD1();
  deps = {
    store: new CanonicalStore(db.asD1()),
    archive: new MemoryRawArchive(),
    fetch: routedFetch(new FakeStrapi([]), new FakeSites()),
    clock: new FixedClock(),
    environment: "test",
    sleep: async () => {},
  };
});

const rows = (unit: string) =>
  db.rows<{ entity_type: string; stable_key: string; title: string; source_url: string; payload_json: string }>(
    `SELECT entity_type, stable_key, title, source_url, payload_json FROM entities WHERE source_unit = '${unit}' AND status = 'active' ORDER BY stable_key`,
  );

describe("Department of Economics (Rpage CMS) added 2026-11-13", () => {
  it("dates come from the list; embedded PDFs become attachments", async () => {
    await runIngestion(deps, { sourceIds: ["econ-announcements"], trigger: "test" });
    const news = rows("econ");
    expect(news.map((r) => r.stable_key)).toEqual(["econ:econ0001381", "econ:econ0001384"]);
    const first = news.find((r) => r.stable_key === "econ:econ0001384")!;
    expect(first.source_url).toBe("https://econ.ntpu.edu.tw/p/406-1001-1384.php");
    const payload = JSON.parse(first.payload_json);
    expect(payload.publishedAt).toBe("2026-10-13T16:00:00.000Z");
    expect(payload.attachments.map((a: { url: string }) => a.url)).toContain("https://econ.ntpu.edu.tw/var/file/1/1001/img/1.pdf");
  });

  it("menu pages merge their ajax tab blocks (POST with the page as Referer) into one record", async () => {
    await runIngestion(deps, { sourceIds: ["econ-site-pages"], trigger: "test" });
    const regs = rows("econ").find((r) => r.source_url === "https://econ.ntpu.edu.tw/p/412-1001-111.php")!;
    const body = JSON.parse(regs.payload_json).bodyText as string;
    expect(body).toContain("經濟學系學生事務委員會組織章程");
    expect(body).not.toContain("友善列印");
    expect(rows("econ").length).toBeGreaterThan(30);
  });
});

describe("College of Business units added 2026-11-03", () => {
  it("fintech pages and news live under /fintech/ on the College of Business host", async () => {
    await runIngestion(deps, { sourceIds: ["fintech-site-pages", "fintech-announcements"], trigger: "test" });
    const got = rows("fintech");
    const pages = got.filter((r) => r.entity_type === "page");
    expect(pages).toHaveLength(5);
    expect(pages.every((r) => r.source_url.startsWith("https://www.aacsb.ntpu.edu.tw/fintech/page.php?id="))).toBe(true);
    const news = got.filter((r) => r.entity_type === "announcement");
    expect(news.map((r) => r.source_url)).toContain(`https://www.aacsb.ntpu.edu.tw/fintech/view.php?id=${btoa("3")}`);
  });

  it("IEMBA uses the shared college site", async () => {
    await runIngestion(deps, { sourceIds: ["iemba-site-pages", "iemba-announcements"], trigger: "test" });
    const got = rows("iemba");
    expect(got.filter((r) => r.entity_type === "page")).toHaveLength(7);
    expect(got.some((r) => r.entity_type === "announcement" && r.title.startsWith("學系公告"))).toBe(true);
  });

  it("GMBA news dates come from the np_id timestamp; external list links are skipped", async () => {
    expect(gmbaDate("NP1791882343315")).toBe("2026-10-13");
    expect(gmbaDate("NP12")).toBe("");
    await runIngestion(deps, { sourceIds: ["gmba-announcements", "gmba-site-pages"], trigger: "test" });
    const news = rows("gmba").filter((r) => r.entity_type === "announcement");
    expect(news).toHaveLength(1);
    expect(news[0]!.source_url).toBe("https://www.gmba.ntpu.edu.tw/web/news/news_in.jsp?np_id=NP1791882343315");
    expect(JSON.parse(news[0]!.payload_json).publishedAt).toBe("2026-10-12T16:00:00.000Z");
    expect(rows("gmba").filter((r) => r.entity_type === "page").length).toBeGreaterThan(10);
  });

  it("E-Business Research Center reads Google Sites sections, with a readable home title", async () => {
    await runIngestion(deps, { sourceIds: ["ebrc-site-pages"], trigger: "test" });
    const got = rows("ebrc");
    expect(got).toHaveLength(3);
    expect(got.map((r) => r.title)).toContain("電子商務研究中心簡介");
    expect(JSON.parse(got[0]!.payload_json).bodyText).toContain("電子商務研究中心工作計畫");
  });

  it("Corporate Sustainability: static pages drop header/footer; team and news come from data.json", async () => {
    await runIngestion(deps, { sourceIds: ["ccs-site-pages", "ccs-announcements"], trigger: "test" });
    const got = rows("ccs");
    const pages = got.filter((r) => r.entity_type === "page");
    expect(pages).toHaveLength(21);
    const team = pages.find((r) => r.title === "組織成員名單")!;
    expect(team.source_url).toBe("https://ccs.ntpu.edu.tw/pages/about/organization.html");
    expect(JSON.parse(team.payload_json).bodyText).toContain("王小明 教授；職務：主任；簡介：國立臺北大學金融與合作經營學系特聘教授，研究永續金融。；電子郵件：x@gm.ntpu.edu.tw");
    const other = JSON.parse(pages.find((r) => r.title === "企業永續頁面")!.payload_json).bodyText as string;
    expect(other).not.toContain("頁首");
    expect(other).not.toContain("頁尾");
    const news = got.filter((r) => r.entity_type === "announcement");
    expect(news).toHaveLength(1);
    expect(news[0]!.source_url).toBe("https://ccs.ntpu.edu.tw/pages/news/news-detail.html?id=27");
    expect(JSON.parse(news[0]!.payload_json).bodyText).toContain("第二段");
  });
});

describe("College of Social Sciences departments added 2026-11-14", () => {
  it("social work and criminology walk every news category (with pages), dates and dfile attachments", async () => {
    await runIngestion(deps, { sourceIds: ["sw-announcements", "crm-announcements"], trigger: "test" });
    // 社工系 4 個分類（第一個兩頁）＝5 則；犯罪所 3 個分類（第一個兩頁）＝4 則
    expect(rows("sw").map((r) => r.stable_key)).toHaveLength(5);
    const crm = rows("crm");
    expect(crm).toHaveLength(4);
    const p = JSON.parse(crm[0]!.payload_json);
    expect(p.publishedAt).toBe("2026-09-30T16:00:00.000Z");
    expect(p.attachments[0].url).toContain("task=dfile");
    expect(crm[0]!.source_url).toMatch(/^https:\/\/crm\.ntpu\.edu\.tw\/index\.php\?option=module&lang=cht&task=pageinfo&id=\d+$/);
  });

  it("social work keeps only the past year: stops at the first page that is entirely older, and aged-out news stays active", async () => {
    const clock = new FixedClock();
    const ago = (days: number) => new Date(Date.parse(clock.nowIso()) - days * 86_400_000).toISOString().slice(0, 10);
    // 分類 5 共四頁：新、跨期限、全部過期、不該翻到；其他分類一頁、過期
    let list5: [number, string][][] = [
      [[901, ago(1)], [902, ago(100)]],
      [[903, ago(300)], [904, ago(400)]],
      [[905, ago(500)], [906, ago(600)]],
      [[907, ago(700)]],
    ];
    const dates = new Map(list5.flat().map(([id, d]) => [id, d]));
    const listed: string[] = [];
    deps.clock = clock;
    deps.fetch = async (request: Request) => {
      const q = new URL(request.url).searchParams;
      const wrap = (inner: string) =>
        new Response(`<html><head><title>x-國立臺北大學</title></head><body><div id="in_content">${inner}</div></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
      if (q.get("task") === "pageinfo") {
        return wrap(`<div class="newstitle02">公告 ${q.get("id")}<h1>${dates.get(Number(q.get("id")))}</h1></div><div class="edit"><p>${"公告內文。".repeat(10)}</p></div>`);
      }
      const page = Number(q.get("pages") ?? 1);
      listed.push(`${q.get("id")}:${page}`);
      const items = q.get("id") === "5" ? list5[page - 1]! : ([[800, ago(900)]] as [number, string][]);
      const pager = q.get("id") === "5" ? `<div class="pagenum"><a href="?pages=${list5.length}">末頁</a></div>` : "";
      return wrap(`<ul>${items.map(([id, d]) => `<li><span class="date">${d}</span><a href="/index.php?option=module&lang=cht&task=pageinfo&id=${id}">公告 ${id}</a></li>`).join("")}</ul>${pager}`);
    };
    const run = () => runIngestion(deps, { sourceIds: ["sw-announcements"], trigger: "test" });
    expect((await run()).status).toBe("success");
    expect(listed).toEqual(["5:1", "5:2", "5:3", "6:1", "7:1", "5430:1"]);
    const keys = () => rows("sw").map((r) => r.stable_key);
    expect(keys()).toEqual(["sw:sw0000901", "sw:sw0000902", "sw:sw0000903"]);

    // 100 天後 903 已超過一年、從列表上也看不到：保留；902 仍在期限內卻不見了：照常判為下架
    clock.advance(100 * 86_400);
    list5 = [[[901, dates.get(901)!]]];
    for (let i = 0; i < 4; i++) {
      await run();
      clock.advance(86_400);
    }
    expect(keys()).toEqual(["sw:sw0000901", "sw:sw0000903"]);
  });

  it("a module-cms news page without a title field falls back to the page <title>", async () => {
    const { HTML_SITES } = await import("../../src/ingestion/adapters/html-sites");
    const site = HTML_SITES["crm-module"];
    const res = await new FakeSites().fetch(new Request(site.detailUrl("crm0008798")));
    expect(site.parseDetail(await res.text(), "crm0008798")).toMatchObject({ title: "課程公告", date: "2026-06-12" });
  });

  it("module-cms pages follow sub-page links one level, without re-fetching configured pages", async () => {
    await runIngestion(deps, { sourceIds: ["sw-site-pages"], trigger: "test" });
    const urls = rows("sw").map((r) => r.source_url);
    expect(urls).toContain("https://sw.ntpu.edu.tw/index.php?option=module&lang=cht&task=pageinfo&id=7001");
    expect(urls.filter((u) => u.endsWith("task=showlist&id=21"))).toHaveLength(1);
    expect(urls).toContain("https://sw.ntpu.edu.tw/index.php?option=members&lang=cht&task=showlist&id=1");
  });

  it("sociology reads the Nuxt payload: first page of each category, external links skipped, data and member pages", async () => {
    await runIngestion(deps, { sourceIds: ["sociology-announcements", "sociology-site-pages"], trigger: "test" });
    const got = rows("sociology");
    const news = got.filter((r) => r.entity_type === "announcement");
    expect(news).toHaveLength(7);
    expect(news[0]!.source_url).toMatch(/^https:\/\/sociology\.ntpu\.edu\.tw\/news\/TagNews\d00$/);
    const teacher = got.find((r) => r.source_url === "https://sociology.ntpu.edu.tw/teacher?cate=1")!;
    expect(JSON.parse(teacher.payload_json).bodyText).toContain("王社會；教授；學歷：國立臺灣大學社會學博士");
    const thesis = got.find((r) => r.source_url === "https://sociology.ntpu.edu.tw/data/18?cate=88")!;
    expect(JSON.parse(thesis.payload_json).bodyText).toContain("碩士論文一（2026-09-09）");
  });

  it("law department reads its Nuxt payload: news, members with skills, chair, link cards and related news", async () => {
    await runIngestion(deps, { sourceIds: ["lawdept-announcements", "lawdept-site-pages"], trigger: "test" });
    const got = rows("lawdept");
    const news = got.filter((r) => r.entity_type === "announcement");
    expect(news).toHaveLength(1);
    expect(news[0]!.source_url).toBe("https://www.law.ntpu.edu.tw/news/LawNews0001");
    const body = (u: string) => JSON.parse(got.find((r) => r.source_url === u)!.payload_json).bodyText as string;
    expect(body("https://www.law.ntpu.edu.tw/teacher?cate=3")).toContain("王法律 Wang；教授；學歷：德國法學博士；專長：憲法、行政法");
    expect(got.find((r) => r.source_url === "https://www.law.ntpu.edu.tw/teacher/16")!.title).toBe("系主任：黃系主任");
    const center = body("https://www.law.ntpu.edu.tw/data/10");
    expect(center).toContain("馮聖晏：助理教授");
    expect(center).toContain("中心公告");
    expect(body("https://www.law.ntpu.edu.tw/history")).toContain("民國41年：成立司法行政科。");
  });

  it("the aging-and-community center PDF becomes a College of Social Sciences page", async () => {
    await runIngestion(deps, { sourceIds: ["social-sciences-center-docs"], trigger: "test" });
    const [page] = rows("social-sciences");
    expect(page!.title).toBe("社會科學學院高齡與社區研究中心簡介");
    expect(page!.source_url).toBe("https://cms-carrier.ntpu.edu.tw/uploads/_531a116c2f.pdf");
    expect(JSON.parse(page!.payload_json).bodyText).toContain("Aging and Community Research Center");
  });
});

describe("College of Public Affairs units added 2026-12-14", () => {
  const body = (got: ReturnType<typeof rows>, u: string) => JSON.parse(got.find((r) => r.source_url === u)!.payload_json).bodyText as string;

  it("finance reads /news and /data article lists (external links skipped), teacher duties and data categories", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["finc-announcements", "finc-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    const got = rows("finc");
    const news = got.filter((r) => r.entity_type === "announcement").map((r) => r.stable_key);
    expect(news).toContain("finc:fincFincNews0001");
    expect(news).toContain("finc:fincFincData0039");
    expect(news.some((k) => k.includes("FincExt"))).toBe(false);
    expect(body(got, "https://finc.ntpu.edu.tw/teacher?cate=1")).toContain("經歷：系主任");
    expect(body(got, "https://finc.ntpu.edu.tw/data/10?cate=39")).toContain("面試名單 39");
  });

  it("public administration dedupes articles shared across lists and titles pages by breadcrumb", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["pa-announcements", "pa-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    const got = rows("pa");
    const shared = got.filter((r) => r.stable_key === "pa:pa0005000");
    expect(shared).toHaveLength(1);
    expect(shared[0]!.source_url).toBe("https://pa.ntpu.edu.tw/news_detail?id=5000");
    expect(got.find((r) => r.source_url === "https://pa.ntpu.edu.tw/student_detail?id=5006")).toBeDefined();
    expect(got.find((r) => r.entity_type === "page")!.title).toBe("系所介紹：教育目標");
  });

  it("real estate reads JSP lists by dm_id with dates, and detail pages by np_no", async () => {
    await runIngestion(deps, { sourceIds: ["rebe-announcements"], trigger: "test" });
    const first = rows("rebe").find((r) => r.stable_key === "rebe:rebeNP1735034035081")!;
    expect(first.source_url).toBe("https://www.rebe.ntpu.edu.tw/web/news/news_in.jsp?np_no=NP1735034035081");
    expect(JSON.parse(first.payload_json).bodyText).toContain("不動產系公告內文");
  });

  it("WordPress institutes read posts and pages through the REST API, with the official link", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["up-announcements", "inrm-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    const posts = rows("up");
    expect(posts.map((r) => r.stable_key)).toEqual(["up:up0000011", "up:up0000012"]);
    expect(posts[0]!.source_url).toBe("https://urbanplanning.ntpu.edu.tw/?p=11");
    expect(JSON.parse(posts[0]!.payload_json).bodyText).not.toContain(".x{}");
    const page = rows("inrm")[0]!;
    expect(page.source_url).toMatch(/^https:\/\/inrm\.ntpu\.edu\.tw\/about-\d+\/$/);
    expect(page.title).toBe("研究所簡介");
  });
});

describe("College of EECS departments added 2026-12-15", () => {
  it("CSIE reads every category list on one page, merges duplicates, and keeps faculty pages whose index bar is unclosed", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["csie-announcements", "csie-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    const got = rows("csie");
    const news = got.filter((r) => r.entity_type === "announcement");
    expect(news.map((r) => r.stable_key)).toEqual(["csie:csie0002302", "csie:csie0002305", "csie:csie0002306", "csie:csie0002307", "csie:csie0002354"]);
    const first = news.find((r) => r.stable_key === "csie:csie0002354")!;
    expect(first.title).toBe("資工系公告 2354");
    expect(first.source_url).toBe("https://www.csie.ntpu.edu.tw/pages_detail/2354");
    expect(JSON.parse(first.payload_json).attachments.map((a: { url: string }) => a.url)).toEqual(["https://www.csie.ntpu.edu.tw/uploads/file/a.pdf"]);
    const faculty = got.find((r) => r.source_url === "https://www.csie.ntpu.edu.tw/pages/1")!;
    expect(faculty.title).toBe("師資簡介：專任教授");
    expect(JSON.parse(faculty.payload_json).bodyText).toContain("姓名：王資工 教授");
    expect(got.find((r) => r.source_url === "https://www.csie.ntpu.edu.tw/pages_detail/2286")!.title).toBe("修業辦法：資工系公告 2286");
  });

  it("communication engineering stops paging at the first empty page and titles pages from the configured menu name", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["ce-announcements", "ce-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    const got = rows("ce");
    expect(got.filter((r) => r.entity_type === "announcement").map((r) => r.stable_key)).toEqual(["ce:ce0000011", "ce:ce0000012", "ce:ce0000021", "ce:ce0000031"]);
    const post = got.find((r) => r.stable_key === "ce:ce0000011")!;
    expect(post.source_url).toBe("https://www.ce.ntpu.edu.tw/mods/basic/post.php?id=11");
    expect(JSON.parse(post.payload_json).attachments.map((a: { url: string }) => a.url)).toEqual(["https://www.ce.ntpu.edu.tw/files/rule.pdf"]);
    expect(got.find((r) => r.source_url === "https://www.ce.ntpu.edu.tw/mods/basic/content_left.php?left=10")!.title).toBe("榮譽榜");
  });
});

describe("Department of Electrical Engineering (root path only) added 2026-12-30", () => {
  it("reads the paged news table, posts and pages under /?page_id=", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["ee-announcements", "ee-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    const got = rows("ee");
    const news = got.filter((r) => r.entity_type === "announcement");
    expect(news.map((r) => [r.stable_key, r.source_url])).toEqual([
      ["ee:ee0007001", "https://ee.ntpu.edu.tw/?p=7001"],
      ["ee:ee0007002", "https://ee.ntpu.edu.tw/?p=7002"],
    ]);
    const post = JSON.parse(news[0]!.payload_json);
    expect(post.publishedAt).toBe("2026-10-31T16:00:00.000Z");
    expect(post.attachments).toHaveLength(1);
    const page = got.find((r) => r.source_url === "https://ee.ntpu.edu.tw/?page_id=3864")!;
    expect(page.title).toBe("碩士班：課程規劃");
    expect(page.payload_json).not.toMatch(/側邊選單|重複的分類/);
  });
});

describe("Teacher Education Center and university research centers added 2026-12-30", () => {
  const news = (unit: string) =>
    rows(unit)
      .filter((r) => r.entity_type === "announcement")
      .map((r) => [r.title, r.source_url, JSON.parse(r.payload_json).publishedAt]);

  it("tec reads every list page, drops the view counter and overrides a generic page title", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["tec-announcements", "tec-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0, quarantined: 0 });
    expect(news("tec")).toEqual([
      ["師培公告 1", "https://tec.ntpu.edu.tw/announcement-detail.php?id=1", "2026-12-10T16:00:00.000Z"],
      ["師培公告 2", "https://tec.ntpu.edu.tw/announcement-detail.php?id=2", "2026-12-11T16:00:00.000Z"],
    ]);
    const got = rows("tec");
    const post = got.find((r) => r.stable_key === "tec:tec0000001")!;
    expect(post.payload_json).not.toContain("瀏覽次數");
    expect(JSON.parse(post.payload_json).attachments).toEqual([{ name: "簡章", url: "https://tec.ntpu.edu.tw/backend/uploads/posts/a.pdf" }]);
    const faq = got.find((r) => r.source_url === "https://tec.ntpu.edu.tw/cus-page.php?slug=66")!;
    expect(faq.title).toBe("實習問答");
    expect(faq.payload_json).not.toMatch(/關鍵字搜尋|首頁/);
  });

  it("cgcss only takes the site's own news links", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["cgcss-announcements", "cgcss-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    expect(news("cgcss").map((n) => [n[0], n[1]])).toEqual([
      ["永續公告 1383", "https://cgcss.ntpu.edu.tw/view.php?id=MTM4Mw=="],
      ["永續公告 1384", "https://cgcss.ntpu.edu.tw/view.php?id=MTM4NA=="],
    ]);
    expect(rows("cgcss").some((r) => r.entity_type === "page")).toBe(true);
  });

  it("pubfin merges both lists, including the second content block, and dates come from the file name", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["pubfin-announcements", "pubfin-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    expect(news("pubfin").map((n) => [n[1], n[2]])).toEqual([
      ["https://www.pubfin.ntpu.edu.tw/news_20170122-2.html", "2017-01-21T16:00:00.000Z"],
      ["https://www.pubfin.ntpu.edu.tw/news_20170926.html", "2017-09-25T16:00:00.000Z"],
      ["https://www.pubfin.ntpu.edu.tw/news_20201111.html", "2020-11-10T16:00:00.000Z"],
    ]);
    expect(rows("pubfin").find((r) => r.source_url.endsWith("/about3-5.html"))!.title).toBe("社會安全組");
  });

  it("haishan strips page-builder shortcodes", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["haishan-announcements", "haishan-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    expect(news("haishan")).toHaveLength(2);
    const page = rows("haishan").find((r) => r.entity_type === "page")!;
    expect(page.payload_json).not.toMatch(/vc_|JTND/);
  });

  it("ai4x takes the list from its JSON file and rejects slugs that are not plain names", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["ai4x-announcements", "ai4x-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    expect(news("ai4x")).toEqual([["中心正式營運", "https://ai4x.ntpu.edu.tw/zh/news/2026-08-01-center-launch.html", "2026-07-31T16:00:00.000Z"]]);
    expect(rows("ai4x").find((r) => r.source_url.endsWith("/objectives.html"))!.title).toBe("成立目的");
  });
});

describe("Bilingual Education, Institutional Research and the Extension Education section added 2027-01-02", () => {
  const news = (unit: string) =>
    rows(unit)
      .filter((r) => r.entity_type === "announcement")
      .map((r) => [r.title, r.source_url, JSON.parse(r.payload_json).publishedAt]);

  it("beo walks every section; undated training posts use the creation time in the id", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["beo-announcements", "beo-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0, quarantined: 0 });
    expect(news("beo")).toEqual([
      ["專區文章", "https://beo.ntpu.edu.tw/web/focus/focus_in.jsp?cp_no=CP1773126613446", "2026-03-09T16:00:00.000Z"],
      ["雙語公告", "https://beo.ntpu.edu.tw/web/news/news_in.jsp?np_no=NP1790000000001", "2026-11-30T16:00:00.000Z"],
      ["雙語公告", "https://beo.ntpu.edu.tw/web/news/news_in.jsp?np_no=NP1790000000002", "2026-11-30T16:00:00.000Z"],
      ["專區文章", "https://beo.ntpu.edu.tw/web/train/train_in.jsp?cp_id=CP1785307333027", "2026-07-28T16:00:00.000Z"],
    ]);
    const post = JSON.parse(rows("beo").find((r) => r.stable_key === "beo:beon1790000000001")!.payload_json);
    expect(post.attachments).toEqual([{ name: "附件", url: "https://beo.ntpu.edu.tw/uploads/news/tw/a.pdf" }]);
    const download = rows("beo").find((r) => r.title === "雙語化學習辦公室下載專區：教師相關")!;
    expect(JSON.parse(download.payload_json).links[0].name).toContain("全英語教學助理補助申請實施辦法");
  });

  it("ir survives unbalanced closing tags and unclosed attachment links", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["ir-announcements", "ir-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0, quarantined: 0 });
    expect(news("ir")).toEqual([["校務研究公告", "https://www.ir.ntpu.edu.tw/news_detail.php?id=741", "2026-12-07T16:00:00.000Z"]]);
    const post = JSON.parse(rows("ir").find((r) => r.entity_type === "announcement")!.payload_json);
    expect(post.bodyText).toContain("研討會說明");
    expect(post.bodyText).not.toContain("頁尾");
    expect(post.attachments.map((a: { name: string }) => a.name)).toEqual(["附件1", "附件2"]);
  });

  it("dce belongs to eec: each listed course becomes one page, and the scam link is removed", async () => {
    const summary = await runIngestion(deps, { sourceIds: ["dce-site-pages"], trigger: "test" });
    expect(summary).toMatchObject({ status: "success", failed: 0 });
    const got = rows("eec");
    expect(got.filter((r) => r.source_url.includes("list.php")).map((r) => [r.title, r.source_url])).toEqual([
      ["課程 946", "https://dce.ntpu.edu.tw/list.php?p=946"],
      ["課程 3352", "https://dce.ntpu.edu.tw/list.php?p=3352"],
    ]);
    expect(got.map((r) => r.title)).toContain("推廣教育組－分頁3");
    expect(got.map((r) => r.payload_json).join("")).not.toMatch(/mlgbstock|隱藏/);
  });
});

describe("html news: one unparseable detail page", () => {
  it("is quarantined instead of failing the run, and is not re-fetched on the next run", async () => {
    const sites = new FakeSites();
    const inner = sites.fetch;
    // 金融系內文 2 號回傳沒有 div.main 的頁面
    deps.fetch = routedFetch(new FakeStrapi([]), {
      fetch: async (r: Request) => {
        const u = new URL(r.url);
        if (u.hostname === "coop.ntpu.edu.tw" && u.pathname === "/view.php" && atob(u.searchParams.get("id") ?? "") === "2") {
          return new Response("<html><body>維護中</body></html>", { headers: { "content-type": "text/html" } });
        }
        return inner(r);
      },
    });
    const first = await runIngestion(deps, { sourceIds: ["coop-announcements"], trigger: "test" });
    expect(first.status).toBe("success");
    expect(first.quarantined).toBe(1);
    const reasons = db.rows<{ reason: string }>("SELECT reason FROM quarantined_records WHERE source_id = 'coop-announcements'");
    expect(reasons[0]!.reason).toContain("unparseable detail");
    const second = await runIngestion(deps, { sourceIds: ["coop-announcements"], trigger: "test" });
    expect(second.fetched).toBe(1);
  });
});
