"""呼叫 NTPU AIA MCP（mcp/，aia.mcp.ntpu.ai）的最小 client。

只用 MCP 的唯讀工具；任何錯誤都丟出 McpUnavailable，由呼叫端退回本機資料，
學生不會因為 MCP 出問題而拿不到答案。
"""
import json
import os
from typing import Any, Dict, Optional

import requests

DEFAULT_MCP_URL = "https://aia.mcp.ntpu.ai/mcp"
TIMEOUT_SECONDS = 8

# AIA 的處室代碼 → MCP 的處室代碼（只列 MCP 有公告的處室）。
# 校長室、副校長室在 MCP 只有介紹頁、沒有公告，不在這裡。
DEPT_TO_MCP_UNIT = {
    "ope": "ope",
    "ge": "cge",
    "lc": "lc",
    "oaa": "oaa",
    "osa": "osa",
    "hr": "op",
    "oga": "oga",
    "ord": "ord",
    "oa": "oa",
    "lib": "library",
    "cic": "cic",
    "oia": "oia",
    "eec": "eec",
    "alu": "alumni",
    "sus": "sustainable",
    "edusp": "edusp",
    "os": "os",
    "cob": "business",  # 商學院網站（www.aacsb.ntpu.edu.tw）的最新消息
    "mis": "mis",  # 資管所網站（www.mis.ntpu.edu.tw）的最新消息
    "dba": "dba", "coop": "coop", "acc": "acc", "stat": "stat",  # 商學院所屬學系網站的最新消息
    "lsm": "lsm", "giib": "giib", "dma": "dma",
    "iemba": "iemba", "gmba": "gmba", "fintech": "fintech", "ebrc": "ebrc", "ccs": "ccs",
    "coss": "social-sciences",  # 社會科學學院（new.ntpu.edu.tw/social-sciences）
    "econ": "econ",  # 經濟學系（econ.ntpu.edu.tw）
    "soc": "sociology", "sw": "sw", "crm": "crm",  # 社會學系、社會工作學系、犯罪學研究所
    "colaw": "law", "law": "lawdept",  # 法律學院（new.ntpu.edu.tw/law）、法律學系（www.law.ntpu.edu.tw）
    # 公共事務學院（new.ntpu.edu.tw/public-affairs）與所屬系所
    "copa": "public-affairs", "pa": "pa", "finc": "finc", "rebe": "rebe", "up": "up", "inrm": "inrm",
    # 電機資訊學院（new.ntpu.edu.tw/computer-science）、資訊工程學系、通訊工程學系
    "coecs": "computer-science", "csie": "csie", "ce": "ce", "ee": "ee",
    "coh": "humanities", "cl": "cl", "history": "history", "dafl": "dafl", "fach": "fach",
    "icsi": "icsi", "ipug": "ipug", "aiam": "aiam", "ssdm": "ssdm", "itcsl": "itcsl", "clc": "clc",
    "tec": "tec", "cgcss": "cgcss", "pubfin": "pubfin", "haishan": "haishan", "ai4x": "ai4x",
    "beo": "beo", "ir": "ir",
}


# AIA 的處室代碼 → MCP 的（法規 unit, 常見問答 unit）。只列「本機索引用到的法規／FAQ 檔案
# MCP 全部都有」的處室，避免切過去少資料：
# - 體育室、通識（cge_content.md）、語言中心（lc_content.md）有 MCP 沒收的檔案，不在這裡。
# - 校長室要固定帶入「現任校長」並跨副校長室檢索（OFFICE_SEARCH_GROUPS），維持本機。
# 2026-10-15 移除網路爬蟲轉成的 FAQ：主計室、圖書館、資訊中心、國際處、進修推廣部、校友中心、永續辦公室、高教深耕、
# 秘書室與三個副校長室已沒有 FAQ（search_faqs 指定這些 unit 會回錯誤），FAQ 欄填 None
DEPT_TO_MCP_RECORD_UNITS = {
    "oaa": ("oaa", None),
    "osa": ("osa", None),
    "hr": ("op", "op"),
    "oga": ("oga", "oga"),
    "ord": ("ord", "ord"),
    "oa": ("oa", None),
    "lib": ("library", None),
    "cic": ("cic", None),
    "oia": ("oia", None),
    "eec": ("eec", None),
    "alu": ("alumni", None),
    "sus": (None, None),
    "edusp": ("edusp", None),
    "os": ("os", None),
    "vpa": (None, None),
    "vpad": (None, None),
    "vpf": (None, None),
    # 商學院沒有法規全文與 FAQ 檔；登記在這裡是為了讓檢索走 MCP（公告、內容頁、附件）
    "cob": (None, None),
    "mis": (None, None),
    "dba": (None, None),
    "coop": (None, None),
    "acc": (None, None),
    "stat": (None, None),
    "lsm": (None, None),
    "giib": (None, None),
    "dma": (None, None),
    "iemba": (None, None),
    "gmba": (None, None),
    "fintech": (None, None),
    "ebrc": (None, None),
    "ccs": (None, None),
    "coss": (None, None),
    "econ": (None, None),
    "soc": (None, None),
    "sw": (None, None),
    "crm": (None, None),
    "colaw": (None, None),
    "law": (None, None),
    "copa": (None, None),
    "pa": (None, None),
    "finc": (None, None),
    "rebe": (None, None),
    "up": (None, None),
    "inrm": (None, None),
    "coecs": (None, None),
    "csie": (None, None),
    "ce": (None, None),
    "coh": (None, None),
    "cl": (None, None),
    "history": (None, None),
    "dafl": (None, None),
    "fach": (None, None),
    "icsi": (None, None),
    "ipug": (None, None),
    "aiam": (None, None),
    "ssdm": (None, None),
    "itcsl": (None, None),
    "clc": (None, None),
    "ee": (None, None),
    "tec": (None, None),
    "cgcss": (None, None),
    "pubfin": (None, None),
    "haishan": (None, None),
    "ai4x": (None, None),
    "beo": (None, None),
    "ir": (None, None),
}


