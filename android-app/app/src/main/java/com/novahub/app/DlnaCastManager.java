package com.novahub.app;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 零第三方依赖 DLNA/UPnP 投屏管理器：
 * 1. 使用 SSDP UDP 组播扫描局域网支持 AVTransport 的电视/盒子，并发拉取设备描述 XML；
 * 2. 通过 DlnaStreamProxy 将远程 HTTPS / 重定向 m3u8 映射为同网段局域网纯 HTTP 流，兼容各类老旧电视；
 * 3. 通过标准 SOAP Action（SetAVTransportURI / Play / Pause / Seek / Stop / GetTransportInfo）实现推流与遥控。
 */
public class DlnaCastManager {
    private static final String TAG = "NovaDlna";
    private static final String SSDP_HOST = "239.255.255.250";
    private static final int SSDP_PORT = 1900;
    private static final Pattern LOCATION_PAT = Pattern.compile("(?im)^LOCATION:\\s*(.+?)\\s*$");

    public interface DeviceCallback {
        void onResult(JSONArray devices, String error);
    }

    public interface ActionCallback {
        void onDone(boolean ok, String message);
    }

    public static final class Device {
        final String udn;
        final String name;
        final String host;
        final String location;
        final String controlUrl;
        final String serviceType;

        Device(DlnaProtocol.DeviceInfo info) {
            this.udn = info.udn;
            this.name = info.name;
            this.host = info.host;
            this.location = info.location;
            this.controlUrl = info.controlUrl;
            this.serviceType = info.serviceType;
        }

