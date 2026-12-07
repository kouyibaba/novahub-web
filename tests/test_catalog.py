import concurrent.futures
import json
import pathlib
import tempfile
import threading
import time
import unittest
from unittest import mock

import catalog


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = str(pathlib.Path(self.temp.name) / 'catalog.db')
        self.seeds = [{'id': 'a', 'name': 'A', 'api': 'https://a.example/api.php/provide/vod'}]
        self.cat = catalog.Catalog(self.path, seeds=self.seeds, default_subscription=False)

    def tearDown(self):
        self.temp.cleanup()

    def test_seed_disable_survives_restart_and_subscription(self):
        self.cat.set_enabled('a', False)
        self.cat.ingest(self.seeds)
        other = catalog.Catalog(self.path, seeds=self.seeds, default_subscription=False)
        self.assertFalse(other.sources()[0]['enabled'])

    def test_formats_ignore_executable_sources_and_private_urls(self):
        data = {'sites': [{'key': 'ok', 'name': 'normal', 'type': 1, 'api': 'https://good.example/api.php'},
                          {'name': 'spider', 'type': 3, 'api': 'csp_Bad'},
                          {'name': 'local', 'api': 'http://127.0.0.1/api.php'}]}
        self.assertEqual(len(catalog.parse_subscription(data)), 1)
        with self.assertRaises(ValueError):
            catalog.parse_subscription({'sources': []})
        with self.assertRaises(ValueError):
            catalog.parse_subscription({'sources': self.seeds * 101})

    def test_failed_feed_retains_last_good_sources(self):
        self.cat.add_subscription('test', 'https://feed.example/list.json')
        with mock.patch.object(self.cat, '_request', return_value=(200, b'{"sources":[]}', '', '')):
            self.cat.refresh_subscriptions()
        self.assertEqual([x['id'] for x in self.cat.sources() if x['enabled']], ['a'])
        self.assertIn('ValueError', self.cat.status()['subscriptions'][0]['error'])

    def test_candidate_requires_two_separated_rounds_and_rollback(self):
        self.cat.ingest([{'name': 'B', 'api': 'https://b.example/api.php'}])
        candidate = next(x for x in self.cat.sources() if x['id'] != 'a')
        with mock.patch.object(self.cat, '_probe', return_value=(True, 100)):
            self.cat.check_sources(now=1000)
            self.cat.check_sources(now=1001)
            self.assertFalse(next(x for x in self.cat.sources() if x['id'] == candidate['id'])['enabled'])
            self.cat.check_sources(now=2801)
        self.assertTrue(next(x for x in self.cat.sources() if x['id'] == candidate['id'])['enabled'])
        self.cat.rollback()
        self.assertFalse(next(x for x in self.cat.sources() if x['id'] == candidate['id'])['enabled'])

    def test_private_alias_is_isolated_and_conflict_does_not_override(self):
        legacy = [{'id': 'custom', 'name': 'private', 'api': 'https://private.example/api.php'}]
        self.cat.migrate_private(7, legacy)
        private = self.cat.resolve('custom', 7)
        self.assertEqual(private['owner'], 7)
        self.assertIsNone(self.cat.resolve('custom', 8))
        self.assertIsNone(self.cat.resolve(private['id'], 8))
        self.cat.migrate_private(7, [{'id': 'custom', 'api': 'https://other.example/api.php'}])
        self.assertIsNone(self.cat.resolve('custom', 7), 'ambiguous alias must become unavailable')
        with self.cat.connection() as c:
            self.assertEqual(c.execute('SELECT count(*) FROM catalog_alias_conflicts').fetchone()[0], 2)
        self.assertEqual(len(self.cat.sources()), 1)

    def test_search_cache_coalesces_and_redacts_source_urls(self):
        calls = []
        def fetch(*args, **kwargs):
            calls.append(args[0]); time.sleep(.04)
            return 200, json.dumps({'list': [{'vod_id': 1, 'vod_name': '测试', 'vod_year': '2026', 'type_name': '电影'}]}).encode(), '', ''
        with mock.patch.object(self.cat, '_request', side_effect=fetch):
            with concurrent.futures.ThreadPoolExecutor(4) as pool:
                results = list(pool.map(lambda _: self.cat.search('测试'), range(4)))
            self.cat.search('测试')
        self.assertEqual(len(calls), 1)
        self.assertEqual(results[0]['items'][0]['srcId'], 'c:a')
        self.assertNotIn('a.example', json.dumps(results))

    def test_search_budgets_and_shared_global_limit(self):
        self.cat.ingest([{'name': str(i), 'api': f'https://s{i}.example/api.php'} for i in range(12)])
        with self.cat.connection() as c:
            c.execute("UPDATE catalog_sources SET state='active'")
        lock = threading.Lock(); active = 0; peak = 0; calls = 0
        def fetch(*args, **kwargs):
            nonlocal active, peak, calls
            with lock: active += 1; peak = max(peak, active); calls += 1
            time.sleep(.025)
            with lock: active -= 1
            return 200, b'{"list":[]}', '', ''
        with mock.patch.object(catalog.safe_http, 'request', side_effect=fetch):
            self.cat.search('one')
            self.assertLessEqual(peak, 3); self.assertLessEqual(calls, 8)
            peak = 0
            with concurrent.futures.ThreadPoolExecutor(4) as pool:
                list(pool.map(self.cat.search, ['two', 'three', 'four', 'five']))
            self.assertLessEqual(peak, 6)

    def test_conservative_merge_keeps_unknown_year_and_different_seasons(self):
        items = [{'name': '剧', 'year': year, 'typeName': '剧集', 'lang': '国语', 'season': season, 'srcId': str(i), 'id': '1'}
                 for i, (year, season) in enumerate([('2026', '1'), ('2026', '1'), ('2026', '2'), ('', '1'), ('', '1')])]
        merged = catalog.merge_items(items)
        self.assertEqual(len(merged), 4)
        self.assertEqual(len(merged[0]['routes']), 2)

    def test_feedback_requires_recent_issued_ticket_and_only_once(self):
        self.assertFalse(self.cat.feedback(1, {'ticket': 'invented', 'ok': False}))
        self.assertEqual(self.cat.sources()[0]['failures'], 0)

    def test_empty_list_and_html_media_never_promote_candidate(self):
        with mock.patch.object(self.cat, '_api', return_value=[]):
            with self.assertRaises(ValueError): self.cat._probe(self.cat.sources()[0])
        row = {'vod_id': '1', 'vod_play_url': '正片$https://cdn.example/x.m3u8'}
        with mock.patch.object(self.cat, '_api', return_value=[row]), mock.patch.object(self.cat, '_request', return_value=(200, b'<html>blocked</html>', '', 'https://cdn.example/x.m3u8')):
            with self.assertRaises(ValueError): self.cat._probe(self.cat.sources()[0])

    def test_episodes_prefers_high_definition_and_paused_source_recovers(self):
        row = {
            'vod_play_from': 'sdline$$$1080P蓝光',
            'vod_play_url': '第1集$https://cdn.example/sd/1.mp4#第2集$https://cdn.example/sd/2.mp4$$$第1集$https://cdn.example/1080/1.m3u8#第2集$https://cdn.example/1080/2.m3u8',
        }
        eps = catalog.Catalog._episodes(row)
        self.assertEqual(len(eps), 2)
        self.assertIn('1080/1.m3u8', eps[0]['url'])

        with self.cat.connection() as c:
            c.execute("UPDATE catalog_sources SET state='paused', failures=3, checked_at=999999 WHERE id='a'")
        with mock.patch.object(self.cat, '_probe', return_value=(True, 80)):
            self.cat.check_sources(now=1000, force=True)
        src_a = next(x for x in self.cat.sources() if x['id'] == 'a')
        self.assertEqual(src_a['state'], 'active')
        self.assertTrue(src_a['enabled'])

    def test_multiple_promotions_rollback_to_previous_whole_batch(self):
        self.cat.ingest([{'api': 'https://b.example/api.php'}, {'api': 'https://c.example/api.php'}])
        with mock.patch.object(self.cat, '_probe', return_value=(True, 10)):
            self.cat.check_sources(now=1000); self.cat.check_sources(now=2801)
        self.assertEqual(sum(x['enabled'] for x in self.cat.sources()), 3)
        self.cat.rollback()
        self.assertEqual(sum(x['enabled'] for x in self.cat.sources()), 1)

    def test_overload_queue_is_bounded(self):
        for _ in range(8): self.assertTrue(self.cat.query_slots.acquire(False))
        try:
            with self.assertRaises(catalog.BusyError): self.cat.search('overload')
        finally:
            for _ in range(8): self.cat.query_slots.release()

    def test_subscription_uses_conditional_requests_and_backoff(self):
        self.cat.add_subscription('test', 'https://feed.example/list.json')
        good=json.dumps({'sources':self.seeds}).encode()
        with mock.patch.object(self.cat,'_request',return_value=(200,good,'','',{'etag':'"v1"'})):
            self.cat.refresh_subscriptions()
        with mock.patch.object(self.cat,'_request',return_value=(304,b'','','',{})) as request:
            self.cat.refresh_subscriptions(force=True)
            self.assertEqual(request.call_args.kwargs['headers']['If-None-Match'],'"v1"')
        with mock.patch.object(self.cat,'_request',side_effect=ValueError('bad')):
            self.cat.refresh_subscriptions(force=True)
        with mock.patch.object(self.cat,'_request') as request:
            self.cat.refresh_subscriptions(force=True)
            request.assert_not_called()

    def test_search_stops_expanding_after_sufficient_results(self):
        self.cat.ingest([{'api':f'https://x{i}.example/api.php'} for i in range(8)])
        with self.cat.connection() as c:c.execute("UPDATE catalog_sources SET state='active'")
        payload=json.dumps({'list':[{'vod_id':i,'vod_name':f'film{i}'} for i in range(30)]}).encode()
        with mock.patch.object(self.cat,'_request',return_value=(200,payload,'','')) as request:
            self.cat.search('film')
            self.assertLessEqual(request.call_count,3)

    def test_canonical_search_identity_cannot_resolve_to_legacy_alias(self):
        self.cat.migrate_private(7,[{'id':'a','api':'https://private.example/api.php'}])
        row=catalog.Catalog._item({'vod_id':'1','vod_name':'public'},'a')
        self.assertEqual(self.cat.resolve(row['srcId'],7)['api'],self.seeds[0]['api'])
        self.assertEqual(self.cat.resolve('a',7)['owner'],7)

    def test_private_compatibility_sources_are_not_search_candidates(self):
        self.cat.migrate_private(7,[{'id':'private','api':'https://private.example/api.php'}])
        self.assertTrue(all(s['owner']==0 for s in self.cat._eligible(7)))

    def test_304_continues_persistent_subscription_batch(self):
        self.cat.add_subscription('large','https://feed.example/large.json')
        payload=json.dumps({'sources':[{'api':f'https://feed{i}.example/api.php'} for i in range(45)]}).encode()
        with mock.patch.object(self.cat,'_request',return_value=(200,payload,'','',{'etag':'v1'})):
            self.cat.refresh_subscriptions()
        self.assertEqual(len(self.cat.sources()),21)
        other=catalog.Catalog(self.path,seeds=self.seeds,default_subscription=False)
        with mock.patch.object(other,'_request',return_value=(304,b'','','',{})):
            other.refresh_subscriptions(force=True)
        self.assertEqual(len(other.sources()),41)

    def test_public_same_query_coalesces_across_accounts_and_bounds_waiters(self):
        started=threading.Event();release=threading.Event();calls=[]
        def request(*args,**kw):
            calls.append(args[0]);started.set();release.wait(2);return 200,b'{"list":[]}', '', ''
        with mock.patch.object(self.cat,'_request',side_effect=request), concurrent.futures.ThreadPoolExecutor(2) as pool:
            first=pool.submit(self.cat.search,'same',1);self.assertTrue(started.wait(1))
            for _ in range(16):self.assertTrue(self.cat.waiter_slots.acquire(False))
            try:
                with self.assertRaises(catalog.BusyError):self.cat.search('same',2)
            finally:
                for _ in range(16):self.cat.waiter_slots.release()
            second=pool.submit(self.cat.search,'same',2);release.set();first.result();second.result()
        self.assertEqual(len(calls),1)

    def test_adult_filtering_and_cache_isolation(self):
        self.assertFalse(catalog.is_adult_item({'name': '午夜凶铃', 'typeName': '恐怖片'}))
        self.assertFalse(catalog.is_adult_item({'name': 'Avatar', 'typeName': '科幻片'}))
        self.assertFalse(catalog.is_adult_item({'name': '福利院', 'typeName': '剧情片'}))
        self.assertTrue(catalog.is_adult_item({'name': '普通标题', 'typeName': '伦理片'}))
        self.assertTrue(catalog.is_adult_item({'name': '极品AV女优新作', 'typeName': '日本'}))

        payload = json.dumps({
            'list': [
                {'vod_id': 1, 'vod_name': '正常动作片', 'vod_year': '2026', 'type_name': '动作片', 'vod_lang': '国语', 'vod_season': '1'},
                {'vod_id': 2, 'vod_name': '午夜凶铃', 'vod_year': '1998', 'type_name': '恐怖片', 'vod_lang': '日语', 'vod_season': '1'},
                {'vod_id': 3, 'vod_name': '深夜福利', 'vod_year': '2026', 'type_name': '伦理片', 'vod_lang': '国语', 'vod_season': '1'},
                {'vod_id': 4, 'vod_name': '无码高清精选', 'vod_year': '2026', 'type_name': '日本', 'vod_lang': '日语', 'vod_season': '1'},
            ]
        }).encode()
        with mock.patch.object(self.cat, '_request', return_value=(200, payload, '', '')) as req:
            safe_res = self.cat.search('测试')
            self.assertEqual([x['name'] for x in safe_res['items']], ['正常动作片', '午夜凶铃'])
            # 同一查询在不同 adult 开关下缓存互不污染，再次切换 allow_adult=True 会重新拉取并返回完整条目
            adult_res = self.cat.search('测试', allow_adult=True)
            self.assertEqual(len(adult_res['items']), 4)
            self.assertEqual(req.call_count, 2)
            # 各自再次查询均命中各自缓存，不再发起新请求
            self.assertEqual(len(self.cat.search('测试')['items']), 2)
            self.assertEqual(len(self.cat.search('测试', allow_adult=True)['items']), 4)
            self.assertEqual(req.call_count, 2)

    def test_public_sources_categories_and_list_redact_api_urls(self):
        self.cat.ingest([{'name': '成人资源', 'api': 'https://adult.example/api.php'}])
        with self.cat.connection() as c:
            c.execute("UPDATE catalog_sources SET state='active'")

        safe_sources = self.cat.public_sources(allow_adult=False)
        all_sources = self.cat.public_sources(allow_adult=True)
        self.assertEqual([s['name'] for s in safe_sources], ['A'])
        self.assertEqual(len(all_sources), 2)
        self.assertNotIn('a.example', json.dumps(all_sources))
        self.assertNotIn('adult.example', json.dumps(all_sources))

        cat_payload = json.dumps({
            'class': [
                {'type_id': 1, 'type_name': '电影', 'type_pid': 0},
                {'type_id': 2, 'type_name': '电视剧', 'type_pid': 0},
                {'type_id': 99, 'type_name': '福利片', 'type_pid': 0},
            ],
            'list': []
        }).encode()
        list_payload = json.dumps({
            'page': 1,
            'pagecount': 3,
            'total': 50,
            'list': [
                {'vod_id': 10, 'vod_name': '科幻大片', 'type_name': '电影'},
                {'vod_id': 11, 'vod_name': '不可描述', 'type_name': '伦理片'},
            ]
        }).encode()

        def fake_req(url, **kw):
            if 'ac=list' in url:
                return 200, cat_payload, '', ''
            if 't=1' in url and 'pg=2' in url:
                return 200, list_payload, '', ''
            return 200, '{"class":[],"list":[{"vod_id":1,"vod_name":"x","type_id":5,"type_name":"动漫"}]}'.encode(), '', ''

        with mock.patch.object(self.cat, '_request', side_effect=fake_req):
            cats_safe = self.cat.list_categories('c:a', allow_adult=False)
            cats_adult = self.cat.list_categories('c:a', allow_adult=True)
            self.assertEqual([c['name'] for c in cats_safe['categories']], ['电影', '电视剧'])
            self.assertEqual([c['name'] for c in cats_adult['categories']], ['电影', '电视剧', '福利片'])
            self.assertNotIn('a.example', json.dumps(cats_adult))

            page_safe = self.cat.list_videos('c:a', type_id='1', page=2, allow_adult=False)
            page_adult = self.cat.list_videos('c:a', type_id='1', page=2, allow_adult=True)
            self.assertEqual([x['name'] for x in page_safe['items']], ['科幻大片'])
            self.assertEqual(len(page_adult['items']), 2)
            self.assertTrue(page_safe['hasMore'])
            self.assertEqual(page_safe['pagecount'], 3)
            self.assertEqual(page_safe['items'][0]['routes'], [{'srcId': 'c:a', 'id': '10'}])
            self.assertNotIn('a.example', json.dumps(page_adult))

    def test_adult_source_hiding_dedupe_and_home_aggregation(self):
        self.cat.ingest([
            {'name': '森林资源', 'api': 'https://slapibf.com/api.php/provide/vod/'},
            {'name': '红牛资源', 'api': 'https://www.hongniuzy2.com/api.php/provide/vod/'},
            {'name': '紅牛資源', 'api': 'https://hongniuzy2.com/api.php/provide/vod/'},
            {'name': '神秘站点', 'api': 'https://mystery-site.example/api.php/provide/vod/'},
            {'name': '正常站点B', 'api': 'https://normal-b.example/api.php/provide/vod/'},
            {'name': '正常站点C', 'api': 'https://normal-c.example/api.php/provide/vod/'},
        ])
        with self.cat.connection() as c:
            c.execute("UPDATE catalog_sources SET state='active'")

        safe_names = [s['name'] for s in self.cat.public_sources(allow_adult=False)]
        all_names = [s['name'] for s in self.cat.public_sources(allow_adult=True)]
        self.assertNotIn('森林资源', safe_names)
        self.assertIn('森林资源', all_names)
        # 繁简重复“红牛资源”与“紅牛資源”应只保留 1 个
        self.assertEqual(sum(1 for n in safe_names if '红牛' in n or '紅牛' in n), 1)

        # 动态分类识别：未知名称站点若 >=35% 分类为 18+，立即自动持久化打标并屏蔽
        mystery = next(s for s in self.cat.sources() if s['name'] == '神秘站点')
        mystery_cat_payload = json.dumps({
            'class': [
                {'type_id': 1, 'type_name': '精品电影'},
                {'type_id': 2, 'type_name': '亚洲无码'},
                {'type_id': 3, 'type_name': '人妻熟女'},
            ],
            'list': []
        }).encode()
        with mock.patch.object(self.cat, '_request', return_value=(200, mystery_cat_payload, '', '')):
            res_safe = self.cat.list_categories('c:' + mystery['id'], allow_adult=False)
            self.assertEqual(res_safe['categories'], [])
        self.assertNotIn('神秘站点', [s['name'] for s in self.cat.public_sources(allow_adult=False)])
        self.assertIn('神秘站点', [s['name'] for s in self.cat.public_sources(allow_adult=True)])

        # 验证「全部热门」跨节点聚合：多站共同出现的片排在最前，单站影片轮询交错来自多节点
        def multi_home_req(url, **kw):
            if 'a.example' in url:
                rows = [
                    {'vod_id': 1, 'vod_name': '热播大片', 'vod_year': '2026', 'type_name': '电影', 'vod_pic': 'https://img.example/1.jpg'},
                    {'vod_id': 2, 'vod_name': 'A站独播一', 'vod_year': '2026', 'type_name': '电影', 'vod_pic': 'https://img.example/2.jpg'},
                    {'vod_id': 3, 'vod_name': 'A站独播二', 'vod_year': '2026', 'type_name': '电影', 'vod_pic': 'https://img.example/3.jpg'},
                ]
            elif 'normal-b.example' in url:
                rows = [
                    {'vod_id': 11, 'vod_name': '热播大片 1080P', 'vod_year': '2026', 'type_name': '剧情片', 'vod_pic': 'https://img.example/1b.jpg'},
                    {'vod_id': 12, 'vod_name': 'B站独播一', 'vod_year': '2026', 'type_name': '电影', 'vod_pic': 'https://img.example/4.jpg'},
                ]
            elif 'normal-c.example' in url:
                rows = [
                    {'vod_id': 21, 'vod_name': '热播大片', 'vod_year': '2026', 'type_name': '动作片', 'vod_pic': 'https://img.example/1c.jpg'},
                    {'vod_id': 22, 'vod_name': 'C站独播一', 'vod_year': '2026', 'type_name': '电影', 'vod_pic': 'https://img.example/5.jpg'},
                ]
            else:
                rows = []
            return 200, json.dumps({'list': rows}).encode(), '', ''

        with mock.patch.object(self.cat, '_request', side_effect=multi_home_req):
            home = self.cat.search('', allow_adult=False)
        self.assertTrue(home.get('aggregated'))
        names = [x['name'] for x in home['items']]
        self.assertTrue(names[0].startswith('热播大片'))
        self.assertGreaterEqual(len(home['items'][0]['routes']), 2)
        # 单站片单应覆盖来自至少 3 个不同节点（而非全部来自 A 站）
        unique_srcs = {x['srcId'] for x in home['items']}
        self.assertGreaterEqual(len(unique_srcs), 3)


if __name__ == '__main__':
    unittest.main()

