package com.novahub.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

/**
 * APK 内置轻量级本机回环 HTTP 后台服务（仅监听 127.0.0.1）：
 * 1. 应用启动即自动拉起，为前端 WebView 提供健康的本机回环服务与 CORS 媒体流代理；
 * 2. 解决在线音频直链无 Access-Control-Allow-Origin 导致 WebAudio AnalyserNode 无法采集真实频谱的问题；
 * 3. 支持 HTTP Range 拖拽进度、上游重定向跟踪与按来源补全 UA/Referer，受 NativeHttpPolicy 安全边界保护。
 */
public final class LocalBackendServer {
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_ROUTE_ENTRIES = 512;
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36";

    public static final String SAME_ORIGIN_PREFIX = "https://" + NativeHttpPolicy.ORIGIN_HOST
            + NativeHttpPolicy.BASE_PATH + "__nh_local__/";

    /** 供 WebViewClient.shouldInterceptRequest 消费的同源媒体响应描述（无 Android SDK 依赖） */
    public static final class InterceptedMedia {
        public final String mimeType;
        public final int statusCode;
        public final String reasonPhrase;
        public final Map<String, String> headers;
        public final InputStream stream;

        InterceptedMedia(String mimeType, int statusCode, String reasonPhrase,
                         Map<String, String> headers, InputStream stream) {
            this.mimeType = mimeType;
            this.statusCode = statusCode;
            this.reasonPhrase = reasonPhrase;
            this.headers = headers;
            this.stream = stream;
        }
    }

    /** 允许在单元测试中注入自定义校验器的策略接口（生产默认使用 NativeHttpPolicy.isAllowedTargetUrl） */
    interface UrlValidator {
        boolean isAllowed(String url);
    }

    private final Object lock = new Object();
    private final SecureRandom random = new SecureRandom();
    private final AtomicLong routeSeq = new AtomicLong(100L);
    private final UrlValidator urlValidator;

    private ServerSocket serverSocket;
    private ExecutorService acceptPool;
    private ExecutorService workerPool;
    private volatile String sessionToken = "";

    private final Map<String, String> idToUrl = new LinkedHashMap<String, String>(128, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {
            return size() > MAX_ROUTE_ENTRIES;
        }
    };
    private final Map<String, String> urlToId = new LinkedHashMap<String, String>(128, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {
            return size() > MAX_ROUTE_ENTRIES;
        }
    };

    public LocalBackendServer() {
        this(NativeHttpPolicy::isAllowedTargetUrl);
    }

    LocalBackendServer(UrlValidator urlValidator) {
        this.urlValidator = urlValidator != null ? urlValidator : NativeHttpPolicy::isAllowedTargetUrl;
    }

    /** 确保本机后台监听已启动，并返回根地址（如 http://127.0.0.1:45678/local/<token>） */
    public String ensureStarted() {
        try {
            int port = bindIfNeeded();
            if (port <= 0 || sessionToken.isEmpty()) return "";
            return "http://127.0.0.1:" + port + "/local/" + sessionToken;
        } catch (Throwable e) {
            return "";
        }
    }

    /** 在后台线程预启动监听，避免阻塞主线程 */
    public void startAsync() {
        Thread t = new Thread(this::ensureStarted, "NovaLocal-boot");
        t.setDaemon(true);
        t.start();
    }

    /** 获取当前本机后台根地址，未启动时自动尝试拉起 */
    public String getBaseUrl() {
        return ensureStarted();
    }

    /** 为外链音频/媒体生成同源 HTTPS 拦截地址（https://kouyibaba.github.io/novahub-web/__nh_local__/...），避免 Mixed Content 拦截 */
    public String registerMediaUrl(String rawTargetUrl) {
        if (!urlValidator.isAllowed(rawTargetUrl)) return "";
        String base = ensureStarted();
        if (base.isEmpty()) return "";
        String cleanUrl = rawTargetUrl.trim();
        String routeId;
        String token;
        synchronized (lock) {
            if (sessionToken.isEmpty()) return "";
            token = sessionToken;
            routeId = mapUrlLocked(cleanUrl);
        }
        return SAME_ORIGIN_PREFIX + token + "/m/" + routeId + "/" + inferAudioFileName(cleanUrl);
    }

