package com.novahub.app;

import java.util.HashMap;
import java.util.Map;

/** Per-message revision ledger, advanced only by successful posting or a confirmed server read. */
final class NotificationDeliveryState {
    interface Publisher { boolean post(); }
    private final Map<String, String> delivered;

    NotificationDeliveryState() { this(new HashMap<>()); }
    NotificationDeliveryState(Map<String, String> saved) { delivered = new HashMap<>(saved); }

    static String scope(String account, String source) {
        return account.length() + ":" + account + source.length() + ":" + source;
    }

    synchronized boolean publish(String account, String source, long id, long revision,
                                 String eventKey, Publisher publisher) {
        if (account.isEmpty() || source.isEmpty() || id <= 0 || revision <= 0 || eventKey.isEmpty()) return false;
        String key = scope(account, source) + ":" + id;
        String prior = delivered.get(key);
        if (prior != null) {
            int separator = prior.indexOf('|');
            if (separator > 0) {
                try {
                    if (Long.parseLong(prior.substring(0, separator)) >= revision
                            || prior.substring(separator + 1).equals(eventKey)) return false;
                } catch (NumberFormatException ignored) { /* Repair a malformed local entry. */ }
            }
        }
        if (!publisher.post()) return false;
        delivered.put(key, revision + "|" + eventKey);
        return true;
    }

    synchronized Map<String, String> snapshot() { return new HashMap<>(delivered); }

    synchronized boolean canClear(String account, String source, long id, long revision) {
        if (id <= 0 || revision <= 0) return false;
        String prior = delivered.get(scope(account, source) + ":" + id);
        if (prior == null) return true;
        try { return Long.parseLong(prior.substring(0, prior.indexOf('|'))) <= revision; }
        catch (RuntimeException ignored) { return false; }
    }
    synchronized void recordRead(String account, String source, long id, long revision) {
        if (!account.isEmpty() && !source.isEmpty() && canClear(account, source, id, revision)) {
            delivered.put(scope(account, source) + ":" + id, revision + "|" + source + ":" + id + ":" + revision);
        }
    }
}
