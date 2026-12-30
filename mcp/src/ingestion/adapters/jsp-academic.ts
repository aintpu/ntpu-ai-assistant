import { parse, type HTMLElement } from "node-html-parser";
import { IngestionError } from "../../shared/errors";
import type { FetchPolicy, PersonalDataGuard, QueryRules, SourceDefinition } from "../types";
import type { HtmlSite, ListItem } from "./html-sites";

// 同 GMBA：固定選單與 CP 編號，不跟隨頁面上任意連結。
type Page = { path: string; query?: Record<string, string> };

function menu(path: string, ids: string[], key = "cp_id"): Page[] {
  return ids.map((id) => ({ path: `/web/${path}.jsp`, query: { [key]: id } }));
}

function fixed(...paths: string[]): Page[] {
  return paths.map((path) => ({ path: `/web/${path}.jsp` }));
}

const pages = {
  icsi: [
    ...fixed("study/study", "study/study3", "study/qa", "people/people", "people/people2", "people/people3", "laws/laws", "contact/contact"),
    ...menu("apply/apply", ["CP1642493473564", "CP1642493483643", "CP1642493489181"]),
    ...menu("study/study2", ["DM1642488255963", "DM1642488308845", "DM1642488329423", "DM1672995092218", "DM1724665619294"], "dm_id"),
  ],
  aiam: [
    ...menu("about/about", ["CP1617245474065", "CP1623223547102", "CP1648437437929"]),
    ...menu("admission/admission", ["CP1617247340167", "CP1617247365017", "CP1617247388446", "CP1623134739212", "CP1623143342573"]),
    ...menu("program/program", ["CP1617247146694", "CP1618197312619"]),
    ...menu("campus/campus", ["CP1617248555077", "CP1617248628340", "CP1623143514929", "CP1623143532839"]),
    ...menu("qa/qa", ["DM1618199291059", "DM1618199308958", "DM1618199333846", "DM1623143613002", "DM1647418296843"], "dm_id"),
    ...menu("resources/resources", ["DM1617248798615", "DM1623728413675", "DM1684114953880", "DM1787712135397"], "dmup_id"),
    ...fixed("people/people", "people/staff", "contact/contact"),
  ],
  ssdm: [
    ...menu("about/about", ["CP1669894128662", "CP1670480509884", "CP1670480575321", "CP1671093080629", "CP1696870975704"]),
    ...menu("admission/admission", ["CP1669975656312", "CP1670480128263", "CP1670480143163"]),
    ...menu("curriculum/curriculum", ["CP1669945947612"]),
    ...menu("campus/campus", ["CP1669947008835", "CP1670299119928"]),
    ...menu("resources/resources", ["DM1686809080742"], "dmup_id"),
    ...fixed("faculty/director", "faculty/faculty", "faculty/staff", "contact/contact"),
  ],
  itcsl: [
    ...menu("about/about", ["CP1670293634765", "CP1670733484194", "CP1677291423644"]),
    ...menu("admission/admission", ["CP1670295286475"]),
    ...menu("curriculum/curriculum", ["CP1670305070216", "CP1793770802478"]),
    ...fixed("about/about_teacher", "information/information_download", "contact/contact"),
  ],
  clc: [
    ...menu("about/about", ["CP1670575891271", "CP1670575916082", "CP1670832511150"]),
    ...menu("curriculum/curriculum", ["CP1670563395288", "CP1670563442160", "CP1670822260578", "CP1703657076086", "CP1703657203528"]),
    ...menu("law/law", ["DM1670563862857", "DM1689918083121"], "dm_id"),
    ...fixed("about/about_teacher", "faq/faq", "contact/contact"),
  ],
};

type Unit = keyof typeof pages;

function clean(el: HTMLElement | null): string {
  return (el?.text ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
}

function dom(html: string) {
  const root = parse(html);
  for (const el of root.querySelectorAll("script, style, noscript")) el.remove();
  return root;
}

// 公告有實際刊登日期，缺漏時才比照 GMBA 取 NP 建立時間（UTC+8）。
function dateOf(el: HTMLElement | null, id: string) {
  const date = clean(el).match(/\d{4}[./-]\d{2}[./-]\d{2}/)?.[0];
  if (date) return date.replace(/[./]/g, "-");
  return /^NP\d{13}$/.test(id) ? new Date(Number(id.slice(2)) + 8 * 3600000).toISOString().slice(0, 10) : "";
}

function content(html: string, detail: boolean) {
  const right = dom(html).querySelector(".right");
  const header = right?.querySelector(detail ? ".titStyle2, .right_title" : ".titStyle1, .right_title");
  // ITCSL、CLC 中英各一個 section，任一可能空白。保留共同外框內的附件與第二語言。
  const body = right?.querySelector(".containerIn, .right_contentBg");
  if (!header || !body) throw new IngestionError("PARSER_DRIFT", "missing JSP heading or content");
  const title = header.querySelectorAll("h1, h2, span").map(clean).filter(Boolean).join(" ");
  for (const el of body.querySelectorAll("input, button, .number_pageArea")) el.remove();
  return { title, body, header };
}

function page(html: string) {
  const { title, body } = content(html, false);
  return { title, bodyHtml: body.innerHTML };
}

export const pageParsers = { icsi: page, aiam: page, ssdm: page, itcsl: page, clc: page };

function files(body: HTMLElement, base: string) {
  const result = new Map<string, { name: string; url: string }>();
  for (const a of body.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")!.replace(/;jsessionid=[^?#]*/i, "");
    if (!URL.canParse(href, base)) continue;
    const url = new URL(href, base);
    if (!/^https?:$/.test(url.protocol) || !/\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|7z|csv|txt)$/i.test(url.pathname)) continue;
    url.hash = "";
    const name = (clean(a) || url.pathname.split("/").pop()!).slice(0, 500);
    result.set(url.href, { name, url: url.href });
  }
  return [...result.values()];
}

