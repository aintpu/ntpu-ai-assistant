"""Offline integration checks for all fourteen supplied FAQ corpora."""
import ast
import json
from pathlib import Path
import re
import typing
import unittest

from conversation_guardrail import (
    OFFICE_NAMES, VALID_OFFICES, ConversationState, _normalize_office,
    run_scope_guardrail,
)
from office_catalog import FAQ_OFFICES, MCP_ONLY_OFFICES
from system_faq import QueryDomain, SystemFAQRetriever, should_route_system

ROOT = Path(__file__).resolve().parents[1]
# 2026-10-15 移除網路爬蟲轉成的 FAQ：只剩研發處提供的 19 題；其他單位仍是 FAQ_OFFICES 裡的單位，只是沒有 FAQ 檔
EXPECTED = dict(ord=19)
FAQ_UNITS = {"ord", "oa", "lib", "cic", "oia", "eec", "alu", "sus", "edusp", "os", "vpa", "vpad", "vpf", "pres"}


def unavailable(*args, **kwargs):
    raise RuntimeError('Offline classifier')


class AddedOfficeTests(unittest.TestCase):
    def test_actual_backend_faq_parser_preserves_all_questions_answers_and_urls(self):
        # Execute the production parsing function without importing provider clients.
        module = ast.parse((ROOT / 'agentic_v2_5_4high.py').read_text())
        functions = [node for node in module.body if isinstance(node, ast.FunctionDef)
                     and node.name in {'split_pages', 'parse_news_blocks', 'parse_faqs', 'parse_all_content'}]
        namespace = dict(List=typing.List, Dict=typing.Dict, Any=typing.Any,
                         Tuple=typing.Tuple, re=re,
                         # 這裡驗證解析本身不漏題，停用清單另由 test_added_office_backend 驗證
                         RETIRED_FAQ_IDS=set(),
                         H1_RE=re.compile(r'^#\s+(.+?)\s*$', re.M),
                         H3_RE=re.compile(r'^###\s+(.+?)\s*$', re.M))
        exec(compile(ast.Module(body=functions, type_ignores=[]), '<parser>', 'exec'), namespace)
        manifest = json.loads((ROOT / 'crawler_data/office_faq_manifest.json').read_text())
        self.assertEqual(sum(EXPECTED.values()), 19)
        self.assertEqual(set(manifest), set(EXPECTED))
        for code, count in EXPECTED.items():
            with self.subTest(code=code):
                path = ROOT / 'crawler_data' / f'{code}_faq.md'
                text = path.read_text()
                self.assertTrue(text.startswith('# 常見問題\n'))
                faqs = namespace['parse_all_content'](text)['faqs']
                self.assertEqual(len(faqs), count)
                self.assertEqual([(r['question'], r['url']) for r in faqs],
                                 [(r['question'], r['url']) for r in manifest[code]['records']])
                self.assertTrue(all(r['answer'].strip() for r in faqs))
                self.assertTrue(all('來源網址：' not in r['answer'] for r in faqs))

    def test_catalog_contract_and_state(self):
        self.assertEqual(set(FAQ_OFFICES), FAQ_UNITS)
        self.assertEqual(len(VALID_OFFICES), 63)
        for code, (zh, en, _) in {**FAQ_OFFICES, **MCP_ONLY_OFFICES}.items():
            with self.subTest(code=code):
                self.assertEqual(OFFICE_NAMES[code], zh)
                self.assertEqual(QueryDomain(code.upper()).value, code.upper())
                self.assertEqual(_normalize_office(zh), code)
                self.assertEqual(_normalize_office(en), code)
                state = ConversationState.from_value({'active_office': code})
                self.assertEqual(state.active_office, code)

    def test_academic_routing_cases_offline(self):
        cases = json.loads((ROOT / 'evaluate/routing_cases.json').read_text())['cases']
        ids = {f'R{i}' for i in range(116, 136)}
        selected = [case for case in cases if case['id'] in ids]
        self.assertEqual(len(selected), 20)
        for case in selected:
            with self.subTest(case=case['id']):
                result = run_scope_guardrail(case['question'], {}, unavailable, retries=0)
                self.assertEqual(result.status, 'IN_SCOPE')
                self.assertIn(result.office_hint, case['accept'])

    def test_gmba_is_one_program_under_both_colleges(self):
        from conversation_guardrail import _office_hierarchy
        hierarchy = _office_hierarchy()
        for college, label in [('icsi', 'ICSI'), ('cob', '商學院')]:
            with self.subTest(college=college):
                self.assertRegex(hierarchy, rf'{college}=[^；。]*gmba=')
                query = f'{label} 的 GMBA 有哪些課程？'
                def guess(*args, **kwargs):
                    return json.dumps({'status': 'IN_SCOPE', 'office_hint': college,
                                       'confidence': 0.95, 'reason': ''})
                self.assertEqual(run_scope_guardrail(query, {}, guess, retries=0).office_hint, 'gmba')

    def test_short_academic_codes_match_whole_words(self):
        for query, code in [('CL師資', 'cl'), ('EE 課程', 'ee'), ('Department of History', 'history'),
                            ('Chinese Language Center', 'clc'), ('Smart Healthcare Management', 'aiam')]:
            with self.subTest(query=query):
                self.assertEqual(run_scope_guardrail(query, {}, unavailable, retries=0).office_hint, code)
        for query in ('class schedule', 'degree requirements', 'free clubs', 'weekly classes',
                      'freshman', 'school history'):
            with self.subTest(query=query):
                self.assertNotIn(run_scope_guardrail(query, {}, unavailable, retries=0).office_hint,
                                 {'cl', 'ee', 'aiam', 'history'})

    def test_explicit_office_routes_and_system_faq_does_not_intercept(self):
        retriever = SystemFAQRetriever(ROOT / 'system_content.json')
        for code, (name, _, _) in FAQ_OFFICES.items():
            query = f'{name}的聯絡方式是什麼？'
            with self.subTest(code=code):
                decision = run_scope_guardrail(query, {}, unavailable, retries=0)
                self.assertEqual((decision.status, decision.office_hint), ('IN_SCOPE', code))
                self.assertFalse(should_route_system(query, retriever.best(query), threshold=0.56))

    def test_school_anniversary_routes_to_sports_office(self):
        # 校慶日期與系列活動公告由體育室發布；以前「校慶是什麼時候」沒有任何關鍵詞而被擋下。
        for query in ('我想問校慶在何時', '校慶是什麼時候', '校慶趣味競賽'):
            with self.subTest(query=query):
                decision = run_scope_guardrail(query, {}, unavailable, retries=0)
                self.assertEqual((decision.status, decision.office_hint), ('IN_SCOPE', 'ope'))
        decision = run_scope_guardrail('秘書室的校慶業務由誰負責？', {}, unavailable, retries=0)
        self.assertEqual(decision.office_hint, 'os')

    def test_representative_business_queries(self):
        examples = {
            'ord': '研發處的研究倫理審查怎麼申請？',
            'oa': '主計室經費報支服務在哪裡？',
            'lib': '圖書館借書可以續借嗎？',
            'cic': '資訊中心的 VPN 如何使用？',
            'oia': '國際事務處赴外交換如何申請？',
            'eec': '進修暨推廣部隨班附讀怎麼申請？',
            'alu': '校友證怎麼申請？',
            'sus': '永續報告書在哪裡？',
            'edusp': '高教深耕辦公室怎麼聯絡？',
            'os': '秘書室的校務建言如何提出？',
            'vpa': '現任學術副校長是誰？',
            'vpad': '現任行政副校長是誰？',
            'vpf': '財務暨永續發展副校長室怎麼聯絡？',
            'pres': '現任校長是誰？',
        }
        examples_extra = {
            '北大校長是誰': 'pres',
            '國立臺北大學的校長是誰？': 'pres',
            '與校長有約怎麼報名？': 'os',
            '副校長有哪些？': 'pres',
            '北大的副校長是誰': 'pres',
            '學術副校長是誰': 'vpa',
            '財務副校長怎麼聯絡': 'vpf',
            '學術副校長和行政副校長是誰': 'pres',
            '學術副校長室跟財務暨永續發展副校長室怎麼聯絡': 'pres',
        }
        for query, code in examples_extra.items():
            with self.subTest(query=query):
                decision = run_scope_guardrail(query, {}, unavailable, retries=0)
                self.assertEqual((decision.status, decision.office_hint), ('IN_SCOPE', code))
        for code, query in examples.items():
            with self.subTest(code=code):
                decision = run_scope_guardrail(query, {}, unavailable, retries=0)
                self.assertEqual((decision.status, decision.office_hint), ('IN_SCOPE', code))

    def test_unnamed_vice_president_outranks_model_office_guess(self):
        for query in ('副校長有哪些？', '北大校長是誰'):
            with self.subTest(query=query):
                guess = lambda *a, **k: json.dumps({
                    'status': 'IN_SCOPE', 'office_hint': 'vpad', 'confidence': 0.9, 'reason': '',
                })
                decision = run_scope_guardrail(query, {'raw_query': query}, guess, retries=0)
                self.assertEqual((decision.status, decision.office_hint), ('IN_SCOPE', 'pres'))

    def test_pronoun_followup_keeps_verified_leader_topic(self):
        from conversation_guardrail import ConversationState, resolve_conversation
        state = ConversationState(
            active_office='pres', active_topic='學術副校長和行政副校長是誰', scope_verified=True,
        )
        history = [
            {'role': 'user', 'content': '學術副校長和行政副校長是誰'},
            {'role': 'assistant', 'content': '學術副校長：陳宥杉；行政副校長：張玉山'},
        ]
        # The resolver model misreads the turn as a fresh, unrelated query.
        resolver = lambda *a, **k: json.dumps({
            'is_followup': False, 'topic_changed': True, 'standalone_query': '他們怎麼聯絡',
            'inherited_office': None, 'topic': '他們怎麼聯絡', 'confidence': 0.6,
        })
        scope_out = lambda *a, **k: json.dumps({
            'status': 'OUT_OF_SCOPE', 'office_hint': None, 'confidence': 0.8, 'reason': '',
        })
        for query in ('他們怎麼聯絡', '那他們的研究領域呢', '他的學歷？'):
            with self.subTest(query=query):
                resolution = resolve_conversation(query, history, state, resolver, retries=0)
                self.assertTrue(resolution.is_followup)
                self.assertIn('副校長', resolution.standalone_query)
                context = {**state.to_dict(), 'raw_query': query,
                           'resolved_is_followup': True, 'resolved_topic_changed': False,
                           'resolved_confidence': resolution.confidence,
                           'resolved_followup_basis': resolution.followup_basis}
                decision = run_scope_guardrail(resolution.standalone_query, context, scope_out, retries=0)
                self.assertEqual((decision.status, decision.office_hint), ('IN_SCOPE', 'pres'))
        for query in ('他們附近的餐廳呢', '那附近的餐廳呢'):
            with self.subTest(query=query):
                resolution = resolve_conversation(query, history, state, resolver, retries=0)
                context = {**state.to_dict(), 'raw_query': query}
                decision = run_scope_guardrail(resolution.standalone_query, context, scope_out, retries=0)
                self.assertEqual(decision.status, 'OUT_OF_SCOPE')

    def test_scope_prompt_describes_every_faq_office(self):
        from conversation_guardrail import _scope_prompt
        system = _scope_prompt('那他們的研究領域呢', {})[0]['content']
        for code, (zh, _en, keywords) in FAQ_OFFICES.items():
            self.assertIn(f'{code}={zh}（{keywords[0]}', system)
        self.assertIn('研究領域', system)

    def test_frontend_and_system_coverage_match_router(self):
        content = json.loads((ROOT / 'system_content.json').read_text())
        self.assertEqual(set(content['service']['supported_offices_zh']), set(OFFICE_NAMES.values()))
        about = (ROOT / 'front_end/sports-ai-chat/public/about.html').read_text()
        page = (ROOT / 'front_end/sports-ai-chat/app/page.js').read_text()
        for zh, en, _ in FAQ_OFFICES.values():
            self.assertIn(zh, about)
            self.assertIn(en, about)
        # 聊天首頁只放單位數與分類摘要（完整清單在系統說明頁，2026-11-16 使用者要求精簡）
        self.assertIn(f'支援 {len(OFFICE_NAMES)} 個單位', page)
        self.assertIn('系統說明', page)


if __name__ == '__main__':
    unittest.main()
