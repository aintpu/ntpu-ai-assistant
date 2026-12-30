"""Build the actual corpus offline and verify department metadata at the index boundary."""
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

os.environ.setdefault('OPENAI_API_KEY', 'test-only-key')
os.environ['NTPU_SKIP_INDEX_BUILD'] = '1'
try:
    import agentic_v2_5_4high as core
    _IMPORT_ERROR = ''
except ModuleNotFoundError as exc:
    _IMPORT_ERROR = str(exc)

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipIf(_IMPORT_ERROR, f'backend dependencies unavailable: {_IMPORT_ERROR}')
class AddedOfficeBackendTests(unittest.TestCase):
    def test_academic_mcp_targets(self):
        client = core.mcp_client
        for code in 'coh cl history dafl fach icsi ipug aiam ssdm itcsl clc ee gmba'.split():
            unit = 'humanities' if code == 'coh' else code
            with self.subTest(code=code):
                self.assertEqual(client.DEPT_TO_MCP_UNIT[code], unit)
                self.assertEqual(client.DEPT_TO_MCP_PAGE_UNIT[code], unit)
                self.assertEqual(client.MCP_UNIT_TO_DEPT[unit], code)
                self.assertEqual(client.DEPT_TO_MCP_RECORD_UNITS[code], (None, None))
                self.assertEqual(unit in core._NO_ATTACHMENT_UNITS, code != 'coh')

    def test_program_is_not_reassigned_to_college(self):
        for query in ('永續創新國際學院的 GMBA 課程', '商學院的 GMBA 課程', 'ICSI GMBA'):
            self.assertEqual(core._named_office(query), 'gmba')
            self.assertIsNone(core.exclusive_keyword_office(query, 'gmba'))

    def test_all_imported_faqs_reach_actual_index_with_correct_department_and_url(self):
        index = core.OPEIndex()
        # Only embeddings and cache writes are mocked; all corpus parsers run.
        with patch.object(index, '_try_load_cache', return_value=False), \
                patch.object(index, '_save_cache') as save, \
                patch.object(core.FAISS, 'from_documents') as embed, \
                patch('builtins.print'):
            index.build()
        manifest = json.loads((ROOT / 'crawler_data/office_faq_manifest.json').read_text())
        embed.assert_called_once()
        self.assertIs(embed.call_args.args[0], index.docs_zh)
        save.assert_called_once()
        for code, spec in manifest.items():
            with self.subTest(code=code):
                docs = [doc for doc in index.docs_zh if doc.metadata.get('dept') == code]
                # 停用清單（crawler_data/retired_faqs.json）裡的題目不進索引
                kept = [row for row in spec['records'] if row['id'] not in core.RETIRED_FAQ_IDS]
                self.assertEqual(len(docs), len(kept))
                self.assertEqual([(doc.metadata['title'], doc.metadata['url']) for doc in docs],
                                 [(row['question'], row['url']) for row in kept])
                self.assertTrue(all(doc.metadata['type'] == 'faq' for doc in docs))
                self.assertIn(spec['name'], core.SYSTEM_STYLE)
                self.assertEqual(core._parse_correction_dept(
                    f'- **所屬處室**：{code}（{spec["name"]}）'), code)
        ids = [doc.metadata['doc_id'] for doc in index.docs_zh]
        self.assertEqual(len(ids), len(set(ids)))

    def test_blocked_message_lists_every_supported_office(self):
        self.assertEqual(len(core.DEPT_NAMES), 68)
        for name in core.DEPT_NAMES.values():
            self.assertIn(name, core._BLOCKED_MSG)

    def test_vice_president_questions_map_to_current_officials(self):
        roster = [{"unit": u, "name": n} for u, n in (("president", "林道通"), ("vice-president-academic", "陳宥杉"),
                  ("vice-president-administration", "張玉山"), ("vice-president-financial", "朱炫璉"), ("os", "胡龍騰"))]
        with patch.object(core, "current_officials_roster", return_value=roster):
            names = lambda q: [o["name"] for o in core.current_officials_for(q)]  # noqa: E731
            self.assertEqual(names("副校長有哪些"), ["陳宥杉", "張玉山", "朱炫璉"])
            self.assertEqual(names("財務副校長是誰"), ["朱炫璉"])
            self.assertEqual(names("校長和副校長是誰"), ["林道通", "陳宥杉", "張玉山", "朱炫璉"])
            self.assertEqual(names("Who is the vice president for academic affairs at NTPU?"), ["陳宥杉"])

    def test_unnamed_vice_president_query_searches_each_vice_president_office(self):
        index = core.OPEIndex()
        with patch.object(index, '_try_load_cache', return_value=False), \
                patch.object(index, '_save_cache'), \
                patch.object(core.FAISS, 'from_documents'), \
                patch('builtins.print'):
            index.build()
        with patch.object(core, 'INDEX', index), \
                patch.object(core, 'retrieve_and_rerank', return_value=[]) as retrieve, \
                patch.object(core, 'check_evidence_sufficiency') as evidence:
            evidence.return_value.sufficient = True
            evidence.return_value.to_dict.return_value = {}
            context = core.tool_search_database('副校長有哪些', dept='pres')
            # 2026-10-15 移除爬蟲轉成的副校長室 FAQ 後，現任副校長姓名改由 MCP 現任主管資料提供（另有測試）
            self.assertEqual([c.kwargs['dept'] for c in retrieve.call_args_list][:3], ['vpa', 'vpad', 'vpf'])
            retrieve.reset_mock()
            context = core.tool_search_database('校長和副校長是誰', dept='pres')
            # 問人：各副校長室之後也查全校已收錄資料（老師建議 一-2-(2)，不只查校長室、副校長室 FAQ）
            self.assertEqual([c.kwargs['dept'] for c in retrieve.call_args_list],
                             ['pres', 'vpa', 'vpad', 'vpf', None])
            # 姓名來自 MCP 現任主管資料（本測試不連 MCP）；這裡只驗證檢索範圍
            # 只問校長：檢索沒撈到「現任校長是誰」時仍固定帶入。
            retrieve.reset_mock()
            context = core.tool_search_database('北大校長是誰', dept='pres')
            self.assertEqual([c.kwargs['dept'] for c in retrieve.call_args_list], ['pres', None])
            self.assertNotIn('陳宥杉', context)


if __name__ == '__main__':
    unittest.main()