function site(unit: Unit, categories: string[] = []): HtmlSite {
  const origin = `https://${unit === "icsi" ? "www.icsi" : unit}.ntpu.edu.tw`;
  const prefix = unit === "icsi" ? "/web/on/on2" : "/web/news/news";
  const listPath = `${prefix}.jsp`;
  const detailPath = `${prefix}_in.jsp`;
  return {
    origin, listPath, detailPath, listCount: categories.length || 1,
    listRequest(page, list = 0) {
      const query: Record<string, string> = { npage: String(page) };
      if (categories.length) query.dm_id = categories[list]!;
      return { target: `${listPath}?${new URLSearchParams(query)}`, path: listPath, method: "GET", query };
    },
    detailRequest(id) {
      return { target: `${detailPath}?np_id=${id}`, path: detailPath, method: "GET", query: { np_id: id } };
    },
    detailUrl(id) {
      return `${origin}${detailPath}?np_id=${id}`;
    },
    parseList(html) {
      const area = dom(html).querySelector(".right .newsArea, .right .inNewsArea, .right .in_NAarea");
      if (!area) throw new IngestionError("PARSER_DRIFT", "missing JSP news list");
      const items = new Map<string, ListItem>();
      let external = 0;
      // ICSI 的標題連結缺 np_id，圖片和「更多」才有。AIAM、SSDM 排除右側推薦。
      for (const row of area.querySelectorAll(area.classList.contains("in_NAarea") ? "ul > li" : ".newslist, .indexNewsBottom")) {
        const heading = row.querySelector(".news_tit, .indexNewsTit, h3.title");
        const link = row.querySelector(".inMore a[href], h3.title a[href]") ?? row.querySelector("a[href]");
        const href = link?.getAttribute("href")?.replace(/;jsessionid=[^?#]*/i, "");
        const base = origin + listPath;
        const url = href && URL.canParse(href, base) ? new URL(href, base) : null;
        const id = url?.searchParams.get("np_id");
        if (url?.origin !== origin || url.pathname !== detailPath || !id || !/^NP\d{13}$/.test(id)) {
          external++;
          continue;
        }
        const date = dateOf(row.querySelector(".news_time, .indexNewsDate, .date"), id);
        items.set(id, { id, title: clean(heading), date });
      }
      const totalPages = Math.max(1, ...Array.from(html.matchAll(/goselectedpage\((\d+)\)/g), (m) => Number(m[1])));
      return { items: [...items.values()], external, totalPages };
    },
    parseDetail(html, id) {
      const { title, body, header } = content(html, true);
      const date = dateOf(header.querySelector(".titStyle2Date, .news_date"), id);
      return { title, date, bodyHtml: body.innerHTML, attachments: files(body, origin + detailPath) };
    },
  };
}

export const newsSites = {
  icsi: site("icsi", ["DM1642494786272", "DM1642494790758"]),
  aiam: site("aiam", ["DM1617244241034", "DM1617244264596"]),
  ssdm: site("ssdm", ["DM1670479942147", "DM1691496397716", "DM1770688730027", "DM1669891780489"]),
  itcsl: site("itcsl"),
  clc: site("clc"),
};

export function sources(fetch: FetchPolicy, personalDataGuard: PersonalDataGuard, freshness: SourceDefinition["freshness"]): SourceDefinition[] {
  return (Object.keys(newsSites) as Unit[]).flatMap((unit): SourceDefinition[] => {
    const { origin, listPath, detailPath, listCount } = newsSites[unit];
    const common = {
      sourceUnit: unit, sourceType: "official_web", trustLevel: "official", enabled: true,
      origin, fetch: { ...fetch, methods: ["GET"] }, freshness,
    } satisfies Partial<SourceDefinition>;
    const listRules: Record<string, RegExp> = { npage: /^[1-9]\d{0,3}$/ };
    if ((listCount ?? 1) > 1) listRules.dm_id = /^DM\d{13}$/;
    const paths = [...new Set(pages[unit].map((p) => p.path))];
    const queryRules: QueryRules = {};
    for (const { path, query } of pages[unit]) {
      for (const key of Object.keys(query ?? {})) {
        queryRules[path] = { [key]: key === "cp_id" ? /^CP\d{13}$/ : /^DM\d{13}$/ };
      }
    }
    return [
      {
        ...common, id: `${unit}-announcements`, parser: "html-news", entityType: "announcement",
        homepageUrl: origin + newsSites[unit].listRequest(1).target, newsUrlBase: origin + detailPath,
        allowedPathPrefixes: [listPath, detailPath], entrypoints: [listPath, detailPath],
        queryRules: { [listPath]: listRules, [detailPath]: { np_id: /^NP\d{13}$/ } },
        adapter: { kind: "html-news", site: unit, maxDetailsPerRun: 60, reverifyAfterSeconds: 30 * 86400, personalDataGuard },
      },
      {
        ...common, id: `${unit}-site-pages`, parser: "html-pages", entityType: "page",
        homepageUrl: origin + (unit === "clc" ? "/home.jsp?lang=tw" : "/home.jsp"), newsUrlBase: origin,
        allowedPathPrefixes: paths, entrypoints: paths, queryRules,
        adapter: { kind: "html-pages", site: unit, pages: pages[unit] },
      },
    ];
  });
}
