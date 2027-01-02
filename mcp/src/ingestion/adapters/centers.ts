import { parse as parseHtml, type HTMLElement } from "node-html-parser";
import { IngestionError } from "../../shared/errors";
import { beoSite, irSite } from "./office-sites";
import { clean, collectFiles, collegeId, collegeSite, COLLEGE_SITES, required, taiwanDate, wpSite, type HtmlSite, type ListItem } from "./html-sites";

/**
 * 師資培育中心與校級研究中心（使用者 2026-12-30 指定）。
 * 未收錄：亞洲暨泛太平洋地區研究中心（網站在已停用的舊版數位學苑，沒有內容可抓）、
 * 大數據與智慧城市研究中心（內容在 wordpress.com，不是學校網域）。
 */

function dom(html: string): HTMLElement {
  return parseHtml(html, { comment: false, blockTextElements: { script: false, style: false, noscript: false } });
}

function numberOf(prefix: string, id: string): number {
  const n = Number(id.slice(prefix.length));
  if (!id.startsWith(prefix) || !Number.isInteger(n) || n <= 0) throw new IngestionError("INTERNAL_ERROR", `bad ${prefix} news id: ${id}`);
  return n;
}

// ── 師資培育中心 tec.ntpu.edu.tw（PHP 自製版型）：列表 announcement-list.php?page=，內文 announcement-detail.php?id= ──

function tecSite(): HtmlSite {
  const origin = "https://tec.ntpu.edu.tw";
  const list = "/announcement-list.php";
  const detail = "/announcement-detail.php";
  return {
    origin,
    listPath: list,
    detailPath: detail,
    listRequest: (page) => ({ target: `${list}?page=${page}`, path: list, method: "GET", query: { page: String(page) } }),
    detailRequest(id) {
      const n = String(numberOf("tec", id));
      return { target: `${detail}?id=${n}`, path: detail, method: "GET", query: { id: n } };
    },
    detailUrl: (id) => `${origin}${detail}?id=${numberOf("tec", id)}`,
    parseList(html) {
      const root = dom(html);
      const items: ListItem[] = [];
      let external = 0;
      for (const a of required(root.querySelector("ul.announcement-list"), "announcement list").querySelectorAll("a.announcement-item")) {
        const m = /^\/?announcement-detail\.php\?id=(\d{1,7})$/.exec(a.getAttribute("href") ?? "");
        if (!m) {
          external++;
          continue;
        }
        const year = clean(a.querySelector(".announcement-date .year")?.text);
        const day = clean(a.querySelector(".announcement-date .day")?.text);
        items.push({ id: `tec${m[1]!.padStart(7, "0")}`, title: clean(a.querySelector(".announcement-title")?.text), date: taiwanDate(`${year}/${day}`) });
      }
      const pages = [...html.matchAll(/announcement-list\.php\?[^"]*\bpage=(\d{1,3})"/g)].map((m) => Number(m[1]));
      return { items, external, totalPages: Math.max(1, ...pages) };
    },
    parseDetail(html) {
      const article = required(dom(html).querySelector("article.content-card"), "article");
      const body = required(article.querySelector(".article-body"), "article body");
      const files = article.querySelectorAll("a[href]").filter((a) => (a.getAttribute("href") ?? "").includes("backend/uploads/"));
      for (const a of files) for (const el of a.querySelectorAll(".visually-hidden")) el.remove();
      return {
        title: clean(required(article.querySelector(".article-title"), "article title").text),
        date: taiwanDate(clean(article.querySelector(".article-meta")?.text)),
        bodyHtml: body.innerHTML,
        attachments: collectFiles(files, `${origin}/`, (a) => a.text),
      };
    },
  };
}

/** 師資培育中心內容頁（cus-page.php、member.php、download-list.php）：去掉麵包屑、篩選表單與分類頁籤。 */
export function parseTecPage(html: string): { title: string; bodyHtml: string } {
  const article = required(dom(html).querySelector("article.content-card"), "article");
  for (const el of article.querySelectorAll("nav, form, script, style, .member-toolbar, .list-summary, .visually-hidden")) el.remove();
  return { title: clean(required(article.querySelector("h2"), "page title").text), bodyHtml: article.innerHTML };
}

// ── 全球變遷與永續科學研究中心 cgcss.ntpu.edu.tw：與商學院同一套系統 ──────────────────────────
// 公告列在 page.php?id=228（一頁列出全部），只收列表上的公告，不以流水號補抓。

function cgcssSite(): HtmlSite {
  const spec = COLLEGE_SITES.cgcss;
  return {
    ...collegeSite(spec),
    parseList(html) {
      const items = new Map<string, ListItem>();
      for (const m of html.matchAll(/<a href="view\.php\?id=([A-Za-z0-9+/]{2,16}={0,2})"[^>]*>([\s\S]*?)<\/a>/g)) {
        const n = Number(atob(m[1]!));
        if (!Number.isInteger(n) || n <= 0) continue;
        const id = collegeId(spec, n);
        const text = clean(dom(m[2]!).text.replace(/&nbsp;/g, " "));
        items.set(id, { id, title: clean(text.replace(/^\d{4}-\d{2}-\d{2}/, "")), date: taiwanDate(text) });
      }
      required(items.size || null, "news links");
      return { items: [...items.values()], external: 0, totalPages: 1 };
    },
  };
}

// ── 財政暨金融研究中心 www.pubfin.ntpu.edu.tw（靜態 HTML）：news.html 與 event.html 列出 news_YYYYMMDD(-n).html ──

function pubfinSite(): HtmlSite {
  const origin = "https://www.pubfin.ntpu.edu.tw";
  const pathOf = (id: string) => {
    const m = /^pubfin(\d{8})(\d?)$/.exec(id);
    if (!m) throw new IngestionError("INTERNAL_ERROR", `bad pubfin news id: ${id}`);
    return `/news_${m[1]}${m[2] ? `-${m[2]}` : ""}.html`;
  };
  return {
    origin,
    listPath: "/news.html",
    detailPath: "/news.html",
    listCount: 2,
    listRequest(_page, list = 0) {
      const path = list === 0 ? "/news.html" : "/event.html";
      return { target: path, path, method: "GET" };
    },
    detailRequest: (id) => ({ target: pathOf(id), path: pathOf(id), method: "GET" }),
    detailUrl: (id) => `${origin}${pathOf(id)}`,
    parseList(html) {
      // event.html 有兩個 #content 區塊（學術活動、國際合作）
      const items = new Map<string, ListItem>();
      for (const a of dom(html).querySelectorAll("#content a[href]")) {
        const m = /^news_(\d{4})(\d{2})(\d{2})(?:-(\d))?\.html$/.exec(a.getAttribute("href") ?? "");
        const title = clean(a.text);
        if (!m || !title) continue;
        const id = `pubfin${m[1]}${m[2]}${m[3]}${m[4] ?? ""}`;
        if (!items.has(id)) items.set(id, { id, title, date: `${m[1]}-${m[2]}-${m[3]}` });
      }
      required(items.size || null, "news links");
      return { items: [...items.values()], external: 0, totalPages: 1 };
    },
    parseDetail(html, id) {
      const box = required(dom(html).querySelector("#container"), "container");
      const h1 = required(box.querySelector("h1"), "title");
      const title = clean(h1.text);
      h1.remove();
      const files = box.querySelectorAll("a[href]").filter((a) => /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar)$/i.test(a.getAttribute("href") ?? ""));
      return {
        title,
        date: `${id.slice(6, 10)}-${id.slice(10, 12)}-${id.slice(12, 14)}`,
        bodyHtml: box.innerHTML,
        attachments: collectFiles(files, `${origin}/`, (a) => a.text),
      };
    },
  };
}

