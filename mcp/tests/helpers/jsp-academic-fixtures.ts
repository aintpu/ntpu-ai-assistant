export function academicFixture(url: URL): Response | undefined {
  const unit = /^(www\.icsi|aiam|ssdm|itcsl|clc)\.ntpu\.edu\.tw$/.exec(url.hostname)?.[1];
  if (!unit) return undefined;
  const icsi = unit === "www.icsi";
  const bilingual = unit === "itcsl" || unit === "clc";
  const prefix = icsi ? "/web/on/on2" : "/web/news/news";
  const html = (body: string) => new Response(`<div class="right">${body}</div>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
  const id = "NP1791871722992";
  const title = `${unit} 招生公告`;
  if (url.pathname === `${prefix}.jsp`) {
    const href = `${prefix}_in.jsp?np_id=${id}`;
    if (icsi) return html(`<ul class="newsArea"><li><div class="newslist">
      <div class="news_time">2026/10/13</div><div class="news_tit"><a href="on2_in.jsp">${title}</a></div>
      <div class="inMore"><a href="${href}">More</a></div></div></li></ul>`);
    if (bilingual) return html(`<div class="in_NAarea"><ul><li><div class="date">2026-10-13</div>
      <h3 class="title"><a href="${href}"><span></span><span>${title}</span></a></h3></li></ul></div>`);
    return html(`<div class="inNewsArea"><div class="indexNewsBottom"><a href="${href}">
      <div class="indexNewsDate">2026.10.13</div><div class="indexNewsTit">${title}</div>
      <ul><li>摘要</li></ul></a></div></div>`);
  }
  const detail = url.pathname === `${prefix}_in.jsp`;
  const heading = detail ? title : `${unit} 課程介紹 ${url.pathname} ${url.searchParams.values().next().value ?? ""}`;
  const text = "<p>課程內容與申請資格，請參考學程網站的招生簡章與選課說明。</p>".repeat(4);
  if (bilingual) return html(`<div class="right_title"><h2></h2><span>${heading}</span>
    ${detail ? '<div class="news_date">2026/10/13</div>' : ""}</div>
    <div class="right_contentBg"><section class="text_area"></section><section class="text_area">${text}</section></div>`);
  const tag = icsi ? "h2" : "h1";
  return html(`<div class="titStyle${detail ? 2 : 1}">${detail ? '<div class="titStyle2Date">2026/10/13</div>' : ""}
    <${tag}>${heading}</${tag}></div><div class="containerIn"><section class="textArea">${text}</section></div>`);
}
