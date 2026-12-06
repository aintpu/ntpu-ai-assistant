-- 每次執行的可觀測性指標（D1 讀寫列數、新增／更新／未變／消失／重新出現筆數、耗時等），JSON。
-- 只新增欄位，不改動既有資料（2026-12-06 降低 D1 寫入量）。
ALTER TABLE ingestion_runs ADD COLUMN metrics_json TEXT;