    /** 判断并处理来自 WebViewClient.shouldInterceptRequest 的同源媒体流请求 */
    public InterceptedMedia openInterceptedMedia(String requestUrl, String rawMethod, Map<String, String> requestHeaders) {
        if (requestUrl == null || !requestUrl.startsWith(SAME_ORIGIN_PREFIX)) return null;
        String rest = requestUrl.substring(SAME_ORIGIN_PREFIX.length());
        int q = rest.indexOf('?');
        if (q >= 0) rest = rest.substring(0, q);
        String[] segs = rest.split("/");
        // 期望路径：<token>/m/<routeId>/<fileName>
        if (segs.length < 3 || !"m".equals(segs[1])) {
            return emptyErrorResponse(404, "Not Found");
        }
        String reqToken = segs[0];
        String activeToken;
        String targetUrl;
        synchronized (lock) {
            activeToken = sessionToken;
            targetUrl = idToUrl.get(segs[2]);
        }
        if (activeToken.isEmpty() || !activeToken.equals(reqToken)) {
            return emptyErrorResponse(403, "Forbidden");
        }
        if (targetUrl == null || !urlValidator.isAllowed(targetUrl)) {
            return emptyErrorResponse(404, "Not Found");
        }

        String method = (rawMethod == null || rawMethod.trim().isEmpty())
                ? "GET" : rawMethod.trim().toUpperCase(Locale.US);
        String rangeHeader = findHeaderIgnoreCase(requestHeaders, "Range");
        try {
            String currentUrl = targetUrl;
            for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                if (!urlValidator.isAllowed(currentUrl)) {
                    return emptyErrorResponse(403, "Forbidden");
                }
                HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(25000);
                conn.setRequestMethod(method);
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                conn.setRequestProperty("Accept", "*/*");
                if (rangeHeader != null && !rangeHeader.isEmpty()) {
                    conn.setRequestProperty("Range", rangeHeader);
                }

                int code = conn.getResponseCode();
                if ((code == 301 || code == 302 || code == 303 || code == 307 || code == 308) && hop < MAX_REDIRECTS) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc != null && !loc.trim().isEmpty()) {
                        currentUrl = new URL(new URL(currentUrl), loc.trim()).toString();
                        continue;
                    }
                    return emptyErrorResponse(502, "Bad Gateway");
                }

                if (code >= 400 || code < 200) {
                    conn.disconnect();
                    return emptyErrorResponse(code >= 400 ? code : 502, "Upstream Error");
                }

                String safeMime = resolveAudioMime(conn.getContentType(), currentUrl);
                long contentLength = conn.getContentLengthLong();
                String contentRange = conn.getHeaderField("Content-Range");
                String acceptRanges = conn.getHeaderField("Accept-Ranges");

                Map<String, String> headers = new LinkedHashMap<>();
                headers.put("Content-Type", safeMime);
                headers.put("Accept-Ranges", (acceptRanges != null && !acceptRanges.isEmpty()) ? acceptRanges : "bytes");
                if (contentLength >= 0) headers.put("Content-Length", String.valueOf(contentLength));
                if (contentRange != null && !contentRange.isEmpty()) headers.put("Content-Range", contentRange);
                headers.put("Access-Control-Allow-Origin", "*");
                headers.put("Cache-Control", "no-store");

