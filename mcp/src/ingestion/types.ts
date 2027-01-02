export type AcademicHtmlSite = "cl" | "history" | "dafl" | "fach" | "icsi" | "ipug" | "aiam" | "ssdm" | "itcsl" | "clc";

export type SourceType = "official_web" | "official_api" | "official_document" | "manual_verified";

export type HttpMethod = "GET" | "POST";

export interface FetchPolicy {
  /** 允許的 HTTP 方法；請求內容由 adapter 產生，不接受外部輸入。 */
  methods: HttpMethod[];
  timeoutMs: number;
  maxResponseBytes: number;
  acceptedContentTypes: string[];
  userAgent: string;
  followRedirects: boolean;
  maxRedirects: number;
  /** 同一來源兩個請求之間至少間隔多久（對學校網站保持禮貌）。 */
  minIntervalMs: number;
  /**
   * 官網回 HTTP 500 時最多再試幾次（預設 0）。每次重試一樣等 minIntervalMs、一樣計入請求上限。
   * 只用在主機本身會間歇出錯的來源；403、429、逾時等一律不重試。
   */
  retriesOn500?: number;
}

/** 某個 entrypoint 允許的查詢參數，每個參數都必須完全符合對應的格式。 */
/**
 * 個資過濾模式：off 全部收錄；student-ids 只擋含學號的名單；all 連姓名名單也擋。
 */
export type PersonalDataGuard = "off" | "student-ids" | "all";

export type QueryRules = Record<string, Record<string, RegExp>>;

/** 學校 Strapi 公告（new.ntpu.edu.tw 的處室公告）。 */
export interface StrapiPublicationsConfig {
  kind: "strapi-publications";
  /** sitesApproved 的值，例如研發處為 ord_ntpu。 */
  siteKey: string;
  /** 疑似含個人資料的公告不收錄，記入隔離區（見 PersonalDataGuard）。 */
  personalDataGuard: PersonalDataGuard;
}

/** 學校 Strapi 的內容頁（sections）：以頁面路徑逐一指定，或以路徑前綴抓整個處室站台的所有頁面。 */
export interface StrapiSectionsConfig {
  kind: "strapi-sections";
  /** 頁面路徑，例如 /president；公開網址是 https://new.ntpu.edu.tw + 路徑。 */
  pagePaths?: string[];
  /** 路徑前綴，例如 /osa/：抓這個前綴下所有有內容的頁面（翻頁到底）。與 pagePaths 擇一。 */
  pathPrefix?: string;
}

/** 學校官網各處室的檔案庫（strapi documents）：依分類標籤整理成頁面。 */
export interface StrapiDocumentsConfig {
  kind: "strapi-documents";
  /** documents 的 site 值，例如 oa_ntpu。 */
  siteKey: string;
  /** 官網路徑的處室段，例如 oa（分類頁 https://new.ntpu.edu.tw/oa/files?tag=…）。 */
  sitePath: string;
}

/**
 * 公告附件的內容：從已收錄公告的附件清單取得檔案，抽出文字（PDF、ODF、DOCX）或以看圖模型辨識（圖片）。
 * 每次執行處理一小批，其餘留到下一次；含個人資料的檔案只記入隔離區，內容不公開。
 */
export interface AttachmentsConfig {
  kind: "attachments";
  /** 每次執行最多處理幾個附件。 */
  maxPerRun: number;
  /** 每次執行最多送幾張圖片給看圖模型（OCR 較慢、會用到 Workers AI 額度）。 */
  maxOcrPerRun: number;
  /** 每次執行最多辨識幾份掃描型 PDF（新附件與之前標記 scanned 的合計，逐頁 OCR）。 */
  maxScannedPerRun: number;
  /** 掃描型 PDF 最多辨識前幾頁。 */
  maxOcrPagesPerPdf: number;
  /** 看圖模型（Workers AI）。 */
  ocrModel: string;
}

/** 伺服器端產生的 HTML 公告網站：列表頁翻頁，再逐則抓內文。 */
export interface HtmlNewsConfig {
  kind: "html-news";
  site:
    | "library-ewpt"
    | "lc-jsp"
    | "aacsb-php"
    | "dba-php"
    | "coop-php"
    | "stat-php"
    | "giib-php"
    | "dma-php"
    | "iemba-php"
    | "fintech-php"
    | "gmba-jsp"
    | "econ-rpage"
    | "soc-nuxt"
    | "law-nuxt"
    | "finc-nuxt"
    | "pa-october"
    | "rebe-jsp"
    | AcademicHtmlSite
    | "csie-php"
    | "ce-php"
    | "ee-wp"
    | "tec-php"
    | "cgcss-php"
    | "pubfin-html"
    | "haishan-wp"
    | "ai4x-html"
    | "beo-jsp"
    | "ir-php"
    | "up-wp"
    | "inrm-wp"
    | "sw-module"
    | "crm-module"
    | "mis-wp";
  /** 每次執行最多抓幾則內文；其餘留到下一次（避免超過單次執行的子請求上限）。 */
  maxDetailsPerRun: number;
  /**
   * 只收最近幾天內刊登的公告；省略＝全部。列表須依日期由新到舊：整頁都早於期限就不再往後翻。
   * 已收錄、後來超過期限的公告保留，不算從官網消失（之後也不再判斷它是否下架）。
   */
  maxAgeDays?: number;
  /** 內文多久沒重新驗證就要重抓。 */
  reverifyAfterSeconds: number;
  /** 疑似含個人資料的公告不收錄，記入隔離區（見 PersonalDataGuard）。 */
  personalDataGuard: PersonalDataGuard;
}

