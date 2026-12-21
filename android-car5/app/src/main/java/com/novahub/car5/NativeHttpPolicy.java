package com.novahub.car5;

import java.net.URI;
import java.util.Locale;

/**
 * 车机端 URL 安全边界校验（阻断本地回环与内网保留地址，放行公网 HTTP/HTTPS）。
 */
public final class NativeHttpPolicy {
    private NativeHttpPolicy() {}

    public static boolean isAllowedTargetUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) return false;
        try {
            URI uri = new URI(trimmed);
            String scheme = uri.getScheme();
            if (scheme == null) return false;
            String lowerScheme = scheme.toLowerCase(Locale.US);
            if (!"http".equals(lowerScheme) && !"https".equals(lowerScheme)) return false;
            String host = uri.getHost();
            if (host == null || host.trim().isEmpty()) return false;
            String h = host.trim().toLowerCase(Locale.US);
            if (h.startsWith("[") && h.endsWith("]")) {
                h = h.substring(1, h.length() - 1);
            }
            if ("localhost".equals(h) || h.endsWith(".localhost") || "0.0.0.0".equals(h)
                    || "::1".equals(h) || "0:0:0:0:0:0:0:1".equals(h) || "::".equals(h)) {
                return false;
            }
            if (h.startsWith("127.") || h.startsWith("169.254.") || h.startsWith("0.")) {
                return false;
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
