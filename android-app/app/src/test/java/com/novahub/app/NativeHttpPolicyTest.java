package com.novahub.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class NativeHttpPolicyTest {
    @Test
    public void blocksLoopbackAndMetadataButAllowsPublicAndHomeNasUrls() {
        assertTrue(NativeHttpPolicy.isAllowedTargetUrl("https://api.ffzyapi.com/api.php/provide/vod/?ac=list"));
        assertTrue(NativeHttpPolicy.isAllowedTargetUrl("http://nmobi.kuwo.cn/mobi.s?f=web"));
        assertTrue(NativeHttpPolicy.isAllowedTargetUrl("http://192.168.1.10:5005/novahub/backup.json"));
        assertFalse(NativeHttpPolicy.isAllowedTargetUrl("http://127.0.0.1:11785/api/ops/exec"));
        assertFalse(NativeHttpPolicy.isAllowedTargetUrl("http://localhost:8080/test"));
        assertFalse(NativeHttpPolicy.isAllowedTargetUrl("http://169.254.169.254/latest/meta-data/"));
        assertFalse(NativeHttpPolicy.isAllowedTargetUrl("http://[::1]:8000/"));
        assertFalse(NativeHttpPolicy.isAllowedTargetUrl("file:///android_asset/web/index.html"));
        assertFalse(NativeHttpPolicy.isAllowedTargetUrl("javascript:alert(1)"));
    }

    @Test
    public void mapsBundledSameOriginAssetsWhilePassingThroughLiveVersionChecks() {
        assertEquals("index.html", NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/?t=170000"));
        assertEquals("index.html", NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/index.html"));
        assertEquals("app.js", NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/app.js?v=3.0.0"));
        assertEquals("source_importer.js", NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/source_importer.js"));
        assertEquals("local_engine.js", NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/local_engine.js"));
        assertEquals("seed_data.js", NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/seed_data.js"));
        assertNull(NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/apk-version.json?t=1"));
        assertNull(NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/web-version.json?t=1"));
        assertNull(NativeHttpPolicy.resolveBundledAssetPath("https://kouyibaba.github.io/novahub-web/apk/novahub-latest.apk"));
        assertNull(NativeHttpPolicy.resolveBundledAssetPath("https://example.com/novahub-web/app.js"));
    }

    @Test
    public void countsMaximumValidEpisodesAcrossMacCmsPlayGroups() {
        String sample = "第01集$https://cdn.a.com/1.m3u8#第02集$https://cdn.a.com/2.m3u8"
                + "$$$第01集$https://cdn.b.com/1.m3u8#第02集$https://cdn.b.com/2.m3u8#第03集$https://cdn.b.com/3.m3u8#预告$invalid";
        assertEquals(3, NativeHttpPolicy.countEpisodes(sample));
        assertEquals(0, NativeHttpPolicy.countEpisodes(""));
        assertEquals(0, NativeHttpPolicy.countEpisodes(null));
    }

    @Test public void privateRedirectsStayOnTheSameHttpsOrigin() {
        String source = "https://example.org/drive";
        assertTrue(NativeHttpPolicy.allowRedirect(source, "https://example.org:443/drive/", true));
        assertFalse(NativeHttpPolicy.allowRedirect(source, "https://other.example.org/drive", true));
        assertFalse(NativeHttpPolicy.allowRedirect(source, "http://example.org/drive", true));
        assertFalse(NativeHttpPolicy.allowRedirect(source, "https://example.org:8080/drive", true));
    }
}
