import { newsSites as wpNewsSites } from "./wp-academic";
import { newsSites as jspNewsSites } from "./jsp-academic";
import { newsSites as phpNewsSites } from "./php-academic";
import { parse as parseHtml, type HTMLElement } from "node-html-parser";
import { IngestionError } from "../../shared/errors";
import { htmlToText } from "../html-text";
import type { SourceRequest } from "../types";

/** 列表頁上的一則公告。 */
export interface ListItem {
  id: string;
  title: string;
  /** 台灣日期 YYYY-MM-DD。 */
  date: string;
  /** 內文頁路徑無法由編號推回時（資管所 WordPress 文章網址）由列表提供。 */
  path?: string;
  /** 只出現在列表、內文頁沒有的檔案（中文系的公告海報）。 */
  attachments?: { name: string; url: string }[];
}

export interface ListPage {
  items: ListItem[];
  /** 連到外部網站（不是本站內文頁）的列表項目數。 */
  external: number;
  /** 列表總頁數。 */
  totalPages: number;
}

export interface DetailPage {
  title: string;
  date: string;
  bodyHtml: string;
  attachments: { name: string; url: string }[];
}

/** 一個 HTML 公告網站的結構：列表與內文頁的網址、選擇器都固定寫在這裡。 */
export interface HtmlSite {
  origin: string;
  listPath: string;
  detailPath: string;
  /** 有幾個各自翻頁的列表（預設 1；社工系、犯罪所的公告分好幾個分類）。 */
  listCount?: number;
  listRequest(page: number, list?: number): SourceRequest;
  detailRequest(id: string, item?: ListItem): SourceRequest;
  detailUrl(id: string, item?: ListItem): string;
  /** page：目前是第幾頁（只有列表回應裡沒有總頁數的網站需要，例如 WordPress REST）。 */
  parseList(html: string, page?: number): ListPage;
  parseDetail(html: string, id: string): DetailPage;
}

const FILE_EXT = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|7z|csv|txt)$/i;

export function clean(value: string | undefined | null): string {
  return (value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
}

/** 2026/10/03、2026-10-03 → 2026-10-03；格式不符回傳空字串。 */
export function taiwanDate(raw: string): string {
  const m = /(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(raw);
  if (!m) return "";
  const [, y, mo, d] = m;
  return `${y}-${mo!.padStart(2, "0")}-${d!.padStart(2, "0")}`;
}

/** 台灣日期當天 00:00（UTC+8）→ ISO UTC。 */
export function taiwanDateToIso(date: string): string {
  const t = Date.parse(`${date}T00:00:00+08:00`);
  return Number.isNaN(t) ? "" : new Date(t).toISOString();
}

function dom(html: string): HTMLElement {
  return parseHtml(html, { comment: false, blockTextElements: { script: false, style: false, noscript: false } });
}

function stripSession(href: string): string {
  return href.replace(/;jsessionid=[^?#]*/i, "");
}

/** 內文裡的檔案連結與附件區：只保留同站或 https 的檔案網址。 */
export function collectFiles(
  anchors: HTMLElement[],
  base: string,
  nameOf: (a: HTMLElement) => string,
): { name: string; url: string }[] {
  const out: { name: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const a of anchors) {
    const href = a.getAttribute("href");
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(stripSession(href.trim()), base);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    url.hash = "";
    const name = clean(nameOf(a)) || url.pathname.split("/").pop() || url.toString();
    const key = `${url}\n${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: name.slice(0, 500), url: url.toString() });
  }
  return out;
}

export function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined || value === "") {
    throw new IngestionError("PARSER_DRIFT", `page structure changed: ${what} not found`);
  }
  return value;
}

// ── 圖書館 library.ntpu.edu.tw（ewpt CMS，伺服器端產生 HTML）──────────────────────

const LIBRARY_SVC = "3c152b26c59f4dba96939df64e2edd2f";

/** 圖書館 ewpt 的一個服務（svcId）：列表 multiplehtml/<svc>（表單 POST 翻頁）、內文 singlehtml/<svc>?cntId=。 */
export function librarySiteFor(svc: string): HtmlSite {
  return {
  origin: "https://library.ntpu.edu.tw",
  listPath: `/multiplehtml/${svc}`,
  detailPath: `/singlehtml/${svc}`,

  listRequest(page) {
    // 列表翻頁用表單 POST；每頁固定 10 筆（pageSize 參數會被忽略）。
    const form = new URLSearchParams({
      page: String(page),
      isPage: "true",
      pageSize: "10",
      orderField: "ONLINETIME",
      orderType: "desc",
      svcId: svc,
      categoryCode: "",
    });
    return {
      target: `${this.listPath}#page=${page}`,
      path: this.listPath,
      method: "POST",
      contentType: "application/x-www-form-urlencoded",
      body: form.toString(),
    };
  },

  detailRequest(id) {
    return { target: `${this.detailPath}?cntId=${id}`, path: this.detailPath, method: "GET", query: { cntId: id } };
  },

  detailUrl(id) {
    return `${this.origin}${this.detailPath}?cntId=${id}`;
  },

  parseList(html) {
    const root = dom(html);
    const total = /總共\s*(\d+)\s*頁/.exec(root.text);
    const totalPages = Number(required(total?.[1], "total page count"));
    const table = required(root.querySelector("table.table-list"), "table.table-list");
    const items: ListItem[] = [];
    let external = 0;
    for (const row of table.querySelectorAll("tbody tr")) {
      const link = row.querySelector('td[data-title="標題："] a');
      if (!link) continue;
      const href = stripSession(link.getAttribute("href") ?? "");
      const id = new RegExp(`/singlehtml/${svc}\\?(?:[^#]*&)?cntId=([0-9a-f]{8,32})`).exec(href)?.[1];
      if (!id) {
        external++;
        continue;
      }
      items.push({
        id,
        title: clean(link.getAttribute("title") || link.text),
        date: taiwanDate(row.querySelector('td[data-title="發布日期："]')?.text ?? ""),
      });
    }
    return { items, external, totalPages };
  },

  parseDetail(html) {
    const root = dom(html);
    const title = clean(required(root.querySelector("h2.h2-page-title"), "h2.h2-page-title").text);
    const article = required(root.querySelector("article"), "article");
    const info = root.querySelectorAll("div.info span").map((s) => clean(s.text));
    const date = taiwanDate(info.find((t) => t.startsWith("發布日期")) ?? "");
    const attachmentAnchors = root.querySelectorAll('div.attachment a[href^="/download/"]');
    const bodyFiles = article.querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? ""));
    const attachments = collectFiles([...attachmentAnchors, ...bodyFiles], `${this.origin}/`, (a) =>
      (a.getAttribute("title") ?? "").replace(/^下載[：:]\s*/, "") || a.text,
    );
    return { title, date, bodyHtml: article.innerHTML, attachments };
  },
};
}

export const librarySite = librarySiteFor(LIBRARY_SVC);

/** 語言中心內容頁（lc.ntpu.edu.tw/web/…jsp）：標題 div.titStyle1 h2、內文是標題後面的 div.containerIn（div.content 是頁尾）。 */
export function parseLcPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const title = clean(required(root.querySelector("div.titStyle1 h2"), "div.titStyle1 h2").text);
  const body = required(root.querySelector("div.right div.containerIn") ?? root.querySelector("div.containerIn"), "div.containerIn");
  for (const el of body.querySelectorAll("script, style")) el.remove();
  return { title, bodyHtml: body.innerHTML };
}

/** 圖書館內容頁（singlehtml／只有一則內容的 multiplehtml）：標題 h2.h2-page-title、內文 article。 */
export function parseLibraryPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const title = clean(required(root.querySelector("h2.h2-page-title"), "h2.h2-page-title").text);
  const article = required(root.querySelector("article"), "article");
  return { title, bodyHtml: article.innerHTML };
}

// ── 語言中心 lc.ntpu.edu.tw（JSP，伺服器端產生 HTML）────────────────────────────────

export const lcSite: HtmlSite = {
  origin: "https://lc.ntpu.edu.tw",
  listPath: "/web/news/news.jsp",
  detailPath: "/web/news/news_in.jsp",

  listRequest(page) {
    return { target: `${this.listPath}?npage=${page}`, path: this.listPath, method: "GET", query: { npage: String(page) } };
  },

  detailRequest(id) {
    return { target: `${this.detailPath}?np_no=${id}`, path: this.detailPath, method: "GET", query: { np_no: id } };
  },

  detailUrl(id) {
    return `${this.origin}${this.detailPath}?np_no=${id}`;
  },

  parseList(html) {
    const root = dom(html);
    // 只有一頁時可能沒有分頁列。
    const pager = root.querySelector("div.number_pageArea")?.toString() ?? "";
    const pages = [...pager.matchAll(/goselectedpage\((\d+)\)/g)].map((m) => Number(m[1]));
    const totalPages = Math.max(1, ...pages);
    const items: ListItem[] = [];
    let external = 0;
    for (const item of required(root.querySelector("div.list_area"), "div.list_area").querySelectorAll("div.list")) {
      const href = item.querySelector("div.more_btn a")?.getAttribute("href") ?? "";
      const id = /news_in\.jsp\?(?:[^#]*&)?np_no=(NP\d{10,16})\b/.exec(href)?.[1];
      if (!id) {
        external++;
        continue;
      }
      items.push({
        id,
        title: clean(item.querySelector("div.info div.title")?.text),
        date: taiwanDate(item.querySelector("div.info div.date")?.text ?? ""),
      });
    }
    return { items, external, totalPages };
  },

  parseDetail(html) {
    const root = dom(html);
    const title = clean(required(root.querySelector("div.titStyle1 h2"), "div.titStyle1 h2").text);
    const date = taiwanDate(root.querySelector("div.in_titStyle span")?.text ?? "");
    const body = required(root.querySelector("section.textArea"), "section.textArea");
    const files = body.querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? ""));
    const attachments = collectFiles(files, `${this.origin}${this.detailPath}`, (a) => a.text);
    return { title, date, bodyHtml: body.innerHTML, attachments };
  },
};

// ── Rpage CMS（經濟學系 econ.ntpu.edu.tw；2026-11-13 加入）──────────────────────────────
// 公告列表 /p/403-<站號>-<分類>-<頁>.php（totalPage 寫在頁面程式裡），內文 /p/406-<站號>-<編號>.php（沒有日期，日期取自列表）。
// 選單頁 /p/412-<站號>-<編號>.php；有分頁標籤的區塊（相關辦法、常見問題、相關表格等）內容由
// /app/index.php?Action=mobileloadmod&Type=…&Nbr=… 以 POST 載入，且只回應帶本站 Referer 的請求。

export interface RpageSpec {
  origin: string;
  /** 網站編號（經濟系 1001）。 */
  siteNo: string;
  /** 公告列表分類（經濟系「所有公告」；「榮譽榜」另有幾則不在其中，但列表與內文都沒有日期，無法收錄）。 */
  listCategory: number;
  /** 公告編號前綴（econ0001384）。 */
  idPrefix: string;
}

export const RPAGE_DETAIL_PATH = /^\/p\/406-\d{3,5}-\d{1,7}\.php$/;

function rpageNumber(spec: RpageSpec, id: string): number {
  const m = new RegExp(`^${spec.idPrefix}(\\d{7})$`).exec(id);
  if (!m) throw new IngestionError("INTERNAL_ERROR", `bad rpage news id: ${id}`);
  return Number(m[1]);
}

