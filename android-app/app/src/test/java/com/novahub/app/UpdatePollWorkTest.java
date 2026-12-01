package com.novahub.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class UpdatePollWorkTest {
    @Test public void logoutCancellationStillReleasesScheduledJob() {
        UpdatePollService.Work work = new UpdatePollService.Work(Long.MAX_VALUE);
        work.cancel();
        assertTrue(work.cancelled());
        assertTrue(work.shouldFinishJob());
    }
    @Test public void schedulerStopCancelsWorkWithoutDoubleFinishingJob() {
        UpdatePollService.Work work = new UpdatePollService.Work(Long.MAX_VALUE);
        work.stopJob();
        assertTrue(work.cancelled());
        assertFalse(work.shouldFinishJob());
    }
}
