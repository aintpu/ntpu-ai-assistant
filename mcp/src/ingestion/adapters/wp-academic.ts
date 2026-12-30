import { parse, type HTMLElement } from "node-html-parser";
import { IngestionError } from "../../shared/errors";
import { htmlToText } from "../html-text";
import type { FetchPolicy, PersonalDataGuard, QueryRules, SourceDefinition, SourceRequest } from "../types";
import type { HtmlSite, ListItem } from "./html-sites";

const origins = {
  cl: "https://www.cl.ntpu.edu.tw",
  fach: "https://fach.ntpu.edu.tw",
  ipug: "https://ipug.ntpu.edu.tw",
  ee: "https://ee.ntpu.edu.tw",
};
type Unit = keyof typeof origins;
const rest = "/index.php";
const eeLists = [1503, 1496, 1499, 4398, 1507, 1501, 1748];

function drift(field: string): never {
  throw new IngestionError("PARSER_DRIFT", `WordPress: missing or invalid ${field}`);
}

function request(path: string, query: Record<string, string>): SourceRequest {
  return { method: "GET", path, query, target: `${path}?${new URLSearchParams(query)}` };
}

function numberOf(unit: Unit, id: string) {
  const value = id.slice(unit.length);
  if (!id.startsWith(unit) || !/^\d{7}$/.test(value) || !Number(value)) drift("post id");
  return String(Number(value));
}

function content(body: HTMLElement) {
  for (const el of body.querySelectorAll("style, script, noscript")) el.remove();
  return body.innerHTML;
}

function attachments(body: HTMLElement, origin: string) {
  const files = new Map<string, string>();
  for (const a of body.querySelectorAll("a[href]")) {
    try {
      const url = new URL(a.getAttribute("href")!, origin);
      if (/^https?:$/.test(url.protocol) && /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|7z|csv|txt)$/i.test(url.pathname)) {
        files.set(url.href, a.text.trim() || url.pathname.split("/").pop()!);
      }
    } catch {
      // 略過無效連結。
    }
  }
  return Array.from(files, ([url, name]) => ({ name, url }));
}

function json(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return drift("JSON");
  }
}

function rendered(text: string, origin: string) {
  const row = json(text);
  const title = htmlToText(row?.title?.rendered ?? "").trim();
  if (!title || typeof row.content?.rendered !== "string") drift("title/content");
  const body = parse(row.content.rendered);
  const modified = Date.parse(`${row.modified_gmt}Z`);
  return {
    title, bodyHtml: content(body),
    url: row.link?.startsWith(origin + "/") ? row.link : undefined,
    updatedAt: Number.isFinite(modified) ? new Date(modified).toISOString() : undefined,
    date: row.date?.slice(0, 10) ?? "", attachments: attachments(body, origin),
  };
}

// 中文系 posts 和 news 都是空陣列。公告在官網首頁連到的 /announcements-2/（Cool Timeline 外掛，REST 未開放），
// 新公告由列表自動發現；下列 6 個獨立頁不在該列表，維持明列。校外消息彙整頁另收為固定頁。
const clNotices = [8655, 8554, 7957, 7144, 5795, 5601];
function restSite(unit: Exclude<Unit, "ee">): HtmlSite {
  const origin = origins[unit];
  const route = unit === "cl" ? "/wp/v2/pages" : "/wp/v2/posts";
  return {
    origin, listPath: rest, detailPath: rest,
    listRequest(page) {
      return request(rest, {
        rest_route: route, per_page: "100", offset: String((page - 1) * 100), _fields: "id,date,title",
        ...(unit === "cl" ? { include: clNotices.join(",") } : {}),
      });
    },
    detailRequest(id) {
      return request(rest, { rest_route: `${route}/${numberOf(unit, id)}`, _fields: "id,date,title,content,link" });
    },
    detailUrl(id) {
      return `${origin}/?${unit === "cl" ? "page_id" : "p"}=${numberOf(unit, id)}`;
    },
    parseList(text, page = 1) {
      const rows = json(text);
      if (!Array.isArray(rows)) drift("post list");
      const items = rows.map((r) => {
        if (!Number.isInteger(r?.id) || r.id < 1 || r.id > 9999999 || !r.date) drift("post");
        return { id: unit + String(r.id).padStart(7, "0"), date: r.date.slice(0, 10), title: htmlToText(r.title?.rendered ?? "").trim() };
      });
      return { items, external: 0, totalPages: rows.length === 100 ? page + 1 : page };
    },
    parseDetail: (text) => rendered(text, origin),
  };
}

const clList = "/announcements-2/";
const clListPage = /^\/announcements-2\/page\/([1-9]\d{0,2})\/$/;
const clStory = /^\/timeline\/[A-Za-z0-9%_-]{1,800}\/$/;

function clUrl(href: string | undefined) {
  if (!href) return undefined;
  try {
    const url = new URL(href, origins.cl);
    return url.hostname === new URL(origins.cl).hostname ? url : undefined;
  } catch {
    return undefined;
  }
}

