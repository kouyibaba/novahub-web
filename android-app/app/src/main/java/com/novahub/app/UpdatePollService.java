package com.novahub.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

/** System-scheduled fallback. Foreground and background share delivery state and one poll. */
public class UpdatePollService extends JobService {
    private static final int JOB_ID = 2047;
    private static final long POLL_INTERVAL_MS = 15 * 60_000L;
    private static final String ENDPOINT_PRIMARY = "https://kouyibaba.github.io/novahub-web/endpoint.json";
    private static final Object POLL_LOCK = new Object();
    private static Work active;
    private Work jobWork;

    static final class Work {
        volatile boolean cancelled;
        volatile boolean stoppedByScheduler;
        volatile HttpURLConnection connection;
        volatile Thread thread;
        final long deadline;
        Work(long deadline) { this.deadline = deadline; }
        boolean shouldFinishJob() { return !stoppedByScheduler; }
        void stopJob() { stoppedByScheduler = true; cancel(); }
        boolean cancelled() { return cancelled || Thread.currentThread().isInterrupted() || System.currentTimeMillis() >= deadline; }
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
                if (job.getId() == JOB_ID && job.getIntervalMillis() == POLL_INTERVAL_MS && job.isPersisted()) return;
            }
            scheduler.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(ctx, UpdatePollService.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(POLL_INTERVAL_MS).setPersisted(true).build());
        } catch (RuntimeException ignored) { }
    }

    public static void pollOnceAsync(Context ctx) { if (ctx != null) start(ctx.getApplicationContext(), null); }
    public static void showNotificationNow(Context ctx, String title, String content) { NotificationCenter.legacy(ctx, title, content); }

    private static Work start(Context ctx, Runnable completion) {
        synchronized (POLL_LOCK) {
            if (active != null) return null;
            Work work = new Work(Long.MAX_VALUE);
            active = work;
            work.thread = new Thread(() -> {
                try { poll(ctx, work); }
                finally {
                    synchronized (POLL_LOCK) { if (active == work) active = null; }
                    if (work.shouldFinishJob() && completion != null) completion.run();
                }
            }, "NovaHub-notification-poll");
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
    @Override public boolean onStartJob(JobParameters params) {
        jobWork = start(getApplicationContext(), () -> jobFinished(params, false));
        return jobWork != null;
    }
    @Override public boolean onStopJob(JobParameters params) {
        if (jobWork != null) jobWork.stopJob();
        jobWork = null;
        return true;
    }

    private static boolean sameSession(Context ctx, JSONObject session) {
        JSONObject current = new SessionStore(ctx).read();
        return !session.optString("token").isEmpty() && session.optString("token").equals(current.optString("token"))
                && NotificationCenter.account(session).equals(NotificationCenter.account(current));
    }
    private static void poll(Context ctx, Work work) {
        try {
            if (!NotificationCenter.status(ctx).optBoolean("enabled")) return;
            JSONObject session = new SessionStore(ctx).read();
            if (session.optString("token").isEmpty()) return;
            String base = primaryBase(work);
            String cursor = "", source = null;
            Set<String> cursors = new HashSet<>();
            do {
                if (work.cancelled() || !sameSession(ctx, session)) return;
                String path = "/api/notifications?unread=1&limit=50";
                if (!cursor.isEmpty()) path += "&cursor=" + URLEncoder.encode(cursor, "UTF-8");
                JSONObject response = request(base + path, session.optString("token"), null, work);
                String pageSource = response.optString("source_id", "legacy-primary");
                if (source != null && !source.equals(pageSource)) return;
                source = pageSource;
                synchronized (NotificationCenter.LOCK) {
                    if (work.cancelled() || !sameSession(ctx, session)) return;
                    NotificationCenter.publish(ctx, response);
                }
                if (!response.optBoolean("has_more")) return;
                cursor = response.optString("next_cursor", "");
            } while (!cursor.isEmpty() && cursors.add(cursor));
        } catch (Exception ignored) { /* Retry from page one next time; delivered events are individually recorded. */ }
    }

    static boolean markRead(Context ctx, String account, String source, long id, long revision, Work work) {
        try {
            if (id <= 0 || revision <= 0 || !NotificationCenter.matches(ctx, account, source)) return false;
            JSONObject session = new SessionStore(ctx).read();
            String base = primaryBase(work);
            // Verify the primary database identity before a write after endpoint changes.
            JSONObject identity = request(base + "/api/notifications?limit=1", session.optString("token"), null, work);
            if (!source.equals(identity.optString("source_id", "legacy-primary"))
                    || !account.equals(identity.optString("user_id", account))) return false;
            if (!sameSession(ctx, session) || !NotificationCenter.matches(ctx, account, source)) return false;
            JSONObject response = request(base + "/api/notifications/read", session.optString("token"),
                    new JSONObject().put("id", id).put("revision", revision).toString(), work);
            if (response.has("applied") && !response.optBoolean("applied")) { pollOnceAsync(ctx); return false; }
            if (response.has("ok") && !response.optBoolean("ok")) return false;
            synchronized (NotificationCenter.LOCK) {
                if (sameSession(ctx, session) && NotificationCenter.matches(ctx, account, source)) {
                    NotificationCenter.clearMessage(ctx, account, source, id, revision);
                }
            }
            pollOnceAsync(ctx);
            return true;
        } catch (Exception ignored) { return false; }
    }

    private static String primaryBase(Work work) throws Exception {
        JSONObject endpoint = request(ENDPOINT_PRIMARY + "?t=" + System.currentTimeMillis(), null, null, work);
        String base = endpoint.optString("url", "").replaceAll("/+$", "");
        URL parsed = new URL(base);
        if ((!"https".equals(parsed.getProtocol()) && !"http".equals(parsed.getProtocol())) || parsed.getHost().isEmpty()) {
            throw new IllegalArgumentException("Invalid primary endpoint");
        }
        return base;
    }
    private static JSONObject request(String target, String token, String body, Work work) throws Exception {
        if (work.cancelled()) throw new InterruptedException();
        HttpURLConnection connection = (HttpURLConnection) new URL(target).openConnection();
        work.connection = connection;
        try {
            int timeout = (int) Math.max(1, Math.min(8000L, work.deadline - System.currentTimeMillis()));
            connection.setConnectTimeout(timeout);
            connection.setReadTimeout(timeout);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("User-Agent", "NovaHub-Android-Poll");
            if (token != null && !token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                try (OutputStream out = connection.getOutputStream()) { out.write(body.getBytes(StandardCharsets.UTF_8)); }
            }
            if (work.cancelled()) throw new InterruptedException();
            if (connection.getResponseCode() != 200) throw new IllegalStateException("Primary endpoint failed");
            StringBuilder text = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (work.cancelled()) throw new InterruptedException();
                    text.append(line);
                    if (text.length() > 2_000_000) throw new IllegalArgumentException("Response too large");
                }
            }
            if (work.cancelled()) throw new InterruptedException();
            return new JSONObject(text.toString());
        } finally { connection.disconnect(); work.connection = null; }
    }
}
