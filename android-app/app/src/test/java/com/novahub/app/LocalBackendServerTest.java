package com.novahub.app;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import static org.junit.Assert.*;

/**
 * 本机轻量后台服务 LocalBackendServer 单元测试：
 * 验证启动健康检查、CORS 跨域头透传、Range 断点透传以及 SSRF/未授权令牌拦截。
 */
public class LocalBackendServerTest {

    @Test
    public void startsLoopbackHealthEndpointAndRejectsInvalidTokens() throws Exception {
        LocalBackendServer srv = new LocalBackendServer();
        try {
            String base = srv.ensureStarted();
            assertTrue(base.startsWith("http://127.0.0.1:"));
            assertTrue(base.contains("/local/"));

            HttpURLConnection conn = (HttpURLConnection) new URL(base + "/health").openConnection();
            assertEquals(200, conn.getResponseCode());
            assertEquals("*", conn.getHeaderField("Access-Control-Allow-Origin"));
            String body = readUtf8(conn.getInputStream());
            assertTrue(body.contains("\"ok\":true"));
            assertTrue(body.contains("\"service\":\"novahub-local\""));

            // 非法令牌必须返回 403
            String badBase = base.replaceFirst("/local/[^/]+$", "/local/invalidtoken");
            HttpURLConnection badConn = (HttpURLConnection) new URL(badBase + "/health").openConnection();
            assertEquals(403, badConn.getResponseCode());

            // 默认策略必须拦截本机回环与元数据 SSRF 目标
            assertEquals("", srv.registerMediaUrl("http://127.0.0.1:8080/secret.mp3"));
            assertEquals("", srv.registerMediaUrl("http://169.254.169.254/latest/meta-data"));
            assertEquals("", srv.registerMediaUrl("file:///etc/passwd"));
        } finally {
            srv.shutdown();
        }
    }

    @Test
    public void proxiesAudioStreamWithCorsAndRangeHeaders() throws Exception {
        try (ServerSocket upstream = new ServerSocket(0, 8, InetAddress.getLoopbackAddress())) {
            Thread mockThread = new Thread(() -> {
                try (Socket client = upstream.accept()) {
                    InputStream in = client.getInputStream();
                    byte[] reqBuf = new byte[1024];
                    int read = in.read(reqBuf);
                    String req = read > 0 ? new String(reqBuf, 0, read, StandardCharsets.US_ASCII) : "";
                    byte[] payload = "ID3-MOCK-AUDIO-DATA".getBytes(StandardCharsets.US_ASCII);
                    String status = req.contains("Range: bytes=0-9") ? "206 Partial Content" : "200 OK";
                    String extra = req.contains("Range: bytes=0-9") ? "Content-Range: bytes 0-9/19\r\n" : "";
                    byte[] outBytes = req.contains("Range: bytes=0-9")
                            ? "ID3-MOCK-A".getBytes(StandardCharsets.US_ASCII)
                            : payload;
                    String hdr = "HTTP/1.1 " + status + "\r\n"
                            + "Content-Type: audio/mpeg\r\n"
                            + "Content-Length: " + outBytes.length + "\r\n"
                            + extra
                            + "Accept-Ranges: bytes\r\n"
                            + "Connection: close\r\n\r\n";
                    OutputStream out = client.getOutputStream();
                    out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                    out.write(outBytes);
                    out.flush();
                } catch (Exception ignored) {}
            });
            mockThread.setDaemon(true);
            mockThread.start();

            LocalBackendServer srv = new LocalBackendServer(u -> u != null && u.startsWith("http://127.0.0.1:"));
            try {
                String upstreamUrl = "http://127.0.0.1:" + upstream.getLocalPort() + "/song.flac?token=1";
                String proxied = srv.registerMediaUrl(upstreamUrl);
                assertTrue(proxied.startsWith(LocalBackendServer.SAME_ORIGIN_PREFIX));
                assertTrue(proxied.endsWith("/track.flac"));

                java.util.Map<String, String> reqHeaders = new java.util.HashMap<>();
                reqHeaders.put("Range", "bytes=0-9");
                LocalBackendServer.InterceptedMedia media = srv.openInterceptedMedia(proxied, "GET", reqHeaders);
                assertNotNull(media);
                assertEquals(206, media.statusCode);
                assertEquals("*", media.headers.get("Access-Control-Allow-Origin"));
                assertEquals("bytes 0-9/19", media.headers.get("Content-Range"));
                assertEquals("ID3-MOCK-A", readUtf8(media.stream));
                media.stream.close();
            } finally {
                srv.shutdown();
            }
        }
    }

    private static String readUtf8(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[1024];
        int n;
        while ((n = in.read(buf)) >= 0) {
            if (n > 0) out.write(buf, 0, n);
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }
}
