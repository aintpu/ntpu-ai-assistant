import { sources as wpAcademicSources } from "./adapters/wp-academic";
import { sources as jspAcademicSources } from "./adapters/jsp-academic";
import { sources as phpAcademicSources } from "./adapters/php-academic";
import { validateSourceDefinition } from "./url-policy";
import { BEO_DETAIL_RULES, BEO_LIST_PATHS } from "./adapters/office-sites";
import { ATTACHMENT_HOST, ATTACHMENT_PATH } from "./adapters/attachments";
import { MIS_POST_PATH, MODULE_CMS_QUERY, RPAGE_DETAIL_PATH, SOC_NEWS_PATH, FINC_LISTS, PA_LISTS, PA_DETAIL_PATHS, REBE_LISTS, REBE_DETAIL_PATHS, CSIE_LISTS, CE_LISTS, WP_PATH } from "./adapters/html-sites";
import { OFFICIALS } from "./officials";
import type { AdapterConfig, FetchPolicy, PersonalDataGuard, SourceDefinition } from "./types";

const USER_AGENT = "NTPU-AIA-Ingestion/0.1 (+https://aia.ntpu.ai/about)";

const STRAPI_FETCH: FetchPolicy = {
  methods: ["POST"],
  timeoutMs: 15_000,
  maxResponseBytes: 5 * 1024 * 1024,
  acceptedContentTypes: ["application/json"],
  userAgent: USER_AGENT,
  followRedirects: false,
  maxRedirects: 0,
  minIntervalMs: 0,
};

/** 學校自架的 HTML 網站：每個請求間隔 1 秒，避免造成對方負擔。 */
const HTML_FETCH: FetchPolicy = {
  methods: ["GET", "POST"],
  timeoutMs: 20_000,
  maxResponseBytes: 3 * 1024 * 1024,
  acceptedContentTypes: ["text/html"],
  userAgent: USER_AGENT,
  followRedirects: false,
  maxRedirects: 0,
  minIntervalMs: 1_000,
};

/**
 * 商學院所屬網站的公告內文：圖片常以 base64 直接嵌在內文（企管系 nid=1000024、1000026 約 5.4 MB），
 * 超過 3 MB 上限會讓整次抓取失敗、這兩則永遠重試。內文頁放寬到 8 MB（列表與內容頁不變）。
 */
const COLLEGE_NEWS_FETCH: FetchPolicy = { ...HTML_FETCH, maxResponseBytes: 8 * 1024 * 1024 };

/** 資管所 WordPress：文章列表是 sitemap（application/xml），其餘同 HTML_FETCH。 */
const MIS_FETCH: FetchPolicy = { ...HTML_FETCH, methods: ["GET"], acceptedContentTypes: ["text/html", "application/xml"] };

/** 企業永續發展研究中心：最新消息與成員名單在 /backend/data.json（application/json，約 150 KB）。 */
const CCS_FETCH: FetchPolicy = { ...HTML_FETCH, methods: ["GET"], acceptedContentTypes: ["text/html", "application/json"] };

/** 資管所固定頁面（wp-sitemap-posts-page-1.xml；不含首頁、最新消息等列表頁）。/description/ 2026-11 起轉址回首頁，已移除。 */
const MIS_PAGES = [
  "/about-mis/", "/history/", "/professor/", "/faculty/", "/admissions/", "/studyrules/",
  "/rules/", "/courses/", "/research/", "/students/", "/intern/", "/social/", "/community/", "/chdonation/",
  "/donatemethod/", "/partnership/", "/activity/", "/historyen/", "/donation/", "/donation-methods/",
  "/business-partners/", "/event-achievements/",
];

/**
 * 圖書館網站的內容頁（library.ntpu.edu.tw；使用者 2026-10-15 指定，取代移除的爬蟲轉 FAQ）。
 * 單頁取自首頁選單：借閱規則、開放時間、空間與設備、各身分借閱權限、館際合作、樓層介紹、館長與組織等；
 * 列表型（開放時間、常見問題、相關法規、各式表單）翻完列表再逐則抓內文。外部系統連結（/link/…）不收。
 */
const LIBRARY_SINGLE_PAGES = [
  "fd4e9f3429db4a6fb8f9a4cb26b9274d",
  "8aec38592a47423ea889ce358762f865",
  "b2c46be603ab41b4b8babca5d69aadc6",
  "21ac84fc9b4945f68998bb5ef9d0b2d4",
  "0c3ddeae137844d991eac647a6f4d121",
  "1630129901ef4b528576d3a136582a02",
  "b41b53dd60cf4441a069529b5466153e",
  "b3836bdaec03425f8ffd3c0ad8c24fda",
  "736fa3f35c1a4a8caccc539671c94589",
  "33342a58069c4f7fa32b14bc079b1bfc",
  "6d4a9613568a4fa9a4fa899fe0b1ab83",
  "0fcd1317260c42c0b5b3fd6397989c79",
  "dd17c43b653d4bbba02281909af63859",
  "78b2aac67f8d4c54a071f3f0475836b9",
  "b0bf8499909944c9b3f1abf08e739be4",
  "d6282ed90f0d46a799f835ce3600d5f0",
  "ddf9ffd4966b469ea23423c1b8cfd51c",
  "207ce8e9f11b4d09ba3f24b37ce21788",
  "bedda86f07984933b439f5b73d03a835",
  "85c4fa2101074cd1bb86e59e027f18b1",
  "51d3090bd89f476ca6e65e7c76138a1b",
  "b16ace5700364ee1a0791cdb5bf4b54e",
  "61edb5a72a304083bdcdd8305ee935fa",
  "419d08293ec446e8ae86e36b191d50fb",
  "ace45961de134aa5ae9e918d5cd3db04",
  "4ed5aadc5c8c4bc9ab74d3fd057e9c3c",
  "e2c1316e9c444511b2e6bbccfdd28b58",
  "9be8736d17114c5581ed9b02068da4e4",
  "1058880890f4405bbffecc43e6ff1981",
  "7c2208bfec60423c8c4f711d079adff1",
  "3acd478db09443fb8a0f414a358c7299",
  "08f7f2d93ec841508bc48988ba0b2787",
  "7f5072653a8c4692bb4795b47a8f9797",
  "0e0fbe73cbba4ef58cd875d76343a2dd",
  "0b999a83942b4b92862a1e2c9dd6e741",
  "a27eceb4199c483c9306c72b54a24996",
  "9584bc98a1e94e3ab9d99bb3b966ace9",
  "1d2af99e5f6043cb9c923788b0171a71",
  "d6cef9871e634fd69100335537129963",
  "cd4e061fe91243a89c9fa1bf9002fa10",
].map((svc) => `/singlehtml/${svc}`);
const LIBRARY_MULTI_PAGES = [
  "361d98eec29048a8baa2df27b7673c4b",
  "37ecc48011a94b21a77bfd394a48df26",
  "7cd1ff4702524c089cdae86d4e767f37",
  "016ee800075c424e8030f707b3a9a981",
  "5adf649a597c4f46bc5b6bb444ff683f",
  "6241fbf8c6614ce6b1ee22f8c2b67c76",
  "04623f72c6b54ffba47859b03239aeef",
  "725d0cf3b3ca46efa0741e0ad85590ce",
  "0d95ef9f9be545359d5fee4250f3fe56",
  "bcb2d0066d554e258d9ccfa488b17d5d",
  "f617e82f7e754a74a92d248579b1b698",
  "ebc38a81fcf849a884c27bcaf319e005",
].map((svc) => `/multiplehtml/${svc}`);
const LIBRARY_LISTS = [
  "70dcb2e4549c413eb3d533f3b1e54dbe",
  "84fe7b52141e4ba99b4a00f1ee32f17e",
  "f6ee8a61ea1e46e9b6627172c180ed04",
  "0c2cd767e5b44818b07c633eb5ea40ba",
];
const LIBRARY_PAGES = [...LIBRARY_SINGLE_PAGES, ...LIBRARY_MULTI_PAGES];
const LIBRARY_ENTRYPOINTS = [...LIBRARY_PAGES, ...LIBRARY_LISTS.flatMap((svc) => [`/multiplehtml/${svc}`, `/singlehtml/${svc}`])];

/**
 * 語言中心網站的內容頁（lc.ntpu.edu.tw；使用者 2026-10-15 指定）：中心簡介、師資、行政團隊、課程、學分學程、
 * 學術英文、表單下載、法規、資源、活動與常見問答。取自網站選單；活動成果相簿（照片為主）不收。
 */
const LC_DM = (path: string, ids: string[]) => ids.map((dm_id) => ({ path, query: { dm_id } }));
const LC_PAGES = [
  ...["/web/about/about.jsp", "/web/about/administration.jsp", "/web/course/course.jsp", "/web/course/introduce.jsp",
    "/web/course/credit.jsp", "/web/academic/academic.jsp", "/web/download/download.jsp", "/web/resource/borrow.jsp",
    "/web/resource/test.jsp", "/web/resource/consult.jsp", "/web/resource/other.jsp", "/web/resource/link.jsp",
    "/web/activity/study.jsp", "/web/activity/service.jsp", "/web/activity/activity.jsp"].map((path) => ({ path })),
  ...LC_DM("/web/about/team.jsp", ["DM1638120159514", "DM1638120174411", "DM1639551746500", "DM1780468340011"]),
  ...LC_DM("/web/regulations/regulations.jsp", ["DM1637553191335", "DM1637553182150", "DM1641267928283"]),
  ...LC_DM("/web/qa/qa.jsp", ["DM1755504838053", "DM1656298629123", "DM1656297319601", "DM1657091808548",
    "DM1656309266272", "DM1657096030048", "DM1637294131973"]),
];
const LC_PATHS = [...new Set(LC_PAGES.map((p) => p.path))];

/** 財務金融英語碩士學位學程 GMBA 的內容頁（www.gmba.ntpu.edu.tw；使用者 2026-11-03 指定）。 */
const GMBA_CP = (path: string, ids: string[]) => ids.map((cp_id) => ({ path, query: { cp_id } }));
const GMBA_PAGES = [
  ...GMBA_CP("/web/about/about.jsp", [
    "CP1611215157639",
    "CP1611215444351",
    "CP1611215469691",
    "CP1611629613899",
    "CP1613811142149",
    "CP1634875810115",
    "CP1702374777655",
  ]),
  // 同一頁有兩個 cp_id（admission CP1611216155420＝CP1611216119715、curriculum CP1611216058340＝CP1611215788073），只收一個
  ...GMBA_CP("/web/admission/admission.jsp", ["CP1611216119715"]),
  ...GMBA_CP("/web/curriculum/curriculum.jsp", [
    "CP1611215788073",
    "CP1633318293005",
    "CP1634534873402",
    "CP1634626973109",
    "CP1736229674749",
    "CP1736232495226",
  ]),
  { path: "/web/faculty/faculty.jsp" },
  { path: "/web/alumni/alumni_intro.jsp" },
  { path: "/web/resource/resource.jsp" },
  { path: "/web/careers/careers.jsp" },
  { path: "/web/contact/contact.jsp" },
];
const GMBA_PATHS = [...new Set(GMBA_PAGES.map((p) => p.path))];

/** 電子商務研究中心（Google 協作平台 ebrc.gm.ntpu.edu.tw，只有三頁；2026-11-03 指定）。 */
const EBRC_PAGES = [{ path: "/home", title: "電子商務研究中心簡介" }, { path: "/project-definition" }, { path: "/the-team" }];

/**
 * 企業永續發展研究中心（ccs.ntpu.edu.tw；2026-11-03 指定）：靜態頁＋前端讀 /backend/data.json。
 * data.json 另外產生「組織成員名單」頁（team）與最新消息（news）。研究成果頁（academic-papers）的論文清單看起來是範例資料，不收。
 */
const CCS_DATA = "/backend/data.json";
const CCS_PAGES = [
  ..."about/about about/organization about/regulations contact/contact corporate-ai/ai-solutions corporate-ai/corporate-esg corporate-ai/esg-consulting corporate-ai/esg-engagement education/ai-education education/net-zero-certification education/sustainable-net-zero-manager esg-rating/financial-products esg-rating/index-series esg-rating/methodology research/investment-survey research/regional-project research/sustainable-literacy sustainable-finance/economic-activity-guide sustainable-finance/green-securities sustainable-finance/transition-plan"
    .split(" ")
    .map((p) => ({ path: `/pages/${p}.html` })),
  { path: CCS_DATA, title: "組織成員名單" },
];
const CCS_PATHS = CCS_PAGES.map((p) => p.path);

