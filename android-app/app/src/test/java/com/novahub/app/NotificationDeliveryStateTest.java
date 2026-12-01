package com.novahub.app;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;
import static org.junit.Assert.*;

public class NotificationDeliveryStateTest {
    @Test public void revisionsAndSmallIdsAreIndependentEvents() {
        NotificationDeliveryState state = new NotificationDeliveryState();
        assertTrue(state.publish("7", "db-a", 90, 1, "db-a:90:1", () -> true));
        assertTrue(state.publish("7", "db-a", 2, 1, "db-a:2:1", () -> true));
        assertTrue(state.publish("7", "db-a", 90, 2, "db-a:90:2", () -> true));
        assertFalse(state.publish("7", "db-a", 90, 1, "db-a:90:1", () -> true));
    }

    @Test public void permissionFailureDoesNotConsumeEvent() {
        NotificationDeliveryState state = new NotificationDeliveryState();
        assertFalse(state.publish("7", "db-a", 2, 1, "db-a:2:1", () -> false));
        assertTrue(state.publish("7", "db-a", 2, 1, "db-a:2:1", () -> true));
    }

    @Test public void accountAndDatabaseAreSeparateAfterRestart() {
        NotificationDeliveryState state = new NotificationDeliveryState();
        state.publish("7", "db-a", 2, 1, "db-a:2:1", () -> true);
        state = new NotificationDeliveryState(state.snapshot());
        assertFalse(state.publish("7", "db-a", 2, 1, "db-a:2:1", () -> true));
        assertTrue(state.publish("8", "db-a", 2, 1, "db-a:2:1", () -> true));
        assertTrue(state.publish("7", "db-b", 2, 1, "db-b:2:1", () -> true));
    }

    @Test public void overlappingForegroundAndBackgroundPublishOnlyOnce() throws Exception {
        NotificationDeliveryState state = new NotificationDeliveryState();
        List<Integer> delivered = new ArrayList<>();
        Runnable publish = () -> state.publish("7", "db-a", 2, 1, "db-a:2:1", () -> {
            delivered.add(2); return true;
        });
        Thread first = new Thread(publish), second = new Thread(publish);
        first.start(); second.start(); first.join(); second.join();
        assertEquals(1, delivered.size());
    }

    @Test public void moreThanOnePageNeverSkipsAnOlderId() {
        NotificationDeliveryState state = new NotificationDeliveryState();
        for (int id = 125; id > 0; id--) {
            assertTrue(state.publish("7", "db-a", id, 1, "db-a:" + id + ":1", () -> true));
        }
        assertEquals(125, state.snapshot().size());
        assertFalse(state.publish("7", "db-a", 1, 1, "db-a:1:1", () -> true));
    }
    @Test public void oldReadResponseCannotWithdrawNewRevision() {
        NotificationDeliveryState state = new NotificationDeliveryState();
        state.publish("7", "db-a", 2, 2, "db-a:2:2", () -> true);
        assertFalse(state.canClear("7", "db-a", 2, 1));
        assertTrue(state.canClear("7", "db-a", 2, 2));
    }
    @Test public void readingNewerRevisionAlsoWithdrawsOlderVisibleNotification() {
        NotificationDeliveryState state = new NotificationDeliveryState();
        state.publish("7", "db-a", 2, 1, "db-a:2:1", () -> true);
        assertTrue(state.canClear("7", "db-a", 2, 2));
    }
    @Test public void readWatermarkSuppressesLateUnreadPageAndSurvivesRestart() {
        NotificationDeliveryState state = new NotificationDeliveryState();
        state.recordRead("7", "db-a", 2, 2);
        state = new NotificationDeliveryState(state.snapshot());
        assertFalse(state.publish("7", "db-a", 2, 2, "db-a:2:2", () -> true));
        assertTrue(state.publish("7", "db-a", 2, 3, "db-a:2:3", () -> true));
    }
    @Test public void lateReadCannotLowerWatermarkForAlreadyShownNewerEvent() {
        NotificationDeliveryState state = new NotificationDeliveryState();
        state.publish("7", "db-a", 2, 3, "db-a:2:3", () -> true);
        state.recordRead("7", "db-a", 2, 2);
        assertFalse(state.publish("7", "db-a", 2, 3, "db-a:2:3", () -> true));
        assertFalse(state.canClear("7", "db-a", 2, 2));
    }
}