export function rpageSite(spec: RpageSpec): HtmlSite {
  const listPath = (cat: number, page: number) => `/p/403-${spec.siteNo}-${cat}-${page}.php`;
  const detailPath = (id: string) => `/p/406-${spec.siteNo}-${rpageNumber(spec, id)}.php`;
  const linkRe = new RegExp(`/p/406-${spec.siteNo}-(\\d{1,7})(?:,r\\d+)?\\.php`);
  return {
    origin: spec.origin,
    listPath: listPath(spec.listCategory, 1),
    detailPath: `/p/406-${spec.siteNo}-`,

    listRequest(page) {
      const path = listPath(spec.listCategory, page);
      return { target: path, path, method: "GET" };
    },

    detailRequest(id) {
      const path = detailPath(id);
      return { target: path, path, method: "GET" };
    },

    detailUrl(id) {
      return `${spec.origin}${detailPath(id)}`;
    },

    parseList(html) {
      const module = required(dom(html).querySelector("div.module-rcglist"), "div.module-rcglist");
      const items: ListItem[] = [];
      let external = 0;
      for (const row of module.querySelectorAll("div.mtitle")) {
        const a = row.querySelector("a[href]");
        const n = linkRe.exec(a?.getAttribute("href") ?? "")?.[1];
        if (!n) {
          external++;
          continue;
        }
        items.push({
          id: `${spec.idPrefix}${n.padStart(7, "0")}`,
          title: clean(a?.text),
          date: taiwanDate(row.querySelector("i.mdate")?.text ?? ""),
        });
      }
      const totalPages = Math.max(1, Number(/totalPage:\s*(\d+)/.exec(html)?.[1] ?? 1));
      return { items, external, totalPages };
    },

    parseDetail(html) {
      const root = dom(html);
      const title = clean(required(root.querySelector("div.mpgtitle h2"), "div.mpgtitle h2").text);
      const body = required(root.querySelector("div.mpgdetail"), "div.mpgdetail");
      for (const el of body.querySelectorAll("script, style")) el.remove();
      const files = [
        ...body.querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("/var/file/")),
        // 內文常以 iframe 嵌入 PDF（榜單、海報）
        ...body.querySelectorAll("iframe[src]").filter((f) => FILE_EXT.test(f.getAttribute("src") ?? "")),
      ];
      for (const f of files) if (!f.getAttribute("href") && f.getAttribute("src")) f.setAttribute("href", f.getAttribute("src")!);
      const attachments = collectFiles(files, `${spec.origin}/`, (a) => a.getAttribute("title") || a.text);
      return { title, date: "", bodyHtml: body.innerHTML, attachments };
    },
  };
}

/** 選單頁上以 ajax 載入的分頁區塊。 */
export interface RpageTab {
  label: string;
  type: string;
  nbr: string;
}

/** Rpage 選單頁：標題取 <title>，內文是 <main> 去掉麵包屑、選單、列印分享列；有分頁標籤時列出各分頁要另外載入的區塊。 */
export function parseRpagePage(html: string): { title: string; bodyHtml: string; tabs: RpageTab[] } {
  const root = dom(html);
  const title = clean(required(root.querySelector("title"), "title").text);
  const main = required(root.querySelector("main"), "main");
  // 分頁區塊的載入網址寫在 <script> 裡（DOM 解析時不保留 script 內容）：在原始 HTML 上依 tab-pane 切段找
  const labels = new Map<string, string>();
  for (const a of main.querySelectorAll("div.module-complex nav a[href^='#']")) labels.set(a.getAttribute("href")!.slice(1), clean(a.text));
  const tabs: RpageTab[] = [];
  const panes = [...html.matchAll(/<div[^>]*class="tab-pane[^"]*"[^>]*id="([^"]+)"|<div[^>]*id="([^"]+)"[^>]*class="tab-pane[^"]*"/g)];
  panes.forEach((pane, i) => {
    const seg = html.slice(pane.index!, panes[i + 1]?.index ?? html.length);
    const m = /Type=(mobile_[a-z_]{3,30})&(?:amp;)?Nbr=(\d{1,5})/.exec(seg);
    const id = pane[1] ?? pane[2]!;
    if (m && labels.has(id)) tabs.push({ label: labels.get(id)!, type: m[1]!, nbr: m[2]! });
  });
  for (const el of main.querySelectorAll("script, style, nav, div.module-path, div.module-um, div.module-misc")) el.remove();
  return { title: required(title, "title"), bodyHtml: main.innerHTML, tabs };
}

/** 分頁區塊（ajax 回應）：通常是檔案或頁面連結清單，連同區塊標題一起保留。 */
export function parseRpageTab(html: string): string {
  const root = dom(html);
  for (const el of root.querySelectorAll("script, style")) el.remove();
  return root.innerHTML;
}

// ── 社工系 sw.ntpu.edu.tw、犯罪學研究所 crm.ntpu.edu.tw（同一套 index.php?option=module 系統、版型不同；2026-11-14 加入）──
// 列表 task=showlist&id=<分類>&pages=<頁>，內文 task=pageinfo&id=<編號>，附件 task=dfile&id=<編號>&i=<序號>。
// 內容區：社工系 div#in_content；犯罪所 div.pageright（去掉麵包屑與「上一頁」）。

export interface ModuleCmsSpec {
  origin: string;
  /** 公告分類（showlist 的 id），依序翻完。 */
  newsLists: number[];
  /** 公告編號前綴（sw0009020）。 */
  idPrefix: string;
}

export const MODULE_CMS_QUERY = {
  option: /^(module|members|contact)$/,
  lang: /^cht$/,
  task: /^(showlist|pageinfo)$/,
  id: /^\d{1,6}$/,
  pages: /^\d{1,3}$/,
};

/** 內容區（兩種版型）；去掉麵包屑、上一頁按鈕、登入表單與程式。 */
function moduleCmsContent(root: HTMLElement): HTMLElement {
  const box = required(root.querySelector("div#in_content") ?? root.querySelector("div.pageright"), "div#in_content / div.pageright");
  for (const el of box.querySelectorAll("script, style, ol.breadcrumb, div.backbox, div.box100, div.pagenum, form, div.modal")) el.remove();
  return box;
}

function moduleCmsQuery(task: "showlist" | "pageinfo", id: string, page?: number): Record<string, string> {
  return { option: "module", lang: "cht", task, id, ...(page && page > 1 ? { pages: String(page) } : {}) };
}

export function moduleCmsSite(spec: ModuleCmsSpec): HtmlSite {
  const idOf = (n: string) => `${spec.idPrefix}${n.padStart(7, "0")}`;
  const numberOf = (id: string) => {
    const m = new RegExp(`^${spec.idPrefix}(\\d{7})$`).exec(id);
    if (!m) throw new IngestionError("INTERNAL_ERROR", `bad module-cms id: ${id}`);
    return String(Number(m[1]));
  };
  const request = (query: Record<string, string>): SourceRequest => ({ target: `/index.php?${new URLSearchParams(query)}`, path: "/index.php", method: "GET", query });
  return {
    origin: spec.origin,
    listPath: "/index.php",
    detailPath: "/index.php",
    listCount: spec.newsLists.length,

    listRequest(page, list = 0) {
      return request(moduleCmsQuery("showlist", String(spec.newsLists[list]), page));
    },

    detailRequest(id) {
      return request(moduleCmsQuery("pageinfo", numberOf(id)));
    },

    detailUrl(id) {
      return `${spec.origin}/index.php?${new URLSearchParams(moduleCmsQuery("pageinfo", numberOf(id)))}`;
    },

    parseList(html) {
      const box = moduleCmsContent(dom(html));
      const items: ListItem[] = [];
      let external = 0;
      const pager = dom(html).querySelector("div.pagenum")?.toString() ?? html;
      const totalPages = Math.max(1, ...[...pager.matchAll(/[?&](?:amp;)?pages=(\d+)/g)].map((m) => Number(m[1])));
      // 每則是 li（社工系：span.date + a）、dl（犯罪所：dt 日期、dd a）或活動卡片（犯罪所演講、研討會）
      for (const row of box.querySelectorAll("li, dl, div.p_eventbox00")) {
        const a = row.querySelector("a[href]");
        if (!a) continue;
        const n = /task=pageinfo&(?:amp;)?id=(\d{1,6})/.exec(a.getAttribute("href") ?? "")?.[1];
        if (!n) {
          external++;
          continue;
        }
        items.push({ id: idOf(n), title: clean(a.text), date: taiwanDate(row.text) });
      }
      return { items, external, totalPages };
    },

    parseDetail(html) {
      const root = dom(html);
      // 有些公告（犯罪所的課程公告等）沒有標題欄，只寫在 <title>
      const pageTitle = clean(root.querySelector("title")?.text.replace(/-國立臺北大學.*$/, ""));
      const box = moduleCmsContent(root);
      // 社工系：div.newstitle02（標題＋h1 日期）、div.edit；犯罪所：div.newslist3 dt 日期／dd 標題、div.newscontent
      const head = box.querySelector("div.newstitle02");
      const date = taiwanDate(head?.querySelector("h1")?.text ?? box.querySelector("div.newslist3 dt")?.text ?? "");
      for (const el of head?.querySelectorAll("h1") ?? []) el.remove();
      const title = clean(head?.text ?? box.querySelector("div.newslist3 dd")?.text) || pageTitle;
      const body = box.querySelector("div.edit") ?? box.querySelector("div.newscontent") ?? box;
      const files = box
        .querySelectorAll("a[href]")
        .filter((a) => /task=dfile/.test(a.getAttribute("href") ?? "") || FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("/userfiles/"));
      const attachments = collectFiles(files, `${spec.origin}/`, (a) => a.getAttribute("download") || a.text);
      return { title: required(title, "news title"), date, bodyHtml: body.innerHTML, attachments };
    },
  };
}

/** 社工系、犯罪所的內容頁（showlist／pageinfo／members）：標題取 <title> 的「-」之前，內文是內容區。 */
export function parseModuleCmsPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const title = clean(required(root.querySelector("title"), "title").text.replace(/-國立臺北大學.*$/, ""));
  const box = moduleCmsContent(root);
  return { title: required(title, "title"), bodyHtml: box.innerHTML };
}

// ── 社會學系 sociology.ntpu.edu.tw（Nuxt；2026-11-14 加入）────────────────────────────────
// 伺服器端輸出的頁面帶 __NUXT_DATA__（devalue 格式：陣列裡以索引互相參照）。後端 API 需要登入權杖，不使用；
// 公告列表的翻頁只能經由 API，因此只收各分類第一頁（最新 10 則），之後每天同步累積。

const DEVALUE_WRAPPERS = new Set(["Reactive", "ShallowReactive", "Ref", "ShallowRef"]);

/** 解出 __NUXT_DATA__ 的 data 區（各頁資料以 key 區分，例如 resListzh-TW、dataCategory）。 */
export function nuxtData(html: string): Record<string, unknown> {
  const raw = /<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  let arr: unknown[];
  try {
    arr = JSON.parse(required(raw, "__NUXT_DATA__")) as unknown[];
  } catch (err) {
    if (err instanceof IngestionError) throw err;
    throw new IngestionError("PARSER_DRIFT", "page structure changed: __NUXT_DATA__ is not JSON");
  }
  const memo = new Map<number, unknown>();
  const revive = (i: number, depth = 0): unknown => {
    if (depth > 60 || typeof i !== "number" || i < 0 || i >= arr.length) return null;
    if (memo.has(i)) return memo.get(i);
    const v = arr[i];
    let out: unknown;
    if (Array.isArray(v)) {
      if (typeof v[0] === "string" && DEVALUE_WRAPPERS.has(v[0])) out = revive(v[1] as number, depth + 1);
      else if (typeof v[0] === "string" && ["Date", "Set", "Map", "Error", "RegExp", "BigInt", "null", "undefined", "NaN"].includes(v[0])) {
        out = v[0] === "Date" ? v[1] : null;
      } else out = v.map((x) => revive(x as number, depth + 1));
    } else if (v && typeof v === "object") {
      out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x as number, depth + 1)]));
    } else out = v;
    memo.set(i, out);
    return out;
  };
  const root = revive(0) as Record<string, unknown> | null;
  return required((root?.data as Record<string, unknown> | undefined) ?? null, "__NUXT_DATA__ data");
}

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const asArr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(asObj) : []);
const txt = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** 內容區塊（title＋HTML）與附件清單 → HTML。 */
function nuxtBlocks(blocks: unknown, files: unknown): string {
  const parts = asArr(blocks).map((b) => `${txt(b.title) ? `<h3>${escapeHtml(txt(b.title))}</h3>` : ""}${txt(b.content)}`);
  const list = asArr(files)
    .filter((f) => txt(f.file_path ?? f.path ?? f.url))
    .map((f) => `<li><a href="${escapeHtml(txt(f.file_path ?? f.path ?? f.url))}">${escapeHtml(txt(f.title ?? f.name) || "附件")}</a></li>`);
  return parts.join("\n") + (list.length ? `<ul>${list.join("")}</ul>` : "");
}

const SOC_ORIGIN = "https://sociology.ntpu.edu.tw";