/**
 * 經濟學系 econ.ntpu.edu.tw（Rpage CMS；使用者 2026-11-13 指定，社會科學學院所屬）：主選單的內容頁。
 * 期刊全文、專題討論等外部連結或空殼頁照抓，字數太少的不收。
 */
const ECON_PAGES = [
  106, 105, 112, 118, 95, 107, 108, 110, 111, 94, 119, 121, 124, 129, 130, 304, 113, 115, 117, 182, 298, 120, 305, 98, 122, 123, 125,
  127, 128, 131, 102, 151, 150, 142, 143, 144, 196, 145, 146, 91, 135, 136,
].map((n) => `/p/412-1001-${n}.php`);

// ── 社會科學學院所屬系所（使用者 2026-11-14 指定）──────────────────────────────────

/** 社會學系（sociology.ntpu.edu.tw，Nuxt）：主選單的內容頁（/data/<類型>?cate=、/teacher?cate=、/page/<代碼>）。 */
const SOC_DATA: [number, number[]][] = [
  [1, [1, 2, 3]], [5, [21]], [6, [25]], [15, []], [14, [60, 61, 62, 63, 64, 65]], [20, []], [18, [88, 89]], [17, [86]],
  [24, [105]], [25, [109]], [26, [115]], [27, [121]], [28, [123]], [29, [126]], [30, [132]], [31, [137]], [32, [140]], [33, [144]],
  [21, [96]], [22, [101]], [23, [104]], [10, [43, 156, 44, 45, 150, 155]], [13, [57]],
];
const SOC_PAGES: { path: string; query?: Record<string, string> }[] = [
  ...SOC_DATA.flatMap(([type, cates]) =>
    cates.length ? cates.map((cate) => ({ path: `/data/${type}`, query: { cate: String(cate) } })) : [{ path: `/data/${type}` }],
  ),
  ...[1, 2, 3, 4, 5, 6, 7].map((cate) => ({ path: "/teacher", query: { cate: String(cate) } })),
  { path: "/page/nCCvQttlhMCN" },
];
const SOC_PATHS = [...new Set(SOC_PAGES.map((p) => p.path))];

const moduleCmsPages = (ids: number[], extra: Record<string, string>[] = []) => [
  ...ids.map((id) => ({ option: "module", lang: "cht", task: "showlist", id: String(id) })),
  ...extra,
];
/** 社會工作學系（sw.ntpu.edu.tw；2026-12 官網由 www.sw 改到這裡）：系所介紹、成員、學生事務、招生、系友、系務規章。 */
const SW_PAGES = moduleCmsPages(
  [21, 4679, 3490, 30, 38, 3817, 1236, 96, 98, 97, 3806, 2948, 4037, 5441, 58, 6442, 6443, 763, 6444, 6445],
  [1, 2, 3].map((id) => ({ option: "members", lang: "cht", task: "showlist", id: String(id) })),
);
/** 犯罪學研究所（crm.ntpu.edu.tw）：本所簡介、師資、課程、章程辦法、表格、招生、《臺灣犯罪學》期刊。 */
const CRM_PAGES = moduleCmsPages(
  [1803, 69, 68, 74, 76, 77, 80, 81, 82, 83, 8257, 8258, 8263, 8260, 8261, 8259, 8265, 8264, 86, 2555, 2557, 89, 90, 91, 92, 93],
  [1, 71, 72].map((id) => ({ option: "module", lang: "cht", task: "pageinfo", id: String(id) })),
);

// ── 法律學院（使用者 2026-12-05 指定）──────────────────────────────────────────────

/** 法律學系（www.law.ntpu.edu.tw，Nuxt）：主選單的內容頁。「目標特色」頁沒有內容，不收。 */
const LAW_PAGES: { path: string; query?: Record<string, string> }[] = [
  ...[3, 4, 5, 6, 7, 96].map((cate) => ({ path: "/data/1", query: { cate: String(cate) } })),
  ...[2, 8, 9, 10].map((cate) => ({ path: "/data/2", query: { cate: String(cate) } })),
  ...[6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 26].map((n) => ({ path: `/data/${n}` })),
  { path: "/data/23", query: { cate: "39" } },
  ...[3, 4, 5, 6].map((cate) => ({ path: "/teacher", query: { cate: String(cate) } })),
  { path: "/teacher/16" },
  { path: "/page/2agRGcje0MbD" },
  { path: "/page/JMhSQ99SUN7i" },
  { path: "/history" },
];
const LAW_PATHS = [...new Set(LAW_PAGES.map((p) => p.path))];

// ── 公共事務學院（使用者 2026-12-14 指定）───────────────────────────────────────────

/** 財政學系（finc.ntpu.edu.tw，Nuxt，與法律系同廠商的較新版本）：主選單的內容頁。 */
// 「徵才實習」（/data/15?cate=51）沒有內容且會轉址，不收
const FINC_PAGES: { path: string; query?: Record<string, string> }[] = [
  ...["cMQbZS3bSVgP", "nsddc5MKj6QB", "KWj1DM44d30W"].map((tag) => ({ path: `/target/${tag}` })),
  ...[1, 2].map((cate) => ({ path: "/teacher", query: { cate: String(cate) } })),
  { path: "/page/YrkDhz4gF2Zj" }, // 兼任師資
  { path: "/page/34J8jy1BxLcV" }, // 助教
  ...([[1, 1], [10, 39], [11, 41], [12, 47], [2, 9], [3, 6], [5, 33], [13, 52], [14, 49], [4, 8], [9, 30],
    [6, 19], [6, 21], [6, 22], [6, 23], [6, 24], [7, 25], [7, 26], [7, 55], [7, 56]] as const).map(([type, cate]) => ({
    path: `/data/${type}`,
    query: { cate: String(cate) },
  })),
];
const FINC_PATHS = [...new Set(FINC_PAGES.map((p) => p.path))];
/** 公行系（pa.ntpu.edu.tw）固定介紹頁：中文主選單與英文版。系友資料更新（表單）與論文搜尋不收。 */
const PA_INFO_PAGES = [
  ...["/zh-tw/instruction/prospect", "/instruction/history", "/zh-tw/instruction/history2", "/zh-tw/instruction/goals",
    "/zh-tw/international/dualdegree", "/zh-tw/international/investigate", "/zh-tw/international/exchange", "/zh-tw/international/english",
    "/zh-tw/instruction/logo", "/zh-tw/instruction/contact", "/admissions/intro",
    "/zh-tw/admissions/bachelor/transfer", "/zh-tw/admissions/bachelor/transfer-program",
    "/zh-tw/admissions/bachelor-extension/transfer", "/zh-tw/admissions/bachelor-extension/transfer-program",
    "/zh-tw/student/bachelor/class", "/zh-tw/student/bachelor/map", "/zh-tw/student/bachelor/creditcourse",
    "/zh-tw/student/bachelor-extension/class", "/zh-tw/student/master/map", "/zh-tw/student/in-service/class",
    "/zh-tw/student/in-service/map", "/zh-tw/student/phd/map", "/zh-tw/doctors",
    "/zh-tw/alumni/introduction", "/zh-tw/joinandlist", "/zh-tw/alumni/donation", "/zh-tw/alumnistars", "/zh-tw/alumni/ntpu",
    "/zh-tw/alumniother", "/zh-tw/alumni/foundation/introduction", "/zh-tw/foundationscholarship"],
  ...["/en/history-and-future-prospects", "/en/educational-objectives", "/en/contact-us", "/en/student/bachelor/class",
    "/en/student/master/class", "/en/student/phd/class02"],
].map((path) => ({ path }));

/** 公行系師資分類、法規、各學制檔案下載清單（每頁一筆；下載清單只收第一頁）。 */
const PA_LIST_PAGES: { path: string; query: Record<string, string> }[] = [
  ...[1, 8, 2, 3, 4, 5, 6].map((c) => ({ path: "/teacher", query: { category_id: String(c) } })),
  ...[11, 12, 13].map((c) => ({ path: "/law", query: { category_id: String(c) } })),
  ...([["bachelor", [25, 64]], ["extbachelor", [72, 74, 65]], ["master", [75, 66, 42]], ["insmaster", [67]], ["doctor", [77, 68, 34]]] as const)
    .flatMap(([type, cats]) => cats.map((c) => ({ path: "/download", query: { type, category_id: String(c) } }))),
];
const PA_NEWS_PATHS = [...new Set(PA_LISTS.map((l) => l.path))];

/** 不動產系（www.rebe.ntpu.edu.tw，JSP）固定頁：系所簡介、師資、獎助學金、期刊、系友、下載專區。 */
const REBE_PAGES: { path: string; query?: Record<string, string> }[] = [
  ...["CP1734086532960", "CP1734086508933", "CP1734086493332"].map((cp) => ({ path: "/web/about/about.jsp", query: { lang: "tw", cp_id: cp } })),
  { path: "/web/about/mentor.jsp" },
  { path: "/web/about/contact.jsp" },
  { path: "/web/journal/journal_info.jsp" },
  { path: "/web/journal/journal.jsp" },
  { path: "/web/journal/statement.jsp" },
  ...["CP1734090412597", "CP1734090389727", "CP1734060863026"].map((cp) => ({ path: "/web/alumns/alumns.jsp", query: { cp_id: cp } })),
  ...["DM1644565675121", "DM1735040942693", "DM1644565683233", "DM1675999687891", "DM1644565694696"].map((dm) => ({ path: "/web/download/download.jsp", query: { dm_id: dm } })),
];
const REBE_PATHS = [...new Set(REBE_PAGES.map((p) => p.path))];
const REBE_LIST_PATHS = [...new Set(REBE_LISTS.map((l) => l.path))];

/**
 * 資工系（www.csie.ntpu.edu.tw）固定頁（2026-12-15 查選單）：師資各類別、學術會議，以及各選單下的內文頁。
 * 修業辦法、專題、入學資訊每學年一頁：只收最近三個學年（更早的學年頁面內容相同或已不適用）。
 * 榮譽榜是個別系友的介紹，不收。
 */
const CSIE_PAGES = [
  ...[1, 109, 111, 112, 113, 114, 115, 1155].map((n) => `/pages/${n}`),
  ...[1123, 1124, 62, 63, 65, 66, 149, 1652, 138, 139, 2286, 2170, 2042, 2287, 2168, 2037, 1209, 1210, 1211, 1212, 2312, 2204, 2221,
    469, 471, 154, 1673, 1258, 1899, 1794, 1638, 714, 1175, 2338, 2235, 2116, 85, 1226].map((n) => `/pages_detail/${n}`),
].map((path) => ({ path }));
/**
 * 通訊系（www.ce.ntpu.edu.tw）固定頁：上方選單（系所簡介、師資、招生、實驗室、實習徵才、課程）與左側專區、課務訊息。
 * 多數頁面本身沒有標題（榮譽榜等列表頁連選單上都沒有自己的連結），標題用選單名稱。
 */
const CE_PAGES: { path: string; query: Record<string, string>; title: string }[] = [
  ...([[1, "系所簡介"], [2, "教育目標"], [26, "師資介紹：通訊工程學系"], [28, "師資介紹：行政人員"], [42, "招生資訊"], [5, "實驗室介紹"],
    [7, "實習徵才"], [10, "課程規畫"]] as const).map(([n, title]) => ({ path: "/mods/basic/content_top.php", query: { top: String(n) }, title })),
  ...([[2, "專題製作"], [4, "學分學程／微學程"], [5, "獎學金"], [10, "榮譽榜"], [16, "問與答"]] as const)
    .map(([n, title]) => ({ path: "/mods/basic/content_left.php", query: { left: String(n) }, title })),
  { path: "/mods/basic/news.php", query: { news: "4" }, title: "課務訊息：一貫修讀學碩士學位申請" },
];

/**
 * 電機系（ee.ntpu.edu.tw）固定頁編號（2026-12-30 查選單）。不收只有圖片的頁面（教育目標與核心能力、修課流程、電資院館工程、系徽）、
 * 課程查詢與校友留言表單、外部連結清單，以及沒有內容的分類頁。
 */
const EE_PAGE_IDS = [2040, 4294, 2192, 2197, 2195, 3858, 4173, 4175, 4359, 4311, 3864, 4315, 5251, 3894, 3898,
  2315, 100, 4417, 4848, 4850, 4852, 4854];

/**
 * 都市計劃研究所、自然資源與環境管理研究所（WordPress）的頁面編號：/index.php?rest_route=/wp/v2/pages 列出的已發布頁面，
 * 去掉只當選單分類的空白頁、首頁與尚無內容的頁面（2026-12-14 查）。
 */
