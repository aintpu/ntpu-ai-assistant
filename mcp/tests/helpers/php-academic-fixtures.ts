export function academicFixture(url: URL): Response | undefined {
  const history = url.hostname === "history.ntpu.edu.tw";
  if (!history && url.hostname !== "www.dafl.ntpu.edu.tw") return undefined;
  const html = (body: string) => new Response(`<div class="main">${body}</div><footer>頁尾</footer>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
  const title = (q: string) => `${history ? "歷史學系" : "應用外語學系"}學術活動 ${q}`;
  if (url.pathname === "/pages_detail.php") {
    const q = url.searchParams.get("q")!;
    return html(`<section class="content-wrap"><div class="content-box">
      <h3>${title(q)}<div class="border"></div></h3><div class="content table-responsive">
      ${history ? "刊登時間：2026-10-06<br>" : ""}<p>講座報名資訊與活動流程。</p>
      附件：<a href="./uploads/file/form.pdf">報名表</a></div><a href="">回上一頁</a></div></section>`);
  }
  if (url.pathname !== "/page.php") return undefined;
  const id = url.searchParams.get("id");
  if (id === "102") {
    const row = (q: string) => `<div class="list"><a href="${history ? "/" : ""}pages_detail.php?q=${q}">
      <span class="span_date">2026-10-06</span><font color="red">TOP</font>${title(q)}</a></div>`;
    return html(`<div class="tab-pane active">${row("290")}</div><div class="tab-pane">${row("290")}${row("291")}
      <div class="list"><a href="https://example.org/pages_detail.php?q=45">外部消息</a></div></div>`);
  }
  const ids = url.searchParams.get("ids");
  return html(`<a href="#tabsNavigation${ids}">系所資料 ${id}-${ids}</a>
    <div class="tab-pane" id="tabsNavigation${ids}"><div class="content-box">
      <p>${"師資與課程規劃、修業規定及申請方式。".repeat(5)}</p></div></div>
    <div class="tab-pane" id="tabsNavigation99">其他分頁</div>`);
}
