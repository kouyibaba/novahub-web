package com.novahub.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class DoubanPosterTest {
    @Test public void onlyOfficialPosterPathsAreHandled() {
        String url = "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p513344864.jpg";
        assertTrue(DoubanPoster.accepts(url));
        assertTrue(DoubanPoster.accepts(url.replace("img9", "img").replace("s_ratio", "m_ratio")));
        assertFalse(DoubanPoster.accepts(url.replace("https:", "http:")));
        assertFalse(DoubanPoster.accepts(url.replace(".com/", ".com.example.org/")));
        assertFalse(DoubanPoster.accepts(url.replace("img9", "other")));
        assertFalse(DoubanPoster.accepts(url + "?next=other"));
        assertFalse(DoubanPoster.accepts(url.replace("s_ratio_poster", "..")));
    }

    @Test public void ignoresWebPagesReturnedWithSuccessfulHttpStatus() {
        assertNull(DoubanPoster.imageType("<script>placeholder</script>".getBytes()));
        assertNull(DoubanPoster.imageType(new byte[0]));
        assertEquals("image/webp", DoubanPoster.imageType("RIFF1234WEBP".getBytes()));
        byte[] jpeg = new byte[12];
        jpeg[0] = jpeg[2] = (byte)255;
        jpeg[1] = (byte)216;
        assertEquals("image/jpeg", DoubanPoster.imageType(jpeg));
    }
}