                String reason = code == 206 ? "Partial Content" : "OK";
                if ("HEAD".equals(method)) {
                    conn.disconnect();
                    return new InterceptedMedia(safeMime, code, reason, headers,
                            new java.io.ByteArrayInputStream(new byte[0]));
                }
                final HttpURLConnection activeConn = conn;
                InputStream wrapped = new java.io.FilterInputStream(conn.getInputStream()) {
                    @Override
                    public void close() throws IOException {
                        try {
                            super.close();
                        } finally {
                            activeConn.disconnect();
                        }
                    }
                };
                return new InterceptedMedia(safeMime, code, reason, headers, wrapped);
            }
            return emptyErrorResponse(502, "Too Many Redirects");
        } catch (Throwable e) {
            return emptyErrorResponse(502, "Bad Gateway");
        }
    }

    private static InterceptedMedia emptyErrorResponse(int code, String reason) {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Cache-Control", "no-store");
        return new InterceptedMedia("audio/mpeg", code, reason, headers,
                new java.io.ByteArrayInputStream(new byte[0]));
    }

    private static String findHeaderIgnoreCase(Map<String, String> headers, String name) {
        if (headers == null || name == null) return null;
        for (Map.Entry<String, String> e : headers.entrySet()) {
            if (e.getKey() != null && name.equalsIgnoreCase(e.getKey())) {
                return e.getValue();
            }
        }
        return null;
    }

    /** 关闭本机后台服务与所有工作线程 */
    public void shutdown() {
        ServerSocket ss;
        ExecutorService ap;
        ExecutorService wp;
        synchronized (lock) {
            sessionToken = "";
            idToUrl.clear();
            urlToId.clear();
            ss = serverSocket;
            ap = acceptPool;
            wp = workerPool;
            serverSocket = null;
            acceptPool = null;
            workerPool = null;
        }
        if (ss != null) {
            try { ss.close(); } catch (Throwable ignored) {}
        }
        if (ap != null) ap.shutdownNow();
        if (wp != null) wp.shutdownNow();
    }

    private int bindIfNeeded() throws IOException {
        synchronized (lock) {
            if (serverSocket != null && !serverSocket.isClosed() && !sessionToken.isEmpty()) {
                return serverSocket.getLocalPort();
            }
            ServerSocket ss = new ServerSocket();
            ss.setReuseAddress(true);
            // 仅绑定 127.0.0.1 回环地址，拒绝外部局域网访问
            ss.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 32);
            sessionToken = generateHexToken();
            serverSocket = ss;
            acceptPool = Executors.newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "NovaLocal-accept");
                t.setDaemon(true);
                return t;
            });
            workerPool = Executors.newFixedThreadPool(6, r -> {
                Thread t = new Thread(r, "NovaLocal-worker");
                t.setDaemon(true);
                return t;
            });
            acceptPool.execute(() -> acceptLoop(ss));
            return ss.getLocalPort();
        }
    }

    private void acceptLoop(ServerSocket ss) {
        while (!ss.isClosed()) {
            try {
                final Socket client = ss.accept();
                ExecutorService wp;
                synchronized (lock) {
                    wp = workerPool;
                }
                if (wp == null || wp.isShutdown()) {
                    try { client.close(); } catch (Throwable ignored) {}
                    break;
                }
                wp.execute(() -> handleClient(client));
            } catch (Throwable e) {
                if (ss.isClosed()) break;
            }
        }
    }

    private void handleClient(Socket client) {
        try {
            client.setSoTimeout(20000);
            InetAddress remote = client.getInetAddress();
            if (remote == null || !remote.isLoopbackAddress()) {
                return;
            }

            InputStream in = new BufferedInputStream(client.getInputStream(), 4096);
            OutputStream out = client.getOutputStream();

            String reqLine = readAsciiLine(in);
            if (reqLine == null || reqLine.isEmpty()) return;
            String[] parts = reqLine.split(" ");
            if (parts.length < 2) {
                writeSimpleStatus(out, 400, "Bad Request");
                return;
            }
            String method = parts[0].trim().toUpperCase(Locale.US);
            String path = parts[1].trim();

            String rangeHeader = null;
            for (int i = 0; i < 64; i++) {
                String hdr = readAsciiLine(in);
                if (hdr == null || hdr.isEmpty()) break;
                int colon = hdr.indexOf(':');
                if (colon <= 0) continue;
                String k = hdr.substring(0, colon).trim();
                String v = hdr.substring(colon + 1).trim();
                if ("Range".equalsIgnoreCase(k)) rangeHeader = v;
            }

            if ("OPTIONS".equals(method)) {
                writePreflight(out);
                return;
            }
            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                writeSimpleStatus(out, 405, "Method Not Allowed");
                return;
            }

            int q = path.indexOf('?');
            String cleanPath = q >= 0 ? path.substring(0, q) : path;
            String[] segs = cleanPath.split("/");
            // 期望路径：/local/<token>/health 或 /local/<token>/m/<routeId>/<fileName>
            if (segs.length < 4 || !"local".equals(segs[1])) {
                writeSimpleStatus(out, 404, "Not Found");
                return;
            }
            String reqToken = segs[2];
            String activeToken;
            synchronized (lock) {
                activeToken = sessionToken;
            }
            if (activeToken.isEmpty() || !activeToken.equals(reqToken)) {
                writeSimpleStatus(out, 403, "Forbidden");
                return;
            }

            if ("health".equals(segs[3])) {
                int port;
                synchronized (lock) {
                    port = serverSocket != null ? serverSocket.getLocalPort() : 0;
                }
                byte[] body = ("{\"ok\":true,\"service\":\"novahub-local\",\"port\":" + port + "}")
                        .getBytes(StandardCharsets.UTF_8);
                String hdr = "HTTP/1.1 200 OK\r\n"
                        + "Content-Type: application/json; charset=utf-8\r\n"
                        + "Content-Length: " + body.length + "\r\n"
                        + "Cache-Control: no-store\r\n"
                        + "Access-Control-Allow-Origin: *\r\n"
                        + "Connection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                if (!"HEAD".equals(method)) out.write(body);
                out.flush();
                return;
            }

            if (!"m".equals(segs[3]) || segs.length < 5) {
                writeSimpleStatus(out, 404, "Not Found");
                return;
            }

            String targetUrl;
            synchronized (lock) {
                targetUrl = idToUrl.get(segs[4]);
            }
            if (targetUrl == null || !urlValidator.isAllowed(targetUrl)) {
                writeSimpleStatus(out, 404, "Not Found");
                return;
            }

            proxyUpstream(targetUrl, method, rangeHeader, out);
        } catch (Throwable ignored) {
            // 播放器切歌或拖拽进度主动关闭连接属正常行为
        } finally {
            try { client.close(); } catch (Throwable ignored) {}
        }
    }

    private void proxyUpstream(String initialUrl, String method, String rangeHeader, OutputStream clientOut) throws Exception {
        String currentUrl = initialUrl;
        HttpURLConnection conn = null;
        try {
            for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                if (!urlValidator.isAllowed(currentUrl)) {
                    writeSimpleStatus(clientOut, 403, "Forbidden");
                    return;
                }
                conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(25000);
                conn.setRequestMethod(method);
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                conn.setRequestProperty("Accept", "*/*");
                String lowerHost = currentUrl.toLowerCase(Locale.US);
                if (lowerHost.contains("163.com") || lowerHost.contains("126.net")) {
                    conn.setRequestProperty("Referer", "https://music.163.com/");
                } else if (lowerHost.contains("kuwo.cn")) {
                    conn.setRequestProperty("Referer", "https://www.kuwo.cn/");
                }
                if (rangeHeader != null && !rangeHeader.isEmpty()) {
                    conn.setRequestProperty("Range", rangeHeader);
                }

                int code = conn.getResponseCode();
                if ((code == 301 || code == 302 || code == 303 || code == 307 || code == 308) && hop < MAX_REDIRECTS) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (loc != null && !loc.trim().isEmpty()) {
                        currentUrl = new URL(new URL(currentUrl), loc.trim()).toString();
                        continue;
                    }
                    writeSimpleStatus(clientOut, 502, "Bad Gateway");
                    return;
                }

                if (code >= 400) {
                    writeSimpleStatus(clientOut, code, "Upstream Error");
                    return;
                }

                String contentType = conn.getContentType();
                String safeMime = resolveAudioMime(contentType, currentUrl);
                long contentLength = conn.getContentLengthLong();
                String contentRange = conn.getHeaderField("Content-Range");
                String acceptRanges = conn.getHeaderField("Accept-Ranges");

                writeMediaHeaders(clientOut, code, safeMime, contentLength, contentRange,
                        acceptRanges != null ? acceptRanges : "bytes");
                if (!"HEAD".equals(method)) {
                    try (InputStream in = conn.getInputStream()) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) >= 0) {
                            if (n > 0) clientOut.write(buf, 0, n);
                        }
                    }
                }
                clientOut.flush();
                return;
            }
            writeSimpleStatus(clientOut, 502, "Too Many Redirects");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private String mapUrlLocked(String targetUrl) {
        String existing = urlToId.get(targetUrl);
        if (existing != null) {
            idToUrl.get(existing);
            return existing;
        }
        String id = "m" + Long.toHexString(routeSeq.incrementAndGet());
        urlToId.put(targetUrl, id);
        idToUrl.put(id, targetUrl);
        return id;
    }

    static String inferAudioFileName(String rawUrl) {
        if (rawUrl == null) return "track.mp3";
        String clean = rawUrl;
        int hash = clean.indexOf('#');
        if (hash >= 0) clean = clean.substring(0, hash);
        int q = clean.indexOf('?');
        if (q >= 0) clean = clean.substring(0, q);
        String lower = clean.toLowerCase(Locale.US);
        if (lower.endsWith(".flac")) return "track.flac";
        if (lower.endsWith(".m4a")) return "track.m4a";
        if (lower.endsWith(".aac")) return "track.aac";
        if (lower.endsWith(".ogg")) return "track.ogg";
        if (lower.endsWith(".wav")) return "track.wav";
        if (lower.endsWith(".mp4")) return "track.mp4";
        if (lower.endsWith(".webm")) return "track.webm";
        return "track.mp3";
    }

    private static String resolveAudioMime(String contentType, String url) {
        if (contentType != null && !contentType.trim().isEmpty()
                && !contentType.toLowerCase(Locale.US).contains("octet-stream")) {
            return contentType.trim();
        }
        String name = inferAudioFileName(url);
        if (name.endsWith(".flac")) return "audio/flac";
        if (name.endsWith(".m4a")) return "audio/mp4";
        if (name.endsWith(".aac")) return "audio/aac";
        if (name.endsWith(".ogg")) return "audio/ogg";
        if (name.endsWith(".wav")) return "audio/wav";
        if (name.endsWith(".mp4")) return "audio/mp4";
        if (name.endsWith(".webm")) return "audio/webm";
        return "audio/mpeg";
    }

    private static void writePreflight(OutputStream out) throws IOException {
        String resp = "HTTP/1.1 204 No Content\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n"
                + "Access-Control-Allow-Headers: Range, Content-Type\r\n"
                + "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n"
                + "Access-Control-Max-Age: 86400\r\n"
                + "Connection: close\r\n\r\n";
        out.write(resp.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static void writeMediaHeaders(OutputStream out, int statusCode, String contentType,
                                          long contentLength, String contentRange, String acceptRanges) throws IOException {
        String statusText = statusCode == 206 ? "Partial Content" : "OK";
        StringBuilder sb = new StringBuilder(320);
        sb.append("HTTP/1.1 ").append(statusCode).append(' ').append(statusText).append("\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        if (contentLength >= 0) {
            sb.append("Content-Length: ").append(contentLength).append("\r\n");
        }
        if (contentRange != null && !contentRange.isEmpty()) {
            sb.append("Content-Range: ").append(contentRange).append("\r\n");
        }
        if (acceptRanges != null && !acceptRanges.isEmpty()) {
            sb.append("Accept-Ranges: ").append(acceptRanges).append("\r\n");
        }
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
    }

    private static void writeSimpleStatus(OutputStream out, int code, String text) throws IOException {
        String resp = "HTTP/1.1 " + code + " " + text + "\r\n"
                + "Content-Length: 0\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Connection: close\r\n\r\n";
        out.write(resp.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static String readAsciiLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(128);
        int b;
        boolean gotAny = false;
        while ((b = in.read()) != -1) {
            gotAny = true;
            if (b == '\n') break;
            if (b != '\r' && buf.size() < 8192) {
                buf.write(b);
            }
        }
        if (!gotAny && buf.size() == 0) return null;
        return buf.toString(StandardCharsets.ISO_8859_1.name());
    }

    private String generateHexToken() {
        byte[] bytes = new byte[16];
        random.nextBytes(bytes);
        StringBuilder sb = new StringBuilder(32);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }
}