export const sociologySite: HtmlSite = {
  origin: SOC_ORIGIN,
  listPath: "/news",
  detailPath: "/news/",
  // 8 個公告分類（學術演講、系上公告、招生公告、國際交流、畢業指南、學生榮譽、活動宣傳、職涯資訊）
  listCount: 8,

  listRequest(_page, list = 0) {
    const query = { cate: String(list + 1) };
    return { target: `/news?cate=${list + 1}`, path: "/news", method: "GET", query };
  },

  detailRequest(id, item) {
    const path = socPath(id, item);
    return { target: path, path, method: "GET" };
  },

  detailUrl(id, item) {
    return `${SOC_ORIGIN}${socPath(id, item)}`;
  },

  parseList(html) {
    const list = asObj(nuxtData(html)["resListzh-TW"]);
    const items: ListItem[] = [];
    let external = 0;
    for (const n of asArr(required(Array.isArray(list.data) ? list.data : null, "resListzh-TW"))) {
      const tag = txt(n.urltag);
      const id = Number(n.id);
      // 有外部網址的公告點了直接跳出去，沒有內文頁
      if (!/^[A-Za-z0-9]{6,20}$/.test(tag) || !Number.isInteger(id) || id <= 0 || txt(n.url)) {
        external++;
        continue;
      }
      items.push({ id: `soc${String(id).padStart(7, "0")}`, title: clean(txt(n.title)), date: taiwanDate(txt(n.post_date)), path: `/news/${tag}` });
    }
    return { items, external, totalPages: 1 };
  },

  parseDetail(html) {
    const d = asObj(asObj(nuxtData(html)["resDatazh-TW"]).data);
    const title = clean(required(txt(d.title), "news title"));
    const bodyHtml = nuxtBlocks(d.content, d.files);
    const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("/storage/"));
    return { title, date: taiwanDate(txt(d.post_date)), bodyHtml, attachments: collectFiles(files, `${SOC_ORIGIN}/`, (a) => a.text) };
  },
};

export const SOC_NEWS_PATH = /^\/news\/[A-Za-z0-9]{6,20}$/;

function socPath(id: string, item?: ListItem): string {
  if (!item?.path || !SOC_NEWS_PATH.test(item.path)) throw new IngestionError("INTERNAL_ERROR", `sociology news path unknown: ${id}`);
  return item.path;
}

/**
 * 社會學系內容頁：/data/<類型>?cate=<分類>（分類內容＋附件＋該分類的文章清單）、/teacher?cate=<分類>（成員）、
 * /page/<代碼>（自訂頁）。標題取分類或頁面名稱。
 */
export function parseSociologyPage(html: string, cate: string | undefined): { title: string; bodyHtml: string } {
  const data = nuxtData(html);
  const custom = Object.keys(data).find((k) => k.startsWith("customData"));
  if (custom) {
    const d = asObj(asObj(data[custom]).data);
    return { title: clean(required(txt(d.name), "page name")), bodyHtml: nuxtBlocks(d.content, d.files) };
  }
  if (data["resListzh-TW"] && !data.dataCategory) {
    const cats = asArr(asObj(data["resCategoryzh-TW"]).data);
    const name = txt(cats.find((c) => String(c.id) === cate)?.name) || "系所成員";
    const people = asArr(asObj(data["resListzh-TW"]).data).map((m) => {
      const fields = [
        txt(m.name),
        txt(m.title),
        txt(m.school) && `學歷：${txt(m.school)}`,
        txt(m.skillName) && `專長：${txt(m.skillName)}`,
        txt(m.duties) && `業務：${txt(m.duties)}`,
        txt(m.office) && `研究室：${txt(m.office)}`,
        txt(m.phone) && `電話：${txt(m.phone)}`,
        txt(m.email) && `Email：${txt(m.email)}`,
      ].filter(Boolean);
      return `<p>${fields.map(escapeHtml).join("；")}</p>`;
    });
    return { title: name, bodyHtml: required(people.join("") || null, "members") };
  }
  const cats = asArr(asObj(data.dataCategory).data);
  const typeName = txt(asObj(asObj(data.dataType).data).name);
  const chosen = cate ? cats.filter((c) => String(c.id) === cate) : cats;
  const blocks = (chosen.length ? chosen : cats).map((c) => `<h2>${escapeHtml(txt(c.name))}</h2>${nuxtBlocks(c.content, c.files)}`);
  const entries = asArr(asObj(data.dataList).data).map((e) => {
    const head = [txt(e.sub_title), txt(e.title)].filter(Boolean).join("｜");
    const date = taiwanDate(txt(e.date_at));
    return `<p>${escapeHtml(head)}${date ? `（${date}）` : ""}</p>${nuxtBlocks([], e.files)}`;
  });
  const name = txt(chosen[0]?.name) || typeName;
  return { title: clean(required(name ? `${typeName && typeName !== name ? `${typeName}：` : ""}${name}` : null, "category name")), bodyHtml: blocks.join("\n") + entries.join("\n") };
}

// ── 法律學系 www.law.ntpu.edu.tw（Nuxt，與社會學系同一家廠商、資料欄位名稱不同；2026-12-05 加入）──────────
// 公告列表同樣只能取各分類第一頁（最新 10 則；翻頁經由需登入的 API）。公告沒有數字編號，以網址代碼當編號。

const LAW_ORIGIN = "https://www.law.ntpu.edu.tw";
const LAW_LIST_CATES = [1, 2]; // 最新消息、焦點

/** 法律系內容區塊：一般區塊是 HTML；type 3 是連結卡片清單（例如中心成員連到教師頁）。 */
function lawBlocks(blocks: unknown, files?: unknown): string {
  const parts = asArr(blocks).map((b) => {
    const head = txt(b.title) ? `<h3>${escapeHtml(txt(b.title))}</h3>` : "";
    if (Array.isArray(b.content)) {
      const cards = asArr(b.content).map((c) => {
        const label = [txt(c.title), clean(htmlToText(txt(c.content)))].filter(Boolean).join("：");
        const url = txt(c.url);
        return label ? `<li>${url ? `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>` : escapeHtml(label)}</li>` : "";
      });
      return `${head}<ul>${cards.join("")}</ul>`;
    }
    return `${head}${txt(b.content)}`;
  });
  return parts.join("\n") + nuxtBlocks([], files);
}

const lawNewsPath = (id: string, item?: ListItem): string => {
  if (!item?.path || !SOC_NEWS_PATH.test(item.path)) throw new IngestionError("INTERNAL_ERROR", `law news path unknown: ${id}`);
  return item.path;
};

export const lawSite: HtmlSite = {
  origin: LAW_ORIGIN,
  listPath: "/news",
  detailPath: "/news/",
  listCount: LAW_LIST_CATES.length,

  listRequest(_page, list = 0) {
    const cate = String(LAW_LIST_CATES[list] ?? LAW_LIST_CATES[0]);
    return { target: `/news?cate=${cate}`, path: "/news", method: "GET", query: { cate } };
  },

  detailRequest(id, item) {
    const path = lawNewsPath(id, item);
    return { target: path, path, method: "GET" };
  },

  detailUrl(id, item) {
    return `${LAW_ORIGIN}${lawNewsPath(id, item)}`;
  },

  parseList(html) {
    const list = asObj(nuxtData(html)["newsFullListzh-TW"]);
    const items: ListItem[] = [];
    let external = 0;
    for (const n of asArr(required(Array.isArray(list.data) ? list.data : null, "newsFullListzh-TW"))) {
      const tag = txt(n.urltag);
      // 有外部網址（短網址、PDF）的公告點了直接跳出去，沒有內文頁
      if (!/^[A-Za-z0-9]{6,20}$/.test(tag) || txt(n.url)) {
        external++;
        continue;
      }
      const head = [txt(n.sub_title), txt(n.title)].filter(Boolean).join("｜");
      items.push({ id: `law${tag}`, title: clean(head), date: taiwanDate(txt(n.post_date)), path: `/news/${tag}` });
    }
    return { items, external, totalPages: 1 };
  },

  parseDetail(html) {
    const d = asObj(asObj(nuxtData(html)["newsContentListzh-TW"]).data);
    const title = clean(required(txt(d.title), "news title"));
    const sub = txt(d.sub_title);
    const bodyHtml = (sub ? `<p>${escapeHtml(sub)}</p>` : "") + lawBlocks(d.content, d.files);
    const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("/storage/"));
    return { title, date: taiwanDate(txt(d.post_date)), bodyHtml, attachments: collectFiles(files, `${LAW_ORIGIN}/`, (a) => a.text) };
  },
};

const lawSkills = (v: unknown): string => (Array.isArray(v) ? v.map(txt) : Object.values(asObj(v)).map(txt)).filter(Boolean).join("、");

function lawPerson(m: Obj, detail = false): string {
  const fields = [
    [txt(m.name), txt(m.name_en)].filter(Boolean).join(" "),
    txt(m.title),
    txt(m.school) && `學歷：${txt(m.school)}`,
    lawSkills(m.skillName) && `專長：${lawSkills(m.skillName)}`,
    txt(m.office) && `研究室：${txt(m.office)}`,
    txt(m.phone) && `電話：${txt(m.phone)}`,
    txt(m.email) && `Email：${txt(m.email)}`,
  ].filter(Boolean);
  const head = `<p>${fields.map(escapeHtml).join("；")}</p>`;
  return detail ? head + lawBlocks(m.content) + txt(m.publish) : head;
}

/**
 * 法律學系內容頁：/data/<類型>[?cate=]（各分類內容、分類下的文章、該類型的公告清單）、/teacher?cate=（成員清單）、
 * /teacher/<編號>（單一教師，選單的「系主任」）、/page/<代碼>（自訂頁）、/history（大事紀）。
 */
export function parseLawPage(html: string, path: string, cate: string | undefined): { title: string; bodyHtml: string } {
  const data = nuxtData(html);
  const custom = Object.keys(data).find((k) => k.startsWith("customData"));
  if (custom) {
    const d = asObj(asObj(data[custom]).data);
    return { title: clean(required(txt(d.name), "page name")), bodyHtml: lawBlocks(d.content, d.files) };
  }
  if (path === "/history") {
    const rows = asArr(required(asObj(data["historyListzh-TW"]).data as unknown[] | undefined ?? null, "historyList"))
      .filter((r) => txt(r.description))
      .map((r) => `<p>${escapeHtml(txt(r.name))}：${escapeHtml(txt(r.description))}</p>`);
    return { title: "大事紀", bodyHtml: required(rows.join("") || null, "history rows") };
  }
  if (path.startsWith("/teacher/")) {
    const m = asObj(required(asObj(data["teacherDatazh-TW"]).data as Obj | undefined ?? null, "teacherData"));
    // 選單只連到系主任的個人頁
    return { title: clean(`系主任：${required(txt(m.name), "teacher name")}`), bodyHtml: lawPerson(m, true) };
  }
  if (path === "/teacher") {
    const people = asArr(required(asObj(data["teacherListzh-TW"]).data as unknown[] | undefined ?? null, "teacherList"));
    const name = txt(people[0]?.categoryName) || "系所成員";
    return { title: name, bodyHtml: required(people.map((m) => lawPerson(m)).join("") || null, "members") };
  }
  const cats = asArr(asObj(data["dataCategoryzh-TW"]).data);
  const type = asObj(asObj(data["dataTypezh-TW"]).data);
  const typeName = txt(type.name);
  const chosen = cate ? cats.filter((c) => String(c.id) === cate) : cats;
  const blocks = (chosen.length ? chosen : cats).map((c) => {
    const pages = asArr(c.pages).map((p) => {
      const head = [txt(p.sub_title), txt(p.title)].filter(Boolean).join("｜");
      const link = txt(p.url);
      return `<h3>${escapeHtml(head)}</h3>${link ? `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` : ""}${lawBlocks(p.content, p.files)}`;
    });
    return `<h2>${escapeHtml(txt(c.name))}</h2>${lawBlocks(c.content, c.files)}${pages.join("\n")}`;
  });
  const news = asArr(asObj(data["newsFullListzh-TW"]).data).map((n) => {
    const head = [txt(n.sub_title), txt(n.title)].filter(Boolean).join("｜");
    const href = txt(n.url) || (txt(n.urltag) ? `${LAW_ORIGIN}/news/${txt(n.urltag)}` : "");
    const date = taiwanDate(txt(n.post_date));
    return `<li>${href ? `<a href="${escapeHtml(href)}">${escapeHtml(head)}</a>` : escapeHtml(head)}${date ? `（${date}）` : ""}</li>`;
  });
  const name = cate ? txt(chosen[0]?.name) : "";
  const title = name && name !== typeName ? `${typeName ? `${typeName}：` : ""}${name}` : typeName;
  return {
    title: clean(required(title || null, "category name")),
    bodyHtml: blocks.join("\n") + (news.length ? `<h2>相關公告</h2><ul>${news.join("")}</ul>` : ""),
  };
}

