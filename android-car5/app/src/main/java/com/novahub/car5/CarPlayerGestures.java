package com.novahub.car5;

import android.app.Activity;
import android.content.Context;
import android.media.AudioManager;
import android.os.Handler;
import android.provider.Settings;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.Window;
import android.view.WindowManager;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.media3.common.C;
import androidx.media3.ui.PlayerView;
import java.util.Locale;

/**
 * 原生播放器全屏手势控制器：
 * 1. 视频区域左右拖动调整播放进度（松手生效，避免频繁 seek 卡顿）；
 * 2. 右半屏上下拖动调节音量（优先系统媒体音量，固定音量车机自动回退软件音量）；
 * 3. 左半屏上下拖动调节画面亮度（退出播放时自动恢复系统设置）；
 * 4. 单击视频空白区切换显隐控制栏。
 */
final class CarPlayerGestures {
    private static final int MODE_NONE = 0;
    private static final int MODE_SEEK = 1;
    private static final int MODE_VOLUME = 2;
    private static final int MODE_BRIGHTNESS = 3;

    interface Host {
        androidx.media3.exoplayer.ExoPlayer getPlayer();
        PlayerView getPlayerView();
        Activity getActivity();
        float getSoftwareVolume();
        void setSoftwareVolume(float volume);
        void onSeekCommitted(long targetMs);
        void onVolumeAdjusted();
    }

    private final Host host;
    private final Handler mainHandler;
    private final View osdBox;
    private final TextView osdTitle;
    private final TextView osdSub;
    private final ProgressBar osdProgress;

    private final Runnable hideOsdTask = new Runnable() {
        @Override
        public void run() {
            if (osdBox != null) osdBox.setVisibility(View.GONE);
        }
    };

    private int mode = MODE_NONE;
    private float downX;
    private float downY;
    private float lastY;
    private float touchSlop;
    private long startPosMs;
    private long durationMs;
    private long targetSeekMs;
    private int startSysVol;
    private int maxSysVol;
    private float startSoftVol;
    private float volAccumDelta;
    private boolean useSoftVolOnly;
    private float startBrightness = 0.5f;

    CarPlayerGestures(Host host, Handler mainHandler, View osdBox, TextView osdTitle,
                      TextView osdSub, ProgressBar osdProgress) {
        this.host = host;
        this.mainHandler = mainHandler;
        this.osdBox = osdBox;
        this.osdTitle = osdTitle;
        this.osdSub = osdSub;
        this.osdProgress = osdProgress;
    }

    void bind(PlayerView view) {
        if (view == null) return;
        touchSlop = Math.max(12f, ViewConfiguration.get(view.getContext()).getScaledTouchSlop());
        view.setOnTouchListener((v, ev) -> handleTouch(view, ev));
    }

    void hideOsdNow() {
        mainHandler.removeCallbacks(hideOsdTask);
        if (osdBox != null) osdBox.setVisibility(View.GONE);
    }

    static void restoreWindowBrightness(Activity act) {
        if (act == null) return;
        try {
            Window window = act.getWindow();
            if (window == null) return;
            WindowManager.LayoutParams lp = window.getAttributes();
            if (lp.screenBrightness >= 0f) {
                lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                window.setAttributes(lp);
            }
        } catch (Throwable ignored) {}
    }

    static int getCurrentVolumePercent(Activity act, float softVol) {
        AudioManager am = act != null ? (AudioManager) act.getSystemService(Context.AUDIO_SERVICE) : null;
        if (am != null && !am.isVolumeFixed()) {
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            if (max > 0) {
                int cur = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                return Math.round(Math.max(0f, Math.min(100f, (cur * 100f) / max)));
            }
        }
        return Math.round(Math.max(0f, Math.min(1f, softVol)) * 100f);
    }

    static String applyVolumePercent(Activity act, Host host, int percent) {
        int clamped = Math.max(0, Math.min(100, percent));
        AudioManager am = act != null ? (AudioManager) act.getSystemService(Context.AUDIO_SERVICE) : null;
        if (am != null && !am.isVolumeFixed()) {
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            if (max > 0) {
                int target = Math.round((clamped / 100f) * max);
                int before = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                try {
                    am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
                } catch (Throwable ignored) {}
                int after = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                if (target == before || after != before) {
                    host.setSoftwareVolume(1.0f);
                    return "媒体音量 " + Math.round((after * 100f) / max) + "%";
                }
            }
        }
        float soft = clamped / 100f;
        host.setSoftwareVolume(soft);
        return "播放器音量 " + clamped + "%";
    }

