package com.novahub.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 同源本地静态资产拦截与远程热更新管理器：
 * 1. 保持 WebView 加载 https://kouyibaba.github.io/novahub-web/，100% 保留旧版 localStorage 与 IndexedDB Origin；
 * 2. 拦截核心静态资源请求，优先从手机热更目录 filesDir/web_hotfix/ 读取，未热更则从 APK assets/web/ 离线秒开；
 * 3. 支持免重装 APK 静默拉取 GitHub Pages 上的 web-version.json 增量热更新。
 */
public final class WebAssetManager {
    private static final String PREF_NAME = "novahub_web_assets";
    private static final String HOTFIX_DIR = "web_hotfix";
    private static final String HOTFIX_TMP_DIR = "web_hotfix_tmp";
    private static final String REMOTE_WEB_BASE = "https://kouyibaba.github.io/novahub-web/";
    private static volatile boolean hotfixChecking = false;
    private static final String PREVIOUS = "web_hotfix_previous";
    private static final Object SWITCH = new Object();
    private static String digest(byte[] data) throws Exception {
        StringBuilder result = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(data))
            result.append(String.format(java.util.Locale.US, "%02x", b & 255));
        return result.toString();
    }

    public interface HotfixCallback {
        void onResult(JSONObject result);
    }

    private WebAssetManager() {}

    /** APK 覆盖升级后若 versionCode 变化，自动清理旧版网页热更缓存，确保新内置包立即生效 */
    public static void ensureVersionSync(Context ctx, int currentApkVersionCode) {
        if (ctx == null) return;
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
            int baseVc = sp.getInt("hotfix_base_vc", 0);
            File active = new File(ctx.getFilesDir(), HOTFIX_DIR);
            File previous = new File(ctx.getFilesDir(), PREVIOUS);
            if (baseVc == currentApkVersionCode && !active.exists() && previous.isDirectory()) previous.renameTo(active);
            if (baseVc != currentApkVersionCode) {
                deleteDir(new File(ctx.getFilesDir(), HOTFIX_DIR));
                deleteDir(new File(ctx.getFilesDir(), HOTFIX_TMP_DIR));
                deleteDir(new File(ctx.getFilesDir(), PREVIOUS));
                sp.edit().putInt("hotfix_base_vc", currentApkVersionCode).remove("hotfix_build").apply();
            }
        } catch (Throwable ignored) {}
    }

    /** 拦截同源核心静态文件请求，返回本地热更或 APK assets 流 */
    public static WebResourceResponse intercept(Context ctx, WebResourceRequest request) {
        if (ctx == null || request == null || request.getUrl() == null) return null;
        if (!"GET".equalsIgnoreCase(request.getMethod())) return null;
        String rel = NativeHttpPolicy.resolveBundledAssetPath(request.getUrl().toString());
        if (rel == null) return null;
        try {
            InputStream stream = null;
            synchronized (SWITCH) {
            File hotfixFile = new File(new File(ctx.getFilesDir(), HOTFIX_DIR), rel);
            if (hotfixFile.isFile() && hotfixFile.length() > 0) {
                stream = new FileInputStream(hotfixFile);
            } else {
                stream = ctx.getAssets().open("web/" + rel);
            }
            }
            String mime = NativeHttpPolicy.guessMimeType(rel);
            WebResourceResponse resp = new WebResourceResponse(mime, "UTF-8", stream);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
            headers.put("Access-Control-Allow-Origin", "https://kouyibaba.github.io");
            resp.setResponseHeaders(headers);
            return resp;
        } catch (Throwable ignored) {
            return null;
        }
    }

    /** 读取当前生效的前端静态版本信息 */
    public static JSONObject currentVersionInfo(Context ctx) {
        JSONObject info = new JSONObject();
        try {
            JSONObject bundled = readJsonFromAsset(ctx, "web/web-version.json");
            JSONObject hotfix = readJsonFromFile(new File(new File(ctx.getFilesDir(), HOTFIX_DIR), "web-version.json"));
            long bundledBuild = bundled != null ? bundled.optLong("build", 0L) : 0L;
            long hotfixBuild = hotfix != null ? hotfix.optLong("build", 0L) : 0L;
            if (hotfix != null && hotfixBuild >= bundledBuild && hotfixBuild > 0L) {
                info.put("version", hotfix.optString("version", "v3.0.0"));
                info.put("build", hotfixBuild);
                info.put("source", "hotfix");
            } else if (bundled != null) {
                info.put("version", bundled.optString("version", "v3.0.0"));
                info.put("build", bundledBuild);
                info.put("source", "bundled");
            } else {
                info.put("version", "v3.0.0");
                info.put("build", 0L);
                info.put("source", "bundled");
            }
        } catch (Throwable ignored) {}
        return info;
    }

    /** 后台检查 GitHub Pages 上的 web-version.json 并原子下载新静态资源包 */
    public static synchronized void checkHotfixAsync(final Context ctx, final HotfixCallback cb) {
        if (ctx == null || hotfixChecking) return;
        hotfixChecking = true;
        new Thread(() -> {
            JSONObject out = new JSONObject();
            try {
                JSONObject cur = currentVersionInfo(ctx);
                long curBuild = cur.optLong("build", 0L);
                String manifestRaw = downloadUtf8(REMOTE_WEB_BASE + "web-version.json?t=" + System.currentTimeMillis(), 8000);
                JSONObject remote = new JSONObject(manifestRaw);
                long remoteBuild = remote.optLong("build", 0L);
                String remoteVer = remote.optString("version", "");
                if (remoteBuild <= curBuild || remoteBuild <= 0L) {
                    out.put("ok", true);
                    out.put("updated", false);
                    out.put("version", cur.optString("version", "v3.0.0"));
                    out.put("build", curBuild);
                    if (cb != null) cb.onResult(out);
                    return;
                }

                File tmpDir = new File(ctx.getFilesDir(), HOTFIX_TMP_DIR);
                deleteDir(tmpDir);
                if (!tmpDir.mkdirs() && !tmpDir.isDirectory()) {
                    throw new IllegalStateException("Cannot create hotfix temp directory");
                }

                JSONArray filesArr = remote.optJSONArray("files");
                JSONObject hashes = remote.getJSONObject("sha256");
                if (filesArr == null || filesArr.length() != NativeHttpPolicy.bundledFiles().size())
                    throw new IllegalStateException("热更新资源清单不完整");
                for (String name : NativeHttpPolicy.bundledFiles()) {
                    if (!jsonArrayContains(filesArr, name)) {
                        throw new IllegalStateException("热更新缺少文件 " + name);
                    }
                    byte[] bytes = downloadBytes(REMOTE_WEB_BASE + name + "?t=" + remoteBuild, 12000);
                    if (bytes == null || bytes.length == 0) {
                        throw new IllegalStateException("Empty hotfix asset: " + name);
                    }
                    if (!digest(bytes).equalsIgnoreCase(hashes.optString(name)))
                        throw new IllegalStateException("热更新校验失败 " + name);
                    writeFile(new File(tmpDir, name), bytes);
                }
                writeFile(new File(tmpDir, "web-version.json"), manifestRaw.getBytes(StandardCharsets.UTF_8));

                File targetDir = new File(ctx.getFilesDir(), HOTFIX_DIR);
                synchronized (SWITCH) {
                    File previous = new File(ctx.getFilesDir(), PREVIOUS);
                    deleteDir(previous);
                    if (targetDir.exists() && !targetDir.renameTo(previous))
                        throw new IllegalStateException("无法保留当前版本");
                    if (!tmpDir.renameTo(targetDir)) {
                        if (previous.isDirectory()) previous.renameTo(targetDir);
                        throw new IllegalStateException("无法应用新版本，已回退");
                    }
                }
                ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                        .edit().putLong("hotfix_build", remoteBuild).apply();

                out.put("ok", true);
                out.put("updated", true);
                out.put("version", remoteVer);
                out.put("build", remoteBuild);
                out.put("notes", remote.optString("notes", "界面与片源引擎热更新"));
            } catch (Throwable e) {
                try {
                    out.put("ok", false);
                    out.put("updated", false);
                    out.put("error", e.getMessage() != null ? e.getMessage() : "热更检查失败");
                } catch (Throwable ignored) {}
            } finally {
                hotfixChecking = false;
            }
            if (cb != null) cb.onResult(out);
        }, "NovaHub-web-hotfix").start();
    }

    private static boolean jsonArrayContains(JSONArray arr, String target) {
        for (int i = 0; i < arr.length(); i++) {
            if (target.equals(arr.optString(i))) return true;
        }
        return false;
    }

    private static JSONObject readJsonFromAsset(Context ctx, String path) {
        try (InputStream in = ctx.getAssets().open(path)) {
            return new JSONObject(new String(readAllBytes(in), StandardCharsets.UTF_8));
        } catch (Throwable e) {
            return null;
        }
    }

    private static JSONObject readJsonFromFile(File f) {
        if (f == null || !f.isFile()) return null;
        try (InputStream in = new FileInputStream(f)) {
            return new JSONObject(new String(readAllBytes(in), StandardCharsets.UTF_8));
        } catch (Throwable e) {
            return null;
        }
    }

    private static String downloadUtf8(String url, int timeoutMs) throws Exception {
        byte[] b = downloadBytes(url, timeoutMs);
        return new String(b, StandardCharsets.UTF_8);
    }

    private static byte[] downloadBytes(String url, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        try {
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("User-Agent", "NovaHub-Android-Hotfix/3.0");
            if (conn.getResponseCode() != 200) {
                throw new IllegalStateException("HTTP " + conn.getResponseCode());
            }
            try (InputStream in = conn.getInputStream()) {
                return readAllBytes(in);
            }
        } finally {
            conn.disconnect();
        }
    }

    private static byte[] readAllBytes(InputStream in) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(8192);
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            bos.write(buf, 0, n);
            if (bos.size() > 10 * 1024 * 1024) throw new IllegalStateException("Asset too large");
        }
        return bos.toByteArray();
    }

    private static void writeFile(File f, byte[] data) throws Exception {
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(data);
        }
    }

    private static void deleteDir(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File c : children) deleteDir(c);
            }
        }
        file.delete();
    }
}
