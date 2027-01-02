import { academicFixture as phpFixture } from "./php-academic-fixtures";
import { academicFixture as wpFixture } from "./wp-academic-fixtures";
import { academicFixture as jspFixture } from "./jsp-academic-fixtures";
import { makePdf } from "./attachment-fixtures";
/**
 * 依 2026-10-03 實際抓到的圖書館、語言中心頁面結構所寫的最小 HTML 樣本
 * （只保留 adapter 用到的元素與屬性，加上一些干擾用的外層結構）。
 */
export interface FakeNews {
  id: string;
  title: string;
  /** 列表上顯示的標題；沒給就和內文標題相同。 */
  listTitle?: string;
  /** YYYY-MM-DD */
  date: string;
  body: string;
  attachments?: { name: string; href: string }[];
  /** 列表上的連結改成外部網站（不是內文頁）。 */
  external?: boolean;
}

const LIB_SVC = "3c152b26c59f4dba96939df64e2edd2f";

export function libraryId(n: number): string {
  return n.toString(16).padStart(32, "a");
}

export function lcId(n: number): string {
  return `NP${String(1_790_000_000_000 + n)}`;
}

export function libraryListHtml(items: FakeNews[], page: number, totalPages: number, total: number): string {
  const rows = items
    .map(
      (n) => `<tr>
        <td data-title="標題："><a href="${
          n.external ? "https://www.canva.com/design/x" : `/singlehtml/${LIB_SVC};jsessionid=ABC123?cntId=${n.id}`
        }" title="${n.listTitle ?? n.title}">${n.listTitle ?? n.title}</a></td>
        <td data-title="發布日期："><span>${n.date}</span></td>
      </tr>`,
    )
    .join("\n");
  return `<!DOCTYPE html><html><head><title>最新消息</title><script>var x = "<tr>";</script></head><body>
    <header><a href="/">首頁</a></header>
    <form><input type="hidden" name="csrfToken" value="t"></form>
    <table class="table-list"><thead><tr><th>標題</th><th>發布日期</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="pagination">第 ${page} 頁，總共 ${totalPages} 頁，${total} 筆資料</div>
  </body></html>`;
}

export function libraryDetailHtml(n: FakeNews): string {
  const files = (n.attachments ?? [])
    .map((f) => `<li><a href="${f.href}" title="下載：${f.name}">${f.name}</a></li>`)
    .join("");
  return `<!DOCTYPE html><html><body>
    <h2 class="h2-page-title">${n.title}</h2>
    <div class="info"><span>發布日期：${n.date}</span><span>上架者：讀者服務組 分機 1234</span></div>
    <article>${n.body}</article>
    ${files ? `<div class="attachment"><ul>${files}</ul></div>` : ""}
    <footer>更新日期: ${n.date}</footer>
  </body></html>`;
}

export function lcListHtml(items: FakeNews[], totalPages: number): string {
  const list = items
    .map(
      (n) => `<div class="list">
        <div class="img"><img src="/uploads/news/tw/a.jpg"></div>
        <div class="info"><div class="title"> ${n.listTitle ?? n.title} </div><div class="date">${n.date.replaceAll("-", "/")}</div></div>
        <div class="more_btn"><a href="${n.external ? "https://forms.gle/x" : `../news/news_in.jsp?np_no=${n.id}`}">MORE</a></div>
      </div>`,
    )
    .join("\n");
  const pager = Array.from({ length: totalPages }, (_, i) => `<a href="javascript:goselectedpage(${i + 1})">${i + 1}</a>`).join("");
  return `<!DOCTYPE html><html><body>
    <div class="list_area">${list}</div>
    <div class="number_pageArea">${pager}</div>
  </body></html>`;
}

export function lcDetailHtml(n: FakeNews): string {
  const files = (n.attachments ?? []).map((f) => `<p><a href="${f.href}">${f.name}</a></p>`).join("");
  return `<!DOCTYPE html><html><body>
    <div class="titStyle1"><h2><!-- title -->${n.title}</h2></div>
    <div class="in_titStyle"><span>${n.date.replaceAll("-", "/")}</span></div>
    <section class="textArea">${n.body}${files}</section>
  </body></html>`;
}

const html = (body: string) =>
  new Response(body, { status: 200, headers: { "content-type": "text/html;charset=UTF-8" } });

/** 模擬圖書館與語言中心網站；記錄收到的請求。 */
/** 把一般物件編成 Nuxt 的 __NUXT_DATA__（devalue：每個值放進陣列、以索引互相參照）。 */
function nuxtPage(data: Record<string, unknown>): string {
  const arr: unknown[] = [];
  const put = (v: unknown): number => {
    const i = arr.length;
    arr.push(null);
    if (Array.isArray(v)) arr[i] = v.map(put);
    else if (v && typeof v === "object") arr[i] = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x)]));
    else arr[i] = v ?? null;
    return i;
  };
  put({ data });
  return `<html><body><div id="__nuxt"></div><script type="application/json" id="__NUXT_DATA__" data-ssr="true">${JSON.stringify(arr)}</script></body></html>`;
}

export class FakeSites {
  requests: string[] = [];
  constructor(
    public library: FakeNews[] = [],
    public lc: FakeNews[] = [],
  ) {}