const UP_PAGE_IDS = [1797, 3198, 3201, 3207, 3210, 3213, 3216, 3219, 3222, 3137, 3631, 3627, 3636, 3639, 3643, 3646, 3189, 3192, 3195,
  3174, 3177, 3180, 3183, 5841, 3159, 3162, 3165, 3168, 3171, 4105, 3153, 3156, 3861, 4290, 4465, 3928];
const INRM_PAGE_IDS = [50, 52, 55, 57, 59, 61, 63, 74, 76, 238, 244, 247, 251, 267, 1031, 1239, 1447, 1782, 89, 91, 99, 101, 103, 300, 302,
  398, 400, 402, 404, 406, 408, 410, 412, 414, 1133, 1140, 390, 392, 374, 108, 1047, 1049, 1051, 110, 112, 1862, 34, 1481, 1488, 1492, 1536];
const wpPages = (ids: number[]) => ids.map((id) => ({ path: WP_PATH, query: { rest_route: `/wp/v2/pages/${id}`, _fields: "id,title,content,link,modified_gmt" } }));
const WP_QUERY = {
  rest_route: /^\/wp\/v2\/(posts|pages)(\/\d{1,7})?$/,
  per_page: /^100$/,
  offset: /^\d{1,5}$/,
  _fields: /^[a-z_,]{1,60}$/,
};