/**
 * 人工整理檔（repo 的 crawler_data/，上傳到 R2 的 manual/ 後由抓取 Worker 讀取）。
 * 檔案路徑都必須列在 entrypoints；不會連到任何網站。
 */
/** 一個處室的法規全文檔，並以「正規化標題」配對法規彙整表，補上官方檔案連結與標籤。 */
export interface ManualRegulationsConfig {
  kind: "manual-regulations";
  /** 法規全文 markdown（## 法規名稱 → 內文）。 */
  fullTextFile: string;
  /** upload-manual 由兩份法規彙整 xlsx 轉出的 JSON。 */
  catalogFile: string;
  /** 彙整表裡屬於本處室的「所屬單位／處室」名稱；彙整表有、全文檔沒有的法規也一併收錄（只有目錄）。 */
  catalogOwners: string[];
}

/** 法規彙整表裡沒有全文檔的單位（學院、研究中心、其他處室）：只有目錄與官方連結。 */
export interface ManualRegulationCatalogConfig {
  kind: "manual-regulation-catalog";
  catalogFile: string;
  /** 已由 manual-regulations 來源收錄的單位，這裡跳過，避免同一份法規出現兩次。 */
  excludeOwners: string[];
}

/** 各處室常見問答 markdown（### 問題 → 回答 → 欄位）。 */
export interface ManualFaqConfig {
  kind: "manual-faq";
  files: { file: string; unit: string }[];
}

/** 現任主管：逐一抓主管介紹頁（strapi sections），確認對照表的姓名仍載明在頁面上（見 officials.ts）。 */
export interface StrapiOfficialsConfig {
  kind: "strapi-officials";
}

export type ManualAdapterConfig = ManualRegulationsConfig | ManualRegulationCatalogConfig | ManualFaqConfig;

/**
 * 伺服器端產生 HTML 的內容頁網站。
 * 商學院與所屬學系：每組頁面（page.php?id=）抓一次，依分頁切成多筆；資管所：每個固定頁面（WordPress page）一筆。
 */
export type HtmlPagesConfig =
  | {
      kind: "html-pages";
      site: "aacsb" | "dba" | "coop" | "acc" | "stat" | "lsm" | "giib" | "dma" | "iemba" | "fintech" | "cgcss" | "dce";
      /** page.php?id= 的組別編號。 */
      groups: number[];
      /** 推廣教育組：這一組（必須排最後）列出的課程頁也逐一收錄。 */
      courseGroup?: number;
      /** 併入上層單位的網站：分頁標題前加上自己的名稱。 */
      titlePrefix?: string;
    }
  | {
      kind: "html-pages";
      /**
       * 一頁一筆的網站：語言中心、GMBA（JSP）、電子商務研究中心（Google 協作平台）、企業永續發展研究中心
       * （靜態 HTML；/backend/data.json 產生組織成員頁）。
       */
      site: AcademicHtmlSite | "lc" | "gmba" | "ebrc" | "ccs" | "sociology" | "law" | "finc" | "pa" | "rebe" | "wp" | "csie" | "ce" | "ee" | "tec" | "pubfin" | "ai4x" | "beo" | "ir";
      /**
       * 頁面（路徑＋查詢參數，例如 /web/qa/qa.jsp?dm_id=…）；路徑必須在 entrypoints，參數依 queryRules。
       * title：頁面本身的標題不足以辨識時（協作平台首頁的標題只有「臺北大學」）改用這個。
       */
      pages: { path: string; query?: Record<string, string>; title?: string }[];
    }
  | {
      kind: "html-pages";
      site: "library";
      /** 內容頁路徑（/singlehtml/<svc> 或只有一則內容的 /multiplehtml/<svc>），都必須列在 entrypoints。 */
      pages: string[];
      /** 列表型服務（常見問題、相關法規等）：翻完列表再逐則抓內文 singlehtml/<svc>?cntId=。 */
      lists: string[];
    }
  | {
      kind: "html-pages";
      /** Rpage CMS 選單頁（經濟系）：頁面上的分頁區塊另以 POST 載入後併入同一筆。 */
      site: "rpage";
      pages: string[];
    }
  | {
      kind: "html-pages";
      /**
       * 社工系、犯罪所（index.php?option=module 系統）：每頁是一組查詢參數；頁面內容若是子頁連結清單
       * （課程資訊、新生園地等），再跟進其中的 showlist／pageinfo 連結（一層、每頁最多 25 個）。
       */
      site: "module-cms";
      pages: Record<string, string>[];
    }
  | {
      kind: "html-pages";
      /** 單份 PDF 當內容頁（學校檔案伺服器 cms-carrier 上的介紹文件）；路徑必須在 entrypoints。 */
      site: "pdf";
      pages: { path: string; title: string }[];
    }
  | {
      kind: "html-pages";
      site: "mis";
      /** 頁面路徑（例如 /admissions/），都必須列在 entrypoints。 */
      paths: string[];
    };

