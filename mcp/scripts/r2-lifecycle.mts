/**
 * 產生 R2 原始檔的保留規則（使用者與老師 2026-12-30 同意）：網頁原始檔 90 天、公告附件 365 天，從抓取日起算。
 * 每個來源一條規則（raw/<來源 ID>/）；人工整理檔（manual/ 與人工來源的 raw/）不設期限。
 * 新增來源後要重跑：
 *   npx tsx scripts/r2-lifecycle.mts > /tmp/lifecycle.json
 *   npx wrangler r2 bucket lifecycle set ntpu-aia-raw --file /tmp/lifecycle.json
 * lifecycle set 會取代 bucket 上全部規則，刪掉的物件無法復原。
 */
import { SOURCES } from "../src/ingestion/source-registry";
import { isManualSource } from "../src/ingestion/types";

const DAY = 86_400;
const PAGE_DAYS = 90;
const ATTACHMENT_DAYS = 365;

const age = (days: number) => ({ condition: { type: "Age", maxAge: days * DAY } });
const rules = SOURCES.filter((s) => !isManualSource(s)).map((s) => {
  const days = s.adapter.kind === "attachments" ? ATTACHMENT_DAYS : PAGE_DAYS;
  return {
    id: `expire-${days}d-${s.id}`,
    enabled: true,
    conditions: { prefix: `raw/${s.id}/` },
    deleteObjectsTransition: age(days),
  };
});
console.log(
  JSON.stringify(
    {
      rules: [
        { id: "Default Multipart Abort Rule", enabled: true, conditions: { prefix: "" }, abortMultipartUploadsTransition: age(7) },
        ...rules,
      ],
    },
    null,
    2,
  ),
);
