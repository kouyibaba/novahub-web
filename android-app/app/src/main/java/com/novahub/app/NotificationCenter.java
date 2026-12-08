package com.novahub.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONObject;

/**
 * 纯本地系统通知中心（零后台依赖）：
 * 用于投递收藏剧集更新提醒、APK 新版本提醒与本地测试通知，内置持久化事件去重账本。
 */
final class NotificationCenter {
    static final Object LOCK = new Object();
    static final String CHANNEL = "novahub_updates_v2";
    private static final String PREF = "novahub_local_notify_v3";
    private static final String TAG_PREFIX = "novahub.local:";
    private static final String LOCAL_ACCOUNT = "local";
    private static final String LOCAL_SOURCE = "device";

    private NotificationCenter() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    static NotificationManager manager(Context ctx) {
        NotificationManager manager = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null && Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL, "追剧与版本更新提醒", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("收藏剧集更新集数提醒与 NovaHub 新版本通知");
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
        return manager;
    }

    static JSONObject status(Context ctx) {
        JSONObject result = new JSONObject();
        try {
            result.put("enabled", false);
            NotificationManager nm = manager(ctx);
            boolean permission = Build.VERSION.SDK_INT < 33
                    || ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
            boolean app = nm != null && nm.areNotificationsEnabled();
            boolean channel = true;
            if (nm != null && Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = nm.getNotificationChannel(CHANNEL);
                channel = ch != null && ch.getImportance() != NotificationManager.IMPORTANCE_NONE;
            }
            result.put("permission_granted", permission)
                    .put("app_enabled", app)
                    .put("channel_enabled", channel)
                    .put("enabled", permission && app && channel);
        } catch (Exception ignored) {}
        return result;
    }

    static void openSettings(Context ctx) {
        Intent intent = new Intent(Build.VERSION.SDK_INT >= 26
                ? Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS
                : Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        if (Build.VERSION.SDK_INT >= 26) {
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            intent.putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL);
        } else {
            intent.setData(Uri.parse("package:" + ctx.getPackageName()));
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private static Map<String, String> ledger(Context ctx) {
        Map<String, String> entries = new HashMap<>();
        try {
            JSONObject object = new JSONObject(prefs(ctx).getString("delivered", "{}"));
            Iterator<String> keys = object.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                entries.put(key, object.optString(key));
            }
        } catch (Exception ignored) {}
        return entries;
    }

    /** 发送带去重事件键的本地系统通知（如新集数或新版本） */
    static boolean notifyDeduplicated(Context ctx, long numericId, long revision,
                                      String eventKey, String title, String body, String watchTarget) {
        synchronized (LOCK) {
            if (!status(ctx).optBoolean("enabled")) return false;
            NotificationDeliveryState state = new NotificationDeliveryState(ledger(ctx));
            long safeId = Math.max(1L, Math.abs(numericId));
            long safeRev = Math.max(1L, revision);
            boolean sent = state.publish(LOCAL_ACCOUNT, LOCAL_SOURCE, safeId, safeRev, eventKey,
                    () -> postNow(ctx, TAG_PREFIX + safeId, title, body, watchTarget));
            if (sent) {
                prefs(ctx).edit().putString("delivered", new JSONObject(state.snapshot()).toString()).apply();
            }
            return sent;
        }
    }

    /** 立即展示一条本地系统状态栏通知 */
    static boolean postNow(Context ctx, String tag, String title, String body, String watchTarget) {
        try {
            if (!status(ctx).optBoolean("enabled")) return false;
            NotificationManager nm = manager(ctx);
            if (nm == null) return false;
            String safeTag = (tag == null || tag.isEmpty()) ? (TAG_PREFIX + System.currentTimeMillis()) : tag;
            String safeTitle = (title == null || title.trim().isEmpty()) ? "NovaHub 更新提醒" : title.trim();
            String safeBody = (body == null || body.trim().isEmpty()) ? "点击打开 NovaHub 查看详情" : body.trim();

            Intent open = new Intent(ctx, MainActivity.class);
            if (watchTarget != null && !watchTarget.isEmpty()) {
                open.putExtra("watch_target", watchTarget);
            }
            open.setData(Uri.parse("novahub://local/" + Uri.encode(safeTag)));
            open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent content = PendingIntent.getActivity(ctx, 0, open, flags);

            Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(ctx, CHANNEL)
                    : new Notification.Builder(ctx);
            builder.setSmallIcon(android.R.drawable.stat_notify_more)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setStyle(new Notification.BigTextStyle().bigText(safeBody))
                    .setPriority(Notification.PRIORITY_HIGH)
                    .setDefaults(Notification.DEFAULT_ALL)
                    .setAutoCancel(true)
                    .setContentIntent(content);
            nm.notify(safeTag, 0, builder.build());
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    static void clearAll(Context ctx) {
        synchronized (LOCK) {
            NotificationManager nm = manager(ctx);
            if (nm == null) return;
            for (android.service.notification.StatusBarNotification item : nm.getActiveNotifications()) {
                if (item.getTag() != null && item.getTag().startsWith(TAG_PREFIX)) {
                    nm.cancel(item.getTag(), item.getId());
                }
            }
        }
    }
}