// ── 財政學系 finc.ntpu.edu.tw（Nuxt，與法律系同廠商的較新版本；2026-12-14 加入）──────────────────
// 頁面資料的欄位改名：公告列表與師資都是 resListzh-TW、內文與介紹頁是 resDatazh-TW、/data 頁的欄位沒有 zh-TW 後綴。
// 公告列表只有第一頁在頁面裡（每頁 10 則；翻頁走瀏覽器端 API，不使用），所以每個分類只收最新 10 則。

const FINC_ORIGIN = "https://finc.ntpu.edu.tw";
/**
 * 公告列表：/news 三個分類（最新公告、學術活動、獎助學金），加上 /data 分類頁的文章清單（招生面試名單、法規、
 * 榮譽榜等；這些文章的內文也在 /news/<代碼>，分類頁只有標題）。
 */
export const FINC_LISTS: { path: "/news" | `/data/${number}`; cate: number }[] = [
  ...[1, 2, 4].map((cate) => ({ path: "/news" as const, cate })),
  ...([[1, 1], [10, 39], [11, 41], [12, 47], [4, 8], [9, 30], [14, 49], [6, 21], [7, 25], [7, 26], [7, 55], [7, 56]] as const).map(
    ([type, cate]) => ({ path: `/data/${type}` as const, cate }),
  ),
];

const nuxtKey = (data: Record<string, unknown>, base: string): Obj => asObj(data[`${base}zh-TW`] ?? data[base]);

export const fincSite: HtmlSite = {
  origin: FINC_ORIGIN,
  listPath: "/news",
  detailPath: "/news/",
  listCount: FINC_LISTS.length,

  listRequest(_page, list = 0) {
    const { path, cate } = FINC_LISTS[list] ?? FINC_LISTS[0]!;
    return { target: `${path}?cate=${cate}`, path, method: "GET", query: { cate: String(cate) } };
  },

  detailRequest(id, item) {
    const path = lawNewsPath(id, item);
    return { target: path, path, method: "GET" };
  },

  detailUrl(id, item) {
    return `${FINC_ORIGIN}${lawNewsPath(id, item)}`;
  },

  parseList(html) {
    const data = nuxtData(html);
    // /news 的列表在 resList（urltag），/data 分類頁的文章在 dataList（newsUrltag、date_at）
    const isNews = data["resListzh-TW"] !== undefined;
    const list = isNews ? nuxtKey(data, "resList") : nuxtKey(data, "dataList");
    const items: ListItem[] = [];
    let external = 0;
    for (const n of asArr(required(Array.isArray(list.data) ? list.data : null, isNews ? "resList" : "dataList"))) {
      const tag = txt(isNews ? n.urltag : n.newsUrltag);
      if (!/^[A-Za-z0-9]{6,20}$/.test(tag) || txt(n.url)) {
        external++;
        continue;
      }
      const head = [txt(n.sub_title), txt(n.title)].filter(Boolean).join("｜");
      const date = taiwanDate(txt(isNews ? n.post_date : n.date_at).slice(0, 10));
      items.push({ id: `finc${tag}`, title: clean(head), date, path: `/news/${tag}` });
    }
    return { items, external, totalPages: 1 };
  },

  parseDetail(html) {
    const d = asObj(nuxtKey(nuxtData(html), "resData").data);
    const title = clean(required(txt(d.title), "news title"));
    const sub = txt(d.sub_title);
    const bodyHtml = (sub ? `<p>${escapeHtml(sub)}</p>` : "") + lawBlocks(d.content, d.files);
    const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("/storage/"));
    return { title, date: taiwanDate(txt(d.post_date)), bodyHtml, attachments: collectFiles(files, `${FINC_ORIGIN}/`, (a) => a.text) };
  },
};

/**
 * 財政學系內容頁：/target/<代碼>（系所介紹）、/teacher?cate=（師資名單）、/page/<代碼>（自訂頁）、
 * /data/<類型>?cate=（招生、學生園地、系友、法規等分類：分類內容＋該分類的文章清單）。
 */
export function parseFincPage(html: string, path: string, cate: string | undefined): { title: string; bodyHtml: string } {
  const data = nuxtData(html);
  if (Object.keys(data).some((k) => k.startsWith("customData"))) return parseLawPage(html, path, cate);
  if (path.startsWith("/target/")) {
    const d = asObj(required(nuxtKey(data, "resData").data as Obj | undefined ?? null, "resData"));
    return { title: clean(required(txt(d.title), "page title")), bodyHtml: lawBlocks(d.content, d.files) };
  }
  if (path === "/teacher") {
    const people = asArr(required(nuxtKey(data, "resList").data as unknown[] | undefined ?? null, "resList"));
    const cats = asArr(nuxtKey(data, "resCategory").data);
    const name = txt(cats.find((c) => String(c.id) === cate)?.name) || txt(people[0]?.categoryName) || "系所成員";
    const rows = people.map((m) => lawPerson(m) + (txt(m.duties) ? `<p>經歷：${escapeHtml(txt(m.duties))}</p>` : ""));
    return { title: name, bodyHtml: required(rows.join("") || null, "members") };
  }
  const cats = asArr(nuxtKey(data, "dataCategory").data);
  const typeName = txt(asObj(nuxtKey(data, "dataType").data).name);
  const chosen = cate ? cats.filter((c) => String(c.id) === cate) : cats;
  const blocks = (chosen.length ? chosen : cats).map((c) => `<h2>${escapeHtml(txt(c.name))}</h2>${lawBlocks(c.content, c.files)}`);
  const articles = asArr(nuxtKey(data, "dataList").data)
    .filter((n) => !cate || txt(n.categoryName) === txt(chosen[0]?.name))
    .map((n) => {
      const head = [txt(n.sub_title), txt(n.title)].filter(Boolean).join("｜");
      const tag = txt(n.newsUrltag);
      const href = txt(n.url) || (/^[A-Za-z0-9]{6,20}$/.test(tag) ? `${FINC_ORIGIN}/news/${tag}` : "");
      const date = taiwanDate(txt(n.date_at).slice(0, 10));
      return `<li>${href ? `<a href="${escapeHtml(href)}">${escapeHtml(head)}</a>` : escapeHtml(head)}${date ? `（${date}）` : ""}</li>`;
    });
  const name = cate ? txt(chosen[0]?.name) : "";
  const title = name && name !== typeName ? `${typeName ? `${typeName}：` : ""}${name}` : typeName;
  return {
    title: clean(required(title || null, "category name")),
    bodyHtml: blocks.join("\n") + (articles.length ? `<h2>相關文章</h2><ul>${articles.join("")}</ul>` : ""),
  };
}

// ── 公共行政暨政策學系 pa.ntpu.edu.tw（October CMS 自製版型；2026-12-14 加入）──────────────────────────
// 文章編號全站共用：同一篇可能同時出現在最新消息與系友會等列表，以編號去重。內文頁有五種網址，
// 由列表提供（ListItem.path，含查詢參數），請求時拆成路徑與參數。

const PA_ORIGIN = "https://pa.ntpu.edu.tw";

/**
 * 公告列表（各自翻頁）：最新消息五類、各學制專區、招生文章、系友會、英荃基金會。
 * 2026-12-14 全部翻完約 150 頁、521 篇；學制專區的訊息公告多半是最新消息的轉貼，但各頁都散有只出現在專區的公告，
 * 所以仍全部翻完（只翻前幾頁會把後面頁的公告誤判為下架）。
 */
export const PA_LISTS: { path: string; query: Record<string, string> }[] = [
  ...[2, 8, 9, 10, 3].map((c) => ({ path: "/news", query: { category_id: String(c) } })),
  ...([["/bachelor", [6, 14, 15, 17]], ["/extbachelor", [7, 71, 21]], ["/master", [38, 39, 40]], ["/insmaster", [28, 29]], ["/doctor", [30, 31, 32]]] as const)
    .flatMap(([path, cats]) => cats.map((c) => ({ path, query: { category_id: String(c) } }))),
  ...([["bachelor_adm", [35, 36, 43]], ["extbachelor_adm", [69, 44, 45]], ["master_adm", [46, 47, 70]], ["insmaster_adm", [""]], ["doctor_adm", [48, 49]]] as const)
    .flatMap(([type, cats]) => cats.map((c) => ({ path: "/article-list", query: { type, category_id: String(c) } }))),
  ...[50, 51].map((c) => ({ path: "/friend-articles", query: { category_id: String(c) } })),
  ...[54, 55, 56].map((c) => ({ path: "/foundation-articles", query: { category_id: String(c) } })),
  // 英文版各學制的 Requirements, Procedures & Forms（bachelor 78、master 79、doctor 80）目前是空的，不收
];

/** 內文頁：news_detail?id=、student_detail?type=&category_id=&id=、admission_detail?type=&id=、friend-detail?id=、foundation-detail?id=。 */
export const PA_DETAIL_PATHS = ["/news_detail", "/student_detail", "/admission_detail", "/friend-detail", "/foundation-detail"];
const PA_DETAIL = /^https:\/\/pa\.ntpu\.edu\.tw(\/(?:news_detail|student_detail|admission_detail|friend-detail|foundation-detail))\?([^#"]+)$/;

function paSplit(id: string, item?: ListItem): { path: string; query: Record<string, string> } {
  const m = /^([^?]+)\?(.+)$/.exec(item?.path ?? "");
  if (!m || !PA_DETAIL_PATHS.includes(m[1]!)) throw new IngestionError("INTERNAL_ERROR", `pa detail path unknown: ${id}`);
  return { path: m[1]!, query: Object.fromEntries(new URLSearchParams(m[2]!)) };
}

export const paSite: HtmlSite = {
  origin: PA_ORIGIN,
  listPath: "/news",
  detailPath: "/news_detail",
  listCount: PA_LISTS.length,

  listRequest(page, list = 0) {
    const { path, query: base } = PA_LISTS[list] ?? PA_LISTS[0]!;
    const query = page > 1 ? { ...base, page: String(page) } : { ...base };
    return { target: `${path}?${new URLSearchParams(query)}`, path, method: "GET", query };
  },

  detailRequest(id, item) {
    const { path, query } = paSplit(id, item);
    return { target: `${path}?${new URLSearchParams(query)}`, path, method: "GET", query };
  },

  detailUrl(id, item) {
    const { path, query } = paSplit(id, item);
    return `${PA_ORIGIN}${path}?${new URLSearchParams(query)}`;
  },

  parseList(html) {
    const root = dom(html);
    const box = required(root.querySelector("div.content-box"), "div.content-box");
    const items: ListItem[] = [];
    const seen = new Set<string>();
    // 只收本站內文頁的連結；列表上的外部連結（Google 表單、PDF）不是公告
    for (const a of box.querySelectorAll("a[href]")) {
      const href = (a.getAttribute("href") ?? "").replace(/&amp;/g, "&");
      const m = PA_DETAIL.exec(href);
      if (!m) continue;
      const query = new URLSearchParams(m[2]!);
      const num = query.get("id") ?? "";
      if (!/^\d{1,7}$/.test(num) || seen.has(num)) continue;
      seen.add(num);
      const title = clean(a.querySelector(".tab-tit")?.text ?? a.text);
      const date = /\d{4}-\d{2}-\d{2}/.exec(a.querySelector(".tab-date")?.text ?? a.parentNode?.text ?? "")?.[0] ?? "";
      items.push({ id: `pa${num.padStart(7, "0")}`, title, date, path: `${m[1]}?${query}` });
    }
    const pages = [...html.matchAll(/[?&](?:amp;)?page=(\d{1,3})\b/g)].map((m) => Number(m[1]));
    return { items, external: 0, totalPages: Math.max(1, ...pages) };
  },

  parseDetail(html) {
    const left = required(dom(html).querySelector("div.content-left"), "div.content-left");
    const title = clean(left.querySelector("h2")?.text);
    const date = /\d{4}-\d{2}-\d{2}/.exec(left.querySelector("div.tab-date")?.text ?? "")?.[0] ?? "";
    for (const el of left.querySelectorAll("h2, div.tab-date, script, style")) el.remove();
    const bodyHtml = left.innerHTML;
    const files = left.querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("/storage/"));
    return { title, date, bodyHtml, attachments: collectFiles(files, `${PA_ORIGIN}/`, (a) => a.text) };
  },
};

/**
 * 公行系內容頁：固定介紹頁（div.content-left）、師資分類、法規與檔案下載清單（div.content-box，去掉麵包屑與分類選單）。
 * 標題用麵包屑去掉「首頁」後的各段（例如「碩士班：課程地圖」「系所介紹：教育目標」）：
 * 各學制都有同名頁面（課程地圖、相關法規），只取最後一段會分不出學制。
 */
export function parsePaPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const box = required(root.querySelector("div.content-box"), "div.content-box");
  const crumbs = root.querySelectorAll("ol.breadcrumb li").map((li) => clean(li.text).replace(/[\u2800\s]+$/u, "")).filter((t) => t && t !== "首頁" && t !== "Home");
  const parts = crumbs.filter((t, i) => crumbs.indexOf(t) === i);
  const head = clean(box.querySelector("h2")?.text);
  const body = box.querySelector("div.content-left") ?? box;
  for (const el of body.querySelectorAll("nav, div.content-menu, ul.pagination, div.pagination, script, style")) el.remove();
  if (body === box) box.querySelector("h2")?.remove();
  const title = parts.length ? parts.slice(-2).join("：") : head;
  return { title: required(title || null, "page title"), bodyHtml: body.innerHTML };
}

