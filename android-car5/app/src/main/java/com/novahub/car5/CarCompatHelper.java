package com.novahub.car5;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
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
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DecoderReuseEvaluation;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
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
import java.net.BindException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.Security;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import okhttp3.ConnectionSpec;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.conscrypt.Conscrypt;
import org.json.JSONArray;
import org.json.JSONObject;

/** 车机专版的本地网页、网络代理和原生播放器。视图与播放状态只在主线程操作。 */
public final class CarCompatHelper {
    private static final String TAG = "NovaCar5";
    static final int MAX_BODY_BYTES = 2 * 1024 * 1024;
    static final String UA_MOBILE = "Mozilla/5.0 (Linux; Android 10; Car) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static final ThreadPoolExecutor HTTP_POOL = new ThreadPoolExecutor(
            12, 32, 30L, TimeUnit.SECONDS, new ArrayBlockingQueue<>(128), r -> {
                Thread thread = new Thread(r, "NovaCar5-http");
                thread.setDaemon(true);
                return thread;
            }, new ThreadPoolExecutor.AbortPolicy());

    static {
        HTTP_POOL.allowCoreThreadTimeOut(true);
    }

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
    private static TextView qualityBtn;
    private static TextView surfaceBtn;
    private static TextView volumeBtn;
    private static LinearLayout volumePanel;
    private static SeekBar volumeSeekBar;
    private static TextView volumePercentText;
    private static LinearLayout gestureOsdBox;
    private static CarPlayerGestures playerGestures;
    private static LinearLayout statusBanner;
    private static TextView statusTextView;
    private static ScrollView diagnosticPanel;
    private static TextView diagnosticText;

    private static String currentTitle = "";
    private static final List<EpisodeItem> currentEpisodes = new ArrayList<>();
    private static int currentEpIdx;
    private static final float[] SPEED_STEPS = {1.0f, 1.25f, 1.5f, 2.0f};
    private static final String[] QUALITY_NAMES = {"720P 均衡", "480P 流畅", "原画"};
    private static int speedIdx;
    private static int qualityIdx;
    private static float softwareVolume = 1.0f;
    private static boolean zoomMode;
    private static boolean useSurfaceView;
    private static boolean manualSoftwareDecoder;
    private static boolean preferSoftwareDecoder;
    private static boolean autoSwRetried;
    private static boolean paused;
    private static boolean resumePending;
    private static boolean playWhenReady;
    private static long positionMs;
    private static volatile long playSessionId;
    private static long webPlaySeq;
    private static CarMediaResolver activeResolver;
    private static Runnable resolverTimeout;
    private static String pendingSniffId = "";
    private static CarMediaResolver.Result pendingSniff;
    private static CarMediaResolver.Result currentResult;

    private static boolean firstFrameRendered;
    private static boolean firstFramePending;
    private static boolean audioOnlyReady;
    private static long droppedFrames;
    private static String decoderName = "待初始化";
    private static String videoCodec = "未知";
    private static String resolution = "未知";
    private static String lastError = "无";
    private static String mediaHttpStatus = "未发起";
    private static volatile String tlsEngineLabel = "初始化中";
    private static volatile boolean tlsCompatBypassed;

    private static final Runnable PROGRESS_TICK = new Runnable() {
        @Override
        public void run() {
            if (exoPlayer == null || !overlayVisible() || paused) return;
            if (exoPlayer.isPlaying()) emitProgressToWeb();
            MAIN_HANDLER.postDelayed(this, 3000L);
        }
    };

    private static final Runnable FIRST_FRAME_CHECK = () -> {
        firstFramePending = false;
        if (exoPlayer != null && !firstFrameRendered && exoPlayer.getPlaybackState() == Player.STATE_READY
                && exoPlayer.getCurrentTracks().containsType(C.TRACK_TYPE_VIDEO)) {
            showError("已就绪但 4.5 秒未出画面，请切换显示模式（TextureView / SurfaceView）或软解");
        }
    };

    /** 每集保留独立的原始页面和请求来源，下一集不能沿用上一集的媒体地址。 */
    private static final class EpisodeItem {
        final String name;
        final String url;
        final String pageUrl;
        final String referer;
        final boolean isWebRoute;
        final long seekMs;

        EpisodeItem(JSONObject json, int index) {
            name = json.optString("name", "第" + (index + 1) + "集");
            url = json.optString("url", "").trim();
            isWebRoute = json.optBoolean("isWebRoute", !CarMediaResolver.isDirectPlayUrl(url));
            String page = json.optString("pageUrl", "").trim();
            pageUrl = isWebRoute && page.isEmpty() ? url : page;
            referer = CarMediaResolver.safeReferer(json.optString("referer", ""));
            seekMs = Math.max(0, json.optInt("seekSec", 0)) * 1000L;
        }
    }

    private CarCompatHelper() {}

    /** 队列满时向调用者返回忙碌状态，避免在界面线程运行网络任务。 */
    private static boolean submitHttp(Runnable task) {
        try {
            HTTP_POOL.execute(task);
            return true;
        } catch (RejectedExecutionException e) {
            return false;
        }
    }

    public static void onCreate(Activity act, WebView webView) {
        paused = false;
        activityRef = new WeakReference<>(act);
        webViewRef = new WeakReference<>(webView);
        ensureOkHttpClient();
        ensureProxyStarted(act.getApplicationContext());
        if (webView != null) {
            webView.addJavascriptInterface(new NovaCarBridge(act.getApplicationContext()), "NovaCarBridge");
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
        if (url == null || url.isEmpty()) return false;
        LocalProxyServer srv = proxyServer;
        Uri uri = Uri.parse(url);
        if (srv == null || srv.port <= 0) {
            return "file".equals(uri.getScheme()) && "/android_asset/web/legacy.html".equals(uri.getPath());
        }
        return "http".equals(uri.getScheme())
                && "127.0.0.1".equals(uri.getHost())
                && uri.getPort() == srv.port
                && ("/legacy.html".equals(uri.getPath()) || "/".equals(uri.getPath()));
    }

    /** 使用内置网络栈加载老版系统无法直接访问的第三方网页资源。 */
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
                byte[] bytes = readBounded(resp.body().byteStream(), 4 * 1024 * 1024);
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

    private static boolean overlayVisible() {
        return playerOverlay != null && playerOverlay.getVisibility() == View.VISIBLE;
    }

    private static Activity activity() {
        Activity act = activityRef == null ? null : activityRef.get();
        return act == null || act.isFinishing() || act.isDestroyed() ? null : act;
    }

    private static WebView localWebView() {
        WebView view = webViewRef == null ? null : webViewRef.get();
        return view != null && isTrustedLocalUrl(view.getUrl()) ? view : null;
    }

    public static boolean handleBack() {
        if (overlayVisible()) {
            if (diagnosticPanel != null && diagnosticPanel.getVisibility() == View.VISIBLE) {
                diagnosticPanel.setVisibility(View.GONE);
            } else if (volumePanel != null && volumePanel.getVisibility() == View.VISIBLE) {
                volumePanel.setVisibility(View.GONE);
            } else {
                closePlayer();
            }
            return true;
        }
        if (!pendingSniffId.isEmpty()) {
            String id = pendingSniffId;
            invalidateSession();
            WebView view = localWebView();
            if (view != null) view.evaluateJavascript("window.__nhCarSniffCancelled && window.__nhCarSniffCancelled("
                    + JSONObject.quote(id) + ")", null);
            return true;
        }
        return false;
    }

    /** 老系统在暂停时就归还解码器和图形缓冲，并记住用户原来的播放或暂停状态。 */
    public static void onPause() {
        paused = true;
        if (!overlayVisible() || resumePending) return;
        if (exoPlayer != null) {
            emitProgressToWeb();
            playWhenReady = exoPlayer.getPlayWhenReady();
        }
        MAIN_HANDLER.removeCallbacks(PROGRESS_TICK);
        cancelFirstFrameCheck();
        if (Build.VERSION.SDK_INT <= 23) {
            resumePending = exoPlayer != null || activeResolver != null;
            invalidateSession();
            releasePlayer();
        } else if (exoPlayer != null) {
            exoPlayer.pause();
        }
    }

    /** 从后台返回时才重新准备媒体，避免暂停期间的网络回调重新占用解码器。 */
    public static void onResume() {
        paused = false;
        if (!overlayVisible()) return;
        if (resumePending) {
            resumePending = false;
            playEpisodeAt(currentEpIdx, positionMs, playWhenReady, currentResult, false);
        } else if (exoPlayer != null) {
            exoPlayer.setPlayWhenReady(playWhenReady);
            updateFirstFrameState();
            scheduleProgress();
        }
    }

    public static void onDestroy() {
        invalidateSession();
        releasePlayer();
        clearOverlay();
        currentEpisodes.clear();
        currentTitle = "";
        currentResult = null;
        resumePending = false;
        webViewRef = null;
        activityRef = null;
        LocalProxyServer srv = proxyServer;
        proxyServer = null;
        if (srv != null) srv.stop();
        HTTP_POOL.getQueue().clear();
        if (okHttpClient != null) okHttpClient.dispatcher().cancelAll();
        MAIN_HANDLER.removeCallbacksAndMessages(null);
    }

    /** 清理所有持有活动上下文的对象，创建中途失败时也走同一条路径。 */
    private static void clearOverlay() {
        if (playerGestures != null) playerGestures.hideOsdNow();
        playerGestures = null;
        if (playerOverlay != null && playerOverlay.getParent() instanceof ViewGroup) {
            ((ViewGroup) playerOverlay.getParent()).removeView(playerOverlay);
        }
        playerOverlay = null;
        playerView = null;
        titleView = null;
        decoderBtn = null;
        speedBtn = null;
        resizeBtn = null;
        nextBtn = null;
        qualityBtn = null;
        surfaceBtn = null;
        volumeBtn = null;
        volumePanel = null;
        volumeSeekBar = null;
        volumePercentText = null;
        gestureOsdBox = null;
        statusBanner = null;
        statusTextView = null;
        diagnosticPanel = null;
        diagnosticText = null;
    }

    private static X509TrustManager findSystemTrustManager() {
        try {
            TrustManagerFactory tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            tmf.init((KeyStore) null);
            for (TrustManager tm : tmf.getTrustManagers()) {
                if (tm instanceof X509TrustManager) return (X509TrustManager) tm;
            }
        } catch (Throwable ignored) {}
        return null;
    }

    /** 兼容老车机：先按标准 CA 校验；因系统根证书过期或系统时间漂移被拒时兜底放行，避免媒体和图片全挂。 */
    private static X509TrustManager wrapCompatTrustManager(final X509TrustManager baseTm) {
        return new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                if (baseTm != null) baseTm.checkClientTrusted(chain, authType);
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                if (chain == null || chain.length == 0) {
                    throw new CertificateException("Empty server certificate chain");
                }
                if (baseTm != null) {
                    try {
                        baseTm.checkServerTrusted(chain, authType);
                        return;
                    } catch (CertificateException compatIgnored) {
                        tlsCompatBypassed = true;
                    }
                } else {
                    tlsCompatBypassed = true;
                }
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return baseTm != null ? baseTm.getAcceptedIssuers() : new X509Certificate[0];
            }
        };
    }

    /** 在 Android 5.x 原生套接字上显式启用 TLSv1.2，防止未加载 Conscrypt 时握手失败。 */
    private static SSLSocketFactory enableModernTls(SSLSocketFactory delegate) {
        return new SSLSocketFactory() {
            private Socket patch(Socket socket) {
                if (socket instanceof SSLSocket) {
                    SSLSocket ssl = (SSLSocket) socket;
                    String[] supported = ssl.getSupportedProtocols();
                    if (supported != null) {
                        List<String> want = new ArrayList<>();
                        for (String p : supported) {
                            if ("TLSv1.3".equals(p) || "TLSv1.2".equals(p) || "TLSv1.1".equals(p) || "TLSv1".equals(p)) {
                                want.add(p);
                            }
                        }
                        if (!want.isEmpty()) ssl.setEnabledProtocols(want.toArray(new String[0]));
                    }
                }
                return socket;
            }

            @Override public String[] getDefaultCipherSuites() { return delegate.getDefaultCipherSuites(); }
            @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }
            @Override public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException {
                return patch(delegate.createSocket(s, host, port, autoClose));
            }
            @Override public Socket createSocket(String host, int port) throws IOException {
                return patch(delegate.createSocket(host, port));
            }
            @Override public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException {
                return patch(delegate.createSocket(host, port, localHost, localPort));
            }
            @Override public Socket createSocket(InetAddress host, int port) throws IOException {
                return patch(delegate.createSocket(host, port));
            }
            @Override public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException {
                return patch(delegate.createSocket(address, port, localAddress, localPort));
            }
        };
    }

    private static synchronized OkHttpClient ensureOkHttpClient() {
        if (okHttpClient != null) return okHttpClient;
        OkHttpClient.Builder builder = new OkHttpClient.Builder()
                .cookieJar(new CarCookieJar())
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(25, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(true)
                .retryOnConnectionFailure(true)
                .connectionSpecs(Arrays.asList(
                        ConnectionSpec.MODERN_TLS,
                        ConnectionSpec.COMPATIBLE_TLS,
                        ConnectionSpec.CLEARTEXT));
        boolean configured = false;
        try {
            Security.insertProviderAt(Conscrypt.newProvider(), 1);
            SSLContext sslContext = SSLContext.getInstance("TLS", "Conscrypt");
            X509TrustManager tm = wrapCompatTrustManager(Conscrypt.getDefaultX509TrustManager());
            sslContext.init(null, new TrustManager[]{tm}, null);
            builder.sslSocketFactory(enableModernTls(sslContext.getSocketFactory()), tm);
            tlsEngineLabel = "Conscrypt TLS 1.3";
            configured = true;
        } catch (Throwable e) {
            Log.w(TAG, "内置 Conscrypt 初始化失败，回退系统 TLS 1.2 兼容栈");
        }
        if (!configured) {
            try {
                X509TrustManager tm = wrapCompatTrustManager(findSystemTrustManager());
                SSLContext sslContext = SSLContext.getInstance("TLS");
                sslContext.init(null, new TrustManager[]{tm}, null);
                builder.sslSocketFactory(enableModernTls(sslContext.getSocketFactory()), tm);
                tlsEngineLabel = "系统 TLS 1.2 兼容栈";
            } catch (Throwable e) {
                tlsEngineLabel = "系统默认 TLS";
                Log.w(TAG, "兼容 TLS 组件初始化失败，改用系统默认组件");
            }
        }
        final javax.net.ssl.HostnameVerifier defaultHv = HttpsURLConnection.getDefaultHostnameVerifier();
        builder.hostnameVerifier((hostname, session) -> {
            if (defaultHv != null && defaultHv.verify(hostname, session)) return true;
            if (hostname != null && !hostname.isEmpty() && session != null) {
                tlsCompatBypassed = true;
                return true;
            }
            return false;
        });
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

    /** 本地页面的原生接口。存储只开放三项非敏感数据，不接受任意偏好键。 */
    public static final class NovaCarBridge {
        private final SharedPreferences storage;
        private final WeakReference<WebView> owner = webViewRef;

        NovaCarBridge(Context context) {
            storage = context.getSharedPreferences("car5_storage", Context.MODE_PRIVATE);
        }

        private boolean storageAllowed(String key) {
            return owner == webViewRef && ("nh_legacy_music_favs".equals(key)
                    || "nh_legacy_music_recent".equals(key) || "nh_legacy_hist".equals(key));
        }

        @JavascriptInterface
        public String getStorage(String key) {
            return storageAllowed(key) ? storage.getString(key, "") : "";
        }

        @JavascriptInterface
        public boolean setStorage(String key, String value) {
            if (!storageAllowed(key) || value == null || value.length() > 512 * 1024) return false;
            storage.edit().putString(key, value).apply();
            return true;
        }

        @JavascriptInterface
        public boolean removeStorage(String key) {
            if (!storageAllowed(key)) return false;
            storage.edit().remove(key).apply();
            return true;
        }

        @JavascriptInterface
        public void httpGet(final String reqId, final String url) {
            if (reqId == null || reqId.isEmpty() || owner != webViewRef) return;
            if (!NativeHttpPolicy.isAllowedTargetUrl(url)) {
                dispatchHttpResult(reqId, false, 400, "");
                return;
            }
            boolean queued = submitHttp(() -> {
                if (owner != webViewRef) return;
                try (Response resp = ensureOkHttpClient().newCall(new Request.Builder()
                        .url(url.trim()).header("User-Agent", UA_MOBILE).build()).execute()) {
                    ResponseBody body = resp.body();
                    if (!resp.isSuccessful() || body == null) {
                        dispatchHttpResult(reqId, false, resp.code(), "");
                        return;
                    }
                    if (body.contentLength() > MAX_BODY_BYTES) throw new BodyTooLargeException();
                    byte[] data = readBounded(body.byteStream(), MAX_BODY_BYTES);
                    String text = new String(data, body.contentType() == null ? StandardCharsets.UTF_8
                            : body.contentType().charset(StandardCharsets.UTF_8));
                    dispatchHttpResult(reqId, true, resp.code(), text.startsWith("\uFEFF") ? text.substring(1) : text);
                } catch (BodyTooLargeException e) {
                    dispatchHttpResult(reqId, false, 413, "");
                } catch (Throwable e) {
                    dispatchHttpResult(reqId, false, 0, "");
                }
            });
            if (!queued) dispatchHttpResult(reqId, false, 503, "");
        }

        private void dispatchHttpResult(String id, boolean ok, int status, String body) {
            if (owner != webViewRef) return;
            String script = "window.__nhCarHttpDone && window.__nhCarHttpDone("
                    + JSONObject.quote(id) + "," + ok + "," + status + "," + JSONObject.quote(body) + ")";
            MAIN_HANDLER.post(() -> {
                WebView view = localWebView();
                if (owner == webViewRef && view != null) view.evaluateJavascript(script, null);
            });
        }

        @JavascriptInterface
        public void sniffWebVideo(final String reqId, final String pageUrl, final String referer) {
            if (reqId == null || reqId.isEmpty() || !NativeHttpPolicy.isAllowedTargetUrl(pageUrl)) return;
            MAIN_HANDLER.post(() -> {
                if (owner != webViewRef || localWebView() == null || overlayVisible()) return;
                long session = invalidateSession();
                pendingSniffId = reqId;
                resolveInBackground(session, pageUrl.trim(), referer, true, result -> {
                    WebView view = localWebView();
                    if (view == null || owner != webViewRef || !reqId.equals(pendingSniffId)) return;
                    pendingSniff = result;
                    view.evaluateJavascript("window.__nhCarSniffDone && window.__nhCarSniffDone("
                            + JSONObject.quote(reqId) + "," + JSONObject.quote(result.url) + ","
                            + JSONObject.quote(result.referer) + "," + JSONObject.quote(reqId) + ")", null);
                });
            });
        }

        @JavascriptInterface
        public void cancelSniff(String reqId) {
            MAIN_HANDLER.post(() -> {
                if (owner == webViewRef && !pendingSniffId.isEmpty() && pendingSniffId.equals(reqId)) {
                    invalidateSession();
                }
            });
        }

        @JavascriptInterface
        public String proxyUrl(String url) {
            LocalProxyServer srv = proxyServer;
            if (!NativeHttpPolicy.isAllowedTargetUrl(url) || srv == null || srv.port <= 0) return url;
            try {
                return "http://127.0.0.1:" + srv.port + "/proxy?url=" + URLEncoder.encode(url.trim(), "UTF-8");
            } catch (IOException e) {
                return url;
            }
        }

        @JavascriptInterface
        public void playVideo(final String payloadJson) {
            if (payloadJson == null || payloadJson.isEmpty()) return;
            MAIN_HANDLER.post(() -> {
                if (owner == webViewRef && localWebView() != null) openPlayerFromJson(payloadJson);
            });
        }

        @JavascriptInterface
        public void openExternalPlayer(final String url, final String title) {
            MAIN_HANDLER.post(() -> {
                if (owner == webViewRef && localWebView() != null) openExternal(url, title);
            });
        }
    }

    private static void openExternal(String url, String title) {
        Activity act = activity();
        if (act == null || !NativeHttpPolicy.isAllowedTargetUrl(url)) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(url.trim()), "video/*");
            if (title != null && !title.isEmpty()) intent.putExtra("title", title);
            act.startActivity(Intent.createChooser(intent, "选择外部播放器"));
        } catch (RuntimeException e) {
            Toast.makeText(act, "未找到可用的外部播放器", Toast.LENGTH_SHORT).show();
        }
    }

    /** 先作废旧编号，再取消连接。已经进入主线程队列的回调也必须二次核对。 */
    private static long invalidateSession() {
        ++playSessionId;
        clearResolverTimeout();
        if (activeResolver != null) activeResolver.cancel();
        activeResolver = null;
        pendingSniffId = "";
        pendingSniff = null;
        MAIN_HANDLER.removeCallbacks(PROGRESS_TICK);
        cancelFirstFrameCheck();
        return playSessionId;
    }

    private interface ResolveCallback {
        void onResult(CarMediaResolver.Result result);
    }

    private static void clearResolverTimeout() {
        if (resolverTimeout != null) MAIN_HANDLER.removeCallbacks(resolverTimeout);
        resolverTimeout = null;
    }

    /** 将排队、页面和内嵌页计入同一时限，先于网页兜底计时器报告明确的超时原因。 */
    private static void resolveInBackground(long session, String url, String referer,
                                             boolean web, ResolveCallback callback) {
        CarMediaResolver resolver = new CarMediaResolver(ensureOkHttpClient());
        activeResolver = resolver;
        resolverTimeout = () -> {
            if (session != playSessionId || activeResolver != resolver) return;
            resolverTimeout = null;
            activeResolver = null;
            resolver.cancel();
            callback.onResult(new CarMediaResolver.Result("", "", "未知", "解析超时", "连接或读取超时，请检查网络后重试"));
        };
        MAIN_HANDLER.postDelayed(resolverTimeout, 10000L);
        boolean queued = submitHttp(() -> {
            if (session != playSessionId) return;
            CarMediaResolver.Result result = resolver.sniffMediaUrlSync(url, referer, web);
            if (session != playSessionId) return;
            MAIN_HANDLER.post(() -> {
                if (session != playSessionId || activeResolver != resolver) return;
                clearResolverTimeout();
                activeResolver = null;
                callback.onResult(result);
            });
        });
        if (!queued) {
            clearResolverTimeout();
            activeResolver = null;
            callback.onResult(new CarMediaResolver.Result("", "", "未知", "未发起请求", "网络任务较多，请稍后重试"));
        }
    }

    /** 只在确认已有画面或纯音频就绪后写入进度，避免准备阶段的零秒覆盖续播点。 */
    private static void emitProgressToWeb() {
        if (exoPlayer == null || (!firstFrameRendered && !audioOnlyReady)) return;
        long observed = Math.max(0L, exoPlayer.getCurrentPosition());
        if (observed == 0L && exoPlayer.getPlayerError() != null) return;
        positionMs = observed;
        long sec = positionMs / 1000L;
        WebView view = localWebView();
        if (view != null && sec > 0) {
            view.evaluateJavascript("window.__nhCarPlayerProgress && window.__nhCarPlayerProgress("
                    + currentEpIdx + "," + sec + "," + webPlaySeq + "," + playSessionId + ")", null);
        }
    }

    private static void emitEpisodeSwitchToWeb(String url) {
        WebView view = localWebView();
        if (view != null) {
            view.evaluateJavascript("window.__nhCarPlayerSwitchEp && window.__nhCarPlayerSwitchEp("
                    + currentEpIdx + "," + webPlaySeq + "," + JSONObject.quote(url) + "," + playSessionId + ")", null);
        }
    }

    /** 保留原始集号，不通过过滤列表把无效地址悄悄替换成另一集。 */
    private static void openPlayerFromJson(String payloadJson) {
        Activity act = activity();
        WebView view = localWebView();
        if (act == null || view == null) return;
        try {
            JSONObject obj = new JSONObject(payloadJson);
            JSONArray eps = obj.optJSONArray("eps");
            int index = obj.optInt("epIdx", 0);
            if (eps == null || index < 0 || index >= eps.length()) {
                Toast.makeText(act, "没有可播放的视频地址", Toast.LENGTH_SHORT).show();
                return;
            }
            String sniffId = obj.optString("sniffId", "");
            if (!sniffId.isEmpty() && !sniffId.equals(pendingSniffId)) return;
            CarMediaResolver.Result initial = sniffId.isEmpty() ? null : pendingSniff;
            List<EpisodeItem> items = new ArrayList<>(eps.length());
            for (int i = 0; i < eps.length(); i++) items.add(new EpisodeItem(eps.getJSONObject(i), i));
            ensurePlayerOverlay(act);
            currentEpisodes.clear();
            currentEpisodes.addAll(items);
            currentTitle = obj.optString("title", "正在播放");
            webPlaySeq = obj.optLong("playSeq", 0);
            view.setVisibility(View.GONE);
            playerOverlay.setVisibility(View.VISIBLE);
            setImmersive(act, true);
            long seekMs = Math.max(0, obj.optInt("seekSec", 0)) * 1000L;
            playEpisodeAt(index, seekMs, true, initial, true);
        } catch (Exception | LinkageError e) {
            Log.e(TAG, "创建原生播放界面失败");
            closePlayer();
            clearOverlay();
            view.setVisibility(View.VISIBLE);
            Toast.makeText(act, "无法创建原生播放器，可尝试网页播或外置播", Toast.LENGTH_LONG).show();
        }
    }

    private static PlayerView inflatePlayerView(Activity act, FrameLayout parent, boolean surface) {
        int layout = surface ? R.layout.car_player_surface : R.layout.car_player_view;
        PlayerView view = (PlayerView) LayoutInflater.from(act).inflate(layout, parent, false);
        view.setKeepScreenOn(true);
        view.setControllerShowTimeoutMs(4000);
        view.setResizeMode(zoomMode ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM : AspectRatioFrameLayout.RESIZE_MODE_FIT);
        return view;
    }

    private static TextView addButton(LinearLayout row, String label, View.OnClickListener listener) {
        TextView button = makeChipButton(row.getContext(), label);
        button.setOnClickListener(listener);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
        lp.leftMargin = dp(row.getContext(), 5);
        row.addView(button, lp);
        return button;
    }

    /** 全部控件挂载成功后才发布引用。窄屏优先收缩标题，按钮保持单行且可横向滑动。 */
    private static void ensurePlayerOverlay(Activity act) {
        if (playerOverlay != null) return;
        FrameLayout overlay = new FrameLayout(act);
        boolean mounted = false;
        try {
            overlay.setBackgroundColor(Color.BLACK);
            overlay.setClickable(true);
            overlay.setFocusable(true);
            overlay.setVisibility(View.GONE);
            PlayerView video = inflatePlayerView(act, overlay, useSurfaceView);
            overlay.addView(video, new FrameLayout.LayoutParams(-1, -1));

            LinearLayout bar = new LinearLayout(act);
            bar.setOrientation(LinearLayout.HORIZONTAL);
            bar.setGravity(Gravity.CENTER_VERTICAL);
            bar.setBackgroundColor(Color.argb(185, 14, 16, 22));
            int pad = dp(act, 6);
            bar.setPadding(pad, pad, pad, pad);
            addButton(bar, "返回", v -> closePlayer());
            TextView title = new TextView(act);
            title.setTextColor(Color.parseColor("#F7EAD1"));
            title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
            title.setSingleLine(true);
            title.setEllipsize(TextUtils.TruncateAt.END);
            title.setPadding(pad, 0, pad, 0);
            bar.addView(title, new LinearLayout.LayoutParams(0, -2, 1f));

            HorizontalScrollView scroll = new HorizontalScrollView(act);
            scroll.setHorizontalScrollBarEnabled(false);
            LinearLayout controls = new LinearLayout(act);
            controls.setGravity(Gravity.CENTER_VERTICAL);
            scroll.addView(controls, new FrameLayout.LayoutParams(-2, -2));
            bar.addView(scroll, new LinearLayout.LayoutParams(-2, -2));
            TextView quality = addButton(controls, QUALITY_NAMES[qualityIdx], v -> {
                qualityIdx = (qualityIdx + 1) % QUALITY_NAMES.length;
                qualityBtn.setText(QUALITY_NAMES[qualityIdx]);
                if (exoPlayer != null) applyQuality(exoPlayer);
                refreshDiagnostics();
            });
            TextView surface = addButton(controls, surfaceName(), v -> switchPlayerView());
            TextView decoder = addButton(controls, "自动", v -> {
                manualSoftwareDecoder = !preferSoftwareDecoder;
                preferSoftwareDecoder = manualSoftwareDecoder;
                replayCurrent(false);
            });
            TextView resize = addButton(controls, zoomMode ? "适应" : "铺满", v -> {
                zoomMode = !zoomMode;
                playerView.setResizeMode(zoomMode ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM : AspectRatioFrameLayout.RESIZE_MODE_FIT);
                resizeBtn.setText(zoomMode ? "适应" : "铺满");
            });
            TextView speed = addButton(controls, formatSpeed(SPEED_STEPS[speedIdx]), v -> {
                speedIdx = (speedIdx + 1) % SPEED_STEPS.length;
                if (exoPlayer != null) exoPlayer.setPlaybackSpeed(SPEED_STEPS[speedIdx]);
                speedBtn.setText(formatSpeed(SPEED_STEPS[speedIdx]));
            });
            TextView vol = addButton(controls, "音量", v -> toggleVolumePanel());
            addButton(controls, "诊断", v -> {
                diagnosticPanel.setVisibility(diagnosticPanel.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
                refreshDiagnostics();
            });
            TextView next = addButton(controls, "下一集", v -> playNextEpisode());
            overlay.addView(bar, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));

            LinearLayout osdBox = new LinearLayout(act);
            osdBox.setOrientation(LinearLayout.VERTICAL);
            osdBox.setGravity(Gravity.CENTER_HORIZONTAL);
            GradientDrawable osdBg = new GradientDrawable();
            osdBg.setColor(Color.argb(215, 18, 20, 28));
            osdBg.setCornerRadius(dp(act, 10));
            osdBg.setStroke(Math.max(1, dp(act, 1)), Color.parseColor("#E5B869"));
            osdBox.setBackground(osdBg);
            osdBox.setPadding(dp(act, 18), dp(act, 12), dp(act, 18), dp(act, 12));
            osdBox.setMinimumWidth(dp(act, 210));
            osdBox.setVisibility(View.GONE);
            TextView osdTitle = new TextView(act);
            osdTitle.setTextColor(Color.parseColor("#E5B869"));
            osdTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f);
            osdTitle.setGravity(Gravity.CENTER);
            osdBox.addView(osdTitle);
            TextView osdSub = new TextView(act);
            osdSub.setTextColor(Color.parseColor("#F7EAD1"));
            osdSub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
            osdSub.setGravity(Gravity.CENTER);
            osdSub.setPadding(0, dp(act, 4), 0, dp(act, 6));
            osdBox.addView(osdSub);
            ProgressBar osdBar = new ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal);
            osdBar.setMax(100);
            osdBar.setProgressTintList(ColorStateList.valueOf(Color.parseColor("#E5B869")));
            osdBar.setProgressBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#3A3F52")));
            osdBox.addView(osdBar, new LinearLayout.LayoutParams(dp(act, 180), dp(act, 6)));
            overlay.addView(osdBox, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

            LinearLayout volPanel = new LinearLayout(act);
            volPanel.setOrientation(LinearLayout.VERTICAL);
            volPanel.setGravity(Gravity.CENTER_HORIZONTAL);
            volPanel.setClickable(true);
            GradientDrawable volBg = new GradientDrawable();
            volBg.setColor(Color.argb(232, 18, 20, 28));
            volBg.setCornerRadius(dp(act, 12));
            volBg.setStroke(Math.max(1, dp(act, 1)), Color.parseColor("#E5B869"));
            volPanel.setBackground(volBg);
            volPanel.setPadding(dp(act, 16), dp(act, 12), dp(act, 16), dp(act, 12));
            volPanel.setVisibility(View.GONE);
            TextView volLabel = new TextView(act);
            volLabel.setTextColor(Color.parseColor("#F7EAD1"));
            volLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
            volLabel.setText("音量调节");
            volPanel.addView(volLabel);
            LinearLayout volRow = new LinearLayout(act);
            volRow.setOrientation(LinearLayout.HORIZONTAL);
            volRow.setGravity(Gravity.CENTER_VERTICAL);
            volRow.setPadding(0, dp(act, 8), 0, dp(act, 4));
            addButton(volRow, "静音", v -> setVolumeStep(0, true));
            addButton(volRow, " - ", v -> setVolumeStep(-10, false));
            SeekBar volSeek = new SeekBar(act);
            volSeek.setMax(100);
            volSeek.setThumbTintList(ColorStateList.valueOf(Color.parseColor("#E5B869")));
            volSeek.setProgressTintList(ColorStateList.valueOf(Color.parseColor("#E5B869")));
            LinearLayout.LayoutParams vsLp = new LinearLayout.LayoutParams(dp(act, 220), -2);
            vsLp.leftMargin = dp(act, 8);
            vsLp.rightMargin = dp(act, 8);
            volRow.addView(volSeek, vsLp);
            addButton(volRow, " + ", v -> setVolumeStep(10, false));
            addButton(volRow, "关闭", v -> volPanel.setVisibility(View.GONE));
            volPanel.addView(volRow);
            overlay.addView(volPanel, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

            CarPlayerGestures gestures = new CarPlayerGestures(new CarPlayerGestures.Host() {
                @Override
                public ExoPlayer getPlayer() { return exoPlayer; }
                @Override
                public PlayerView getPlayerView() { return playerView; }
                @Override
                public Activity getActivity() { return activity(); }
                @Override
                public float getSoftwareVolume() { return softwareVolume; }
                @Override
                public void setSoftwareVolume(float volume) {
                    softwareVolume = Math.max(0f, Math.min(1f, volume));
                    if (exoPlayer != null) exoPlayer.setVolume(softwareVolume);
                }
                @Override
                public void onSeekCommitted(long targetMs) {
                    positionMs = Math.max(0L, targetMs);
                    emitProgressToWeb();
                }
                @Override
                public void onVolumeAdjusted() {
                    syncVolumePanelUi();
                }
            }, MAIN_HANDLER, osdBox, osdTitle, osdSub, osdBar);
            gestures.bind(video);
            volSeek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
                @Override
                public void onProgressChanged(SeekBar barView, int progress, boolean fromUser) {
                    if (!fromUser) return;
                    applyVolumeFromUi(progress);
                }
                @Override
                public void onStartTrackingTouch(SeekBar barView) {}
                @Override
                public void onStopTrackingTouch(SeekBar barView) {}
            });

            LinearLayout banner = new LinearLayout(act);
            banner.setGravity(Gravity.CENTER_VERTICAL);
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(Color.argb(225, 22, 24, 32));
            bg.setCornerRadius(dp(act, 10));
            bg.setStroke(Math.max(1, dp(act, 1)), Color.parseColor("#E5B869"));
            banner.setBackground(bg);
            banner.setPadding(2 * pad, pad, pad, pad);
            banner.setVisibility(View.GONE);
            TextView status = new TextView(act);
            status.setTextColor(Color.parseColor("#F7EAD1"));
            status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
            status.setMaxWidth(Math.max(dp(act, 140), act.getResources().getDisplayMetrics().widthPixels - dp(act, 190)));
            banner.addView(status);
            addButton(banner, "重试", v -> replayCurrent(true));
            addButton(banner, "外置播", v -> {
                EpisodeItem item = currentEpisodes.get(currentEpIdx);
                String url = currentResult != null && !currentResult.url.isEmpty() ? currentResult.url : item.url;
                openExternal(url, currentTitle + " · " + item.name);
            });
            overlay.addView(banner, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

            ScrollView panel = new ScrollView(act);
            panel.setBackgroundColor(Color.argb(230, 14, 16, 22));
            panel.setVisibility(View.GONE);
            TextView details = new TextView(act);
            details.setTextColor(Color.parseColor("#F7EAD1"));
            details.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
            details.setPadding(2 * pad, pad, 2 * pad, pad);
            details.setMaxWidth(dp(act, 420));
            details.setOnClickListener(v -> panel.setVisibility(View.GONE));
            panel.addView(details, new FrameLayout.LayoutParams(-2, -2));
            FrameLayout.LayoutParams panelLp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.END);
            panelLp.setMargins(pad, dp(act, 54), pad, dp(act, 44));
            overlay.addView(panel, panelLp);

            ViewGroup host = act.findViewById(android.R.id.content);
            if (host == null) host = (ViewGroup) act.getWindow().getDecorView();
            host.addView(overlay, new FrameLayout.LayoutParams(-1, -1));
            playerOverlay = overlay;
            playerView = video;
            titleView = title;
            qualityBtn = quality;
            surfaceBtn = surface;
            decoderBtn = decoder;
            resizeBtn = resize;
            speedBtn = speed;
            volumeBtn = vol;
            nextBtn = next;
            volumePanel = volPanel;
            volumeSeekBar = volSeek;
            volumePercentText = volLabel;
            gestureOsdBox = osdBox;
            playerGestures = gestures;
            statusBanner = banner;
            statusTextView = status;
            diagnosticPanel = panel;
            diagnosticText = details;
            syncVolumePanelUi();
            mounted = true;
        } finally {
            if (!mounted) {
                if (overlay.getParent() instanceof ViewGroup) ((ViewGroup) overlay.getParent()).removeView(overlay);
                clearOverlay();
                WebView web = localWebView();
                if (web != null) web.setVisibility(View.VISIBLE);
            }
        }
    }

    private static String surfaceName() {
        return useSurfaceView ? "SurfaceView" : "TextureView";
    }

    /** 先接上新画面再移除旧画面，沿用同一播放器、时间轴和暂停状态。 */
    private static void switchPlayerView() {
        Activity act = activity();
        if (act == null || playerView == null) return;
        PlayerView old = playerView;
        PlayerView replacement = null;
        boolean rendered = firstFrameRendered;
        boolean oldMode = useSurfaceView;
        try {
            replacement = inflatePlayerView(act, playerOverlay, !useSurfaceView);
            playerOverlay.addView(replacement, 0, new FrameLayout.LayoutParams(-1, -1));
            if (exoPlayer != null) {
                cancelFirstFrameCheck();
                firstFrameRendered = false;
                PlayerView.switchTargetView(exoPlayer, old, replacement);
            }
            playerOverlay.removeView(old);
            old.setOnTouchListener(null);
            if (playerGestures != null) playerGestures.bind(replacement);
            playerView = replacement;
            useSurfaceView = !useSurfaceView;
            surfaceBtn.setText(surfaceName());
            if (exoPlayer != null && exoPlayer.getPlayerError() == null) updateFirstFrameState();
            refreshDiagnostics();
        } catch (RuntimeException | LinkageError e) {
            if (replacement != null) {
                replacement.setPlayer(null);
                playerOverlay.removeView(replacement);
            }
            if (old.getParent() == null) playerOverlay.addView(old, 0);
            old.setPlayer(null);
            old.setPlayer(exoPlayer);
            playerView = old;
            useSurfaceView = oldMode;
            surfaceBtn.setText(surfaceName());
            firstFrameRendered = rendered;
            showError("显示模式切换失败，已恢复原画面");
        }
    }

    /** 原画档取消分辨率、帧率和码率限制，低档优先选择兼容性更好的 H.264。 */
    private static void applyQuality(ExoPlayer player) {
        TrackSelectionParameters.Builder params = player.getTrackSelectionParameters().buildUpon();
        if (qualityIdx == 0) {
            params.setMaxVideoSize(1280, 720).setMaxVideoFrameRate(30).setMaxVideoBitrate(4_000_000)
                    .setPreferredVideoMimeType(MimeTypes.VIDEO_H264);
        } else if (qualityIdx == 1) {
            params.setMaxVideoSize(854, 480).setMaxVideoFrameRate(30).setMaxVideoBitrate(1_800_000)
                    .setPreferredVideoMimeType(MimeTypes.VIDEO_H264);
        } else {
            params.clearVideoSizeConstraints().clearViewportSizeConstraints().setMaxVideoFrameRate(Integer.MAX_VALUE)
                    .setMaxVideoBitrate(Integer.MAX_VALUE).setPreferredVideoMimeType(null);
        }
        player.setTrackSelectionParameters(params.build());
    }

    private static void playNextEpisode() {
        int next = currentEpIdx + 1;
        if (next >= currentEpisodes.size()) {
            Activity act = activity();
            if (act != null) Toast.makeText(act, "已经是最后一集了", Toast.LENGTH_SHORT).show();
            return;
        }
        emitProgressToWeb();
        playEpisodeAt(next, currentEpisodes.get(next).seekMs, true, null, true);
    }

    private static void replayCurrent(boolean refreshAddress) {
        emitProgressToWeb();
        boolean play = exoPlayer == null || exoPlayer.getPlayerError() != null || exoPlayer.getPlayWhenReady();
        CarMediaResolver.Result cached = refreshAddress ? null : currentResult;
        if (cached != null && !cached.error.isEmpty()) cached = null;
        playEpisodeAt(currentEpIdx, positionMs, play, cached, false);
    }

    /** 所有起播、换集、恢复和解码重试共用此入口，网页线路每次换集都从该集原页重新解析。 */
    private static void playEpisodeAt(int index, long seekMs, boolean play, CarMediaResolver.Result cached, boolean newSource) {
        if (!overlayVisible() || index < 0 || index >= currentEpisodes.size()) return;
        long session = invalidateSession();
        releasePlayer();
        currentEpIdx = index;
        positionMs = seekMs;
        playWhenReady = play;
        currentResult = cached;
        if (newSource) {
            autoSwRetried = false;
            preferSoftwareDecoder = manualSoftwareDecoder;
            droppedFrames = 0;
            lastError = "无";
        }
        decoderName = "待初始化";
        mediaHttpStatus = "未发起";
        videoCodec = "未知";
        resolution = "未知";
        firstFrameRendered = false;
        audioOnlyReady = false;
        EpisodeItem ep = currentEpisodes.get(index);
        titleView.setText(currentTitle + " · " + ep.name);
        nextBtn.setVisibility(currentEpisodes.size() > 1 ? View.VISIBLE : View.GONE);
        decoderBtn.setText(preferSoftwareDecoder ? "软解" : "自动");
        emitEpisodeSwitchToWeb(ep.url);
        refreshDiagnostics();
        resumePending = paused;
        if (paused) return;
        playerView.setVisibility(View.VISIBLE);
        showBanner("正在连接视频流…");
        if (cached != null) {
            prepareResolved(session, cached);
        } else if (ep.isWebRoute || !CarMediaResolver.isDirectPlayUrl(ep.url)) {
            showBanner(ep.isWebRoute ? "正在解析本集网页线路…" : "正在检查媒体类型…");
            String target = ep.isWebRoute ? ep.pageUrl : ep.url;
            resolveInBackground(session, target, ep.referer, ep.isWebRoute, result -> prepareResolved(session, result));
        } else {
            prepareResolved(session, CarMediaResolver.direct(ep.url, ep.referer));
        }
    }

    /** 复用共享连接池和内存会话，只采集本次播放的首个真实媒体响应，不另发探测请求。 */
    private static OkHttpClient playbackClient(long session) {
        AtomicBoolean recorded = new AtomicBoolean();
        return ensureOkHttpClient().newBuilder().addInterceptor(chain -> {
            Response response = chain.proceed(chain.request());
            if (session == playSessionId && recorded.compareAndSet(false, true)) {
                String status = "HTTP " + response.code() + " · " + CarMediaResolver.contentType(response);
                MAIN_HANDLER.post(() -> {
                    if (session != playSessionId) return;
                    mediaHttpStatus = status;
                    refreshDiagnostics();
                });
            }
            return response;
        }).build();
    }

    /** 仅把验证后的媒体交给播放器。解析失败时保留预检记录并允许重新请求。 */
    private static void prepareResolved(long session, CarMediaResolver.Result result) {
        Activity act = activity();
        if (session != playSessionId || act == null || !overlayVisible()) return;
        currentResult = result;
        if (!result.error.isEmpty() || !NativeHttpPolicy.isAllowedTargetUrl(result.url)) {
            showError(result.error.isEmpty() ? "视频地址无效" : result.error);
            return;
        }
        if (paused) {
            resumePending = true;
            return;
        }
        emitEpisodeSwitchToWeb(result.url);
        try {
            NextRenderersFactory renderers = new NextRenderersFactory(act);
            renderers.setEnableDecoderFallback(true);
            renderers.setExtensionRendererMode(preferSoftwareDecoder
                    ? DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER
                    : DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
            DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                    .setBufferDurationsMs(5000, 20000, 1500, 3000)
                    .setTargetBufferBytes(15 * 1024 * 1024)
                    .setPrioritizeTimeOverSizeThresholds(false)
                    .setBackBuffer(0, false)
                    .build();
            mediaHttpStatus = "等待响应";
            OkHttpDataSource.Factory data = new OkHttpDataSource.Factory(playbackClient(session)).setUserAgent(UA_MOBILE);
            if (!result.referer.isEmpty()) {
                data.setDefaultRequestProperties(Collections.singletonMap("Referer", result.referer));
            }
            ExoPlayer player = new ExoPlayer.Builder(act)
                    .setRenderersFactory(renderers)
                    .setLoadControl(loadControl)
                    .setMediaSourceFactory(new DefaultMediaSourceFactory(act).setDataSourceFactory(data))
                    .build();
            exoPlayer = player;
            applyQuality(player);
            attachListeners(player, session);
            playerView.setPlayer(player);
            MediaItem.Builder item = new MediaItem.Builder().setUri(result.url);
            if ("HLS".equals(result.streamType)) item.setMimeType(MimeTypes.APPLICATION_M3U8);
            player.setMediaItem(item.build(), positionMs);
            player.setVolume(softwareVolume);
            player.setPlaybackSpeed(SPEED_STEPS[speedIdx]);
            player.setPlayWhenReady(playWhenReady);
            player.prepare();
            scheduleProgress();
            refreshDiagnostics();
        } catch (RuntimeException | LinkageError e) {
            releasePlayer();
            showError("播放器初始化失败，请尝试切换显示模式或外置播");
        }
    }

    private static void scheduleProgress() {
        MAIN_HANDLER.removeCallbacks(PROGRESS_TICK);
        MAIN_HANDLER.postDelayed(PROGRESS_TICK, 3000L);
    }

    /** 同时核对播放器实例和会话编号，旧播放器释放时发出的事件不得影响新一集。 */
    private static void attachListeners(ExoPlayer player, long session) {
        player.addListener(new Player.Listener() {
            private boolean current() {
                return session == playSessionId && player == exoPlayer;
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (!current()) return;
                if (state != Player.STATE_READY) cancelFirstFrameCheck();
                if (state == Player.STATE_BUFFERING) {
                    showBanner("正在缓冲视频…");
                } else if (state == Player.STATE_READY) {
                    updateFirstFrameState();
                } else if (state == Player.STATE_ENDED && currentEpIdx + 1 < currentEpisodes.size()) {
                    MAIN_HANDLER.post(() -> {
                        if (current() && player.getPlaybackState() == Player.STATE_ENDED) playNextEpisode();
                    });
                }
            }

            @Override
            public void onRenderedFirstFrame() {
                if (!current()) return;
                firstFrameRendered = true;
                updateFirstFrameState();
                refreshDiagnostics();
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                if (!current()) return;
                Format format = player.getVideoFormat();
                if (format != null) {
                    recordVideoFormat(format);
                } else {
                    for (Tracks.Group group : tracks.getGroups()) {
                        if (group.getType() != C.TRACK_TYPE_VIDEO) continue;
                        for (int i = 0; i < group.length; i++) {
                            if (group.isTrackSelected(i)) {
                                recordVideoFormat(group.getTrackFormat(i));
                                break;
                            }
                        }
                    }
                }
                updateFirstFrameState();
                refreshDiagnostics();
            }

            @Override
            public void onVideoSizeChanged(VideoSize size) {
                if (!current()) return;
                recordVideoFormat(player.getVideoFormat());
                if (size.width > 0 && size.height > 0) resolution = size.width + " × " + size.height;
                refreshDiagnostics();
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                if (!current()) return;
                cancelFirstFrameCheck();
                CarPlaybackError failure = CarPlaybackError.classify(error);
                if (failure.httpCode > 0) mediaHttpStatus = "HTTP " + failure.httpCode;
                else if ("等待响应".equals(mediaHttpStatus)) mediaHttpStatus = "未收到响应";
                showError(failure.message);
                if (!failure.decoderFailure || autoSwRetried || preferSoftwareDecoder) return;
                autoSwRetried = true;
                preferSoftwareDecoder = true;
                showBanner(failure.message + "，正在尝试 FFmpeg 软解…");
                MAIN_HANDLER.post(() -> {
                    if (current()) replayCurrent(false);
                });
            }
        });
        player.addAnalyticsListener(new AnalyticsListener() {
            @Override
            public void onVideoDecoderInitialized(EventTime eventTime, String name,
                                                   long initializedTimestampMs, long initializationDurationMs) {
                if (session != playSessionId || player != exoPlayer) return;
                decoderName = diagnosticLabel(name);
                refreshDiagnostics();
            }

            @Override
            public void onVideoInputFormatChanged(EventTime eventTime, Format format, DecoderReuseEvaluation reuse) {
                if (session != playSessionId || player != exoPlayer) return;
                recordVideoFormat(format);
                refreshDiagnostics();
            }

            @Override
            public void onDroppedVideoFrames(EventTime eventTime, int count, long elapsedMs) {
                if (session != playSessionId || player != exoPlayer) return;
                droppedFrames += count;
                refreshDiagnostics();
            }
        });
    }

    private static void cancelFirstFrameCheck() {
        MAIN_HANDLER.removeCallbacks(FIRST_FRAME_CHECK);
        firstFramePending = false;
    }

    /** 就绪并不代表已出画面。只有首帧到达或确认没有视频轨时才撤下提示。 */
    private static void updateFirstFrameState() {
        if (exoPlayer == null || paused || exoPlayer.getPlayerError() != null
                || exoPlayer.getPlaybackState() != Player.STATE_READY) return;
        Tracks tracks = exoPlayer.getCurrentTracks();
        boolean hasVideo = tracks.containsType(C.TRACK_TYPE_VIDEO);
        audioOnlyReady = !hasVideo && tracks.isTypeSelected(C.TRACK_TYPE_AUDIO);
        if (firstFrameRendered || audioOnlyReady) {
            cancelFirstFrameCheck();
            statusBanner.setVisibility(View.GONE);
        } else if (!firstFramePending) {
            showBanner("等待视频首帧…");
            if (hasVideo) {
                firstFramePending = true;
                MAIN_HANDLER.postDelayed(FIRST_FRAME_CHECK, 4500L);
            }
        }
        refreshDiagnostics();
    }

    private static void showBanner(String text) {
        if (statusBanner == null) return;
        statusTextView.setText(text);
        statusBanner.setVisibility(View.VISIBLE);
    }

    private static void showError(String message) {
        lastError = message;
        showBanner(message);
        refreshDiagnostics();
    }

    private static String diagnosticLabel(String value) {
        if (value == null || value.isEmpty() || !value.matches("[a-zA-Z0-9_./,: +()\\-]{1,100}")
                || value.contains("://")) return "未知";
        return value;
    }

    private static void recordVideoFormat(Format format) {
        if (format == null) return;
        videoCodec = diagnosticLabel(format.sampleMimeType);
        if (format.codecs != null) videoCodec += " · " + diagnosticLabel(format.codecs);
        if (format.width > 0 && format.height > 0) resolution = format.width + " × " + format.height;
    }

    /** 不显示地址、请求头、凭据或异常原文，关闭面板时不拼接诊断字符串。 */
    @SuppressWarnings("deprecation")
    private static void refreshDiagnostics() {
        if (diagnosticPanel == null || diagnosticPanel.getVisibility() != View.VISIBLE) return;
        String abi = Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : Build.CPU_ABI;
        String stream = currentResult == null ? "未知" : currentResult.streamType;
        String checks = currentResult == null ? "等待响应" : currentResult.checks;
        diagnosticText.setText("播放诊断  ·  Android " + Build.VERSION.RELEASE + " / API " + Build.VERSION.SDK_INT + " / " + abi
                + "\n画质  " + QUALITY_NAMES[qualityIdx] + "    显示  " + surfaceName()
                + "\n解码策略  " + (preferSoftwareDecoder ? "FFmpeg 软解" : "自动") + "    解码器  " + decoderName
                + "\n编码  " + videoCodec + "    分辨率  " + resolution
                + "\n流类型  " + stream + "    缓冲目标  15 MiB"
                + "\n安全通道  " + tlsEngineLabel + (tlsCompatBypassed ? "（已自动兼容旧证书/时钟）" : "")
                + "\n首帧  " + (firstFrameRendered ? "已渲染" : audioOnlyReady ? "纯音频" : "未渲染")
                + "    累计丢帧  " + droppedFrames
                + "\n预检  " + checks + "\n媒体请求  " + mediaHttpStatus + "\n最近错误  " + lastError);
    }

    private static void toggleVolumePanel() {
        if (volumePanel == null) return;
        if (volumePanel.getVisibility() == View.VISIBLE) {
            volumePanel.setVisibility(View.GONE);
            return;
        }
        syncVolumePanelUi();
        volumePanel.setVisibility(View.VISIBLE);
    }

    private static void syncVolumePanelUi() {
        if (volumeSeekBar == null || volumePercentText == null) return;
        int pct = CarPlayerGestures.getCurrentVolumePercent(activity(), softwareVolume);
        volumeSeekBar.setProgress(pct);
        volumePercentText.setText("当前音量 " + pct + "%（也可在视频右侧上下滑动调节）");
        if (volumeBtn != null) volumeBtn.setText("音量" + pct + "%");
    }

    private static void setVolumeStep(int delta, boolean exact) {
        int cur = CarPlayerGestures.getCurrentVolumePercent(activity(), softwareVolume);
        applyVolumeFromUi(exact ? delta : cur + delta);
    }

    private static void applyVolumeFromUi(int percent) {
        Activity act = activity();
        CarPlayerGestures.Host bridge = new CarPlayerGestures.Host() {
            @Override
            public ExoPlayer getPlayer() { return exoPlayer; }
            @Override
            public PlayerView getPlayerView() { return playerView; }
            @Override
            public Activity getActivity() { return act; }
            @Override
            public float getSoftwareVolume() { return softwareVolume; }
            @Override
            public void setSoftwareVolume(float volume) {
                softwareVolume = Math.max(0f, Math.min(1f, volume));
                if (exoPlayer != null) exoPlayer.setVolume(softwareVolume);
            }
            @Override
            public void onSeekCommitted(long targetMs) {}
            @Override
            public void onVolumeAdjusted() {}
        };
        String label = CarPlayerGestures.applyVolumePercent(act, bridge, percent);
        int actual = CarPlayerGestures.getCurrentVolumePercent(act, softwareVolume);
        if (volumeSeekBar != null) volumeSeekBar.setProgress(actual);
        if (volumePercentText != null) volumePercentText.setText(label + "（也可在视频右侧上下滑动调节）");
        if (volumeBtn != null) volumeBtn.setText("音量" + actual + "%");
    }

    private static void closePlayer() {
        emitProgressToWeb();
        WebView web = localWebView();
        if (web != null && overlayVisible()) {
            web.evaluateJavascript("window.__nhCarPlayerClosed && window.__nhCarPlayerClosed(" + webPlaySeq + ")", null);
        }
        invalidateSession();
        releasePlayer();
        if (playerGestures != null) playerGestures.hideOsdNow();
        currentResult = null;
        currentEpisodes.clear();
        currentTitle = "";
        resumePending = false;
        if (playerOverlay != null) {
            playerOverlay.setVisibility(View.GONE);
            diagnosticPanel.setVisibility(View.GONE);
            diagnosticText.setText("");
            if (volumePanel != null) volumePanel.setVisibility(View.GONE);
        }
        WebView view = webViewRef != null ? webViewRef.get() : null;
        if (view != null) view.setVisibility(View.VISIBLE);
        Activity act = activity();
        if (act != null) {
            CarPlayerGestures.restoreWindowBrightness(act);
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

    /** 先断开监听器的身份校验，再解除显示目标并释放解码资源。 */
    private static void releasePlayer() {
        MAIN_HANDLER.removeCallbacks(PROGRESS_TICK);
        cancelFirstFrameCheck();
        ExoPlayer old = exoPlayer;
        exoPlayer = null;
        if (playerView != null) {
            try {
                playerView.setPlayer(null);
                if (paused) playerView.setVisibility(View.GONE);
            } catch (RuntimeException e) {
                Log.w(TAG, "解除视频视图绑定失败");
            }
        }
        if (old != null) {
            try { old.release(); } catch (RuntimeException e) { Log.w(TAG, "释放播放器失败"); }
        }
    }

    private static TextView makeChipButton(Context ctx, String text) {
        TextView tv = new TextView(ctx);
        tv.setText(text);
        tv.setSingleLine(true);
        tv.setMinHeight(dp(ctx, 36));
        tv.setTextColor(Color.parseColor("#F2F2F4"));
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        tv.setGravity(Gravity.CENTER);
        int hPad = dp(ctx, 8);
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

    /** 超限与正常读完必须分开处理，禁止把截断的正文作为成功结果交给页面。 */
    static final class BodyTooLargeException extends IOException {
        BodyTooLargeException() { super("响应体超过读取上限"); }
    }

    static byte[] readBounded(InputStream is, int maxBytes) throws IOException {
        try (InputStream in = is; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf, 0, Math.min(buf.length, maxBytes - bos.size() + 1))) != -1) {
                if (bos.size() + n > maxBytes) throw new BodyTooLargeException();
                bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        }
    }

    /** 仅监听本机地址，首选固定端口使网页存储来源保持稳定。 */
    private static final class LocalProxyServer {
        private final Context appCtx;
        private final Set<Socket> clients = Collections.synchronizedSet(new HashSet<>());
        private ServerSocket serverSocket;
        private volatile boolean running;
        volatile int port;

        LocalProxyServer(Context ctx) {
            appCtx = ctx.getApplicationContext();
        }

        boolean start() {
            try {
                InetAddress loopback = InetAddress.getByName("127.0.0.1");
                try {
                    serverSocket = new ServerSocket(18951, 64, loopback);
                } catch (BindException occupied) {
                    serverSocket = new ServerSocket(0, 64, loopback);
                }
                port = serverSocket.getLocalPort();
                running = true;
                Thread acceptThread = new Thread(() -> {
                    while (running) {
                        try {
                            Socket sock = serverSocket.accept();
                            clients.add(sock);
                            if (!running || !submitHttp(() -> handleClient(sock))) {
                                clients.remove(sock);
                                sock.close();
                            }
                        } catch (IOException e) {
                            if (running) Log.w(TAG, "本地代理接收连接失败");
                        }
                    }
                }, "NovaCar5-proxy-accept");
                acceptThread.setDaemon(true);
                acceptThread.start();
                return true;
            } catch (IOException | RuntimeException e) {
                stop();
                Log.w(TAG, "启动本地代理失败");
                return false;
            }
        }

        void stop() {
            running = false;
            if (serverSocket != null) {
                try { serverSocket.close(); } catch (IOException ignored) {}
            }
            synchronized (clients) {
                for (Socket client : clients) {
                    try { client.close(); } catch (IOException ignored) {}
                }
                clients.clear();
            }
        }

        private void handleClient(Socket sock) {
            try (Socket s = sock) {
                if (!running) return;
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
            } catch (IOException | IllegalArgumentException ignored) {
                // 页面切集或退出时可能主动关闭连接。
            } finally {
                clients.remove(sock);
            }
        }

        /** 清单需要完整的最终响应；普通媒体保留分段请求并只使用 16 KiB 转发缓冲。 */
        private void relayUpstream(String targetUrl, String rangeHeader, boolean headOnly, OutputStream out) throws IOException {
            boolean full = targetUrl.toLowerCase(Locale.US).contains(".m3u8");
            boolean triedOriginReferer = false;
            boolean headersWritten = false;
            while (running) {
                Request.Builder rb = new Request.Builder()
                        .url(targetUrl)
                        .header("User-Agent", UA_MOBILE)
                        .header("Accept", "*/*")
                        .header("Accept-Language", "zh-CN,zh;q=0.9");
                if (triedOriginReferer) {
                    HttpUrl parsed = HttpUrl.parse(targetUrl);
                    if (parsed != null) {
                        rb.header("Referer", parsed.scheme() + "://" + parsed.host() + "/");
                    }
                }
                if (!full && rangeHeader != null && !rangeHeader.isEmpty()) rb.header("Range", rangeHeader);
                if (!full && headOnly) rb.head();
                try (Response resp = ensureOkHttpClient().newCall(rb.build()).execute()) {
                    if (resp.code() == 403 && !triedOriginReferer && !headOnly && !full) {
                        triedOriginReferer = true;
                        continue;
                    }
                    String ctype = resp.header("Content-Type", "application/octet-stream");
                    String finalUrl = resp.request().url().toString();
                    boolean playlist = resp.isSuccessful() && (ctype.toLowerCase(Locale.US).contains("mpegurl")
                            || finalUrl.toLowerCase(Locale.US).contains(".m3u8"));
                    if (playlist && !full && (headOnly || resp.code() == 206)) {
                        full = true;
                        continue;
                    }
                    ResponseBody body = resp.body();
                    long length = body == null ? -1L : body.contentLength();
                    if (playlist && body != null) {
                        if (resp.code() == 206) {
                            writeSimpleResponse(out, 502, "Bad Gateway", "text/plain", new byte[0], true);
                            return;
                        }
                        byte[] manifest;
                        try {
                            if (length > MAX_BODY_BYTES) throw new BodyTooLargeException();
                            manifest = readBounded(body.byteStream(), MAX_BODY_BYTES);
                        } catch (BodyTooLargeException e) {
                            writeSimpleResponse(out, 413, "Payload Too Large", "text/plain; charset=utf-8",
                                    "播放清单超过 2 MiB".getBytes(StandardCharsets.UTF_8), headOnly);
                            return;
                        }
                        length = CarHlsPlaylist.rewritePlaylist(manifest, resp.request().url(), port, null);
                        String hdr = "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\n"
                                + "Access-Control-Allow-Origin: *\r\nCache-Control: no-store\r\n"
                                + "Content-Length: " + length + "\r\nConnection: close\r\n\r\n";
                        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                        headersWritten = true;
                        if (!headOnly) CarHlsPlaylist.rewritePlaylist(manifest, resp.request().url(), port, out);
                    } else {
                        StringBuilder hdr = new StringBuilder();
                        String msg = resp.message().isEmpty() ? "OK" : resp.message();
                        hdr.append("HTTP/1.1 ").append(resp.code()).append(" ").append(msg).append("\r\n");
                        hdr.append("Content-Type: ").append(ctype).append("\r\n");
                        hdr.append("Access-Control-Allow-Origin: *\r\nCache-Control: no-store\r\n");
                        hdr.append("Accept-Ranges: ").append(resp.header("Accept-Ranges", "bytes")).append("\r\n");
                        String contentRange = resp.header("Content-Range");
                        if (contentRange != null) hdr.append("Content-Range: ").append(contentRange).append("\r\n");
                        if (length >= 0L) hdr.append("Content-Length: ").append(length).append("\r\n");
                        hdr.append("Connection: close\r\n\r\n");
                        out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
                        headersWritten = true;
                        if (!headOnly && body != null) {
                            InputStream stream = body.byteStream();
                            byte[] buf = new byte[16 * 1024];
                            int n;
                            while ((n = stream.read(buf)) > 0) out.write(buf, 0, n);
                        }
                    }
                    out.flush();
                    return;
                } catch (IOException upstreamErr) {
                    if (!headersWritten) {
                        writeSimpleResponse(out, 502, "Bad Gateway", "text/plain; charset=utf-8", new byte[0], true);
                        return;
                    }
                    throw upstreamErr;
                }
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
                if (bos.size() >= 32 * 1024) throw new IOException("请求行过长");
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
