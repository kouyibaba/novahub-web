package com.novahub.car5;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.HttpUrl;

/** 用重定向后的地址解析清单。先计数字节，再逐行发送，避免同时保留多份膨胀后的清单。 */
final class CarHlsPlaylist {
    private static final Pattern URI_ATTRIBUTE = Pattern.compile("(?:^|[:,])\\s*URI\\s*=\\s*\"([^\"]+)\"");

    private CarHlsPlaylist() {}

    static long rewritePlaylist(byte[] data, HttpUrl base, int port, OutputStream out) throws IOException {
        long length = 0;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                new ByteArrayInputStream(data), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (length == 0 && line.startsWith("\uFEFF")) line = line.substring(1);
                String trimmed = line.trim();
                if (!trimmed.isEmpty() && !trimmed.startsWith("#")) {
                    line = proxyUri(base, trimmed, port);
                } else if (trimmed.startsWith("#EXT-X-KEY:") || trimmed.startsWith("#EXT-X-MAP:")
                        || trimmed.startsWith("#EXT-X-MEDIA:") || trimmed.startsWith("#EXT-X-I-FRAME-STREAM-INF:")
                        || trimmed.startsWith("#EXT-X-SESSION-KEY:") || trimmed.startsWith("#EXT-X-PART:")
                        || trimmed.startsWith("#EXT-X-PRELOAD-HINT:") || trimmed.startsWith("#EXT-X-RENDITION-REPORT:")) {
                    Matcher attr = URI_ATTRIBUTE.matcher(line);
                    if (attr.find()) {
                        line = line.substring(0, attr.start(1)) + proxyUri(base, attr.group(1), port)
                                + line.substring(attr.end(1));
                    }
                }
                byte[] bytes = (line + "\n").getBytes(StandardCharsets.UTF_8);
                length += bytes.length;
                if (out != null) out.write(bytes);
            }
        }
        return length;
    }

    private static String proxyUri(HttpUrl base, String uri, int port) throws IOException {
        HttpUrl absolute = base.resolve(uri);
        if (absolute == null) return uri;
        return "http://127.0.0.1:" + port + "/proxy?url=" + URLEncoder.encode(absolute.toString(), "UTF-8");
    }
}