// ── 不動產與城鄉環境學系 www.rebe.ntpu.edu.tw（JSP，與語言中心、GMBA 同廠商的另一種版型；2026-12-14 加入）──
// 列表 <區>/<區>.jsp?dm_id=&npage=（GET 翻頁，div.newsList 或文字清單），內文 <區>_in.jsp?np_no=／np_id=／cp_no=，
// 標題 div.right_title、內文 section.text_area（沒有時用 div.right_contentBg）。

const REBE_ORIGIN = "https://www.rebe.ntpu.edu.tw";
const REBE_AREAS = ["news", "student", "study", "alumns", "research"] as const;

/** 公告與各專區的列表（dm_id）。 */
export const REBE_LISTS: { path: string; dm: string }[] = [
  ...["DM1735034035081", "DM1734086302258", "DM1734086291532", "DM1734086283426", "DM1734086274666", "DM1734086261275", "DM1734079834645", "DM1644562594037"]
    .map((dm) => ({ path: "/web/news/news.jsp", dm })),
  ...["DM1734491279410", "DM1734088076273", "DM1734088089387", "DM1734088067380", "DM1733900625381"].map((dm) => ({ path: "/web/student/student.jsp", dm })),
  ...["DM1734089535610", "DM1734089511098", "DM1734089480113", "DM1734089384976", "DM1741333137166", "DM1734089341465", "DM1733907412741"]
    .map((dm) => ({ path: "/web/study/study.jsp", dm })),
  ...["DM1695279734405", "DM1644564513717", "DM1657699140092", "DM1652672886723", "DM1695283925281"].map((dm) => ({ path: "/web/research/research.jsp", dm })),
];
export const REBE_DETAIL_PATHS = REBE_AREAS.map((a) => `/web/${a}/${a}_in.jsp`);
const REBE_DETAIL = /^(?:\.\.\/(news|student|study|alumns|research)\/)?(news|student|study|alumns|research)_in\.jsp\?([^#"]+)$/;
const REBE_KEY = /^(?:NP|CP)\d{10,16}$/;

function rebeSplit(id: string, item?: ListItem): { path: string; query: Record<string, string> } {
  const m = /^([^?]+)\?(.+)$/.exec(item?.path ?? "");
  if (!m || !REBE_DETAIL_PATHS.includes(m[1]!)) throw new IngestionError("INTERNAL_ERROR", `rebe detail path unknown: ${id}`);
  return { path: m[1]!, query: Object.fromEntries(new URLSearchParams(m[2]!)) };
}

/** 不動產系頁面：標題 div.right_title，內文 section.text_area（清單頁用 div.right_contentBg）。 */
export function parseRebePage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  // 期刊頁的標題區塊被註解掉：改用麵包屑最後一段
  const crumb = root.querySelectorAll("div.crumb_area a, div.crumb_area span").map((e) => clean(e.text)).filter((t) => t && !/^(home|navigate_next)$/.test(t));
  const title = clean(root.querySelector("div.right_title")?.text) || required(crumb.at(-1) ?? null, "div.right_title");
  const body = required(root.querySelector("section.text_area") ?? root.querySelector("div.right_contentBg"), "div.right_contentBg");
  for (const el of body.querySelectorAll("script, style, form, div.btn_area, div.number_pageArea")) el.remove();
  return { title, bodyHtml: body.innerHTML };
}

export const rebeSite: HtmlSite = {
  origin: REBE_ORIGIN,
  listPath: "/web/news/news.jsp",
  detailPath: "/web/news/news_in.jsp",
  listCount: REBE_LISTS.length,

  listRequest(page, list = 0) {
    const { path, dm } = REBE_LISTS[list] ?? REBE_LISTS[0]!;
    const query: Record<string, string> = page > 1 ? { dm_id: dm, npage: String(page) } : { dm_id: dm };
    return { target: `${path}?${new URLSearchParams(query)}`, path, method: "GET", query };
  },

  detailRequest(id, item) {
    const { path, query } = rebeSplit(id, item);
    return { target: `${path}?${new URLSearchParams(query)}`, path, method: "GET", query };
  },

  detailUrl(id, item) {
    const { path, query } = rebeSplit(id, item);
    return `${REBE_ORIGIN}${path}?${new URLSearchParams(query)}`;
  },

  parseList(html) {
    const root = dom(html);
    const right = required(root.querySelector("div.right_contentBg"), "div.right_contentBg");
    const items: ListItem[] = [];
    const seen = new Set<string>();
    for (const a of right.querySelectorAll("a[href]")) {
      const m = REBE_DETAIL.exec((a.getAttribute("href") ?? "").replace(/&amp;/g, "&"));
      if (!m || (m[1] && m[1] !== m[2])) continue;
      const area = m[2]!;
      const query = new URLSearchParams(m[3]!);
      const key = query.get("np_no") ?? query.get("np_id") ?? query.get("cp_no") ?? "";
      if (!REBE_KEY.test(key) || seen.has(key)) continue;
      seen.add(key);
      const card = a.querySelector("div.newsListIn") ?? a.parentNode;
      const title = clean(a.querySelector("div.news_tit")?.text ?? card?.querySelector("div.news_tit, h3, h4")?.text ?? a.text);
      const raw = /(\d{4})[./-](\d{2})[./-](\d{2})/.exec(card?.text ?? "");
      items.push({ id: `rebe${key}`, title, date: raw ? `${raw[1]}-${raw[2]}-${raw[3]}` : "", path: `/web/${area}/${area}_in.jsp?${query}` });
    }
    const pages = [...html.matchAll(/goselectedpage\((\d{1,3})\)/g)].map((m) => Number(m[1]));
    return { items, external: 0, totalPages: Math.max(1, ...pages) };
  },

  parseDetail(html) {
    const { title, bodyHtml } = parseRebePage(html);
    const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("/uploads/"));
    return { title, date: "", bodyHtml, attachments: collectFiles(files, `${REBE_ORIGIN}/web/news/`, (a) => a.text) };
  },
};

// ── WordPress REST API（都市計劃研究所、自然資源與環境管理研究所；2026-12-14 加入）──────────────────
// 兩站都是 WordPress，以 /index.php?rest_route=/wp/v2/... 讀 JSON（自然資源所沒有 /wp-json 改寫規則；抓取範圍只限 /index.php，
// 不開放整個網站路徑）。
// 文章列表用 offset 每次 100 篇（page 超過最後一頁會回 400，offset 超過只回空陣列），內文另抓單篇。
// 官方連結用 /?p=<編號>（WordPress 會轉到文章網址）。

export const WP_PER_PAGE = 100;
export const WP_PATH = "/index.php";

interface WpItem {
  id?: number;
  date?: string;
  modified_gmt?: string;
  link?: string;
  title?: { rendered?: string };
  content?: { rendered?: string };
}

function wpJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new IngestionError("PARSER_DRIFT", `page structure changed: ${what} is not JSON`);
  }
}

/** 文章或頁面的內文：去掉版面編輯器夾帶的 style／script。 */
function wpBody(rendered: string): string {
  // 舊版 Visual Composer 沒展開的短代碼（海山學研究中心）：vc_raw_html 是編碼過的版面程式碼，整段拿掉
  const root = dom(rendered.replace(/\[vc_raw_html[^\]]*\][^[]*\[\/vc_raw_html\]/g, ""));
  for (const el of root.querySelectorAll("style, script, noscript")) el.remove();
  return root.innerHTML.replace(/\[\/?vc_[^\]]*\]/g, "");
}

const wpTitle = (item: WpItem): string => clean(htmlToText(item.title?.rendered ?? ""));

export function wpSite(origin: string, prefix: string): HtmlSite {
  return {
    origin,
    listPath: WP_PATH,
    detailPath: WP_PATH,
    listRequest(page) {
      const query = {
        rest_route: "/wp/v2/posts",
        per_page: String(WP_PER_PAGE),
        offset: String((page - 1) * WP_PER_PAGE),
        _fields: "id,date,title",
      };
      return { target: `${WP_PATH}?${new URLSearchParams(query)}`, path: WP_PATH, method: "GET", query };
    },
    detailRequest(id) {
      const query = { rest_route: `/wp/v2/posts/${wpPostId(prefix, id)}`, _fields: "id,date,title,content,link" };
      return { target: `${WP_PATH}?${new URLSearchParams(query)}`, path: WP_PATH, method: "GET", query };
    },
    detailUrl(id) {
      return `${origin}/?p=${wpPostId(prefix, id)}`;
    },
    parseList(text, page = 1) {
      const rows = wpJson(text, "post list");
      if (!Array.isArray(rows)) throw new IngestionError("PARSER_DRIFT", "page structure changed: post list is not an array");
      const items: ListItem[] = (rows as WpItem[])
        .filter((r) => Number.isInteger(r.id))
        .map((r) => ({ id: `${prefix}${String(r.id).padStart(7, "0")}`, title: wpTitle(r), date: (r.date ?? "").slice(0, 10) }));
      // 滿 100 篇就再讀下一批；不足表示已到最後
      return { items, external: 0, totalPages: rows.length === WP_PER_PAGE ? page + 1 : page };
    },
    parseDetail(text) {
      const r = wpJson(text, "post") as WpItem;
      const bodyHtml = wpBody(r.content?.rendered ?? "");
      const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? ""));
      return { title: wpTitle(r), date: (r.date ?? "").slice(0, 10), bodyHtml, attachments: collectFiles(files, `${origin}/`, (a) => a.text) };
    },
  };
}

function wpPostId(prefix: string, id: string): number {
  const n = Number(id.slice(prefix.length));
  if (!id.startsWith(prefix) || !Number.isInteger(n) || n <= 0) throw new IngestionError("INTERNAL_ERROR", `wp post id unknown: ${id}`);
  return n;
}

/** WordPress 頁面（/index.php?rest_route=/wp/v2/pages/<編號>）：官方連結與修改時間取自 JSON。 */
export function parseWpPage(text: string): { title: string; bodyHtml: string; url?: string; updatedAt?: string } {
  const r = wpJson(text, "page") as WpItem;
  const link = r.link ?? "";
  const modified = r.modified_gmt ? `${r.modified_gmt}Z` : "";
  return {
    title: required(wpTitle(r) || null, "page title"),
    bodyHtml: wpBody(r.content?.rendered ?? ""),
    ...(/^https:\/\/[a-z]+\.ntpu\.edu\.tw\//.test(link) ? { url: link } : {}),
    ...(!Number.isNaN(Date.parse(modified)) ? { updatedAt: new Date(modified).toISOString() } : {}),
  };
}


// ── 資訊工程學系 www.csie.ntpu.edu.tw（PHP 自製版型；2026-12-15 加入）──────────────────────────────
// 列表 /pages/<分類> 一頁列出該分類全部公告（不翻頁），內文 /pages_detail/<編號>；
// 標題 div.content-box 的 h1（分類）與 h3（篇名），內文 div.content。

const CSIE_ORIGIN = "https://www.csie.ntpu.edu.tw";
/** 公告分類：系所公告、演講資訊、榮譽捷報、企業徵才。 */
export const CSIE_LISTS = [7, 5, 2, 6];
const CSIE_DETAIL = /^(?:https?:)?\/\/www\.csie\.ntpu\.edu\.tw\/pages_detail\/(\d{1,7})$/;

/** h3 只取自己的文字（裡面夾著空的 h4 與分隔線）。 */
function csieHeading(box: HTMLElement, selector: string): string {
  const el = box.querySelector(selector);
  if (!el) return "";
  for (const child of el.querySelectorAll("h4, div")) child.remove();
  return clean(el.text);
}

export const csieSite: HtmlSite = {
  origin: CSIE_ORIGIN,
  listPath: "/pages/",
  detailPath: "/pages_detail/",
  listCount: CSIE_LISTS.length,

  listRequest(_page, list = 0) {
    const path = `/pages/${CSIE_LISTS[list] ?? CSIE_LISTS[0]}`;
    return { target: path, path, method: "GET" };
  },

  detailRequest(id) {
    const path = `/pages_detail/${csieNumber(id)}`;
    return { target: path, path, method: "GET" };
  },

  detailUrl(id) {
    return `${CSIE_ORIGIN}/pages_detail/${csieNumber(id)}`;
  },

  parseList(html) {
    const box = required(dom(html).querySelector("div.content-box div.content"), "div.content-box");
    const items: ListItem[] = [];
    const seen = new Set<string>();
    for (const a of box.querySelectorAll("div.list a[href]")) {
      const m = CSIE_DETAIL.exec(a.getAttribute("href") ?? "");
      if (!m || seen.has(m[1]!)) continue;
      seen.add(m[1]!);
      const raw = clean(a.text);
      const date = /^\[(\d{4}-\d{2}-\d{2})\]/.exec(raw)?.[1] ?? "";
      items.push({ id: `csie${m[1]!.padStart(7, "0")}`, title: clean(raw.replace(/^\[\d{4}-\d{2}-\d{2}\]/, "")), date });
    }
    return { items, external: 0, totalPages: 1 };
  },

  parseDetail(html) {
    const { title, bodyHtml } = parseCsiePage(html);
    const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("/uploads/"));
    return { title: csieHeading(dom(html).querySelector("div.content-box")!, "h3") || title, date: "", bodyHtml, attachments: collectFiles(files, `${CSIE_ORIGIN}/`, (a) => a.text) };
  },
};