export function parsePubfinPage(html: string): { title: string; bodyHtml: string } {
  const content = required(dom(html).querySelector("#content"), "content");
  return { title: clean(required(content.querySelector("h1"), "title").text), bodyHtml: content.innerHTML };
}

// ── 跨域人工智慧前瞻研究中心 ai4x.ntpu.edu.tw（靜態 HTML；公告清單在 /assets/data/news.zh.json）──────────

function ai4xSite(): HtmlSite {
  const origin = "https://ai4x.ntpu.edu.tw";
  const list = "/assets/data/news.zh.json";
  const pathOf = (id: string, item?: ListItem) => {
    if (!item?.path) throw new IngestionError("INTERNAL_ERROR", `ai4x news path unknown: ${id}`);
    return item.path;
  };
  return {
    origin,
    listPath: list,
    detailPath: list,
    listRequest: () => ({ target: list, path: list, method: "GET" }),
    detailRequest: (id, item) => ({ target: pathOf(id, item), path: pathOf(id, item), method: "GET" }),
    detailUrl: (id, item) => `${origin}${pathOf(id, item)}`,
    parseList(text) {
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new IngestionError("PARSER_DRIFT", "page structure changed: news list is not JSON");
      }
      const rows = Array.isArray(data) ? data : (Object.values(data ?? {}).find(Array.isArray) as unknown[] | undefined);
      const items = (required(rows, "news list") as { id?: unknown; title?: unknown; publish_date?: unknown }[]).flatMap((r): ListItem[] => {
        if (typeof r.id !== "string" || !/^[a-z0-9-]{1,120}$/.test(r.id)) return [];
        return [{ id: ai4xId(r.id), title: clean(String(r.title ?? "")), date: taiwanDate(String(r.publish_date ?? "")), path: `/zh/news/${r.id}.html` }];
      });
      required(items.length || null, "news items");
      return { items, external: 0, totalPages: 1 };
    },
    parseDetail(html) {
      const article = required(dom(html).querySelector("article.news-detail"), "news article");
      const h1 = required(article.querySelector("h1"), "title");
      const title = clean(h1.text);
      h1.remove();
      const files = article.querySelectorAll("a[href]").filter((a) => /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip)$/i.test(a.getAttribute("href") ?? ""));
      return { title, date: "", bodyHtml: article.innerHTML, attachments: collectFiles(files, `${origin}/zh/news/`, (a) => a.text) };
    },
  };
}

/** 公告代稱（slug）→ 編號：ai4x + 兩組 32 位元雜湊。 */
function ai4xId(slug: string): string {
  const hash = (seed: number) => {
    let h = seed;
    for (let i = 0; i < slug.length; i++) h = Math.imul(h ^ slug.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(16).padStart(8, "0");
  };
  return `ai4x${hash(0x811c9dc5)}${hash(0x9e3779b9)}`;
}

export function parseAi4xPage(html: string): { title: string; bodyHtml: string } {
  const root = dom(html);
  const main = required(root.querySelector("main"), "main");
  for (const el of main.querySelectorAll("script, style, nav, .breadcrumb, svg")) el.remove();
  return { title: clean(required(root.querySelector("title"), "title").text.split(" | ")[0]), bodyHtml: main.innerHTML };
}

/** 由 html-news 與 HTML_SITES 合併使用。 */
export const CENTER_SITES = {
  "tec-php": tecSite(),
  "cgcss-php": cgcssSite(),
  "pubfin-html": pubfinSite(),
  "haishan-wp": wpSite("https://haishan.ntpu.edu.tw", "haishan"),
  "ai4x-html": ai4xSite(),
  "beo-jsp": beoSite,
  "ir-php": irSite,
} satisfies Record<string, HtmlSite>;