/** WordPress 研究所：文章（公告）與頁面兩個來源。 */
function wpSources(unit: string, origin: string, site: "up-wp" | "inrm-wp", pageIds: number[]): SourceDefinition[] {
  const common = {
    sourceUnit: unit,
    sourceType: "official_web" as const,
    trustLevel: "official" as const,
    origin,
    allowedPathPrefixes: [WP_PATH],
    entrypoints: [WP_PATH],
    queryRules: { [WP_PATH]: WP_QUERY },
    enabled: true,
    // WordPress REST API 回應 JSON（只接受 JSON，不接受 HTML）
    fetch: { ...HTML_FETCH, methods: ["GET" as const], acceptedContentTypes: ["application/json"] },
    freshness: DAILY,
  };
  return [
    {
      ...common,
      id: `${unit}-announcements`,
      homepageUrl: `${origin}/`,
      newsUrlBase: origin,
      parser: "html-news",
      adapter: { kind: "html-news", site, maxDetailsPerRun: 30, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
      entityType: "announcement",
    },
    {
      ...common,
      id: `${unit}-site-pages`,
      homepageUrl: `${origin}/`,
      newsUrlBase: origin,
      parser: "html-pages",
      adapter: { kind: "html-pages", site: "wp", pages: wpPages(pageIds) },
      entityType: "page",
    },
  ];
}

const FINC_LIST_PATHS = [...new Set(FINC_LISTS.map((l) => l.path).filter((p) => p !== "/news"))];

/** 社科院高齡與社區研究中心簡介（學校「研究中心介紹」頁連到的 PDF；使用者 2026-11-14 指定）。 */
const COSS_PDFS = [{ path: "/uploads/_531a116c2f.pdf", title: "社會科學學院高齡與社區研究中心簡介" }];

/**
 * 全部公告來源的個資過濾模式。使用者 2026-10-03 決定全部放行（官網本來就公開）。
 * 改成 "student-ids" 只擋含學號的名單（掃描約 13 則），"all" 連姓名名單也擋（約 77 則）。
 */
const PERSONAL_DATA_GUARD: PersonalDataGuard = "off";

/**
 * 商學院所屬學系的網站（與商學院同一套 PHP 系統；使用者 2026-10-14 指定加入，比照商學院補齊歷史公告）。
 * 內容頁組別取自各網站首頁選單；沒有分頁的空殼組別、以及金融系與統計系的 page.php?id=1（其實是最新消息列表，
 * 金融系的含內嵌圖片達 15MB）不收。會計系的最新消息沒有內文頁，另由 inline-news 只收列表上看得到的公告。
 */
const COLLEGE_DEPTS: {
  unit: string;
  origin: string;
  /** 網站放在子目錄時的路徑前綴（金融科技中心 /fintech）。 */
  base?: string;
  news:
    | { site: "dba-php" | "coop-php" | "stat-php" | "giib-php" | "dma-php" | "iemba-php" | "fintech-php"; idParam: "id" | "nid" }
    | { inline: "acc" | "lsm"; listIds: string; tareas: string[] };
  pages: "dba" | "coop" | "acc" | "stat" | "lsm" | "giib" | "dma" | "iemba" | "fintech";
  groups: number[];
}[] = [
  { unit: "dba", origin: "https://www.dba.ntpu.edu.tw", news: { site: "dba-php", idParam: "nid" }, pages: "dba", groups: [1, 2, 3, 4, 6, 100, 236, 252, 281, 288] },
  { unit: "coop", origin: "https://coop.ntpu.edu.tw", news: { site: "coop-php", idParam: "id" }, pages: "coop", groups: [4, 5, 6, 97, 150, 158] },
  { unit: "acc", origin: "https://www.acc.ntpu.edu.tw", news: { inline: "acc", listIds: "69", tareas: ["69", "70", "71", "72"] }, pages: "acc", groups: [1, 2, 3, 4, 6, 7, 9, 10, 136, 170] },
  { unit: "stat", origin: "https://www.stat.ntpu.edu.tw", news: { site: "stat-php", idParam: "id" }, pages: "stat", groups: [4, 5, 6, 9, 97, 98, 141, 147, 150, 158, 162, 188, 194] },
  // 2026-10-16 加入（使用者指定）。空殼組與最新消息列表（數位行銷 page 141）不收
  { unit: "lsm", origin: "https://lsm.ntpu.edu.tw", news: { inline: "lsm", listIds: "1", tareas: ["1", "2", "3", "4", "5"] }, pages: "lsm", groups: [1, 2, 3, 5, 32, 33, 34, 35, 60] },
  { unit: "giib", origin: "https://giib.ntpu.edu.tw", news: { site: "giib-php", idParam: "id" }, pages: "giib", groups: [1, 4, 5, 6, 9, 98] },
  { unit: "dma", origin: "https://www.dma.ntpu.edu.tw", news: { site: "dma-php", idParam: "id" }, pages: "dma", groups: [1, 4, 5, 6, 97, 98] },
  // 2026-11-03 加入（使用者指定）。空殼組（IEMBA 2、6、9、10）與最新消息列表（金融科技中心 page 98）不收
  { unit: "iemba", origin: "https://iemba.ntpu.edu.tw", news: { site: "iemba-php", idParam: "id" }, pages: "iemba", groups: [1, 3, 4, 7, 203, 233, 255] },
  {
    unit: "fintech",
    origin: "https://www.aacsb.ntpu.edu.tw",
    base: "/fintech",
    news: { site: "fintech-php", idParam: "id" },
    pages: "fintech",
    groups: [1, 4, 5, 6, 97],
  },
];

function collegeDeptSources(d: (typeof COLLEGE_DEPTS)[number]): SourceDefinition[] {
  const common = { sourceUnit: d.unit, sourceType: "official_web" as const, trustLevel: "official" as const, origin: d.origin, enabled: true, fetch: HTML_FETCH, freshness: DAILY };
  const b = d.base ?? "";
  const news: SourceDefinition =
    "inline" in d.news
      ? {
          ...common,
          id: `${d.unit}-announcements`,
          homepageUrl: `${d.origin}/news.php?id=0&ids=${d.news.listIds}`,
          newsUrlBase: `${d.origin}/news.php`,
          allowedPathPrefixes: ["/news.php", "/r_news.php"],
          entrypoints: ["/news.php", "/r_news.php"],
          queryRules: {
            "/news.php": { id: /^0$/, ids: new RegExp(`^${d.news.listIds}$`) },
            "/r_news.php": { tarea: new RegExp(`^(${d.news.tareas.join("|")})$`) },
          },
          parser: "inline-news",
          adapter: {
            kind: "inline-news",
            site: d.news.inline,
            pages: [
              { path: "/news.php", query: { id: "0", ids: d.news.listIds } },
              ...d.news.tareas.map((tarea) => ({ path: "/r_news.php", query: { tarea } })),
            ],
          },
          entityType: "announcement",
        }
      : {
          ...common,
          id: `${d.unit}-announcements`,
          homepageUrl: `${d.origin}${b}/`,
          newsUrlBase: `${d.origin}${b}/view.php`,
          allowedPathPrefixes: [`${b}/index.php`, `${b}/view.php`],
          entrypoints: [`${b}/index.php`, `${b}/view.php`],
          queryRules: { [`${b}/view.php`]: { [d.news.idParam]: /^[A-Za-z0-9+/]{2,16}={0,2}$/ } },
          fetch: COLLEGE_NEWS_FETCH,
          parser: "html-news",
          adapter: {
            kind: "html-news",
            site: d.news.site,
            maxDetailsPerRun: 60,
            reverifyAfterSeconds: 30 * 86_400,
            personalDataGuard: PERSONAL_DATA_GUARD,
          },
          entityType: "announcement",
        };
  const pages: SourceDefinition = {
    ...common,
    id: `${d.unit}-site-pages`,
    homepageUrl: `${d.origin}${b}/`,
    newsUrlBase: `${d.origin}${b}/page.php`,
    allowedPathPrefixes: [`${b}/page.php`],
    entrypoints: [`${b}/page.php`],
    queryRules: { [`${b}/page.php`]: { id: /^\d{1,3}$/, ids: /^1$/ } },
    parser: "html-pages",
    adapter: { kind: "html-pages", site: d.pages, groups: d.groups },
    entityType: "page",
  };
  return [news, pages];
}


const DAILY = { schedule: "daily", maxStalenessSeconds: 48 * 60 * 60 };

// ── 師資培育中心與校級研究中心（使用者 2026-12-30 指定）────────────────────────────────

/** 師資培育中心 cus-page.php 的 slug：選單頁與文章頁。不收無障礙聲明、隱私權與資安政策。 */
const TEC_SLUGS = [
  1, 107, 2, 44, 45, 46, 92, 47, 93, 49, 50, 60, 51, 52, 53, 54, 66, 82, 94, 97, 100, 103, 104, 105, 106,
  68, 69, 70, 71, 95, 96, 98, 99, 101, 102, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128,
];
/** 頁面本身的標題不足以辨識的，改用選單名稱。 */
const TEC_TITLES: Record<number, string> = { 66: "實習問答" };
const TEC_PAGES = [
  ...TEC_SLUGS.map((n) => ({ path: "/cus-page.php", query: { slug: String(n) }, ...(TEC_TITLES[n] ? { title: TEC_TITLES[n] } : {}) })),
  { path: "/cus-page.php", query: { slug: "contact" } },
  { path: "/member.php" },
  ...[1, 2, 3, 4, 5].map((n) => ({ path: "/download-list.php", query: { page: String(n) }, title: `師資培育中心表單下載（第 ${n} 頁）` })),
];

/** about3-5 的頁面標題誤植為國際租稅金融組，改用選單名稱。 */
const PUBFIN_PAGES = "about1 about2 about3-1 about3-2 about3-3 about3-4 about3-5 about3-6 about4 law member achi course act contact"
  .split(" ")
  .map((p) => ({ path: `/${p}.html`, ...(p === "about3-5" ? { title: "社會安全組" } : {}) }));

/** 財政暨金融研究中心的公告頁。靜態網站，最近一則是 2020 年；網站新增公告時要在這裡登記。 */
const PUBFIN_NEWS = "20141008 20141106 20150422 20150827 20160527 20160616 20161210 20170122-1 20170122-2 20170602-1 20170602 20170912-1 20170912 20170926 20201111"
  .split(" ")
  .map((d) => `/news_${d}.html`);

const AI4X_PAGES = "index objectives positioning organization members services projects facilities roadmap aiservices resources contact"
  .split(" ")
  .map((p) => ({ path: `/zh/${p}.html`, ...(p === "index" ? { title: "跨域人工智慧前瞻研究中心（AI4X）首頁" } : {}) }));

/** 海山學研究中心頁面編號：不收首頁、測試頁、動畫展示與只有連結的選單頁。 */
const HAISHAN_PAGE_IDS = [3343, 3114, 3091, 2279, 2087, 1064, 849, 909, 907, 905, 903, 787, 785, 783, 781, 779, 777, 767, 764, 760, 758, 751, 754];

function centerSources(): SourceDefinition[] {
  const pair = (
    unit: string,
    origin: string,
    common: Pick<SourceDefinition, "homepageUrl" | "newsUrlBase">,
    news: Pick<SourceDefinition, "allowedPathPrefixes" | "entrypoints" | "queryRules" | "pathRules" | "fetch"> & { site: Extract<AdapterConfig, { kind: "html-news" }>["site"] },
    pages: Pick<SourceDefinition, "allowedPathPrefixes" | "entrypoints" | "queryRules" | "pathRules" | "fetch"> & { adapter: Extract<AdapterConfig, { kind: "html-pages" }> },
  ): SourceDefinition[] => {
    const { site, ...newsRules } = news;
    const { adapter, ...pageRules } = pages;
    const base = { sourceUnit: unit, sourceType: "official_web" as const, trustLevel: "official" as const, origin, enabled: true, freshness: DAILY, ...common };
    return [
      {
        ...base,
        ...newsRules,
        id: `${unit}-announcements`,
        parser: "html-news",
        adapter: { kind: "html-news", site, maxDetailsPerRun: 60, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
        entityType: "announcement",
      },
      { ...base, ...pageRules, id: `${unit}-site-pages`, parser: "html-pages", adapter, entityType: "page" },
    ];
  };
  const get: FetchPolicy = { ...HTML_FETCH, methods: ["GET"] };
  const json: FetchPolicy = { ...get, acceptedContentTypes: ["application/json"] };
  const home = (origin: string) => ({ homepageUrl: `${origin}/`, newsUrlBase: origin });
  const paths = (list: { path: string }[]) => [...new Set(list.map((p) => p.path))];

  const tec = "https://tec.ntpu.edu.tw";
  const tecNews = ["/announcement-list.php", "/announcement-detail.php"];
  const cgcss = "https://cgcss.ntpu.edu.tw";
  const pubfin = "https://www.pubfin.ntpu.edu.tw";
  const haishan = "https://haishan.ntpu.edu.tw";
  const wp = { allowedPathPrefixes: [WP_PATH], entrypoints: [WP_PATH], queryRules: { [WP_PATH]: WP_QUERY } };
  const ai4x = "https://ai4x.ntpu.edu.tw";

  return [
    ...pair(
      "tec",
      tec,
      home(tec),
      { site: "tec-php", allowedPathPrefixes: tecNews, entrypoints: tecNews, queryRules: { "/announcement-list.php": { page: /^\d{1,3}$/ }, "/announcement-detail.php": { id: /^\d{1,7}$/ } }, fetch: get },
      {
        allowedPathPrefixes: paths(TEC_PAGES),
        entrypoints: paths(TEC_PAGES),
        queryRules: { "/cus-page.php": { slug: /^(\d{1,4}|contact)$/ }, "/download-list.php": { page: /^\d{1,2}$/ } },
        fetch: get,
        adapter: { kind: "html-pages", site: "tec", pages: TEC_PAGES },
      },
    ),
    ...pair(
      "cgcss",
      cgcss,
      home(cgcss),
      // 公告列表頁含內嵌圖片，約 2.7 MB
      { site: "cgcss-php", allowedPathPrefixes: ["/page.php", "/view.php"], entrypoints: ["/page.php", "/view.php"], queryRules: { "/page.php": { id: /^228$/, ids: /^1$/ }, "/view.php": { id: /^[A-Za-z0-9+/]{2,16}={0,2}$/ } }, fetch: { ...COLLEGE_NEWS_FETCH, methods: ["GET"] } },
      {
        allowedPathPrefixes: ["/page.php"],
        entrypoints: ["/page.php"],
        queryRules: { "/page.php": { id: /^\d{1,3}$/, ids: /^1$/ } },
        fetch: get,
        adapter: { kind: "html-pages", site: "cgcss", groups: [1, 97, 232, 233, 236, 250, 269] },
      },
    ),
    ...pair(
      "pubfin",
      pubfin,
      home(pubfin),
      { site: "pubfin-html", allowedPathPrefixes: ["/news.html", "/event.html", ...PUBFIN_NEWS], entrypoints: ["/news.html", "/event.html", ...PUBFIN_NEWS], fetch: get },
      { allowedPathPrefixes: paths(PUBFIN_PAGES), entrypoints: paths(PUBFIN_PAGES), fetch: get, adapter: { kind: "html-pages", site: "pubfin", pages: PUBFIN_PAGES } },
    ),
    ...pair(
      "haishan",
      haishan,
      home(haishan),
      // 舊版 WordPress 不支援 _fields，文章列表一頁約 2.3 MB
      { site: "haishan-wp", ...wp, fetch: { ...json, maxResponseBytes: 8 * 1024 * 1024 } },
      { ...wp, fetch: json, adapter: { kind: "html-pages", site: "wp", pages: wpPages(HAISHAN_PAGE_IDS) } },
    ),
    ...pair(
      "ai4x",
      ai4x,
      home(ai4x),
      { site: "ai4x-html", allowedPathPrefixes: ["/assets/data/news.zh.json", "/zh/news/"], entrypoints: ["/assets/data/news.zh.json"], pathRules: [/^\/zh\/news\/[a-z0-9-]{1,120}\.html$/], fetch: { ...get, acceptedContentTypes: ["text/html", "application/json"] } },
      { allowedPathPrefixes: paths(AI4X_PAGES), entrypoints: paths(AI4X_PAGES), fetch: get, adapter: { kind: "html-pages", site: "ai4x", pages: AI4X_PAGES } },
    ),
  ];
}

// ── 雙語化學習辦公室、校務研究辦公室、推廣教育組（使用者 2027-01-02 指定）──────────────────────

const BEO_PAGES = [
  { path: "/web/about/about.jsp", query: { cp_id: "CP1643353403200" } },
  { path: "/web/about/administration.jsp" },
  { path: "/web/about/contact.jsp" },
  ...Object.entries({ DM1644565683233: "教師相關", DM1644565675121: "學生相關", DM1644565694696: "其他", DM1675999687891: "表單" }).map(([id, name]) => ({
    path: "/web/download/download.jsp",
    query: { dm_id: id },
    title: `雙語化學習辦公室下載專區：${name}`,
  })),
  ...Object.entries({ DM1644565487842: "校內連結", DM1644565487843: "校外連結" }).map(([id, name]) => ({
    path: "/web/link/link.jsp",
    query: { dm_id: id },
    title: `雙語化學習辦公室相關網站：${name}`,
  })),
];

/** 成果分享的內文頁只有照片，只收列表頁；rules_detail 是相關法規頁列出的全部 5 則。 */
const IR_PAGES = [
  ...["about", "rules", "share", "link"].map((p) => ({ path: `/${p}.php` })),
  ...["734", "733", "714", "437", "435"].map((id) => ({ path: "/rules_detail.php", query: { id } })),
];

function officeSources(): SourceDefinition[] {
  const get: FetchPolicy = { ...HTML_FETCH, methods: ["GET"] };
  const base = { sourceType: "official_web" as const, trustLevel: "official" as const, enabled: true, fetch: get, freshness: DAILY };
  const news = (site: "beo-jsp" | "ir-php") => ({
    parser: "html-news" as const,
    entityType: "announcement" as const,
    adapter: { kind: "html-news" as const, site, maxDetailsPerRun: 60, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
  });
  const paths = (list: { path: string }[]) => [...new Set(list.map((p) => p.path))];
  const beo = { ...base, sourceUnit: "beo", origin: "https://beo.ntpu.edu.tw", newsUrlBase: "https://beo.ntpu.edu.tw" };
  const ir = { ...base, sourceUnit: "ir", origin: "https://www.ir.ntpu.edu.tw", newsUrlBase: "https://www.ir.ntpu.edu.tw" };
  const beoNews = [...BEO_LIST_PATHS, ...Object.keys(BEO_DETAIL_RULES)];
  const irNews = ["/news.php", "/news_detail.php"];
  return [
    {
      ...beo,
      ...news("beo-jsp"),
      id: "beo-announcements",
      homepageUrl: `${beo.origin}/web/news/news.jsp`,
      allowedPathPrefixes: beoNews,
      entrypoints: beoNews,
      queryRules: {
        ...Object.fromEntries(BEO_LIST_PATHS.map((p) => [p, { dm_id: /^DM\d{13}$/, npage: /^[1-9]\d{0,2}$/ }])),
        ...BEO_DETAIL_RULES,
      },
    },
    {
      ...beo,
      id: "beo-site-pages",
      homepageUrl: `${beo.origin}/home.jsp?lang=tw`,
      allowedPathPrefixes: paths(BEO_PAGES),
      entrypoints: paths(BEO_PAGES),
      queryRules: { "/web/about/about.jsp": { cp_id: /^CP\d{13}$/ }, "/web/download/download.jsp": { dm_id: /^DM\d{13}$/ }, "/web/link/link.jsp": { dm_id: /^DM\d{13}$/ } },
      parser: "html-pages",
      adapter: { kind: "html-pages", site: "beo", pages: BEO_PAGES },
      entityType: "page",
    },
    {
      ...ir,
      ...news("ir-php"),
      id: "ir-announcements",
      homepageUrl: `${ir.origin}/news.php`,
      allowedPathPrefixes: irNews,
      entrypoints: irNews,
      queryRules: { "/news_detail.php": { id: /^\d{1,7}$/ } },
    },
    {
      ...ir,
      id: "ir-site-pages",
      homepageUrl: `${ir.origin}/`,
      allowedPathPrefixes: paths(IR_PAGES),
      entrypoints: paths(IR_PAGES),
      queryRules: { "/rules_detail.php": { id: /^\d{1,7}$/ } },
      parser: "html-pages",
      adapter: { kind: "html-pages", site: "ir", pages: IR_PAGES },
      entityType: "page",
    },
    {
      // 推廣教育組隸屬進修暨推廣部，併入該單位。課程頁沒有刊登日期，收為內容頁；課程下架後依消失規則停止提供。
      ...base,
      id: "dce-site-pages",
      sourceUnit: "eec",
      origin: "https://dce.ntpu.edu.tw",
      homepageUrl: "https://dce.ntpu.edu.tw/",
      newsUrlBase: "https://dce.ntpu.edu.tw",
      allowedPathPrefixes: ["/page.php", "/list.php"],
      entrypoints: ["/page.php", "/list.php"],
      queryRules: { "/page.php": { id: /^[1-6]$/, ids: /^1$/ }, "/list.php": { p: /^\d{1,6}$/ } },
      parser: "html-pages",
      adapter: { kind: "html-pages", site: "dce", groups: [1, 2, 4, 5, 6, 3], courseGroup: 3, titlePrefix: "推廣教育組－" },
      entityType: "page",
    },
  ];
}

function moduleCmsSources(unit: string, origin: string, site: "sw-module" | "crm-module", pages: Record<string, string>[], maxAgeDays?: number): SourceDefinition[] {
  const common = { sourceUnit: unit, sourceType: "official_web" as const, trustLevel: "official" as const, origin, enabled: true, fetch: { ...HTML_FETCH, methods: ["GET" as const] }, freshness: DAILY };
  return [
    {
      ...common,
      id: `${unit}-announcements`,
      homepageUrl: `${origin}/index.php?temp=news&lang=cht`,
      newsUrlBase: `${origin}/index.php`,
      allowedPathPrefixes: ["/index.php"],
      entrypoints: ["/index.php"],
      queryRules: { "/index.php": MODULE_CMS_QUERY },
      parser: "html-news",
      adapter: { kind: "html-news", site, maxDetailsPerRun: 60, maxAgeDays, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
      entityType: "announcement",
    },
    {
      ...common,
      id: `${unit}-site-pages`,
      homepageUrl: `${origin}/`,
      newsUrlBase: `${origin}/index.php`,
      allowedPathPrefixes: ["/index.php"],
      entrypoints: ["/index.php"],
      queryRules: { "/index.php": MODULE_CMS_QUERY },
      parser: "html-pages",
      adapter: { kind: "html-pages", site: "module-cms", pages },
      entityType: "page",
    },
  ];
}



/** 人工整理檔：從 R2 manual/ 讀取，不連網站（見 manual-inbox.ts）。 */
const MANUAL_FETCH: FetchPolicy = {
  methods: ["GET"],
  timeoutMs: 15_000,
  maxResponseBytes: 5 * 1024 * 1024,
  acceptedContentTypes: ["text/markdown", "text/plain", "application/json"],
  userAgent: USER_AGENT,
  followRedirects: false,
  maxRedirects: 0,
  minIntervalMs: 0,
};

const REPO_TREE = "https://github.com/aintpu/ntpu-ai-assistant/tree/main/crawler_data";
const REPO_BLOB = "https://github.com/aintpu/ntpu-ai-assistant/blob/main/crawler_data";
/** upload-manual 由兩份法規彙整 xlsx 轉出的 JSON。 */
const REGULATION_CATALOG = "derived/regulation-catalog.json";

/** 有法規全文檔的處室：處室代碼、全文檔、彙整表上的處室名稱。 */
const REGULATION_FULL_TEXT: { unit: string; file: string; owners: string[] }[] = [
  { unit: "oaa", file: "crawler_data/oaa_regulations.md", owners: ["教務處"] },
  { unit: "osa", file: "crawler_data/osa_regulations.md", owners: ["學生事務處"] },
  { unit: "op", file: "crawler_data/hr_regulations.md", owners: ["人事室"] },
  { unit: "oga", file: "crawler_data/oga_regulations.md", owners: ["總務處"] },
  { unit: "cge", file: "crawler_data/ge_regulations_extra.md", owners: ["通識教育中心"] },
];

/**
 * 各處室常見問答檔 → 處室代碼。
 * 2026-10-15 使用者要求移除網路爬蟲轉成的 FAQ（13 個單位整份、研發處 175 題），只留研發處提供的 19 題與總務處、人事室的整理檔；
 * 移除的紀錄依一般規則標記為已移除，D1 的版本紀錄保留。
 */
const FAQ_FILES: { file: string; unit: string }[] = [
  { file: "crawler_data/ord_faq.md", unit: "ord" },
  { file: "crawler_data/hr_content.md", unit: "op" },
  { file: "crawler_data/oga_content.md", unit: "oga" },
];

/** 法規彙整表上沒有全文檔的單位對應的處室代碼（見 adapters/manual.ts 的 OWNER_UNITS）。 */
const CATALOG_UNITS = ["os", "ord", "oia", "library", "ope", "oa", "cic", "eec", "alumni", "edusp", "lc", "academic"];

function manualBase(id: string, unit: string, homepage: string) {
  return {
    id,
    sourceUnit: unit,
    sourceType: "manual_verified" as const,
    trustLevel: "verified" as const,
    homepageUrl: homepage,
    newsUrlBase: REPO_BLOB,
    origin: "https://github.com",
    allowedPathPrefixes: [] as string[],
    enabled: true,
    fetch: MANUAL_FETCH,
    freshness: DAILY,
  };
}

const MANUAL_SOURCES: SourceDefinition[] = [
  ...REGULATION_FULL_TEXT.map(
    ({ unit, file, owners }): SourceDefinition => ({
      ...manualBase(`${unit}-regulations`, unit, `${REPO_BLOB}/${file.split("/")[1]}`),
      entrypoints: [REGULATION_CATALOG, file],
      parser: "manual-regulations",
      adapter: { kind: "manual-regulations", fullTextFile: file, catalogFile: REGULATION_CATALOG, catalogOwners: owners },
      entityType: "regulation",
    }),
  ),
  {
    ...manualBase("regulation-catalog", "regulations", REPO_TREE),
    entrypoints: [REGULATION_CATALOG],
    parser: "manual-regulation-catalog",
    adapter: {
      kind: "manual-regulation-catalog",
      catalogFile: REGULATION_CATALOG,
      excludeOwners: REGULATION_FULL_TEXT.flatMap((r) => r.owners),
    },
    entityType: "regulation",
    recordUnits: CATALOG_UNITS,
  },
  {
    ...manualBase("office-faqs", "faq", REPO_TREE),
    entrypoints: FAQ_FILES.map((f) => f.file),
    parser: "manual-faq",
    adapter: { kind: "manual-faq", files: FAQ_FILES },
    entityType: "faq",
    recordUnits: [...new Set(FAQ_FILES.map((f) => f.unit))],
  },
];

/** 處室代碼 → 中文名稱（MCP 工具說明與回應使用）。 */
export const UNIT_NAMES: Record<string, string> = {
  attachments: "公告附件（各處室）",
  ord: "研究發展處",
  oga: "總務處",
  osa: "學生事務處",
  oaa: "教務處",
  oa: "主計室",
  cic: "資訊中心",
  oia: "國際事務處",
  eec: "進修暨推廣部",
  alumni: "校友服務中心",
  edusp: "高教深耕計畫辦公室",
  os: "秘書室",
  sustainable: "永續發展辦公室",
  ope: "體育室",
  cge: "通識教育中心",
  op: "人事室",
  library: "圖書館",
  lc: "語言中心",
  president: "校長室",
  "vice-president-academic": "學術副校長室",
  "vice-president-administration": "行政副校長室",
  "vice-president-financial": "財務暨永續發展副校長室",
  academic: "學術單位（學院、研究中心等）",
  regulations: "全校法規彙編",
  faq: "各處室常見問答",
  officials: "現任主管（各單位主管介紹頁）",
  business: "商學院",
  mis: "資訊管理研究所",
  dba: "企業管理學系",
  coop: "金融與合作經營學系",
  acc: "會計學系",
  stat: "統計學系",
  lsm: "休閒運動管理學系",
  giib: "國際企業研究所",
  dma: "數位行銷進修學士學位學程",
  iemba: "國際財務金融碩士在職專班 IEMBA",
  gmba: "財務金融英語碩士學位學程 GMBA",
  fintech: "金融科技暨綠色金融研究中心",
  ebrc: "電子商務研究中心",
  ccs: "企業永續發展研究中心",
  econ: "經濟學系",
  sociology: "社會學系",
  sw: "社會工作學系",
  crm: "犯罪學研究所",
  "social-sciences": "社會科學學院",
  law: "法律學院",
  lawdept: "法律學系",
  "public-affairs": "公共事務學院",
  pa: "公共行政暨政策學系",
  rebe: "不動產與城鄉環境學系",
  up: "都市計劃研究所",
  inrm: "自然資源與環境管理研究所",
  finc: "財政學系",
  "computer-science": "電機資訊學院",
  humanities: "人文學院",
  cl: "中國文學系",
  history: "歷史學系",
  dafl: "應用外語學系",
  fach: "民俗藝術與文化資產研究所",
  icsi: "永續創新國際學院",
  ipug: "城市治理英語碩士學位學程",
  aiam: "人工智慧應用與管理英語碩士學位學程",
  ssdm: "智慧永續發展與管理英語學士學位學程",
  itcsl: "創新華語文教學學士學位學程",
  clc: "華語中心",
  csie: "資訊工程學系",
  ce: "通訊工程學系",
  ee: "電機工程學系",
  tec: "師資培育中心",
  cgcss: "全球變遷與永續科學研究中心",
  pubfin: "財政暨金融研究中心",
  haishan: "海山學研究中心",
  ai4x: "跨域人工智慧前瞻研究中心",
  beo: "雙語化學習辦公室",
  ir: "校務研究辦公室",
};

/**
 * 在 new.ntpu.edu.tw 有公告的處室（2026-10-03 依官網前端設定與學校 API 實際筆數確認）。
 * siteKey 是學校 Strapi 的 sitesApproved 值。
 */
const STRAPI_ANNOUNCEMENT_UNITS: { unit: string; siteKey: string; newsUrlBase?: string }[] = [
  { unit: "ord", siteKey: "ord_ntpu" },
  { unit: "oga", siteKey: "oga_ntpu" },
  { unit: "osa", siteKey: "osa_ntpu" },
  { unit: "oaa", siteKey: "oaa_ntpu" },
  { unit: "oa", siteKey: "oa_ntpu" },
  { unit: "cic", siteKey: "cic_ntpu" },
  { unit: "oia", siteKey: "oia_ntpu" },
  { unit: "eec", siteKey: "eec_ntpu" },
  { unit: "alumni", siteKey: "alumni_ntpu" },
  { unit: "edusp", siteKey: "edusp_ntpu" },
  { unit: "os", siteKey: "os_ntpu" },
  // 永續辦公室的公告顯示在自己的網站（new.ntpu.edu.tw/sustainable/news 會顯示「找不到」），2026-10-03 確認。
  { unit: "sustainable", siteKey: "sustainable_ntpu", newsUrlBase: "https://esdg.ntpu.edu.tw/news" },
  { unit: "ope", siteKey: "ope_ntpu" },
  { unit: "cge", siteKey: "cge_ntpu" },
  { unit: "op", siteKey: "op_ntpu" },
  // 2026-11-13 加入（使用者指定）：社會科學學院。site key 用底線、網址路徑用連字號
  { unit: "social-sciences", siteKey: "social_sciences_ntpu" },
  // 2026-12-05 加入（使用者指定）：法律學院
  { unit: "law", siteKey: "law_ntpu" },
  // 2026-12-14 加入（使用者指定）：公共事務學院
  { unit: "public-affairs", siteKey: "public_affairs_ntpu" },
  // 2026-12-15 加入（使用者指定）：電機資訊學院
  { unit: "computer-science", siteKey: "computer_science_ntpu" },
  { unit: "humanities", siteKey: "humanities_ntpu" },
];

/**
 * 只有固定介紹頁、沒有公告的單位（2026-10-03 確認公告數為 0）。
 * 頁面路徑即 new.ntpu.edu.tw 上的網址；已標 (deprecated) 的舊頁面不收錄。
 */
const PAGE_UNITS: { unit: string; pagePaths: string[] }[] = [
  { unit: "president", pagePaths: ["/president", "/educational-philosophy"] },
  { unit: "vice-president-academic", pagePaths: ["/vice-president-academic"] },
  { unit: "vice-president-administration", pagePaths: ["/vice-president-administration"] },
  { unit: "vice-president-financial", pagePaths: ["/vice-president-financial"] },
];

/**
 * 處室官網（new.ntpu.edu.tw）整站的內容頁：組別介紹、業務說明、各專區等。
 * 2026-10-06 盤點學校 API：17 個前綴約 520 頁，其中約 430 頁有實質內容；少於 50 字的空殼頁不收錄。
 * /admission/ 是教務處的招生資訊頁，/oia2/ 是國際處的第二個站台。
 */
const SITE_PAGE_PREFIXES: { id: string; unit: string; prefix: string }[] = [
  { id: "oaa", unit: "oaa", prefix: "/oaa/" },
  { id: "admission", unit: "oaa", prefix: "/admission/" },
  { id: "osa", unit: "osa", prefix: "/osa/" },
  { id: "op", unit: "op", prefix: "/op/" },
  { id: "oga", unit: "oga", prefix: "/oga/" },
  { id: "ord", unit: "ord", prefix: "/ord/" },
  { id: "oa", unit: "oa", prefix: "/oa/" },
  { id: "cic", unit: "cic", prefix: "/cic/" },
  { id: "oia", unit: "oia", prefix: "/oia/" },
  { id: "oia2", unit: "oia", prefix: "/oia2/" },
  { id: "eec", unit: "eec", prefix: "/eec/" },
  { id: "alumni", unit: "alumni", prefix: "/alumni/" },
  { id: "edusp", unit: "edusp", prefix: "/edusp/" },
  { id: "os", unit: "os", prefix: "/os/" },
  { id: "sustainable", unit: "sustainable", prefix: "/sustainable/" },
  { id: "ope", unit: "ope", prefix: "/ope/" },
  { id: "cge", unit: "cge", prefix: "/cge/" },
  { id: "library", unit: "library", prefix: "/library/" },
  // 含臺灣發展研究中心（/social-sciences/taiwan-development/）與國際博士學程 ISEPS（/social-sciences/iseps/）
  { id: "social-sciences", unit: "social-sciences", prefix: "/social-sciences/" },
  // 含講座教授、名譽教授、財經法研究中心（/law/cplaw）等子頁
  { id: "law", unit: "law", prefix: "/law/" },
  // 含民意與選舉研究中心（/public-affairs/public-opinion）
  { id: "public-affairs", unit: "public-affairs", prefix: "/public-affairs/" },
  // 含人工智慧與資通訊技術研究中心（/computer-science/catr）、產業碩士專班（/computer-science/imaster）、博士班（/computer-science/dctorate）
  { id: "computer-science", unit: "computer-science", prefix: "/computer-science/" },
  { id: "humanities", unit: "humanities", prefix: "/humanities/" },
];

/** 公告附件檔案（cms-carrier.ntpu.edu.tw/uploads/）：每個請求間隔 0.5 秒，單檔上限 15 MB。 */
const ATTACHMENT_FETCH: FetchPolicy = {
  methods: ["GET"],
  timeoutMs: 30_000,
  maxResponseBytes: 15 * 1024 * 1024,
  acceptedContentTypes: [
    "application/pdf",
    "application/vnd.oasis.opendocument.text",
    "application/vnd.oasis.opendocument.spreadsheet",
    "application/vnd.oasis.opendocument.presentation",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "image/jpeg",
    "image/png",
    // 部分檔案伺服器以通用二進位類型回應；實際格式依副檔名判斷、解析失敗只留檔名與連結
    "application/octet-stream",
    "binary/octet-stream",
  ],
  userAgent: USER_AGENT,
  followRedirects: false,
  maxRedirects: 0,
  minIntervalMs: 500,
};

/**
 * 學校官網各處室的檔案庫（表單、法規、會議紀錄、統計等；strapi documents）。
 * 使用者 2026-10-15 指定這些處室（取代移除的爬蟲轉 FAQ 裡出自「表單下載」「法規」等頁面的內容）。
 */
const DOCUMENT_SITES: { unit: string; site: string; siteKey?: string }[] = [
  { unit: "ord", site: "ord" }, { unit: "osa", site: "osa" }, { unit: "oaa", site: "oaa" }, { unit: "oga", site: "oga" },
  { unit: "oa", site: "oa" }, { unit: "cic", site: "cic" }, { unit: "oia", site: "oia" }, { unit: "eec", site: "eec" },
  { unit: "alumni", site: "alumni" }, { unit: "edusp", site: "edusp" }, { unit: "os", site: "os" }, { unit: "op", site: "op" },
  // 2026-10-15 補上體育室、通識教育中心
  { unit: "ope", site: "ope" }, { unit: "cge", site: "cge" },
  // 學校官網上的商學院、圖書館、永續辦公室檔案庫（各自網站之外另放的檔案）
  { unit: "business", site: "business" }, { unit: "library", site: "library" }, { unit: "sustainable", site: "sustainable" },
  { unit: "social-sciences", site: "social-sciences", siteKey: "social_sciences_ntpu" },
  { unit: "law", site: "law" },
  { unit: "public-affairs", site: "public-affairs", siteKey: "public_affairs_ntpu" },
  { unit: "computer-science", site: "computer-science", siteKey: "computer_science_ntpu" },
  { unit: "humanities", site: "humanities", siteKey: "humanities_ntpu" },
];

const strapiOrigin = {
  origin: "https://api-carrier.ntpu.edu.tw",
  allowedPathPrefixes: ["/strapi"],
  entrypoints: ["/strapi"],
};

/**
 * 所有允許抓取的來源都在這裡宣告（規格 06 §6）。新增來源前需確認資料擁有者、
 * 是否公開、是否需要登入；需要 gm 登入的頁面不得加入。
 */
const WEB_SOURCES: SourceDefinition[] = [
  ...STRAPI_ANNOUNCEMENT_UNITS.map(({ unit, siteKey, newsUrlBase }): SourceDefinition => {
    const base = newsUrlBase ?? `https://new.ntpu.edu.tw/${unit}/news`;
    return {
      id: `${unit}-announcements`,
      sourceUnit: unit,
      sourceType: "official_api",
      trustLevel: "official",
      homepageUrl: base,
      newsUrlBase: base,
      ...strapiOrigin,
      parser: "strapi-publications",
      adapter: { kind: "strapi-publications", siteKey, personalDataGuard: PERSONAL_DATA_GUARD },
      entityType: "announcement",
      enabled: true,
      fetch: STRAPI_FETCH,
      freshness: DAILY,
    };
  }),
  ...PAGE_UNITS.map(
    ({ unit, pagePaths }): SourceDefinition => ({
      id: `${unit}-pages`,
      sourceUnit: unit,
      sourceType: "official_api",
      trustLevel: "official",
      homepageUrl: `https://new.ntpu.edu.tw/${unit}`,
      newsUrlBase: `https://new.ntpu.edu.tw/${unit}`,
      ...strapiOrigin,
      parser: "strapi-sections",
      adapter: { kind: "strapi-sections", pagePaths },
      entityType: "page",
      enabled: true,
      fetch: STRAPI_FETCH,
      freshness: DAILY,
    }),
  ),
  ...DOCUMENT_SITES.map(
    ({ unit, site, siteKey }): SourceDefinition => ({
      id: `${unit}-documents`,
      sourceUnit: unit,
      sourceType: "official_api",
      trustLevel: "official",
      homepageUrl: `https://new.ntpu.edu.tw/${site}`,
      newsUrlBase: `https://new.ntpu.edu.tw/${site}`,
      ...strapiOrigin,
      parser: "strapi-documents",
      adapter: { kind: "strapi-documents", siteKey: siteKey ?? `${site}_ntpu`, sitePath: site },
      entityType: "page",
      enabled: true,
      fetch: STRAPI_FETCH,
      freshness: DAILY,
    }),
  ),
  ...SITE_PAGE_PREFIXES.map(
    ({ id, unit, prefix }): SourceDefinition => ({
      id: `${id}-site-pages`,
      sourceUnit: unit,
      sourceType: "official_api",
      trustLevel: "official",
      homepageUrl: `https://new.ntpu.edu.tw${prefix.replace(/\/$/, "")}`,
      newsUrlBase: `https://new.ntpu.edu.tw${prefix.replace(/\/$/, "")}`,
      ...strapiOrigin,
      parser: "strapi-sections",
      adapter: { kind: "strapi-sections", pathPrefix: prefix },
      entityType: "page",
      enabled: true,
      fetch: STRAPI_FETCH,
      freshness: DAILY,
    }),
  ),
  {
    // 現任主管（老師建議 二-1）：姓名、職務、任期與官方英文姓名來自人工核對的對照表，
    // 每次執行都重新抓主管介紹頁確認姓名仍在頁面上；不在了就不再提供，需要人工重新核對。
    id: "current-officials",
    sourceUnit: "officials",
    sourceType: "official_api",
    trustLevel: "official",
    homepageUrl: "https://new.ntpu.edu.tw",
    newsUrlBase: "https://new.ntpu.edu.tw",
    ...strapiOrigin,
    parser: "strapi-officials",
    adapter: { kind: "strapi-officials" },
    entityType: "official",
    recordUnits: [...new Set(OFFICIALS.map((o) => o.unit))],
    enabled: true,
    fetch: STRAPI_FETCH,
    freshness: DAILY,
  },
  {
    // 公告附件的內容（PDF、ODF、DOCX 抽文字；圖片以 Workers AI 看圖模型辨識）。
    // 附件清單來自已收錄的公告，每次處理一小批；含個人資料的附件只記入隔離區，內容不公開。
    id: "announcement-attachments",
    sourceUnit: "attachments",
    sourceType: "official_document",
    trustLevel: "official",
    homepageUrl: "https://new.ntpu.edu.tw",
    newsUrlBase: "https://cms-carrier.ntpu.edu.tw/uploads",
    origin: `https://${ATTACHMENT_HOST}`,
    allowedPathPrefixes: ["/uploads"],
    entrypoints: ["/uploads"],
    pathRules: [ATTACHMENT_PATH],
    parser: "attachments",
    adapter: {
      kind: "attachments",
      maxPerRun: 40,
      maxOcrPerRun: 15,
      // Worker 記憶體上限 128 MB；2026-12-30 實測掃描 PDF 取 1 頁 69 MB、2 頁 101 MB、3 頁 126 MB（使用者同意壓低）
      maxScannedPerRun: 1,
      maxOcrPagesPerPdf: 2,
      ocrModel: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    },
    entityType: "attachment",
    recordUnits: [...STRAPI_ANNOUNCEMENT_UNITS.map((u) => u.unit), "library", "lc"],
    enabled: true,
    fetch: ATTACHMENT_FETCH,
    freshness: DAILY,
  },
  {
    // 圖書館真正的官網（new.ntpu.edu.tw/library 幾乎是空頁）。最新消息約 51 則。
    id: "library-announcements",
    sourceUnit: "library",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://library.ntpu.edu.tw/multiplehtml/3c152b26c59f4dba96939df64e2edd2f",
    newsUrlBase: "https://library.ntpu.edu.tw/singlehtml/3c152b26c59f4dba96939df64e2edd2f",
    origin: "https://library.ntpu.edu.tw",
    allowedPathPrefixes: [
      "/multiplehtml/3c152b26c59f4dba96939df64e2edd2f",
      "/singlehtml/3c152b26c59f4dba96939df64e2edd2f",
    ],
    entrypoints: [
      "/multiplehtml/3c152b26c59f4dba96939df64e2edd2f",
      "/singlehtml/3c152b26c59f4dba96939df64e2edd2f",
    ],
    queryRules: { "/singlehtml/3c152b26c59f4dba96939df64e2edd2f": { cntId: /^[0-9a-f]{32}$/ } },
    parser: "html-news",
    adapter: {
      kind: "html-news",
      site: "library-ewpt",
      maxDetailsPerRun: 60,
      reverifyAfterSeconds: 7 * 86_400,
      personalDataGuard: PERSONAL_DATA_GUARD,
    },
    entityType: "announcement",
    enabled: true,
    fetch: HTML_FETCH,
    freshness: DAILY,
  },
  {
    // 商學院自己的網站（www.aacsb.ntpu.edu.tw；new.ntpu.edu.tw/business 幾乎沒有內容、也沒有公告）。
    // 使用者 2026-10-13 指定加入，並選擇補齊歷史公告：每次最多抓 60 則未收錄的編號（約 2,300 則，約一天補齊）。
    id: "business-announcements",
    sourceUnit: "business",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.aacsb.ntpu.edu.tw/news.php?id=0&ids=17",
    newsUrlBase: "https://www.aacsb.ntpu.edu.tw/view.php",
    origin: "https://www.aacsb.ntpu.edu.tw",
    allowedPathPrefixes: ["/news.php", "/view.php"],
    entrypoints: ["/news.php", "/view.php"],
    queryRules: {
      "/news.php": { id: /^0$/, ids: /^17$/ },
      "/view.php": { id: /^[A-Za-z0-9+/]{2,12}={0,2}$/ },
    },
    parser: "html-news",
    adapter: {
      kind: "html-news",
      site: "aacsb-php",
      maxDetailsPerRun: 60,
      // 已收錄的公告很少修改；30 天才重新驗證一次，避免每週重抓兩千多則
      reverifyAfterSeconds: 30 * 86_400,
      personalDataGuard: PERSONAL_DATA_GUARD,
    },
    entityType: "announcement",
    enabled: true,
    fetch: HTML_FETCH,
    freshness: DAILY,
  },
  {
    // 商學院網站的內容頁（關於本院、單位介紹、師資、學生專區、研究、國際、企業關係、榮耀、捐款、USR）。
    id: "business-site-pages",
    sourceUnit: "business",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.aacsb.ntpu.edu.tw/",
    newsUrlBase: "https://www.aacsb.ntpu.edu.tw/page.php",
    origin: "https://www.aacsb.ntpu.edu.tw",
    allowedPathPrefixes: ["/page.php"],
    entrypoints: ["/page.php"],
    queryRules: { "/page.php": { id: /^\d{1,3}$/, ids: /^1$/ } },
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "aacsb", groups: [1, 2, 3, 4, 5, 6, 7, 9, 10, 132] },
    entityType: "page",
    enabled: true,
    fetch: HTML_FETCH,
    freshness: DAILY,
  },
  ...COLLEGE_DEPTS.flatMap(collegeDeptSources),
  {
    // 語言中心網站的內容頁（課程、檢定、免修、法規、表單等）
    id: "lc-site-pages",
    sourceUnit: "lc",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://lc.ntpu.edu.tw/home.jsp?lang=tw",
    newsUrlBase: "https://lc.ntpu.edu.tw",
    origin: "https://lc.ntpu.edu.tw",
    allowedPathPrefixes: LC_PATHS,
    entrypoints: LC_PATHS,
    queryRules: Object.fromEntries(
      ["/web/about/team.jsp", "/web/regulations/regulations.jsp", "/web/qa/qa.jsp"].map((p) => [p, { dm_id: /^DM\d{10,16}$/ }]),
    ),
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "lc", pages: LC_PAGES },
    entityType: "page",
    enabled: true,
    fetch: HTML_FETCH,
    freshness: DAILY,
  },
  {
    // 圖書館網站的內容頁（借閱規則、開放時間、空間設備、館際合作等）
    id: "library-web-pages",
    sourceUnit: "library",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://library.ntpu.edu.tw/",
    newsUrlBase: "https://library.ntpu.edu.tw",
    origin: "https://library.ntpu.edu.tw",
    allowedPathPrefixes: LIBRARY_ENTRYPOINTS,
    entrypoints: LIBRARY_ENTRYPOINTS,
    queryRules: Object.fromEntries(LIBRARY_LISTS.map((svc) => [`/singlehtml/${svc}`, { cntId: /^[0-9a-f]{8,32}$/ }])),
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "library", pages: LIBRARY_PAGES, lists: LIBRARY_LISTS },
    entityType: "page",
    enabled: true,
    fetch: HTML_FETCH,
    freshness: DAILY,
  },
  {
    // 資訊管理研究所網站（www.mis.ntpu.edu.tw，WordPress；使用者 2026-10-13 指定加入）。
    // 文章列表用 wp-sitemap（REST API 需要登入）；約 224 則，每次最多抓 60 則內文。
    id: "mis-announcements",
    sourceUnit: "mis",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.mis.ntpu.edu.tw/latestnews/",
    newsUrlBase: "https://www.mis.ntpu.edu.tw",
    origin: "https://www.mis.ntpu.edu.tw",
    // 文章路徑 /20YY/…，再由 pathRules 限定完整格式
    allowedPathPrefixes: ["/wp-sitemap-posts-post-1.xml", ...Array.from({ length: 100 }, (_, i) => `/20${String(i).padStart(2, "0")}/`)],
    entrypoints: ["/wp-sitemap-posts-post-1.xml"],
    pathRules: [MIS_POST_PATH],
    parser: "html-news",
    adapter: {
      kind: "html-news",
      site: "mis-wp",
      maxDetailsPerRun: 60,
      reverifyAfterSeconds: 30 * 86_400,
      personalDataGuard: PERSONAL_DATA_GUARD,
    },
    entityType: "announcement",
    enabled: true,
    fetch: MIS_FETCH,
    freshness: DAILY,
  },
  {
    // 資管所網站的固定頁面（簡介、沿革、師資、招生、修業規定、課程、捐款、產學合作等）。
    id: "mis-site-pages",
    sourceUnit: "mis",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.mis.ntpu.edu.tw/",
    newsUrlBase: "https://www.mis.ntpu.edu.tw",
    origin: "https://www.mis.ntpu.edu.tw",
    allowedPathPrefixes: MIS_PAGES,
    entrypoints: MIS_PAGES,
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "mis", paths: MIS_PAGES },
    entityType: "page",
    enabled: true,
    fetch: MIS_FETCH,
    freshness: DAILY,
  },
  {
    // 語言中心自己的網站。最新消息約 434 則（6 則一頁），內文分批抓。
    id: "lc-announcements",
    sourceUnit: "lc",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://lc.ntpu.edu.tw/web/news/news.jsp",
    newsUrlBase: "https://lc.ntpu.edu.tw/web/news/news_in.jsp",
    origin: "https://lc.ntpu.edu.tw",
    allowedPathPrefixes: ["/web/news/news.jsp", "/web/news/news_in.jsp"],
    entrypoints: ["/web/news/news.jsp", "/web/news/news_in.jsp"],
    queryRules: {
      "/web/news/news.jsp": { npage: /^[1-9]\d{0,3}$/ },
      "/web/news/news_in.jsp": { np_no: /^NP\d{10,16}$/ },
    },
    parser: "html-news",
    adapter: {
      kind: "html-news",
      site: "lc-jsp",
      maxDetailsPerRun: 60,
      reverifyAfterSeconds: 7 * 86_400,
      personalDataGuard: PERSONAL_DATA_GUARD,
    },
    entityType: "announcement",
    enabled: true,
    fetch: HTML_FETCH,
    freshness: DAILY,
  },
  {
    // 財務金融英語碩士學位學程 GMBA（JSP）。最新消息約 80 則（12 則一頁）
    id: "gmba-announcements",
    sourceUnit: "gmba",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.gmba.ntpu.edu.tw/web/news/news.jsp",
    newsUrlBase: "https://www.gmba.ntpu.edu.tw/web/news/news_in.jsp",
    origin: "https://www.gmba.ntpu.edu.tw",
    allowedPathPrefixes: ["/web/news/news.jsp", "/web/news/news_in.jsp"],
    entrypoints: ["/web/news/news.jsp", "/web/news/news_in.jsp"],
    queryRules: {
      "/web/news/news.jsp": { npage: /^[1-9]\d{0,3}$/ },
      "/web/news/news_in.jsp": { np_id: /^NP\d{13}$/ },
    },
    parser: "html-news",
    adapter: {
      kind: "html-news",
      site: "gmba-jsp",
      maxDetailsPerRun: 60,
      reverifyAfterSeconds: 30 * 86_400,
      personalDataGuard: PERSONAL_DATA_GUARD,
    },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "gmba-site-pages",
    sourceUnit: "gmba",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.gmba.ntpu.edu.tw/home.jsp",
    newsUrlBase: "https://www.gmba.ntpu.edu.tw",
    origin: "https://www.gmba.ntpu.edu.tw",
    allowedPathPrefixes: GMBA_PATHS,
    entrypoints: GMBA_PATHS,
    queryRules: Object.fromEntries(
      ["/web/about/about.jsp", "/web/admission/admission.jsp", "/web/curriculum/curriculum.jsp"].map((p) => [p, { cp_id: /^CP\d{13}$/ }]),
    ),
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "gmba", pages: GMBA_PAGES },
    entityType: "page",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "ebrc-site-pages",
    sourceUnit: "ebrc",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://ebrc.gm.ntpu.edu.tw/home",
    newsUrlBase: "https://ebrc.gm.ntpu.edu.tw",
    origin: "https://ebrc.gm.ntpu.edu.tw",
    allowedPathPrefixes: EBRC_PAGES.map((p) => p.path),
    entrypoints: EBRC_PAGES.map((p) => p.path),
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "ebrc", pages: EBRC_PAGES },
    entityType: "page",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "ccs-site-pages",
    sourceUnit: "ccs",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://ccs.ntpu.edu.tw/",
    newsUrlBase: "https://ccs.ntpu.edu.tw",
    origin: "https://ccs.ntpu.edu.tw",
    allowedPathPrefixes: CCS_PATHS,
    entrypoints: CCS_PATHS,
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "ccs", pages: CCS_PAGES },
    entityType: "page",
    enabled: true,
    fetch: CCS_FETCH,
    freshness: DAILY,
  },
  {
    // 最新消息全文在 data.json，每則官方連結是 pages/news/news-detail.html?id=
    id: "ccs-announcements",
    sourceUnit: "ccs",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://ccs.ntpu.edu.tw/pages/news/news.html",
    newsUrlBase: "https://ccs.ntpu.edu.tw/pages/news/news-detail.html",
    origin: "https://ccs.ntpu.edu.tw",
    allowedPathPrefixes: [CCS_DATA],
    entrypoints: [CCS_DATA],
    parser: "inline-news",
    adapter: { kind: "inline-news", site: "ccs", pages: [{ path: CCS_DATA }] },
    entityType: "announcement",
    enabled: true,
    fetch: CCS_FETCH,
    freshness: DAILY,
  },
  {
    // 經濟學系（Rpage CMS）：「所有公告」（分類 32，約 60 則）
    id: "econ-announcements",
    sourceUnit: "econ",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://econ.ntpu.edu.tw/p/403-1001-32-1.php",
    newsUrlBase: "https://econ.ntpu.edu.tw/p/406-1001-",
    origin: "https://econ.ntpu.edu.tw",
    // 實際可抓的路徑由 entrypoints 與 pathRules 限定
    allowedPathPrefixes: ["/p/"],
    entrypoints: ["/p/403-1001-32-1.php"],
    pathRules: [/^\/p\/403-1001-32-\d{1,2}\.php$/, RPAGE_DETAIL_PATH],
    parser: "html-news",
    adapter: {
      kind: "html-news",
      site: "econ-rpage",
      maxDetailsPerRun: 60,
      reverifyAfterSeconds: 30 * 86_400,
      personalDataGuard: PERSONAL_DATA_GUARD,
    },
    entityType: "announcement",
    enabled: true,
    fetch: HTML_FETCH,
    freshness: DAILY,
  },
  {
    // 經濟學系選單頁；分頁區塊（相關辦法、常見問題、相關表格等）以 POST /app/index.php 載入
    id: "econ-site-pages",
    sourceUnit: "econ",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://econ.ntpu.edu.tw/",
    newsUrlBase: "https://econ.ntpu.edu.tw",
    origin: "https://econ.ntpu.edu.tw",
    allowedPathPrefixes: [...ECON_PAGES, "/app/index.php"],
    entrypoints: [...ECON_PAGES, "/app/index.php"],
    queryRules: { "/app/index.php": { Action: /^mobileloadmod$/, Type: /^mobile_[a-z_]{3,30}$/, Nbr: /^\d{1,5}$/ } },
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "rpage", pages: ECON_PAGES },
    entityType: "page",
    enabled: true,
    fetch: HTML_FETCH,
    freshness: DAILY,
  },
  {
    // 社會學系（Nuxt）：8 個公告分類的第一頁（最新 10 則；翻頁要經過需登入的 API，不使用）
    id: "sociology-announcements",
    sourceUnit: "sociology",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://sociology.ntpu.edu.tw/news",
    newsUrlBase: "https://sociology.ntpu.edu.tw/news",
    origin: "https://sociology.ntpu.edu.tw",
    allowedPathPrefixes: ["/news"],
    entrypoints: ["/news"],
    queryRules: { "/news": { cate: /^[1-8]$/ } },
    pathRules: [SOC_NEWS_PATH],
    parser: "html-news",
    adapter: { kind: "html-news", site: "soc-nuxt", maxDetailsPerRun: 60, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "sociology-site-pages",
    sourceUnit: "sociology",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://sociology.ntpu.edu.tw/",
    newsUrlBase: "https://sociology.ntpu.edu.tw",
    origin: "https://sociology.ntpu.edu.tw",
    allowedPathPrefixes: SOC_PATHS,
    entrypoints: SOC_PATHS,
    queryRules: Object.fromEntries(SOC_PATHS.filter((p) => p !== "/page/nCCvQttlhMCN").map((p) => [p, { cate: /^\d{1,4}$/ }])),
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "sociology", pages: SOC_PAGES },
    entityType: "page",
    enabled: true,
    // 碩士論文清單頁把全部論文（數百篇）放在頁面資料裡，約 3～5 MB
    fetch: { ...HTML_FETCH, methods: ["GET"], maxResponseBytes: 8 * 1024 * 1024 },
    freshness: DAILY,
  },
  {
    // 法律學系（Nuxt，同社會系廠商）：最新消息、焦點兩個分類的第一頁（翻頁要經過需登入的 API，不使用）
    id: "lawdept-announcements",
    sourceUnit: "lawdept",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.law.ntpu.edu.tw/news",
    newsUrlBase: "https://www.law.ntpu.edu.tw/news",
    origin: "https://www.law.ntpu.edu.tw",
    allowedPathPrefixes: ["/news"],
    entrypoints: ["/news"],
    queryRules: { "/news": { cate: /^[12]$/ } },
    pathRules: [SOC_NEWS_PATH],
    parser: "html-news",
    adapter: { kind: "html-news", site: "law-nuxt", maxDetailsPerRun: 30, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "lawdept-site-pages",
    sourceUnit: "lawdept",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.law.ntpu.edu.tw/",
    newsUrlBase: "https://www.law.ntpu.edu.tw",
    origin: "https://www.law.ntpu.edu.tw",
    allowedPathPrefixes: LAW_PATHS,
    entrypoints: LAW_PATHS,
    queryRules: { "/data/1": { cate: /^\d{1,4}$/ }, "/data/2": { cate: /^\d{1,4}$/ }, "/data/23": { cate: /^\d{1,4}$/ }, "/teacher": { cate: /^\d{1,4}$/ } },
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "law", pages: LAW_PAGES },
    entityType: "page",
    enabled: true,
    // 課程頁把各學年課程與附件放在頁面資料裡，約 0.5 MB；教師清單含研究計畫
    fetch: { ...HTML_FETCH, methods: ["GET"], maxResponseBytes: 8 * 1024 * 1024 },
    freshness: DAILY,
  },
  {
    // 公行系：最新消息、各學制專區、招生、系友會、基金會列表（全部翻完），內文頁五種網址
    id: "pa-announcements",
    sourceUnit: "pa",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://pa.ntpu.edu.tw/news",
    newsUrlBase: "https://pa.ntpu.edu.tw/news_detail",
    origin: "https://pa.ntpu.edu.tw",
    allowedPathPrefixes: [...PA_NEWS_PATHS, ...PA_DETAIL_PATHS],
    entrypoints: [...PA_NEWS_PATHS, ...PA_DETAIL_PATHS],
    queryRules: {
      ...Object.fromEntries(PA_NEWS_PATHS.map((p) => [p, { category_id: /^\d{0,3}$/, page: /^\d{1,3}$/, type: /^[a-z]{4,12}_adm$/ }])),
      ...Object.fromEntries(PA_DETAIL_PATHS.map((p) => [p, { id: /^\d{1,7}$/, category_id: /^\d{1,3}$/, type: /^[a-z]{4,12}(_adm)?$/ }])),
    },
    parser: "html-news",
    // 列表約 150 頁，內文每次最多 40 則：合計不超過單次排程 200 個請求
    adapter: { kind: "html-news", site: "pa-october", maxDetailsPerRun: 40, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  ...(
    [
      ["pa-site-pages", PA_INFO_PAGES],
      ["pa-list-pages", PA_LIST_PAGES],
    ] as const
  ).map(([id, pages]): SourceDefinition => {
    const paths = [...new Set(pages.map((p) => p.path))];
    return {
      id,
      sourceUnit: "pa",
      sourceType: "official_web",
      trustLevel: "official",
      homepageUrl: "https://pa.ntpu.edu.tw/zh-tw",
      newsUrlBase: "https://pa.ntpu.edu.tw",
      origin: "https://pa.ntpu.edu.tw",
      allowedPathPrefixes: paths,
      entrypoints: paths,
      queryRules: Object.fromEntries(
        paths.filter((p) => ["/teacher", "/law", "/download"].includes(p)).map((p) => [p, { category_id: /^\d{1,3}$/, type: /^[a-z]{4,12}$/ }]),
      ),
      parser: "html-pages",
      adapter: { kind: "html-pages", site: "pa", pages },
      entityType: "page",
      enabled: true,
      fetch: { ...HTML_FETCH, methods: ["GET"] },
      freshness: DAILY,
    };
  }),
  ...wpSources("up", "https://urbanplanning.ntpu.edu.tw", "up-wp", UP_PAGE_IDS),
  ...centerSources(),
  ...officeSources(),
  ...wpSources("inrm", "https://inrm.ntpu.edu.tw", "inrm-wp", INRM_PAGE_IDS),
  {
    // 不動產系：公告七類與招生、學生、成果專區列表（GET npage 翻頁），內文 <區>_in.jsp
    id: "rebe-announcements",
    sourceUnit: "rebe",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.rebe.ntpu.edu.tw/web/news/news.jsp",
    newsUrlBase: "https://www.rebe.ntpu.edu.tw/web/news/news_in.jsp",
    origin: "https://www.rebe.ntpu.edu.tw",
    allowedPathPrefixes: [...REBE_LIST_PATHS, ...REBE_DETAIL_PATHS],
    entrypoints: [...REBE_LIST_PATHS, ...REBE_DETAIL_PATHS],
    queryRules: {
      ...Object.fromEntries(REBE_LIST_PATHS.map((p) => [p, { dm_id: /^DM\d{10,16}$/, npage: /^\d{1,3}$/ }])),
      ...Object.fromEntries(REBE_DETAIL_PATHS.map((p) => [p, { dm_id: /^DM\d{10,16}$/, np_no: /^NP\d{10,16}$/, np_id: /^NP\d{10,16}$/, cp_no: /^CP\d{10,16}$/ }])),
    },
    parser: "html-news",
    adapter: { kind: "html-news", site: "rebe-jsp", maxDetailsPerRun: 30, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "rebe-site-pages",
    sourceUnit: "rebe",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.rebe.ntpu.edu.tw/home.jsp?lang=tw",
    newsUrlBase: "https://www.rebe.ntpu.edu.tw",
    origin: "https://www.rebe.ntpu.edu.tw",
    allowedPathPrefixes: REBE_PATHS,
    entrypoints: REBE_PATHS,
    queryRules: {
      "/web/about/about.jsp": { lang: /^tw$/, cp_id: /^CP\d{10,16}$/ },
      "/web/alumns/alumns.jsp": { cp_id: /^CP\d{10,16}$/ },
      "/web/download/download.jsp": { dm_id: /^DM\d{10,16}$/ },
    },
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "rebe", pages: REBE_PAGES },
    entityType: "page",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    // 資工系：四個公告分類，各一頁列出全部（約 1,100 則，每次 150 則，首次約一週抓完）
    id: "csie-announcements",
    sourceUnit: "csie",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.csie.ntpu.edu.tw/pages/7",
    newsUrlBase: "https://www.csie.ntpu.edu.tw/pages_detail",
    origin: "https://www.csie.ntpu.edu.tw",
    allowedPathPrefixes: [...CSIE_LISTS.map((n) => `/pages/${n}`), "/pages_detail/"],
    entrypoints: CSIE_LISTS.map((n) => `/pages/${n}`),
    pathRules: [/^\/pages_detail\/\d{1,7}$/],
    parser: "html-news",
    adapter: { kind: "html-news", site: "csie-php", maxDetailsPerRun: 150, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "csie-site-pages",
    sourceUnit: "csie",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.csie.ntpu.edu.tw/",
    newsUrlBase: "https://www.csie.ntpu.edu.tw",
    origin: "https://www.csie.ntpu.edu.tw",
    allowedPathPrefixes: CSIE_PAGES.map((p) => p.path),
    entrypoints: CSIE_PAGES.map((p) => p.path),
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "csie", pages: CSIE_PAGES },
    entityType: "page",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    // 通訊系：系辦公告、招生快訊、學術活動（GET page 翻頁），內文 post.php?id=
    id: "ce-announcements",
    sourceUnit: "ce",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.ce.ntpu.edu.tw/mods/basic/news.php?news=1",
    newsUrlBase: "https://www.ce.ntpu.edu.tw/mods/basic/post.php",
    origin: "https://www.ce.ntpu.edu.tw",
    allowedPathPrefixes: ["/mods/basic/news.php", "/mods/basic/post.php"],
    entrypoints: ["/mods/basic/news.php", "/mods/basic/post.php"],
    queryRules: {
      "/mods/basic/news.php": { news: new RegExp(`^(${CE_LISTS.join("|")})$`), page: /^\d{1,3}$/ },
      "/mods/basic/post.php": { id: /^\d{1,7}$/ },
    },
    parser: "html-news",
    adapter: { kind: "html-news", site: "ce-php", maxDetailsPerRun: 60, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "ce-site-pages",
    sourceUnit: "ce",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://www.ce.ntpu.edu.tw/",
    newsUrlBase: "https://www.ce.ntpu.edu.tw",
    origin: "https://www.ce.ntpu.edu.tw",
    allowedPathPrefixes: [...new Set(CE_PAGES.map((p) => p.path))],
    entrypoints: [...new Set(CE_PAGES.map((p) => p.path))],
    queryRules: {
      "/mods/basic/content_top.php": { top: /^\d{1,3}$/ },
      "/mods/basic/content_left.php": { left: /^\d{1,3}$/ },
      "/mods/basic/news.php": { news: /^4$/ },
    },
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "ce", pages: CE_PAGES },
    entityType: "page",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    // 電機系：訊息公告（全部分類，約 810 則、55 頁）；所有內容都在根路徑，見 rootPathOnly
    id: "ee-announcements",
    sourceUnit: "ee",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://ee.ntpu.edu.tw/?page_id=2",
    newsUrlBase: "https://ee.ntpu.edu.tw",
    origin: "https://ee.ntpu.edu.tw",
    rootPathOnly: true,
    allowedPathPrefixes: [],
    entrypoints: ["/"],
    queryRules: { "/": { page_id: /^2$/, n: /^\d{1,3}$/, p: /^\d{1,7}$/ } },
    parser: "html-news",
    adapter: { kind: "html-news", site: "ee-wp", maxDetailsPerRun: 60, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "ee-site-pages",
    sourceUnit: "ee",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://ee.ntpu.edu.tw/?page_id=53",
    newsUrlBase: "https://ee.ntpu.edu.tw",
    origin: "https://ee.ntpu.edu.tw",
    rootPathOnly: true,
    allowedPathPrefixes: [],
    entrypoints: ["/"],
    queryRules: { "/": { page_id: /^\d{1,5}$/ } },
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "ee", pages: EE_PAGE_IDS.map((id) => ({ path: "/", query: { page_id: String(id) } })) },
    entityType: "page",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    // 財政學系：/news 三個分類與 /data 分類頁文章清單的第一頁（翻頁走瀏覽器端 API，不使用）
    id: "finc-announcements",
    sourceUnit: "finc",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://finc.ntpu.edu.tw/news?cate=1",
    newsUrlBase: "https://finc.ntpu.edu.tw/news",
    origin: "https://finc.ntpu.edu.tw",
    allowedPathPrefixes: ["/news", ...FINC_LIST_PATHS],
    entrypoints: ["/news", ...FINC_LIST_PATHS],
    queryRules: Object.fromEntries(["/news", ...FINC_LIST_PATHS].map((p) => [p, { cate: /^\d{1,3}$/ }])),
    pathRules: [SOC_NEWS_PATH],
    parser: "html-news",
    adapter: { kind: "html-news", site: "finc-nuxt", maxDetailsPerRun: 30, reverifyAfterSeconds: 30 * 86_400, personalDataGuard: PERSONAL_DATA_GUARD },
    entityType: "announcement",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"] },
    freshness: DAILY,
  },
  {
    id: "finc-site-pages",
    sourceUnit: "finc",
    sourceType: "official_web",
    trustLevel: "official",
    homepageUrl: "https://finc.ntpu.edu.tw/",
    newsUrlBase: "https://finc.ntpu.edu.tw",
    origin: "https://finc.ntpu.edu.tw",
    allowedPathPrefixes: FINC_PATHS,
    entrypoints: FINC_PATHS,
    queryRules: Object.fromEntries(FINC_PATHS.filter((p) => p === "/teacher" || p.startsWith("/data/")).map((p) => [p, { cate: /^\d{1,3}$/ }])),
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "finc", pages: FINC_PAGES },
    entityType: "page",
    enabled: true,
    fetch: { ...HTML_FETCH, methods: ["GET"], maxResponseBytes: 8 * 1024 * 1024 },
    freshness: DAILY,
  },
  // 社工系公告列表共 781 頁（2014 年起），超過一輪的請求上限，永遠翻不完；使用者 2027-01-02 決定只收最近一年。
  ...moduleCmsSources("sw", "https://sw.ntpu.edu.tw", "sw-module", SW_PAGES, 365),
  ...moduleCmsSources("crm", "https://crm.ntpu.edu.tw", "crm-module", CRM_PAGES),
  {
    // 社科院研究中心介紹（PDF，放在學校檔案伺服器）
    id: "social-sciences-center-docs",
    sourceUnit: "social-sciences",
    sourceType: "official_document",
    trustLevel: "official",
    homepageUrl: "https://new.ntpu.edu.tw/research-centers",
    newsUrlBase: `https://${ATTACHMENT_HOST}/uploads`,
    origin: `https://${ATTACHMENT_HOST}`,
    allowedPathPrefixes: ["/uploads"],
    entrypoints: COSS_PDFS.map((p) => p.path),
    parser: "html-pages",
    adapter: { kind: "html-pages", site: "pdf", pages: COSS_PDFS },
    entityType: "page",
    enabled: true,
    fetch: { ...ATTACHMENT_FETCH, acceptedContentTypes: ["application/pdf", "application/octet-stream", "binary/octet-stream"] },
    freshness: DAILY,
  },
  ...wpAcademicSources(HTML_FETCH, PERSONAL_DATA_GUARD, DAILY),
  ...jspAcademicSources(HTML_FETCH, PERSONAL_DATA_GUARD, DAILY),
  ...phpAcademicSources(HTML_FETCH, PERSONAL_DATA_GUARD, DAILY),
];

