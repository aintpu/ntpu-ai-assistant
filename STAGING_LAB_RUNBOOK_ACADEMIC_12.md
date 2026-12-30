# 實驗室執行手冊：12 個學術單位 staging 部署、匯入與驗收

- 分支 `codex/academic-units-12`，部署分支最新版本（須包含 `main` 的 `59b50b4`），[Draft PR #123](https://github.com/aintpu/ntpu-ai-assistant/pull/123)
- 只動 staging：`ntpu-aia-ingest-staging`、`ntpu-aia-mcp-staging`、D1 `ntpu-aia-canonical-staging`、R2 `ntpu-aia-raw-staging`
- 需要：Linux 或 macOS、Node.js 22、git、curl，以及可存取 `aintpu` Cloudflare 帳號的 Wrangler 登入

**給執行的 Claude Code**：照本手冊逐步執行，用繁體中文回報。部署 staging 與匯入 staging 已由使用者同意；其他會改變雲端的動作要先問。登入 Cloudflare 由使用者自己完成。

**不要做**：合併 PR（會自動發布正式版 AIA 網站與後端）、對 production 執行任何指令、刪除 D1/R2、改 `crons`、開 tunnel、放寬來源驗證、把密鑰貼到對話或紀錄。

**為什麼不用 GitHub Actions**：2026-12-30 跑過一次，在 D1 migration 失敗（Cloudflare 7403，密鑰沒有 D1 權限），沒有部署任何東西。下面第 2 步執行的指令與該流程相同。

**試跑狀況**（2026-12-30，另一台 Mac，本機資料庫加真實官網）：第 3、5、6.1–6.3 步的腳本與查詢已跑通，
其中 `cl-announcements` 兩輪匯入 57 筆、0 隔離。需要 `aintpu` 權限的部分（第 1、2 步、寫入遠端 D1/R2、第 4 步的 `--remote`、還原）沒有試跑。

指令請依序逐段執行，每段都從 `mcp` 目錄執行。任何一步與「預期」不符就停下，記錄輸出後回報。

## 0. 取得程式並確認版本

```bash
git clone --branch codex/academic-units-12 https://github.com/aintpu/ntpu-ai-assistant.git ntpu-aia-academic-12
cd ntpu-aia-academic-12/mcp
git merge-base --is-ancestor 59b50b4 HEAD && git log -1 --oneline
node -v
npm ci
npm run check
```

預期：Node 為 v22；測試 350 項通過、25 項略過。若 `git merge-base` 那行沒有印出版本，代表程式是舊的，先 `git pull`。

## 1. 確認帳號與權限（唯讀）

```bash
npx wrangler whoami
npx wrangler d1 migrations list DB --remote --env staging --config wrangler.ingest.jsonc
npx wrangler deployments list --env staging --config wrangler.ingest.jsonc
npx wrangler deployments list --env staging --config wrangler.mcp.jsonc
```

- 預期：四個指令都成功。記下兩個 Worker 目前的 Version ID，還原時要用。
- 出現 `could not be found`（7404）或 `not authorized`（7403）：登入的帳號不對或權限不足，**停止**。可存取多個帳號時，先設定 `export CLOUDFLARE_ACCOUNT_ID=<aintpu 帳號 ID>`。
- 本分支沒有新增 migration。清單若列出待套用項目，記下名稱，第 2 步會套用。

## 2. 部署 staging

staging MCP 的 `workers.dev` 網址公開可讀，部署後新單位資料也會公開可查（內容都來自公開官網）。

```bash
npm run db:migrate:staging
npm run deploy:staging
```

確認版本已更新、25 個新來源已登記：

```bash
export MCP_BASE=https://ntpu-aia-mcp-staging.aintpu.workers.dev
```

```bash
cat > /tmp/health.mjs <<'JS'
const units = "humanities cl history dafl fach icsi ipug aiam ssdm itcsl clc ee".split(" ");
const h = await (await fetch(`${process.env.MCP_BASE}/health`)).json();
const rows = h.sources.filter((s) => units.includes(s.unit));
console.table(rows.map((s) => ({ source: s.sourceId, state: s.state, lastRun: s.lastRunStatus, lastSuccessAt: s.lastSuccessAt, quarantined: s.quarantinedCount })));
console.log(`環境 ${h.environment}：新來源 ${rows.length}/25，fresh ${rows.filter((s) => s.state === "fresh").length}`);
JS
node /tmp/health.mjs
```

預期：環境為 `staging`、新來源 `25/25`、尚未匯入前 state 都是 `never_ingested`。

## 3. 準備手動匯入

> 既有文件寫的 `wrangler dev --remote --test-scheduled` 只適合很短的來源。它由 HTTP 觸發，
> Cloudflare 在回應後最多再跑 30 秒就會取消（[官方說明](https://developers.cloudflare.com/workers/runtime-apis/context/)），
> 新來源多半要一兩分鐘，會中途被切斷。

改用：程式在實驗室機器上執行，只有 D1 與 R2 連到 staging。建立兩個臨時檔（**不要 commit，也不要拿去 deploy**）。
進入點只轉出抓取程式本身，因為本機執行環境不接受 `src/ingestion/index.ts` 另外匯出的常數，直接啟動會報 `Incorrect type for map entry`：

```bash
cat > staging-import-entry.ts <<'TS'
export { default } from "./src/ingestion/index";
TS
cat > wrangler.staging-import.jsonc <<'JSON'
{
  "name": "ntpu-aia-ingest-staging-import",
  "main": "staging-import-entry.ts",
  "compatibility_date": "2026-08-01",
  "workers_dev": false,
  "vars": { "ENVIRONMENT": "staging" },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "ntpu-aia-canonical-staging",
      "database_id": "fbfbefa7-3b93-41cd-87be-aa55d6761b3c",
      "migrations_dir": "migrations",
      "remote": true
    }
  ],
  "r2_buckets": [{ "binding": "RAW", "bucket_name": "ntpu-aia-raw-staging", "remote": true }]
}
JSON
```

建立匯入腳本。它逐一執行來源，等每輪真正結束；有內文留到下一輪就自動接續，失敗或沒有進展就停下該來源：

```bash
cat > /tmp/import-source.sh <<'SH'
#!/usr/bin/env bash
# 用法：bash /tmp/import-source.sh <來源 ID> [更多來源 ID]
set -uo pipefail
LOG=${LOG:-/tmp/ingest.log}; PORT=${PORT:-8787}; MAX_ROUNDS=${MAX_ROUNDS:-10}
count() { grep -cE '"type":"(ingestion_run|ingestion_error)"' "$LOG"; }
for id in "$@"; do
  previous=-1
  for round in $(seq 1 "$MAX_ROUNDS"); do
    before=$(count)
    curl -sS -m 60 -o /dev/null "http://localhost:$PORT/__scheduled?cron=source:$id" || { echo "無法連到本機 wrangler dev"; exit 1; }
    for _ in $(seq 1 900); do [ "$(count)" -gt "$before" ] && break; sleep 1; done
    [ "$(count)" -gt "$before" ] || { echo "$id 第 $round 輪 15 分鐘未結束，停止"; exit 1; }
    line=$(grep -E '"type":"(ingestion_run|ingestion_error)"' "$LOG" | tail -1)
    result=$(LINE="$line" ID="$id" ROUND="$round" node -e '
      const s = JSON.parse(process.env.LINE.slice(process.env.LINE.indexOf("{")));
      console.error(`${process.env.ID} 第 ${process.env.ROUND} 輪：${s.status ?? s.reason} 抓取 ${s.fetched} 新增或更新 ${s.published} 未變 ${s.unchanged} 隔離 ${s.quarantined} 待續 ${s.deferred}`);
      for (const e of s.errors ?? []) console.error(`    ${e.code} ${e.message} ${e.target}`.slice(0, 200));
      console.log(s.status ?? "error", s.published ?? 0, s.deferred ?? 0);')
    read -r status published deferred <<< "$result"
    [ "$status" = partial ] || break
    [ "$published" -eq 0 ] && [ "$deferred" -eq "$previous" ] && { echo "    沒有進展，停止 $id"; break; }
    previous=$deferred
  done
done
SH
```

**另開一個終端機**，在同一個 `mcp` 目錄啟動並保持開著：

```bash
npx wrangler dev --config wrangler.staging-import.jsonc --test-scheduled --port 8787 2>&1 | tee /tmp/ingest.log
```

預期：啟動訊息中 `DB` 與 `RAW` 都標示 `remote`，並出現 `Ready on http://localhost:8787`。只要有一個標示 `local`，資料就不會寫進 staging，先停下。

## 4. 先匯入民藝所

```bash
AIA_LIVE_ACADEMIC=1 ./node_modules/.bin/vitest run tests/integration/academic-coverage.test.ts -t 'samples fach-'
bash /tmp/import-source.sh fach-announcements fach-site-pages
```

- 成功：繼續下一段，確認 Cloudflare 本身也連得到。
- `DEPENDENCY_UNAVAILABLE`、`FETCH_TIMEOUT` 或 `HTTP 403`（2026-12-30 在另一台 Mac 上就是逾時，四個頁面各等 20 秒）：記錄網路環境與錯誤，**停止這兩個來源**，不要換 proxy 或繞過。其餘來源照常進行。

本機能連不代表正式排程能連，因為正式環境是從 Cloudflare 連出去。用 `--remote` 讓程式在 Cloudflare 上執行，每個主機各測一次（只看前幾個請求，30 秒限制不影響判斷）。這一步需要 `aintpu` 權限，撰寫手冊時無法試跑；啟動失敗就記錄訊息，先跳到第 5 步。先在另一個終端機按 `Ctrl+C` 停掉 wrangler，改跑：

```bash
npx wrangler dev --config wrangler.staging-import.jsonc --remote --test-scheduled --port 8788
```

回到原終端機：

```bash
for id in fach-site-pages cl-site-pages ee-site-pages history-site-pages dafl-site-pages ipug-site-pages icsi-site-pages aiam-site-pages ssdm-site-pages itcsl-site-pages clc-site-pages; do
  curl -sS "http://localhost:8788/__scheduled?cron=source:$id"; echo " $id"; sleep 35
done
npx wrangler d1 execute ntpu-aia-canonical-staging --remote --env staging --config wrangler.ingest.jsonc --command "SELECT source_id, status, http_status, error_code, COUNT(*) AS n, MAX(started_at) AS latest FROM ingestion_items WHERE started_at > strftime('%Y-%m-%dT%H:%M:%SZ','now','-30 minutes') GROUP BY 1,2,3,4 ORDER BY 1"
```

每個來源至少要有一筆 `success`。全部是錯誤的來源代表學校主機擋 Cloudflare，正式排程會失敗，請列入回報。這種執行會被中途切斷，留下未結束的執行紀錄屬正常，第 5 步會補齊。

測完停掉 `--remote`，重新啟動第 3 步的 wrangler。

## 5. 分批匯入其餘來源

逐批執行，每批看完結果再跑下一批。同一時間只跑一個腳本。

```bash
bash /tmp/import-source.sh humanities-announcements humanities-site-pages humanities-documents
```

```bash
bash /tmp/import-source.sh cl-site-pages cl-announcements
```

```bash
bash /tmp/import-source.sh icsi-site-pages ipug-site-pages aiam-site-pages ssdm-site-pages itcsl-site-pages clc-site-pages
```

```bash
bash /tmp/import-source.sh icsi-announcements ipug-announcements aiam-announcements ssdm-announcements itcsl-announcements clc-announcements
```

```bash
bash /tmp/import-source.sh history-site-pages dafl-site-pages ee-site-pages
```

```bash
bash /tmp/import-source.sh history-announcements dafl-announcements ee-announcements
```

- 每個來源最後一輪要是 `success` 且「待續 0」，才算所有分頁與內文都完成。
- `ee-announcements` 約 810 則、每輪 60 則，約需 14 輪，要執行兩次腳本。
- 跑滿 10 輪仍有待續：再執行同一個來源即可，已匯入的不會重抓。
- `partial` 且待續 0：有個別頁面失敗，看錯誤訊息；暫時性錯誤重跑一次，仍失敗就記錄。
- 中文系主機約兩成請求會回 HTTP 500，程式會自動重試最多 3 次。
- `PARSER_DRIFT`：版面與程式不符，停止該來源並保留訊息，不要改驗證門檻。

## 6. 驗收

### 6.1 狀態與筆數

```bash
node /tmp/health.mjs
```

```bash
npx wrangler d1 execute ntpu-aia-canonical-staging --remote --env staging --config wrangler.ingest.jsonc --command "SELECT s.id, s.last_run_status, s.pending_count, s.last_success_at, (SELECT COUNT(*) FROM entities e WHERE e.source_id=s.id AND e.status='active') AS active, (SELECT COUNT(*) FROM quarantined_records q WHERE q.source_id=s.id) AS quarantined FROM sources s WHERE s.source_unit IN ('humanities','cl','history','dafl','fach','icsi','ipug','aiam','ssdm','itcsl','clc','ee') ORDER BY s.id"
```

預期：除民藝所視連線結果外，其餘 23 個來源都是 `fresh`、`success`、`pending_count` 0、`active` 大於 0。整體 `status` 仍會是 `stale`，因為 staging 的舊來源沒有排程，屬正常。

參考值（2026-12-30 官網）：`cl-announcements` 57 筆（列表 51 則加 6 個獨立頁）、`cl-site-pages` 18 筆、`ipug-site-pages` 28 筆、`ee-site-pages` 22 筆、`history-site-pages` 27 筆。

### 6.2 重複資料與頁首頁尾

```bash
npx wrangler d1 execute ntpu-aia-canonical-staging --remote --env staging --config wrangler.ingest.jsonc --command "SELECT source_unit, entity_type, title, substr(published_at,1,10) AS day, COUNT(*) AS n FROM entities WHERE status='active' AND source_unit IN ('humanities','cl','history','dafl','fach','icsi','ipug','aiam','ssdm','itcsl','clc','ee') GROUP BY 1,2,3,4 HAVING n>1 ORDER BY n DESC LIMIT 30"
```

列出的是同單位、同標題、同日期的資料，逐筆對官網：不同網址的不同公告是正常的，同一則出現兩次才是問題。

### 6.3 MCP 查詢抽對

每個單位各抽一則公告、一個頁面，印出標題、日期、來源網址與內文開頭：

```bash
cat > /tmp/spotcheck.mjs <<'JS'
const units = (process.argv[2] ?? "humanities,cl,history,dafl,fach,icsi,ipug,aiam,ssdm,itcsl,clc,ee,gmba").split(",");
async function call(name, args) {
  const res = await fetch(`${process.env.MCP_BASE}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = await res.json();
  if (body.error || body.result?.isError) throw new Error(JSON.stringify(body.error ?? body.result.content).slice(0, 300));
  return body.result.structuredContent;
}
for (const unit of units) {
  for (const [search, get, key] of [["search_announcements", "get_announcement", "announcement"], ["search_pages", "get_page", "page"]]) {
    try {
      const found = await call(search, { unit, limit: 1 });
      const first = Object.values(found).find(Array.isArray)?.[0];
      if (!first) { console.log(`✗ ${unit} ${search}：沒有資料`); continue; }
      const detail = await call(get, { id: first.id });
      const d = detail[key];
      console.log(`✓ ${unit} ${d.title}｜${d.publishedAt ?? d.updatedAt ?? ""}\n    ${detail.provenance?.sourceUrl ?? d.provenance?.sourceUrl ?? ""}\n    ${d.bodyText.slice(0, 100).replace(/\s+/g, " ") || "（內文空白）"}`);
    } catch (e) { console.log(`✗ ${unit} ${search}：${e.message}`); }
  }
}
JS
node /tmp/spotcheck.mjs
```

逐筆打開來源網址，核對標題、日期、內文，並確認沒有混入選單、頁尾或其他系的內容。中文系的海報公告顯示「內文空白」是正常的，海報在附件。`publishedAt` 是 UTC，台灣日期要加 8 小時。

### 6.4 測試版 AIA

目前**沒有** staging 版 AIA。要驗收中英文問答，可在有 `OPENAI_API_KEY` 的開發環境啟動本分支的 AIA，並設定 `MCP_URL=$MCP_BASE/mcp`；沒有這個環境變數時會連到正式 MCP，查不到新單位。至少測：

- 中文系碩士班招生公告、歷史系與電機系最新公告、各單位聯絡電話
- 以英文問 AIAM、IPUG、SSDM 的申請資訊
- GMBA：從商學院與永續創新國際學院兩個角度各問一次，應指向同一單位
- 「華語中心」與「語言中心」不可混淆；問 SHM 應導到 AIAM

這會產生 OpenAI 費用，執行前先確認。

## 7. 正式發布前要先確認：排程修正已在正式站生效

這不影響 staging（staging 沒有自動排程），在實驗室只需知道。

2026-12-30 查正式站 `/health`：124 個來源中有 97 個超過 24 小時沒執行。原因是 `crm-announcements`、`rebe-announcements` 的列表標題與內文標題本來就不同，每輪都重抓、永遠抓不完，又固定排在其他來源前面。

修正（[#124](https://github.com/aintpu/ntpu-ai-assistant/pull/124)）已合併到 `main`，也已包含在本分支。合併不會自動部署抓取 Worker；發布新單位前，先確認正式站已部署該修正，且過期的來源已恢復。

## 8. 收尾與還原

停掉 wrangler，刪除臨時檔：

```bash
rm -f wrangler.staging-import.jsonc staging-import-entry.ts /tmp/import-source.sh /tmp/health.mjs /tmp/spotcheck.mjs
git status --short
```

保留 `/tmp/ingest.log` 供回報。

需要還原程式時，用第 1 步記下的 Version ID（不會動到資料）：

```bash
npx wrangler rollback <VERSION_ID> --name ntpu-aia-mcp-staging
npx wrangler rollback <VERSION_ID> --name ntpu-aia-ingest-staging
```

## 9. 回報格式

| 項目 | 結果 |
|---|---|
| 執行機器與網路（校內或校外） | |
| 部署的 commit 與兩個 Version ID | |
| 民藝所：實驗室連線／Cloudflare 連線 | |
| Cloudflare 連不到的主機 | |
| 6.1 新來源 fresh 數（/25）與異常來源 | |
| 6.2 確認為重複的資料 | |
| 6.3 抽對不符的單位與網址 | |
| 6.4 AIA 問答（未做請註明） | |
| 錯誤訊息（貼來源 ID、代碼與訊息，不含帳號 ID、信箱或密鑰） | |

驗收結果不代表可以發布。正式發布由使用者與老師另行確認。
