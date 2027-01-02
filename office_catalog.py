"""Additional FAQ-backed offices; no provider or indexing dependencies."""

# Existing seven offices keep their original identifiers and data sources.
FAQ_OFFICES = {
    "ord": ("研究發展處", "Office of Research and Development", ("研發處", "研究發展", "研究管理", "學術倫理", "研究倫理", "產學合作", "技術移轉", "專利申請", "國科會計畫", "研究計畫")),
    "oa": ("主計室", "Accounting Office", ("主計", "經費核銷", "經費報支", "經費結報", "差旅費", "預算分配", "會計", "支出憑證")),
    "lib": ("圖書館", "Library", ("圖書館", "借書", "還書", "續借", "館藏", "館際合作", "電子書", "自習室", "研究小間", "turnitin", "endnote", "ndds")),
    "cic": ("資訊中心", "Computer and Information Center", ("資訊中心", "校園網路", "校園無線", "校園授權軟體", "授權軟體", "vpn", "eduroam", "kms", "電子郵件", "電腦教室", "防毒", "帳號密碼", "無障礙網站", "網站無障礙", "無障礙標章")),
    "oia": ("國際事務處", "Office of International Affairs", ("國際處", "國際事務", "交換生", "赴外交換", "來校交換", "雙聯學位", "學海", "境外生", "國際學人", "鳶飛國際")),
    "eec": ("進修暨推廣部", "Division of Continuing and Extension Education", ("進修推廣", "進修暨推廣", "進修學士班", "推廣教育", "進修教育", "隨班附讀", "碩士在職專班",
                                                                         # 臺北校區由進修推廣部管理（2026-10 月評估：場地租借、男一舍被分到總務處、學務處）
                                                                         "臺北校區", "台北校區", "民生校區",
                                                                         # 推廣教育組網站的課程（2027-01-02 加入）
                                                                         "推廣教育組", "推廣組", "學分班", "證照班")),
    "alu": ("校友中心", "Alumni Center", ("校友中心", "校友證", "校友會", "傑出校友", "校友電子報", "校友服務", "捐贈流程")),
    "sus": ("永續辦公室", "Sustainability Office", ("永續辦公室", "永續報告書", "永續發展目標", "sdgs", "usr", "碳盤查", "溫室氣體", "低碳運輸")),
    "edusp": ("高等教育深耕計畫辦公室", "Higher Education Sprout Project Office", ("高教深耕", "高等教育深耕", "深耕計畫", "深耕辦公室")),
    "os": ("秘書室", "Secretariat", ("秘書室", "主任秘書", "校務建言", "與校長有約", "校務會議", "校訊", "新聞聯繫", "吉祥物")),
    "vpa": ("學術副校長室", "Office of the Vice President for Academic Affairs", ("學術副校長",)),
    "vpad": ("行政副校長室", "Office of the Vice President for Administrative Affairs", ("行政副校長",)),
    "vpf": ("財務暨永續發展副校長室", "Office of the Vice President for Finance and Sustainable Development", ("財務暨永續發展副校長", "財務副校長",)),
    "pres": ("校長室", "Office of the President", ("校長室", "校長", "現任校長", "校長學歷", "校長的研究", "president")),
}

