package com.novahub.app;

/** A route remains pending until the ready web app explicitly accepts the same target. */
final class PendingNotificationRoute {
    private long pending = -1;
    private long generation;
    synchronized void offer(long id) { if (id >= 0) { pending = id; generation++; } }
    synchronized long peek() { return pending; }
    synchronized long generation() { return generation; }
    synchronized void acknowledge(long id, long offeredGeneration, boolean accepted) {
        if (accepted && pending == id && offeredGeneration == generation) pending = -1;
    }
}
