import { newId } from "../shared/ids";
import type { SourceDefinition } from "../ingestion/types";

export interface CanonicalInput {
  entityType: string;
  stableKey: string;
  sourceUnit: string;
  payload: unknown;
  title: string;
  searchText: string;
  sourceId: string;
  /** 沒有官方連結時為 null，存成空字串（欄位 NOT NULL，避免為此改資料表）。 */
  sourceUrl: string | null;
  rawSnapshotKey: string;
  contentHash: string;
  publishedAt: string | null;
}

export interface StoredEntity {
  id: string;
  entity_type: string;
  stable_key: string;
  payload_json: string;
  raw_snapshot_key: string;
  version: number;
  content_hash: string;
  updated_at: string;
}

export interface PublishCounts {
  created: number;
  updated: number;
  unchanged: number;
}

/** D1 每個查詢最多 100 個 bind 參數。 */
const MAX_IN_PARAMS = 90;
const INSERT_ROWS_PER_STATEMENT = 6;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** 正式資料的 stable_key：「處室:來源編號」。同一則公告（相同 _id）在不同處室各自一筆。 */
export function recordKey(source: Pick<SourceDefinition, "sourceUnit">, id: string, unit?: string): string {
  return `${unit ?? source.sourceUnit}:${id}`;
}

export function entityId(entityType: string, stableKey: string): string {
  return `${entityType}:${stableKey}`;
}

/**
 * 抓取流程寫入正式資料庫的唯一入口（規格 06 §21）。所有 SQL 都用 bind 參數。
 * 內容有變動時，「舊版本存進 record_versions」與「更新目前版本」在同一個 D1 batch
 * 裡完成；D1 batch 是交易，任何一步失敗就整批回復。
 */
/** D1 回報的讀寫列數（每個查詢結果的 meta.rows_read／rows_written 加總；first() 沒有 meta，不計）。 */
export interface D1Usage {
  rowsRead: number;
  rowsWritten: number;
}

type Meta = { rows_read?: number; rows_written?: number } | undefined;