        JSONObject toJson() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("udn", udn);
                obj.put("name", name);
                obj.put("host", host);
                obj.put("location", location);
            } catch (Throwable ignored) {}
            return obj;
        }
    }

    private final Context appContext;
    private final ExecutorService scanExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "NovaDlna-scan");
        t.setDaemon(true);
        return t;
    });
    private final ExecutorService descPool = Executors.newFixedThreadPool(6, r -> {
        Thread t = new Thread(r, "NovaDlna-desc");
        t.setDaemon(true);
        return t;
    });
    private final ExecutorService controlExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "NovaDlna-ctrl");
        t.setDaemon(true);
        return t;
    });
    private final DlnaStreamProxy streamProxy = new DlnaStreamProxy();
    private final Map<String, Device> devices = new LinkedHashMap<>();
    private final AtomicLong castGeneration = new AtomicLong(0L);
    private volatile Device activeDevice;

    public DlnaCastManager(Context context) {
        this.appContext = context.getApplicationContext();
    }

    /** 异步扫描局域网 DLNA 投屏设备（独立扫描线程 + 并发拉取设备描述，不阻塞投屏控制）。 */
    public void scanDevices(DeviceCallback callback) {
        scanExecutor.execute(() -> {
            WifiManager.MulticastLock mLock = null;
            List<Device> found = new ArrayList<>();
            String err = null;
            try {
                WifiManager wm = (WifiManager) appContext.getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    mLock = wm.createMulticastLock("NovaHubDlnaLock");
                    mLock.setReferenceCounted(false);
                    mLock.acquire();
                }

                Set<String> locations = discoverLocations();
                if (!locations.isEmpty()) {
                    List<Callable<Device>> tasks = new ArrayList<>(locations.size());
                    for (String loc : locations) {
                        tasks.add(() -> fetchDeviceDescription(loc));
                    }
                    List<Future<Device>> futures = descPool.invokeAll(tasks, 3500, TimeUnit.MILLISECONDS);
                    Set<String> seenUdns = new LinkedHashSet<>();
                    for (Future<Device> f : futures) {
                        if (f.isCancelled()) continue;
                        try {
                            Device dev = f.get(100, TimeUnit.MILLISECONDS);
                            if (dev != null && seenUdns.add(dev.udn)) {
                                found.add(dev);
                            }
                        } catch (Throwable ignored) {}
                    }
                }
                synchronized (this) {
                    devices.clear();
                    for (Device d : found) {
                        devices.put(d.udn, d);
                    }
                    if (activeDevice != null && !devices.containsKey(activeDevice.udn)) {
                        devices.put(activeDevice.udn, activeDevice);
                    }
                }
            } catch (Throwable e) {
                Log.w(TAG, "DLNA scan failed", e);
                err = e.getMessage() != null ? e.getMessage() : "扫描失败";
            } finally {
                if (mLock != null) {
                    try {
                        if (mLock.isHeld()) mLock.release();
                    } catch (Throwable ignored) {}
                }
            }

            JSONArray arr = new JSONArray();
            for (Device d : found) {
                arr.put(d.toJson());
            }
            if (callback != null) {
                callback.onResult(arr, err);
            }
        });
    }

    /** 将指定媒体直链推送至选定 DLNA 设备并启动播放（支持自动代理 HTTPS m3u8 与就绪后自动续播跳转）。 */
    public void castUrl(String udn, String mediaUrl, String title, int startPositionSec, ActionCallback callback) {
        final long gen = castGeneration.incrementAndGet();
        controlExecutor.execute(() -> {
            if (mediaUrl == null || (!mediaUrl.startsWith("http://") && !mediaUrl.startsWith("https://"))) {
                if (callback != null) callback.onDone(false, "无效的媒体地址");
                return;
            }
            Device dev;
            synchronized (this) {
                dev = devices.get(udn);
            }
            if (dev == null) {
                if (callback != null) callback.onDone(false, "设备已失效，请重新扫描");
                return;
            }

            String cleanUrl = mediaUrl.trim();
            String safeTitle = (title == null || title.trim().isEmpty()) ? "NovaHub 视频" : title.trim();

            // 准备候选推送 URL：优先使用本机局域网纯 HTTP 流媒体代理（解决电视不支持 HTTPS/TLS/重定向问题），原始直链兜底
            List<String> candidateUrls = new ArrayList<>(2);
            String localIp = DlnaProtocol.findBestLocalIpv4ForTarget(dev.host);
            if (localIp != null && !localIp.isEmpty()) {
                String proxyUrl = streamProxy.registerStream(localIp, cleanUrl);
                if (proxyUrl != null && !proxyUrl.isEmpty()) {
                    candidateUrls.add(proxyUrl);
                }
            }
            if (!candidateUrls.contains(cleanUrl)) {
                candidateUrls.add(cleanUrl);
            }

            try {
                // 部分电视需要先 Stop 释放上一个流媒体会话
                try {
                    sendSoap(dev, "Stop",
                            "<u:Stop xmlns:u=\"" + DlnaProtocol.xmlEscape(dev.serviceType) + "\"><InstanceID>0</InstanceID></u:Stop>");
                    Thread.sleep(90L);
                } catch (Throwable ignored) {}

                Throwable lastSetUriErr = null;
                boolean uriAccepted = false;
                for (String targetUri : candidateUrls) {
                    if (gen != castGeneration.get()) return;
                    try {
                        setTransportUriWithFallback(dev, targetUri, safeTitle);
                        uriAccepted = true;
                        break;
                    } catch (Throwable err) {
                        lastSetUriErr = err;
                        Log.w(TAG, "SetAVTransportURI failed for " + targetUri, err);
                    }
                }
                if (!uriAccepted) {
                    throw (lastSetUriErr != null ? lastSetUriErr : new IllegalStateException("电视拒绝接收视频地址"));
                }

                startPlaybackWithRetry(dev, gen);
                activeDevice = dev;
                if (callback != null) callback.onDone(true, "已推送至 " + dev.name);

                // 若存在大于 3 秒的续播进度，等待电视进入 PLAYING 状态后再精准发送 Seek，避免缓冲态抢跑卡死
                if (startPositionSec > 3 && gen == castGeneration.get()) {
                    scheduleResumeSeekWhenPlaying(dev, startPositionSec, gen);
                }
            } catch (Throwable e) {
                Log.w(TAG, "DLNA cast failed", e);
                if (callback != null) {
                    String reason = e.getMessage() != null ? e.getMessage() : "设备拒绝连接";
                    callback.onDone(false, "投屏失败：" + reason);
                }
            }
        });
    }

    private void setTransportUriWithFallback(Device dev, String targetUri, String title) throws Exception {
        List<String> didlCandidates = DlnaProtocol.buildDidlCandidates(targetUri, title);
        Exception lastErr = null;
        for (String metadata : didlCandidates) {
            try {
                String body = DlnaProtocol.buildSetUriBody(dev.serviceType, targetUri, metadata);
                sendSoap(dev, "SetAVTransportURI", body);
                return;
            } catch (Exception err) {
                lastErr = err;
                Log.w(TAG, "SetAVTransportURI retry next metadata (" + (metadata.isEmpty() ? "empty" : "didl") + ")", err);
            }
        }
        if (lastErr != null) throw lastErr;
    }

    private void startPlaybackWithRetry(Device dev, long gen) throws Exception {
        String playBody = "<u:Play xmlns:u=\"" + DlnaProtocol.xmlEscape(dev.serviceType) + "\">"
                + "<InstanceID>0</InstanceID><Speed>1</Speed></u:Play>";
        Exception lastErr = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            if (gen != castGeneration.get()) return;
            if (attempt > 0) {
                Thread.sleep(350L);
                String state = queryTransportStateQuietly(dev);
                if ("PLAYING".equals(state) || "TRANSITIONING".equals(state)) {
                    return;
                }
            }
            try {
                sendSoap(dev, "Play", playBody);
                return;
            } catch (Exception e) {
                lastErr = e;
                // 部分电视在 SetAVTransportURI 后已自动进入 PLAYING/TRANSITIONING，此时发 Play 会报 701
                String state = queryTransportStateQuietly(dev);
                if ("PLAYING".equals(state) || "TRANSITIONING".equals(state)) {
                    return;
                }
            }
        }
        if (lastErr != null) throw lastErr;
    }

    private void scheduleResumeSeekWhenPlaying(Device dev, int targetSec, long gen) {
        for (int i = 0; i < 10; i++) {
            if (gen != castGeneration.get() || activeDevice != dev) return;
            try {
                Thread.sleep(450L);
            } catch (InterruptedException e) {
                return;
            }
            if (gen != castGeneration.get() || activeDevice != dev) return;
            String state = queryTransportStateQuietly(dev);
            if ("PLAYING".equals(state) || i == 5) {
                try {
                    sendSeekSoap(dev, targetSec);
                    return;
                } catch (Throwable ignored) {
                    // 若刚进入 PLAYING 尚未解析完总时长，继续等下一轮重试一次
                }
            }
        }
    }

    private String queryTransportStateQuietly(Device dev) {
        try {
            String body = "<u:GetTransportInfo xmlns:u=\"" + DlnaProtocol.xmlEscape(dev.serviceType) + "\">"
                    + "<InstanceID>0</InstanceID></u:GetTransportInfo>";
            String resp = sendSoap(dev, "GetTransportInfo", body);
            return DlnaProtocol.parseTransportState(resp);
        } catch (Throwable e) {
            return "";
        }
    }

    private void sendSeekSoap(Device dev, int sec) throws Exception {
        String target = DlnaProtocol.formatHms(sec);
        try {
            sendSoap(dev, "Seek",
                    "<u:Seek xmlns:u=\"" + DlnaProtocol.xmlEscape(dev.serviceType) + "\">"
                            + "<InstanceID>0</InstanceID>"
                            + "<Unit>REL_TIME</Unit>"
                            + "<Target>" + target + "</Target>"
                            + "</u:Seek>");
        } catch (DlnaProtocol.SoapException se) {
            if (se.upnpErrorCode == 710 || se.upnpErrorCode == 711) {
                sendSoap(dev, "Seek",
                        "<u:Seek xmlns:u=\"" + DlnaProtocol.xmlEscape(dev.serviceType) + "\">"
                                + "<InstanceID>0</InstanceID>"
                                + "<Unit>ABS_TIME</Unit>"
                                + "<Target>" + target + "</Target>"
                                + "</u:Seek>");
            } else {
                throw se;
            }
        }
    }

    /** 控制当前正在投屏的 DLNA 设备（play / pause / stop / seek）。 */
    public void control(String action, String value, ActionCallback callback) {
        final String act = action == null ? "" : action.trim().toLowerCase(Locale.US);
        if ("stop".equals(act)) {
            castGeneration.incrementAndGet();
        }
        controlExecutor.execute(() -> {
            Device dev = activeDevice;
            if (dev == null) {
                if ("stop".equals(act)) {
                    streamProxy.clearSession();
                    if (callback != null) callback.onDone(true, "");
                    return;
                }
                if (callback != null) callback.onDone(false, "当前未连接 DLNA 设备");
                return;
            }
            try {
                String svc = DlnaProtocol.xmlEscape(dev.serviceType);
                if ("play".equals(act)) {
                    sendSoap(dev, "Play",
                            "<u:Play xmlns:u=\"" + svc + "\"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play>");
                    if (callback != null) callback.onDone(true, "已继续播放");
                } else if ("pause".equals(act)) {
                    sendSoap(dev, "Pause",
                            "<u:Pause xmlns:u=\"" + svc + "\"><InstanceID>0</InstanceID></u:Pause>");
                    if (callback != null) callback.onDone(true, "已暂停");
                } else if ("stop".equals(act)) {
                    activeDevice = null;
                    try {
                        sendSoap(dev, "Stop",
                                "<u:Stop xmlns:u=\"" + svc + "\"><InstanceID>0</InstanceID></u:Stop>");
                    } finally {
                        streamProxy.clearSession();
                    }
                    if (callback != null) callback.onDone(true, "已停止 DLNA 投屏");
                } else if ("seek".equals(act)) {
                    int sec = 0;
                    try { sec = Math.max(0, (int) Math.round(Double.parseDouble(value))); } catch (Throwable ignored) {}
                    sendSeekSoap(dev, sec);
                    if (callback != null) callback.onDone(true, "已跳转至 " + DlnaProtocol.formatHms(sec));
                } else {
                    if (callback != null) callback.onDone(false, "不支持的遥控操作");
                }
            } catch (Throwable e) {
                Log.w(TAG, "DLNA control failed", e);
                if (callback != null) {
                    callback.onDone(false, "遥控指令失败" + (e.getMessage() != null ? "：" + e.getMessage() : ""));
                }
            }
        });
    }

    public void shutdown() {
        castGeneration.incrementAndGet();
        streamProxy.shutdown();
        scanExecutor.shutdownNow();
        descPool.shutdownNow();
        controlExecutor.shutdownNow();
    }

    private Set<String> discoverLocations() throws Exception {
        Set<String> locations = Collections.synchronizedSet(new LinkedHashSet<>());
        MulticastSocket socket = null;
        try {
            socket = new MulticastSocket(null);
            socket.setReuseAddress(true);
            socket.bind(new InetSocketAddress(0));
            socket.setSoTimeout(400);
            socket.setTimeToLive(4);
            InetAddress group = InetAddress.getByName(SSDP_HOST);

            List<InetAddress> localIpv4s = new ArrayList<>();
            try {
                Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
                while (ifaces != null && ifaces.hasMoreElements()) {
                    NetworkInterface ni = ifaces.nextElement();
                    if (!ni.isUp() || ni.isLoopback() || ni.isPointToPoint()) continue;
                    if (DlnaProtocol.isVirtualOrCellularInterface(ni.getName())) continue;
                    Enumeration<InetAddress> addrs = ni.getInetAddresses();
                    while (addrs.hasMoreElements()) {
                        InetAddress addr = addrs.nextElement();
                        if (addr instanceof Inet4Address && addr.isSiteLocalAddress()) {
                            localIpv4s.add(addr);
                        }
                    }
                }
            } catch (Throwable ignored) {}

            String[] searchTargets = new String[] {
                    DlnaProtocol.DEFAULT_AVT_SERVICE,
                    "urn:schemas-upnp-org:device:MediaRenderer:1",
                    "upnp:rootdevice",
                    "ssdp:all"
            };
            for (int round = 0; round < 2; round++) {
                for (String st : searchTargets) {
                    String msg = "M-SEARCH * HTTP/1.1\r\n"
                            + "HOST: 239.255.255.250:1900\r\n"
                            + "MAN: \"ssdp:discover\"\r\n"
                            + "MX: 2\r\n"
                            + "ST: " + st + "\r\n"
                            + "USER-AGENT: Linux/3.10 UPnP/1.1 NovaHub/3.2\r\n\r\n";
                    byte[] data = msg.getBytes(StandardCharsets.UTF_8);
                    if (localIpv4s.isEmpty()) {
                        socket.send(new DatagramPacket(data, data.length, group, SSDP_PORT));
                    } else {
                        for (InetAddress ifaceAddr : localIpv4s) {
                            try {
                                socket.setInterface(ifaceAddr);
                                socket.send(new DatagramPacket(data, data.length, group, SSDP_PORT));
                            } catch (Throwable ignored) {}
                        }
                    }
                }
            }

            long deadline = System.currentTimeMillis() + 2400L;
            byte[] buf = new byte[4096];
            while (System.currentTimeMillis() < deadline) {
                try {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    socket.receive(pkt);
                    String resp = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                    Matcher m = LOCATION_PAT.matcher(resp);
                    if (m.find()) {
                        String loc = m.group(1).trim();
                        if (loc.startsWith("http://") || loc.startsWith("https://")) {
                            locations.add(loc);
                        }
                    }
                } catch (java.net.SocketTimeoutException ignored) {
                    // 等待时间窗口内的后续 SSDP 响应
                }
            }
        } finally {
            if (socket != null) {
                try { socket.close(); } catch (Throwable ignored) {}
            }
        }
        return locations;
    }

    private Device fetchDeviceDescription(String location) {
        try {
            String xml = httpGetText(location, 2400);
            DlnaProtocol.DeviceInfo info = DlnaProtocol.parseDeviceXml(xml, location);
            return info != null ? new Device(info) : null;
        } catch (Throwable e) {
            Log.d(TAG, "Ignore non-AVTransport device " + location);
            return null;
        }
    }

    private static String httpGetText(String urlStr, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        conn.setRequestMethod("GET");
        conn.setRequestProperty("Connection", "close");
        conn.setRequestProperty("User-Agent", "Linux/3.10 UPnP/1.1 NovaHub/3.2");
        try {
            if (conn.getResponseCode() >= 400) return "";
            return readBoundedUtf8(conn.getInputStream(), 262144);
        } finally {
            conn.disconnect();
        }
    }

    private static String sendSoap(Device dev, String action, String bodyXml) throws Exception {
        String envelope = DlnaProtocol.buildSoapEnvelope(bodyXml);
        byte[] payload = envelope.getBytes(StandardCharsets.UTF_8);
        HttpURLConnection conn = (HttpURLConnection) new URL(dev.controlUrl).openConnection();
        conn.setConnectTimeout(5000);
        conn.setReadTimeout(6000);
        conn.setUseCaches(false);
        conn.setDoInput(true);
        conn.setDoOutput(true);
        conn.setFixedLengthStreamingMode(payload.length);
        conn.setRequestMethod("POST");
        conn.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
        conn.setRequestProperty("SOAPAction", "\"" + dev.serviceType + "#" + action + "\"");
        conn.setRequestProperty("User-Agent", "Linux/3.10 UPnP/1.1 NovaHub/3.2");
        conn.setRequestProperty("Connection", "close");
        try {
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
                os.flush();
            }
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                return readBoundedUtf8(conn.getInputStream(), 131072);
            }
            String errXml = "";
            try {
                errXml = readBoundedUtf8(conn.getErrorStream(), 65536);
            } catch (Throwable ignored) {}
            throw DlnaProtocol.parseSoapFault(code, errXml);
        } finally {
            conn.disconnect();
        }
    }

    private static String readBoundedUtf8(InputStream in, int maxBytes) throws Exception {
        if (in == null) return "";
        try (InputStream stream = in;
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            int total = 0;
            while ((n = stream.read(buf)) > 0) {
                total += n;
                if (total > maxBytes) break;
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }
}
