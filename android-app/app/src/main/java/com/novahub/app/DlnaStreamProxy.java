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
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/**
 * 轻量级局域网 HTTP 流媒体中转代理（无 Android SDK 依赖，可直接进行单元测试）：
 * 解决电视/盒子原生 DLNA 渲染器不支持 HTTPS 协议、老旧系统根证书过期、302 跨域重定向丢失以及
 * m3u8 嵌套相对路径失败导致的「HTTP 500 (714/716)」与黑屏问题。
 *
 * 安全设计：
 * - 仅接受局域网私网或本机回环来源连接；
 * - 每次投屏会话使用随机 128-bit 令牌路径，切集或退出投屏立即吊销旧映射；
 * - 所有上游请求均受 NativeHttpPolicy.isAllowedTargetUrl 约束，阻断内网回环 SSRF。
 */
public final class DlnaStreamProxy {
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_PLAYLIST_BYTES = 4 * 1024 * 1024;
    private static final int MAX_ROUTE_ENTRIES = 4096;
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36";
    private static final Pattern URI_ATTR_PAT = Pattern.compile("URI=\"([^\"]+)\"");

    private final Object lock = new Object();
    private final SecureRandom random = new SecureRandom();
    private final AtomicLong routeSeq = new AtomicLong(1000L);

    private ServerSocket serverSocket;
    private ExecutorService acceptPool;
    private ExecutorService workerPool;
    private volatile String sessionToken = "";

    private final Map<String, String> idToUrl = new LinkedHashMap<String, String>(256, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {
            return size() > MAX_ROUTE_ENTRIES;
        }
    };
    private final Map<String, String> urlToId = new LinkedHashMap<String, String>(256, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {
            return size() > MAX_ROUTE_ENTRIES;
        }
    };

    /**
     * 为目标视频地址注册新的投屏代理会话，返回可供指定局域网 IP 电视访问的纯 HTTP 地址。
     * 若目标地址非法或本地端口绑定失败，返回 null。
     */
    public String registerStream(String localHostIp, String rawTargetUrl) {
        if (localHostIp == null || localHostIp.trim().isEmpty()) return null;
        if (!NativeHttpPolicy.isAllowedTargetUrl(rawTargetUrl)) return null;
        try {
            int port = ensureStarted();
            if (port <= 0) return null;
            String cleanTarget = rawTargetUrl.trim();
            String token = generateHexToken();
            String rootId;
            synchronized (lock) {
                idToUrl.clear();
                urlToId.clear();
                sessionToken = token;
                rootId = mapUrlLocked(cleanTarget);
            }
            String fileName = inferStreamFileName(cleanTarget);
            return "http://" + localHostIp.trim() + ":" + port + "/dlna/" + token + "/" + rootId + "/" + fileName;
        } catch (Throwable e) {
            return null;
        }
    }

    /** 清理当前正在投屏的会话映射（停止投屏时调用，拒绝电视后续拉流） */
    public void clearSession() {
        synchronized (lock) {
            sessionToken = "";
            idToUrl.clear();
            urlToId.clear();
        }
    }

