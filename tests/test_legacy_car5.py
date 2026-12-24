import http.server
import pathlib
import re
import threading
import unittest
import urllib.request

import server

ROOT = pathlib.Path(__file__).resolve().parents[1]
CAR_MAIN = ROOT / "android-car5/app/src/main"
JAVA = CAR_MAIN / "java/com/novahub/car5"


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
        files = list((CAR_MAIN / "java").rglob("*.java"))
        self.assertTrue(files)
        pairs = {"}": "{", ")": "(", "]": "["}
        for path in files:
            with self.subTest(path=path.name):
                src = path.read_text(encoding="utf-8")
                self.assertTrue(src.startswith("package com.novahub.car5;"))
                self.assertEqual(src.count("{"), src.count("}"))
                code = re.sub(r'''//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*' ''',
                              "", src, flags=re.DOTALL | re.VERBOSE)
                stack = []
                for mark in re.findall(r"[{}()\[\]]", code):
                    if mark in pairs:
                        self.assertTrue(stack)
                        self.assertEqual(stack.pop(), pairs[mark])
                    else:
                        stack.append(mark)
                self.assertFalse(stack)

    def test_car5_back_and_destroy_are_safe_on_api_22(self):
        activity = (JAVA / "MainActivity.java").read_text(encoding="utf-8")
        self.assertNotIn("getWebChromeClient(", activity)
        self.assertIn("this.webChromeClient.onHideCustomView()", activity)
        destroy = activity.split("protected void onDestroy()", 1)[1]
        for call in ("CarCompatHelper.onDestroy()", "removeView(webView)", "stopLoading()",
                     'loadUrl("about:blank")', "clearHistory()", "clearCache(true)",
                     "removeAllViews()", "destroy()", "webView = null"):
            self.assertIn(call, destroy)
            destroy = destroy.split(call, 1)[1]

    def test_car5_player_memory_rendering_and_diagnostics(self):
        helper = (JAVA / "CarCompatHelper.java").read_text(encoding="utf-8")
        self.assertIn("Uri.parse(url)", helper)
        self.assertIn('"/legacy.html".equals(uri.getPath())', helper)
        for token in ("setTargetBufferBytes(15 * 1024 * 1024)", "setBackBuffer(0, false)",
                      "setBufferDurationsMs(5000, 20000, 1500, 3000)",
                      "setPrioritizeTimeOverSizeThresholds(false)", "Build.VERSION.SDK_INT <= 23",
                      "removeCallbacksAndMessages(null)", "setEnableDecoderFallback(true)",
                      "setMaxVideoSize(1280, 720)", "setMaxVideoSize(854, 480)", "MimeTypes.VIDEO_H264",
                      "onRenderedFirstFrame", "onVideoSizeChanged", "onTracksChanged",
                      "onVideoDecoderInitialized", "onDroppedVideoFrames", "4500",
                      "TextureView", "SurfaceView", "switchTargetView", "playSessionId",
                      "__nhCarSniffCancelled", "__nhCarPlayerClosed", "onVideoInputFormatChanged",
                      "failure.decoderFailure", "autoSwRetried", "manualSoftwareDecoder",
                      "resolverTimeout", "mediaHttpStatus", "CarPlayerGestures", "playerGestures.bind",
                      "toggleVolumePanel"):
            self.assertTrue(token in helper, token)
        layouts = "\n".join(p.read_text(encoding="utf-8") for p in (CAR_MAIN / "res/layout").glob("*.xml"))
        for mode in ("texture_view", "surface_view"):
            self.assertIn('app:surface_type="' + mode + '"', layouts)
        self.assertEqual(helper.count("autoSwRetried = false;"), 1)
        self.assertRegex(helper, r"if \(newSource\)\s*\{\s*autoSwRetried = false;")
        self.assertIn("HTTP_POOL.allowCoreThreadTimeOut(true)", helper)
        self.assertNotRegex(helper, r"SimpleCache|CacheDataSource|newCachedThreadPool")

    def test_car5_storage_network_and_episode_resolution(self):
        src = "\n".join(p.read_text(encoding="utf-8") for p in JAVA.glob("*.java"))
        for token in ('getSharedPreferences("car5_storage"', "nh_legacy_music_favs",
                      "nh_legacy_music_recent", "nh_legacy_hist", "ThreadPoolExecutor",
                      "2 * 1024 * 1024", "new ServerSocket(18951", "CarCookieJar", "implements CookieJar",
                      ".matches(", ".expiresAt()", ".cookieJar(", "setDefaultRequestProperties",
                      '"Referer"', "isWebRoute", "pageUrl", "sniffMediaUrlSync", "#EXTM3U",
                      "MimeTypes.APPLICATION_M3U8", "InvalidResponseCodeException", "SSLHandshakeException",
                      "CertPathValidatorException", "SocketTimeoutException", "ParserException",
                      "DecoderInitializationException", "ERROR_CODE_DECODING_FAILED",
                      "rewritePlaylist", "EXT-X-KEY", "EXT-X-MAP", "EXT-X-MEDIA",
                      "EXT-X-I-FRAME-STREAM-INF", "Content-Length", "/proxy?url=",
                      "AudioManager.STREAM_MUSIC", "isVolumeFixed()", "setStreamVolume",
                      "setVolume(", "seekTo(", "screenBrightness", "restoreWindowBrightness"):
            self.assertTrue(token in src, token)
        for method in ("getStorage", "setStorage", "removeStorage"):
            self.assertTrue(re.search(r"@JavascriptInterface\s+public (String|boolean) " + method + r"\(", src))
        self.assertFalse(re.search(r"SimpleCache|CacheDataSource|\.cache\(new Cache", src))

    def test_car5_release_limits(self):
        gradle = (ROOT / "android-car5/app/build.gradle").read_text(encoding="utf-8")
        self.assertIn("versionCode 8", gradle)
        self.assertIn('versionName "1.1.6"', gradle)
        helper = (JAVA / "CarCompatHelper.java").read_text(encoding="utf-8")
        self.assertIn("wrapCompatTrustManager", helper)
        self.assertIn("enableModernTls", helper)
        self.assertIn("ConnectionSpec.COMPATIBLE_TLS", helper)
        legacy = (ROOT / "legacy.html").read_text(encoding="utf-8")
        self.assertIn("wrapCarImageUrl", legacy)
        self.assertIn("__nhCarImgErr", legacy)
        workflow = (ROOT / ".github/workflows/build-car5-apk.yml").read_text(encoding="utf-8")
        self.assertIn("assert os.path.getsize(apk_src) < 30_000_000", workflow)
        self.assertEqual((ROOT / "legacy.html").read_bytes(), (ROOT / "docs/legacy.html").read_bytes())


if __name__ == "__main__":
    unittest.main()
