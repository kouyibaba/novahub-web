package com.novahub.car5;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.Security;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.conscrypt.Conscrypt;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Android 5.1 车机兼容层 v1.1.0：
 * 1. 内置 Conscrypt + OkHttp 现代 TLS 1.3 网络栈，并代发 WebView 第三方 HTTPS 网页子资源；
 * 2. 提供 127.0.0.1 本地 HTTP 代理服务托管 legacy.html、sources.json 与音乐/海报转发；
 * 3. 内嵌 Media3 (ExoPlayer) + FFmpeg (NextLib) 软硬解播放器，使用 TextureView 解决 5.1 黑屏并支持网页线路嗅探。
 */
public final class CarCompatHelper {
    private static final String TAG = "NovaCar5";
    private static final String UA_MOBILE = "Mozilla/5.0 (Linux; Android 10; Car) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static final ExecutorService HTTP_POOL = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "NovaCar5-http");
        t.setDaemon(true);
        return t;
    });

    private static final Pattern MEDIA_URL_PAT = Pattern.compile(
            "(https?:\\\\?/\\\\?/[^\"'\\s<>]+?\\.(?:m3u8|mp4|mkv|webm)(?:\\?[^\"'\\s<>]*)?)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern IFRAME_SRC_PAT = Pattern.compile(
            "<iframe[^>]+src=[\"']([^\"']+)[\"']",
            Pattern.CASE_INSENSITIVE
    );

    private static volatile OkHttpClient okHttpClient;
    private static volatile LocalProxyServer proxyServer;
    private static volatile WeakReference<Activity> activityRef;
    private static volatile WeakReference<WebView> webViewRef;

    private static FrameLayout playerOverlay;
    private static PlayerView playerView;
    private static ExoPlayer exoPlayer;
    private static TextView titleView;
    private static TextView decoderBtn;
    private static TextView speedBtn;
    private static TextView resizeBtn;
    private static TextView nextBtn;
    private static LinearLayout statusBanner;
    private static TextView statusTextView;

    private static String currentTitle = "";
    private static final List<EpisodeItem> currentEpisodes = new ArrayList<>();
    private static int currentEpIdx = 0;
    private static float currentSpeed = 1.0f;
    private static boolean zoomMode = false;
    private static boolean preferSoftwareDecoder = false;
    private static boolean autoSwRetried = false;
    private static final float[] SPEED_STEPS = new float[]{1.0f, 1.25f, 1.5f, 2.0f};
    private static int speedIdx = 0;

    private static final Runnable PROGRESS_TICK = new Runnable() {
        @Override
        public void run() {
            if (exoPlayer != null && playerOverlay != null && playerOverlay.getVisibility() == View.VISIBLE) {
                if (exoPlayer.isPlaying()) {
                    emitProgressToWeb();
                }
                MAIN_HANDLER.postDelayed(this, 3000L);
            }
        }
    };

    private static final class EpisodeItem {
        final String name;
        final String url;

        EpisodeItem(String name, String url) {
            this.name = name;
            this.url = url;
        }
    }

    private CarCompatHelper() {}

    public static void onCreate(Activity act, WebView webView) {
        activityRef = new WeakReference<>(act);
        webViewRef = new WeakReference<>(webView);
        ensureOkHttpClient();
        ensureProxyStarted(act.getApplicationContext());
        if (webView != null) {
            webView.addJavascriptInterface(new NovaCarBridge(), "NovaCarBridge");
        }
    }

    public static String resolveEntryUrl() {
        LocalProxyServer srv = proxyServer;
        if (srv != null && srv.port > 0) {
            return "http://127.0.0.1:" + srv.port + "/legacy.html";
        }
        return "file:///android_asset/web/legacy.html";
    }

    public static boolean isTrustedLocalUrl(String url) {
        LocalProxyServer srv = proxyServer;
        if (url == null || srv == null || srv.port <= 0) return false;
        return url.startsWith("http://127.0.0.1:" + srv.port + "/");
    }

    /** 拦截 WebView 内部第三方 HTTPS 网页/脚本请求，改走内置 Conscrypt + OkHttp 绕过 5.1 证书限制 */
    public static WebResourceResponse interceptWebRequest(WebResourceRequest request) {
        if (request == null || request.getUrl() == null) return null;
        if (!"GET".equalsIgnoreCase(request.getMethod())) return null;
        String url = request.getUrl().toString();
        if (!url.startsWith("https://")) return null;
        String lower = url.toLowerCase(Locale.US);
        if (lower.contains(".m3u8") || lower.contains(".ts") || lower.contains(".mp4")
                || lower.contains(".mp3") || lower.contains(".m4a") || lower.contains(".mkv")) {
            return null;
        }
        if (!NativeHttpPolicy.isAllowedTargetUrl(url)) return null;
        try {
            Request.Builder rb = new Request.Builder()
                    .url(url)
                    .header("User-Agent", UA_MOBILE);
            Map<String, String> reqHdrs = request.getRequestHeaders();
            if (reqHdrs != null) {
                String ref = reqHdrs.get("Referer");
                if (ref != null && !ref.isEmpty()) rb.header("Referer", ref);
                String acc = reqHdrs.get("Accept");
                if (acc != null && !acc.isEmpty()) rb.header("Accept", acc);
            }
            try (Response resp = ensureOkHttpClient().newCall(rb.build()).execute()) {
                int code = resp.code();
                if (code < 200 || code >= 400 || resp.body() == null) return null;
                byte[] bytes = readBounded(resp.body().byteStream(), 1024 * 1024);
                String rawCtype = resp.header("Content-Type");
                String mime = "text/html";
                String charset = "UTF-8";
                if (rawCtype != null && !rawCtype.isEmpty()) {
                    String[] segs = rawCtype.split(";");
                    if (segs.length > 0 && !segs[0].trim().isEmpty()) {
                        mime = segs[0].trim().toLowerCase(Locale.US);
                    }
                    for (int i = 1; i < segs.length; i++) {
                        String p = segs[i].trim();
                        if (p.toLowerCase(Locale.US).startsWith("charset=")) {
                            String cs = p.substring(8).trim().replace("\"", "");
                            if (!cs.isEmpty()) charset = cs;
                        }
                    }
                }
                Map<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", "*");
                headers.put("Cache-Control", "no-store");
                String reason = resp.message().isEmpty() ? "OK" : resp.message();
                return new WebResourceResponse(mime, charset, code, reason, headers, new ByteArrayInputStream(bytes));
            }
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static boolean handleBack() {
        if (playerOverlay != null && playerOverlay.getVisibility() == View.VISIBLE) {
            closePlayer();
            return true;
        }
        return false;
    }

    public static void onPause() {
        if (exoPlayer != null && playerOverlay != null && playerOverlay.getVisibility() == View.VISIBLE) {
            emitProgressToWeb();
            exoPlayer.pause();
        }
    }

    public static void onDestroy() {
        MAIN_HANDLER.removeCallbacks(PROGRESS_TICK);
        releasePlayer();
        LocalProxyServer srv = proxyServer;
        proxyServer = null;
        if (srv != null) srv.stop();
        playerOverlay = null;
        playerView = null;
    }

    private static synchronized OkHttpClient ensureOkHttpClient() {
        if (okHttpClient != null) return okHttpClient;
        OkHttpClient.Builder builder = new OkHttpClient.Builder()
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(25, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(true)
                .retryOnConnectionFailure(true);
        try {
            Security.insertProviderAt(Conscrypt.newProvider(), 1);
            SSLContext sslContext = SSLContext.getInstance("TLS", "Conscrypt");
            X509TrustManager tm = Conscrypt.getDefaultX509TrustManager();
            sslContext.init(null, new TrustManager[]{tm}, null);
            builder.sslSocketFactory(sslContext.getSocketFactory(), tm);
        } catch (Throwable e) {
            Log.w(TAG, "Conscrypt init fallback", e);
        }
        okHttpClient = builder.build();
        return okHttpClient;
    }

    private static synchronized void ensureProxyStarted(Context ctx) {
        if (proxyServer != null && proxyServer.port > 0) return;
        LocalProxyServer srv = new LocalProxyServer(ctx);
        if (srv.start()) {
            proxyServer = srv;
        }
    }

    public static final class NovaCarBridge {
        @JavascriptInterface
        public void httpGet(final String reqId, final String url) {
            if (reqId == null || reqId.isEmpty() || !NativeHttpPolicy.isAllowedTargetUrl(url)) {
                dispatchHttpResult(reqId, false, 0, "");
                return;
            }
            HTTP_POOL.execute(() -> {
                Request req = new Request.Builder()
                        .url(url.trim())
                        .header("User-Agent", UA_MOBILE)
                        .build();
                try (Response resp = ensureOkHttpClient().newCall(req).execute()) {
                    ResponseBody rb = resp.body();
                    String body = rb != null ? rb.string() : "";
                    dispatchHttpResult(reqId, resp.isSuccessful(), resp.code(), body);
                } catch (Throwable e) {
                    dispatchHttpResult(reqId, false, 0, "");
                }
            });
        }

        @JavascriptInterface
        public void sniffWebVideo(final String reqId, final String pageUrl) {
            if (reqId == null || reqId.isEmpty() || !NativeHttpPolicy.isAllowedTargetUrl(pageUrl)) {
                dispatchSniffResult(reqId, "");
                return;
            }
            HTTP_POOL.execute(() -> {
                String found = sniffMediaUrlSync(pageUrl.trim(), 0);
                dispatchSniffResult(reqId, found != null ? found : "");
            });
        }

        @JavascriptInterface
        public String proxyUrl(String url) {
            if (!NativeHttpPolicy.isAllowedTargetUrl(url)) return url;
            LocalProxyServer srv = proxyServer;
            if (srv == null || srv.port <= 0) return url;
            try {
                return "http://127.0.0.1:" + srv.port + "/proxy?url=" + URLEncoder.encode(url.trim(), "UTF-8");
            } catch (Throwable e) {
                return url;
            }
        }

        @JavascriptInterface
        public void playVideo(final String payloadJson) {
            if (payloadJson == null || payloadJson.isEmpty()) return;
            MAIN_HANDLER.post(() -> openPlayerFromJson(payloadJson));
        }

        @JavascriptInterface
        public void openExternalPlayer(final String url, final String title) {
            if (!NativeHttpPolicy.isAllowedTargetUrl(url)) return;
            MAIN_HANDLER.post(() -> {
                Activity act = activityRef != null ? activityRef.get() : null;
                if (act == null || act.isFinishing()) return;
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(Uri.parse(url.trim()), "video/*");
                    if (title != null && !title.isEmpty()) intent.putExtra("title", title);
                    act.startActivity(Intent.createChooser(intent, "选择外部播放器"));
                } catch (Throwable e) {
                    Toast.makeText(act, "未找到可用的外部播放器", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    private static String sniffMediaUrlSync(String pageUrl, int depth) {
        if (depth > 1 || !NativeHttpPolicy.isAllowedTargetUrl(pageUrl)) return "";
        try {
            Request req = new Request.Builder()
                    .url(pageUrl)
                    .header("User-Agent", UA_MOBILE)
                    .header("Referer", pageUrl)
                    .build();
            try (Response resp = ensureOkHttpClient().newCall(req).execute()) {
                if (!resp.isSuccessful() || resp.body() == null) return "";
                String finalUrl = resp.request().url().toString();
                String lowerFinal = finalUrl.toLowerCase(Locale.US);
                if (lowerFinal.contains(".m3u8") || lowerFinal.contains(".mp4")) {
                    return finalUrl;
                }
                String html = new String(readBounded(resp.body().byteStream(), 1024 * 1024), StandardCharsets.UTF_8);
                String unescaped = html.replace("\\/", "/");
                Matcher m = MEDIA_URL_PAT.matcher(unescaped);
                while (m.find()) {
                    String cand = m.group(1);
                    if (NativeHttpPolicy.isAllowedTargetUrl(cand)) {
                        return cand;
                    }
                }
                try {
                    String decoded = URLDecoder.decode(unescaped, "UTF-8");
                    Matcher dm = MEDIA_URL_PAT.matcher(decoded);
                    while (dm.find()) {
                        String cand = dm.group(1);
                        if (NativeHttpPolicy.isAllowedTargetUrl(cand)) {
                            return cand;
                        }
                    }
                } catch (Throwable ignored) {}

                if (depth == 0) {
                    Matcher im = IFRAME_SRC_PAT.matcher(unescaped);
                    if (im.find()) {
                        String sub = im.group(1);
                        if (sub != null && !sub.trim().isEmpty()) {
                            String abs = new URL(new URL(finalUrl), sub.trim()).toString();
                            return sniffMediaUrlSync(abs, 1);
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}
        return "";
    }

    private static void dispatchHttpResult(final String reqId, final boolean ok, final int status, final String body) {
        if (reqId == null) return;
        final String safeId = JSONObject.quote(reqId);
        final String safeBody = JSONObject.quote(body != null ? body : "");
        MAIN_HANDLER.post(() -> {
            WebView wv = webViewRef != null ? webViewRef.get() : null;
            if (wv != null && isTrustedLocalUrl(wv.getUrl())) {
                wv.evaluateJavascript(
                        "window.__nhCarHttpDone && window.__nhCarHttpDone("
                                + safeId + "," + (ok ? "true" : "false") + "," + status + "," + safeBody + ")",
                        null);
            }
        });
    }

    private static void dispatchSniffResult(final String reqId, final String mediaUrl) {
        if (reqId == null) return;
        final String safeId = JSONObject.quote(reqId);
        final String safeUrl = JSONObject.quote(mediaUrl != null ? mediaUrl : "");
        MAIN_HANDLER.post(() -> {
            WebView wv = webViewRef != null ? webViewRef.get() : null;
            if (wv != null && isTrustedLocalUrl(wv.getUrl())) {
                wv.evaluateJavascript(
                        "window.__nhCarSniffDone && window.__nhCarSniffDone(" + safeId + "," + safeUrl + ")",
                        null);
            }
        });
    }

    private static void emitProgressToWeb() {
        if (exoPlayer == null) return;
        final int idx = currentEpIdx;
        final long sec = Math.max(0L, exoPlayer.getCurrentPosition() / 1000L);
        MAIN_HANDLER.post(() -> {
            WebView wv = webViewRef != null ? webViewRef.get() : null;
            if (wv != null && isTrustedLocalUrl(wv.getUrl())) {
                wv.evaluateJavascript(
                        "window.__nhCarPlayerProgress && window.__nhCarPlayerProgress(" + idx + "," + sec + ")",
                        null);
            }
        });
    }

    private static void emitEpisodeSwitchToWeb(final int epIdx) {
        MAIN_HANDLER.post(() -> {
            WebView wv = webViewRef != null ? webViewRef.get() : null;
            if (wv != null && isTrustedLocalUrl(wv.getUrl())) {
                wv.evaluateJavascript(
                        "window.__nhCarPlayerSwitchEp && window.__nhCarPlayerSwitchEp(" + epIdx + ")",
                        null);
            }
        });
    }

    private static void openPlayerFromJson(String payloadJson) {
        Activity act = activityRef != null ? activityRef.get() : null;
        if (act == null || act.isFinishing()) return;
        WebView wv = webViewRef != null ? webViewRef.get() : null;
        if (wv != null && wv.getUrl() != null && !wv.getUrl().isEmpty() && !isTrustedLocalUrl(wv.getUrl())) return;
        try {
            JSONObject obj = new JSONObject(payloadJson);
            currentTitle = obj.optString("title", "正在播放");
            currentEpIdx = Math.max(0, obj.optInt("epIdx", 0));
            long seekSec = Math.max(0L, obj.optLong("seekSec", 0L));
            JSONArray epsArr = obj.optJSONArray("eps");
            currentEpisodes.clear();
            if (epsArr != null) {
                for (int i = 0; i < epsArr.length(); i++) {
                    JSONObject item = epsArr.optJSONObject(i);
                    if (item == null) continue;
                    String u = item.optString("url", "").trim();
                    if (NativeHttpPolicy.isAllowedTargetUrl(u)) {
                        currentEpisodes.add(new EpisodeItem(item.optString("name", "第" + (i + 1) + "集"), u));
                    }
                }
            }
            if (currentEpisodes.isEmpty()) {
                Toast.makeText(act, "没有可播放的视频地址", Toast.LENGTH_SHORT).show();
                return;
            }
            if (currentEpIdx >= currentEpisodes.size()) currentEpIdx = 0;
            ensurePlayerOverlay(act);
            if (wv != null) wv.setVisibility(View.GONE);
            setImmersive(act, true);
            playerOverlay.setVisibility(View.VISIBLE);
            autoSwRetried = false;
            playEpisodeAt(act, currentEpIdx, seekSec);
        } catch (Throwable e) {
            Log.e(TAG, "openPlayerFromJson failed", e);
            if (wv != null) wv.setVisibility(View.VISIBLE);
            String msg = e.getClass().getSimpleName() + (e.getMessage() != null ? (": " + e.getMessage()) : "");
            Toast.makeText(act, "原生播放器异常：" + msg, Toast.LENGTH_LONG).show();
        }
    }

    private static void ensurePlayerOverlay(final Activity act) {
        if (playerOverlay == null) {
            playerOverlay = new FrameLayout(act);
            playerOverlay.setBackgroundColor(Color.BLACK);
            playerOverlay.setClickable(true);
            playerOverlay.setFocusable(true);

            playerView = (PlayerView) LayoutInflater.from(act).inflate(R.layout.car_player_view, playerOverlay, false);
            playerView.setKeepScreenOn(true);
            playerView.setUseController(true);
            playerView.setResizeMode(zoomMode
                    ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                    : AspectRatioFrameLayout.RESIZE_MODE_FIT);
            playerOverlay.addView(playerView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

            LinearLayout topBar = new LinearLayout(act);
            topBar.setOrientation(LinearLayout.HORIZONTAL);
            topBar.setGravity(Gravity.CENTER_VERTICAL);
            topBar.setBackgroundColor(Color.argb(185, 14, 16, 22));
            int pad = dp(act, 10);
            topBar.setPadding(pad, dp(act, 8), pad, dp(act, 8));

            TextView backBtn = makeChipButton(act, "返回");
            backBtn.setOnClickListener(v -> closePlayer());
            topBar.addView(backBtn);

            titleView = new TextView(act);
            titleView.setTextColor(Color.parseColor("#F7EAD1"));
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f);
            titleView.setSingleLine(true);
            titleView.setEllipsize(TextUtils.TruncateAt.END);
            LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            titleLp.leftMargin = dp(act, 10);
            titleLp.rightMargin = dp(act, 10);
            topBar.addView(titleView, titleLp);

            decoderBtn = makeChipButton(act, preferSoftwareDecoder ? "软解" : "自动");
            decoderBtn.setOnClickListener(v -> {
                preferSoftwareDecoder = !preferSoftwareDecoder;
                decoderBtn.setText(preferSoftwareDecoder ? "软解" : "自动");
                long posSec = exoPlayer != null ? Math.max(0L, exoPlayer.getCurrentPosition() / 1000L) : 0L;
                rebuildExoPlayer(act);
                playEpisodeAt(act, currentEpIdx, posSec);
                Toast.makeText(act, preferSoftwareDecoder ? "已切为 FFmpeg 强制软解" : "已切为硬解优先（自动软解）", Toast.LENGTH_SHORT).show();
            });
            topBar.addView(decoderBtn);

            resizeBtn = makeChipButton(act, zoomMode ? "适应" : "铺满");
            resizeBtn.setOnClickListener(v -> {
                zoomMode = !zoomMode;
                if (playerView != null) {
                    playerView.setResizeMode(zoomMode
                            ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                            : AspectRatioFrameLayout.RESIZE_MODE_FIT);
                }
                resizeBtn.setText(zoomMode ? "适应" : "铺满");
            });
            LinearLayout.LayoutParams rzLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rzLp.leftMargin = dp(act, 6);
            topBar.addView(resizeBtn, rzLp);

            speedBtn = makeChipButton(act, formatSpeed(currentSpeed));
            speedBtn.setOnClickListener(v -> {
                speedIdx = (speedIdx + 1) % SPEED_STEPS.length;
                currentSpeed = SPEED_STEPS[speedIdx];
                if (exoPlayer != null) exoPlayer.setPlaybackSpeed(currentSpeed);
                speedBtn.setText(formatSpeed(currentSpeed));
            });
            LinearLayout.LayoutParams spLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            spLp.leftMargin = dp(act, 6);
            topBar.addView(speedBtn, spLp);

            nextBtn = makeChipButton(act, "下一集");
            nextBtn.setOnClickListener(v -> {
                if (currentEpIdx + 1 < currentEpisodes.size()) {
                    autoSwRetried = false;
                    playEpisodeAt(act, currentEpIdx + 1, 0L);
                } else {
                    Toast.makeText(act, "已经是最后一集了", Toast.LENGTH_SHORT).show();
                }
            });
            LinearLayout.LayoutParams nxLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            nxLp.leftMargin = dp(act, 6);
            topBar.addView(nextBtn, nxLp);

            playerOverlay.addView(topBar, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

            statusBanner = new LinearLayout(act);
            statusBanner.setOrientation(LinearLayout.HORIZONTAL);
            statusBanner.setGravity(Gravity.CENTER_VERTICAL);
            GradientDrawable bannerBg = new GradientDrawable();
            bannerBg.setColor(Color.argb(215, 22, 24, 32));
            bannerBg.setCornerRadius(dp(act, 10));
            bannerBg.setStroke(Math.max(1, dp(act, 1)), Color.parseColor("#E5B869"));
            statusBanner.setBackground(bannerBg);
            statusBanner.setPadding(dp(act, 14), dp(act, 10), dp(act, 14), dp(act, 10));
            statusBanner.setVisibility(View.GONE);

            statusTextView = new TextView(act);
            statusTextView.setTextColor(Color.parseColor("#F7EAD1"));
            statusTextView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
            statusBanner.addView(statusTextView);

            TextView retryBtn = makeChipButton(act, "重试");
            retryBtn.setOnClickListener(v -> {
                long posSec = exoPlayer != null ? Math.max(0L, exoPlayer.getCurrentPosition() / 1000L) : 0L;
                playEpisodeAt(act, currentEpIdx, posSec);
            });
            LinearLayout.LayoutParams rtLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rtLp.leftMargin = dp(act, 10);
            statusBanner.addView(retryBtn, rtLp);

            TextView extBtn = makeChipButton(act, "外置播");
            extBtn.setOnClickListener(v -> {
                if (currentEpIdx >= 0 && currentEpIdx < currentEpisodes.size()) {
                    EpisodeItem item = currentEpisodes.get(currentEpIdx);
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW);
                        intent.setDataAndType(Uri.parse(item.url), "video/*");
                        intent.putExtra("title", currentTitle + " · " + item.name);
                        act.startActivity(Intent.createChooser(intent, "选择外部播放器"));
                    } catch (Throwable ex) {
                        Toast.makeText(act, "未找到可用的外部播放器", Toast.LENGTH_SHORT).show();
                    }
                }
            });
            LinearLayout.LayoutParams exLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            exLp.leftMargin = dp(act, 6);
            statusBanner.addView(extBtn, exLp);

            FrameLayout.LayoutParams sbLp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
            playerOverlay.addView(statusBanner, sbLp);

            ViewGroup host = act.findViewById(android.R.id.content);
            if (host == null) host = (ViewGroup) act.getWindow().getDecorView();
            host.addView(playerOverlay, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }

        if (exoPlayer == null) {
            rebuildExoPlayer(act);
        }
    }

    private static void rebuildExoPlayer(final Activity act) {
        releasePlayer();
        NextRenderersFactory renderersFactory = new NextRenderersFactory(act);
        renderersFactory.setExtensionRendererMode(preferSoftwareDecoder
                ? DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER
                : DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(4000, 12000, 1500, 2500)
                .setTargetBufferBytes(8 * 1024 * 1024)
                .setPrioritizeTimeOverSizeThresholds(false)
                .setBackBuffer(0, false)
                .build();
        OkHttpDataSource.Factory dsFactory = new OkHttpDataSource.Factory(ensureOkHttpClient())
                .setUserAgent(UA_MOBILE);
        DefaultMediaSourceFactory msFactory = new DefaultMediaSourceFactory(act)
                .setDataSourceFactory(dsFactory);
        exoPlayer = new ExoPlayer.Builder(act)
                .setRenderersFactory(renderersFactory)
                .setLoadControl(loadControl)
                .setMediaSourceFactory(msFactory)
                .build();
        exoPlayer.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_BUFFERING) {
                    showBanner("正在缓冲视频…");
                } else if (playbackState == Player.STATE_READY) {
                    hideBanner();
                } else if (playbackState == Player.STATE_ENDED && currentEpIdx + 1 < currentEpisodes.size()) {
                    Activity a = activityRef != null ? activityRef.get() : null;
                    if (a != null && !a.isFinishing()) {
                        autoSwRetried = false;
                        playEpisodeAt(a, currentEpIdx + 1, 0L);
                    }
                }
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                Activity a = activityRef != null ? activityRef.get() : null;
                if (a == null || a.isFinishing()) return;
                if (!preferSoftwareDecoder && !autoSwRetried) {
                    autoSwRetried = true;
                    preferSoftwareDecoder = true;
                    if (decoderBtn != null) decoderBtn.setText("软解");
                    showBanner("芯片解码不支持，自动切 FFmpeg 软解重试…");
                    long posSec = exoPlayer != null ? Math.max(0L, exoPlayer.getCurrentPosition() / 1000L) : 0L;
                    rebuildExoPlayer(a);
                    playEpisodeAt(a, currentEpIdx, posSec);
                    return;
                }
                String detail = error.getErrorCodeName()
                        + (error.getMessage() != null ? (" · " + error.getMessage()) : "");
                showBanner("播放失败：" + detail);
            }
        });
        if (playerView != null) {
            playerView.setPlayer(exoPlayer);
        }
    }

    private static void showBanner(final String text) {
        MAIN_HANDLER.post(() -> {
            if (statusBanner != null && statusTextView != null) {
                statusTextView.setText(text);
                statusBanner.setVisibility(View.VISIBLE);
            }
        });
    }

    private static void hideBanner() {
        MAIN_HANDLER.post(() -> {
            if (statusBanner != null) {
                statusBanner.setVisibility(View.GONE);
            }
        });
    }

    private static void playEpisodeAt(Activity act, int epIdx, long seekSec) {
        if (epIdx < 0 || epIdx >= currentEpisodes.size()) return;
        if (exoPlayer == null) {
            rebuildExoPlayer(act);
        }
        if (exoPlayer == null) return;
        currentEpIdx = epIdx;
        EpisodeItem ep = currentEpisodes.get(epIdx);
        if (titleView != null) {
            titleView.setText((currentTitle.isEmpty() ? "正在播放" : currentTitle) + " · " + ep.name);
        }
        if (nextBtn != null) {
            nextBtn.setVisibility(currentEpisodes.size() > 1 ? View.VISIBLE : View.GONE);
        }
        if (decoderBtn != null) {
            decoderBtn.setText(preferSoftwareDecoder ? "软解" : "自动");
        }
        emitEpisodeSwitchToWeb(epIdx);
        showBanner("正在连接视频流…");

        exoPlayer.setMediaItem(MediaItem.fromUri(ep.url));
        exoPlayer.setPlaybackSpeed(currentSpeed);
        exoPlayer.prepare();
        if (seekSec > 2L) {
            exoPlayer.seekTo(seekSec * 1000L);
        }
        exoPlayer.setPlayWhenReady(true);

        MAIN_HANDLER.removeCallbacks(PROGRESS_TICK);
        MAIN_HANDLER.postDelayed(PROGRESS_TICK, 3000L);
    }

    private static void closePlayer() {
        MAIN_HANDLER.removeCallbacks(PROGRESS_TICK);
        emitProgressToWeb();
        releasePlayer();
        hideBanner();
        if (playerOverlay != null) {
            playerOverlay.setVisibility(View.GONE);
        }
        WebView wv = webViewRef != null ? webViewRef.get() : null;
        if (wv != null) {
            wv.setVisibility(View.VISIBLE);
        }
        Activity act = activityRef != null ? activityRef.get() : null;
        if (act != null && !act.isFinishing()) {
            setImmersive(act, false);
        }
    }

    @SuppressWarnings("deprecation")
    private static void setImmersive(Activity act, boolean enable) {
        try {
            View decor = act.getWindow().getDecorView();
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
        } catch (Throwable ignored) {}
    }

    private static void releasePlayer() {
        if (playerView != null) {
            playerView.setPlayer(null);
        }
        if (exoPlayer != null) {
            try { exoPlayer.release(); } catch (Throwable ignored) {}
            exoPlayer = null;
        }
    }

    private static TextView makeChipButton(Context ctx, String text) {
        TextView tv = new TextView(ctx);
        tv.setText(text);
        tv.setTextColor(Color.parseColor("#F2F2F4"));
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        tv.setGravity(Gravity.CENTER);
        int hPad = dp(ctx, 11);
        int vPad = dp(ctx, 6);
        tv.setPadding(hPad, vPad, hPad, vPad);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#252936"));
        bg.setCornerRadius(dp(ctx, 8));
        bg.setStroke(Math.max(1, dp(ctx, 1)), Color.parseColor("#444A5E"));
        tv.setBackground(bg);
        return tv;
    }

    private static String formatSpeed(float speed) {
        if (Math.abs(speed - 1.0f) < 0.01f) return "1.0x";
        if (Math.abs(speed - 1.25f) < 0.01f) return "1.25x";
        if (Math.abs(speed - 1.5f) < 0.01f) return "1.5x";
        return "2.0x";
    }

    private static int dp(Context ctx, int v) {
        return Math.round(v * ctx.getResources().getDisplayMetrics().density);
    }

    private static byte[] readBounded(InputStream is, int maxBytes) throws IOException {
        try (InputStream in = is; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            int total = 0;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > maxBytes) break;
                bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        }
    }

    /** 仅监听 127.0.0.1 的超轻 HTTP 本地资源与代理网关，使 Android 5.1 WebView 无需直连外部 HTTPS */
    private static final class LocalProxyServer {
        private final Context appCtx;
        private ServerSocket serverSocket;
        private volatile boolean running;
        volatile int port;

        LocalProxyServer(Context ctx) {
            this.appCtx = ctx.getApplicationContext();
        }

        boolean start() {
            try {
                serverSocket = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
                port = serverSocket.getLocalPort();
                running = true;
                Thread acceptThread = new Thread(() -> {
                    while (running) {
                        try {
                            final Socket sock = serverSocket.accept();
                            HTTP_POOL.execute(() -> handleClient(sock));
                        } catch (IOException e) {
                            if (running) Log.w(TAG, "Proxy accept err", e);
                        }
                    }
                }, "NovaCar5-proxy-accept");
                acceptThread.setDaemon(true);
                acceptThread.start();
                return true;
            } catch (Throwable e) {
                Log.w(TAG, "Start local proxy failed", e);
                return false;
            }
        }

        void stop() {
            running = false;
            if (serverSocket != null) {
                try { serverSocket.close(); } catch (IOException ignored) {}
            }
        }

        private void handleClient(Socket sock) {
            try (Socket s = sock) {
                s.setSoTimeout(15000);
                BufferedInputStream in = new BufferedInputStream(s.getInputStream());
                OutputStream out = s.getOutputStream();

                String reqLine = readLine(in);
                if (reqLine == null || reqLine.isEmpty()) return;
                String[] parts = reqLine.split(" ");
                if (parts.length < 2) return;
                String method = parts[0].toUpperCase(Locale.US);
                String rawTarget = parts[1];

                String rangeHeader = null;
                String headerLine;
                while ((headerLine = readLine(in)) != null && !headerLine.isEmpty()) {
                    int colon = headerLine.indexOf(':');
                    if (colon > 0 && "range".equalsIgnoreCase(headerLine.substring(0, colon).trim())) {
                        rangeHeader = headerLine.substring(colon + 1).trim();
                    }
                }

                if (!"GET".equals(method) && !"HEAD".equals(method)) {
                    writeSimpleResponse(out, 405, "Method Not Allowed", "text/plain; charset=utf-8", new byte[0], true);
                    return;
                }

                boolean headOnly = "HEAD".equals(method);
                String path = rawTarget;
                String query = "";
                int qIdx = rawTarget.indexOf('?');
                if (qIdx >= 0) {
                    path = rawTarget.substring(0, qIdx);
                    query = rawTarget.substring(qIdx + 1);
                }

                if ("/".equals(path) || "/legacy.html".equals(path)) {
                    byte[] data = readAssetBytes("web/legacy.html");
                    writeSimpleResponse(out, 200, "OK", "text/html; charset=utf-8", data, headOnly);
                    return;
                }
                if ("/sources.json".equals(path)) {
                    byte[] data = readAssetBytes("web/sources.json");
                    writeSimpleResponse(out, 200, "OK", "application/json; charset=utf-8", data, headOnly);
                    return;
                }
                if ("/proxy".equals(path)) {
                    String targetUrl = extractQueryParam(query, "url");
                    if (!NativeHttpPolicy.isAllowedTargetUrl(targetUrl)) {
                        writeSimpleResponse(out, 400, "Bad Request", "text/plain; charset=utf-8", new byte[0], true);
                        return;
                    }
                    relayUpstream(targetUrl, rangeHeader, headOnly, out);
                    return;
                }
                writeSimpleResponse(out, 404, "Not Found", "text/plain; charset=utf-8", new byte[0], true);
            } catch (Throwable ignored) {}
        }

        private void relayUpstream(String targetUrl, String rangeHeader, boolean headOnly, OutputStream out) throws IOException {
            Request.Builder rb = new Request.Builder()
                    .url(targetUrl)
                    .header("User-Agent", UA_MOBILE);
            if (rangeHeader != null && !rangeHeader.isEmpty()) {
                rb.header("Range", rangeHeader);
            }
            if (headOnly) rb.head();
            try (Response resp = ensureOkHttpClient().newCall(rb.build()).execute()) {
                int code = resp.code();
                String msg = resp.message().isEmpty() ? "OK" : resp.message();
                String ctype = resp.header("Content-Type");
                if (ctype == null || ctype.isEmpty()) ctype = "application/octet-stream";
                String contentRange = resp.header("Content-Range");
                String acceptRanges = resp.header("Accept-Ranges");
                if (acceptRanges == null || acceptRanges.isEmpty()) acceptRanges = "bytes";
                ResponseBody body = resp.body();
                long len = body != null ? body.contentLength() : -1L;

                StringBuilder hdr = new StringBuilder();
                hdr.append("HTTP/1.1 ").append(code).append(" ").append(msg).append("\r\n");
                hdr.append("Content-Type: ").append(ctype).append("\r\n");
                hdr.append("Access-Control-Allow-Origin: *\r\n");
                hdr.append("Cache-Control: no-store\r\n");
                hdr.append("Accept-Ranges: ").append(acceptRanges).append("\r\n");
                if (contentRange != null) hdr.append("Content-Range: ").append(contentRange).append("\r\n");
                if (len >= 0L) hdr.append("Content-Length: ").append(len).append("\r\n");
                hdr.append("Connection: close\r\n\r\n");
                out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

                if (!headOnly && body != null) {
                    InputStream bs = body.byteStream();
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = bs.read(buf)) > 0) {
                        out.write(buf, 0, n);
                    }
                }
                out.flush();
            }
        }

        private byte[] readAssetBytes(String assetPath) throws IOException {
            try (InputStream is = appCtx.getAssets().open(assetPath);
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) > 0) {
                    bos.write(buf, 0, n);
                }
                return bos.toByteArray();
            }
        }

        private void writeSimpleResponse(OutputStream out, int code, String msg, String ctype, byte[] data, boolean headOnly) throws IOException {
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(code).append(" ").append(msg).append("\r\n");
            hdr.append("Content-Type: ").append(ctype).append("\r\n");
            hdr.append("Content-Length: ").append(data.length).append("\r\n");
            hdr.append("Cache-Control: no-store\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
            if (!headOnly && data.length > 0) out.write(data);
            out.flush();
        }

        private static String readLine(BufferedInputStream in) throws IOException {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            int b;
            while ((b = in.read()) != -1) {
                if (b == '\n') break;
                if (b != '\r') bos.write(b);
            }
            if (b == -1 && bos.size() == 0) return null;
            return bos.toString("UTF-8");
        }

        private static String extractQueryParam(String query, String key) {
            if (query == null || query.isEmpty()) return "";
            String[] pairs = query.split("&");
            for (String p : pairs) {
                int eq = p.indexOf('=');
                if (eq <= 0) continue;
                String k = p.substring(0, eq);
                if (key.equals(k)) {
                    try {
                        return URLDecoder.decode(p.substring(eq + 1), "UTF-8");
                    } catch (Throwable e) {
                        return p.substring(eq + 1);
                    }
                }
            }
            return "";
        }
    }
}
