package com.novahub.car5;

import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.Call;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** 每次解析独占一个实例。网页、内嵌页和媒体探测共用会话，切集时可中止正在读取的连接。 */
final class CarMediaResolver {
    private static final Pattern MEDIA_URL = Pattern.compile(
            "https?://[^\"'\\s<>]+?\\.(?:m3u8|mp4|mkv|webm|flv|m4v)(?:\\?[^\"'\\s<>]*)?", Pattern.CASE_INSENSITIVE);
    private static final Pattern VIDEO_SRC = Pattern.compile(
            "(?:<(?:video|source)\\b[^>]*?\\bsrc\\s*=|[\"']?(?:file|url|playUrl)[\"']?\\s*[:=])\\s*[\"']([^\"']+)[\"']",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern IFRAME_SRC = Pattern.compile(
            "<iframe\\b[^>]*?\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE);
    private static final Pattern DIRECT = Pattern.compile(
            "\\.(?:mp4|webm|mkv|flv|m4v|mp3|m4a)(?:[?#]|$)|[?&](?:type|format)=mp4", Pattern.CASE_INSENSITIVE);
    private static final Pattern MIME = Pattern.compile("[a-z0-9.+_-]{1,40}/[a-z0-9.+_-]{1,64}");
    private final OkHttpClient client;
    private final StringBuilder checks = new StringBuilder();
    private volatile boolean cancelled;
    private volatile Call activeCall;

    /** 只有检查摘要与错误说明可展示，媒体地址和来源页仅供请求使用。 */
    static final class Result {
        final String url;
        final String referer;
        final String streamType;
        final String checks;
        final String error;

        Result(String url, String referer, String streamType, String checks, String error) {
            this.url = url;
            this.referer = referer;
            this.streamType = streamType;
            this.checks = checks;
            this.error = error;
        }
    }

    CarMediaResolver(OkHttpClient client) {
        this.client = client;
    }

    static boolean isHlsUrl(String url) {
        String lower = url.toLowerCase(Locale.US);
        return lower.contains(".m3u8") || lower.contains("type=m3u8")
                || lower.contains("format=m3u8") || lower.contains("hls");
    }

    static boolean isDirectPlayUrl(String url) {
        return isHlsUrl(url) || DIRECT.matcher(url).find();
    }

    static Result direct(String url, String referer) {
        return new Result(url, referer, typeOf(url, "", ""), "直链，未额外请求", "");
    }

    /** 仅保留媒体类型本身，剔除边界、字符集等响应参数。 */
    static String contentType(Response response) {
        String mime = response.header("Content-Type", "").split(";", 2)[0].trim().toLowerCase(Locale.US);
        return MIME.matcher(mime).matches() ? mime : "未知";
    }

    private static String typeOf(String url, String mime, String prefix) {
        if (prefix.startsWith("#EXTM3U") || mime.contains("mpegurl")) return "HLS";
        if (mime.contains("mp4") || (prefix.length() >= 8 && prefix.startsWith("ftyp", 4))) return "MP4";
        if (isHlsUrl(url)) return "HLS";
        return url.toLowerCase(Locale.US).contains("mp4") ? "MP4" : "未知";
    }

    /** 来源页只允许合法的 HTTP 地址，去掉片段与用户凭据。 */
    static String safeReferer(String raw) {
        if (!NativeHttpPolicy.isAllowedTargetUrl(raw)) return "";
        HttpUrl ref = HttpUrl.parse(raw);
        if (ref == null || !ref.username().isEmpty() || !ref.password().isEmpty()) return "";
        return ref.newBuilder().fragment(null).build().toString();
    }

    void cancel() {
        cancelled = true;
        Call call = activeCall;
        if (call != null) call.cancel();
    }

    private Result failure(String message) {
        return new Result("", "", "未知", checks.length() == 0 ? "未取得响应" : checks.toString(), message);
    }

    /** 无后缀地址只查看前 512 字节。确认是网页后才有界读取正文，最多进入一层内嵌页。 */
    Result sniffMediaUrlSync(String url, String referer, boolean isWebRoute) {
        try {
            return resolve(url, safeReferer(referer), isWebRoute, 0);
        } catch (CarCompatHelper.BodyTooLargeException e) {
            return failure("网页超过 2 MiB，已停止解析");
        } catch (IOException | IllegalArgumentException e) {
            return failure(CarPlaybackError.classify(e).message);
        } finally {
            activeCall = null;
        }
    }

    private Result resolve(String url, String referer, boolean allowPage, int depth) throws IOException {
        if (cancelled || !NativeHttpPolicy.isAllowedTargetUrl(url)) return failure("播放地址无效");
        Request.Builder request = new Request.Builder().url(url).header("User-Agent", CarCompatHelper.UA_MOBILE);
        if (!referer.isEmpty()) request.header("Referer", referer);
        Call call = client.newCall(request.build());
        activeCall = call;
        if (cancelled) return failure("已取消解析");
        HttpUrl base;
        String html;
        try (Response response = call.execute()) {
            base = response.request().url();
            String finalUrl = base.toString();
            if (!NativeHttpPolicy.isAllowedTargetUrl(finalUrl)) return failure("重定向后的地址不可用");
            String mime = contentType(response);
            if (checks.length() > 0) checks.append("\n");
            checks.append(allowPage ? (depth == 0 ? "网页" : "内嵌页") : "媒体")
                    .append(" HTTP ").append(response.code()).append(" · ").append(mime);
            if (!response.isSuccessful()) return failure(CarPlaybackError.http(response.code()).message);
            ResponseBody body = response.body();
            if (body == null || body.contentLength() == 0) return failure("接口返回空内容");
            String raw = new String(response.peekBody(512).bytes(), StandardCharsets.UTF_8);
            if (raw.isEmpty()) return failure("接口返回空内容");
            String prefix = raw.replace("\uFEFF", "").trim();
            String lower = prefix.toLowerCase(Locale.US);
            String type = typeOf(finalUrl, mime, raw);
            boolean document = lower.contains("<html") || lower.contains("<!doctype");
            if (prefix.startsWith("#EXTM3U")) type = "HLS";
            boolean media = prefix.startsWith("#EXTM3U") || mime.contains("mpegurl")
                    || mime.startsWith("video/") || mime.startsWith("audio/") || raw.startsWith("ftyp", 4);
            boolean binary = raw.indexOf('\0') >= 0 || raw.indexOf('\uFFFD') >= 0
                    || "application/octet-stream".equals(mime);
            if (!document && (media || (binary && !mime.contains("html") && !lower.startsWith("<")))) {
                return new Result(finalUrl, referer, type, checks.toString(), "");
            }
            if (!allowPage) return failure("接口返回网页而非视频流");
            html = new String(CarCompatHelper.readBounded(body.byteStream(), CarCompatHelper.MAX_BODY_BYTES),
                    StandardCharsets.UTF_8).replace("\\/", "/").replace("&amp;", "&").replace("\\u0026", "&");
        }
        if (cancelled) return failure("已取消解析");
        String candidate = findMedia(base, html);
        if (candidate.isEmpty() && html.contains("%")) {
            try {
                candidate = findMedia(base, URLDecoder.decode(html.replace("+", "%2B"), "UTF-8"));
            } catch (IllegalArgumentException ignored) {
                // 网页中可能出现不属于网址的百分号。
            }
        }
        String page = safeReferer(base.toString());
        if (!candidate.isEmpty()) {
            if (isDirectPlayUrl(candidate)) {
                return new Result(candidate, page, typeOf(candidate, "", ""), checks.toString(), "");
            }
            return resolve(candidate, page, false, depth);
        }
        if (depth == 0) {
            Matcher frame = IFRAME_SRC.matcher(html);
            if (frame.find()) {
                HttpUrl sub = base.resolve(frame.group(1).trim());
                if (sub != null && !sub.equals(base)) return resolve(sub.toString(), page, true, 1);
            }
        }
        return failure("接口返回网页而非视频流，请换线路或返回后切网页播");
    }

    /** 优先匹配真实媒体地址，并支持播放器中以相对路径声明的无后缀资源。 */
    private static String findMedia(HttpUrl base, String html) {
        Matcher direct = MEDIA_URL.matcher(html);
        while (direct.find()) {
            if (NativeHttpPolicy.isAllowedTargetUrl(direct.group())) return direct.group();
        }
        Matcher source = VIDEO_SRC.matcher(html);
        while (source.find()) {
            String value = source.group(1).trim();
            if (value.isEmpty() || value.toLowerCase(Locale.US).startsWith("http%")) continue;
            HttpUrl link = base.resolve(value);
            if (link != null && !link.equals(base) && NativeHttpPolicy.isAllowedTargetUrl(link.toString())) {
                return link.toString();
            }
        }
        return "";
    }
}