export const SOURCES: readonly SourceDefinition[] = [...WEB_SOURCES, ...MANUAL_SOURCES];

export function getSource(id: string): SourceDefinition | undefined {
  return SOURCES.find((s) => s.id === id);
}

export function enabledSources(): SourceDefinition[] {
  return SOURCES.filter((s) => s.enabled);
}

/** 某類資料有哪些處室；一個來源涵蓋多個處室時（recordUnits）列出那些處室。 */
export function sourceUnits(entityType?: SourceDefinition["entityType"]): string[] {
  return [
    ...new Set(
      SOURCES.filter((s) => !entityType || s.entityType === entityType).flatMap((s) => s.recordUnits ?? [s.sourceUnit]),
    ),
  ].sort();
}

/** 這個來源有沒有某處室的資料。 */
export function sourceCovers(source: SourceDefinition, unit: string): boolean {
  return (source.recordUnits ?? [source.sourceUnit]).includes(unit);
}

export function unitName(unit: string): string | undefined {
  return UNIT_NAMES[unit];
}

/** 啟動與測試時呼叫；任何一個來源設定不合規就直接失敗。 */
export function assertRegistryValid(sources: readonly SourceDefinition[] = SOURCES): void {
  const ids = new Set<string>();
  for (const source of sources) {
    if (ids.has(source.id)) throw new Error(`duplicate source id: ${source.id}`);
    ids.add(source.id);
    for (const unit of [source.sourceUnit, ...(source.recordUnits ?? [])]) {
      if (!UNIT_NAMES[unit]) throw new Error(`unit has no name: ${unit}`);
    }
    validateSourceDefinition(source);
  }
}