function fileName(url: URL) {
  const name = url.pathname.split("/").pop() || url.pathname;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

const clPages = restSite("cl");
const cl: HtmlSite = {
  ...clPages, listPath: clList, detailPath: "/timeline/", listCount: 2,
  listRequest(page, index = 0) {
    if (index === 1) return clPages.listRequest(page);
    const path = page === 1 ? clList : `${clList}page/${page}/`;
    return { method: "GET", path, target: path };
  },
  detailRequest(id, item) {
    numberOf("cl", id);
    if (!item?.path) return clPages.detailRequest(id);
    if (!clStory.test(item.path)) drift("CL story path");
    return { method: "GET", path: item.path, target: item.path };
  },
  detailUrl: (id, item) => (item?.path ? origins.cl + item.path : clPages.detailUrl(id)),
  parseList(text, page = 1) {
    if (/^\s*[[{]/.test(text)) return clPages.parseList(text, page);
    const root = parse(text);
    const stories = root.querySelectorAll(".ctl-story");
    if (!stories.length) drift("CL stories");
    const items: ListItem[] = [];
    let external = 0;
    for (const story of stories) {
      const a = story.querySelector(".ctl-title a[href]");
      const path = clUrl(a?.getAttribute("href"))?.pathname;
      if (!a || !path || !clStory.test(path)) {
        external++;
        continue;
      }
      const id = /^ctl-story-([1-9]\d{0,6})$/.exec(story.getAttribute("id") ?? "")?.[1] ?? drift("CL story id");
      const date = /^\d{4}-\d{2}-\d{2}$/.exec(story.querySelector(".story-date")?.text.trim() ?? "")?.[0] ?? drift("CL story date");
      // 只有海報的公告，內文頁是空白的，海報只出現在列表。
      const poster = clUrl(story.querySelector("a.ctl_glightbox[href]")?.getAttribute("href"));
      items.push({
        id: "cl" + id.padStart(7, "0"), title: a.text.trim(), date, path,
        ...(poster ? { attachments: [{ name: fileName(poster), url: poster.href }] } : {}),
      });
    }
    let totalPages = page;
    for (const a of root.querySelectorAll(".ctl-pagination a[href]")) {
      const n = clListPage.exec(clUrl(a.getAttribute("href"))?.pathname ?? "");
      if (n) totalPages = Math.max(totalPages, Number(n[1]));
    }
    return { items, external, totalPages };
  },
  parseDetail(text, id) {
    if (/^\s*\{/.test(text)) return clPages.parseDetail(text, id);
    const article = parse(text).querySelector(`article#post-${numberOf("cl", id)}`) ?? drift("CL story");
    const title = article.querySelector(".entry-title")?.text.trim();
    const body = article.querySelector(".post-content");
    if (!title || !body) drift("CL story title/content");
    return { title, date: "", bodyHtml: content(body), attachments: attachments(body, origins.cl) };
  },
};

const ee: HtmlSite = {
  origin: origins.ee, listPath: "/", detailPath: "/", listCount: eeLists.length,
  listRequest(page, index = 0) {
    return request("/", { page_id: String(eeLists[index]), n: String(page) });
  },
  detailRequest(id) {
    return request("/", { p: numberOf("ee", id) });
  },
  detailUrl(id) {
    return `${origins.ee}/?p=${numberOf("ee", id)}`;
  },
  parseList(html) {
    const root = parse(html);
    const items: ListItem[] = [];
    let external = 0;
    for (const row of root.querySelectorAll("tr")) {
      const a = row.querySelector("td a[href]");
      if (!a) continue;
      const link = a.getAttribute("href")!;
      const match = /^(?:https:\/\/ee\.ntpu\.edu\.tw\/|\/)?\?p=([1-9]\d{0,6})$/.exec(link);
      if (!match) {
        external++;
        continue;
      }
      const d = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(row.text);
      if (!d) drift("EE date");
      items.push({
        id: "ee" + match[1]!.padStart(7, "0"), title: a.text.trim(),
        date: `${d[1]}-${d[2]!.padStart(2, "0")}-${d[3]!.padStart(2, "0")}`,
      });
    }
    if (!items.length && !external && !root.querySelector("table tbody")) drift("EE list");
    let totalPages = 1;
    for (const a of root.querySelectorAll(".pagination a")) {
      const n = /[&?]n=(\d{1,3})$/.exec(a.getAttribute("href") ?? "");
      if (n) totalPages = Math.max(totalPages, Number(n[1]));
    }
    return { items, external, totalPages };
  },
  parseDetail(html) {
    const heading = parse(html).querySelector("h2.blog-grid-title-lg");
    if (!heading) drift("EE title");
    const title = heading.text.trim();
    const body = heading.parentNode ?? drift("EE body");
    heading.remove();
    body.querySelector(".overflow-h")?.remove();
    return { title, date: "", bodyHtml: content(body), attachments: attachments(body, origins.ee) };
  },
};

function htmlPage(html: string, selector: string, fallback?: string) {
  const root = parse(html);
  const title = root.querySelector("title")?.text.split(/ [|\-] /)[0]?.trim();
  const body = root.querySelector(selector) ?? (fallback && root.querySelector(fallback));
  if (!title || !body) drift("page");
  for (const el of body.querySelectorAll("#footer, #socket, .sidebar, .breadcrumb")) el.remove();
  return { title, bodyHtml: content(body) };
}

export const newsSites = { cl, fach: restSite("fach"), ipug: restSite("ipug"), ee };
export const pageParsers = {
  cl: (text: string) => rendered(text, origins.cl),
  ipug: (text: string) => rendered(text, origins.ipug),
  // Enfold 把同一頁的內容分散在多個 section，不能只取第一段。
  fach: (html: string) => htmlPage(html, "#main", "main.content"),
  ee: (html: string) => htmlPage(html, ".col-md-9.md-margin-bottom-40"),
};

function pages(ids: number[]) {
  return ids.map((id) => ({ path: rest, query: { rest_route: `/wp/v2/pages/${id}`, _fields: "id,title,content,link,modified_gmt" } }));
}

const fixed = {
  cl: pages([9, 1980, 2079, 2165, 2427, 2431, 2434, 2515, 2581, 3517, 3760, 4373, 4944, 5576, 6168, 6936, 7284, 7449]),
  ipug: pages([3285, 3288, 3294, 3297, 3303, 3306, 3309, 3312, 3321, 3327, 3330, 3333, 3336, 3342,
    3348, 3351, 3354, 3375, 4896, 4919, 4942, 4963, 4973, 4983, 6180, 6430, 6432, 6981]),
  fach: ["系所簡介", "招生訊息", "相關法規", "課程資訊"].map((name) => ({ path: `/${encodeURIComponent(name)}/` })),
  ee: [2040, 26, 4279, 4294, 2192, 2197, 2195, 3858, 4173, 4175, 4357, 4359, 4311, 3864, 2311, 4315,
    5251, 3894, 3898, 4100, 2315, 100, 4417, 4848, 4850, 4852, 4854].map((id) => ({ path: "/", query: { page_id: String(id) } })),
};

function policy(unit: Unit, news: boolean, fetch: FetchPolicy) {
  const html = unit === "ee" || (unit === "fach" && !news);
  const entrypoints = unit === "ee" ? ["/"] : html ? fixed.fach.map((p) => p.path) : [rest];
  const queryRules: QueryRules = {};
  if (unit === "ee") {
    queryRules["/"] = { page_id: /^[1-9]\d{0,6}$/ };
    if (news) Object.assign(queryRules["/"], { p: /^[1-9]\d{0,6}$/, n: /^[1-9]\d{0,2}$/ });
  } else if (!html) {
    queryRules[rest] = {
      rest_route: news && unit !== "cl" ? /^\/wp\/v2\/posts(\/\d{1,7})?$/ : /^\/wp\/v2\/pages(\/\d{1,7})?$/,
      _fields: /^[a-z_,]{1,60}$/,
    };
    if (news) Object.assign(queryRules[rest], { per_page: /^100$/, offset: /^\d{1,5}$/ });
    if (news && unit === "cl") queryRules[rest].include = new RegExp(`^${clNotices.join(",")}$`);
  }
  const clNews = unit === "cl" && news;
  if (clNews) entrypoints.push(clList);
  return {
    allowedPathPrefixes: unit === "ee" ? [] : clNews ? [...entrypoints, "/timeline/"] : entrypoints, entrypoints, queryRules,
    ...(clNews ? { pathRules: [clListPage, clStory] } : {}),
    fetch: {
      ...fetch, methods: ["GET" as const],
      // 中文系主機間歇回 500（2026-12-30 實測約兩成），下一次請求就恢復。
      ...(unit === "cl" ? { retriesOn500: 3 } : {}),
      acceptedContentTypes: clNews ? ["application/json", "text/html"] : [html ? "text/html" : "application/json"],
    },
  };
}

export function sources(fetch: FetchPolicy, personalDataGuard: PersonalDataGuard, freshness: SourceDefinition["freshness"]): SourceDefinition[] {
  return (Object.keys(origins) as Unit[]).flatMap((unit): SourceDefinition[] => {
    const origin = origins[unit];
    const common = {
      sourceUnit: unit, sourceType: "official_web" as const, trustLevel: "official" as const,
      origin, homepageUrl: origin + "/", newsUrlBase: origin, enabled: true, freshness,
    };
    return [
      {
        ...common, ...policy(unit, true, fetch), id: unit + "-announcements", entityType: "announcement", parser: "html-news",
        adapter: { kind: "html-news", site: unit, maxDetailsPerRun: 30, reverifyAfterSeconds: 30 * 86400, personalDataGuard },
      },
      {
        ...common, ...policy(unit, false, fetch), id: unit + "-site-pages", entityType: "page", parser: "html-pages",
        adapter: { kind: "html-pages", site: unit, pages: fixed[unit] },
      },
    ];
  });
}
