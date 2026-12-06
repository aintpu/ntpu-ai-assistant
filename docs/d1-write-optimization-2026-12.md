# D1 寫入量優化（2026-12）

帳單：2026 年 10 月 US$2、11 月 US$116、12 月（至今）US$91，主要是 D1 寫入。
診斷依據：Wrangler D1 Insights。總寫入約 143.53M rows／月，含額度 50M。

- production `ntpu-aia-canonical`：71.18M
- staging `ntpu-aia-canonical-staging`：72.14M
- `ntpu-ai-learn`：97.64k（與本次無關，未修改）

## Root cause

1. **每輪把沒變的資料整批重寫一次「已看過」**
   - `CanonicalStore.markSeen` 對列表上看到的每一筆執行 `UPDATE entities SET last_seen_run_id = …, missing_runs = 0 …`，同時更新 `quarantined_records.last_run_id`。
   - 用途只是讓 `markUnseen` 用 `last_seen_run_id != 本輪` 找出這輪沒看到的資料。
   - 公告附件的排程每 10 分鐘執行，而且每次都把全部附件記為「看到」。
   - 這一條佔 production 寫入的約 96%（18.7M rows／週，執行 10.7 萬次）。
2. **已下架（inactive）的資料每輪仍把 `missing_runs` 加一**
   - 狀態不會再改變，卻一直寫入。staging 有資料已累加到 8,000 多次。
3. **內容沒變、但列表 API 每次都會回傳的資料，每輪都重寫 `verified_at`**
   - 例如學校官網 Strapi 公告。
   - 同一天內的重試或重複執行也會再寫一次。
4. **staging 與 production 同頻率抓真實來源**
   - 兩邊都是每 10 分鐘兩個排程，寫入量幾乎相同，成本翻倍。

## Modified files

| 檔案 | 修改 |
|---|---|
| `mcp/src/db/canonical-store.ts` | `markSeen` 只寫需要恢復的列；`markUnseen`、`pruneQuarantine` 改為讀出後比對記憶體中的 seen；沒變資料的 `verified_at` 最多 12 小時寫一次；D1 讀寫列數計量；`finishRun` 寫入 `metrics_json` |
| `mcp/src/ingestion/run-ingestion.ts` | 每個來源收集 seen stable keys；統計新增、更新、未變、消失、重新出現；整輪共用請求額度 |
| `mcp/src/ingestion/index.ts` | 每小時排程：一次依序跑多個到期來源（受請求、時間、來源數上限）；手動執行入口 |
| `mcp/wrangler.ingest.jsonc` | staging 不自動排程；production 改為每小時 |
| `mcp/migrations/0005_run_metrics.sql` | `ingestion_runs` 新增 `metrics_json` 欄位（只新增欄位，不改既有資料） |
| `mcp/tests/integration/d1-writes.test.ts` | 新增 15 個情境測試 |
| `mcp/tests/integration/ingestion.test.ts`、`mcp/tests/helpers/d1-shim.ts` | 配合調整；測試用 D1 回報讀寫列數 |

## Cron configuration changes

| 環境 | 修改前 | 修改後 |
|---|---|---|
| production | `*/10 * * * *`（每次挑 1 個來源）＋`5-59/10 * * * *`（附件） | `0 * * * *`（每次依序跑多個到期來源）＋`30 * * * *`（附件） |
| staging | 同 production | 無自動排程（`crons: []`），只能手動執行 |

- 每次整點排程的上限：最多 12 個來源、200 個請求（Cloudflare 單次子請求限制）、10 分鐘（Cron 單次上限 15 分鐘）。
- 各來源的更新頻率不變，仍是每天一次。目前每天約需 8,500 個請求：
  - 日常更新所需遠低於每小時 200 個的額度。
  - 新加入單位的歷史公告補抓（目前留到下一輪的約 2.3 萬筆）會比原本慢約一半。
- 兩個環境各自設定，互不影響。測試會檢查設定檔與程式中的 cron 字串一致。

**staging 手動執行**

```bash
cd mcp
npx wrangler dev --config wrangler.ingest.jsonc --env staging --remote --test-scheduled
# 另開終端機：只跑指定來源
curl "http://localhost:8787/__scheduled?cron=source:ord-announcements"
```

## Database write optimization

- **「看到」只記在記憶體**
  - 一個來源的一輪抓取在同一次 `ingestSource` 內完成，所以 seen stable keys 用 `Set` 保存即可。
  - 只有「之前被算過消失」或「已 inactive」的列需要寫回：`WHERE … AND (missing_runs != 0 OR status = 'inactive')`。
- **判斷消失**
  - 讀出這輪沒寫過、且非 inactive 的列，扣掉 seen，只對真的沒看到的列做 `missing_runs + 1`。
  - 讀取的費用遠低於寫入：每百萬列 US$0.001，寫入是每百萬列 US$1。
