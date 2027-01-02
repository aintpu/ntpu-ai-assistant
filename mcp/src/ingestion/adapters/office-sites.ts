import { parse as parseHtml, type HTMLElement } from "node-html-parser";
import { IngestionError } from "../../shared/errors";
import { clean, collectFiles, required, taiwanDate, type HtmlSite, type ListItem } from "./html-sites";

/**
 * 雙語化學習辦公室、校務研究辦公室與推廣教育組課程頁（使用者 2027-01-02 指定）。
 */

function dom(html: string): HTMLElement {
  const root = parseHtml(html, { comment: false, blockTextElements: { script: false, style: false, noscript: false } });
  for (const el of root.querySelectorAll("script, style, noscript")) el.remove();
  return root;
}

const FILE = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|7z|csv)$/i;
const isFile = (a: HTMLElement) => FILE.test((a.getAttribute("href") ?? "").split(/[?#]/)[0]!);

// ── 雙語化學習辦公室 beo.ntpu.edu.tw（JSP）──────────────────────────────────────────────
// 公告分散在四個專區，各專區再分類；內文是 <專區>_in.jsp，編號參數名稱不同。只收中文分類（英文版是另一組分類）。

const BEO_ORIGIN = "https://beo.ntpu.edu.tw";
const BEO_SECTIONS = {
  n: { name: "news", param: "np_no" },
  t: { name: "train", param: "cp_id" },
  f: { name: "focus", param: "cp_no" },
  c: { name: "course", param: "cp_no" },
} as const;
type BeoSection = keyof typeof BEO_SECTIONS;

const BEO_LISTS: { section: BeoSection; dm?: string }[] = [
  { section: "n", dm: "DM1644562594037" }, // 一般公告
  { section: "n", dm: "DM1644562577758" }, // 活動消息
  { section: "t", dm: "DM1646375198668" }, // EMI 教師培訓
  { section: "t", dm: "DM1650595737963" }, // EMI TA 培訓
  { section: "f", dm: "DM1665131784538" }, // EMI Today
  { section: "f", dm: "DM1644564532573" }, // EMI Teacher Spotlight
  { section: "f", dm: "DM1684832180336" }, // EMI Student Spotlight
  { section: "f", dm: "DM1686731480177" }, // Podcast《好事成雙》
  { section: "f", dm: "DM1695279734405" }, // 雙語講座／諮詢
  { section: "f", dm: "DM1644564513717" }, // 雙語論壇
  { section: "f", dm: "DM1657699140092" }, // 學生競賽
  { section: "f", dm: "DM1652672886723" }, // 活動成果
  { section: "f", dm: "DM1695283925281" }, // 學習資源
  { section: "c" }, // 雙語課程
];

const beoListPath = (s: BeoSection) => `/web/${BEO_SECTIONS[s].name}/${BEO_SECTIONS[s].name}.jsp`;
const beoDetailPath = (s: BeoSection) => `/web/${BEO_SECTIONS[s].name}/${BEO_SECTIONS[s].name}_in.jsp`;
const BEO_KEYS = Object.keys(BEO_SECTIONS) as BeoSection[];

export const BEO_LIST_PATHS = BEO_KEYS.map(beoListPath);
export const BEO_DETAIL_RULES: Record<string, Record<string, RegExp>> = Object.fromEntries(
  BEO_KEYS.map((s) => [beoDetailPath(s), { [BEO_SECTIONS[s].param]: s === "n" ? /^NP\d{13}$/ : /^CP\d{13}$/ }]),
);

/** 編號：beo + 專區代碼 + 13 位建立時間（毫秒）。 */
function beoDetail(id: string): { path: string; query: Record<string, string> } {
  const m = /^beo([ntfc])(\d{13})$/.exec(id);
  if (!m) throw new IngestionError("INTERNAL_ERROR", `bad beo id: ${id}`);
  const section = m[1] as BeoSection;
  return { path: beoDetailPath(section), query: { [BEO_SECTIONS[section].param]: `${section === "n" ? "NP" : "CP"}${m[2]}` } };
}

/** 培訓專區不顯示日期：比照 GMBA 取編號裡的建立時間（UTC+8）。 */
function createdDate(stamp: string): string {
  return new Date(Number(stamp) + 8 * 3_600_000).toISOString().slice(0, 10);
}

function dotDate(el: HTMLElement | null | undefined): string {
  return taiwanDate(clean(el?.text).replace(/\./g, "-"));
}

export const beoSite: HtmlSite = {
  origin: BEO_ORIGIN,
  listPath: beoListPath("n"),
  detailPath: beoDetailPath("n"),
  listCount: BEO_LISTS.length,
  listRequest(page, list = 0) {
    const { section, dm } = BEO_LISTS[list]!;
    const query: Record<string, string> = { ...(dm ? { dm_id: dm } : {}), npage: String(page) };
    const path = beoListPath(section);
    return { target: `${path}?${new URLSearchParams(query)}`, path, method: "GET", query };
  },
  detailRequest(id) {
    const { path, query } = beoDetail(id);
    return { target: `${path}?${new URLSearchParams(query)}`, path, method: "GET", query };
  },
  detailUrl(id) {
    const { path, query } = beoDetail(id);
    return `${BEO_ORIGIN}${path}?${new URLSearchParams(query)}`;
  },
  parseList(html) {
    const area = required(dom(html).querySelector(".right .right_contentBg"), "beo list");
    const items: ListItem[] = [];
    let external = 0;
    for (const row of area.querySelectorAll(".newsList, .article_2_list, .article_list")) {
      // 摘要裡也有連結，標題連結一定是第一個
      const href = row.querySelector("a[href]")?.getAttribute("href") ?? "";
      const m = /(news|train|focus|course)_in\.jsp\?(?:[^"]*&)?(?:np_no|cp_id|cp_no)=(NP|CP)(\d{13})/.exec(href);
      const section = BEO_KEYS.find((s) => BEO_SECTIONS[s].name === m?.[1]);
      if (!m || !section) {
        external++;
        continue;
      }
      const date = dotDate(row.querySelector(".news_date, .article_date")) || createdDate(m[3]!);
      items.push({ id: `beo${section}${m[3]}`, title: clean(row.querySelector(".news_tit, .article_tit")?.text), date });
    }
    const totalPages = Math.max(1, ...Array.from(html.matchAll(/goselectedpage\((\d+)\)/g), (m) => Number(m[1])));
    return { items, external, totalPages };
  },
  parseDetail(html) {
    const right = required(dom(html).querySelector(".right"), "beo content");
    const body = required(right.querySelector(".right_contentBg"), "beo body");
    for (const el of body.querySelectorAll("input, button, .btn_area")) el.remove();
    return {
      title: clean(right.querySelector(".right_title")?.text),
      date: dotDate(right.querySelector(".right_titleDate")),
      bodyHtml: body.innerHTML,
      attachments: collectFiles(body.querySelectorAll("a[href]").filter(isFile), `${BEO_ORIGIN}/`, (a) => a.text),
    };
  },
};

/** 固定頁。檔案下載頁的連結只有圖示，把檔名放進連結文字。 */
export function parseBeoPage(html: string): { title: string; bodyHtml: string } {
  const right = required(dom(html).querySelector(".right"), "beo content");
  const body = required(right.querySelector(".right_contentBg"), "beo body");
  for (const el of body.querySelectorAll("input, button, .btn_area, i.material-icons")) el.remove();
  for (const row of body.querySelectorAll(".DownloadList")) {
    const name = row.querySelector(".DownloadTit");
    const links = row.querySelectorAll("a[href]");
    if (!name || links.length === 0) continue;
    for (const a of links) a.textContent = clean(name.text);
    name.remove();
  }
  return { title: clean(required(right.querySelector(".right_title"), "beo title").text), bodyHtml: body.innerHTML };
}

// ── 校務研究辦公室 www.ir.ntpu.edu.tw（PHP）：news.php 一頁列出全部公告 ─────────────────────

const IR_ORIGIN = "https://www.ir.ntpu.edu.tw";

function irNumber(id: string): string {
  const m = /^ir(\d{7})$/.exec(id);
  if (!m || Number(m[1]) === 0) throw new IngestionError("INTERNAL_ERROR", `bad ir id: ${id}`);
  return String(Number(m[1]));
}

/**
 * 標題列 h5 之後到頁尾是內容。內文常有沒關閉的標籤，用 DOM 找區塊會失敗（2027-01-02 實測 60 則有 21 則），直接切原始碼；
 * 附件連結的結尾寫成 <a>，先改回 </a>。
 */
function irContent(html: string): { title: string; bodyHtml: string } {
  const raw = html.replace(/<!--[\s\S]*?-->/g, "");
  const m = required(/class="widget-title"[^>]*>\s*<h5[^>]*>([\s\S]*?)<\/h5>/.exec(raw), "ir title");
  const start = m.index + m[0].length;
  const end = raw.slice(start).search(/<footer\b/);
  if (end < 0) throw new IngestionError("PARSER_DRIFT", "page structure changed: ir footer not found");
  return {
    title: clean(required(dom(m[1]!).text.trim(), "ir title")),
    bodyHtml: raw.slice(start, start + end).replace(/<a>/g, "</a>"),
  };
}

export const irSite: HtmlSite = {
  origin: IR_ORIGIN,
  listPath: "/news.php",
  detailPath: "/news_detail.php",
  listRequest: () => ({ target: "/news.php", path: "/news.php", method: "GET" }),
  detailRequest(id) {
    const n = irNumber(id);
    return { target: `/news_detail.php?id=${n}`, path: "/news_detail.php", method: "GET", query: { id: n } };
  },
  detailUrl: (id) => `${IR_ORIGIN}/news_detail.php?id=${irNumber(id)}`,
  parseList(html) {
    const items: ListItem[] = [];
    for (const cell of dom(html).querySelectorAll("td")) {
      const a = cell.querySelector("a[href]");
      const n = /^news_detail\.php\?id=(\d{1,7})$/.exec(a?.getAttribute("href") ?? "")?.[1];
      if (!a || !n) continue;
      items.push({ id: `ir${n.padStart(7, "0")}`, title: clean(a.text), date: taiwanDate(cell.text) });
    }
    required(items.length || null, "ir news links");
    return { items, external: 0, totalPages: 1 };
  },
  parseDetail(html) {
    const { title, bodyHtml } = irContent(html);
    const files = dom(bodyHtml).querySelectorAll("a[href]").filter((a) => (a.getAttribute("href") ?? "").includes("uploads/file/"));
    return { title, date: "", bodyHtml, attachments: collectFiles(files, `${IR_ORIGIN}/`, (a) => a.text) };
  },
};

export const parseIrPage = irContent;

// ── 推廣教育組 dce.ntpu.edu.tw：分頁與商學院同一套系統，課程內文是 list.php?p=<編號> ──────────────

/** 課程總覽（page.php?id=3）列出的課程編號，依出現順序、去重複。 */
export function dceCourseNumbers(html: string): string[] {
  const visible = html.replace(/<!--[\s\S]*?-->/g, "");
  return [...new Set(Array.from(visible.matchAll(/href=["']list\.php\?p=(\d{1,6})["']/g), (m) => m[1]!))];
}

/** 課程頁：標題在 p.g-title，其後到頁尾都是課程資訊。老師貼的內文常有沒關閉的標籤，直接切原始碼。 */
export function parseDceCourse(html: string): { title: string; bodyHtml: string } {
  const raw = html.replace(/<!--[\s\S]*?-->/g, "");
  const m = required(/<p[^>]*class="g-title"[^>]*>([\s\S]*?)<\/p>/.exec(raw), "course title");
  const start = m.index + m[0].length;
  const footer = raw.slice(start).search(/<footer\b/);
  return {
    title: clean(required(dom(m[1]!).text.trim(), "course title")),
    bodyHtml: raw.slice(start, footer >= 0 ? start + footer : undefined),
  };
}