    private boolean handleTouch(PlayerView view, MotionEvent ev) {
        int width = view.getWidth();
        int height = view.getHeight();
        if (width <= 0 || height <= 0) return false;
        int action = ev.getActionMasked();
        float x = ev.getX();
        float y = ev.getY();
        float density = view.getResources().getDisplayMetrics().density;

        if (action == MotionEvent.ACTION_DOWN) {
            // 顶部栏或底部已展开控制栏边缘，直接放行给按钮与底部时间条处理。
            if (y < 60f * density || (view.isControllerFullyVisible() && y > height - 96f * density)) {
                mode = MODE_NONE;
                return false;
            }
            mode = MODE_NONE;
            downX = x;
            downY = y;
            lastY = y;
            volAccumDelta = 0f;
            return true;
        }

        if (action == MotionEvent.ACTION_MOVE) {
            float dx = x - downX;
            float dy = downY - y;
            if (mode == MODE_NONE) {
                if (Math.abs(dx) > touchSlop && Math.abs(dx) > Math.abs(dy) * 1.2f) {
                    initSeekGesture();
                    mode = MODE_SEEK;
                } else if (Math.abs(dy) > touchSlop && Math.abs(dy) > Math.abs(dx) * 1.2f) {
                    if (downX >= width * 0.5f) {
                        initVolumeGesture();
                        mode = MODE_VOLUME;
                    } else {
                        initBrightnessGesture();
                        mode = MODE_BRIGHTNESS;
                    }
                }
            }
            if (mode == MODE_SEEK) {
                updateSeekGesture(dx, width);
            } else if (mode == MODE_VOLUME) {
                updateVolumeGesture(lastY - y, height);
            } else if (mode == MODE_BRIGHTNESS) {
                updateBrightnessGesture(dy, height);
            }
            lastY = y;
            return true;
        }

        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            if (mode == MODE_NONE && action == MotionEvent.ACTION_UP) {
                if (view.isControllerFullyVisible()) view.hideController();
                else view.showController();
            } else if (mode == MODE_SEEK && action == MotionEvent.ACTION_UP) {
                commitSeekGesture();
            }
            if (mode != MODE_NONE) scheduleHideOsd();
            mode = MODE_NONE;
            return true;
        }
        return false;
    }

    private void initSeekGesture() {
        androidx.media3.exoplayer.ExoPlayer player = host.getPlayer();
        if (player == null) {
            durationMs = 0L;
            startPosMs = 0L;
            targetSeekMs = 0L;
            return;
        }
        long dur = player.getDuration();
        durationMs = (dur != C.TIME_UNSET && dur > 0L) ? dur : 0L;
        startPosMs = Math.max(0L, player.getCurrentPosition());
        targetSeekMs = startPosMs;
    }

    private void updateSeekGesture(float dx, int width) {
        if (durationMs <= 0L) {
            showOsd("暂不支持拖动进度", "当前为直播或未知总时长", -1);
            return;
        }
        long spanMs = Math.min(180_000L, Math.max(60_000L, durationMs / 3L));
        long deltaMs = Math.round((dx / Math.max(1f, width)) * spanMs);
        targetSeekMs = Math.max(0L, Math.min(durationMs, startPosMs + deltaMs));
        long actualDeltaSec = Math.round((targetSeekMs - startPosMs) / 1000f);
        String sign = actualDeltaSec >= 0 ? ("快进 +" + actualDeltaSec + " 秒") : ("快退 " + actualDeltaSec + " 秒");
        int pct = (int) Math.round((targetSeekMs * 100.0) / durationMs);
        showOsd(sign, formatMs(targetSeekMs) + " / " + formatMs(durationMs), pct);
    }

    private void commitSeekGesture() {
        androidx.media3.exoplayer.ExoPlayer player = host.getPlayer();
        if (player != null && durationMs > 0L) {
            player.seekTo(targetSeekMs);
            host.onSeekCommitted(targetSeekMs);
        }
    }

    private void initVolumeGesture() {
        Activity act = host.getActivity();
        AudioManager am = act != null ? (AudioManager) act.getSystemService(Context.AUDIO_SERVICE) : null;
        startSoftVol = host.getSoftwareVolume();
        if (am != null && !am.isVolumeFixed()) {
            maxSysVol = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            startSysVol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
            useSoftVolOnly = maxSysVol <= 0;
        } else {
            maxSysVol = 0;
            startSysVol = 0;
            useSoftVolOnly = true;
        }
    }

    private void updateVolumeGesture(float stepDy, int height) {
        float ratio = stepDy / Math.max(120f, height * 0.55f);
        if (!useSoftVolOnly && maxSysVol > 0) {
            Activity act = host.getActivity();
            AudioManager am = act != null ? (AudioManager) act.getSystemService(Context.AUDIO_SERVICE) : null;
            if (am != null) {
                volAccumDelta += ratio * maxSysVol;
                int step = Math.round(volAccumDelta);
                if (step != 0) {
                    volAccumDelta -= step;
                    int cur = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                    int next = Math.max(0, Math.min(maxSysVol, cur + step));
                    if (next != cur) {
                        try {
                            am.setStreamVolume(AudioManager.STREAM_MUSIC, next, 0);
                        } catch (Throwable ignored) {}
                        int verify = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                        if (verify == cur) {
                            // 少数车机锁死系统流音量读数不变，平滑接管播放器自身软件音量。
                            useSoftVolOnly = true;
                            startSoftVol = Math.max(0f, Math.min(1f, cur / (float) maxSysVol));
                        } else {
                            host.setSoftwareVolume(1.0f);
                            int pct = Math.round((verify * 100f) / maxSysVol);
                            showOsd("媒体音量 " + pct + "%", "上下滑动连续调节", pct);
                            host.onVolumeAdjusted();
                            return;
                        }
                    } else {
                        int pct = Math.round((cur * 100f) / maxSysVol);
                        showOsd("媒体音量 " + pct + "%", cur == 0 ? "已静音" : "已达上限", pct);
                        return;
                    }
                } else {
                    int cur = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                    int pct = Math.round((cur * 100f) / maxSysVol);
                    showOsd("媒体音量 " + pct + "%", "上下滑动连续调节", pct);
                    return;
                }
            } else {
                useSoftVolOnly = true;
            }
        }
        startSoftVol = Math.max(0f, Math.min(1f, startSoftVol + ratio));
        host.setSoftwareVolume(startSoftVol);
        int pct = Math.round(startSoftVol * 100f);
        showOsd("播放器音量 " + pct + "%", "已切换软件音量增益", pct);
        host.onVolumeAdjusted();
    }

    private void initBrightnessGesture() {
        Activity act = host.getActivity();
        if (act == null || act.getWindow() == null) {
            startBrightness = 0.5f;
            return;
        }
        float cur = act.getWindow().getAttributes().screenBrightness;
        if (cur < 0f) {
            try {
                int sys = Settings.System.getInt(act.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
                cur = Math.max(0.08f, Math.min(1.0f, sys / 255f));
            } catch (Throwable ignored) {
                cur = 0.5f;
            }
        }
        startBrightness = Math.max(0.05f, Math.min(1.0f, cur));
    }

    private void updateBrightnessGesture(float totalDy, int height) {
        Activity act = host.getActivity();
        if (act == null || act.getWindow() == null) return;
        float ratio = totalDy / Math.max(120f, height * 0.6f);
        float next = Math.max(0.05f, Math.min(1.0f, startBrightness + ratio));
        try {
            WindowManager.LayoutParams lp = act.getWindow().getAttributes();
            lp.screenBrightness = next;
            act.getWindow().setAttributes(lp);
        } catch (Throwable ignored) {}
        int pct = Math.round(next * 100f);
        showOsd("画面亮度 " + pct + "%", "左屏上下滑动调节", pct);
    }

    private void showOsd(String title, String sub, int progressPct) {
        mainHandler.removeCallbacks(hideOsdTask);
        if (osdBox == null) return;
        osdTitle.setText(title);
        osdSub.setText(sub);
        if (progressPct >= 0) {
            osdProgress.setVisibility(View.VISIBLE);
            osdProgress.setProgress(Math.max(0, Math.min(100, progressPct)));
        } else {
            osdProgress.setVisibility(View.GONE);
        }
        osdBox.setVisibility(View.VISIBLE);
    }

    private void scheduleHideOsd() {
        mainHandler.removeCallbacks(hideOsdTask);
        mainHandler.postDelayed(hideOsdTask, 900L);
    }

    private static String formatMs(long ms) {
        long sec = Math.max(0L, ms / 1000L);
        long h = sec / 3600L;
        long m = (sec % 3600L) / 60L;
        long s = sec % 60L;
        if (h > 0L) return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        return String.format(Locale.US, "%02d:%02d", m, s);
    }
}