function csieNumber(id: string): number {
  const n = Number(id.replace(/^csie/, ""));
  if (!id.startsWith("csie") || !Number.isInteger(n) || n <= 0) throw new IngestionError("INTERNAL_ERROR", `csie id unknown: ${id}`);
  return n;
}

/**
 * 資工系頁面：內文頁（h1 分類＋h3 篇名，例如「修業辦法：115學年度入學學士班」）、師資頁（h1「師資簡介」＋h2 類別）。
 */
export function parseCsiePage(html: string): { title: string; bodyHtml: string } {
  const box = required(dom(html).querySelector("div.content-box"), "div.content-box");
  const h1 = clean(box.querySelector("h1")?.text);
  const h3 = csieHeading(box, "h3");
  const h2 = clean(box.querySelector("h2")?.text);
  const name = h3 || h2;
  const title = name && !name.includes(h1) ? `${h1 ? `${h1}：` : ""}${name}` : name || h1;
  const body = box.querySelector("div.content") ?? box;
  // 師資頁的姓名索引（div.linkbar）沒有結束標籤、把整頁名單包在裡面：只移除索引連結本身
  for (const el of body.querySelectorAll("h1, h3, div.linkbar > a[href^='#'], div.gtx-trans, script, style")) el.remove();
  return { title: required(title || null, "page title"), bodyHtml: body.innerHTML };
}

// ── 通訊工程學系 www.ce.ntpu.edu.tw（PHP 自製版型；2026-12-15 加入）────────────────────────────────
// 列表 /mods/basic/news.php?news=<分類>&page=<頁>（分頁列只顯示前後幾頁，逐頁讀最大頁碼），內文 post.php?id=；
// 標題 h3.title、內文 div#content。

const CE_ORIGIN = "https://www.ce.ntpu.edu.tw";
const CE_BASE = "/mods/basic/";
/** 公告分類：系辦公告、招生快訊、學術活動（課務訊息只有一篇固定說明，當內容頁收）。 */
export const CE_LISTS = [1, 2, 3];

export const ceSite: HtmlSite = {
  origin: CE_ORIGIN,
  listPath: `${CE_BASE}news.php`,
  detailPath: `${CE_BASE}post.php`,
  listCount: CE_LISTS.length,

  listRequest(page, list = 0) {
    const query = { news: String(CE_LISTS[list] ?? CE_LISTS[0]), page: String(page) };
    const path = `${CE_BASE}news.php`;
    return { target: `${path}?${new URLSearchParams(query)}`, path, method: "GET", query };
  },

  detailRequest(id) {
    const path = `${CE_BASE}post.php`;
    const query = { id: String(ceNumber(id)) };
    return { target: `${path}?${new URLSearchParams(query)}`, path, method: "GET", query };
  },

  detailUrl(id) {
    return `${CE_ORIGIN}${CE_BASE}post.php?id=${ceNumber(id)}`;
  },

  parseList(html, page = 1) {
    const root = dom(html);
    const body = required(root.querySelector("tbody.tb"), "tbody.tb");
    const items: ListItem[] = [];
    for (const row of body.querySelectorAll("tr")) {
      const a = row.querySelector("a.link[href]");
      const m = /^(?:\.\.\/\.\.\/mods\/basic\/)?post\.php\?id=(\d{1,7})$/.exec(a?.getAttribute("href") ?? "");
      if (!a || !m) continue;
      items.push({ id: `ce${m[1]!.padStart(7, "0")}`, title: clean(a.text), date: taiwanDate(clean(row.querySelector("small")?.text)) });
    }
    // 分頁列只顯示目前頁前後幾頁，而且最後一頁之後仍會列出頁碼：讀到沒有公告的頁面就停
    const pages = [...html.matchAll(/[?&](?:amp;)?page=(\d{1,3})\b/g)].map((m) => Number(m[1]));
    return { items, external: 0, totalPages: items.length ? Math.max(page, ...pages) : page };
  },

  parseDetail(html) {
    const { title: heading, bodyHtml } = parseCePage(html, `${CE_BASE}post.php`);
    const title = required(heading || null, "h3.title");
    const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("uploads/"));
    return { title, date: "", bodyHtml, attachments: collectFiles(files, `${CE_ORIGIN}${CE_BASE}`, (a) => a.text) };
  },
};

function ceNumber(id: string): number {
  const n = Number(id.replace(/^ce/, ""));
  if (!id.startsWith("ce") || !Number.isInteger(n) || n <= 0) throw new IngestionError("INTERNAL_ERROR", `ce id unknown: ${id}`);
  return n;
}

/**
 * 通訊系頁面：右欄 div#content（列表型頁面沒有 #content，用右欄 div.col-md-9）。
 * 頁面多半沒有標題（h3.title 空白），改用選單上連到本頁的連結文字。
 */
export function parseCePage(html: string, path: string, query?: Record<string, string>): { title: string; bodyHtml: string } {
  const root = dom(html);
  const self = `${path.split("/").pop()}${query && Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`;
  const menu = root.querySelectorAll("a[href]").find((a) => (a.getAttribute("href") ?? "").endsWith(`/${self}`) && clean(a.text));
  const title = clean(root.querySelector("h3.title")?.text) || clean(menu?.text);
  const columns = root.querySelectorAll("div.col-md-9");
  const body = required(root.querySelector("div#content") ?? columns.at(-1) ?? null, "div#content");
  for (const el of body.querySelectorAll("script, style, link, h3.title")) el.remove();
  // 固定頁的標題由來源設定提供（多數頁面沒有標題）；內文頁一定有 h3.title
  return { title, bodyHtml: body.innerHTML };
}

// ── 電機工程學系 ee.ntpu.edu.tw（舊版 WordPress，沒有 REST API；2026-12-30 加入）────────────────────
// 所有內容都在根路徑：列表 /?page_id=2&n=<頁>（訊息公告，含全部分類，每頁 15 則），內文 /?p=<編號>，
// 固定頁 /?page_id=<編號>。來源以 rootPathOnly 限定只能抓 / 與登記的數字參數。

const EE_ORIGIN = "https://ee.ntpu.edu.tw";
const EE_DETAIL = /^https?:\/\/ee\.ntpu\.edu\.tw\/?\?p=(\d{1,7})$/;

function eeNumber(id: string): number {
  const n = Number(id.replace(/^ee/, ""));
  if (!id.startsWith("ee") || !Number.isInteger(n) || n <= 0) throw new IngestionError("INTERNAL_ERROR", `ee id unknown: ${id}`);
  return n;
}

export const eeSite: HtmlSite = {
  origin: EE_ORIGIN,
  listPath: "/",
  detailPath: "/",

  listRequest(page) {
    const query = { page_id: "2", n: String(page) };
    return { target: `/?${new URLSearchParams(query)}`, path: "/", method: "GET", query };
  },

  detailRequest(id) {
    const query = { p: String(eeNumber(id)) };
    return { target: `/?${new URLSearchParams(query)}`, path: "/", method: "GET", query };
  },

  detailUrl(id) {
    return `${EE_ORIGIN}/?p=${eeNumber(id)}`;
  },

  parseList(html) {
    const body = required(dom(html).querySelector("div.tab-content tbody"), "news table");
    const items: ListItem[] = [];
    for (const row of body.querySelectorAll("tr")) {
      const a = row.querySelector("a[href]");
      const m = EE_DETAIL.exec(a?.getAttribute("href") ?? "");
      if (!a || !m) continue;
      const d = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(row.text);
      items.push({ id: `ee${m[1]!.padStart(7, "0")}`, title: clean(a.text), date: d ? taiwanDate(`${d[1]}-${d[2]}-${d[3]}`) : "" });
    }
    const total = required(/共\s*\d+\s*筆\s*\/\s*(\d{1,3})\s*頁/.exec(html)?.[1], "page count");
    return { items, external: 0, totalPages: Number(total) };
  },

  parseDetail(html) {
    const post = required(dom(html).querySelector("div.blog-grid"), "div.blog-grid");
    const title = clean(required(post.querySelector("h2.blog-grid-title-lg")?.text, "post title"));
    for (const el of post.querySelectorAll("h2.blog-grid-title-lg, ul.blog-grid-info, div.addthis_sharing_toolbox, script, style")) el.remove();
    const files = post.querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? ""));
    return { title, date: "", bodyHtml: post.innerHTML, attachments: collectFiles(files, `${EE_ORIGIN}/`, (a) => a.text) };
  },
};

/**
 * 電機系固定頁：麵包屑與頁尾註解之間的內容，去掉側邊選單、留言表單；表單下載的分類頁籤與「全部」重複，只留「全部」。
 * 標題用麵包屑（三層以上去掉第一層）：大學部、碩士班各有同名的〈課程規劃〉。
 */
export function parseEePage(html: string): { title: string; bodyHtml: string } {
  const crumbs = dom(html).querySelectorAll("ul.breadcrumb li").map((li) => clean(li.text)).filter((t) => t && t !== "首頁");
  const parts = crumbs.length > 2 ? crumbs.slice(1) : crumbs;
  const start = html.indexOf("<!--=== End Breadcrumbs ===-->");
  const end = html.indexOf("<!--=== Footer", start);
  const root = dom(required(start >= 0 && end > start ? html.slice(start, end) : null, "page body"));
  for (const el of root.querySelectorAll("script, style, div.sidebar-group, div.comment-respond")) el.remove();
  // 其他頁籤連同按鈕保留：htmlToText 以按鈕判斷頁籤在官網上看不看得到
  for (const el of root.querySelectorAll("div.tab-pane")) if (/^formdownload-[1-9]/.test(el.getAttribute("id") ?? "")) el.remove();
  return { title: required(parts.join("：") || null, "page title"), bodyHtml: root.innerHTML };
}

// ── 財務金融英語碩士學位學程 GMBA www.gmba.ntpu.edu.tw（JSP，與語言中心同一家廠商、版型不同；2026-11-03 加入）──
// 列表 news.jsp?npage=（每頁 12 則）只顯示月、日；內文頁 news_in.jsp?np_id=NP + 建立時間（毫秒），日期取自編號。

/**
 * GMBA 內容頁與公告內文：標題 div.right_title h1、內文 div.text_area。
 * 師資、校友、檔案下載是清單頁，沒有 text_area：改用右側區塊（去掉標題）。
 */
export function parseGmbaPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const title = clean(required(root.querySelector("div.right_title h1"), "div.right_title h1").text);
  const area = root.querySelector("div.right div.text_area") ?? root.querySelector("div.text_area");
  const right = root.querySelector("div.right");
  const body = required(area ?? right, "div.text_area");
  if (!area) for (const el of body.querySelectorAll("div.right_title")) el.remove();
  for (const el of body.querySelectorAll("script, style")) el.remove();
  return { title, bodyHtml: body.innerHTML };
}

/** NP1791882343315 → 台灣日期（編號是建立時間的毫秒數）。 */
export function gmbaDate(id: string): string {
  const ms = Number(/^NP(\d{13})$/.exec(id)?.[1]);
  if (!ms) return "";
  return new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
}

