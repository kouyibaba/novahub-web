package com.novahub.app;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;
import org.junit.Test;
import static org.junit.Assert.*;

public class DlnaProtocolTest {

    @Test
    public void resolvesColonRelativeControlUrlAndIgnoresLoopbackUrlBase() {
        String loc = "http://192.168.1.55:49152/description.xml";
        // Cling / 乐播常见带冒号无前导斜杠 controlURL，且 URLBase 无末尾斜杠
        assertEquals(
                "http://192.168.1.55:49152/upnp/_urn:schemas-upnp-org:service:AVTransport_control",
                DlnaProtocol.resolveControlUrl(loc, "http://192.168.1.55:49152/upnp", "_urn:schemas-upnp-org:service:AVTransport_control")
        );
        // 固件写死 127.0.0.1 或异网段 URLBase 时回退到真实 SSDP location 地址
        assertEquals(
                "http://192.168.1.55:49152/MediaRenderer/AVTransport/Control",
                DlnaProtocol.resolveControlUrl(loc, "http://127.0.0.1:49152/", "/MediaRenderer/AVTransport/Control")
        );
        assertEquals(
                "http://192.168.1.55:49152/MediaRenderer/AVTransport/Control",
                DlnaProtocol.resolveControlUrl(loc, "http://10.0.0.1:9000/", "/MediaRenderer/AVTransport/Control")
        );
        // 同网段合法自定义端口 URLBase 予以保留
        assertEquals(
                "http://192.168.1.55:52323/ctl/AVTransport",
                DlnaProtocol.resolveControlUrl(loc, "http://192.168.1.55:52323", "ctl/AVTransport")
        );
    }

    @Test
    public void parsesEmbeddedMediaRendererFromCompositeDeviceXml() {
        String xml = "\uFEFF<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
                + "<root xmlns=\"urn:schemas-upnp-org:device-1-0\">"
                + "  <URLBase>http://127.0.0.1:1900</URLBase>"
                + "  <device>"
                + "    <deviceType>urn:schemas-upnp-org:device:Basic:1</deviceType>"
                + "    <friendlyName>客厅网关壳</friendlyName>"
                + "    <UDN>uuid:root-shell</UDN>"
                + "    <deviceList>"
                + "      <device>"
                + "        <deviceType>urn:schemas-upnp-org:device:MediaRenderer:2</deviceType>"
                + "        <friendlyName>小米电视大师 77</friendlyName>"
                + "        <UDN>uuid:xiaomi-tv-77</UDN>"
                + "        <serviceList>"
                + "          <service>"
                + "            <serviceType>urn:schemas-upnp-org:service:RenderingControl:2</serviceType>"
                + "            <controlURL>/rc/ctl</controlURL>"
                + "          </service>"
                + "          <service>"
                + "            <serviceType>urn:schemas-upnp-org:service:AVTransport:2</serviceType>"
                + "            <controlURL>_urn:schemas-upnp-org:service:AVTransport_control</controlURL>"
                + "          </service>"
                + "        </serviceList>"
                + "      </device>"
                + "    </deviceList>"
                + "  </device>"
                + "</root>";

        DlnaProtocol.DeviceInfo dev = DlnaProtocol.parseDeviceXml(xml, "http://192.168.31.88:49152/desc/device.xml");
        assertNotNull(dev);
        assertEquals("uuid:xiaomi-tv-77", dev.udn);
        assertEquals("小米电视大师 77", dev.name);
        assertEquals("192.168.31.88", dev.host);
        assertEquals("urn:schemas-upnp-org:service:AVTransport:2", dev.serviceType);
        assertEquals("http://192.168.31.88:49152/desc/_urn:schemas-upnp-org:service:AVTransport_control", dev.controlUrl);
    }

    @Test
    public void parsesSoapFaultAndTransportStateAndBuildsDidlCandidates() {
        String faultXml = "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\">"
                + "<s:Body><s:Fault><detail>"
                + "<UPnPError xmlns=\"urn:schemas-upnp-org:control-1-0\">"
                + "<errorCode>714</errorCode><errorDescription>Illegal MIME-type</errorDescription>"
                + "</UPnPError></detail></s:Fault></s:Body></s:Envelope>";
        DlnaProtocol.SoapException ex = DlnaProtocol.parseSoapFault(500, faultXml);
        assertEquals(500, ex.httpCode);
        assertEquals(714, ex.upnpErrorCode);
        assertTrue(ex.getMessage().contains("714"));

        String stateXml = "<u:GetTransportInfoResponse xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\">"
                + "<CurrentTransportState>PLAYING</CurrentTransportState>"
                + "</u:GetTransportInfoResponse>";
        assertEquals("PLAYING", DlnaProtocol.parseTransportState(stateXml));

        List<String> didls = DlnaProtocol.buildDidlCandidates("http://192.168.1.2:38080/dlna/t/r1/index.m3u8?a=1&b=2", "庆余年 & <第1集>");
        assertEquals(3, didls.size());
        assertTrue(didls.get(0).contains("application/vnd.apple.mpegurl"));
        assertTrue(didls.get(0).contains("DLNA.ORG_OP=01"));
        assertTrue(didls.get(0).contains("庆余年 &amp; &lt;第1集&gt;"));
        assertTrue(didls.get(1).contains("application/x-mpegURL"));
        assertEquals("", didls.get(2));
    }

    @Test
    public void rewritesHlsPlaylistSegmentsAndEncryptionKeys() {
        String m3u8 = "#EXTM3U\n"
                + "#EXT-X-VERSION:3\n"
                + "#EXT-X-KEY:METHOD=AES-128,URI=\"keys/enc.key\",IV=0x1234\n"
                + "#EXTINF:6.000,\n"
                + "seg001.ts?token=abc\n"
                + "#EXTINF:6.000,\n"
                + "/abs/seg002.ts\n";
        String rewritten = DlnaStreamProxy.rewriteHlsPlaylist(
                m3u8,
                "https://cdn.example.com/vod/2026/index.m3u8",
                absUrl -> "http://192.168.1.10:9999/p?u=" + absUrl
        );
        assertTrue(rewritten.contains("URI=\"http://192.168.1.10:9999/p?u=https://cdn.example.com/vod/2026/keys/enc.key\""));
        assertTrue(rewritten.contains("http://192.168.1.10:9999/p?u=https://cdn.example.com/vod/2026/seg001.ts?token=abc"));
        assertTrue(rewritten.contains("http://192.168.1.10:9999/p?u=https://cdn.example.com/abs/seg002.ts"));
    }

    @Test
    public void proxyRejectsLoopbackSsrfAndRevokesClearedSessions() throws Exception {
        DlnaStreamProxy proxy = new DlnaStreamProxy();
        try {
            assertNull(proxy.registerStream("192.168.1.10", "http://127.0.0.1:8080/secret.m3u8"));
            assertNull(proxy.registerStream("192.168.1.10", "http://localhost/index.m3u8"));

            // 启动绑定局域网地址或非 127 的测试无法在无网卡环境保证公网 IP，验证合法 URL 会生成会话且 clearSession 立即返回 404
            String proxyUrl = proxy.registerStream("127.0.0.1", "https://example.com/vod/index.m3u8");
            assertNotNull(proxyUrl);
            assertTrue(proxyUrl.endsWith("/index.m3u8"));

            proxy.clearSession();
            HttpURLConnection conn = (HttpURLConnection) new URL(proxyUrl).openConnection();
            conn.setRequestMethod("HEAD");
            assertEquals(404, conn.getResponseCode());
            conn.disconnect();
        } finally {
            proxy.shutdown();
        }
    }
}
