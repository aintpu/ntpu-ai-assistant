# 學術單位來源驗證

AIA 目錄共 70 個單位，MCP 設有 65 個單位的公告、70 個單位的頁面、22 個單位的檔案庫。
法規目錄中的 `academic` 是分類，不另算一個單位。以下為本次新增 12 個單位的 25 個來源，
不是已上線或完成全量匯入的筆數。

| 官網 | AIA → MCP | 抓取方式 |
|---|---|---|
| [人文學院](https://new.ntpu.edu.tw/humanities) | coh → humanities | Strapi 公告、內容頁、檔案庫 |
| [中國文學系](https://www.cl.ntpu.edu.tw/) | cl → cl | HTML 公告列表、WordPress 獨立公告頁與固定頁 |
| [歷史學系](https://history.ntpu.edu.tw/) | history → history | PHP |
| [應用外語學系](https://www.dafl.ntpu.edu.tw/) | dafl → dafl | PHP |
| [民俗藝術與文化資產研究所](https://fach.ntpu.edu.tw/) | fach → fach | WordPress 文章與 HTML 固定頁 |
| [永續創新國際學院](https://www.icsi.ntpu.edu.tw/home.jsp) | icsi → icsi | JSP |
| [城市治理英語碩士學位學程](https://ipug.ntpu.edu.tw/) | ipug → ipug | WordPress |
| [人工智慧應用與管理英語碩士學位學程](https://aiam.ntpu.edu.tw/) | aiam → aiam | JSP |
| [智慧永續發展與管理英語學士學位學程](https://ssdm.ntpu.edu.tw/home.jsp) | ssdm → ssdm | JSP |
| [創新華語文教學學士學位學程](https://itcsl.ntpu.edu.tw/home.jsp) | itcsl → itcsl | JSP |
| [華語中心](https://clc.ntpu.edu.tw/home.jsp?lang=tw) | clc → clc | JSP |
| [電機工程學系](https://ee.ntpu.edu.tw/) | ee → ee | WordPress HTML 訊息公告與固定頁（`main` 的 #125 已加入，本次沿用） |

- 各單位使用 `<MCP 代碼>-announcements`、`<MCP 代碼>-site-pages`。另有 `humanities-documents`。
- GMBA 在商學院與永續創新國際學院共用既有來源，不重複匯入。SHM 是 AIAM 舊稱；華語中心 clc 與語言中心 lc 為不同單位。
- 中文系的 WordPress `posts`、`news` 為空。公告讀官網首頁連到的 `/announcements-2/`（2026-12-30 為 6 頁 51 則），依分頁自動發現新公告；
  只有海報的公告內文頁是空白，海報以附件連結保留，圖中文字未擷取。另明列 6 個不在該列表的獨立頁（`wp-academic.ts` 的 `clNotices`），
  日後若再出現不在列表上的獨立頁，仍需人工補登。`/news-al/` 彙整的是校外活動，收為固定頁。各站固定頁也採明列清單。
- 中文系主機會間歇回 HTTP 500（同日實測約兩成），只有這兩個來源設定最多重試 3 次（`retriesOn500`）；403、429、逾時不重試。
- 連結不等於已擷取附件全文。沿用既有附件來源限制，不新增未提供的人工法規或 FAQ。

## 2027-01-02 新增：雙語化學習辦公室、校務研究辦公室、推廣教育組

| 官網 | AIA → MCP | 抓取方式 |
|---|---|---|
| [雙語化學習辦公室](https://beo.ntpu.edu.tw/home.jsp?lang=tw) | beo → beo | JSP：最新消息、培訓、焦點、課程四區共 14 個中文列表；固定頁 |
| [校務研究辦公室](https://www.ir.ntpu.edu.tw/) | ir → ir | PHP：news.php 一頁列出全部公告；固定頁與相關法規 |
| [推廣教育組](https://dce.ntpu.edu.tw/) | eec → eec（`dce-site-pages`） | PHP：分頁與課程頁。隸屬進修暨推廣部，不另立單位 |

- 推廣教育組的課程頁沒有刊登日期，收為內容頁，不以報名或開課日期充當刊登日期。
- 雙語化學習辦公室的英文版分類、沒有內容的分類（教學顧問、校內雙語活動、常見問題），以及校務研究辦公室只有照片的成果分享內文未收錄。
- 雙語化學習辦公室培訓專區不顯示日期，比照 GMBA 取網址編號裡的建立時間。

## 本機驗證

在 mcp 目錄執行：

```sh
npm ci
npm run check
AIA_LIVE_ACADEMIC=1 ./node_modules/.bin/vitest run tests/integration/academic-coverage.test.ts
```

一般測試使用模擬資料驗證匯入及 MCP 搜尋、詳情與出處。第三行才讀取真實官網，抽查各來源首個請求及 HTML 公告首筆內文，不寫入 D1/R2。
本機抽測 23/25 通過，民藝所兩個來源連線逾時
（2026-12-30 複測相同：DNS 指向 Sucuri 防護服務，80 與 443 埠的 TCP 連線都逾時，並非 403）。可在可連線環境重測：

```sh
AIA_LIVE_ACADEMIC=1 ./node_modules/.bin/vitest run tests/integration/academic-coverage.test.ts -t 'samples fach-'
```

## 上線前

Staging 沒有自動排程。部署測試版後逐一手動觸發 `source:<來源 ID>`，檢查匯入日誌、/health、有效筆數及 MCP 結果，尤其是民藝所。若連線失敗，保留錯誤並回報。比對原文後再決定是否發布正式站。
