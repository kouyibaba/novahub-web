package com.novahub.app;

/** Chooses whether an incoming event merits replacing an older visible message at capacity. */
final class NotificationCapacity {
    static int replacementFor(long eventTime, long id, long[] times, long[] ids) {
        int oldest = -1;
        for (int i = 0; i < times.length; i++) {
            if (oldest < 0 || times[i] < times[oldest] || (times[i] == times[oldest] && ids[i] < ids[oldest])) oldest = i;
        }
        if (oldest < 0) return -1;
        return eventTime > times[oldest] || (eventTime == times[oldest] && id > ids[oldest]) ? oldest : -1;
    }
}