export const gmbaSite: HtmlSite = {
  origin: "https://www.gmba.ntpu.edu.tw",
  listPath: "/web/news/news.jsp",
  detailPath: "/web/news/news_in.jsp",

  listRequest(page) {
    return { target: `${this.listPath}?npage=${page}`, path: this.listPath, method: "GET", query: { npage: String(page) } };
  },

  detailRequest(id) {
    return { target: `${this.detailPath}?np_id=${id}`, path: this.detailPath, method: "GET", query: { np_id: id } };
  },

  detailUrl(id) {
    return `${this.origin}${this.detailPath}?np_id=${id}`;
  },

  parseList(html) {
    const pages = [...html.matchAll(/goselectedpage\((\d+)\)/g)].map((m) => Number(m[1]));
    const totalPages = Math.max(1, ...pages);
    const items: ListItem[] = [];
    let external = 0;
    const lists = dom(html).querySelectorAll("div.list div.list_in");
    required(lists.length ? lists : null, "div.list");
    // 第一頁上方三則是 div.title 裡的連結，下方列表是整塊包在連結裡；上方三則也會出現在下方列表
    const seen = new Set<string>();
    for (const item of lists) {
      const a = item.querySelector("a[href]");
      const id = /news_in\.jsp\?(?:[^#]*&)?np_id=(NP\d{13})\b/.exec(a?.getAttribute("href") ?? "")?.[1];
      if (!id) {
        external++;
        continue;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({ id, title: clean(item.querySelector("div.title")?.text), date: gmbaDate(id) });
    }
    return { items, external, totalPages };
  },

  parseDetail(html, id) {
    const { title, bodyHtml } = parseGmbaPage(html);
    const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? ""));
    const attachments = collectFiles(files, `${this.origin}${this.detailPath}`, (a) => a.text);
    return { title, date: gmbaDate(id), bodyHtml, attachments };
  },
};

/**
 * Google 協作平台（電子商務研究中心 ebrc.gm.ntpu.edu.tw）：標題是 div[role=main] 的 h1，
 * 內文是頁面上各個 section（第一個是標題、最後一個是頁尾的單位資訊）。
 */
export function parseGoogleSitesPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const main = required(root.querySelector('div[role="main"]'), "div[role=main]");
  const title = clean(main.querySelector("h1")?.text) || clean(root.querySelector("title")?.text.split(" - ").pop());
  const sections = required(root.querySelectorAll("section").length ? root.querySelectorAll("section") : null, "section");
  for (const sec of sections) for (const el of sec.querySelectorAll("script, style")) el.remove();
  return { title: required(title, "page title"), bodyHtml: sections.map((sec) => sec.innerHTML).join("\n") };
}

// ── 企業永續發展研究中心 ccs.ntpu.edu.tw（靜態 HTML＋前端讀 backend/data.json；2026-11-03 加入）──

/** 靜態頁：標題取 <title> 的「 - 」或「 | 」之前，內文是 body 去掉頁首、頁尾、選單與程式。 */
export function parseCcsPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const title = clean(required(root.querySelector("title"), "title").text.split(/ [-|] /)[0]);
  // 部分頁面的 <body> 前有未關閉的標籤，解析後沒有 body：改用整份 html（head 裡只有 title 與 meta）
  const body = required(root.querySelector("body") ?? root.querySelector("html"), "body");
  for (const el of body.querySelectorAll("head, script, style, noscript, header, footer, nav, #header, #footer")) el.remove();
  return { title: required(title, "title"), bodyHtml: body.innerHTML };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 純文字（\n 換行）→ 段落 HTML，交給 htmlToText 統一處理。 */
function textToHtml(text: string): string {
  return text
    .split(/\n/)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
}

function ccsData(json: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new IngestionError("PARSER_DRIFT", "page structure changed: data.json is not JSON");
  }
  return required(data && typeof data === "object" ? (data as Record<string, unknown>) : null, "data.json object");
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** data.json 的 news：每則有 id、title、date（YYYY-MM-DD）、content（純文字）；內文頁 news-detail.html?id=。 */
export function parseCcsNews(json: string): InlineNews[] {
  const data = ccsData(json);
  const news = required(Array.isArray(data.news) ? (data.news as unknown[]) : null, "data.json news");
  const out: InlineNews[] = [];
  for (const raw of news) {
    const n = raw as Record<string, unknown>;
    const number = Number(n.id);
    const title = clean(str(n.title));
    if (!Number.isInteger(number) || number <= 0 || number >= 10_000_000 || !title) continue;
    const body = str(n.content) || str(n.excerpt);
    out.push({
      number,
      title,
      date: taiwanDate(str(n.date)),
      bodyHtml: textToHtml(body),
      url: `https://ccs.ntpu.edu.tw/pages/news/news-detail.html?id=${number}`,
    });
  }
  return out;
}

const CCS_TEAM_GROUPS: [string, string][] = [
  ["center_members", "中心成員"],
  ["advisors", "顧問"],
  ["full_time", "專任研究人員"],
  ["part_time", "兼任研究人員"],
];

/** 組織成員頁（organization.html）由前端讀 data.json 的 team 產生：依組別列出姓名、職稱、簡介與聯絡方式。 */
export function parseCcsTeam(json: string): { title: string; bodyHtml: string } {
  const team = required(ccsData(json).team as Record<string, unknown> | undefined, "data.json team");
  const parts: string[] = [];
  for (const [key, label] of CCS_TEAM_GROUPS) {
    const members = Array.isArray(team[key]) ? (team[key] as Record<string, unknown>[]) : [];
    if (members.length === 0) continue;
    parts.push(`<h2>${label}</h2>`);
    for (const m of members) {
      const fields = [
        str(m.name),
        str(m.position) && `職務：${str(m.position)}`,
        str(m.bio) && `簡介：${str(m.bio)}`,
        str(m.email) && `電子郵件：${str(m.email)}`,
        str(m.phone) && `電話：${str(m.phone)}`,
      ].filter(Boolean);
      if (fields.length) parts.push(`<p>${fields.map(escapeHtml).join("；")}</p>`);
    }
  }
  return { title: "組織成員", bodyHtml: required(parts.join(""), "team members") };
}

// ── 商學院與所屬學系的網站（同一套 PHP 系統，伺服器端產生 HTML）────────────────────────────
// 商學院 www.aacsb.ntpu.edu.tw（使用者 2026-10-13 指定）；企管系、金融系、會計系、統計系（2026-10-14 指定）。
// 最新消息列表沒有分頁、只列最新約 20 則；內文頁 view.php?id=（企管系是 nid=）是流水號的 base64，
// 各網站流水號各自獨立。使用者選擇補齊歷史公告：列表以「起始號到最新流水號」的每個編號當作項目，
// 每次只抓有限數量的未收錄編號；已刪除的編號回傳沒有標題的空白頁，記入隔離區後不再重抓。

export interface CollegeSiteSpec {
  origin: string;
  /** 內文頁參數名稱：多數網站是 id，企管系是 nid。 */
  idParam: "id" | "nid";
  /** 公告編號前綴（一個英文字母）＋ 7 位流水號（RecordIdSchema 至少 8 碼）。 */
  idPrefix: string;
  /** 內容頁編號前綴（例如 cobp001t01）。 */
  pagePrefix: string;
  /** 列出最新公告連結的頁面（用來找最新流水號）。 */
  listPath: string;
  listQuery?: Record<string, string>;
  /** 最小流水號（企管系從 1000001 起編）。 */
  firstNumber: number;
  /** 網站放在子目錄時的路徑前綴（金融科技中心是 /fintech）；listPath 要自行包含。 */
  basePath?: string;
}

/** 補齊歷史公告時列出的最大數量（避免流水號異常時產生過多項目）。 */
const COLLEGE_MAX_ITEMS = 20_000;

export function collegeId(spec: Pick<CollegeSiteSpec, "idPrefix">, n: number): string {
  return `${spec.idPrefix}${String(n).padStart(7, "0")}`;
}

function collegeNumber(spec: CollegeSiteSpec, id: string): number {
  const m = new RegExp(`^${spec.idPrefix}(\\d{7})$`).exec(id);
  if (!m) throw new IngestionError("INTERNAL_ERROR", `bad college news id: ${id}`);
  return Number(m[1]);
}

/** 流水號 ↔ view.php 的參數（base64）。 */
export function collegeParam(n: number): string {
  return btoa(String(n));
}

function collegeDecode(param: string): number | null {
  try {
    const n = Number(atob(decodeURIComponent(param)));
    return Number.isInteger(n) && n > 0 && n < 10_000_000 ? n : null;
  } catch {
    return null;
  }
}

/** 內文裡每次瀏覽都會變的計數（「預覽人數:129」）：不收，避免每次抓取都被當成內容變動。 */
const VIEW_COUNTER = /<center>\s*預覽人數[:：]\s*\d+\s*<\/center>|預覽人數[:：]\s*\d+/g;

export function collegeSite(spec: CollegeSiteSpec): HtmlSite {
  const linkRe = new RegExp(`view\\.php\\?${spec.idParam}=([A-Za-z0-9+/%]{2,20}(?:={0,2}|(?:%3D){0,2}))`, "g");
  const view = `${spec.basePath ?? ""}/view.php`;
  return {
    origin: spec.origin,
    listPath: spec.listPath,
    detailPath: view,

    listRequest() {
      const q = spec.listQuery;
      const target = q ? `${spec.listPath}?${new URLSearchParams(q)}` : spec.listPath;
      return { target, path: spec.listPath, method: "GET", ...(q ? { query: q } : {}) };
    },

    detailRequest(id) {
      const param = collegeParam(collegeNumber(spec, id));
      return { target: `${view}?${spec.idParam}=${param}`, path: view, method: "GET", query: { [spec.idParam]: param } };
    },

    detailUrl(id) {
      return `${spec.origin}${view}?${spec.idParam}=${collegeParam(collegeNumber(spec, id))}`;
    },

    parseList(html) {
      const numbers = [...html.matchAll(linkRe)]
        .map((m) => collegeDecode(m[1]!))
        .filter((n): n is number => n !== null && n >= spec.firstNumber);
      const max = required(numbers.length ? Math.max(...numbers) : null, "news links");
      const items: ListItem[] = [];
      const min = Math.max(spec.firstNumber, max - COLLEGE_MAX_ITEMS + 1);
      for (let n = max; n >= min; n--) items.push({ id: collegeId(spec, n), title: "", date: "" });
      return { items, external: 0, totalPages: 1 };
    },

    parseDetail(html) {
      const root = dom(html.replace(VIEW_COUNTER, ""));
      const main = required(root.querySelector("div.main"), "div.main");
      const head = main.querySelector("div.post-content");
      const title = clean(head?.querySelector("h3")?.text);
      // 刊登時間寫在內文下方（商學院、統計系）或標題右側（金融系）
      const date = taiwanDate(
        /刊登時間：\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/.exec(main.text)?.[1] ??
          /([0-9]{4}-[0-9]{2}-[0-9]{2})/.exec(head?.text ?? "")?.[1] ??
          "",
      );
      const posts = main.querySelector("div.blog-posts") ?? main;
      // 內文：去掉區塊標題（最新消息）、標題卡片與聯絡人／刊登時間等欄位
      for (const el of posts.querySelectorAll("article.post, h3")) el.remove();
      let bodyHtml = posts.innerHTML.replace(/<p>\s*(聯絡人|聯絡電話|刊登時間|分享連結)：[\s\S]*?<\/p>/g, "");
      if (!title) bodyHtml = "";
      const files = posts
        .querySelectorAll("a[href]")
        .filter((a) => FILE_EXT.test(a.getAttribute("href") ?? "") || (a.getAttribute("href") ?? "").includes("uploads/file/"));
      const attachments = collectFiles(files, `${spec.origin}${spec.basePath ?? ""}/`, (a) => a.text);
      return { title, date, bodyHtml, attachments };
    },
  };
}

