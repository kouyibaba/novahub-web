package com.novahub.app;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

/**
 * 原生无跨域 HTTP / WebDAV 请求执行器：
 * 支持自定义 User-Agent / Referer / Authorization（用于酷我无损、网易直连、苹果 CMS 采集源及 WebDAV 备份同步）。
 */
public final class NativeHttpBridge {
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_BODY_BYTES = 8 * 1024 * 1024;
    private static final ExecutorService POOL = Executors.newFixedThreadPool(8, r -> {
        Thread t = new Thread(r, "NovaHub-native-http");
        t.setDaemon(true);
        return t;
    });

    public interface Callback {
        void onComplete(JSONObject result);
    }

    private NativeHttpBridge() {}

    private static final class Call {
        volatile boolean cancelled;
        volatile HttpURLConnection connection;
    }
    private static final ConcurrentHashMap<String, Call> RUNNING = new ConcurrentHashMap<>();

    public static void cancel(String id) {
        if (id == null) return;
        Call call = RUNNING.remove(id);
        if (call == null) return;
        call.cancelled = true;
        HttpURLConnection connection = call.connection;
        if (connection != null) connection.disconnect();
    }

    public static void executeAsync(final String id, final String url, final String method, final String headersJson,
                                    final String body, final int timeoutMs, final Callback callback) {
        Call call = new Call();
        if (RUNNING.putIfAbsent(id, call) != null) return;
        POOL.execute(() -> {
            try {
                if (call.cancelled) return;
                JSONObject res = executeSync(call, url, method, headersJson, body, timeoutMs);
                if (!call.cancelled && callback != null) callback.onComplete(res);
            } finally {
                RUNNING.remove(id, call);
            }
        });
    }