- **隔離區**：不再逐輪寫 `last_run_id`。清理時讀出後比對 seen，只刪除這輪沒再出現的列。
- **內容沒變的資料**（content hash 相同）：符合下列任一條件才寫入，其餘完全不寫。
  - `verified_at` 已超過 12 小時。
  - 之前被算過消失。
  - 狀態不是 active。
- **強制重新驗證**（`reverify`）：在指定時間之前驗證過的資料仍會寫 `verified_at`，避免同一批被重複挑選。

以上都是讓 SQL 實際影響的列數變少，不是把多個查詢合併成一個 batch。

## Data consistency safeguards

- 只有在**列表完整走完且沒有致命錯誤**時，才會判斷消失。以下情況都不會把未取得的資料算成下架（皆有測試）：
  - 爬取失敗、分頁未完成、請求額度用完、來源暫時無法存取（HTTP 530）。
- **重新出現**：即使內容完全沒變，也會恢復 `active`，並把 `missing_runs` 歸零（有測試）。
- **下架判斷的語意不變**：連續 3 次完整抓取都沒看到才標 inactive，不刪除任何資料。
  - 每個來源仍是每天跑一次，所以下架所需的等待時間沒有改變。
- **重試、重複執行、兩輪同時執行**：
  - 不產生多餘寫入或新版本。
  - 不會因為另一輪的 `last_seen_run_id` 而誤判消失：判斷依據是本輪記憶體中的 seen。
- **不刪除資料，不做破壞性 migration**：
  - 唯一的 migration 只新增 `metrics_json` 欄位。
  - 既有 inactive 資料的 `missing_runs` 保持原值。

## Observability

每次執行的摘要會輸出到 Workers Logs，並寫入 `ingestion_runs.metrics_json`：

`rows_read`、`rows_written`、`unchanged_count`、`inserted_count`、`updated_count`、`missing_count`、`reactivated_count`、`ingestion_duration_ms`、`successful_runs`、`partial_runs`、`failed_runs`

`rows_read` 與 `rows_written` 取自 D1 每個查詢回報的 `meta`，與計費依據相同。`first()` 查詢沒有 meta，不列入計算。

查詢範例：

```sql
SELECT started_at, json_extract(metrics_json,'$.rows_written') w, json_extract(metrics_json,'$.unchanged_count') u
FROM ingestion_runs ORDER BY started_at DESC LIMIT 20;
```

## Test results

- MCP：262 個測試全部通過，包含新增的 15 個情境：
  - 相同資料連續兩次
  - 230 筆沒變的資料只寫執行紀錄
  - 新增、內容變動
  - 消失、下架後不再寫、重新出現（含內容沒變）
  - 部分爬取失敗、分頁未完成、來源無法存取
  - 重試與重複執行、兩輪同時執行
  - staging 無排程、staging 手動執行
  - 每小時排程在額度內依序跑多個來源
- AIA：235 個測試全部通過。

## Estimated monthly cost

| 項目 | 修改前（rows／月） | 修改後估計（rows／月） |
|---|---|---|
| 沒變資料的「已看過」UPDATE（entities） | 約 80M（每環境） | 約 0（只寫重新出現的列） |
| 隔離區 `last_run_id` | 約 1.3M | 約 0 |
| inactive 資料的 `missing_runs` 累加 | 約 1M 以上 | 0 |
| 沒變資料的 `verified_at` | 每輪全部 | 每列每天最多 1 次，約 0.3–0.8M |
| 執行紀錄（ingestion_runs、ingestion_items、sources） | 約 0.5M | 約 0.3M |
| 新增、更新的內容（含版本） | 約 0.1M | 約 0.1M |
| staging | 72.14M | 只在手動執行時寫入，約 0 |
| **合計** | **143.53M** | **約 1–2M** |

- 修改後約為 50M 含額度的 2–4%，遠低於「保留 50% 餘裕」（25M）的目標。
- D1 超額寫入費用：每月約 US$93 → **US$0**（Workers 付費方案月費另計，本來就要付）。
- 這是依照前 7 天的用量推算的估計值。部署後一週，請用 `metrics_json` 與 D1 Insights 核對實際數字。

## Deployment and rollback instructions

部署（需確認後才執行）：

```bash
cd mcp
# 1. 只新增欄位的 migration（先 staging 再 production）
npx wrangler d1 migrations apply ntpu-aia-canonical-staging --remote --env staging --config wrangler.ingest.jsonc
npx wrangler d1 migrations apply ntpu-aia-canonical --remote --env production --config wrangler.ingest.jsonc
# 2. 部署 Worker（會同時套用新的 cron 設定）
npx wrangler deploy --config wrangler.ingest.jsonc --env staging
npx wrangler deploy --config wrangler.ingest.jsonc --env production
```

**回復（rollback）**

1. 用 `npx wrangler deployments list --config wrangler.ingest.jsonc --env production` 找出上一個版本。
2. 執行 `npx wrangler rollback <version-id> --config wrangler.ingest.jsonc --env production`。也可以 checkout 上一個 commit 後重新部署。
3. `metrics_json` 欄位留著不影響舊版程式，不需要回復 migration。