/** 包住 D1：每個 run／all／batch 的結果都把讀寫列數加到 usage，其餘行為不變。 */
function meteredD1(db: D1Database, usage: D1Usage): D1Database {
  const add = (meta: Meta) => {
    usage.rowsRead += Number(meta?.rows_read ?? 0);
    usage.rowsWritten += Number(meta?.rows_written ?? 0);
  };
  const originals = new WeakMap<object, D1PreparedStatement>();
  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(stmt, {
      get(target, prop) {
        if (prop === "bind") return (...args: unknown[]) => wrap(target.bind(...args));
        if (prop === "run" || prop === "all") {
          return async (...args: unknown[]) => {
            const result = await (target[prop] as (...a: unknown[]) => Promise<{ meta?: Meta }>)(...args);
            add(result?.meta);
            return result;
          };
        }
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    originals.set(proxy, stmt);
    return proxy;
  };
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") return (sql: string) => wrap(target.prepare(sql));
      if (prop === "batch") {
        return async (stmts: D1PreparedStatement[]) => {
          const results = await target.batch(stmts.map((s) => originals.get(s) ?? s));
          for (const r of results) add(r.meta as Meta);
          return results;
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** 沒變的資料多久才重寫一次 verified_at：同一天內重試或重複執行不再逐列寫入。 */
export const REVERIFY_WRITE_INTERVAL_SECONDS = 12 * 3600;

export class CanonicalStore {
  /** 這個 store 送出的查詢累計讀寫列數（可觀測性指標）。 */
  readonly usage: D1Usage = { rowsRead: 0, rowsWritten: 0 };
  private readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = meteredD1(db, this.usage);
  }

  async ensureSource(source: SourceDefinition, now: string): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO sources (id, source_unit, source_url, source_type, trust_level, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
         ON CONFLICT(id) DO UPDATE SET source_unit = ?2, source_url = ?3, source_type = ?4,
           trust_level = ?5, updated_at = ?6`,
      )
      .bind(source.id, source.sourceUnit, source.homepageUrl, source.sourceType, source.trustLevel, now)
      .run();
  }

  /**
   * 一頁資料的比對與寫入（規格 06 §15、§21）。為了符合 Cloudflare 的限制
   * （每次執行的 D1 查詢數、每個查詢最多 100 個 bind 參數），整頁只用：
   *   1 次讀取目前 hash（分段 IN 查詢）＋ 1 個 D1 batch 寫入。
   * D1 batch 是交易：整頁的「舊版存入 record_versions」與「更新目前版本」一起成功或一起回復。
   */
  /**
   * reverifyBefore：強制重新驗證時，在這個時間之前驗證過的資料即使內容沒變也要寫 verified_at，
   * 否則同一批會一直被挑去重新驗證。
   */
  async publishPage(inputs: CanonicalInput[], runId: string, now: string, reverifyBefore?: string): Promise<PublishCounts> {
    const counts: PublishCounts = { created: 0, updated: 0, unchanged: 0 };
    if (inputs.length === 0) return counts;
    const entityType = inputs[0]!.entityType;
    if (inputs.some((i) => i.entityType !== entityType)) throw new Error("mixed entity types in one page");

    const current = new Map<string, StoredEntity>();
    for (const keys of chunk(inputs.map((i) => i.stableKey), MAX_IN_PARAMS)) {
      const placeholders = keys.map((_, i) => `?${i + 2}`).join(", ");
      const { results } = await this.db
        .prepare(
          `SELECT id, entity_type, stable_key, payload_json, raw_snapshot_key, version, content_hash, updated_at
           FROM entities WHERE entity_type = ?1 AND stable_key IN (${placeholders})`,
        )
        .bind(entityType, ...keys)
        .all<StoredEntity>();
      for (const row of results) current.set(row.stable_key, row);
    }

    const statements: D1PreparedStatement[] = [];
    const unchangedIds: string[] = [];
    const created: CanonicalInput[] = [];
    for (const input of inputs) {
      const existing = current.get(input.stableKey);
      if (existing && existing.content_hash === input.contentHash) {
        unchangedIds.push(existing.id);
        counts.unchanged++;
      } else if (!existing) {
        created.push(input);
        counts.created++;
      } else {
        statements.push(...this.versionStatements(existing, input, runId, now));
        counts.updated++;
      }
    }

    // 內容沒變：只有 verified_at 已超過 REVERIFY_WRITE_INTERVAL_SECONDS、之前被算過消失、或狀態不是 active
    // 時才寫（重新出現的資料即使內容沒變也要恢復 active）。其餘不寫，「這輪看到」由執行端記在記憶體。
    const interval = new Date(Date.parse(now) - REVERIFY_WRITE_INTERVAL_SECONDS * 1000).toISOString();
    const cutoff = reverifyBefore && reverifyBefore > interval ? reverifyBefore : interval;
    for (const ids of chunk(unchangedIds, MAX_IN_PARAMS)) {
      const placeholders = ids.map((_, i) => `?${i + 4}`).join(", ");
      statements.push(
        this.db
          .prepare(
            `UPDATE entities SET verified_at = ?1, last_seen_run_id = ?2, missing_runs = 0, status = 'active'
             WHERE id IN (${placeholders})
               AND (verified_at IS NULL OR verified_at < ?3 OR missing_runs != 0 OR status != 'active')`,
          )
          .bind(now, runId, cutoff, ...ids),
      );
    }

    // 新資料用多列 INSERT；每列 14 個參數，一個查詢最多 6 列（84 個參數）。
    for (const rows of chunk(created, INSERT_ROWS_PER_STATEMENT)) {
      const values: unknown[] = [];
      const tuples = rows.map((input) => {
        const base = values.length;
        values.push(
          entityId(input.entityType, input.stableKey),
          input.entityType,
          input.stableKey,
          input.sourceUnit,
          JSON.stringify(input.payload),
          input.title,
          input.searchText,
          input.sourceId,
          input.sourceUrl ?? "",
          input.rawSnapshotKey,
          input.contentHash,
          now,
          input.publishedAt,
          runId,
        );
        const p = (n: number) => `?${base + n}`;
        return `(${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)}, ${p(6)}, ${p(7)}, ${p(8)}, ${p(9)}, ${p(10)}, 1, ${p(11)}, ${p(12)}, ${p(13)}, 'active', 0, ${p(14)}, ${p(12)}, ${p(12)})`;
      });
      statements.push(
        this.db
          .prepare(
            `INSERT INTO entities (id, entity_type, stable_key, source_unit, payload_json, title, search_text,
               source_id, source_url, raw_snapshot_key, version, content_hash, verified_at, published_at,
               status, missing_runs, last_seen_run_id, created_at, updated_at)
             VALUES ${tuples.join(", ")}`,
          )
          .bind(...values),
      );
    }

    if (statements.length > 0) await this.db.batch(statements);
    return counts;
  }

  private versionStatements(
    current: StoredEntity,
    input: CanonicalInput,
    runId: string,
    now: string,
  ): D1PreparedStatement[] {
    return [
      // 舊版本存進 record_versions；UNIQUE(entity_type, entity_id, version) 讓同時寫入的衝突整批回復。
      this.db
        .prepare(
          `INSERT INTO record_versions (id, entity_type, entity_id, version, snapshot_json, content_hash,
             raw_snapshot_key, valid_from, valid_to, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
        )
        .bind(
          newId("ver"),
          current.entity_type,
          current.id,
          current.version,
          current.payload_json,
          current.content_hash,
          current.raw_snapshot_key,
          current.updated_at,
          now,
        ),
      this.db
        .prepare(
          `UPDATE entities SET payload_json = ?2, title = ?3, search_text = ?4, source_url = ?5,
             raw_snapshot_key = ?6, version = version + 1, content_hash = ?7, verified_at = ?8,
             published_at = ?9, status = 'active', missing_runs = 0, last_seen_run_id = ?10, updated_at = ?8
           WHERE id = ?1 AND version = ?11`,
        )
        .bind(
          current.id,
          JSON.stringify(input.payload),
          input.title,
          input.searchText,
          input.sourceUrl ?? "",
          input.rawSnapshotKey,
          input.contentHash,
          now,
          input.publishedAt,
          runId,
          current.version,
        ),
    ];
  }

  /** 排程挑選來源時用：每個來源的最近嘗試時間，與上次留到下一次的內文數。 */
  async sourceSchedule(): Promise<{ id: string; last_started_at: string | null; pending_count: number }[]> {
    const { results } = await this.db
      .prepare(`SELECT id, last_started_at, pending_count FROM sources`)
      .all<{ id: string; last_started_at: string | null; pending_count: number }>();
    return results;
  }

  /** 已收錄資料的標題、日期與最後驗證時間（HTML 來源用來決定要不要重抓內文）。 */
  async knownRecords(
    entityType: string,
    stableKeys: string[],
  ): Promise<Map<string, { title: string; publishedAt: string | null; verifiedAt: string }>> {
    const out = new Map<string, { title: string; publishedAt: string | null; verifiedAt: string }>();
    for (const keys of chunk(stableKeys, MAX_IN_PARAMS)) {
      const placeholders = keys.map((_, i) => `?${i + 2}`).join(", ");
      const { results } = await this.db
        .prepare(
          `SELECT stable_key, title, published_at, verified_at FROM entities
           WHERE entity_type = ?1 AND stable_key IN (${placeholders})`,
        )
        .bind(entityType, ...keys)
        .all<{ stable_key: string; title: string; published_at: string | null; verified_at: string }>();
      for (const r of results) {
        out.set(r.stable_key, { title: r.title, publishedAt: r.published_at, verifiedAt: r.verified_at });
      }
    }
    return out;
  }

  /**
   * 目前有效公告的附件清單（公告處室、公告編號、標題、發布時間、附件名稱與網址）。
   * 只讀 payload 的必要欄位，不讀公告全文。
   */
  async announcementAttachments(): Promise<
    { unit: string; announcementId: string; title: string; publishedAt: string | null; attachments: string }[]
  > {
    const { results } = await this.db
      .prepare(
        `SELECT source_unit AS unit, json_extract(payload_json, '$.id') AS announcementId, title,
                published_at AS publishedAt, json_extract(payload_json, '$.attachments') AS attachments
         FROM entities WHERE entity_type = 'announcement' AND status = 'active'
         ORDER BY published_at DESC, stable_key ASC`,
      )
      .all<{ unit: string; announcementId: string; title: string; publishedAt: string | null; attachments: string }>();
    return results;
  }

  /** 附件來源已處理過的鍵：已收錄（含 withheld）與隔離區（例如含個人資料）。 */
  async handledKeys(sourceId: string, entityType: string): Promise<Set<string>> {
    const out = new Set<string>();
    const entities = await this.db
      .prepare("SELECT stable_key FROM entities WHERE entity_type = ?1")
      .bind(entityType)
      .all<{ stable_key: string }>();
    for (const r of entities.results) out.add(r.stable_key);
    const quarantined = await this.db
      .prepare("SELECT stable_key FROM quarantined_records WHERE source_id = ?1")
      .bind(sourceId)
      .all<{ stable_key: string }>();
    for (const r of quarantined.results) out.add(r.stable_key);
    return out;
  }

  /** 最近抓取失敗的目標（例如 404），這段期間先略過，避免同一批壞連結每次都佔掉名額。 */
  async scannedKeys(entityType: string): Promise<Set<string>> {
    const { results } = await this.db
      .prepare(
        `SELECT stable_key FROM entities
         WHERE entity_type = ?1 AND status = 'active' AND json_extract(payload_json, '$.note') = 'scanned'`,
      )
      .bind(entityType)
      .all<{ stable_key: string }>();
    return new Set(results.map((r) => r.stable_key));
  }

  async recentlyFailedTargets(sourceId: string, sinceIso: string): Promise<Set<string>> {
    const { results } = await this.db
      .prepare(
        `SELECT DISTINCT target FROM ingestion_items
         WHERE source_id = ?1 AND status = 'failed' AND started_at >= ?2`,
      )
      .bind(sourceId, sinceIso)
      .all<{ target: string }>();
    return new Set(results.map((r) => r.target));
  }

  /**
   * 來源列表上看到、這次沒重抓內文的資料：記為這次有看到（不算消失），但不更新 verified_at，
   * 因為內容這次沒有重新驗證。
   *
   * 「這次有看到」記在執行端的記憶體（見 run-ingestion 的 seen），這裡只寫真的需要改的列：
   * 之前被算過消失（missing_runs > 0）或已標 inactive 的資料。原本每輪都把整批沒變的資料
   * UPDATE 一次，D1 每列都算一次寫入，佔了九成以上的寫入量（2026-12-06 老師查 D1 insights）。
   * 隔離區的同一筆也不再逐輪寫 last_run_id，清理時改用同一份 seen 判斷。
   */
  async markSeen(
    _sourceId: string,
    entityType: string,
    ids: { stableKey: string; sourceKey: string }[],
    runId: string,
  ): Promise<number> {
    const statements: D1PreparedStatement[] = [];
    for (const part of chunk(ids, MAX_IN_PARAMS)) {
      const entityPlaceholders = part.map((_, i) => `?${i + 3}`).join(", ");
      statements.push(
        this.db
          .prepare(
            `UPDATE entities SET last_seen_run_id = ?1, missing_runs = 0,
               status = CASE WHEN status = 'withheld' THEN status ELSE 'active' END
             WHERE entity_type = ?2 AND stable_key IN (${entityPlaceholders})
               AND (missing_runs != 0 OR status = 'inactive')`,
          )
          .bind(runId, entityType, ...part.map((i) => i.stableKey)),
      );
    }
    if (statements.length === 0) return 0;
    const results = await this.db.batch(statements);
    return results.reduce((n, r) => n + Number(r.meta?.changes ?? 0), 0);
  }

  /** 開始抓取前先記錄，下一次排程就不會再挑同一個來源。 */
  async markStarted(sourceId: string, now: string): Promise<void> {
    await this.db
      .prepare(`UPDATE sources SET last_started_at = ?2, updated_at = ?2 WHERE id = ?1`)
      .bind(sourceId, now)
      .run();
  }

  /**
   * 已收錄、但這次重新驗證時被擋下的資料（例如含個人資料）：狀態改為 withheld，
   * MCP 不再提供；不刪除，官網連結與原始檔仍可追溯。verified_at 記這次的檢查時間，
   * 避免同一筆在重新驗證時一直被挑到。
   */
  async withhold(entityType: string, stableKeys: string[], runId: string, now: string): Promise<number> {
    let changed = 0;
    for (const keys of chunk(stableKeys, MAX_IN_PARAMS)) {
      const placeholders = keys.map((_, i) => `?${i + 4}`).join(", ");
      const result = await this.db
        .prepare(
          `UPDATE entities SET status = 'withheld', last_seen_run_id = ?2, verified_at = ?3,
             updated_at = CASE WHEN status = 'withheld' THEN updated_at ELSE ?3 END
           WHERE entity_type = ?1 AND stable_key IN (${placeholders})`,
        )
        .bind(entityType, runId, now, ...keys)
        .run();
      changed += result.meta.changes ?? 0;
    }
    return changed;
  }

  async countActive(sourceId: string): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM entities WHERE source_id = ?1 AND status = 'active'`)
      .bind(sourceId)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  /**
   * 這次完整抓取沒看到的資料：累計 missing_runs，連續 threshold 次才標記 inactive。
   * 不刪除任何資料（規格 06 §37）。列表只翻到 listedSince 時，更早或沒有日期的資料無從判斷，不算消失。
   */
  async markUnseen(
    sourceId: string,
    runId: string,
    threshold: number,
    seen: ReadonlySet<string>,
    listedSince?: string,
  ): Promise<number> {
    // 先讀出這輪沒寫過的列，扣掉記憶體裡這輪看到的，只更新真的沒看到的（通常是少數）
    const { results } = await this.db
      .prepare(
        // 已是 inactive 的不再累加：狀態不會再變，原本每輪仍寫一次（staging 有資料累加到 8,000 多次）
        `SELECT id, stable_key FROM entities
         WHERE source_id = ?1 AND status != 'inactive' AND (last_seen_run_id IS NULL OR last_seen_run_id != ?2)
           AND (?3 IS NULL OR published_at >= ?3)`,
      )
      .bind(sourceId, runId, listedSince ?? null)
      .all<{ id: string; stable_key: string }>();
    const unseen = results.filter((r) => !seen.has(r.stable_key)).map((r) => r.id);
    let changed = 0;
    for (const ids of chunk(unseen, MAX_IN_PARAMS)) {
      const placeholders = ids.map((_, i) => `?${i + 2}`).join(", ");
      const result = await this.db
        .prepare(
          `UPDATE entities SET missing_runs = missing_runs + 1,
             status = CASE WHEN missing_runs + 1 >= ?1 THEN 'inactive' ELSE status END
           WHERE id IN (${placeholders})`,
        )
        .bind(threshold, ...ids)
        .run();
      changed += result.meta.changes ?? 0;
    }
    return changed;
  }

  /**
   * 記錄來源這次執行的結果。last_success_at 只在「完整成功」時更新；
   * 部分成功只更新 last_attempt_at 與 last_run_status，避免把未完整驗證的來源標成最新。
   */
  async setSourceResult(
    sourceId: string,
    status: "success" | "partial" | "failed",
    now: string,
    pendingCount = 0,
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE sources SET last_run_status = ?2, last_attempt_at = ?3, updated_at = ?3, pending_count = ?4,
           last_success_at = CASE WHEN ?2 = 'success' THEN ?3 ELSE last_success_at END
         WHERE id = ?1`,
      )
      .bind(sourceId, status, now, pendingCount)
      .run();
  }

  async quarantineMany(
    records: { sourceId: string; stableKey: string; reason: string; rawSnapshotKey: string }[],
    runId: string,
    now: string,
  ): Promise<void> {
    if (records.length === 0) return;
    await this.db.batch(
      records.map((r) =>
        this.db
          .prepare(
            `INSERT INTO quarantined_records (source_id, stable_key, reason, raw_snapshot_key, first_seen_at,
               last_seen_at, last_run_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)
             ON CONFLICT(source_id, stable_key) DO UPDATE SET reason = ?3, raw_snapshot_key = ?4,
               last_seen_at = ?5, last_run_id = ?6`,
          )
          .bind(r.sourceId, r.stableKey, r.reason, r.rawSnapshotKey, now, runId),
      ),
    );
  }

  /** 隔離區裡這個來源的紀錄：來源編號 → 最後一次看到的時間。 */
  async quarantinedRecords(sourceId: string): Promise<Map<string, string>> {
    const { results } = await this.db
      .prepare(`SELECT stable_key, last_seen_at FROM quarantined_records WHERE source_id = ?1`)
      .bind(sourceId)
      .all<{ stable_key: string; last_seen_at: string }>();
    return new Map(results.map((r) => [r.stable_key, r.last_seen_at]));
  }

  async releaseFromQuarantine(sourceId: string, stableKeys: string[]): Promise<void> {
    for (const keys of chunk(stableKeys, MAX_IN_PARAMS)) {
      const placeholders = keys.map((_, i) => `?${i + 2}`).join(", ");
      await this.db
        .prepare(`DELETE FROM quarantined_records WHERE source_id = ?1 AND stable_key IN (${placeholders})`)
        .bind(sourceId, ...keys)
        .run();
    }
  }

  /** 完整執行後，這次沒再出現的隔離紀錄代表來源已移除該筆資料，從隔離區清掉。 */
  /** 隔離區裡這輪沒再看到、也沒再被擋下的資料：移除（seen 是這輪列表上看到的來源編號）。 */
  async pruneQuarantine(sourceId: string, runId: string, seen: ReadonlySet<string>): Promise<void> {
    const { results } = await this.db
      .prepare(`SELECT stable_key FROM quarantined_records WHERE source_id = ?1 AND last_run_id != ?2`)
      .bind(sourceId, runId)
      .all<{ stable_key: string }>();
    const gone = results.map((r) => r.stable_key).filter((k) => !seen.has(k));
    for (const keys of chunk(gone, MAX_IN_PARAMS)) {
      const placeholders = keys.map((_, i) => `?${i + 2}`).join(", ");
      await this.db
        .prepare(`DELETE FROM quarantined_records WHERE source_id = ?1 AND stable_key IN (${placeholders})`)
        .bind(sourceId, ...keys)
        .run();
    }
  }

  async createRun(runId: string, environment: string, trigger: string, now: string): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO ingestion_runs (id, environment, trigger_type, started_at, status, created_at)
         VALUES (?1, ?2, ?3, ?4, 'running', ?4)`,
      )
      .bind(runId, environment, trigger, now)
      .run();
  }

  async finishRun(
    runId: string,
    summary: {
      status: string;
      sourceCount: number;
      fetched: number;
      published: number;
      unchanged: number;
      failed: number;
      quarantined: number;
      skipped: number;
      deferred: number;
      errors: unknown[];
      metrics?: unknown;
    },
    now: string,
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE ingestion_runs SET finished_at = ?2, status = ?3, source_count = ?4, fetched_count = ?5,
           published_count = ?6, unchanged_count = ?7, failed_count = ?8, error_summary_json = ?9,
           quarantined_count = ?10, skipped_count = ?11, deferred_count = ?12, metrics_json = ?13
         WHERE id = ?1`,
      )
      .bind(
        runId,
        now,
        summary.status,
        summary.sourceCount,
        summary.fetched,
        summary.published,
        summary.unchanged,
        summary.failed,
        summary.errors.length ? JSON.stringify(summary.errors.slice(0, 50)) : null,
        summary.quarantined,
        summary.skipped,
        summary.deferred,
        summary.metrics === undefined ? null : JSON.stringify(summary.metrics),
      )
      .run();
  }

  /** id 相同時覆蓋（先記「處理中」、處理完再寫結果）。 */
  async recordItem(item: {
    id?: string;
    runId: string;
    sourceId: string;
    target: string;
    status: string;
    httpStatus: number | null;
    rawSnapshotKey: string | null;
    rawHash: string | null;
    parsed: number;
    published: number;
    unchanged: number;
    quarantined: number;
    skipped: number;
    errorCode: string | null;
    errorMessage: string | null;
    startedAt: string;
    finishedAt: string;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT OR REPLACE INTO ingestion_items (id, run_id, source_id, target, status, http_status, raw_snapshot_key,
           raw_hash, records_parsed, records_published, records_unchanged, error_code, error_message,
           started_at, finished_at, records_quarantined, records_skipped)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`,
      )
      .bind(
        item.id ?? newId("item"),
        item.runId,
        item.sourceId,
        item.target,
        item.status,
        item.httpStatus,
        item.rawSnapshotKey,
        item.rawHash,
        item.parsed,
        item.published,
        item.unchanged,
        item.errorCode,
        item.errorMessage,
        item.startedAt,
        item.finishedAt,
        item.quarantined,
        item.skipped,
      )
      .run();
  }
}