    private static JSONObject executeSync(Call call, String rawUrl, String rawMethod, String headersJson, String body, int timeoutMs) {
        JSONObject out = new JSONObject();
        try {
            if (!NativeHttpPolicy.isAllowedTargetUrl(rawUrl)) {
                out.put("ok", false);
                out.put("status", 0);
                out.put("error", "Blocked or invalid target URL");
                return out;
            }
            String method = (rawMethod == null || rawMethod.trim().isEmpty())
                    ? "GET" : rawMethod.trim().toUpperCase(Locale.US);
            int timeout = Math.max(1500, Math.min(30000, timeoutMs > 0 ? timeoutMs : 8000));
            JSONObject customHeaders = (headersJson != null && !headersJson.trim().isEmpty())
                    ? new JSONObject(headersJson) : new JSONObject();

            boolean privateRequest = !"GET".equals(method);
            for (Iterator<String> it = customHeaders.keys(); it.hasNext();) {
                String name = it.next().trim();
                if ("Authorization".equalsIgnoreCase(name) || "Cookie".equalsIgnoreCase(name)) privateRequest = true;
            }
            String currentUrl = rawUrl.trim();
            String currentMethod = method;
            String currentBody = body;

            for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                if (!NativeHttpPolicy.isAllowedTargetUrl(currentUrl)) {
                    out.put("ok", false);
                    out.put("status", 0);
                    out.put("error", "Redirected to blocked URL");
                    return out;
                }
                HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                try {
                    call.connection = conn;
                    if (call.cancelled) throw new InterruptedException();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(timeout);
                    conn.setReadTimeout(timeout);
                    conn.setRequestMethod(currentMethod);
                    conn.setRequestProperty("Accept-Encoding", "gzip");
                    boolean hasUa = false;
                    Iterator<String> keys = customHeaders.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        if (k == null || k.trim().isEmpty()) continue;
                        if ("user-agent".equalsIgnoreCase(k.trim())) hasUa = true;
                        String val = customHeaders.optString(k, "");
                        conn.setRequestProperty(k.trim(), val);
                    }
                    if (!hasUa) {
                        conn.setRequestProperty("User-Agent",
                                "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36");
                    }

                    if (currentBody != null && !currentBody.isEmpty()
                            && ("POST".equals(currentMethod) || "PUT".equals(currentMethod) || "DELETE".equals(currentMethod))) {
                        byte[] payload = currentBody.getBytes(StandardCharsets.UTF_8);
                        conn.setDoOutput(true);
                        conn.setFixedLengthStreamingMode(payload.length);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(payload);
                        }
                    }

                    int code = conn.getResponseCode();
                    if ((code == 301 || code == 302 || code == 303 || code == 307 || code == 308) && hop < MAX_REDIRECTS) {
                        String loc = conn.getHeaderField("Location");
                        if (loc != null && !loc.trim().isEmpty()) {
                            URL resolved = new URL(new URL(currentUrl), loc.trim());
                            if (!NativeHttpPolicy.allowRedirect(currentUrl, resolved.toString(), privateRequest))
                                throw new IllegalStateException("请使用服务器的最终 HTTPS 地址");
                            currentUrl = resolved.toString();
                            if (code == 303 || ((code == 301 || code == 302) && "POST".equals(currentMethod))) {
                                currentMethod = "GET";
                                currentBody = null;
                            }
                            continue;
                        }
                    }

                    InputStream rawStream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    String text = "";
                    if (rawStream != null) {
                        String encoding = conn.getContentEncoding();
                        InputStream in = (encoding != null && encoding.toLowerCase(Locale.US).contains("gzip"))
                                ? new GZIPInputStream(rawStream) : rawStream;
                        text = readUtf8Bounded(in, MAX_BODY_BYTES);
                    }

                    JSONObject respHeaders = new JSONObject();
                    Map<String, List<String>> fields = conn.getHeaderFields();
                    if (fields != null) {
                        for (Map.Entry<String, List<String>> entry : fields.entrySet()) {
                            if (entry.getKey() != null && entry.getValue() != null && !entry.getValue().isEmpty()) {
                                respHeaders.put(entry.getKey().toLowerCase(Locale.US), entry.getValue().get(0));
                            }
                        }
                    }

                    out.put("ok", code >= 200 && code < 300);
                    out.put("status", code);
                    out.put("body", text);
                    out.put("headers", respHeaders);
                    out.put("finalUrl", currentUrl);
                    return out;
                } finally {
                    call.connection = null;
                    conn.disconnect();
                }
            }
            out.put("ok", false);
            out.put("status", 0);
            out.put("error", "Too many redirects");
        } catch (Throwable e) {
            try {
                out.put("ok", false);
                if (!out.has("status")) out.put("status", 0);
                out.put("error", e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
            } catch (Throwable ignored) {}
        }
        return out;
    }

    public static void fetchSubtitleAsync(final String id, final String url, final Callback callback) {
        Call call = new Call();
        if (RUNNING.putIfAbsent(id, call) != null) return;
        POOL.execute(() -> {
            try {
                if (call.cancelled) return;
                JSONObject res = fetchSubtitleSync(call, url);
                if (!call.cancelled && callback != null) callback.onComplete(res);
            } finally {
                RUNNING.remove(id, call);
            }
        });
    }

    private static byte[] httpGetBytesSync(Call call, String rawUrl, String referer, int maxBytes) throws Exception {
        String currentUrl = rawUrl.trim();
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!NativeHttpPolicy.isAllowedTargetUrl(currentUrl)) {
                throw new IllegalStateException("Blocked or invalid URL");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            try {
                call.connection = conn;
                if (call.cancelled) throw new InterruptedException();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Accept-Encoding", "gzip");
                conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
                conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9");
                conn.setRequestProperty("User-Agent",
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36");
                if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
                int code = conn.getResponseCode();
                if ((code == 301 || code == 302 || code == 303 || code == 307 || code == 308) && hop < MAX_REDIRECTS) {
                    String loc = conn.getHeaderField("Location");
                    if (loc != null && !loc.trim().isEmpty()) {
                        URL resolved = new URL(new URL(currentUrl), loc.trim());
                        if (!NativeHttpPolicy.allowRedirect(currentUrl, resolved.toString(), false)) {
                            throw new IllegalStateException("Blocked redirect");
                        }
                        currentUrl = resolved.toString();
                        continue;
                    }
                }
                if (code < 200 || code >= 300) throw new IllegalStateException("HTTP " + code);
                InputStream rawStream = conn.getInputStream();
                if (rawStream == null) return new byte[0];
                String encoding = conn.getContentEncoding();
                InputStream in = (encoding != null && encoding.toLowerCase(Locale.US).contains("gzip"))
                        ? new GZIPInputStream(rawStream) : rawStream;
                return readBytesBounded(in, maxBytes);
            } finally {
                call.connection = null;
                conn.disconnect();
            }
        }
        throw new IllegalStateException("Too many redirects");
    }

    private static JSONObject fetchSubtitleSync(Call call, String rawUrl) {
        JSONObject out = new JSONObject();
        try {
            if (!NativeHttpPolicy.isAllowedTargetUrl(rawUrl)) {
                out.put("ok", false);
                out.put("error", "无效或受限的字幕地址");
                return out;
            }
            String subName = "subtitle.srt";
            byte[] raw = httpGetBytesSync(call, rawUrl, "https://assrt.net/sub/", 4 * 1024 * 1024);
            String head = new String(raw, 0, Math.min(raw.length, 2048), StandardCharsets.UTF_8).toLowerCase(Locale.US);
            if (head.contains("<html") || head.contains("<!doctype")) {
                String page = new String(raw, StandardCharsets.UTF_8);
                Matcher m = Pattern.compile("href=\"([^\"]*(?:/download/\\d+/[^\"]+|/sub/[^\"]*\\.(?:zip|srt|vtt|ass|ssa))[^\"]*)\"",
                        Pattern.CASE_INSENSITIVE).matcher(page);
                if (!m.find()) {
                    out.put("ok", false);
                    out.put("error", "未在页面找到可用字幕文件");
                    return out;
                }
                String dlHref = m.group(1).replace("&amp;", "&");
                String dlUrl = new URL(new URL(rawUrl), dlHref).toString();
                int lastSlash = dlUrl.lastIndexOf('/');
                if (lastSlash >= 0 && lastSlash + 1 < dlUrl.length()) {
                    try {
                        String decoded = java.net.URLDecoder.decode(dlUrl.substring(lastSlash + 1), "UTF-8");
                        if (!decoded.isEmpty()) subName = decoded;
                    } catch (Throwable ignored) {}
                }
                raw = httpGetBytesSync(call, dlUrl, rawUrl, 4 * 1024 * 1024);
            }

            byte[] subBytes = raw;
            if (raw.length >= 4 && raw[0] == 'P' && raw[1] == 'K' && raw[2] == 3 && raw[3] == 4) {
                String pickedName = "";
                byte[] pickedBytes = null;
                try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(raw))) {
                    ZipEntry entry;
                    while ((entry = zis.getNextEntry()) != null) {
                        if (entry.isDirectory()) continue;
                        String name = entry.getName();
                        String low = name.toLowerCase(Locale.US);
                        if (low.endsWith(".ass") || low.endsWith(".srt") || low.endsWith(".vtt") || low.endsWith(".ssa")) {
                            byte[] bytes = readBytesBounded(zis, 2 * 1024 * 1024);
                            boolean isZh = low.contains("chs") || low.contains("cn") || low.contains("zh") || name.contains("简体");
                            if (pickedBytes == null || isZh) {
                                int slash = name.lastIndexOf('/');
                                pickedName = slash >= 0 ? name.substring(slash + 1) : name;
                                pickedBytes = bytes;
                                if (isZh) break;
                            }
                        }
                    }
                }
                if (pickedBytes == null) {
                    out.put("ok", false);
                    out.put("error", "压缩包中未找到 .srt/.vtt/.ass 字幕");
                    return out;
                }
                subName = pickedName;
                subBytes = pickedBytes;
            }

            String content = decodeSubtitleText(subBytes);
            out.put("ok", true);
            out.put("name", subName);
            out.put("content", content);
            return out;
        } catch (Throwable e) {
            try {
                out.put("ok", false);
                out.put("error", e.getMessage() != null ? e.getMessage() : "字幕拉取失败");
            } catch (Throwable ignored) {}
            return out;
        }
    }

    private static String decodeSubtitleText(byte[] bytes) {
        String utf8 = new String(bytes, StandardCharsets.UTF_8);
        if (utf8.startsWith("\uFEFF")) utf8 = utf8.substring(1);
        int bad = 0;
        for (int i = 0; i < utf8.length(); i++) {
            if (utf8.charAt(i) == '\uFFFD' && ++bad > 4) {
                try {
                    return new String(bytes, Charset.forName("GB18030"));
                } catch (Throwable ignored) {}
                break;
            }
        }
        return utf8;
    }

    private static byte[] readBytesBounded(InputStream in, int maxBytes) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(8192);
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = in.read(buf)) != -1) {
            if (total + n > maxBytes) {
                int remain = maxBytes - total;
                if (remain > 0) bos.write(buf, 0, remain);
                break;
            }
            bos.write(buf, 0, n);
            total += n;
        }
        return bos.toByteArray();
    }

    private static String readUtf8Bounded(InputStream in, int maxBytes) throws Exception {
        try (InputStream autoClose = in) {
            return new String(readBytesBounded(autoClose, maxBytes), StandardCharsets.UTF_8);
        }
    }
}