    /** 彻底关闭本地监听套接字与工作线程池 */
    public void shutdown() {
        clearSession();
        ServerSocket ss;
        ExecutorService ap;
        ExecutorService wp;
        synchronized (lock) {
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

    private int ensureStarted() throws IOException {
        synchronized (lock) {
            if (serverSocket != null && !serverSocket.isClosed()) {
                return serverSocket.getLocalPort();
            }
            ServerSocket ss = new ServerSocket();
            ss.setReuseAddress(true);
            ss.bind(new InetSocketAddress(0), 32);
            serverSocket = ss;
            acceptPool = Executors.newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "NovaDlna-proxy-accept");
                t.setDaemon(true);
                return t;
            });
            workerPool = Executors.newFixedThreadPool(6, r -> {
                Thread t = new Thread(r, "NovaDlna-proxy-worker");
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
            if (remote == null || (!remote.isLoopbackAddress() && !remote.isSiteLocalAddress() && !remote.isLinkLocalAddress())) {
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
            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                writeSimpleStatus(out, 405, "Method Not Allowed");
                return;
            }

            String rangeHeader = null;
            String hostHeader = null;
            for (int i = 0; i < 64; i++) {
                String hdr = readAsciiLine(in);
                if (hdr == null || hdr.isEmpty()) break;
                int colon = hdr.indexOf(':');
                if (colon <= 0) continue;
                String k = hdr.substring(0, colon).trim();
                String v = hdr.substring(colon + 1).trim();
                if ("Range".equalsIgnoreCase(k)) rangeHeader = v;
                else if ("Host".equalsIgnoreCase(k)) hostHeader = v;
            }

            String targetUrl = resolveRouteTarget(path);
            if (targetUrl == null || !NativeHttpPolicy.isAllowedTargetUrl(targetUrl)) {
                writeSimpleStatus(out, 404, "Not Found");
                return;
            }

            String basePrefix = buildProxyBasePrefix(client, hostHeader);
            proxyUpstream(targetUrl, method, rangeHeader, basePrefix, out);
        } catch (Throwable ignored) {
            // 电视端拖动进度或断开分片读取时关闭连接属正常行为
        } finally {
            try { client.close(); } catch (Throwable ignored) {}
        }
    }

    private String buildProxyBasePrefix(Socket client, String hostHeader) {
        String token = this.sessionToken;
        if (hostHeader != null && !hostHeader.isEmpty() && !hostHeader.contains("/")) {
            return "http://" + hostHeader + "/dlna/" + token;
        }
        String localIp = client.getLocalAddress() != null ? client.getLocalAddress().getHostAddress() : "127.0.0.1";
        return "http://" + localIp + ":" + client.getLocalPort() + "/dlna/" + token;
    }

    private String resolveRouteTarget(String rawPath) {
        if (rawPath == null) return null;
        int q = rawPath.indexOf('?');
        String cleanPath = q >= 0 ? rawPath.substring(0, q) : rawPath;
        // 期望格式：/dlna/<token>/<routeId>/<fileName>
        String[] segs = cleanPath.split("/");
        if (segs.length < 4 || !"dlna".equals(segs[1])) return null;
        String reqToken = segs[2];
        String routeId = segs[3];
        synchronized (lock) {
            if (sessionToken.isEmpty() || !sessionToken.equals(reqToken)) return null;
            return idToUrl.get(routeId);
        }
    }

    private void proxyUpstream(String initialUrl, String method, String rangeHeader,
                               String proxyBasePrefix, OutputStream clientOut) throws Exception {
        String currentUrl = initialUrl;
        HttpURLConnection conn = null;
        try {
            for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                if (!NativeHttpPolicy.isAllowedTargetUrl(currentUrl)) {
                    writeSimpleStatus(clientOut, 403, "Forbidden");
                    return;
                }
                conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(20000);
                // 若可能是 m3u8 且电视发了 HEAD，上游改用 GET 以便正确计算改写后的播放列表或兼容不支持 HEAD 的采集源
                boolean forceGetForPlaylist = "HEAD".equals(method) && looksLikeHlsUrl(currentUrl);
                conn.setRequestMethod(forceGetForPlaylist ? "GET" : method);
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                conn.setRequestProperty("Accept", "*/*");
                if (rangeHeader != null && !rangeHeader.isEmpty() && !looksLikeHlsUrl(currentUrl)) {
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
                boolean isHls = isHlsContent(currentUrl, contentType);

                if (isHls) {
                    byte[] rawBytes;
                    try (InputStream rawIn = wrapDecodedStream(conn)) {
                        rawBytes = readBounded(rawIn, MAX_PLAYLIST_BYTES);
                    }
                    String text = new String(rawBytes, StandardCharsets.UTF_8);
                    if (text.replace("\uFEFF", "").trim().startsWith("#EXTM3U")) {
                        String finalBaseUrl = currentUrl;
                        String rewritten = rewriteHlsPlaylist(text, finalBaseUrl, resUrl -> registerChildUrl(proxyBasePrefix, resUrl));
                        byte[] body = rewritten.getBytes(StandardCharsets.UTF_8);
                        String hdr = "HTTP/1.1 200 OK\r\n"
                                + "Content-Type: application/vnd.apple.mpegurl\r\n"
                                + "Content-Length: " + body.length + "\r\n"
                                + "Cache-Control: no-cache\r\n"
                                + "Access-Control-Allow-Origin: *\r\n"
                                + "Connection: close\r\n\r\n";
                        clientOut.write(hdr.getBytes(StandardCharsets.US_ASCII));
                        if (!"HEAD".equals(method)) {
                            clientOut.write(body);
                        }
                        clientOut.flush();
                        return;
                    }
                    // 内容并非 #EXTM3U（例如伪装后缀的直链小文件），按原字节返回
                    writeBinaryHeaders(clientOut, code, contentType, rawBytes.length, null, null);
                    if (!"HEAD".equals(method)) {
                        clientOut.write(rawBytes);
                    }
                    clientOut.flush();
                    return;
                }

                long contentLength = conn.getContentLengthLong();
                String contentRange = conn.getHeaderField("Content-Range");
                String acceptRanges = conn.getHeaderField("Accept-Ranges");
                String safeMime = (contentType != null && !contentType.isEmpty())
                        ? contentType : guessMediaMime(currentUrl);

                writeBinaryHeaders(clientOut, code, safeMime, contentLength, contentRange,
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

    /** URL 重写映射回调接口 */
    public interface UrlMapper {
        String map(String absoluteUrl);
    }

    /**
     * 重写 HLS (.m3u8) 播放列表中的所有子 m3u8、媒体分片及 #EXT-X-KEY / #EXT-X-MAP 的 URI：
     * 将相对路径补全为相对于最终上游地址的绝对 URL，并替换为本地局域网 HTTP 代理地址。
     */
    public static String rewriteHlsPlaylist(String playlistText, String basePlaylistUrl, UrlMapper mapper) {
        if (playlistText == null || playlistText.isEmpty() || basePlaylistUrl == null || mapper == null) {
            return playlistText != null ? playlistText : "";
        }
        URL base;
        try {
            base = new URL(basePlaylistUrl);
        } catch (Throwable e) {
            return playlistText;
        }

        String[] lines = playlistText.split("\r?\n", -1);
        StringBuilder sb = new StringBuilder(playlistText.length() + 512);
        for (int i = 0; i < lines.length; i++) {
            if (i > 0) sb.append('\n');
            String line = lines[i];
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                sb.append(line);
                continue;
            }
            if (trimmed.startsWith("#")) {
                if (trimmed.contains("URI=\"")) {
                    Matcher m = URI_ATTR_PAT.matcher(line);
                    StringBuffer lineBuf = new StringBuffer();
                    while (m.find()) {
                        String rawUri = m.group(1);
                        String mapped = resolveAndMapUri(base, rawUri, mapper);
                        m.appendReplacement(lineBuf, Matcher.quoteReplacement("URI=\"" + mapped + "\""));
                    }
                    m.appendTail(lineBuf);
                    sb.append(lineBuf);
                } else {
                    sb.append(line);
                }
                continue;
            }
            sb.append(resolveAndMapUri(base, trimmed, mapper));
        }
        return sb.toString();
    }

    private static String resolveAndMapUri(URL base, String rawRef, UrlMapper mapper) {
        if (rawRef == null || rawRef.isEmpty() || rawRef.startsWith("data:")) return rawRef;
        try {
            String abs = new URL(base, rawRef.trim()).toString();
            if (!NativeHttpPolicy.isAllowedTargetUrl(abs)) return rawRef;
            String mapped = mapper.map(abs);
            return (mapped != null && !mapped.isEmpty()) ? mapped : abs;
        } catch (Throwable e) {
            return rawRef;
        }
    }

    private String registerChildUrl(String proxyBasePrefix, String absoluteUrl) {
        String id;
        synchronized (lock) {
            if (sessionToken.isEmpty()) return absoluteUrl;
            id = mapUrlLocked(absoluteUrl);
        }
        return proxyBasePrefix + "/" + id + "/" + inferStreamFileName(absoluteUrl);
    }

    private String mapUrlLocked(String targetUrl) {
        String existing = urlToId.get(targetUrl);
        if (existing != null) {
            idToUrl.get(existing); // 刷新 LRU 顺序
            return existing;
        }
        String id = "r" + Long.toHexString(routeSeq.incrementAndGet());
        urlToId.put(targetUrl, id);
        idToUrl.put(id, targetUrl);
        return id;
    }

    static String inferStreamFileName(String rawUrl) {
        if (rawUrl == null) return "stream.mp4";
        String clean = rawUrl;
        int hash = clean.indexOf('#');
        if (hash >= 0) clean = clean.substring(0, hash);
        int q = clean.indexOf('?');
        if (q >= 0) clean = clean.substring(0, q);
        String lower = clean.toLowerCase(Locale.US);
        if (lower.endsWith(".m3u8") || rawUrl.toLowerCase(Locale.US).contains(".m3u8")) return "index.m3u8";
        if (lower.endsWith(".ts")) return "seg.ts";
        if (lower.endsWith(".m4s")) return "seg.m4s";
        if (lower.endsWith(".aac")) return "seg.aac";
        if (lower.endsWith(".key")) return "enc.key";
        if (lower.endsWith(".flv")) return "stream.flv";
        if (lower.endsWith(".mkv")) return "stream.mkv";
        return "stream.mp4";
    }

    private static boolean looksLikeHlsUrl(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase(Locale.US);
        return lower.contains(".m3u8");
    }

    private static boolean isHlsContent(String url, String contentType) {
        if (looksLikeHlsUrl(url)) return true;
        if (contentType == null) return false;
        String lower = contentType.toLowerCase(Locale.US);
        return lower.contains("mpegurl") || lower.contains("x-mpegurl");
    }

    private static String guessMediaMime(String url) {
        String name = inferStreamFileName(url);
        if (name.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
        if (name.endsWith(".ts")) return "video/mp2t";
        if (name.endsWith(".flv")) return "video/x-flv";
        if (name.endsWith(".aac")) return "audio/aac";
        if (name.endsWith(".key")) return "application/octet-stream";
        return "video/mp4";
    }

    private static InputStream wrapDecodedStream(HttpURLConnection conn) throws IOException {
        InputStream raw = conn.getInputStream();
        String enc = conn.getContentEncoding();
        if (enc != null && enc.toLowerCase(Locale.US).contains("gzip")) {
            return new GZIPInputStream(raw);
        }
        return raw;
    }

    private static byte[] readBounded(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(4096);
        byte[] buf = new byte[4096];
        int total = 0;
        int n;
        while ((n = in.read(buf)) >= 0) {
            total += n;
            if (total > maxBytes) {
                throw new IOException("Playlist exceeded maximum size");
            }
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private static void writeBinaryHeaders(OutputStream out, int statusCode, String contentType,
                                           long contentLength, String contentRange, String acceptRanges) throws IOException {
        String statusText = statusCode == 206 ? "Partial Content" : "OK";
        StringBuilder sb = new StringBuilder(256);
        sb.append("HTTP/1.1 ").append(statusCode).append(' ').append(statusText).append("\r\n");
        sb.append("Content-Type: ").append(contentType != null ? contentType : "video/mp4").append("\r\n");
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
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
    }

    private static void writeSimpleStatus(OutputStream out, int code, String text) throws IOException {
        String resp = "HTTP/1.1 " + code + " " + text + "\r\n"
                + "Content-Length: 0\r\n"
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