# 只有 MCP 資料（官網公告、內容頁）、沒有 FAQ 檔的單位。不放進 FAQ_OFFICES（那裡的每個單位都要有
# crawler_data/<code>_faq.md 與 manifest）。2026-10-13 使用者指定加入商學院（www.aacsb.ntpu.edu.tw）
# 與資訊管理研究所（www.mis.ntpu.edu.tw）；2026-10-14 加入企管、金融、會計、統計四個學系。
MCP_ONLY_OFFICES = {
    "cob": ("商學院", "College of Business", ("商學院", "商院", "aacsb", "商學院院長", "商學院辦公室", "商學院公告")),
    "mis": ("資訊管理研究所", "Graduate Institute of Information Management",
            ("資訊管理研究所", "資管所", "北大資管", "資管所所長", "資管所教授", "資管所師資", "資管所招生", "資管所公告", "資管所修業")),
    "dba": ("企業管理學系", "Department of Business Administration",
            ("企業管理學系", "企管系", "北大企管", "企管系主任", "企管系老師", "企管系師資", "企管系招生", "企管系公告", "企管系修業")),
    "coop": ("金融與合作經營學系", "Department of Finance and Cooperative Management",
             ("金融與合作經營學系", "金融與合作經營", "金融系", "合經系", "金融系主任", "金融系老師", "金融系師資", "金融系招生", "金融系公告", "一日金融營", "金融營隊")),
    "acc": ("會計學系", "Department of Accountancy",
            ("會計學系", "會計系", "北大會計系", "會計系主任", "會計系老師", "會計系師資", "會計系招生", "會計系公告", "會計系修業")),
    "stat": ("統計學系", "Department of Statistics",
             ("統計學系", "統計系", "北大統計系", "統計系主任", "統計系老師", "統計系師資", "統計系招生", "統計系公告", "統計系修業")),
    # 2026-10-16 加入
    "lsm": ("休閒運動管理學系", "Department of Leisure and Sport Management",
            ("休閒運動管理學系", "休閒運動管理", "休運系", "休運系主任", "休運系老師", "休運系師資", "休運系招生", "休運系公告")),
    "giib": ("國際企業研究所", "Graduate Institute of International Business",
             ("國際企業研究所", "國企所", "國企所所長", "國企所老師", "國企所師資", "國企所招生", "國企所公告", "國企所課程")),
    "dma": ("數位行銷進修學士學位學程", "Bachelor Program of Digital Marketing",
            ("數位行銷進修學士學位學程", "數位行銷學程", "數位行銷學士學程", "數位行銷學位學程", "數位行銷學程主任", "數位行銷學程招生")),
    # 2026-11-03 加入（使用者指定）；2026-11-13 改用官網正式名稱。名稱含「碩士在職專班」（進修推廣部的專屬關鍵字），
    # 專屬關鍵字判斷會先看問題裡有沒有包含它的較長名稱（見 exclusive_keyword_office）
    "iemba": ("國際財務金融碩士在職專班（IEMBA）", "IEMBA (International Finance), College of Business",
              ("iemba", "emba", "國際財務金融碩士在職專班", "國際財務金融在職專班", "國際財金碩專班", "商學院在職專班", "商學院碩專班")),
    "gmba": ("財務金融英語碩士學位學程（GMBA）", "MBA in Finance (GMBA)",
             ("gmba", "mba in finance", "財務金融英語碩士", "財金英語碩士", "財務金融英語學程", "財務金融英語碩士學位學程")),
    "fintech": ("金融科技暨綠色金融研究中心", "FinTech and Green Finance Research Center",
                ("金融科技暨綠色金融研究中心", "金融科技暨綠色金融", "金融科技研究中心", "綠色金融研究中心", "金融科技中心")),
    "ebrc": ("電子商務研究中心", "E-Business Research Center",
             ("電子商務研究中心", "電子商務中心", "電商中心", "電商研究中心", "e-business research")),
    # 2026-11-13 加入（使用者指定）：社會科學學院（new.ntpu.edu.tw/social-sciences，含臺灣發展研究中心、ISEPS 國際博士學程）
    "coss": ("社會科學學院", "College of Social Sciences",
             ("社會科學學院", "社科院", "社會科學院", "社科學院", "社科院院長", "社科院辦公室", "臺灣發展研究中心", "台灣發展研究中心",
              "iseps", "社科院學分學程", "社科院英語學程", "高齡與社區研究中心", "學老誌")),
    # 社科院所屬學系（2026-11-13 加入）
    "econ": ("經濟學系", "Department of Economics",
             ("經濟學系", "經濟系", "北大經濟", "經濟系主任", "經濟系老師", "經濟系教授", "經濟系師資", "經濟系招生", "經濟系公告",
              "經濟系修業", "經濟系課程", "林錫埼", "經濟研究期刊")),
    "soc": ("社會學系", "Department of Sociology",
            ("社會學系", "社會系", "北大社會系", "社會系主任", "社會系老師", "社會系教授", "社會系師資", "社會系招生", "社會系公告",
             "社會系課程", "三鶯研究", "社會系碩士在職專班")),
    "sw": ("社會工作學系", "Department of Social Work",
           ("社會工作學系", "社工系", "北大社工系", "社工系主任", "社工系老師", "社工系教授", "社工系師資", "社工系招生", "社工系公告",
            "社工系實習", "社工系課程")),
    "crm": ("犯罪學研究所", "Graduate Institute of Criminology",
            ("犯罪學研究所", "犯罪所", "犯研所", "犯罪學", "犯罪所所長", "犯罪所老師", "犯罪所師資", "犯罪所招生", "犯罪所公告",
             "臺灣犯罪學", "台灣犯罪學")),
    # 2026-12-05 加入（使用者指定）：法律學院（new.ntpu.edu.tw/law，含比較法資料中心、能源環境與人類社會研究中心、學生社團）
    "colaw": ("法律學院", "College of Law",
              ("法律學院", "法學院", "北大法學院", "法律學院院長", "法學院院長", "法律學院辦公室", "比較法資料中心",
               "能源、環境與人類社會研究中心", "能源環境與人類社會研究中心", "法學院學生社團", "法律學院學生社團")),
    "law": ("法律學系", "Department of Law",
            ("法律學系", "法律系", "北大法律", "法律系主任", "法律系老師", "法律系教授", "法律系師資", "法律系招生", "法律系公告",
             "法律系課程", "法律系助教", "公法中心", "民事法研究中心", "刑事法中心", "財經法研究中心", "勞動法研究中心", "國際法中心",
             "基礎法學中心", "法學大樓")),
    # 2026-12-14 加入（使用者指定）：公共事務學院（new.ntpu.edu.tw/public-affairs，含民意與選舉研究中心）與所屬系所
    "copa": ("公共事務學院", "College of Public Affairs",
             ("公共事務學院", "公事院", "北大公共事務學院", "公共事務學院院長", "公共事務學院辦公室", "公共事務學院公告",
              "民意與選舉研究中心", "民意與選舉中心")),
    "pa": ("公共行政暨政策學系", "Department of Public Administration and Policy",
           ("公共行政暨政策學系", "公共行政暨政策", "公行系", "北大公行", "公行系主任", "公行系老師", "公行系教授", "公行系師資",
            "公行系招生", "公行系公告", "公行系課程", "公行系系友", "英荃學術基金會", "英荃獎學金", "行政暨政策學報")),
    "finc": ("財政學系", "Department of Public Finance",
             ("財政學系", "財政系", "北大財政", "財政系主任", "財政系老師", "財政系教授", "財政系師資", "財政系招生", "財政系公告",
              "財政系課程", "財政系系友", "還願勵學獎學金")),
    "rebe": ("不動產與城鄉環境學系", "Department of Real Estate and Built Environment",
             ("不動產與城鄉環境學系", "不動產與城鄉環境", "不動系", "不動產系", "不動產系主任", "不動產系老師", "不動產系師資",
              "不動產系招生", "不動產系公告", "不動產系課程", "台灣土地研究", "臺灣土地研究", "厝客松")),
    "up": ("都市計劃研究所", "Graduate Institute of Urban Planning",
           ("都市計劃研究所", "都市計畫研究所", "都計所", "都研所", "都計所所長", "都計所老師", "都計所師資", "都計所招生",
            "都計所公告", "都計所課程", "曼徹斯特大學雙碩士")),
    "inrm": ("自然資源與環境管理研究所", "Graduate Institute of Natural Resource Management",
             ("自然資源與環境管理研究所", "自然資源與環境管理", "自然資源所", "資源管理研究所", "資環所", "自然資源所所長",
              "自然資源所老師", "自然資源所師資", "自然資源所招生", "自然資源所公告")),
    # 2026-12-15 加入（使用者指定）：電機資訊學院（new.ntpu.edu.tw/computer-science，含人工智慧與資通訊技術研究中心、
    # 產業碩士專班、院博士班）與所屬資訊工程學系、通訊工程學系
    "coecs": ("電機資訊學院", "College of Electrical Engineering and Computer Science",
              ("電機資訊學院", "電資學院", "電資院", "北大電資", "電機資訊學院院長", "電資院院長", "電資院辦公室", "電資院公告",
               "電資院博士班", "電機資訊學院博士班", "智慧製造與系統應用產業碩士專班", "電機與資通訊產業碩士專班", "產碩專班",
               "人工智慧與資通訊技術研究中心", "前瞻科技研究中心", "音律電機資訊大樓", "電資大樓")),
    "csie": ("資訊工程學系", "Department of Computer Science and Information Engineering",
             ("資訊工程學系", "資訊工程", "資工系", "資工所", "北大資工", "資工系主任", "資工系老師", "資工系教授", "資工系師資",
              "資工系招生", "資工系公告", "資工系課程", "資工系專題", "資工系系友", "資工系獎學金")),
    # 2026-12-30 加入（使用者核准抓取根路徑）
    "ee": ("電機工程學系", "Department of Electrical Engineering",
           ("電機工程學系", "電機工程", "電機系", "電機所", "北大電機", "電機系主任", "電機系老師", "電機系教授", "電機系師資",
            "電機系招生", "電機系公告", "電機系課程", "電機系專題", "電機系實驗室", "capstone專題", "嵌入式系統學士學分學程",
            "ee", "電機學系", "電機工程系")),
    "ce": ("通訊工程學系", "Department of Communication Engineering",
           ("通訊工程學系", "通訊工程", "通訊系", "通訊所", "北大通訊", "通訊系主任", "通訊系老師", "通訊系教授", "通訊系師資",
            "通訊系招生", "通訊系公告", "通訊系課程", "通訊系專題", "通訊系實驗室")),
    "coh": ("人文學院", "College of Humanities",
            ("coh", "人文院", "北大人文")),
    "cl": ("中國文學系", "Department of Chinese Literature",
           ("cl", "中文系", "中文所", "北大中文")),
    "history": ("歷史學系", "Department of History",
                ("歷史系", "歷史所", "北大歷史")),
    "dafl": ("應用外語學系", "Department of Applied Foreign Languages",
             ("dafl", "應外系", "應外所", "應用外語系", "北大應外")),
    "fach": ("民俗藝術與文化資產研究所", "Graduate Institute of Folk Arts and Cultural Heritage",
             ("fach", "民俗所", "民藝所", "民俗藝術研究所", "民俗藝術與文化資產", "民俗藝術所")),
    "icsi": ("永續創新國際學院", "International College of Sustainability Innovations",
             ("icsi", "永續國際學院", "永續創新學院", "永續創新國際院")),
    "ipug": ("城市治理英語碩士學位學程", "International Program on Urban Governance",
             ("ipug", "城市治理英語碩士", "城市治理學程", "城市治理碩士學程")),
    "aiam": ("人工智慧應用與管理英語碩士學位學程", "Master Program in Artificial Intelligence Applications and Management",
             ("aiam", "shm", "人工智慧應用與管理", "智慧醫療管理", "智慧健康管理", "smart healthcare management")),
    "ssdm": ("智慧永續發展與管理英語學士學位學程", "Bachelor Program in Smart Sustainable Development and Management",
             ("ssdm", "智慧永續發展與管理", "智慧永續學程")),
    "itcsl": ("創新華語文教學學士學位學程", "Bachelor Program in Innovative Teaching Chinese as a Second Language",
              ("itcsl", "創新華語文教學", "創新華語學程")),
    "clc": ("華語中心", "Chinese Language Center",
            ("clc", "華語文中心", "華語文教學中心")),
    "ccs": ("企業永續發展研究中心", "Center for Corporate Sustainability",
            ("企業永續發展研究中心", "企業永續發展中心", "企業永續中心", "seed評鑑", "seed 評鑑", "臺灣永續投資調查", "台灣永續投資調查")),
    # 2026-12-30 加入（使用者指定）：師資培育中心與校級研究中心
    "tec": ("師資培育中心", "Teacher Education Center",
            ("師資培育中心", "師培中心", "師培", "師資培育", "教育學程", "教程甄選", "教育實習", "加科登記", "師資生", "教師證", "師培學會", "雙語教學次專長", "教師資格考")),
    "cgcss": ("全球變遷與永續科學研究中心", "Center for Global Change and Sustainability Science",
              ("全球變遷與永續科學研究中心", "全球變遷與永續科學", "全球變遷研究中心", "全球變遷中心", "永續科學研究中心", "sasb專欄", "cdp專欄", "djsi專欄")),
    "pubfin": ("財政暨金融研究中心", "Public Finance and Finance Research Center",
               ("財政暨金融研究中心", "財政暨金融", "財政金融研究中心", "財政暨金融中心", "國庫賦稅組", "銀行保險組", "證券暨期貨組", "國際租稅金融組")),
    "haishan": ("海山學研究中心", "Haishan Studies Research Center",
                ("海山學研究中心", "海山學", "海山研究中心", "海山學中心", "三鶯走路節", "陶藝師的技藝與記憶", "臺北州檔案")),
    "ai4x": ("跨域人工智慧前瞻研究中心", "Research Center for Cross-Disciplinary AI (AI4X)",
             ("跨域人工智慧前瞻研究中心", "跨域人工智慧", "人工智慧前瞻研究中心", "ai4x", "ai4x中心", "ai前瞻中心")),
    # 2027-01-02 加入（使用者指定）
    "beo": ("雙語化學習辦公室", "Bilingual Education Office",
            ("雙語化學習辦公室", "雙語辦公室", "雙語辦", "雙語化學習", "雙語化", "雙語計畫", "emi", "esap", "teemi", "emi課程", "emi教師培訓", "emi ta",
             "培力英檢", "培力英語能力檢定", "英語能力檢定獎勵", "好事成雙")),
    "ir": ("校務研究辦公室", "Office of Institutional Research",
           ("校務研究辦公室", "校務研究中心", "校務研究", "校研辦", "institutional research")),
}
MCP_ONLY_OFFICE_NAMES = {code: spec[0] for code, spec in MCP_ONLY_OFFICES.items()}