  fetch = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    this.requests.push(`${request.method} ${url.pathname}${url.search}`);
    const academic = phpFixture(url) ?? wpFixture(url) ?? jspFixture(url);
    if (academic) return academic;
    if (url.hostname === "library.ntpu.edu.tw") {
      // 圖書館內容頁（library-web-pages）：列表型服務回一則，其餘單頁都回同一個版型
      if (!url.pathname.endsWith(LIB_SVC) && /^\/(single|multiple)html\//.test(url.pathname)) {
        const svc = url.pathname.split("/").pop()!;
        if (url.pathname.startsWith("/multiplehtml/") && request.method === "POST") {
          return html(`<p>總共 1 頁</p><table class="table-list"><tbody><tr><td data-title="標題："><a href="/singlehtml/${svc}?cntId=${"c".repeat(32)}" title="條目">條目</a></td></tr></tbody></table>`);
        }
        return html(`<h2 class="h2-page-title">圖書館頁面</h2><article>${"圖書館服務說明。".repeat(10)}</article>`);
      }
      if (url.pathname === `/multiplehtml/${LIB_SVC}`) {
        const page = Number(new URLSearchParams(await request.text()).get("page") ?? 1);
        const totalPages = Math.max(1, Math.ceil(this.library.length / 10));
        return html(libraryListHtml(this.library.slice((page - 1) * 10, page * 10), page, totalPages, this.library.length));
      }
      const item = this.library.find((n) => n.id === url.searchParams.get("cntId"));
      return item ? html(libraryDetailHtml(item)) : new Response("not found", { status: 404 });
    }
    if (url.hostname === "lc.ntpu.edu.tw") {
      // 語言中心內容頁（lc-site-pages）：同一個版型
      if (!url.pathname.startsWith("/web/news/")) {
        return html(`<div class="titStyle1"><h2>語言中心頁面</h2></div><div class="containerIn">${"語言中心課程與檢定說明。".repeat(10)}</div><div class="content">頁尾</div>`);
      }
      if (url.pathname === "/web/news/news.jsp") {
        const page = Number(url.searchParams.get("npage") ?? 1);
        const totalPages = Math.max(1, Math.ceil(this.lc.length / 6));
        return html(lcListHtml(this.lc.slice((page - 1) * 6, page * 6), totalPages));
      }
      const item = this.lc.find((n) => n.id === url.searchParams.get("np_no"));
      return item ? html(lcDetailHtml(item)) : new Response("not found", { status: 404 });
    }
    if (url.hostname === "www.aacsb.ntpu.edu.tw") {
      // 商學院：最新消息列表只連到 3 號；2 號是已刪除的空白頁；內容頁每組一個分頁。
      // 金融科技中心在 /fintech/ 子目錄，同一套版型（列表是 /fintech/index.php）
      const main = (inner: string) => `<html><body><div role="main" class="main">${inner}</div></body></html>`;
      const path = url.pathname.replace(/^\/fintech(?=\/)/, "");
      if (path === "/news.php" || (path === "/index.php" && path !== url.pathname)) return html(main(`<a href="view.php?id=${btoa("3")}">最新</a>`));
      if (path === "/view.php") {
        const n = Number(atob(url.searchParams.get("id") ?? ""));
        if (n === 2) return html(main(`<div class="blog-posts"><h3>最新消息</h3></div>`));
        return html(main(`<div class="blog-posts"><h3>最新消息</h3><article class="post"><div class="post-content"><h3>商學院公告 ${n}</h3></div></article><p>商學院第 ${n} 則公告內文。</p><p>刊登時間：2026-10-0${n} 10:00:00</p></div>`));
      }
      if (path === "/page.php") {
        const g = url.searchParams.get("id");
        return html(main(`<ul class="nav nav-tabs"><li class="active"><a href="#t1">第 ${g} 組</a></li></ul><div class="tab-pane active" id="t1">${"商學院介紹內容。".repeat(10)}</div>`));
      }
    }
    if (["www.dba.ntpu.edu.tw", "coop.ntpu.edu.tw", "www.stat.ntpu.edu.tw", "www.acc.ntpu.edu.tw", "lsm.ntpu.edu.tw", "giib.ntpu.edu.tw", "www.dma.ntpu.edu.tw", "iemba.ntpu.edu.tw"].includes(url.hostname)) {
      // 商學院所屬學系：首頁連到最新一則（企管系 nid 從 1000001 起編）；會計系最新消息直接在列表頁
      const main = (inner: string) => `<html><body><div role="main" class="main">${inner}</div></body></html>`;
      const nid = url.hostname.startsWith("www.dba");
      const first = nid ? 1_000_001 : 1;
      if (url.pathname === "/index.php") return html(main(`<a href="view.php?${nid ? "nid" : "id"}=${btoa(String(first + 1))}">最新</a>`));
      if (url.pathname === "/view.php") {
        const n = Number(atob(url.searchParams.get(nid ? "nid" : "id") ?? ""));
        return html(main(`<div class="blog-posts"><article class="post"><div class="post-content"><h3>學系公告 ${n}</h3><span>2026-10-0${n % 9 || 1}</span></div></article><p>學系公告內文。</p><center>預覽人數:${Date.now() % 1000}</center></div>`));
      }
      if (url.pathname === "/news.php" || url.pathname === "/r_news.php") {
        const n = url.pathname === "/news.php" ? 2004 : 1900 + Number(url.searchParams.get("tarea") ?? 0);
        return html(`<div class="modal" id="ssdefaultModal${n}"><h4 class="modal-title">會計系公告 ${n}</h4><div class="modal-body"><p>會計系公告內文。</p><p>刊登時間：2026-10-14 14:59:00</p></div></div>`);
      }
      if (url.pathname === "/page.php") {
        const g = url.searchParams.get("id");
        return html(main(`<ul class="nav nav-tabs"><li class="active"><a href="#t1">第 ${g} 組</a></li></ul><div class="tab-pane active" id="t1">${"學系介紹內容。".repeat(10)}</div>`));
      }
    }
    if (url.hostname === "www.mis.ntpu.edu.tw") {
      // 資管所 WordPress：sitemap 列 2 則文章；固定頁面都回同一個版型
      const page = (title: string, cls: string, body: string) =>
        `<html><body><nav>選單</nav><h1 class="entry-title">${title}</h1><div class="entry-content"><div class="${cls}">${body}</div></div></body></html>`;
      if (url.pathname === "/wp-sitemap-posts-post-1.xml") {
        return new Response(
          `<?xml version="1.0"?><urlset><url><loc>https://www.mis.ntpu.edu.tw/2026/10/06/intern/</loc></url><url><loc>https://www.mis.ntpu.edu.tw/2025/03/01/%e6%b4%bb%e5%8b%95/</loc></url></urlset>`,
          { headers: { "content-type": "application/xml; charset=UTF-8" } },
        );
      }
      const post = /^\/(\d{4})\/(\d{2})\/(\d{2})\//.exec(url.pathname);
      if (post) return html(page(`資管所公告 ${post[1]}`, "post-content", "<p>資管所公告內文。</p>"));
      return html(page(`資管所頁面 ${url.pathname}`, "x", `${"資訊管理研究所介紹。".repeat(10)}`));
    }
    if (url.hostname === "www.gmba.ntpu.edu.tw") {
      // GMBA（JSP）：最新消息一頁兩則；內容頁都回同一個版型
      const page = (title: string, body: string) =>
        `<html><body><div class="right"><div class="right_title"><h1> ${title}</h1></div><div class="text_area">${body}</div></div></body></html>`;
      if (url.pathname === "/web/news/news.jsp") {
        return html(
          `<div class="list"><div class="list_in"><div class="title"><a href="news_in.jsp?np_id=NP1791882343315"> 公告一</a></div></div></div>` +
            `<div class="list"><div class="list_in"><div class="title"><a href="https://example.com/x"> 外部連結</a></div></div></div>`,
        );
      }
      if (url.pathname === "/web/news/news_in.jsp") return html(page(`GMBA 公告 ${url.searchParams.get("np_id")}`, "<p>GMBA 公告內文。</p>"));
      return html(page("GMBA 頁面", "財務金融英語碩士學位學程介紹。".repeat(10)));
    }
    if (url.hostname === "ebrc.gm.ntpu.edu.tw") {
      return html(
        `<html><body><section><div role="main"><h1>工作計畫</h1></div></section><section>${"電子商務研究中心工作計畫。".repeat(10)}</section></body></html>`,
      );
    }
    if (url.hostname === "ccs.ntpu.edu.tw") {
      if (url.pathname === "/backend/data.json") {
        return new Response(
          JSON.stringify({
            news: [{ id: 27, title: "永續公告", date: "2024-11-05", content: "永續公告內文\n第二段" }],
            team: {
              center_members: [{ name: "王小明 教授", position: "主任", email: "x@gm.ntpu.edu.tw", bio: "國立臺北大學金融與合作經營學系特聘教授，研究永續金融。" }],
              advisors: [{ name: "李大華 博士", position: "諮詢顧問", phone: "(02)86741111分機66971" }],
            },
          }),
          { headers: { "content-type": "application/json" } },
        );
      }
      return html(`<html><head><title>企業永續頁面 - NTPU CCS</title></head><body><header>頁首</header><main>${"企業永續發展研究中心介紹。".repeat(10)}</main><footer>頁尾</footer></body></html>`);
    }
    if (url.hostname === "econ.ntpu.edu.tw") {
      // 經濟系 Rpage：所有公告（分類 32）兩則；選單頁 111 有一個以 ajax 載入的分頁區塊
      const row = (n: number, date: string) =>
        `<div class="mtitle">${date ? `<i class="mdate before">${date}</i>` : ""}<a href="https://econ.ntpu.edu.tw/p/406-1001-${n},r12.php?Lang=zh-tw">經濟系公告 ${n}</a></div>`;
      const list = (rows: string) => `<script>var o={totalPage:1}</script><div class="module module-rcglist"><section class="mb">${rows}</section></div>`;
      if (url.pathname === "/p/403-1001-32-1.php") return html(list(row(1384, "2026-10-14") + row(1381, "2026-10-01")));
      const detail = /^\/p\/406-1001-(\d+)\.php$/.exec(url.pathname);
      if (detail) {
        return html(`<div class="mpgtitle"><h2 class="hdline">經濟系公告 ${detail[1]}</h2></div><div class="mpgdetail"><div class="meditor"><p>經濟系公告內文。</p><iframe src="/var/file/1/1001/img/1.pdf"></iframe></div></div>`);
      }
      if (url.pathname === "/app/index.php") {
        if (request.method !== "POST" || !(request.headers.get("referer") ?? "").startsWith("https://econ.ntpu.edu.tw/p/412-1001-")) {
          return new Response("", { status: 404 });
        }
        return html(`<div class="module"><h2 class="mt-title">相關辦法 - 組織章程</h2><ul><li><a href="/var/file/1/1001/img/2.pdf">經濟學系學生事務委員會組織章程</a></li><li><a href="/var/file/1/1001/img/3.pdf">經濟學系系務會議組織章程</a></li><li><a href="/var/file/1/1001/img/4.pdf">經濟學系課程委員會組織章程</a></li></ul></div>`);
      }
      if (url.pathname.startsWith("/p/412-1001-")) {
        const tabs = url.pathname === "/p/412-1001-111.php"
          ? `<div class="module module-complex"><nav><ul><li><a href="#cmb_12_0">組織章程</a></li></ul></nav><div class="tab-content"><div class="tab-pane" id="cmb_12_0"><script>$.hajaxOpenUrl('/app/index.php?Action=mobileloadmod&Type=mobile_mnu_mstr&Nbr=39','#x')</script></div></div></div>`
          : `<div class="module module-cglist"><div class="meditor">${"經濟學系介紹內容。".repeat(10)}</div></div>`;
        return html(`<html><head><title>經濟系頁面 </title></head><body><main><div class="module module-path">首頁 > 頁面</div>${tabs}<div class="module module-misc">友善列印</div></main></body></html>`);
      }
    }
    if (url.hostname === "sociology.ntpu.edu.tw") {
      // 社會系 Nuxt：每個分類第一頁一則公告（第 8 類是外部連結）；內容頁都回同一份分類內容
      const cate = Number(url.searchParams.get("cate") ?? 0);
      if (url.pathname === "/news") {
        const item = cate === 8
          ? { id: 900, urltag: "ExtLink0001", title: "外部連結", post_date: "2026-11-01", url: "https://example.com" }
          : { id: 580 + cate, urltag: `TagNews${cate}00`, title: `社會系公告 ${cate}`, post_date: `2026-10-0${cate}`, url: null };
        return html(nuxtPage({ "resListzh-TW": { data: [item], total: 1 } }));
      }
      const news = /^\/news\/(TagNews\d00)$/.exec(url.pathname);
      if (news) {
        return html(nuxtPage({ "resDatazh-TW": { data: { title: `社會系公告 ${news[1]}`, post_date: "2026-10-01", content: [{ title: null, content: "<p>社會系公告內文。</p>" }] } } }));
      }
      if (url.pathname === "/teacher") {
        return html(nuxtPage({ "resCategoryzh-TW": { data: [{ id: 1, name: "專任教師" }] }, "resListzh-TW": { data: [{ name: "王社會", title: "教授", school: "國立臺灣大學社會學博士", phone: "67100", email: "a@gm.ntpu.edu.tw", skillName: "社會階層、社會研究方法" }] } }));
      }
      if (url.pathname.startsWith("/page/")) {
        return html(nuxtPage({ customDatanCCvQttlhMCN: { data: { name: "募款專區", content: [{ title: null, content: `<p>${"支持社會系發展。".repeat(10)}</p>` }] } } }));
      }
      return html(
        nuxtPage({
          dataType: { data: { name: "系所介紹" } },
          dataCategory: { data: [{ id: cate || 1, name: "沿革與現況", content: [{ title: "本系沿革", content: `<p>${"社會學系介紹內容。".repeat(10)}</p>` }], files: [] }] },
          dataList: { data: [{ title: "碩士論文一", sub_title: null, date_at: "2026-09-09 00:00:00", files: [{ title: "論文摘要", file_path: "https://sociology.ntpu.edu.tw/storage/media/a.pdf" }] }] },
        }),
      );
    }
    if (url.hostname === "www.law.ntpu.edu.tw") {
      // 法律系 Nuxt：兩個分類各一則公告（焦點那則是外部連結）；內容頁依路徑回不同資料
      const cate = url.searchParams.get("cate");
      if (url.pathname === "/news") {
        const item = cate === "2"
          ? { urltag: "LawExt00001", title: "外部連結", post_date: "2026-11-01", url: "https://reurl.cc/x" }
          : { urltag: "LawNews0001", sub_title: "講座", title: "法律系講座", post_date: "2026-11-27", url: null };
        return html(nuxtPage({ "newsFullListzh-TW": { data: [item], total: 1 } }));
      }
      if (url.pathname === "/news/LawNews0001") {
        return html(nuxtPage({ "newsContentListzh-TW": { data: { title: "法律系講座", sub_title: "講座", post_date: "2026-11-27", content: [{ title: null, content: "<p>地點：法學大樓413會議室</p>" }], files: [] } } }));
      }
      if (url.pathname === "/teacher") {
        return html(nuxtPage({ "teacherListzh-TW": { data: [{ name: "王法律", name_en: "Wang", title: "教授", categoryName: "專任教師", school: "德國法學博士", skillName: { "1": "憲法", "2": "行政法" }, email: "w@mail.ntpu.edu.tw" }] } }));
      }
      if (url.pathname.startsWith("/teacher/")) {
        return html(nuxtPage({ "teacherDatazh-TW": { data: { name: "黃系主任", title: "副教授", categoryName: "專任教師", content: [{ title: "服務經歷", content: `<p>${"訴願委員會委員。".repeat(10)}</p>` }], publish: "<p>期刊論文</p>" } } }));
      }
      if (url.pathname === "/history") {
        return html(nuxtPage({ "historyListzh-TW": { data: [{ name: "民國41年", description: "成立司法行政科。" }, { name: "民國44年", description: "升格為台灣省立法商學院法律學系，同時改為四年大學制。" }, { name: "民國60年", description: "改制為國立中興大學法律學系（下設法學組、司法組）。" }, { name: "大事紀", description: "" }] } }));
      }
      if (url.pathname.startsWith("/page/")) {
        return html(nuxtPage({ customDataX: { data: { name: "聯絡資訊", content: [{ title: null, content: `<p>${"法律學系辦公室。".repeat(10)}</p>` }] } } }));
      }
      return html(
        nuxtPage({
          "dataTypezh-TW": { data: { name: "基礎法學中心" } },
          "dataCategoryzh-TW": { data: [{ id: Number(cate ?? 72), name: "中心成員", files: [], content: [{ title: null, content: `<p>${"基礎法學中心介紹。".repeat(10)}</p>` }], pages: [{ title: "中心主任", content: [{ type: "3", title: null, content: [{ url: "/teacher/40", title: "馮聖晏", content: "助理教授" }] }], files: [] }] }] },
          "newsFullListzh-TW": { data: [{ title: "中心公告", post_date: "2026-09-03", urltag: "GRh5hDk2hmRN", url: null }], total: 1 },
        }),
      );
    }
    if (url.hostname === "sw.ntpu.edu.tw" || url.hostname === "crm.ntpu.edu.tw") {
      // 社工系（div#in_content、li 列表）與犯罪所（div.pageright、dl 列表）；第一個分類兩頁
      const sw = url.hostname.startsWith("sw.");
      const q = url.searchParams;
      const wrap = (inner: string) => (sw ? `<div id="in_content">${inner}</div>` : `<div class="pageright"><ol class="breadcrumb"><li>首頁</li></ol>${inner}</div>`);
      const page = (title: string, inner: string) => `<html><head><title>${title}-國立臺北大學</title></head><body>${wrap(inner)}</body></html>`;
      const link = (id: number) => `${url.origin}/index.php?option=module&lang=cht&task=pageinfo&id=${id}`;
      if (q.get("task") === "showlist" && q.get("option") === "module" && ["5", "6", "7", "5430", "95", "78", "79"].includes(q.get("id")!)) {
        const list = Number(q.get("id"));
        const p = Number(q.get("pages") ?? 1);
        const n = list * 10 + p;
        const row = sw ? `<li><span class="date">2026-10-0${p}</span><a href="${link(n)}">公告 ${n}</a></li>` : `<dl><dt>2026-10-0${p}</dt><dd><a href="${link(n)}">公告 ${n}</a></dd></dl>`;
        const pager = list === 5 || list === 95 ? `<div class="pagenum"><a href="${url.origin}/index.php?option=module&lang=cht&task=showlist&id=${list}&pages=2">2</a></div>` : "";
        return html(page("最新消息", `${sw ? `<ul>${row}</ul>` : row}${pager}`));
      }
      if (q.get("task") === "pageinfo") {
        const id = q.get("id")!;
        // 犯罪所 8798：沒有標題欄，標題只在 <title>
        if (id === "8798") return html(page("課程公告", `<div class="newslist3"><dl><dt>2026-06-12</dt></dl></div><div class="newscontent"><p>${"上課時間表。".repeat(10)}</p></div>`));
        const body = sw
          ? `<div class="newstitle02">公告 ${id}<h1>2026-10-01</h1></div><div class="edit"><p>${"系所公告內文。".repeat(10)}</p></div>`
          : `<div class="newslist3"><dl><dt>2026-10-01</dt><dd>公告 ${id}</dd></dl></div><div class="newscontent"><p>${"系所公告內文。".repeat(10)}</p></div><div class="newscontent_dl"><a href="${url.origin}/index.php?option=module&lang=cht&task=dfile&id=${id}&i=1" download="附件">附件</a></div>`;
        return html(page(`公告 ${id}`, body));
      }
      // 內容頁：課程資訊（社工系 38）是子頁連結清單
      if (sw && q.get("id") === "38") {
        return html(page("課程資訊", `<ul><li><a href="${link(7001)}">學士班課程</a></li><li><a href="https://sw.ntpu.edu.tw/index.php?option=module&lang=cht&task=showlist&id=21">系主任的話</a></li></ul>`));
      }
      return html(page("系所頁面", `<div class="edit">${"系所介紹內容。".repeat(10)}</div><div class="backbox">上一頁</div>`));
    }
    if (url.hostname === "finc.ntpu.edu.tw") {
      // 財政系 Nuxt：/news 每類一則（第 2 類是外部連結）；/data 分類頁回分類內容與文章清單
      const cate = url.searchParams.get("cate");
      if (url.pathname === "/news") {
        const item = cate === "2"
          ? { urltag: "FincExt0001", title: "外部連結", post_date: "2026-11-01", url: "https://example.com" }
          : { urltag: `FincNews000${cate}`, title: `財政系公告 ${cate}`, post_date: "2026-11-20", url: null };
        return html(nuxtPage({ "resListzh-TW": { data: [item], total: 1 } }));
      }
      const news = /^\/news\/(Finc[A-Za-z0-9]+)$/.exec(url.pathname);
      if (news) {
        return html(nuxtPage({ "resDatazh-TW": { data: { title: `財政系公告 ${news[1]}`, post_date: "2026-11-20", content: [{ title: null, content: "<p>財政系公告內文。</p>" }], files: [] } } }));
      }
      if (url.pathname.startsWith("/target/")) {
        return html(nuxtPage({ "resDatazh-TW": { data: { title: "系所簡介", content: [{ title: null, content: `<p>${"財政學系介紹。".repeat(10)}</p>` }], files: [] } } }));
      }
      if (url.pathname === "/teacher") {
        return html(nuxtPage({ "resCategoryzh-TW": { data: [{ id: 1, name: "專任教師" }, { id: 2, name: "兼任教師" }] }, "resListzh-TW": { data: [{ name: "王財政", title: "教授", school: "國立政治大學財政學博士", skillName: "租稅理論、地方財政、公共經濟學", duties: "系主任" }, { name: "李財政", title: "副教授", school: "美國伊利諾大學經濟學博士", skillName: "財政政策、社會保險" }] } }));
      }
      if (url.pathname.startsWith("/page/")) {
        return html(nuxtPage({ customDataFinc: { data: { name: "聯絡我們", content: [{ title: null, content: `<p>${"財政學系辦公室。".repeat(10)}</p>` }] } } }));
      }
      return html(
        nuxtPage({
          dataType: { data: { name: "招生資訊" } },
          dataCategory: { data: [{ id: Number(cate ?? 1), name: "學士班", content: [{ title: null, content: `<p>${"財政學系招生說明。".repeat(10)}</p>` }], files: [] }] },
          dataList: { data: [{ title: `面試名單 ${cate}`, newsUrltag: `FincData00${cate}`, date_at: "2026-10-10 00:00:00", categoryName: "學士班" }] },
        }),
      );
    }
    if (url.hostname === "pa.ntpu.edu.tw") {
      // 公行系 October：每個列表一則（最新消息與學制專區轉貼同一篇，以編號去重）；內容頁都回同一份
      const crumb = `<ol class="breadcrumb"><li>首頁</li><li>系所介紹</li><li>教育目標</li></ol>`;
      const detailPaths = ["/news_detail", "/student_detail", "/admission_detail", "/friend-detail", "/foundation-detail"];
      if (detailPaths.includes(url.pathname)) {
        const id = url.searchParams.get("id");
        return html(`${crumb}<div class="content-box"><div class="content-left"><h2>公行系公告 ${id}</h2><div class="tab-date">2026-11-0${Number(id) % 9 || 1}</div><p>公行系公告內文。</p></div></div>`);
      }
      const listPaths = ["/news", "/bachelor", "/extbachelor", "/master", "/insmaster", "/doctor", "/article-list", "/friend-articles", "/foundation-articles"];
      if (listPaths.includes(url.pathname) && url.searchParams.has("category_id")) {
        const c = Number(url.searchParams.get("category_id") || 99);
        const row = (id: number, path = "/news_detail") => `<a href="https://pa.ntpu.edu.tw${path}?id=${id}"><div class="tab-tit">公行系公告 ${id}</div><div class="tab-date">2026-11-01</div></a>`;
        return html(`<div class="content-box">${row(5000)}${row(5000 + c, url.pathname === "/news" ? "/news_detail" : "/student_detail")}<a href="https://forms.gle/x">外部表單</a></div>`);
      }
      return html(`${crumb}<div class="content-box"><h2>教育目標</h2><div class="content-left"><p>${"公共行政暨政策學系教育目標。".repeat(10)}</p></div></div>`);
    }
    if (url.hostname === "www.rebe.ntpu.edu.tw") {
      // 不動產系 JSP：每個列表一則；內文與內容頁同版型
      const page = (title: string, inner: string) => `<html><body><div class="crumb_area"><a>Home</a><span>${title}</span></div><div class="right_title">${title}</div><div class="right_contentBg">${inner}</div></body></html>`;
      const detail = /^\/web\/(news|student|study|alumns|research)\/\1_in\.jsp$/.exec(url.pathname);
      if (detail) return html(page(`不動產系公告 ${url.searchParams.get("np_no")}`, `<section class="text_area"><p>不動產系公告內文。</p></section>`));
      const dm = url.searchParams.get("dm_id");
      if (dm) {
        const key = `NP${dm.slice(2, 15)}`;
        return html(page("最新消息", `<a href="news_in.jsp?np_no=${key}"><div class="newsListIn"><div class="news_tit">不動產系公告 ${key}</div>2026.11.05</div></a>`));
      }
      return html(page("系所簡介", `<section class="text_area"><p>${"不動產與城鄉環境學系介紹。".repeat(10)}</p></section>`));
    }
    if (url.hostname === "urbanplanning.ntpu.edu.tw" || url.hostname === "inrm.ntpu.edu.tw" || url.hostname === "haishan.ntpu.edu.tw") {
      // WordPress REST：文章兩篇；頁面依編號回同一份內容
      const route = url.searchParams.get("rest_route") ?? "";
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json; charset=UTF-8" } });
      if (route === "/wp/v2/posts") {
        return json(url.searchParams.get("offset") === "0" ? [{ id: 11, date: "2026-11-02T10:00:00", title: { rendered: "研究所公告 11" } }, { id: 12, date: "2026-11-03T10:00:00", title: { rendered: "研究所公告 12" } }] : []);
      }
      const post = /^\/wp\/v2\/posts\/(\d+)$/.exec(route);
      if (post) return json({ id: Number(post[1]), date: "2026-11-02T10:00:00", title: { rendered: `研究所公告 ${post[1]}` }, content: { rendered: "<p>研究所公告內文。</p><style>.x{}</style>" }, link: `${url.origin}/?p=${post[1]}` });
      const pg = /^\/wp\/v2\/pages\/(\d+)$/.exec(route);
      if (pg) return json({ id: Number(pg[1]), title: { rendered: "研究所簡介" }, content: { rendered: `<p>[vc_row][vc_column]${"研究所介紹內容。".repeat(10)}[vc_raw_html]JTNDc3R5bGU=[/vc_raw_html][/vc_column][/vc_row]</p>` }, link: `${url.origin}/about-${pg[1]}/`, modified_gmt: "2026-10-01T00:00:00" });
    }
    if (url.hostname === "www.csie.ntpu.edu.tw") {
      // 資工系：每個分類一頁列出全部（系所公告與演講資訊有一則重複）；師資頁的姓名索引沒有結束標籤
      const page = (inner: string) => `<html><body><div class="content-box">${inner}</div><footer>頁尾</footer></body></html>`;
      const list = /^\/pages\/(7|5|2|6)$/.exec(url.pathname);
      if (list) {
        const row = (n: number, date: string) => `<div class="list"><a href="//www.csie.ntpu.edu.tw/pages_detail/${n}">[${date}] <b>資工系公告 ${n}</b></a></div>`;
        return html(page(`<h1>系所公告</h1><div class="content">${row(2300 + Number(list[1]), "2026-12-0" + list[1])}${row(2354, "2026-12-08")}</div>`));
      }
      const detail = /^\/pages_detail\/(\d+)$/.exec(url.pathname);
      if (detail) return html(page(`<h1>修業辦法</h1><h3>資工系公告 ${detail[1]}<h4></h4><div class="border"></div></h3><div class="content"><p>${"資工系內文說明。".repeat(8)}</p><a href="//www.csie.ntpu.edu.tw/uploads/file/a.pdf">附件</a></div>`));
      return html(page(`<h1>師資簡介</h1><div class="linkbar"><a href="#王資工">王資工</a><h2 class="text-center">專任教授</h2><div class="panel"><p>姓名：王資工 教授</p><p>專 長：${"演算法、資訊安全、".repeat(6)}</p></div></div>`));
    }
    if (url.hostname === "www.ce.ntpu.edu.tw") {
      // 通訊系：系辦公告兩頁，分頁列在最後一頁之後仍列頁碼；其他分類一頁
      const shell = (inner: string) => `<html><body><nav><a href="../../mods/basic/content_top.php?top=1">系所簡介</a></nav><div class="col-md-3">左欄</div>${inner}<footer>頁尾</footer></body></html>`;
      const q = url.searchParams;
      if (url.pathname === "/mods/basic/news.php" && q.get("news") !== "4") {
        const news = Number(q.get("news"));
        const p = Number(q.get("page") ?? 1);
        const rows = p <= (news === 1 ? 2 : 1) ? `<tr><td><a class='link' href='../../mods/basic/post.php?id=${news * 10 + p}'>通訊系公告 ${news * 10 + p}</a></td><td><small class='s-txt'>2026-11-0${p}</small></td></tr>` : "";
        const pager = [p, p + 1, p + 2].map((n) => `<a href='../../mods/basic/news.php?news=${news}&page=${n}' class='page'>${n}</a>`).join("");
        return html(shell(`<div class="col-md-9"><table><tbody class="tb">${rows}</tbody></table><div class="pagination">${pager}</div></div>`));
      }
      if (url.pathname === "/mods/basic/post.php") {
        return html(shell(`<div class="col-md-9"><h3 class="title">通訊系公告 ${q.get("id")}</h3><hr/><div id="content"><p>通訊系公告內文。</p><a href="../../files/rule.pdf">辦法</a></div></div>`));
      }
      // 內容頁：多數沒有標題
      return html(shell(`<div class="col-md-9"><h3 class="title"></h3><div id="content"><p>${"通訊工程學系介紹內容。".repeat(8)}</p></div></div>`));
    }
    if (url.hostname === "tec.ntpu.edu.tw") {
      // 師資培育中心：公告兩頁；表單列在 download-list.php
      const q = url.searchParams;
      const card = (inner: string) => html(`<html><body><main><article class="content-card"><nav aria-label="breadcrumb">首頁</nav>${inner}</article></main></body></html>`);
      if (url.pathname === "/announcement-list.php") {
        const n = q.get("page")!;
        return card(`<ul class="announcement-list"><li><a class="announcement-item" href="announcement-detail.php?id=${n}"><div class="announcement-date"><span class="year">2026</span><span class="day">12/1${n}</span></div><div class="announcement-title">師培公告 ${n}</div></a></li></ul><a href="/announcement-list.php?page=2">2</a>`);
      }
      if (url.pathname === "/announcement-detail.php") {
        return card(`<h2 class="article-title">師培公告 ${q.get("id")}</h2><div class="article-meta">發布日期：2026/12/1${q.get("id")} 瀏覽次數：${this.requests.length}</div><div class="article-body"><p>公告內文。</p><a href="backend/uploads/posts/a.pdf">簡章<span class="visually-hidden">（另開新視窗）</span></a></div>`);
      }
      return card(`<h2>頁面內容</h2><form>關鍵字搜尋</form><p>${"師資培育中心介紹內容。".repeat(10)}</p>`);
    }
    if (url.hostname === "cgcss.ntpu.edu.tw") {
      // 全球變遷中心：列表含內嵌全文，內文裡也有連到別站的 view.php 連結
      if (url.pathname === "/view.php") {
        return html(`<html><body><div role="main" class="main"><article><p><h3>永續公告 ${atob(url.searchParams.get("id")!)}</h3><span style="float:right">2025-05-23</span></p></article><p>永續公告內文。</p></div><footer></footer></body></html>`);
      }
      if (url.searchParams.get("id") === "228") {
        const link = (n: number) => `<a href="view.php?id=${btoa(String(n))}" target="_blank"><article><p><font color=orange>2025-05-23</font>&nbsp;&nbsp;永續公告 ${n}</p></a>`;
        return html(`<html><body><div class="main">${link(1384)}${link(1383)}<a href="http://www.aacsb.ntpu.edu.tw/twsvi/view.php?id=NTU=">別站連結</a></div></body></html>`);
      }
      return html(`<html><body><div role="main" class="main"><div class="tabs"><ul class="nav nav-tabs"><li class="active"><a href="#tab1">中心簡介</a></li></ul><div class="tab-content"><div id="tab1" class="tab-pane active"><h3>中心簡介</h3><p>${"永續科學介紹內容。".repeat(10)}</p></div></div></div></div><footer></footer></body></html>`);
    }
    if (url.hostname === "www.pubfin.ntpu.edu.tw") {
      // 財政暨金融研究中心：event.html 有兩個 #content 區塊
      const row = (f: string, t: string) => `<table><tr><td><a href="${f}">${t}</a></td></tr></table>`;
      if (url.pathname === "/news.html") return html(`<body><div id="content"><h1>最新消息</h1>${row("news_20170926.html", "捐贈公告")}</div></body>`);
      if (url.pathname === "/event.html") {
        return html(`<body><div id="content"><h1>學術活動</h1>${row("news_20201111.html", "年會")}</div><div id="content"><h1>國際合作</h1>${row("news_20170122-2.html", "日本國際研討會")}</div></body>`);
      }
      return html(`<body><div id="container"><div id="content"><h1>國際租稅金融組</h1><p>${"財政暨金融研究內容。".repeat(10)}</p></div></div></body>`);
    }
    if (url.hostname === "beo.ntpu.edu.tw") {
      const q = url.searchParams;
      const right = (title: string, inner: string, top = "") => html(`<body><div class="right">${top}<div class="right_title"><h2>${title}</h2></div><div class="right_contentBg">${inner}</div></div></body>`);
      if (q.get("dm_id") === "DM1644562594037") {
        // 一般公告：兩頁
        const n = Number(q.get("npage"));
        return right("一般公告", `<div class="newsList"><a href="news_in.jsp?dm_id=DM1644562594037&np_no=NP179000000000${n}"><div class="news_date">2026.12.0${n}</div><div class="news_tit">雙語公告 ${n}</div></a></div><script>function goselectedpage(page) {}</script><a href="javascript:goselectedpage(2);">2</a>`);
      }
      if (q.get("dm_id") === "DM1646375198668") return right("", `<div class="newsList"><a href="train_in.jsp?cp_id=CP1785307333027"><div class="news_tit">教師培訓</div></a></div>`);
      // 焦點專區：摘要裡也有連結
      if (q.get("dm_id") === "DM1686731480177") return right("Podcast", `<div class="article_2_list"><a href="../focus/focus_in.jsp?cp_no=CP1773126613446"><div class="article_date">2026.03.10</div><div class="article_tit">節目上線</div><div class="article_text"><a href="https://example.com">收聽</a></div></a></div>`);
      if (q.has("np_no")) return right("雙語公告", `<p>公告內文。</p><a href="/uploads/news/tw/a.pdf">附件</a><div class="btn_area"><input type="button" value="回上一頁"></div>`, `<div class="right_titleDate">2026.12.01</div>`);
      if (q.has("cp_no") || url.pathname.endsWith("_in.jsp")) return right("專區文章", `<p>${"專區內文。".repeat(5)}</p>`);
      if (url.pathname === "/web/download/download.jsp") return right("教師相關", `<div class="DownloadList"><div class="DownloadTit">${"全英語教學助理補助申請實施辦法".repeat(5)}</div><div class="DownlFile"><a href="/uploads/download/tw/b.pdf"><img src="x.png"></a></div></div>`);
      if (["/web/news/news.jsp", "/web/train/train.jsp", "/web/focus/focus.jsp", "/web/course/course.jsp"].includes(url.pathname)) return right("分類", "");
      return right("雙語化頁面", `<p>${"雙語化學習說明。".repeat(10)}</p>`);
    }
    if (url.hostname === "www.ir.ntpu.edu.tw") {
      const shell = (title: string, inner: string) => html(`<body><section class="content-box"><ol class="breadcrumb"><li>首頁</li></ol><div class="widget-title"> <h5><img src="logo.png">${title}</h5></div>${inner}</section><footer>頁尾</footer></body>`);
      if (url.pathname === "/news.php") return shell("最新消息", `<table><tr><td>2026-12-08 &nbsp;<a href="news_detail.php?id=741">校務研究公告</a></td></tr></table>`);
      // 內文有多餘的結尾標籤，附件連結寫成 <a>…<a>
      if (url.pathname === "/news_detail.php") return shell("校務研究公告", `</div></section></div><p>研討會說明。</p>檔案：<a href="uploads/file/a.pdf">附件1<a>&nbsp;|&nbsp;<a href="uploads/file/b.odt">附件2<a>`);
      return shell("單位簡介", `<p>${"校務研究說明。".repeat(10)}</p>`);
    }
    if (url.hostname === "dce.ntpu.edu.tw") {
      if (url.pathname === "/list.php") return html(`<body><div role="main"><p class="g-title" style="x">課程 ${url.searchParams.get("p")}</p><!-- <p>隱藏</p> --><p>開始日期：2027-01-09</p></div></div><p>${"課程說明。".repeat(12)}</p><footer>頁尾</footer></body>`);
      const group = url.searchParams.get("id");
      const body = group === "3"
        ? `<table><tr><td><a href='list.php?p=946'>2027-02-22</a></td><td><a href='list.php?p=946'>學分班</a></td></tr><tr><td><a href='list.php?p=3352'>美語班</a></td></tr></table><!-- <a href='list.php?p=1'>舊課程</a> -->`
        : `<a href="https://mlgbstock.shop/x">https://mlgbstock.shop/x</a>`;
      return html(`<body><div class="main"><a href="#tabsNavigation1">分頁${group}</a><div class="tab-pane active" id="tabsNavigation1">${body}<p>${"推廣教育說明。".repeat(10)}</p></div></div><footer></footer></body>`);
    }
    if (url.hostname === "ai4x.ntpu.edu.tw") {
      if (url.pathname === "/assets/data/news.zh.json") {
        return new Response(JSON.stringify({ items: [{ id: "2026-08-01-center-launch", title: "中心正式營運", publish_date: "2026-08-01" }, { id: "../secret", title: "不合法的代稱" }] }), { headers: { "content-type": "application/json; charset=utf-8" } });
      }
      if (url.pathname.startsWith("/zh/news/")) {
        return html(`<html><body><main><article class="news-detail"><h1>中心正式營運</h1><p>8 月 1 日正式營運。</p></article></main></body></html>`);
      }
      return html(`<html><head><title>成立目的 | NTPU AI4X</title></head><body><main><p class="breadcrumb">首頁</p><p>${"跨域人工智慧研究內容。".repeat(10)}</p></main></body></html>`);
    }
    if (url.hostname === "ee.ntpu.edu.tw") {
      // 電機系：訊息公告兩頁；固定頁內容在麵包屑與頁尾註解之間
      const q = url.searchParams;
      const shell = (crumbs: string[], inner: string) => `<html><body><ul class="pull-left breadcrumb"><li>首頁</li>${crumbs.map((c) => `<li>${c}</li>`).join("")}</ul><!--=== End Breadcrumbs ===-->${inner}<!--=== Footer v2 ===--><div>頁尾</div></body></html>`;
      if (q.get("page_id") === "2") {
        const n = Number(q.get("n"));
        return html(shell(["訊息公告"], `<div class="tab-content"><table><tbody><tr><td>2026年11月0${n}日</td><td><a href="https://ee.ntpu.edu.tw/?p=${7000 + n}">電機系公告 ${n}</a></td></tr></tbody></table></div><div>共 2 筆 / 2頁</div>`));
      }
      if (q.has("p")) {
        return html(shell(["訊息公告"], `<div class="blog-grid"><h2 class="blog-grid-title-lg">電機系公告 ${Number(q.get("p")) - 7000}</h2><ul class="blog-grid-info"><li>十一月 1, 2026</li></ul><p>電機系公告內文。</p><a href="https://ee.ntpu.edu.tw/wp-content/uploads/a.pdf">附件</a></div>`));
      }
      return html(shell(["學生資訊", "碩士班", "課程規劃"], `<div class="col-md-9"><div class="tab-pane active" id="formdownload-0">${"電機系課程說明。".repeat(15)}</div><div class="tab-pane" id="formdownload-1">重複的分類</div></div><div class="col-md-3 sidebar-group">側邊選單</div>`));
    }
    if (url.hostname === "cms-carrier.ntpu.edu.tw" && url.pathname === "/uploads/_531a116c2f.pdf") {
      return new Response(makePdf("Aging and Community Research Center introduction. ".repeat(4)), { headers: { "content-type": "application/pdf" } });
    }
    return new Response("unexpected host", { status: 599 });
  };
}
