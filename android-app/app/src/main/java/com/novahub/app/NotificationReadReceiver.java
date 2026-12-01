package com.novahub.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Explicit, immutable action intent. Failure keeps the notification available for retry. */
public final class NotificationReadReceiver extends BroadcastReceiver {
    private static final ScheduledExecutorService DEADLINES = Executors.newSingleThreadScheduledExecutor(runnable -> {
        Thread thread = new Thread(runnable, "NovaHub-read-deadline");
        thread.setDaemon(true);
        return thread;
    });
    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        PendingResult pending = goAsync();
        Context app = context.getApplicationContext();
        UpdatePollService.Work work = new UpdatePollService.Work(System.currentTimeMillis() + 8500);
        AtomicBoolean finished = new AtomicBoolean();
        ScheduledFuture<?> watchdog = DEADLINES.schedule(() -> {
            work.cancelled = true;
            // Finish first: DNS or a platform socket may not respond immediately to disconnect.
            if (finished.compareAndSet(false, true)) { pending.finish(); showFailure(app); }
            Thread cancel = new Thread(work::cancel, "NovaHub-read-cancel");
            cancel.setDaemon(true);
            cancel.start();
        }, 9, TimeUnit.SECONDS);
        work.thread = new Thread(() -> {
            try {
                boolean applied = UpdatePollService.markRead(app,
                        intent.getStringExtra("notification_account"), intent.getStringExtra("notification_source"),
                        intent.getLongExtra("notification_id", 0), intent.getLongExtra("revision", 1), work);
                if (!applied && !work.cancelled) showFailure(app);
            } finally {
                watchdog.cancel(false);
                if (finished.compareAndSet(false, true)) pending.finish();
            }
        }, "NovaHub-mark-read");
        work.thread.start();
    }
    private static void showFailure(Context app) {
        new Handler(Looper.getMainLooper()).post(() ->
                Toast.makeText(app, "未能标为已读，消息可能已更新，请打开消息中心重试", Toast.LENGTH_LONG).show());
    }
}
