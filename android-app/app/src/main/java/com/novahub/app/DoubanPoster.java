package com.novahub.app;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.LinkedHashMap;
import java.util.regex.Pattern;

/** WebView subresource loader limited to public Douban film posters. */
final class DoubanPoster {
    private static final Pattern POSTER = Pattern.compile(
            "https://img[0-9]*\\.doubanio\\.com/view/photo/[a-z0-9_]+/public/p[0-9]+\\.(?:jpe?g|webp|png)");
    private static final int MAX_IMAGE = 1024 * 1024;
    private static final int MAX_CACHE = 4 * MAX_IMAGE;
    private static final LinkedHashMap<String,Image> CACHE = new LinkedHashMap<>(32, 0.75f, true);
    private static int cachedBytes;

    static final class Image {
        final String mime;
        final byte[] bytes;
        Image(String mime, byte[] bytes) { this.mime = mime; this.bytes = bytes; }
    }

    static boolean accepts(String url) {
        return url != null && url.length() < 220 && POSTER.matcher(url).matches();
    }

    static String imageType(byte[] b) {
        if (b.length < 12) return null;
        if ((b[0] & 255) == 255 && (b[1] & 255) == 216 && (b[2] & 255) == 255) return "image/jpeg";
        if ((b[0] & 255) == 137 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G'
                && b[4] == 13 && b[5] == 10 && b[6] == 26 && b[7] == 10) return "image/png";
        if (b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F'
                && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') return "image/webp";
        return null;
    }

    static Image load(String url) {
        if (!accepts(url)) return null;
        synchronized (CACHE) {
            Image hit = CACHE.get(url);
            if (hit != null) return hit;
        }
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3500);
            connection.setReadTimeout(4500);
            connection.setRequestProperty("Referer", "https://movie.douban.com/");
            connection.setRequestProperty("Accept", "image/webp,image/jpeg,image/png,*/*;q=0.2");
            connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36");
            if (connection.getResponseCode() != 200 || connection.getContentLengthLong() > MAX_IMAGE) return null;
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) != -1) {
                    if (data.size() + n > MAX_IMAGE) return null;
                    data.write(chunk, 0, n);
                }
            }
            byte[] bytes = data.toByteArray();
            String mime = imageType(bytes);
            if (mime == null) return null;
            Image result = new Image(mime, bytes);
            synchronized (CACHE) {
                Image old = CACHE.put(url, result);
                cachedBytes += bytes.length - (old == null ? 0 : old.bytes.length);
                while (cachedBytes > MAX_CACHE || CACHE.size() > 100) {
                    cachedBytes -= CACHE.remove(CACHE.keySet().iterator().next()).bytes.length;
                }
            }
            return result;
        } catch (java.io.IOException ignored) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private DoubanPoster() {}
}
