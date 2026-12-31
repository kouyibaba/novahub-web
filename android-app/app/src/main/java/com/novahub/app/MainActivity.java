package com.novahub.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * NovaHub · 星隅 v3.0.0 纯本地双核旗舰主界面：
 * - 同源本地资产拦截秒开（100% 保留 https://kouyibaba.github.io localStorage 与 IndexedDB 数据）
 * - 原生无跨域 HTTP / WebDAV 请求桥（影视多源并发、酷我无损直连、WebDAV 自动备份）
 * - 手机本地文件选择器支持（导入 .json / .txt / .m3u 片源与音乐源）
 * - 富媒体歌词通知栏、全屏手势亮度音量、DLNA 投屏、应用自动更新与本地追剧系统通知
 */
public class MainActivity extends Activity {
    private static final String ENTRY_URL = "https://kouyibaba.github.io/novahub-web/";
    private static final int REQ_PICK_FILE = 202;
    private static final int REQ_SAVE_TEXT_FILE = 203;
    private static WeakReference<MainActivity> activeRef;
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());

    private WebView webView;
    private View customView;
    private FrameLayout fullscreenContainer;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private ValueCallback<Uri[]> fileChooserCallback;
    private volatile String pendingExportContent;
    private boolean jsFullscreen = false;
    private long lastBackTime = 0;
    private boolean backNavigationPending;
    private android.window.OnBackInvokedCallback systemBackCallback;
    private DlnaCastManager dlnaCastManager;
    private LocalBackendServer localBackendServer;
    private String pendingWatchTarget = "";
    private boolean resumed = false;
    private volatile boolean trustedMainPage = false;

    /** 供 MediaNotifyService 回调网页端控制播放状态 */
    public static void dispatchMediaAction(final String act) {
        if (!"play_pause".equals(act) && !"prev".equals(act) && !"next".equals(act) && !"close".equals(act)) {
            return;
        }
        mainHandler.post(() -> {
            MainActivity actRef = activeRef != null ? activeRef.get() : null;
            if (actRef != null && !actRef.isFinishing() && actRef.webView != null) {
                actRef.webView.evaluateJavascript("window.__nhMediaAction && window.__nhMediaAction('" + act + "')", null);
            }
        });
    }

    /** 供 MediaNotifyService 回调网页端拖拽跳转到指定毫秒进度 */
    public static void dispatchMediaSeek(final long posMs) {
        final long safeMs = Math.max(0L, posMs);
        mainHandler.post(() -> {
            MainActivity actRef = activeRef != null ? activeRef.get() : null;
            if (actRef != null && !actRef.isFinishing() && actRef.webView != null) {
                actRef.webView.evaluateJavascript("window.__nhMediaSeek && window.__nhMediaSeek(" + safeMs + ")", null);
            }
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeRef = new WeakReference<>(this);
        WebAssetManager.ensureVersionSync(this, AppUpdater.getCurrentVersionCode(this));
        localBackendServer = new LocalBackendServer();
        localBackendServer.startAsync();
        dlnaCastManager = new DlnaCastManager(this);
        captureWatchIntent(getIntent());
        if (savedInstanceState != null) {
            String savedTarget = savedInstanceState.getString("watch_target", "");
            if (savedTarget != null && !savedTarget.isEmpty()) pendingWatchTarget = savedTarget;
        }

        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#090A0D"));
        window.setNavigationBarColor(Color.parseColor("#090A0D"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#090A0D"));
        setContentView(webView);
        if (Build.VERSION.SDK_INT >= 33) {
            systemBackCallback = this::handleAppBack;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, systemBackCallback);
        }

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new NovaBridge(), "NovaNative");
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (isTrustedMainWebView() && enqueueSystemDownload(url,
                    android.webkit.URLUtil.guessFileName(url, contentDisposition, mimeType))) {
                Toast.makeText(MainActivity.this, "已加入系统下载队列", Toast.LENGTH_SHORT).show();
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse localResp = WebAssetManager.intercept(MainActivity.this, request);
                if (localResp != null) return localResp;
                if (trustedMainPage && localBackendServer != null && request != null && request.getUrl() != null) {
                    LocalBackendServer.InterceptedMedia media = localBackendServer.openInterceptedMedia(
                            request.getUrl().toString(), request.getMethod(), request.getRequestHeaders());
                    if (media != null) {
                        return new WebResourceResponse(media.mimeType, null,
                                media.statusCode, media.reasonPhrase, media.headers, media.stream);
                    }
                }
                if (trustedMainPage && !request.isForMainFrame() && "GET".equals(request.getMethod())) {
                    String url = request.getUrl().toString();
                    if (DoubanPoster.accepts(url)) {
                        DoubanPoster.Image poster = DoubanPoster.load(url);
                        if (poster != null) {
                            return new WebResourceResponse(poster.mime, null,
                                    new java.io.ByteArrayInputStream(poster.bytes));
                        }
                        // Trigger the image's own fallback, without repeating the same failed request.
                        return new WebResourceResponse("text/plain", "UTF-8", 502, "Poster unavailable",
                                java.util.Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                trustedMainPage = isTrustedPageUrl(url);
                super.onPageStarted(view, url, favicon);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (!isTrustedPageUrl(url)) return;
                trustedMainPage = true;
                dispatchPendingWatchTarget();
                autoCheckHotfixIfDue();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    CharSequence desc = Build.VERSION.SDK_INT >= 23 && error != null ? error.getDescription() : "网络连接超时";
                    showErrorFallback(view, desc != null ? desc.toString() : "网络连接超时");
                }
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                if (failingUrl != null && failingUrl.startsWith(ENTRY_URL)) {
                    showErrorFallback(view, description != null ? description : "网络连接超时");
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                loadEntryUrl();
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                if (cm != null && cm.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    Log.e("NovaWebView", cm.message() + " (" + cm.sourceId() + ":" + cm.lineNumber() + ")");
                }
                return super.onConsoleMessage(cm);
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback,
                                             FileChooserParams fileChooserParams) {
                if (fileChooserCallback != null) {
                    fileChooserCallback.onReceiveValue(null);
                }
                fileChooserCallback = filePathCallback;
                try {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    startActivityForResult(Intent.createChooser(intent, "选择片源 / 音乐源 / 备份文件"), REQ_PICK_FILE);
                    return true;
                } catch (Throwable e) {
                    fileChooserCallback = null;
                    Toast.makeText(MainActivity.this, "无法打开系统文件选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                fullscreenContainer = new FrameLayout(MainActivity.this);
                fullscreenContainer.setBackgroundColor(Color.BLACK);
                fullscreenContainer.addView(customView, new FrameLayout.LayoutParams(-1, -1));
                ((FrameLayout) getWindow().getDecorView()).addView(fullscreenContainer,
                        new FrameLayout.LayoutParams(-1, -1));
                webView.setVisibility(View.GONE);
                applyImmersive(true);
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                if (fullscreenContainer != null) {
                    ((FrameLayout) getWindow().getDecorView()).removeView(fullscreenContainer);
                    fullscreenContainer.removeAllViews();
                    fullscreenContainer = null;
                }
                customView = null;
                webView.setVisibility(View.VISIBLE);
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
                applyImmersive(false);
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            }
        });

        loadEntryUrl();

        requestNotifyPermissionOnce();
        UpdatePollService.schedule(this);
        AppUpdater.cleanupOldApks(this);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_FILE) {
            if (fileChooserCallback == null) return;
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                } else if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                    int cnt = data.getClipData().getItemCount();
                    results = new Uri[cnt];
                    for (int i = 0; i < cnt; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                }
            }
            fileChooserCallback.onReceiveValue(results);
            fileChooserCallback = null;
        } else if (requestCode == REQ_SAVE_TEXT_FILE) {
            final String content = pendingExportContent;
            pendingExportContent = null;
            if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null || content == null) {
                notifyBackupSaved(false, true, "");
                return;
            }
            final Uri targetUri = data.getData();
            new Thread(() -> {
                try {
                    OutputStream os = null;
                    try {
                        os = getContentResolver().openOutputStream(targetUri, "wt");
                    } catch (Throwable ignored) {
                        os = getContentResolver().openOutputStream(targetUri);
                    }
                    if (os == null) throw new IllegalStateException("无法写入目标文件");
                    try (OutputStream out = os) {
                        out.write(content.getBytes(StandardCharsets.UTF_8));
                        out.flush();
                    }
                    notifyBackupSaved(true, false, "备份文件已保存至手机");
                } catch (Throwable e) {
                    Log.w("NovaBackup", "Save backup file failed", e);
                    notifyBackupSaved(false, false, "保存失败：" + (e.getMessage() != null ? e.getMessage() : "写入异常"));
                }
            }, "NovaBackup-save").start();
        }
    }

    private void loadEntryUrl() {
        if (webView != null) {
            webView.loadUrl(ENTRY_URL);
        }
    }

    private boolean isTrustedMainWebView() {
        return webView != null && isTrustedPageUrl(webView.getUrl());
    }

    private boolean isTrustedPageUrl(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        return "https".equals(uri.getScheme()) && NativeHttpPolicy.ORIGIN_HOST.equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && uri.getPath() != null
                && ("/novahub-web".equals(uri.getPath()) || uri.getPath().startsWith(NativeHttpPolicy.BASE_PATH));
    }

    private void autoCheckHotfixIfDue() {
        SharedPreferences sp = getSharedPreferences("novahub_prefs", MODE_PRIVATE);
        long now = System.currentTimeMillis();
        long last = sp.getLong("last_hotfix_check", 0L);
        if (now >= last && now - last < 30 * 60_000L) return;
        sp.edit().putLong("last_hotfix_check", now).apply();
        WebAssetManager.checkHotfixAsync(getApplicationContext(), res -> {
            if (res != null && res.optBoolean("updated", false)) {
                final String json = res.toString();
                mainHandler.post(() -> {
                    if (!isFinishing() && webView != null && trustedMainPage) {
                        webView.evaluateJavascript("window.__nhWebHotfixDone && window.__nhWebHotfixDone(" + json + ")", null);
                    }
                });
            }
        });
    }

    /** 主文档异常时的暗黑重试页兜底 */
    private void showErrorFallback(WebView view, String reason) {
        String safeReason = reason.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
        String html = "<!DOCTYPE html><html><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'></head>"
                + "<body style='margin:0;background:#090A0D;color:#E6E1D6;font-family:sans-serif;"
                + "display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;padding:24px;box-sizing:border-box;text-align:center'>"
                + "<div style='font-size:18px;font-weight:700;color:#E7C66B;margin-bottom:10px'>页面加载遇到问题</div>"
                + "<div style='font-size:13px;color:#8C8996;margin-bottom:22px;max-width:300px;line-height:1.6'>" + safeReason + "</div>"
                + "<button onclick=\"location.replace('" + ENTRY_URL + "')\" "
                + "style='padding:11px 28px;border-radius:99px;border:1px solid rgba(231,198,107,0.5);"
                + "background:rgba(231,198,107,0.16);color:#F7EAD1;font-size:14px'>重新载入</button>"
                + "</body></html>";
        view.loadDataWithBaseURL(ENTRY_URL, html, "text/html", "utf-8", null);
    }

    private void requestNotifyPermissionOnce() {
        if (Build.VERSION.SDK_INT >= 33) {
            String perm = "android.permission.POST_NOTIFICATIONS";
            if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) {
                SharedPreferences sp = getSharedPreferences("novahub_prefs", MODE_PRIVATE);
                if (!sp.getBoolean("asked_notify", false)) {
                    sp.edit().putBoolean("asked_notify", true).apply();
                    requestPermissions(new String[]{perm}, 101);
                }
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void applyImmersive(boolean enable) {
        View decor = getWindow().getDecorView();
        if (enable) {
            decor.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        } else {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    /** 提供给前端网页的原生控制桥 */
    public class NovaBridge {
        @JavascriptInterface
        public void httpRequest(final String reqId, final String url, final String method,
                                final String headersJson, final String body, final int timeoutMs) {
            if (!trustedMainPage || reqId == null || reqId.isEmpty()) return;
            NativeHttpBridge.executeAsync(reqId, url, method, headersJson, body, timeoutMs, res -> {
                final String json = res.toString();
                final String safeReqId = JSONObject.quote(reqId);
                mainHandler.post(() -> {
                    if (!isFinishing() && webView != null && trustedMainPage) {
                        webView.evaluateJavascript(
                                "window.__nhNativeHttpDone && window.__nhNativeHttpDone(" + safeReqId + "," + json + ")",
                                null);
                    }
                });
            });
        }

        @JavascriptInterface
        public void cancelHttpRequest(String reqId) {
            if (trustedMainPage) NativeHttpBridge.cancel(reqId);
        }

        @JavascriptInterface
        public void fetchSubtitle(final String reqId, final String url) {
            if (!trustedMainPage || reqId == null || reqId.isEmpty() || url == null || url.isEmpty()) return;
            NativeHttpBridge.fetchSubtitleAsync(reqId, url, result -> {
                final String idJson = JSONObject.quote(reqId);
                final String payloadJson = result != null ? result.toString() : "{\"ok\":false}";
                runOnUiThread(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript(
                                "window.__nhSubtitleResult && window.__nhSubtitleResult(" + idJson + "," + payloadJson + ")",
                                null);
                    }
                });
            });
        }

        @JavascriptInterface
        public void syncWatchList(final String watchJson) {
            if (!trustedMainPage) return;
            UpdatePollService.saveWatchList(getApplicationContext(), watchJson);
        }

        @JavascriptInterface
        public void checkWebHotfix(final boolean manual) {
            if (!trustedMainPage) return;
            WebAssetManager.checkHotfixAsync(getApplicationContext(), res -> {
                try {
                    res.put("manual", manual);
                } catch (Throwable ignored) {}
                final String json = res.toString();
                mainHandler.post(() -> {
                    if (!isFinishing() && webView != null && trustedMainPage) {
                        webView.evaluateJavascript("window.__nhWebHotfixDone && window.__nhWebHotfixDone(" + json + ")", null);
                    }
                });
            });
        }

        @JavascriptInterface
        public String getWebAssetVersion() {
            if (!trustedMainPage) return "{}";
            return WebAssetManager.currentVersionInfo(getApplicationContext()).toString();
        }

        @JavascriptInterface
        public String getLocalServerUrl() {
            if (!trustedMainPage || localBackendServer == null) return "";
            return localBackendServer.getBaseUrl();
        }

        @JavascriptInterface
        public String getLocalMediaUrl(final String rawUrl) {
            if (!trustedMainPage || localBackendServer == null) return "";
            return localBackendServer.registerMediaUrl(rawUrl);
        }

        @JavascriptInterface
        public void setFullscreen(final boolean enter) {
            runOnUiThread(() -> {
                jsFullscreen = enter;
                applyImmersive(enter);
                setRequestedOrientation(enter
                        ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            });
        }

        @JavascriptInterface
        public void setFullscreenPortrait(final boolean enter) {
            runOnUiThread(() -> {
                jsFullscreen = enter;
                applyImmersive(enter);
                setRequestedOrientation(enter
                        ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                        : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            });
        }

        @JavascriptInterface
        public void updateMediaNotification(final String title, final String artist, final boolean playing, final String mediaType) {
            MediaNotifyService.pushUpdate(MainActivity.this, title, artist, playing, mediaType);
        }

        @JavascriptInterface
        public void updateMediaRich(final String title, final String artist, final String lyric,
                                    final String coverUrl, final boolean playing,
                                    final long positionMs, final long durationMs,
                                    final float speed, final String mediaType) {
            MediaNotifyService.pushRichUpdate(MainActivity.this, title, artist, lyric, coverUrl,
                    playing, positionMs, durationMs, speed, mediaType);
        }

        @JavascriptInterface
        public void clearMediaNotification() {
            MediaNotifyService.clear(MainActivity.this);
        }

        @JavascriptInterface
        public void showLocalNotification(final String title, final String content) {
            if (!trustedMainPage) return;
            final String safeTitle = title != null && !title.trim().isEmpty() ? title.trim() : "NovaHub 提醒";
            final String safeBody = content != null ? content.trim() : "";
            runOnUiThread(() -> UpdatePollService.showNotificationNow(MainActivity.this, safeTitle, safeBody));
        }

        @JavascriptInterface
        public String getNotificationStatus() {
            return trustedMainPage ? NotificationCenter.status(MainActivity.this).toString() : "{}";
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            if (!trustedMainPage) return;
            runOnUiThread(() -> {
                try {
                    NotificationCenter.openSettings(MainActivity.this);
                } catch (RuntimeException error) {
                    Toast.makeText(MainActivity.this, "无法打开通知设置", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void setBrightness(final float level) {
            final float clamped = Math.max(0.05f, Math.min(1.0f, level));
            runOnUiThread(() -> {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = clamped;
                getWindow().setAttributes(lp);
            });
        }

        @JavascriptInterface
        public float getBrightness() {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            if (lp.screenBrightness >= 0f && lp.screenBrightness <= 1f) {
                return lp.screenBrightness;
            }
            try {
                int sys = Settings.System.getInt(getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
                return Math.max(0.05f, Math.min(1.0f, sys / 255f));
            } catch (Throwable e) {
                return 0.6f;
            }
        }

        @JavascriptInterface
        public void setVolume(final float level) {
            try {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                if (am == null) return;
                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                int target = Math.max(0, Math.min(max, Math.round(level * max)));
                am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public float getVolume() {
            try {
                AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                if (am == null) return 0.7f;
                int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                int cur = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                return max > 0 ? ((float) cur / max) : 0.7f;
            } catch (Throwable e) {
                return 0.7f;
            }
        }

        @JavascriptInterface
        public String getAppVersion() {
            return "v" + AppUpdater.getCurrentVersionName(MainActivity.this)
                    + " (" + AppUpdater.getCurrentVersionCode(MainActivity.this) + ")";
        }

        @JavascriptInterface
        public void checkUpdate() {
            runOnUiThread(() -> AppUpdater.check(MainActivity.this, true));
        }

        @JavascriptInterface
        public boolean downloadMedia(final String url, final String filename) {
            if (!trustedMainPage) return false;
            try {
                return enqueueSystemDownload(url, filename);
            } catch (Throwable e) {
                Log.w("NovaDownload", "Bridge download error", e);
                return false;
            }
        }

        @JavascriptInterface
        public boolean hasCastBridge() {
            return trustedMainPage;
        }

        @JavascriptInterface
        public void scanDlnaDevices() {
            if (!trustedMainPage || dlnaCastManager == null) return;
            dlnaCastManager.scanDevices((devices, error) -> {
                JSONObject res = new JSONObject();
                try {
                    res.put("ok", error == null);
                    res.put("devices", devices != null ? devices : new JSONArray());
                    if (error != null) res.put("error", error);
                } catch (Throwable ignored) {}
                final String json = res.toString();
                mainHandler.post(() -> {
                    if (!isFinishing() && isTrustedMainWebView()) {
                        webView.evaluateJavascript("window.__nhDlnaDevices && window.__nhDlnaDevices(" + json + ")", null);
                    }
                });
            });
        }

        @JavascriptInterface
        public void castDlna(final String udn, final String url, final String title) {
            if (!trustedMainPage || dlnaCastManager == null) return;
            dlnaCastManager.castUrl(udn, url, title, 0, (ok, msg) -> notifyDlnaResult("cast", ok, msg));
        }

        @JavascriptInterface
        public void castDlnaAt(final String udn, final String url, final String title, final int startSec) {
            if (!trustedMainPage || dlnaCastManager == null) return;
            dlnaCastManager.castUrl(udn, url, title, Math.max(0, startSec), (ok, msg) -> notifyDlnaResult("cast", ok, msg));
        }

        @JavascriptInterface
        public boolean saveTextFile(final String filename, final String content, final String mimeType) {
            if (!trustedMainPage || content == null) return false;
            String safeName = (filename == null ? "novahub-v3-backup.json" : filename)
                    .replaceAll("[\\\\/:*?\"<>|\\r\\n]+", "_").trim();
            if (safeName.isEmpty()) safeName = "novahub-v3-backup.json";
            final String finalName = safeName;
            final String finalMime = (mimeType == null || mimeType.trim().isEmpty())
                    ? "application/json" : mimeType.trim();
            pendingExportContent = content;
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType(finalMime);
                    intent.putExtra(Intent.EXTRA_TITLE, finalName);
                    startActivityForResult(intent, REQ_SAVE_TEXT_FILE);
                } catch (Throwable e) {
                    pendingExportContent = null;
                    Log.w("NovaBackup", "ACTION_CREATE_DOCUMENT unavailable", e);
                    notifyBackupSaved(false, false, "无法打开系统文件保存器");
                }
            });
            return true;
        }

        @JavascriptInterface
        public void controlDlna(final String action, final String value) {
            if (!trustedMainPage || dlnaCastManager == null) return;
            dlnaCastManager.control(action, value, (ok, msg) -> notifyDlnaResult(action, ok, msg));
        }

        @JavascriptInterface
        public boolean openSystemCastSettings() {
            if (!trustedMainPage) return false;
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_CAST_SETTINGS));
                } catch (Throwable ignored) {
                    try {
                        startActivity(new Intent(Settings.ACTION_DISPLAY_SETTINGS));
                    } catch (Throwable e2) {
                        Toast.makeText(MainActivity.this, "请在系统设置中打开无线投屏", Toast.LENGTH_SHORT).show();
                    }
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean openExternalPlayer(final String url, final String title) {
            if (!trustedMainPage || url == null || (!url.startsWith("http://") && !url.startsWith("https://"))) {
                return false;
            }
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(Uri.parse(url), "video/*");
                    if (title != null && !title.isEmpty()) intent.putExtra("title", title);
                    startActivity(Intent.createChooser(intent, "选择外部播放器播放/投屏"));
                } catch (Throwable e) {
                    Toast.makeText(MainActivity.this, "未找到可用的外部播放器", Toast.LENGTH_SHORT).show();
                }
            });
            return true;
        }
    }

    private void notifyDlnaResult(final String action, final boolean ok, final String message) {
        JSONObject res = new JSONObject();
        try {
            res.put("action", action != null ? action : "");
            res.put("ok", ok);
            res.put("message", message != null ? message : "");
        } catch (Throwable ignored) {}
        final String json = res.toString();
        mainHandler.post(() -> {
            if (!isFinishing() && isTrustedMainWebView()) {
                webView.evaluateJavascript("window.__nhDlnaResult && window.__nhDlnaResult(" + json + ")", null);
            }
        });
    }

    private void notifyBackupSaved(final boolean ok, final boolean cancelled, final String message) {
        JSONObject res = new JSONObject();
        try {
            res.put("ok", ok);
            res.put("cancelled", cancelled);
            res.put("message", message != null ? message : "");
        } catch (Throwable ignored) {}
        final String json = res.toString();
        mainHandler.post(() -> {
            if (!isFinishing() && isTrustedMainWebView()) {
                webView.evaluateJavascript("window.__nhBackupSaved && window.__nhBackupSaved(" + json + ")", null);
            }
        });
    }

    private boolean enqueueSystemDownload(String url, String rawFilename) {
        if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) {
            return false;
        }
        try {
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm == null) return false;
            String safeName = (rawFilename == null ? "novahub-media" : rawFilename)
                    .replaceAll("[\\\\/:*?\"<>|\\r\\n]+", "_").trim();
            if (safeName.isEmpty()) safeName = "novahub-media";
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle(safeName);
            req.setDescription("NovaHub 媒体下载");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(true);
            try {
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "NovaHub/" + safeName);
            } catch (Throwable ignored) {
                req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, safeName);
            }
            dm.enqueue(req);
            return true;
        } catch (Throwable e) {
            Log.w("NovaDownload", "Download enqueue failed", e);
            return false;
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureWatchIntent(intent);
        dispatchPendingWatchTarget();
    }

    private void captureWatchIntent(Intent intent) {
        if (intent == null) return;
        String target = intent.getStringExtra("watch_target");
        if (target != null && !target.trim().isEmpty()) {
            pendingWatchTarget = target.trim();
        }
    }

    private void dispatchPendingWatchTarget() {
        if (pendingWatchTarget == null || pendingWatchTarget.isEmpty() || !resumed || isFinishing()) return;
        if ("apk_update".equals(pendingWatchTarget)) {
            pendingWatchTarget = "";
            if (getIntent() != null) getIntent().removeExtra("watch_target");
            AppUpdater.check(this, true);
            return;
        }
        if (webView == null || !trustedMainPage) return;
        final String target = pendingWatchTarget;
        webView.evaluateJavascript(
                "(function(){if(typeof window.__nhOpenWatchTarget!=='function')return false;"
                        + "return window.__nhOpenWatchTarget(" + JSONObject.quote(target) + ")===true;})()",
                result -> {
                    if ("true".equals(result)) {
                        pendingWatchTarget = "";
                        if (getIntent() != null) getIntent().removeExtra("watch_target");
                    }
                });
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putString("watch_target", pendingWatchTarget);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        AppUpdater.resumePendingInstall(this);
        AppUpdater.check(this, false);
        UpdatePollService.pollOnceAsync(this);
        dispatchPendingWatchTarget();
        if (webView != null && trustedMainPage) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('nh-notification-status'))", null);
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        super.onPause();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(requestCode, permissions, grants);
        if (requestCode == 101) {
            UpdatePollService.pollOnceAsync(this);
            if (webView != null && trustedMainPage) {
                webView.evaluateJavascript("window.dispatchEvent(new Event('nh-notification-status'))", null);
            }
        }
    }

    @Override
    public void onBackPressed() {
        handleAppBack();
    }

    private void handleAppBack() {
        if (backNavigationPending || isFinishing()) return;
        if (customView != null && webView.getWebChromeClient() != null) {
            webView.getWebChromeClient().onHideCustomView();
            return;
        }
        if (jsFullscreen) {
            jsFullscreen = false;
            applyImmersive(false);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            webView.evaluateJavascript("window.__nhExitFs && window.__nhExitFs()", null);
            return;
        }
        if (isTrustedMainWebView()) {
            backNavigationPending = true;
            webView.evaluateJavascript("(function(){if(typeof window.__nhHandleBack!=='function')return 'legacy';"
                    + "return window.__nhHandleBack()?'handled':'root';})()", result -> {
                backNavigationPending = false;
                if (isFinishing()) return;
                if ("\"handled\"".equals(result)) {
                    lastBackTime = 0;
                } else if ("\"root\"".equals(result)) {
                    confirmExit();
                } else {
                    handleLegacyBack();
                }
            });
            return;
        }
        handleLegacyBack();
    }

    private void handleLegacyBack() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        confirmExit();
    }

    private void confirmExit() {
        long now = System.currentTimeMillis();
        if (now - lastBackTime < 2000) {
            finish();
        } else {
            lastBackTime = now;
            Toast.makeText(this, "再按一次退出 NovaHub", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= 33 && systemBackCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(systemBackCallback);
        }
        if (dlnaCastManager != null) dlnaCastManager.shutdown();
        if (localBackendServer != null) localBackendServer.shutdown();
        MediaNotifyService.clear(this);
        super.onDestroy();
    }
}
