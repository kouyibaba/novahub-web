package com.novahub.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 纯本地无后台巡检服务（由 Android JobScheduler 定时唤醒）：
 * 1. 直连 GitHub Pages apk-version.json 检测 App 新版本并投递系统状态栏提醒；
 * 2. 直连用户收藏在追剧集的采集源 API 检测新集数更新并投递系统状态栏提醒。
 */
public class UpdatePollService extends JobService {
    private static final int JOB_ID = 2047;
    private static final long POLL_INTERVAL_MS = 30 * 60_000L;
    private static final long MIN_FOREGROUND_GAP_MS = 20 * 60_000L;
    private static final String APK_VERSION_URL = "https://kouyibaba.github.io/novahub-web/apk-version.json";
    private static final String PREF_WATCH = "novahub_watchlist_v3";
    private static final Object POLL_LOCK = new Object();
    private static Work active;
    private Work jobWork;

    static final class Work {
        volatile boolean cancelled;
        volatile boolean stoppedByScheduler;
        volatile HttpURLConnection connection;
        volatile Thread thread;
        final long deadline;

        Work(long deadline) {
            this.deadline = deadline;
        }

        boolean shouldFinishJob() {
            return !stoppedByScheduler;
        }

        void stopJob() {
            stoppedByScheduler = true;
            cancel();
        }

        boolean cancelled() {
            return cancelled || Thread.currentThread().isInterrupted() || System.currentTimeMillis() >= deadline;
        }

        void cancel() {
            cancelled = true;
            HttpURLConnection current = connection;
            if (current != null) current.disconnect();
            Thread currentThread = thread;
            if (currentThread != null) currentThread.interrupt();
        }
    }

