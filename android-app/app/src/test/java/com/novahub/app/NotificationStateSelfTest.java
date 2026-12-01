package com.novahub.app;

/** No Android SDK or JUnit dependency; runnable with a local JDK using run-state-tests.ps1. */
public final class NotificationStateSelfTest {
    private static int checks;
    private static void check(boolean value, String message) {
        checks++;
        if (!value) throw new AssertionError(message);
    }
    public static void main(String[] args) throws Exception {
        NotificationDeliveryState state = new NotificationDeliveryState();
        check(!state.publish("7", "db-a", 90, 1, "db-a:90:1", () -> false), "denied permission cannot count as delivery");
        check(state.publish("7", "db-a", 90, 1, "db-a:90:1", () -> true), "restored permission must retry");
        check(state.publish("7", "db-a", 90, 2, "db-a:90:2", () -> true), "same ID new revision must deliver");
        check(!state.publish("7", "db-a", 90, 1, "db-a:90:1", () -> true), "late old page must not replace new revision");
        check(!state.canClear("7", "db-a", 90, 1), "old read response must preserve new notification");
        check(state.canClear("7", "db-a", 90, 2), "matching read response may cancel");
        check(state.canClear("7", "db-a", 90, 3), "new read revision must also clear older displayed event");
        state.recordRead("7", "db-a", 129, 2);
        check(!state.publish("7", "db-a", 129, 2, "db-a:129:2", () -> true), "late unread page must not undo confirmed read");
        check(state.publish("7", "db-a", 129, 3, "db-a:129:3", () -> true), "new revision after read must still deliver");
        state = new NotificationDeliveryState(state.snapshot());
        check(!state.publish("7", "db-a", 90, 2, "db-a:90:2", () -> true), "restart must retain delivered event");
        check(state.publish("8", "db-a", 90, 2, "db-a:90:2", () -> true), "account switch must not inherit ledger");
        check(state.publish("7", "db-b", 90, 2, "db-b:90:2", () -> true), "database switch must not inherit ledger");
        for (int id = 125; id > 0; id--) {
            if (id == 90) continue;
            check(state.publish("7", "db-a", id, 1, "db-a:" + id + ":1", () -> true), "older ID lost across page boundary: " + id);
        }
        final NotificationDeliveryState shared = new NotificationDeliveryState();
        final int[] posts = {0};
        Runnable send = () -> shared.publish("7", "db-a", 1, 1, "db-a:1:1", () -> { posts[0]++; return true; });
        Thread foreground = new Thread(send), background = new Thread(send);
        foreground.start(); background.start(); foreground.join(); background.join();
        check(posts[0] == 1, "overlapping foreground/background must only post once");
        PendingNotificationRoute route = new PendingNotificationRoute();
        route.offer(12);
        long original = route.generation();
        route.acknowledge(12, original, false);
        check(route.peek() == 12, "not-ready web must retain target");
        route.offer(12);
        route.acknowledge(12, original, true);
        check(route.peek() == 12, "stale callback must not consume new intent for same ID");
        route.acknowledge(12, route.generation(), true);
        check(route.peek() == -1, "successful ready callback must consume target");
        route.offer(0); route.offer(-1);
        check(route.peek() == 0, "notification center route should survive invalid ID");
        check(NotificationCapacity.replacementFor(110, 8, new long[]{100, 90, 80}, new long[]{7, 6, 5}) == 2,
                "new event at capacity must replace oldest event, not latest event");
        check(NotificationCapacity.replacementFor(70, 2, new long[]{100, 90, 80}, new long[]{7, 6, 5}) == -1,
                "older page cannot displace newer notifications at capacity");
        check(NotificationCapacity.replacementFor(100, 9, new long[]{100, 100}, new long[]{7, 6}) == 1,
                "same-second events must preserve newest insertion");
        System.out.println("PASS: " + checks + " notification state assertions");
    }
}