/** 最新消息全文直接顯示在列表頁、沒有內文頁的網站（會計系）：只收列表上看得到的公告。 */
export interface InlineNewsConfig {
  kind: "inline-news";
  /** ccs：企業永續發展研究中心的 /backend/data.json（news）。 */
  site: "acc" | "lsm" | "ccs";
  /** 要抓的列表頁路徑，都必須列在 entrypoints；查詢參數依 queryRules。 */
  pages: { path: string; query?: Record<string, string> }[];
}

export type AdapterConfig =
  | StrapiPublicationsConfig
  | StrapiSectionsConfig
  | StrapiDocumentsConfig
  | HtmlNewsConfig
  | AttachmentsConfig
  | StrapiOfficialsConfig
  | HtmlPagesConfig
  | InlineNewsConfig
  | ManualAdapterConfig;

export const MANUAL_ADAPTER_KINDS: readonly ManualAdapterConfig["kind"][] = [
  "manual-regulations",
  "manual-regulation-catalog",
  "manual-faq",
];

export function isManualSource(source: Pick<SourceDefinition, "adapter">): boolean {
  return (MANUAL_ADAPTER_KINDS as readonly string[]).includes(source.adapter.kind);
}

export interface SourceDefinition {
  id: string;
  sourceUnit: string;
  sourceType: SourceType;
  trustLevel: "official" | "verified" | "secondary";
  /** 給人看的官方頁面，provenance 與 sources 表使用。 */
  homepageUrl: string;
  /** 公告的公開頁面前綴；strapi 公告的官方連結是「前綴/_id」。 */
  newsUrlBase: string;

  origin: string;
  allowedPathPrefixes: string[];
  entrypoints: string[];
  /** entrypoint → 允許的查詢參數；沒列出的 entrypoint 不得帶任何查詢參數。 */
  queryRules?: QueryRules;
  /**
   * 動態路徑（例如附件檔案 /uploads/xxx.pdf）：路徑不在 entrypoints 時，必須完全符合其中一條規則，
   * 且仍受 origin 與 allowedPathPrefixes 限制。規則必須以 ^ 開頭、$ 結尾。
   */
  pathRules?: RegExp[];
  /**
   * 網站所有內容都在根路徑 /?page_id=…（使用者 2026-12-30 核准，只給電機系）：只能抓剛好等於 / 的路徑，
   * allowedPathPrefixes 必須是空的、entrypoints 只能是 ["/"]，每個請求都要帶登記過的數字參數。見 url-policy。
   */
  rootPathOnly?: true;

  parser: AdapterConfig["kind"];
  adapter: AdapterConfig;
  entityType: EntityType;
  /**
   * 一個來源的資料分屬多個處室時（例如各處室 FAQ 合成一個來源），列出這些處室；
   * 每筆資料的處室由 adapter 給。沒列的話，資料都屬於 sourceUnit。
   */
  recordUnits?: string[];
  enabled: boolean;

  fetch: FetchPolicy;
  freshness: {
    /** 說明用；實際由 cron 每 10 分鐘挑一個到期的來源。 */
    schedule: string;
    maxStalenessSeconds: number;
  };
}

/** 一次要送出的請求，由 adapter 產生；path 必須是 entrypoints 之一，query 必須符合 queryRules。 */
export interface SourceRequest {
  target: string;
  path: string;
  query?: Record<string, string>;
  method?: HttpMethod;
  body?: string;
  contentType?: "application/json" | "application/x-www-form-urlencoded";
  /**
   * 帶 Referer 標頭（某些 CMS 的 ajax 介面只回應從自己頁面發出的請求，例如經濟系 Rpage 的分頁內容）。
   * 必須是同一來源登記過的 entrypoint，由 fetch-source 組成完整網址，不接受外部網址。
   */
  refererPath?: string;
}

export interface RawSnapshot {
  sourceId: string;
  requestedUrl: string;
  finalUrl: string;
  fetchedAt: string;
  httpStatus: number;
  contentType: string | null;
  headers: Record<string, string>;
  requestBody: string | null;
  bytes: Uint8Array;
  rawHash: string;
}

export interface ArchivedRawSnapshot {
  key: string;
  rawHash: string;
}

export interface RawArchive {
  put(snapshot: RawSnapshot): Promise<ArchivedRawSnapshot>;
}

export type FetchLike = (input: Request) => Promise<Response>;

export type EntityType = "announcement" | "page" | "regulation" | "faq" | "attachment" | "official";

/** 人工整理檔的存放處（R2 的 manual/ 前綴）。只能讀，key 必須是來源登記的 entrypoint。 */
export interface ManualInbox {
  get(path: string): Promise<{ bytes: Uint8Array; contentType: string | null } | null>;
}