# 本機資料比較完整的處室（體育室總檔、通識中心內容與法規全文、語言中心）：仍以本機檢索為主，
# 再補查 MCP 的官網內容頁、檔案庫與法規目錄，兩邊合併給模型（2026-10-15 這三個單位原本完全不查 MCP，
# 「體育室場地借用申請表在哪下載」因此找不到檔案庫裡的申請表）。(法規 unit, FAQ unit)
DEPT_TO_MCP_SUPPLEMENT_UNITS = {
    "ope": ("ope", None),
    "ge": ("cge", None),
    "lc": ("lc", None),
}


# AIA 的處室代碼 → MCP 官網內容頁（search_pages）的 unit。只列 MCP 有登記頁面來源的單位；
# 傳入沒有頁面的 unit（例如 lc）會讓工具回錯誤，所以不能直接沿用公告的對應表。
DEPT_TO_MCP_PAGE_UNIT = {
    "ope": "ope",
    "ge": "cge",
    "oaa": "oaa",
    "osa": "osa",
    "hr": "op",
    "oga": "oga",
    "ord": "ord",
    "oa": "oa",
    "lib": "library",
    "cic": "cic",
    "oia": "oia",
    "eec": "eec",
    "alu": "alumni",
    "sus": "sustainable",
    "edusp": "edusp",
    "os": "os",
    "pres": "president",
    "vpa": "vice-president-academic",
    "vpad": "vice-president-administration",
    "vpf": "vice-president-financial",
    "cob": "business",  # 商學院網站的內容頁
    "lc": "lc",  # 語言中心網站的內容頁（2026-10-15 加入 lc-site-pages）
    "mis": "mis",  # 資管所網站的固定頁面
    "dba": "dba", "coop": "coop", "acc": "acc", "stat": "stat",  # 商學院所屬學系網站的內容頁
    "lsm": "lsm", "giib": "giib", "dma": "dma",
    "iemba": "iemba", "gmba": "gmba", "fintech": "fintech", "ebrc": "ebrc", "ccs": "ccs",
    "coss": "social-sciences",
    "econ": "econ",
    "soc": "sociology", "sw": "sw", "crm": "crm",
    "colaw": "law", "law": "lawdept",
    "copa": "public-affairs", "pa": "pa", "finc": "finc", "rebe": "rebe", "up": "up", "inrm": "inrm",
    "coecs": "computer-science", "csie": "csie", "ce": "ce", "ee": "ee",
    "coh": "humanities", "cl": "cl", "history": "history", "dafl": "dafl", "fach": "fach",
    "icsi": "icsi", "ipug": "ipug", "aiam": "aiam", "ssdm": "ssdm", "itcsl": "itcsl", "clc": "clc",
    "tec": "tec", "cgcss": "cgcss", "pubfin": "pubfin", "haishan": "haishan", "ai4x": "ai4x",
    "beo": "beo", "ir": "ir",
}


# MCP 單位代碼 → AIA 處室（現任主管資料的 unit 換回 AIA 處室，用來決定查哪個處室）
MCP_UNIT_TO_DEPT = {unit: dept for dept, unit in DEPT_TO_MCP_PAGE_UNIT.items()}


class McpUnavailable(Exception):
    """MCP 關閉、連不上、逾時或回傳錯誤。"""


def mcp_url() -> str:
    return os.environ.get("MCP_URL", DEFAULT_MCP_URL).strip() or DEFAULT_MCP_URL


def announcements_enabled() -> bool:
    """預設開啟；設 MCP_ANNOUNCEMENTS=0 可立即改回只用本機資料。"""
    return os.environ.get("MCP_ANNOUNCEMENTS", "1").strip().lower() not in ("0", "false", "off")


def records_enabled() -> bool:
    """法規、常見問答改查 MCP。預設關閉；評估通過後設 MCP_REGULATIONS=1 才開啟。"""
    return os.environ.get("MCP_REGULATIONS", "0").strip().lower() in ("1", "true", "on")


def call_tool(name: str, arguments: Dict[str, Any], *, session: Optional[requests.Session] = None) -> Dict[str, Any]:
    """呼叫一個 MCP 工具，回傳 structuredContent。"""
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}}
    http = session or requests
    try:
        resp = http.post(
            mcp_url(),
            data=json.dumps(body),
            headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream"},
            timeout=TIMEOUT_SECONDS,
        )
    except requests.RequestException as exc:
        raise McpUnavailable(f"request failed: {type(exc).__name__}") from exc
    if resp.status_code != 200:
        raise McpUnavailable(f"HTTP {resp.status_code}")
    try:
        payload = resp.json()
    except ValueError as exc:
        raise McpUnavailable("response is not JSON") from exc
    result = payload.get("result") if isinstance(payload, dict) else None
    if not isinstance(result, dict) or result.get("isError") or not isinstance(result.get("structuredContent"), dict):
        raise McpUnavailable("tool returned an error")
    return result["structuredContent"]


def sync_time(freshness: Any) -> Optional[str]:
    """這批資料最後一次完整同步的時間（ISO）。有多個處室時取最早的，避免把舊資料說成新的。"""
    times = [f.get("lastSuccessAt") for f in (freshness or []) if isinstance(f, dict) and f.get("lastSuccessAt")]
    return min(times) if times else None
