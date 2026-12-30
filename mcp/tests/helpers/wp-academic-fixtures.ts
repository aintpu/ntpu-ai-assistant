const body = "<p>本學年度課程規劃、入學申請資格及相關注意事項，請參閱系所公告與附件說明。</p>".repeat(3);
const html = (text: string) => new Response(text, { headers: { "content-type": "text/html; charset=utf-8" } });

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
  const route = q.get("rest_route");
  if (!route) return html(`<title>系所簡介 - 民俗所</title><main class="content"><div class="entry-content-wrapper">${body}</div></main>`);
  const id = Number(route.split("/").pop()) || (url.hostname === "www.cl.ntpu.edu.tw" ? 8554 : 7308);
  const row = {
    id, date: "2026-12-09T12:00:00", modified_gmt: "2026-12-10T01:00:00",
    title: { rendered: "申請公告" }, content: { rendered: body }, link: `${url.origin}/academic-${id}/`,
  };
  return Response.json(/\/(posts|pages)$/.test(route) ? (Number(q.get("offset")) ? [] : [row]) : row);
}
