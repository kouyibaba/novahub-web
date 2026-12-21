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
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.Security;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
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
 * Android 5.1 车机兼容层：
 * 1. 内置 Conscrypt + OkHttp 现代 TLS 1.3 网络栈，绕过 Android 5.1 过期根证书限制；
 * 2. 提供 127.0.0.1 本地 HTTP 代理服务托管 legacy.html、sources.json 与音乐/海报转发；
 * 3. 内嵌 Media3 (ExoPlayer) 独立原生播放器，适配 1920x720 沉浸播放与进度回写。
 */
public final class CarCompatHelper {
    private static final String TAG = "NovaCar5";
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static final ExecutorService HTTP_POOL = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "NovaCar5-http");
        t.setDaemon(true);
        return t;
    });

    private static volatile OkHttpClient okHttpClient;
    private static volatile LocalProxyServer proxyServer;
    private static volatile WeakReference<Activity> activityRef;
    private static volatile WeakReference<WebView> webViewRef;

    private static FrameLayout playerOverlay;
    private static PlayerView playerView;
    private static ExoPlayer exoPlayer;
    private static TextView titleView;
    private static TextView speedBtn;
    private static TextView resizeBtn;
    private static TextView nextBtn;

    private static String currentTitle = "";
    private static final List<EpisodeItem> currentEpisodes = new ArrayList<>();
    private static int currentEpIdx = 0;
    private static float currentSpeed = 1.0f;
    private static boolean zoomMode = false;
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
                        .header("User-Agent", "Mozilla/5.0 (Linux; Android 10; Car) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36")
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
        if (wv != null && !isTrustedLocalUrl(wv.getUrl())) return;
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
            setImmersive(act, true);
            playerOverlay.setVisibility(View.VISIBLE);
            playEpisodeAt(act, currentEpIdx, seekSec);
        } catch (Throwable e) {
            Toast.makeText(act, "播放器参数解析失败", Toast.LENGTH_SHORT).show();
        }
    }

    private static void ensurePlayerOverlay(final Activity act) {
        if (playerOverlay == null) {
            playerOverlay = new FrameLayout(act);
            playerOverlay.setBackgroundColor(Color.BLACK);
            playerOverlay.setClickable(true);
            playerOverlay.setFocusable(true);

            playerView = new PlayerView(act);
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
            topBar.setBackgroundColor(Color.argb(175, 14, 16, 22));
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
            topBar.addView(resizeBtn);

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

            ViewGroup decor = (ViewGroup) act.getWindow().getDecorView();
            decor.addView(playerOverlay, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }

        if (exoPlayer == null) {
            OkHttpDataSource.Factory dsFactory = new OkHttpDataSource.Factory(ensureOkHttpClient())
                    .setUserAgent("Mozilla/5.0 (Linux; Android 10; Car) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36");
            DefaultMediaSourceFactory msFactory = new DefaultMediaSourceFactory(act)
                    .setDataSourceFactory(dsFactory);
            exoPlayer = new ExoPlayer.Builder(act)
                    .setMediaSourceFactory(msFactory)
                    .build();
            exoPlayer.addListener(new Player.Listener() {
                @Override
                public void onPlaybackStateChanged(int playbackState) {
                    if (playbackState == Player.STATE_ENDED && currentEpIdx + 1 < currentEpisodes.size()) {
                        Activity a = activityRef != null ? activityRef.get() : null;
                        if (a != null && !a.isFinishing()) {
                            playEpisodeAt(a, currentEpIdx + 1, 0L);
                        }
                    }
                }

                @Override
                public void onPlayerError(PlaybackException error) {
                    Activity a = activityRef != null ? activityRef.get() : null;
                    if (a != null && !a.isFinishing()) {
                        Toast.makeText(a, "播放出错：" + (error.getMessage() != null ? error.getMessage() : "请切换片源线路"), Toast.LENGTH_LONG).show();
                    }
                }
            });
            playerView.setPlayer(exoPlayer);
        }
    }

    private static void playEpisodeAt(Activity act, int epIdx, long seekSec) {
        if (epIdx < 0 || epIdx >= currentEpisodes.size() || exoPlayer == null) return;
        currentEpIdx = epIdx;
        EpisodeItem ep = currentEpisodes.get(epIdx);
        if (titleView != null) {
            titleView.setText((currentTitle.isEmpty() ? "正在播放" : currentTitle) + " · " + ep.name);
        }
        if (nextBtn != null) {
            nextBtn.setVisibility(currentEpisodes.size() > 1 ? View.VISIBLE : View.GONE);
        }
        emitEpisodeSwitchToWeb(epIdx);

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
        if (exoPlayer != null) {
            exoPlayer.stop();
        }
        if (playerOverlay != null) {
            playerOverlay.setVisibility(View.GONE);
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
        int hPad = dp(ctx, 12);
        int vPad = dp(ctx, 7);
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
                    .header("User-Agent", "Mozilla/5.0 (Linux; Android 10; Car) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36");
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
