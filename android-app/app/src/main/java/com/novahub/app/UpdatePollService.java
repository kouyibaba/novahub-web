package com.novahub.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 轻量级收藏更新轮询服务（基于系统 JobScheduler，零第三方推送 SDK，支持去重与多条合并提醒）
 */
public class UpdatePollService extends JobService {
    private static final int JOB_ID = 2047;
    private static final int NOTIFY_ID = 2048;
    private static final long POLL_INTERVAL_MS = 15 * 60_000L;
    private static final String CH_ID = "novahub_updates_v2";
    private static final String PREF_NAME = "novahub_notif_poll";
    private static final String ENDPOINT_PRIMARY = "https://kouyibaba.github.io/novahub-web/endpoint.json";
    private static final String ENDPOINT_BACKUP = "https://kouyibaba.github.io/novahub-web/endpoint-43.json";

    public static void schedule(Context ctx) {
        if (ctx == null) return;
        try {
            JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js == null) return;
            for (JobInfo j : js.getAllPendingJobs()) {
                if (j.getId() == JOB_ID && j.getIntervalMillis() == POLL_INTERVAL_MS && j.isPersisted()) {
                    return;
                }
            }
            js.cancel(JOB_ID);
            JobInfo info = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, UpdatePollService.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(POLL_INTERVAL_MS)
                    .setPersisted(true)
                    .build();
            js.schedule(info);
        } catch (Throwable ignored) {}
    }

    /** 供客户端启动时在后台线程立即检查一次未读通知（不阻塞 UI） */
    public static void pollOnceAsync(final Context ctx) {
        if (ctx == null) return;
        final Context appCtx = ctx.getApplicationContext();
        new Thread(() -> pollAndNotify(appCtx)).start();
    }

    /** 供前台 WebView 收到新消息时直接弹出系统横幅通知 */
    public static void showNotificationNow(Context ctx, String title, String content) {
        if (ctx == null) return;
        if (Build.VERSION.SDK_INT >= 33 &&
                ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        showSystemNotification(ctx.getApplicationContext(), title, content);
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            try {
                pollAndNotify(getApplicationContext());
            } finally {
                jobFinished(params, false);
            }
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    private static String resolveNotifications(Context ctx, String token) {
        long now = System.currentTimeMillis();
        String[] epUrls = new String[]{ENDPOINT_PRIMARY, ENDPOINT_BACKUP};
        for (String epUrl : epUrls) {
            String epRaw = httpGet(epUrl + "?t=" + now, null, 6000);
            if (epRaw == null) continue;
            try {
                String base = new JSONObject(epRaw).optString("url", "").replaceAll("/+$", "");
                if (base.isEmpty()) continue;
                String resRaw = httpGet(base + "/api/notifications?unread=1&limit=10", token, 8000);
                if (resRaw != null) return resRaw;
            } catch (Throwable ignored) {}
        }
        return null;
    }

    private static void pollAndNotify(Context ctx) {
        try {
            if (Build.VERSION.SDK_INT >= 33 &&
                    ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                return;
            }
            JSONObject session = new SessionStore(ctx).read();
            String token = session.optString("token", "");
            if (token.isEmpty()) return;

            String resRaw = resolveNotifications(ctx, token);
            if (resRaw == null) return;
            JSONObject obj = new JSONObject(resRaw);
            JSONArray items = obj.optJSONArray("items");
            if (items == null || items.length() == 0) return;

            SharedPreferences sp = ctx.getSharedPreferences(PREF_NAME, MODE_PRIVATE);
            long lastId = sp.getLong("last_notified_id", 0L);
            long maxId = lastId;
            int freshCount = 0;
            JSONObject latestFresh = null;
            for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.optJSONObject(i);
                if (it == null) continue;
                long id = it.optLong("id", 0L);
                if (id > lastId) {
                    freshCount++;
                    if (latestFresh == null) latestFresh = it;
                    if (id > maxId) maxId = id;
                }
            }
            if (freshCount <= 0 || latestFresh == null) return;

            String itemTitle = latestFresh.optString("title", "新消息提醒");
            String title = freshCount == 1 ? itemTitle : ("NovaHub 有 " + freshCount + " 条新通知");
            String msg = freshCount == 1
                    ? latestFresh.optString("message", "点击查看详情")
                    : ("最新：" + itemTitle + " · " + latestFresh.optString("message", ""));

            showSystemNotification(ctx, title, msg);
            sp.edit().putLong("last_notified_id", maxId).apply();
        } catch (Throwable ignored) {}
    }

    private static void showSystemNotification(Context ctx, String title, String content) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CH_ID, "消息与追更提醒", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("站内公告、推送消息与追剧追书更新提醒");
            ch.enableVibration(true);
            nm.createNotificationChannel(ch);
        }
        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.putExtra("open_notifications", true);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(ctx, 2049, openIntent, flags);

        Notification.Builder nb = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CH_ID)
                : new Notification.Builder(ctx);
        nb.setSmallIcon(android.R.drawable.stat_notify_more)
                .setContentTitle(title)
                .setContentText(content)
                .setStyle(new Notification.BigTextStyle().bigText(content))
                .setPriority(Notification.PRIORITY_HIGH)
                .setDefaults(Notification.DEFAULT_ALL)
                .setAutoCancel(true)
                .setContentIntent(pi);
        nm.notify(NOTIFY_ID, nb.build());
    }

    private static String httpGet(String urlStr, String bearer, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("User-Agent", "NovaHub-Android-Poll");
            if (bearer != null && !bearer.isEmpty()) {
                conn.setRequestProperty("Authorization", "Bearer " + bearer);
            }
            if (conn.getResponseCode() != 200) return null;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }
            return sb.toString();
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
