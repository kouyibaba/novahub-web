import http.server
import pathlib
import threading
import unittest
import urllib.request

import server

ROOT = pathlib.Path(__file__).resolve().parents[1]


class LegacyRouteTests(unittest.TestCase):
    def test_server_serves_legacy_html_without_403(self):
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        port = httpd.server_address[1]
        th = threading.Thread(target=httpd.serve_forever, daemon=True)
        th.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/legacy.html", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                body = resp.read()
                self.assertEqual(body, (ROOT / "legacy.html").read_bytes())
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_car5_standalone_java_sources_have_balanced_braces(self):
        for rel in (
            "android-car5/app/src/main/java/com/novahub/car5/NativeHttpPolicy.java",
            "android-car5/app/src/main/java/com/novahub/car5/CarCompatHelper.java",
            "android-car5/app/src/main/java/com/novahub/car5/MainActivity.java",
        ):
            src = (ROOT / rel).read_text(encoding="utf-8")
            self.assertEqual(src.count("{"), src.count("}"), f"Unbalanced braces in {rel}")
            self.assertTrue(src.startswith("package com.novahub.car5;"), rel)


if __name__ == "__main__":
    unittest.main()
