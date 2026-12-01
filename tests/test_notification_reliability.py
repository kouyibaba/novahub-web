import gc
import io
import json
import pathlib
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest import mock

import db
import server


class NotificationReliabilityTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.patch = mock.patch.object(db, 'DB_PATH', str(pathlib.Path(self.tmp.name) / 'test.db'))
        self.patch.start()
        db.init_db()
        with db._conn() as c:
            c.executemany('INSERT INTO users(id,username,pwd_hash,salt,created_at) VALUES(?,?,?, ?,1)',
                          [(1, 'one', 'x', 'x'), (2, 'two', 'x', 'x')])

    def tearDown(self):
        self.patch.stop()
        gc.collect()
        self.tmp.cleanup()

    def watch(self, uid=1, key='private:101', count=10):
        db.set_watch_notify(uid, 'vod', key, True, title='测试剧',
                            meta={'srcId': key.rsplit(':', 1)[0], 'id': key.rsplit(':', 1)[1], 'name': '测试剧'})
        db.record_watch_check('vod', key, count)

    def insert_messages(self, count=1, uid=1):
        with db._conn() as c:
            for n in range(count):
                c.execute("INSERT INTO user_notifications(user_id,item_type,item_key,title,message,created_at) "
                          "VALUES(?, 'novel', ?, '书', '更新', ?)", (uid, str(n), 100 + n))

    def handler(self, body=b'', uid=1):
        class Handler(server.Handler):
            def __init__(self):
                self.headers = {'Content-Length': str(len(body))}
                self.rfile = io.BytesIO(body)
                self.sent = []

            def _current_user(self):
                return {'id': uid}

            def send_json(self, obj, status=200):
                self.sent.append((status, obj))
        return Handler()

    def test_revision_changes_on_merged_event_and_old_revision_cannot_mark_new_event(self):
        self.watch()
        db.record_watch_check('vod', 'private:101', 11)
        first = db.list_notifications(1)
        item = first['items'][0]
        self.assertEqual(item.get('revision'), 1)
        self.assertEqual(item['event_key'], f"{first['source_id']}:{item['id']}:1")
        db.record_watch_check('vod', 'private:101', 12)
        second = db.list_notifications(1)['items'][0]
        self.assertEqual((second['id'], second['revision']), (item['id'], 2))
        self.assertNotEqual(second['event_key'], item['event_key'])
        h = self.handler(json.dumps({'id': item['id'], 'revision': 1}).encode())
        h.handle_notifications_read()
        self.assertEqual(h.sent[0], (200, {'ok': True, 'applied': False, 'unread_count': 1, 'read_items': []}))
        self.assertEqual(db.mark_notifications_read(1, item['id'], revision=2), 0)

    def test_notification_target_survives_unfollow(self):
        self.watch()
        db.record_watch_check('vod', 'private:101', 12)
        db.sync_watch_items_from_payload(1, {'like': []})
        self.assertEqual(db.list_notifications(1)['items'][0]['meta'].get('srcId'), 'private')

    def test_migration_is_repeatable_preserves_rows_and_source_identity(self):
        self.insert_messages()
        first = db.list_notifications(1)
        self.assertTrue(first.get('source_id'))
        db.init_db()
        second = db.list_notifications(1)
        self.assertEqual(first['source_id'], second['source_id'])
        self.assertEqual(first['items'], second['items'])
        self.assertEqual(second['user_id'], 1)
        self.assertNotEqual(second['source_id'], db._get_secret())

    def test_keyset_pagination_unread_filter_and_account_binding(self):
        self.insert_messages(63)
        with db._conn() as c:
            c.execute('UPDATE user_notifications SET read_at=50 WHERE id IN (2,4,6)')
        page = db.list_notifications(1, limit=10, unread_only=True)
        self.assertTrue(page.get('has_more'))
        all_ids = [x['id'] for x in page['items']]
        first_cursor = page['next_cursor']
        while page['has_more']:
            page = db.list_notifications(1, limit=10, unread_only=True, cursor=page['next_cursor'])
            all_ids.extend(x['id'] for x in page['items'])
        self.assertEqual(all_ids, [x for x in range(63, 0, -1) if x not in (2, 4, 6)])
        self.assertIsNone(page['next_cursor'])
        with self.assertRaises(ValueError):
            db.list_notifications(2, cursor=first_cursor, unread_only=True)
        with self.assertRaises(ValueError):
            db.list_notifications(1, cursor=first_cursor)
        with self.assertRaises(ValueError):
            db.list_notifications(1, cursor='garbage')

    def test_all_view_orders_read_items_by_event_time_not_read_time(self):
        self.insert_messages(3)
        with db._conn() as c:
            c.execute('UPDATE user_notifications SET read_at=10 WHERE id=1')
            c.execute('UPDATE user_notifications SET read_at=20 WHERE id=3')
        self.assertEqual([x['id'] for x in db.list_notifications(1)['items']], [2, 3, 1])

    def test_malformed_read_never_marks_any_message(self):
        self.insert_messages()
        bad = [b'', b'{', b'[]', b'null', b'{}', b'{"id":null}', b'{"id":""}',
               b'{"id":"1"}', b'{"id":true}', b'{"id":-1}', b'{"id":[]}',
               b'{"id":1.0}', b'{"id":1,"revision":0}', b'{"id":1,"revision":true}']
        for body in bad:
            with self.subTest(body=body):
                h = self.handler(body)
                h.handle_notifications_read()
                self.assertEqual(h.sent[0][0], 400)
                self.assertEqual(db.list_notifications(1)['unread_count'], 1)

    def test_invalid_utf8_read_cannot_be_silently_repaired_to_all_read(self):
        self.insert_messages()
        h = self.handler(b'{"id":\xff0}')
        h.handle_notifications_read()
        self.assertEqual(h.sent[0][0], 400)
        self.assertEqual(db.list_notifications(1)['unread_count'], 1)

    def test_oversized_ids_are_client_errors_without_modifying_messages(self):
        self.insert_messages()
        h = self.handler(b'{"id":9223372036854775808}')
        h.handle_notifications_read()
        self.assertEqual(h.sent[0][0], 400)
        h = self.handler()
        h.handle_notifications_get({'id': ['9223372036854775808']})
        self.assertEqual(h.sent[0][0], 400)
        self.assertEqual(db.list_notifications(1)['unread_count'], 1)

    def test_scheduler_period_includes_work_duration(self):
        # The scheduler must not add a whole minute after a slow round finishes.
        self.watch()
        times = []
        clock = {'now': 0}
        class StopLoop(BaseException):
            pass
        def sleep(seconds):
            clock['now'] += seconds
            if len(times) == 2:
                raise StopLoop()
        def check(targets):
            times.append(clock['now'])
            clock['now'] += 17
            return 0, 0
        with mock.patch.object(server.threading, 'Thread') as thread, \
                mock.patch.object(server.time, 'monotonic', side_effect=lambda: clock['now']), \
                mock.patch.object(server.time, 'sleep', side_effect=sleep), \
                mock.patch.object(server, '_check_watch_targets', side_effect=check), \
                mock.patch.object(server.db, 'list_due_watch_targets', return_value=[{'item_type': 'vod', 'item_key': 'private:101'}]):
            server._start_watch_update_checker()
            with self.assertRaises(StopLoop):
                thread.call_args.kwargs['target']()
        self.assertEqual(times[1] - times[0], 60)

    def test_same_second_old_id_revision_is_latest_event_in_digest(self):
        with mock.patch.object(db.time, 'time', return_value=1000):
            for n in range(22):
                self.watch(key=f'private:{n}')
                db.record_watch_check('vod', f'private:{n}', 11)
            db.record_watch_check('vod', 'private:0', 12)
        digest = db.get_user_message_digest(1)
        self.assertEqual(digest['latest_item']['id'], 1)
        self.assertEqual(digest['latest_item']['revision'], 2)

    def test_explicit_all_and_legacy_zero_remain_compatible(self):
        for body in (b'{"id":0}', b'{"action":"all"}'):
            self.insert_messages()
            h = self.handler(body)
            h.handle_notifications_read()
            self.assertEqual(h.sent[0][0], 200)
            self.assertEqual(h.sent[0][1].get('applied'), True)
            self.assertEqual(db.list_notifications(1)['unread_count'], 0)

    def test_read_response_snapshots_only_the_versions_actually_changed(self):
        self.insert_messages(3)
        self.insert_messages(uid=2)
        with db._conn() as c:
            c.execute('UPDATE user_notifications SET revision=2 WHERE id=2')
        h = self.handler(b'{"id":1,"revision":1}')
        h.handle_notifications_read()
        self.assertEqual(h.sent[0][1].get('read_items'), [{'id': 1, 'revision': 1}])
        h = self.handler(b'{"action":"all"}')
        h.handle_notifications_read()
        self.assertEqual(h.sent[0][1].get('read_items'), [{'id': 2, 'revision': 2}, {'id': 3, 'revision': 1}])
        self.assertEqual(db.list_notifications(2)['unread_count'], 1)
        h = self.handler(b'{"action":"all"}')
        h.handle_notifications_read()
        self.assertEqual(h.sent[0][1]['read_items'], [])

    def test_read_all_snapshot_excludes_update_waiting_on_its_transaction(self):
        self.watch()
        db.record_watch_check('vod', 'private:101', 11)
        selected = threading.Event()
        writer_ready = threading.Event()
        errors = []
        class ObservedConnection(sqlite3.Connection):
            def execute(connection, sql, *args, **kwargs):
                result = super().execute(sql, *args, **kwargs)
                if sql.startswith('SELECT id,revision FROM user_notifications'):
                    selected.set()
                    if not writer_ready.wait(2):
                        raise AssertionError('concurrent writer did not start')
                return result
        def connection():
            conn = sqlite3.connect(db.DB_PATH, timeout=10, check_same_thread=False, factory=ObservedConnection)
            conn.row_factory = sqlite3.Row
            conn.execute('PRAGMA journal_mode=WAL')
            return conn
        def update():
            try:
                if not selected.wait(2):
                    raise AssertionError('read transaction did not reach snapshot')
                writer_ready.set()
                db.record_watch_check('vod', 'private:101', 12)
            except Exception as exc:
                errors.append(exc)
        thread = threading.Thread(target=update)
        with mock.patch.object(db, '_conn', side_effect=connection):
            thread.start()
            h = self.handler(b'{"action":"all"}')
            h.handle_notifications_read()
            thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertEqual(errors, [])
        self.assertEqual(h.sent[0][1]['read_items'], [{'id': 1, 'revision': 1}])
        current = db.list_notifications(1, unread_only=True)
        self.assertEqual([x['id'] for x in current['items']], [2])
        self.assertEqual(current['unread_count'], 1)

    def test_digest_contains_twenty_newest_events_with_account_identity(self):
        self.insert_messages(25)
        digest = db.get_user_message_digest(1)
        self.assertEqual(len(digest.get('recent_items', [])), 20)
        self.assertEqual([x['id'] for x in digest['recent_items']], list(range(25, 5, -1)))
        self.assertEqual(digest['latest_item'], digest['recent_items'][0])
        self.assertEqual(digest['source_id'], db.list_notifications(1)['source_id'])
        self.assertEqual(digest['user_id'], 1)
        db.mark_notifications_read(1, 0)
        self.assertIsNone(db.get_user_message_digest(1)['latest_item'])

    def test_get_specific_id_is_owned_and_bad_cursor_is_400(self):
        self.insert_messages(uid=1)
        self.insert_messages(uid=2)
        h = self.handler()
        h.handle_notifications_get({'id': ['2']})
        self.assertEqual(h.sent[0][0], 404)
        h = self.handler()
        h.handle_notifications_get({'id': ['1']})
        self.assertEqual([i['id'] for i in h.sent[0][1]['items']], [1])
        h = self.handler()
        h.handle_notifications_get({'cursor': ['bad']})
        self.assertEqual(h.sent[0][0], 400)

    def test_due_targets_keep_each_private_owner_and_success_waits_five_minutes(self):
        for uid in (1, 2):
            db.set_watch_notify(uid, 'vod', 'private:101', True)
        with mock.patch.object(db.time, 'time', return_value=1000):
            targets = db.list_due_watch_targets()
            self.assertEqual({x.get('owner') for x in targets}, {1, 2})
            db.record_watch_check('vod', 'private:101', 10, user_id=1)
        with mock.patch.object(db.time, 'time', return_value=1299):
            self.assertEqual([x['owner'] for x in db.list_due_watch_targets()], [2])
        with mock.patch.object(db.time, 'time', return_value=1300):
            self.assertEqual({x['owner'] for x in db.list_due_watch_targets()}, {1, 2})

    def test_failed_task_backoff_allows_later_targets_and_does_not_fake_success(self):
        for n in range(25):
            db.set_watch_notify(1, 'vod', f'private:{n}', True)
        class BrokenCatalog:
            def detail(self, source, item, owner):
                raise ValueError('unavailable')
        with mock.patch.object(db.time, 'time', return_value=1000), mock.patch.object(server.catalog, 'current', return_value=BrokenCatalog()):
            targets = db.list_due_watch_targets()
            self.assertEqual(len(targets), 20)
            server._check_watch_targets(targets)
            remaining = db.list_due_watch_targets()
            self.assertEqual(len(remaining), 5)
            with db._conn() as c:
                row = c.execute('SELECT * FROM user_watch_items WHERE item_key=?', (targets[0]['item_key'],)).fetchone()
            self.assertEqual(row['last_attempt_at'], 1000)
            self.assertEqual(row['last_success_at'], 0)
            self.assertEqual(row['next_attempt_at'], 1060)
            self.assertEqual(row['failure_count'], 1)
            self.assertTrue(row['last_error'])

    def test_scheduler_uses_owner_and_never_updates_other_users_private_alias(self):
        for uid in (1, 2):
            db.set_watch_notify(uid, 'vod', 'private:101', True)
        db.record_watch_check('vod', 'private:101', 10)
        class PrivateCatalog:
            def detail(self, source, item, owner):
                if owner != 1:
                    raise PermissionError('private owner missing')
                return {'episodes': [{'n': str(n)} for n in range(11)]}
        with mock.patch.object(server.catalog, 'current', return_value=PrivateCatalog()):
            self.assertEqual(server._check_watch_targets([{'item_type': 'vod', 'item_key': 'private:101', 'user_id': 1, 'owner': 1}]), (1, 1))
        self.assertEqual(db.list_notifications(1)['unread_count'], 1)
        self.assertEqual(db.list_notifications(2)['unread_count'], 0)

    def test_scheduler_bounds_concurrency_timeout_and_discards_late_results(self):
        for n in range(8):
            db.set_watch_notify(1, 'vod', f'private:{n}', True)
        release = threading.Event()
        lock = threading.Lock()
        observed = {'active': 0, 'peak': 0}
        class SlowCatalog:
            def detail(self, source, item, owner):
                with lock:
                    observed['active'] += 1
                    observed['peak'] = max(observed['peak'], observed['active'])
                release.wait(2)
                with lock:
                    observed['active'] -= 1
                return {'episodes': [{'n': '1'}]}
        try:
            with mock.patch.object(server.catalog, 'current', return_value=SlowCatalog()):
                start = time.monotonic()
                checked, updated = server._check_watch_targets(db.list_due_watch_targets(), item_timeout=0.05)
                self.assertLess(time.monotonic() - start, 0.5)
                self.assertEqual((checked, updated), (0, 0))
                self.assertLessEqual(observed['peak'], 4)
                server._check_watch_targets(db.list_due_watch_targets(), item_timeout=0.05)
                self.assertLessEqual(observed['peak'], 4)
        finally:
            release.set()
            for _ in range(100):
                with lock:
                    if observed['active'] == 0:
                        break
                time.sleep(0.01)
        with db._conn() as c:
            self.assertEqual(c.execute('SELECT SUM(last_count) FROM user_watch_items').fetchone()[0], 0)


class LegacyMigrationTests(unittest.TestCase):
    def test_old_notifications_gain_snapshot_and_revision_without_losing_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = str(pathlib.Path(tmp) / 'old.db')
            c = sqlite3.connect(path)
            c.executescript("""
                CREATE TABLE user_notifications(id INTEGER PRIMARY KEY,user_id INTEGER,item_type TEXT,item_key TEXT,
                    title TEXT,message TEXT,delta_count INTEGER,read_at INTEGER,created_at INTEGER);
                INSERT INTO user_notifications VALUES(77,1,'vod','old:99','旧消息','更新',1,0,1);
            """)
            c.close()
            with mock.patch.object(db, 'DB_PATH', path):
                db.init_db()
                db.init_db()
                item = db.list_notifications(1)['items'][0]
                self.assertEqual((item['id'], item.get('revision')), (77, 1))
                self.assertEqual(item['meta'].get('srcId'), 'old')
                self.assertEqual(item['meta'].get('id'), '99')
            gc.collect()
