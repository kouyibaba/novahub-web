package com.novahub.app;

import android.app.Activity;
import android.app.DownloadManager;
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
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.lang.ref.WeakReference;
import java.util.UUID;
import org.json.JSONObject;

/**
 * NovaHub · 星隅 客户端主界面（支持原生全屏、歌词与进度通知栏、硬件亮度音量控制与自动更新）
 */
public class MainActivity extends Activity {
    private static final String ENTRY_URL = "https://kouyibaba.github.io/novahub-web/";
    private static WeakReference<MainActivity> activeRef;
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());

    private WebView webView;
    private View customView;
    private FrameLayout fullscreenContainer;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private boolean jsFullscreen = false;
    private long lastBackTime = 0;
    private boolean backNavigationPending;
    private android.window.OnBackInvokedCallback systemBackCallback;
    private NovelTtsController novelTts;
    private DlnaCastManager dlnaCastManager;
    private SessionStore sessionStore;
    private final Object sessionLock = new Object();
    private String sessionNonce = "";
    private int sessionSequence = -1;
    private boolean sessionInjected;
    private final PendingNotificationRoute notificationRoute = new PendingNotificationRoute();
    private String notificationAccount = "";
    private String notificationSource = "";
    private boolean notificationLoginOpened;
    private boolean routeEvaluationPending;
    private boolean resumed;
    private final Runnable notificationRouteRetry = this::dispatchPendingNotification;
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
        sessionStore = new SessionStore(this);
        dlnaCastManager = new DlnaCastManager(this);
        captureNotificationIntent(getIntent());
        if (savedInstanceState != null && savedInstanceState.getLong("notification_id", -1) >= 0) {
            notificationRoute.offer(savedInstanceState.getLong("notification_id"));
            notificationAccount = savedInstanceState.getString("notification_account", "");
            notificationSource = savedInstanceState.getString("notification_source", "");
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
        novelTts = new NovelTtsController(this, (id, event, detail) -> {
            if (!isFinishing() && isTrustedNovelPage()) {
                webView.evaluateJavascript("window.__nhNovelTtsEvent && window.__nhNovelTtsEvent("
                        + JSONObject.quote(id) + "," + JSONObject.quote(event) + "," + JSONObject.quote(detail) + ")", null);
            }
        });

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        // 静态 JS/CSS 允许磁盘缓存加速冷启动，入口 HTML 通过时间戳实时热更新
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new NovaBridge(), "NovaNative");
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (isTrustedNovelPage() && enqueueSystemDownload(url, android.webkit.URLUtil.guessFileName(url, contentDisposition, mimeType))) {
                Toast.makeText(MainActivity.this, "已加入系统下载队列", Toast.LENGTH_SHORT).show();
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                boolean trusted = isTrustedPageUrl(url);
                trustedMainPage = trusted;
                routeEvaluationPending = false;
                NotificationCenter.resetRouteIdentity();
                synchronized (sessionLock) {
                    sessionNonce = trusted ? UUID.randomUUID().toString() : "";
                    sessionSequence = -1;
                    sessionInjected = false;
                }
                if (novelTts != null) novelTts.stop();
                super.onPageStarted(view, url, favicon);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (!isTrustedPageUrl(url) || !url.equals(view.getUrl())) return;
                String nonce;
                synchronized (sessionLock) {
                    if (sessionInjected) return;
                    nonce = sessionNonce;
                    sessionInjected = true;
                }
                if (nonce.isEmpty()) return;
                // Values enter only the trusted main frame via evaluateJavascript;
                // no native getter exposes credentials to arbitrary subframes.
                String saved = sessionStore.read().toString();
                view.evaluateJavascript("(function(){var sequence=0;var nonce=" + JSONObject.quote(nonce)
                        + ";var saved=JSON.parse(" + JSONObject.quote(saved) + ");"
                        + "if(typeof window.__nhNativeSessionReady==='function')window.__nhNativeSessionReady(saved,"
                        + "function(value){NovaNative.saveSession(nonce,++sequence,JSON.stringify(value));});"
                        + "})()", result -> dispatchPendingNotification());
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

    private void loadEntryUrl() {
        if (webView != null) {
            webView.loadUrl(ENTRY_URL + "?t=" + System.currentTimeMillis());
        }
    }

    private boolean isTrustedNovelPage() {
        return webView != null && isTrustedPageUrl(webView.getUrl());
    }

    private boolean isTrustedPageUrl(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        return "https".equals(uri.getScheme()) && "kouyibaba.github.io".equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && uri.getPath() != null && uri.getPath().startsWith("/novahub-web/");
    }

    /** 主文档加载失败时呈现可视暗黑重试页，避免纯黑屏 */
    private void showErrorFallback(WebView view, String reason) {
        String safeReason = reason.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
        String html = "<!DOCTYPE html><html><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'></head>"
                + "<body style='margin:0;background:#090A0D;color:#E6E1D6;font-family:sans-serif;"
                + "display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;padding:24px;box-sizing:border-box;text-align:center'>"
                + "<div style='font-size:18px;font-weight:700;color:#E7C66B;margin-bottom:10px'>连接 NovaHub 失败</div>"
                + "<div style='font-size:13px;color:#8C8996;margin-bottom:22px;max-width:300px;line-height:1.6'>" + safeReason + "</div>"
                + "<button onclick=\"location.replace('" + ENTRY_URL + "?t=' + Date.now())\" "
                + "style='padding:11px 28px;border-radius:99px;border:1px solid rgba(231,198,107,0.5);"
                + "background:rgba(231,198,107,0.16);color:#F7EAD1;font-size:14px'>点击重试</button>"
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

    /** 提供给前端网页的原生控制桥（全屏、富媒体通知栏、硬件亮度、系统音量、自动更新） */
    public class NovaBridge {
        @JavascriptInterface
        public void saveSession(String nonce, int sequence, String payload) {
            synchronized (sessionLock) {
                if (sessionNonce.isEmpty() || !sessionNonce.equals(nonce) || sequence <= sessionSequence) return;
                try {
                    boolean changed;
                    synchronized (NotificationCenter.LOCK) {
                        JSONObject previous = sessionStore.read();
                        sessionStore.save(payload);
                        JSONObject current = sessionStore.read();
                        changed = !previous.optString("token").equals(current.optString("token"));
                        if (changed) {
                            UpdatePollService.cancelActive();
                            NotificationCenter.resetRouteIdentity();
                            if (!NotificationCenter.account(previous).equals(NotificationCenter.account(current))
                                    || current.optString("token").isEmpty()) NotificationCenter.clearAll(MainActivity.this);
                        }
                    }
                    sessionSequence = sequence;
                    if (changed) UpdatePollService.pollOnceAsync(MainActivity.this);
                    mainHandler.post(() -> dispatchPendingNotification());
                } catch (Exception error) {
                    Log.w("NovaSession", "Session persistence unavailable");
                }
            }
        }

        @JavascriptInterface
        public void speakNovel(final String text, final String id, final float rate, final float pitch) {
            runOnUiThread(() -> {
                if (novelTts != null && isTrustedNovelPage()) novelTts.speak(text, id, rate, pitch);
            });
        }

        @JavascriptInterface
        public void stopNovelSpeech() {
            runOnUiThread(() -> { if (novelTts != null) novelTts.stop(); });
        }

        @JavascriptInterface
        public void openTtsSettings() {
            runOnUiThread(() -> {
                if (novelTts != null && isTrustedNovelPage()) novelTts.openSettings();
            });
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
            final String safeTitle = title != null && !title.trim().isEmpty() ? title.trim() : "NovaHub 新消息";
            final String safeBody = content != null ? content.trim() : "";
            runOnUiThread(() -> UpdatePollService.showNotificationNow(MainActivity.this, safeTitle, safeBody));
        }

        @JavascriptInterface
        public void publishNotifications(String json) {
            if (!trustedMainPage || json == null || json.length() > 2_000_000) return;
            try {
                NotificationCenter.publish(MainActivity.this, new JSONObject(json));
                mainHandler.post(() -> dispatchPendingNotification());
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public void clearNotifications(String json) {
            if (!trustedMainPage || json == null || json.length() > 100_000) return;
            try { NotificationCenter.clear(MainActivity.this, new JSONObject(json)); }
            catch (Exception ignored) { }
        }

        @JavascriptInterface
        public String getNotificationStatus() {
            return trustedMainPage ? NotificationCenter.status(MainActivity.this).toString() : "{}";
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            if (!trustedMainPage) return;
            runOnUiThread(() -> {
                try { NotificationCenter.openSettings(MainActivity.this); }
                catch (RuntimeException error) { Toast.makeText(MainActivity.this, "无法打开通知设置", Toast.LENGTH_SHORT).show(); }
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
        public String getDeviceFingerprint() {
            if (!trustedMainPage) return "";
            try {
                String aid = Settings.Secure.getString(getContentResolver(), Settings.Secure.ANDROID_ID);
                if (aid == null || aid.trim().isEmpty()) return "";
                java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
                byte[] digest = md.digest((aid.trim() + ":novahub-v1").getBytes(java.nio.charset.StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder("and_");
                for (int i = 0; i < 12 && i < digest.length; i++) {
                    sb.append(String.format(java.util.Locale.US, "%02x", digest[i] & 0xff));
                }
                return sb.toString();
            } catch (Throwable ignored) {
                return "";
            }
        }

        @JavascriptInterface
        public void checkUpdate() {
            runOnUiThread(() -> AppUpdater.check(MainActivity.this, true));
        }

        @JavascriptInterface
        public boolean downloadMedia(final String url, final String filename) {
            // @JavascriptInterface 运行在 JavaBridge 后台线程，禁止直接调用 webView.getUrl()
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
                    res.put("devices", devices != null ? devices : new org.json.JSONArray());
                    if (error != null) res.put("error", error);
                } catch (Throwable ignored) {}
                final String json = res.toString();
                mainHandler.post(() -> {
                    if (!isFinishing() && webView != null && isTrustedNovelPage()) {
                        webView.evaluateJavascript("window.__nhDlnaDevices && window.__nhDlnaDevices(" + json + ")", null);
                    }
                });
            });
        }

        @JavascriptInterface
        public void castDlna(final String udn, final String url, final String title) {
            if (!trustedMainPage || dlnaCastManager == null) return;
            dlnaCastManager.castUrl(udn, url, title, (ok, msg) -> notifyDlnaResult("cast", ok, msg));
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
                    startActivity(new android.content.Intent(Settings.ACTION_CAST_SETTINGS));
                } catch (Throwable ignored) {
                    try {
                        startActivity(new android.content.Intent(Settings.ACTION_DISPLAY_SETTINGS));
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
                    android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW);
                    intent.setDataAndType(Uri.parse(url), "video/*");
                    if (title != null && !title.isEmpty()) intent.putExtra("title", title);
                    startActivity(android.content.Intent.createChooser(intent, "选择外部播放器播放/投屏"));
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
            if (!isFinishing() && webView != null && isTrustedNovelPage()) {
                webView.evaluateJavascript("window.__nhDlnaResult && window.__nhDlnaResult(" + json + ")", null);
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
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureNotificationIntent(intent);
        dispatchPendingNotification();
    }

    private void captureNotificationIntent(android.content.Intent intent) {
        if (intent == null || !intent.getBooleanExtra("open_notifications", false)) return;
        notificationRoute.offer(Math.max(0, intent.getLongExtra("notification_id", 0)));
        notificationAccount = intent.getStringExtra("notification_account");
        notificationSource = intent.getStringExtra("notification_source");
        if (notificationAccount == null) notificationAccount = "";
        if (notificationSource == null) notificationSource = "";
        notificationLoginOpened = false;
    }

    private void dispatchPendingNotification() {
        mainHandler.removeCallbacks(notificationRouteRetry);
        long id = notificationRoute.peek();
        long generation = notificationRoute.generation();
        if (id < 0 || !resumed || isFinishing()) return;
        if (webView == null || !trustedMainPage || !sessionInjected || routeEvaluationPending) {
            mainHandler.postDelayed(notificationRouteRetry, 1000); return;
        }
        String currentAccount = NotificationCenter.account(sessionStore.read());
        boolean needsLogin = !notificationAccount.isEmpty() && currentAccount.isEmpty();
        boolean needsSource = false;
        if (!notificationAccount.isEmpty() && !currentAccount.isEmpty() && !notificationAccount.equals(currentAccount)) {
            Toast.makeText(this, "该消息属于另一个账号，请切换账号后在消息中心查看", Toast.LENGTH_LONG).show();
            consumeNotificationRoute(id, generation); return;
        }
        if (!needsLogin && !notificationSource.isEmpty()
                && !notificationSource.equals(NotificationCenter.routeSource(currentAccount))) {
            String currentSource = NotificationCenter.routeSource(currentAccount);
            if (!currentSource.isEmpty()) {
                Toast.makeText(this, "消息所属数据节点已切换，请在消息中心查看当前消息", Toast.LENGTH_LONG).show();
                notificationRoute.offer(0);
                notificationSource = "";
                mainHandler.postDelayed(notificationRouteRetry, 1000); return;
            }
            // Show the center's loading/error state while retaining the exact target for a verified digest.
            needsSource = true;
        }
        final boolean deferTarget = needsLogin || needsSource;
        if (deferTarget && notificationLoginOpened) {
            mainHandler.postDelayed(notificationRouteRetry, 1000); return;
        }
        if (customView != null && webView.getWebChromeClient() != null) webView.getWebChromeClient().onHideCustomView();
        jsFullscreen = false;
        applyImmersive(false);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        long target = deferTarget ? 0 : id;
        String expectedNonce = sessionNonce;
        routeEvaluationPending = true;
        webView.evaluateJavascript("(function(){if(window.__nhNotificationsReady!==true || typeof window.__nhOpenNotifications!=='function')return false;"
                + "if(window.__nhExitFs)window.__nhExitFs();return window.__nhOpenNotifications(" + target + ")===true;})()", result -> {
            routeEvaluationPending = false;
            if ("true".equals(result) && expectedNonce.equals(sessionNonce) && trustedMainPage) {
                if (deferTarget) notificationLoginOpened = true;
                else consumeNotificationRoute(id, generation);
            }
            if (notificationRoute.peek() >= 0 && resumed) mainHandler.postDelayed(notificationRouteRetry, 1000);
        });
    }

    private void consumeNotificationRoute(long id, long generation) {
        notificationRoute.acknowledge(id, generation, true);
        if (notificationRoute.peek() < 0 && getIntent() != null) {
            getIntent().removeExtra("open_notifications");
            getIntent().removeExtra("notification_id");
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        state.putLong("notification_id", notificationRoute.peek());
        state.putString("notification_account", notificationAccount);
        state.putString("notification_source", notificationSource);
        super.onSaveInstanceState(state);
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        AppUpdater.resumePendingInstall(this);
        AppUpdater.check(this, false);
        UpdatePollService.pollOnceAsync(this);
        dispatchPendingNotification();
        if (webView != null && trustedMainPage) webView.evaluateJavascript("window.dispatchEvent(new Event('nh-notification-status'))", null);
    }

    @Override protected void onPause() {
        resumed = false;
        mainHandler.removeCallbacks(notificationRouteRetry);
        super.onPause();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(requestCode, permissions, grants);
        if (requestCode == 101) {
            UpdatePollService.pollOnceAsync(this);
            if (webView != null && trustedMainPage) webView.evaluateJavascript("window.dispatchEvent(new Event('nh-notification-status'))", null);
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
        if (isTrustedNovelPage()) {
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
        mainHandler.removeCallbacks(notificationRouteRetry);
        if (Build.VERSION.SDK_INT >= 33 && systemBackCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(systemBackCallback);
        }
        if (novelTts != null) novelTts.shutdown();
        if (dlnaCastManager != null) dlnaCastManager.shutdown();
        MediaNotifyService.clear(this);
        super.onDestroy();
    }
}
