const body = "<p>本學年度課程規劃、入學申請資格及相關注意事項，請參閱系所公告與附件說明。</p>".repeat(3);
const html = (text: string) => new Response(text, { headers: { "content-type": "text/html; charset=utf-8" } });

/** 中文系公告列表（Cool Timeline）：頁首、頁尾與側欄連結都不是公告。 */
export function clTimeline(stories: { id: number; date?: string; title?: string; poster?: string; href?: string }[], pages = 1) {
  const origin = "https://www.cl.ntpu.edu.tw";
  const rows = stories.map((s) => `<div id="ctl-story-${s.id}" class="ctl-story odd"><div class="ctl-labels">
    <div class="ctl-label-big story-date">${s.date ?? "2026-12-08"}</div></div><div class="ctl-content">
    <div class="ctl-title story-${s.id}"><a href="${s.href ?? `${origin}/timeline/${s.id}/`}">${s.title ?? "申請公告"}</a></div>
    ${s.poster ? `<div class="ctl-media full"><a href="${s.poster}" class="ctl_glightbox"><img src="${s.poster}"></a></div>` : ""}</div></div>`);
  const links = Array.from({ length: pages }, (_, i) => `<a class="page-numbers" href="${origin}/announcements-2/page/${i + 1}/">${i + 1}</a>`);
  return `<header><a href="${origin}/timeline/1/">頁首選單</a></header><main>${rows.join("")}
    <nav class="ctl-pagination">${pages > 1 ? links.join("") : ""}</nav></main><footer><a href="${origin}/timeline/2/">頁尾</a></footer>`;
}

export function clStory(id: number, text = body, title = "申請公告") {
  return `<header>網站頁首</header><article id="post-${id}" class="cool_timeline"><span class="entry-title">${title}</span>
    <div class="post-content">${text}</div><span class="vcard">ctwei</span></article><footer>網站頁尾</footer>`;
}

export function academicFixture(url: URL): Response | undefined {
  const q = url.searchParams;
  if (url.hostname === "ee.ntpu.edu.tw") {
    if (q.has("p")) return html(`<div class="blog-grid"><h2 class="blog-grid-title-lg">申請公告</h2>${body}</div>`);
    const page = q.get("page_id");
    if (["1503", "1496", "1499", "4398", "1507", "1501", "1748"].includes(page ?? "")) {
      return html(`<table><tbody><tr><td>2026年12月28日</td><td><a href="${url.origin}/?p=${page}1">申請公告</a></td></tr></tbody></table>`);
    }
    return html(`<title>系所介紹 | 電機系</title><div class="col-md-9 md-margin-bottom-40">${body}</div>`);
  }
  if (!["www.cl.ntpu.edu.tw", "ipug.ntpu.edu.tw", "fach.ntpu.edu.tw"].includes(url.hostname)) return undefined;
  if (url.hostname === "www.cl.ntpu.edu.tw") {
    if (url.pathname === "/announcements-2/") return html(clTimeline([{ id: 9732 }]));
    const story = /^\/timeline\/(\d+)\/$/.exec(url.pathname);
    if (story) return html(clStory(Number(story[1])));
  }
  const route = q.get("rest_route");
  if (!route) return html(`<title>系所簡介 - 民俗所</title><main class="content"><div class="entry-content-wrapper">${body}</div></main>`);
  const id = Number(route.split("/").pop()) || (url.hostname === "www.cl.ntpu.edu.tw" ? 8554 : 7308);
  const row = {
    id, date: "2026-12-09T12:00:00", modified_gmt: "2026-12-10T01:00:00",
    title: { rendered: "申請公告" }, content: { rendered: body }, link: `${url.origin}/academic-${id}/`,
  };
  return Response.json(/\/(posts|pages)$/.test(route) ? (Number(q.get("offset")) ? [] : [row]) : row);
}