    public static void schedule(Context ctx) {
        if (ctx == null) return;
        try {
            JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) return;
            for (JobInfo job : scheduler.getAllPendingJobs()) {
                if (job.getId() == JOB_ID && job.getIntervalMillis() == POLL_INTERVAL_MS && job.isPersisted()) {
                    return;
                }
            }
            scheduler.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(ctx, UpdatePollService.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(POLL_INTERVAL_MS)
                    .setPersisted(true)
                    .build());
        } catch (RuntimeException ignored) {}
    }

    /** 保存前端同步的收藏追更剧集清单 */
    public static void saveWatchList(Context ctx, String watchListJson) {
        if (ctx == null || watchListJson == null || watchListJson.length() > 500_000) return;
        try {
            JSONArray arr = new JSONArray(watchListJson);
            JSONArray sanitized = new JSONArray();
            int limit = Math.min(arr.length(), 500);
            for (int i = 0; i < limit; i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                String api = item.optString("api", "").trim();
                String vodId = item.optString("vodId", "").trim();
                String name = item.optString("name", "").trim();
                if (!NativeHttpPolicy.isAllowedTargetUrl(api) || vodId.isEmpty() || name.isEmpty()) continue;
                JSONObject clean = new JSONObject();
                clean.put("key", item.optString("key", api + "#" + vodId));
                clean.put("srcId", item.optString("srcId", ""));
                clean.put("api", api);
                clean.put("vodId", vodId);
                clean.put("name", name);
                clean.put("count", Math.max(0, item.optInt("count", 0)));
                clean.put("remark", item.optString("remark", ""));
                sanitized.put(clean);
            }
            synchronized (POLL_LOCK) {
                SharedPreferences sp = ctx.getSharedPreferences(PREF_WATCH, Context.MODE_PRIVATE);
                sp.edit().putString("items", sanitized.toString())
                        .putLong("watch_generation", sp.getLong("watch_generation", 0L) + 1L).apply();
            }
        } catch (Exception ignored) {}
    }

    public static void pollOnceAsync(Context ctx) {
        if (ctx == null) return;
        SharedPreferences sp = ctx.getSharedPreferences(PREF_WATCH, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        long last = sp.getLong("last_poll_at", 0L);
        if (now >= last && now - last < MIN_FOREGROUND_GAP_MS) return;
        start(ctx.getApplicationContext(), null);
    }

    public static void showNotificationNow(Context ctx, String title, String content) {
        NotificationCenter.postNow(ctx, "novahub.local:manual", title, content, "");
    }

    private static Work start(Context ctx, Runnable completion) {
        synchronized (POLL_LOCK) {
            if (active != null) return null;
            Work work = new Work(System.currentTimeMillis() + 45_000L);
            active = work;
            work.thread = new Thread(() -> {
                try {
                    poll(ctx, work);
                } finally {
                    synchronized (POLL_LOCK) {
                        if (active == work) active = null;
                    }
                    if (work.shouldFinishJob() && completion != null) completion.run();
                }
            }, "NovaHub-local-poll");
            work.thread.start();
            return work;
        }
    }

    static void cancelActive() {
        synchronized (POLL_LOCK) {
            if (active != null) active.cancel();
            active = null;
        }
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        jobWork = start(getApplicationContext(), () -> jobFinished(params, false));
        return jobWork != null;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        if (jobWork != null) jobWork.stopJob();
        jobWork = null;
        return true;
    }

    private static void poll(Context ctx, Work work) {
        try {
            if (!NotificationCenter.status(ctx).optBoolean("enabled")) return;
            SharedPreferences sp = ctx.getSharedPreferences(PREF_WATCH, Context.MODE_PRIVATE);
            sp.edit().putLong("last_poll_at", System.currentTimeMillis()).apply();
            checkApkVersionNotification(ctx, sp, work);
            if (!work.cancelled()) {
                checkWatchedEpisodes(ctx, sp, work);
            }
        } catch (Exception ignored) {}
    }

    private static void checkApkVersionNotification(Context ctx, SharedPreferences sp, Work work) {
        try {
            JSONObject obj = fetchJson(APK_VERSION_URL + "?t=" + System.currentTimeMillis(), work, 7000);
            int remoteCode = obj.optInt("versionCode", 0);
            String remoteName = obj.optString("versionName", "");
            String notes = obj.optString("notes", "性能优化与体验升级");
            int localCode = localVersionCode(ctx);
            int notifiedCode = sp.getInt("notified_apk_code", 0);
            if (remoteCode > localCode && remoteCode > notifiedCode) {
                String title = "发现新版本 NovaHub v" + (remoteName.isEmpty() ? remoteCode : remoteName);
                String firstLine = notes.split("\\r?\\n")[0].trim();
                boolean sent = NotificationCenter.notifyDeduplicated(
                        ctx, 900000L + remoteCode, remoteCode,
                        "apk:" + remoteCode, title,
                        firstLine.isEmpty() ? "点击打开应用一键下载升级" : firstLine,
                        "apk_update");
                if (sent) {
                    sp.edit().putInt("notified_apk_code", remoteCode).apply();
                }
            }
        } catch (Exception ignored) {}
    }

    private static void checkWatchedEpisodes(Context ctx, SharedPreferences sp, Work work) {
        try {
            long generation = sp.getLong("watch_generation", 0L);
            String raw = sp.getString("items", "[]");
            JSONArray items = new JSONArray(raw);
            if (items.length() == 0) return;
            boolean changed = false;
            int start = Math.max(0, sp.getInt("watch_cursor", 0)) % items.length();
            int next = start;
            int checkMax = Math.min(items.length(), 15);
            for (int i = 0; i < checkMax; i++) {
                if (work.cancelled()) break;
                int index = (start + i) % items.length();
                next = (index + 1) % items.length();
                JSONObject item = items.optJSONObject(index);
                if (item == null) continue;
                String api = item.optString("api", "");
                String vodId = item.optString("vodId", "");
                String name = item.optString("name", "");
                String srcId = item.optString("srcId", "");
                int oldCount = item.optInt("count", 0);
                if (!NativeHttpPolicy.isAllowedTargetUrl(api) || vodId.isEmpty()) continue;
                try {
                    String sep = api.contains("?") ? "&" : "?";
                    String detailUrl = api + sep + "ac=detail&ids=" + URLEncoder.encode(vodId, "UTF-8");
                    JSONObject resp = fetchJson(detailUrl, work, 6000);
                    JSONArray list = resp.optJSONArray("list");
                    if (list == null || list.length() == 0) continue;
                    JSONObject vod = list.optJSONObject(0);
                    if (vod == null) continue;
                    int newCount = NativeHttpPolicy.countEpisodes(vod.optString("vod_play_url", ""));
                    String newRemark = vod.optString("vod_remarks", "").trim();
                    if (work.cancelled() || generation != sp.getLong("watch_generation", 0L)) return;
                    if (oldCount > 0 && newCount > oldCount) {
                        long hashId = Math.abs((long) (api + "#" + vodId).hashCode()) + 1000L;
                        String title = "《" + name + "》有新剧集更新";
                        String body = !newRemark.isEmpty()
                                ? ("已更新至 " + newRemark + "（共 " + newCount + " 集），点击立即观看")
                                : ("剧集已更新至第 " + newCount + " 集，点击立即观看");
                        String target = "vod:" + srcId + ":" + vodId;
                        boolean delivered = NotificationCenter.notifyDeduplicated(
                                ctx, hashId, newCount,
                                "vod:" + hashId + ":" + newCount, title, body, target);
                        if (!delivered) continue;
                    }
                    if (newCount > 0 && newCount != oldCount) {
                        item.put("count", newCount);
                        if (!newRemark.isEmpty()) item.put("remark", newRemark);
                        changed = true;
                    }
                } catch (Exception ignoredItem) {}
            }
            synchronized (POLL_LOCK) {
                if (generation != sp.getLong("watch_generation", 0L)) return;
                SharedPreferences.Editor edit = sp.edit().putInt("watch_cursor", next);
                if (changed) edit.putString("items", items.toString());
                edit.apply();
            }
        } catch (Exception ignored) {}
    }

    private static int localVersionCode(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= 28) return (int) pi.getLongVersionCode();
            return pi.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    private static JSONObject fetchJson(String target, Work work, int maxTimeoutMs) throws Exception {
        if (work.cancelled()) throw new InterruptedException();
        HttpURLConnection connection = (HttpURLConnection) new URL(target).openConnection();
        work.connection = connection;
        try {
            int timeout = (int) Math.max(1000L, Math.min((long) maxTimeoutMs, work.deadline - System.currentTimeMillis()));
            connection.setConnectTimeout(timeout);
            connection.setReadTimeout(timeout);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) NovaHub/3.0");
            if (work.cancelled()) throw new InterruptedException();
            if (connection.getResponseCode() != 200) {
                throw new IllegalStateException("HTTP " + connection.getResponseCode());
            }
            StringBuilder text = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (work.cancelled()) throw new InterruptedException();
                    text.append(line);
                    if (text.length() > 1_500_000) throw new IllegalArgumentException("Response too large");
                }
            }
            return new JSONObject(text.toString());
        } finally {
            connection.disconnect();
            work.connection = null;
        }
    }
}
