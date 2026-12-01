package com.novahub.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class NotificationCapacityTest {
    @Test public void newerEventReplacesOldestEventNotNewestInDescendingPage() {
        assertEquals(2, NotificationCapacity.replacementFor(110, 8,
                new long[]{100, 90, 80}, new long[]{7, 6, 5}));
    }
    @Test public void olderPageCannotDisplaceCurrentlyVisibleNewEvents() {
        assertEquals(-1, NotificationCapacity.replacementFor(70, 2,
                new long[]{100, 90, 80}, new long[]{7, 6, 5}));
    }
    @Test public void sameSecondEventsUseIdToPreserveLatestInsert() {
        assertEquals(1, NotificationCapacity.replacementFor(100, 9,
                new long[]{100, 100}, new long[]{7, 6}));
    }
}
