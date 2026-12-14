package com.novahub.app;

import java.net.URI;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * 纯 Java 策略与解析工具类（无 Android SDK / org.json 依赖，可直接进行 JUnit 单元测试）：
 * 1. 原生无跨域 HTTP 桥的 URL 安全边界校验（阻断本机回环与云元数据地址，放行公网与家庭 NAS WebDAV）；
 * 2. 同源静态资产拦截映射（保持 https://kouyibaba.github.io Origin 无损继承 localStorage 的同时离线秒开）；
 * 3. 苹果 CMS vod_play_url 剧集数量解析（供后台本地追剧通知比对新集数）。
 */
public final class NativeHttpPolicy {
    public static final String ORIGIN_HOST = "kouyibaba.github.io";
    public static final String BASE_PATH = "/novahub-web/";

    private static final Set<String> BUNDLED_WEB_FILES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "index.html",
            "style.css",
            "app.js",
            "sources.json",
            "seed_data.js",
            "source_importer.js",
            "local_engine.js",
            "history_state.js",
            "icon.svg",
            "manifest.json"
    )));

    private NativeHttpPolicy() {}

    public static boolean allowRedirect(String from, String to, boolean sensitive) {
        if (!isAllowedTargetUrl(from) || !isAllowedTargetUrl(to)) return false;
        URI base = URI.create(from);
        URI next = URI.create(to);
        if ("https".equalsIgnoreCase(base.getScheme()) && !"https".equalsIgnoreCase(next.getScheme())) return false;
        if (!sensitive) return true;
        int firstPort = base.getPort() == -1 ? 443 : base.getPort();
        int nextPort = next.getPort() == -1 ? 443 : next.getPort();
        return "https".equalsIgnoreCase(base.getScheme()) && firstPort == nextPort
                && base.getHost().equalsIgnoreCase(next.getHost()) && next.getUserInfo() == null;
    }

    /**
     * 校验原生桥是否允许请求目标 URL：
     * 仅允许 http/https，拒绝 localhost / 127.0.0.0/8 / 0.0.0.0 / ::1 / 169.254.0.0/16。
     */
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

    /**
     * 将同源静态请求 URL 映射为内置/热更包相对文件名；
     * 对于 apk-version.json、web-version.json、安装包下载以及外部域名返回 null（走真实网络）。
     */
    public static String resolveBundledAssetPath(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return null;
        try {
            int hashIdx = rawUrl.indexOf('#');
            String clean = hashIdx >= 0 ? rawUrl.substring(0, hashIdx) : rawUrl;
            int queryIdx = clean.indexOf('?');
            if (queryIdx >= 0) clean = clean.substring(0, queryIdx);
            URI uri = new URI(clean);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return null;
            if (!ORIGIN_HOST.equalsIgnoreCase(uri.getHost())) return null;
            int port = uri.getPort();
            if (port != -1 && port != 443) return null;
            String path = uri.getPath();
            if (path == null) return null;
            if ("/novahub-web".equals(path) || BASE_PATH.equals(path)) {
                return "index.html";
            }
            if (!path.startsWith(BASE_PATH)) return null;
            String rel = path.substring(BASE_PATH.length());
            if (rel.isEmpty()) return "index.html";
            if (rel.contains("..") || rel.startsWith("/")) return null;
            return BUNDLED_WEB_FILES.contains(rel) ? rel : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** 根据静态文件名推断标准 MIME 类型 */
    public static String guessMimeType(String assetName) {
        if (assetName == null) return "application/octet-stream";
        String lower = assetName.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    /**
     * 解析苹果 CMS vod_play_url 字段中的最大可用集数（多播放源以 $$$ 分隔，单源多集以 # 分隔）。
     */
    public static int countEpisodes(String vodPlayUrl) {
        if (vodPlayUrl == null || vodPlayUrl.trim().isEmpty()) return 0;
        String[] groups = vodPlayUrl.split("\\$\\$\\$");
        int maxCount = 0;
        for (String group : groups) {
            if (group == null || group.trim().isEmpty()) continue;
            String[] items = group.split("#");
            int count = 0;
            for (String item : items) {
                if (item == null) continue;
                String t = item.trim();
                if (t.isEmpty()) continue;
                int dollar = t.indexOf('$');
                String link = dollar >= 0 ? t.substring(dollar + 1).trim() : t;
                if (link.startsWith("http://") || link.startsWith("https://")) {
                    count++;
                }
            }
            if (count > maxCount) maxCount = count;
        }
        return maxCount;
    }

    /** 列出所有受管的同源核心静态文件名 */
    public static Set<String> bundledFiles() {
        return BUNDLED_WEB_FILES;
    }
}
