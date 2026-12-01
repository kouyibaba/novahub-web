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
import android.os.Bundle;
import android.provider.Settings;
import java.util.HashMap;
import java.util.ArrayList;
import java.util.List;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** Foreground bridge and background poll use the same lock and durable event ledger. */
final class NotificationCenter {
    static final Object LOCK = new Object();
    static final String CHANNEL = "novahub_updates_v2";
    private static final String PREF = "novahub_notification_events_v1";
    private static final String TAG_PREFIX = "novahub.message:";
    private static String verifiedScope = "";
    private static String verifiedSource = "";

    private static SharedPreferences prefs(Context ctx) { return ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE); }
    static String account(JSONObject session) {
        JSONObject user = session.optJSONObject("user");
        return user == null ? "" : user.optString("id", "");
    }
    static NotificationManager manager(Context ctx) {
        NotificationManager manager = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null && Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "消息与追更提醒", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("站内公告、推送消息与追剧追书更新提醒");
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
            boolean permission = Build.VERSION.SDK_INT < 33 || ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
            boolean app = nm != null && nm.areNotificationsEnabled();
            boolean channel = true;
            if (nm != null && Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = nm.getNotificationChannel(CHANNEL);
                channel = ch != null && ch.getImportance() != NotificationManager.IMPORTANCE_NONE;
            }
            result.put("permission_granted", permission).put("app_enabled", app)
                    .put("channel_enabled", channel).put("enabled", permission && app && channel);
        } catch (Exception ignored) { }
        return result;
    }
    static void openSettings(Context ctx) {
        Intent intent = new Intent(Build.VERSION.SDK_INT >= 26 ? Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS : Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        if (Build.VERSION.SDK_INT >= 26) {
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            intent.putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL);
        } else intent.setData(Uri.parse("package:" + ctx.getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private static Map<String, String> ledger(Context ctx) {
        Map<String, String> entries = new HashMap<>();
        try {
            JSONObject object = new JSONObject(prefs(ctx).getString("delivered", "{}"));
            Iterator<String> keys = object.keys();
            while (keys.hasNext()) { String key = keys.next(); entries.put(key, object.optString(key)); }
        } catch (Exception ignored) { }
        return entries;
    }

    static void publish(Context ctx, JSONObject response) {
        synchronized (LOCK) {
            JSONObject session = new SessionStore(ctx).read();
            String account = account(session);
            if (account.isEmpty() || session.optString("token").isEmpty()) return;
            if (response.has("user_id") && !account.equals(response.optString("user_id"))) return;
            // Older servers are scoped to the one primary endpoint, never a global ID watermark.
            String source = response.optString("source_id", "legacy-primary");
            if (source.isEmpty()) return;
            String scope = NotificationDeliveryState.scope(account, source);
            String oldScope = prefs(ctx).getString("active_scope", "");
            if (!scope.equals(oldScope)) clearAllLocked(ctx);
            prefs(ctx).edit().putString("active_scope", scope).putString("active_source", source).commit();
            verifiedScope = scope;
            verifiedSource = source;
            if (!status(ctx).optBoolean("enabled")) return;
            JSONArray items = response.optJSONArray("items");
            if (items == null) items = response.optJSONArray("recent_items");
            if (items == null) {
                items = new JSONArray();
                JSONObject latest = response.optJSONObject("latest_item");
                if (latest == null) latest = response.optJSONObject("latest_popup");
                if (latest != null) items.put(latest);
            }
            NotificationDeliveryState state = new NotificationDeliveryState(ledger(ctx));
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null || item.optBoolean("read", false)) continue;
                long id = item.optLong("id", 0), revision = item.optLong("revision", 1);
                String eventKey = item.optString("event_key", source + ":" + id + ":" + revision);
                if (state.publish(account, source, id, revision, eventKey,
                        () -> post(ctx, account, source, item))) {
                    prefs(ctx).edit().putString("delivered", new JSONObject(state.snapshot()).toString()).commit();
                }
            }
        }
    }

    private static String tag(String account, String source, long id) {
        return TAG_PREFIX + NotificationDeliveryState.scope(account, source) + ":" + id;
    }

    private static boolean post(Context ctx, String account, String source, JSONObject item) {
        try {
            if (!status(ctx).optBoolean("enabled")) return false;
            NotificationManager nm = manager(ctx);
            if (nm == null) return false;
            long id = item.optLong("id"), revision = item.optLong("revision", 1);
            android.service.notification.StatusBarNotification[] active = nm.getActiveNotifications();
            boolean replacing = false;
            List<android.service.notification.StatusBarNotification> messages = new ArrayList<>();
            for (android.service.notification.StatusBarNotification existing : active) {
                if (tag(account, source, id).equals(existing.getTag())) { replacing = true; break; }
                if (existing.getTag() != null && existing.getTag().startsWith(TAG_PREFIX)) messages.add(existing);
            }
            // Leave headroom below Android's per-app cap. Deferred messages keep their delivery eligibility.
            if (!replacing && active.length >= 40) {
                long[] times = new long[messages.size()], ids = new long[messages.size()];
                for (int i = 0; i < messages.size(); i++) {
                    Bundle previous = messages.get(i).getNotification().extras;
                    times[i] = previous.getLong("event_time", 0);
                    ids[i] = previous.getLong("notification_id", 0);
                }
                int replace = NotificationCapacity.replacementFor(item.optLong("created_at", 0), id, times, ids);
                if (replace < 0) return false;
                android.service.notification.StatusBarNotification oldest = messages.get(replace);
                nm.cancel(oldest.getTag(), oldest.getId());
            }
            Intent open = new Intent(ctx, MainActivity.class);
            open.putExtra("open_notifications", true).putExtra("notification_id", id)
                    .putExtra("notification_account", account).putExtra("notification_source", source);
            open.setData(Uri.parse("novahub://notification/" + Uri.encode(account) + "/" + Uri.encode(source) + "/" + id));
            open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent content = PendingIntent.getActivity(ctx, 0, open, flags);
            Intent read = new Intent(ctx, NotificationReadReceiver.class);
            read.setData(Uri.parse("novahub://read/" + Uri.encode(account) + "/" + Uri.encode(source) + "/" + id + "/" + revision));
            read.putExtra("notification_id", id).putExtra("revision", revision)
                    .putExtra("notification_account", account).putExtra("notification_source", source);
            PendingIntent markRead = PendingIntent.getBroadcast(ctx, 0, read, flags);
            String body = item.optString("message", "点击查看详情");
            Bundle extras = new Bundle();
            extras.putString("event_key", item.optString("event_key", source + ":" + id + ":" + revision));
            extras.putLong("event_time", item.optLong("created_at", 0));
            extras.putLong("notification_id", id);
            Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL) : new Notification.Builder(ctx);
            builder.setSmallIcon(android.R.drawable.stat_notify_more)
                    .setContentTitle(item.optString("title", "NovaHub 新消息"))
                    .setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body))
                    .setExtras(extras)
                    .setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL)
                    .setGroup("novahub." + NotificationDeliveryState.scope(account, source) + "." + item.optString("item_type", "message"))
                    .setAutoCancel(true).setContentIntent(content)
                    .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "标为已读", markRead).build());
            nm.notify(tag(account, source, id), 0, builder.build());
            return true;
        } catch (RuntimeException ignored) { return false; }
    }

    static boolean matches(Context ctx, String account, String source) {
        return account != null && source != null && account.equals(account(new SessionStore(ctx).read()))
                && source.equals(prefs(ctx).getString("active_source", ""));
    }
    static String routeSource(String account) {
        synchronized (LOCK) {
            return NotificationDeliveryState.scope(account, verifiedSource).equals(verifiedScope) ? verifiedSource : "";
        }
    }
    static void resetRouteIdentity() {
        synchronized (LOCK) { verifiedScope = ""; verifiedSource = ""; }
    }
    static void clear(Context ctx, JSONObject request) {
        synchronized (LOCK) {
            if (request.optBoolean("all")) {
                clearAllLocked(ctx);
                return;
            }
            JSONArray ids = request.optJSONArray("ids");
            if (ids == null) return;
            String account = account(new SessionStore(ctx).read()), source = prefs(ctx).getString("active_source", "");
            NotificationManager nm = manager(ctx);
            JSONObject revisions = request.optJSONObject("revisions");
            if (nm != null) for (int i = 0; i < ids.length(); i++) {
                long id = ids.optLong(i, 0);
                if (id > 0) {
                    if (revisions != null && revisions.has(String.valueOf(id)))
                        clearMessage(ctx, account, source, id, revisions.optLong(String.valueOf(id), 0));
                    else nm.cancel(tag(account, source, id), 0);
                }
            }
        }
        UpdatePollService.pollOnceAsync(ctx);
    }
    static void clearMessage(Context ctx, String account, String source, long id, long revision) {
        synchronized (LOCK) {
            // A read response for an older revision must not withdraw a newer posted event.
            NotificationDeliveryState state = new NotificationDeliveryState(ledger(ctx));
            if (!state.canClear(account, source, id, revision)) return;
            state.recordRead(account, source, id, revision);
            prefs(ctx).edit().putString("delivered", new JSONObject(state.snapshot()).toString()).commit();
            NotificationManager nm = manager(ctx);
            if (nm != null) nm.cancel(tag(account, source, id), 0);
        }
    }
    static void clearAll(Context ctx) { synchronized (LOCK) { clearAllLocked(ctx); } }
    private static void clearAllLocked(Context ctx) {
        NotificationManager nm = manager(ctx);
        if (nm == null) return;
        for (android.service.notification.StatusBarNotification item : nm.getActiveNotifications()) {
            if (item.getTag() != null && item.getTag().startsWith(TAG_PREFIX)) nm.cancel(item.getTag(), item.getId());
        }
        nm.cancel(2048); // Retire the previous release's aggregate notification only.
    }
    static void legacy(Context ctx, String title, String body) {
        // Old webpages lack event identity; use the canonical poll to avoid foreground/background duplicates.
        UpdatePollService.pollOnceAsync(ctx);
    }
}