export const COLLEGE_SITES = {
  aacsb: { origin: "https://www.aacsb.ntpu.edu.tw", idParam: "id", idPrefix: "b", pagePrefix: "cobp", listPath: "/news.php", listQuery: { id: "0", ids: "17" }, firstNumber: 1 },
  dba: { origin: "https://www.dba.ntpu.edu.tw", idParam: "nid", idPrefix: "d", pagePrefix: "dbap", listPath: "/index.php", firstNumber: 1_000_001 },
  coop: { origin: "https://coop.ntpu.edu.tw", idParam: "id", idPrefix: "c", pagePrefix: "coopp", listPath: "/index.php", firstNumber: 1 },
  stat: { origin: "https://www.stat.ntpu.edu.tw", idParam: "id", idPrefix: "s", pagePrefix: "statp", listPath: "/index.php", firstNumber: 1 },
  // 會計系的最新消息沒有內文頁（見 parseAccNews），只有內容頁走這裡
  acc: { origin: "https://www.acc.ntpu.edu.tw", idParam: "id", idPrefix: "a", pagePrefix: "accp", listPath: "/news.php", firstNumber: 1 },
  // 2026-10-16 加入：休閒運動管理學系（最新消息同會計系，在列表頁）、國際企業研究所、數位行銷進修學士學位學程
  lsm: { origin: "https://lsm.ntpu.edu.tw", idParam: "id", idPrefix: "l", pagePrefix: "lsmp", listPath: "/news.php", firstNumber: 1 },
  giib: { origin: "https://giib.ntpu.edu.tw", idParam: "id", idPrefix: "g", pagePrefix: "giibp", listPath: "/index.php", firstNumber: 1 },
  dma: { origin: "https://www.dma.ntpu.edu.tw", idParam: "id", idPrefix: "m", pagePrefix: "dmap", listPath: "/index.php", firstNumber: 1 },
  // 2026-11-03 加入（使用者指定）：碩士在職專班 IEMBA、金融科技暨綠色金融研究中心（商學院網站的 /fintech/ 子目錄）
  iemba: { origin: "https://iemba.ntpu.edu.tw", idParam: "id", idPrefix: "i", pagePrefix: "iembap", listPath: "/index.php", firstNumber: 1 },
  fintech: { origin: "https://www.aacsb.ntpu.edu.tw", basePath: "/fintech", idParam: "id", idPrefix: "f", pagePrefix: "fintechp", listPath: "/fintech/index.php", firstNumber: 1 },
  // 2026-12-30 加入：全球變遷與永續科學研究中心（列表解析見 centers.ts）
  cgcss: { origin: "https://cgcss.ntpu.edu.tw", idParam: "id", idPrefix: "cgcss", pagePrefix: "cgcssp", listPath: "/page.php", listQuery: { id: "228", ids: "1" }, firstNumber: 1 },
  // 2027-01-02 加入：推廣教育組（只用內容頁；公告在「最新消息」分頁裡，課程頁見 office-sites.ts）
  dce: { origin: "https://dce.ntpu.edu.tw", idParam: "id", idPrefix: "dce", pagePrefix: "dcep", listPath: "/page.php", firstNumber: 1 },
} as const satisfies Record<string, CollegeSiteSpec>;

export type CollegeSiteKey = keyof typeof COLLEGE_SITES;

/** 商學院公告編號：b + 7 位流水號。 */
export function aacsbId(n: number): string {
  return collegeId(COLLEGE_SITES.aacsb, n);
}
export const aacsbParam = collegeParam;
export const aacsbSite = collegeSite(COLLEGE_SITES.aacsb);

/**
 * 內容頁：page.php?id=N 一次包含該組所有分頁（tab-pane），ids 只決定預設開哪一頁。
 * 每組抓一次（ids=1），再依分頁切成一筆一筆。按鈕被註解掉、也不是預設顯示的分頁不收。
 */
export interface SitePage {
  key: string;
  title: string;
  path: string;
  bodyHtml: string;
}

export function parseCollegeGroup(html: string, group: number, pagePrefix: string, basePath = ""): SitePage[] {
  // 各網站常有沒正確關閉的標籤（商學院 USR 計畫頁、統計系與會計系師資頁），用 DOM 解析分頁會被截斷或互相包住：
  // 改在原始 HTML 上，以每個 tab-pane 的開頭切段，到下一個 tab-pane 或頁尾為止。
  const raw = html.replace(VIEW_COUNTER, "").replace(/<!--[\s\S]*?-->/g, "");
  required(/<div[^>]*class="main"/.test(raw) ? true : null, "div.main");
  const labels = new Map<string, string>();
  for (const m of raw.matchAll(/<a[^>]*href="#([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const text = clean(htmlToText(m[2]!));
    if (text && !labels.has(m[1]!)) labels.set(m[1]!, text);
  }
  const opens = [...raw.matchAll(/<div\b[^>]*class="([^"]*\btab-pane\b[^"]*)"[^>]*>/g)].map((m) => ({
    index: m.index!,
    end: m.index! + m[0].length,
    cls: m[1]!,
    id: /\bid="([^"]+)"/.exec(m[0])?.[1] ?? "",
  }));
  const footer = raw.search(/<footer\b|id="footer"/);
  // 沒有分頁按鈕的組（休閒運動管理學系每組只有一頁）：以左側選單目前所在的項目當標題
  const active = /class="active"[^>]*>\s*<a[^>]*>([^<]{1,40})</.exec(raw)?.[1];
  const fallbackTitle = active ? clean(active) : "";
  const pages: SitePage[] = [];
  // 按鈕被註解掉、也不是預設顯示的分頁看不到，不收（同 visibleHtml）
  const hidden = (pane: (typeof opens)[number]) => Boolean(pane.id) && !/\bactive\b/.test(pane.cls) && !labels.has(pane.id);
  const visibleCount = opens.filter((p) => !hidden(p)).length;
  opens.forEach((pane, index) => {
    if (hidden(pane)) return;
    const next = opens[index + 1]?.index ?? (footer > pane.end ? footer : raw.length);
    const label = labels.get(pane.id) || (visibleCount === 1 && fallbackTitle) || `第 ${index + 1} 頁`;
    pages.push({
      key: `${pagePrefix}${String(group).padStart(3, "0")}t${String(index + 1).padStart(2, "0")}`,
      title: label,
      path: `${basePath}/page.php?id=${group}&ids=${index + 1}`,
      bodyHtml: raw.slice(pane.end, next),
    });
  });
  return pages;
}

export function parseAacsbGroup(html: string, group: number): SitePage[] {
  return parseCollegeGroup(html, group, COLLEGE_SITES.aacsb.pagePrefix);
}

/** 會計系最新消息的一則（列表頁上以彈出視窗顯示全文，沒有內文頁）。 */
export interface InlineNews {
  number: number;
  title: string;
  date: string;
  bodyHtml: string;
  /** 每則有自己的內文頁時（企業永續中心）；沒有則指向列表頁。 */
  url?: string;
}

/**
 * 會計系 news.php（最新一頁）與 r_news.php（「more...」第二頁；再往後的分頁要靠瀏覽器 session，抓不到）。
 * 每則是 div.modal#ssdefaultModal{流水號}：標題 h4.modal-title，內文 div.modal-body，最後一段是「刊登時間：」。
 */
export function parseAccNews(html: string): InlineNews[] {
  const root = dom(html.replace(VIEW_COUNTER, ""));
  const out: InlineNews[] = [];
  const seen = new Set<number>();
  for (const modal of root.querySelectorAll("div.modal")) {
    const n = Number(/^ssdefaultModal(\d{1,7})$/.exec(modal.getAttribute("id") ?? "")?.[1]);
    if (!n || seen.has(n)) continue;
    const title = clean(modal.querySelector("h4.modal-title")?.text);
    const body = modal.querySelector("div.modal-body");
    if (!title || !body) continue;
    seen.add(n);
    const date = taiwanDate(/刊登時間：\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/.exec(body.text)?.[1] ?? "");
    const bodyHtml = body.innerHTML.replace(/<p>\s*刊登時間：[\s\S]*?<\/p>/g, "");
    out.push({ number: n, title, date, bodyHtml });
  }
  return out;
}

// ── 資訊管理研究所 www.mis.ntpu.edu.tw（WordPress；使用者 2026-10-13 指定）─────────────────
// REST API 需要登入，改用公開的 wp-sitemap 當列表（列出全部文章，約 224 則）；
// 文章網址是 /YYYY/MM/DD/slug/，日期取自網址（內文頁沒有 article:published_time）。

/** 文章網址：sitemap 裡的原樣（slug 已百分比編碼）。 */
export const MIS_POST_PATH = /^\/(20\d{2})\/(\d{2})\/(\d{2})\/[A-Za-z0-9%_-]{1,400}\/$/;

/** FNV-1a 32 位元：把 slug 縮成固定長度的編號。 */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** 資管所文章編號：mis + 刊登日期 + 網址雜湊（例如 mis20261006a1b2c3d4）。 */
export function misPostId(path: string): string {
  const m = MIS_POST_PATH.exec(path);
  if (!m) throw new IngestionError("INTERNAL_ERROR", `bad mis post path: ${path}`);
  return `mis${m[1]}${m[2]}${m[3]}${fnv1a(path.toLowerCase())}`;
}

function misPath(id: string, item?: ListItem): string {
  if (!item?.path || misPostId(item.path) !== id) throw new IngestionError("INTERNAL_ERROR", `mis post path unknown: ${id}`);
  return item.path;
}

export const misSite: HtmlSite = {
  origin: "https://www.mis.ntpu.edu.tw",
  listPath: "/wp-sitemap-posts-post-1.xml",
  detailPath: "/",

  listRequest() {
    return { target: this.listPath, path: this.listPath, method: "GET" };
  },

  detailRequest(id, item) {
    const path = misPath(id, item);
    return { target: path, path, method: "GET" };
  },

  detailUrl(id, item) {
    return `${this.origin}${misPath(id, item)}`;
  },

  parseList(xml) {
    const items: ListItem[] = [];
    let external = 0;
    const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]!);
    required(locs.length ? locs : null, "sitemap <loc>");
    for (const loc of locs) {
      let url: URL;
      try {
        url = new URL(loc);
      } catch {
        external++;
        continue;
      }
      const m = MIS_POST_PATH.exec(url.pathname);
      if (url.origin !== this.origin || url.search || !m) {
        external++;
        continue;
      }
      items.push({ id: misPostId(url.pathname), title: "", date: `${m[1]}-${m[2]}-${m[3]}`, path: url.pathname });
    }
    return { items, external, totalPages: 1 };
  },

  parseDetail(html) {
    const root = dom(html);
    const title = clean(required(root.querySelector("h1.entry-title"), "h1.entry-title").text);
    const body = required(root.querySelector("div.post-content"), "div.post-content");
    const files = body.querySelectorAll("a[href]").filter((a) => FILE_EXT.test(a.getAttribute("href") ?? ""));
    const attachments = collectFiles(files, `${this.origin}/`, (a) => a.text);
    return { title, date: "", bodyHtml: body.innerHTML, attachments };
  },
};

/** 資管所固定頁面（WordPress page）：內文在 div.entry-content。 */
export function parseMisPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const title = clean(required(root.querySelector("h1.entry-title"), "h1.entry-title").text);
  const body = required(root.querySelector("div.entry-content"), "div.entry-content");
  return { title, bodyHtml: body.innerHTML };
}

export const HTML_SITES = {
  ...wpNewsSites,
  ...jspNewsSites,
  ...phpNewsSites,
  "library-ewpt": librarySite,
  "lc-jsp": lcSite,
  "aacsb-php": aacsbSite,
  "dba-php": collegeSite(COLLEGE_SITES.dba),
  "coop-php": collegeSite(COLLEGE_SITES.coop),
  "stat-php": collegeSite(COLLEGE_SITES.stat),
  "giib-php": collegeSite(COLLEGE_SITES.giib),
  "dma-php": collegeSite(COLLEGE_SITES.dma),
  "iemba-php": collegeSite(COLLEGE_SITES.iemba),
  "fintech-php": collegeSite(COLLEGE_SITES.fintech),
  "gmba-jsp": gmbaSite,
  "soc-nuxt": sociologySite,
  "law-nuxt": lawSite,
  "finc-nuxt": fincSite,
  "pa-october": paSite,
  "rebe-jsp": rebeSite,
  "csie-php": csieSite,
  "ce-php": ceSite,
  "ee-wp": eeSite,
  "up-wp": wpSite("https://urbanplanning.ntpu.edu.tw", "up"),
  "inrm-wp": wpSite("https://inrm.ntpu.edu.tw", "inrm"),
  "sw-module": moduleCmsSite({ origin: "https://sw.ntpu.edu.tw", newsLists: [5, 6, 7, 5430], idPrefix: "sw" }),
  "crm-module": moduleCmsSite({ origin: "https://crm.ntpu.edu.tw", newsLists: [95, 78, 79], idPrefix: "crm" }),
  "econ-rpage": rpageSite({ origin: "https://econ.ntpu.edu.tw", siteNo: "1001", listCategory: 32, idPrefix: "econ" }),
  "mis-wp": misSite,
} as const;

export function bodyText(html: string): string {
  return htmlToText(html);
}
