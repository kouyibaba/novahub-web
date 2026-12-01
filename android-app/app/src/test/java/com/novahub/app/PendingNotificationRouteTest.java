package com.novahub.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class PendingNotificationRouteTest {
    @Test public void failedOrStaleAcknowledgementCannotConsumeTarget() {
        PendingNotificationRoute route = new PendingNotificationRoute();
        route.offer(12);
        long first = route.generation();
        route.acknowledge(12, first, false);
        assertEquals(12, route.peek());
        route.offer(13);
        route.acknowledge(12, first, true);
        assertEquals(13, route.peek());
        route.acknowledge(13, route.generation(), true);
        assertEquals(-1, route.peek());
    }
    @Test public void sameMessageFromAnotherIntentStillNeedsItsOwnAcknowledgement() {
        PendingNotificationRoute route = new PendingNotificationRoute();
        route.offer(12);
        long first = route.generation();
        route.offer(12);
        route.acknowledge(12, first, true);
        assertEquals(12, route.peek());
    }
    @Test public void zeroOpensCenterAndNegativeIdsAreIgnored() {
        PendingNotificationRoute route = new PendingNotificationRoute();
        route.offer(0);
        route.offer(-1);
        assertEquals(0, route.peek());
    }
}