# 單位的上級（學系、研究所 → 學院）：寫進範圍判斷的提示詞，也供介紹頁依層級排列。新增系所時在這裡登記所屬學院。
OFFICE_PARENTS = {"mis": "cob", "dba": "cob", "coop": "cob", "acc": "cob", "stat": "cob", "lsm": "cob", "giib": "cob", "dma": "cob",
                  "iemba": "cob", "gmba": "cob", "fintech": "cob", "ebrc": "cob", "ccs": "cob",
                  "econ": "coss", "soc": "coss", "sw": "coss", "crm": "coss",
                  "law": "colaw",
                  "pa": "copa", "finc": "copa", "rebe": "copa", "up": "copa", "inrm": "copa",
                  "csie": "coecs", "ce": "coecs", "ee": "coecs",
                  "cl": "coh", "history": "coh", "dafl": "coh", "fach": "coh",
                  "ipug": "icsi", "aiam": "icsi", "ssdm": "icsi", "itcsl": "icsi", "clc": "icsi"}

# 保留原本的主要隸屬，路由與提示詞另列跨院學程，不重複建立單位或資料來源。
OFFICE_PARENT_LINKS = (*OFFICE_PARENTS.items(), ("gmba", "icsi"))

# Offices whose retrieval also covers other offices' FAQ.  A question about
# the vice presidents without naming one routes to 校長室, so 校長室 searches
# the three vice-president offices as well and can list them all.
OFFICE_SEARCH_GROUPS = {
    "pres": ("pres", "vpa", "vpad", "vpf"),
}
VICE_PRESIDENT_TITLES = ("財務暨永續發展副校長", "財務副校長", "學術副校長", "行政副校長")

FAQ_OFFICE_NAMES = {code: spec[0] for code, spec in FAQ_OFFICES.items()}
FAQ_OFFICE_ALIASES = {
    alias.lower(): code
    for code, (zh, en, keywords) in FAQ_OFFICES.items()
    for alias in (code, zh, en, *keywords)
}
