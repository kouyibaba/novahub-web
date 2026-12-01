import gc
import json
import pathlib
import tempfile
import unittest
from unittest import mock

import db
import server


class AdminSsoAndImportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(pathlib.Path(self.tmp.name) / "test.db")
        self.patch = mock.patch.object(db, "DB_PATH", self.db_path)
        self.patch.start()
        db.init_db()

    def tearDown(self):
        self.patch.stop()
        gc.collect()
        self.tmp.cleanup()

    def test_admin_role_and_user_history_parsing(self):
        user, token = db.register_user("0164364", "secret123")
        self.assertFalse(user["is_admin"])
        promoted = db.set_user_admin("0164364", True)
        self.assertTrue(promoted["is_admin"])

        verified = db.verify_token(token)
        self.assertTrue(verified["is_admin"])

        db.save_user_sync(
            user["id"],
            {
                "history": [{"id": "101", "srcId": "ffm3u8", "name": "庆余年", "ep": "3", "at": 1700000000}],
                "progress": {"ffm3u8:101": {"ep": "3", "time": 120, "duration": 2400, "at": 1700000010}},
                "novel_prog": {"7399": {"title": "诡秘之主", "index": 12, "total": 100, "chTitle": "占卜", "ratio": 0.4, "at": 1700000020}},
                "music_hist": [{"id": "99", "name": "晴天", "artist": "周杰伦", "source": "kuwo"}],
            },
        )
        hist = db.admin_get_user_history(user["id"])
        self.assertEqual(hist["user"]["username"], "0164364")
        self.assertEqual(len(hist["vod_history"]), 1)
        self.assertEqual(hist["vod_history"][0]["pos"], 120)
        self.assertEqual(hist["novel_progress"][0]["title"], "诡秘之主")
        self.assertEqual(hist["music_history"][0]["name"], "晴天")

        demoted = db.set_user_admin(user["id"], False)
        self.assertFalse(demoted["is_admin"])

    def test_playlist_parser_text_and_ssrf_guard(self):
        plat, name, songs = server.Handler._parse_external_playlist_tracks(
            "1. 晴天 - 周杰伦\n2. 十年 - 陈奕迅\n稻香"
        )
        self.assertEqual(plat, "text")
        self.assertEqual(len(songs), 3)
        self.assertEqual(songs[0], {"name": "晴天", "artist": "周杰伦"})
        self.assertEqual(songs[2], {"name": "稻香", "artist": ""})

        with self.assertRaises(ValueError):
            server.Handler._parse_external_playlist_tracks("http://127.0.0.1:8080/playlist?id=123")
        with self.assertRaises(ValueError):
            server.Handler._parse_external_playlist_tracks("https://evil.example.com/playlist?id=123")


if __name__ == "__main__":
    unittest.main()
