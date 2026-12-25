package com.novahub.app;

import java.io.StringReader;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;

/**
 * 纯 Java DLNA/UPnP 协议解析与报文构建工具（无 Android SDK 依赖，可直接进行单元测试）：
 * 1. 兼容非标 URLBase 与含冒号相对路径（如 _urn:schemas-upnp-org:...）的 controlURL 规范化；
 * 2. 兼容复合根设备与嵌套子设备（MediaRenderer）的设备描述 XML 解析；
 * 3. SOAP 信封构建、GetTransportInfo 状态解析及 HTTP 500 SOAP Fault 错误码提取；
 * 4. 多级兼容 DIDL-Lite 元数据生成与同网段局域网 IPv4 匹配。
 */
public final class DlnaProtocol {
    public static final String DEFAULT_AVT_SERVICE = "urn:schemas-upnp-org:service:AVTransport:1";
    private static final String DLNA_STREAM_FLAGS =
            "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000";

    private static final Pattern ERROR_CODE_PAT =
            Pattern.compile("<(?:\\w+:)?errorCode>\\s*(\\d+)\\s*</(?:\\w+:)?errorCode>", Pattern.CASE_INSENSITIVE);
    private static final Pattern ERROR_DESC_PAT =
            Pattern.compile("<(?:\\w+:)?errorDescription>\\s*([^<]*?)\\s*</(?:\\w+:)?errorDescription>", Pattern.CASE_INSENSITIVE);
    private static final Pattern TRANSPORT_STATE_PAT =
            Pattern.compile("<(?:\\w+:)?CurrentTransportState>\\s*([^<]+?)\\s*</(?:\\w+:)?CurrentTransportState>", Pattern.CASE_INSENSITIVE);

    private DlnaProtocol() {}

    /** 解析后的 UPnP AVTransport 设备信息 */
    public static final class DeviceInfo {
        public final String udn;
        public final String name;
        public final String host;
        public final String location;
        public final String controlUrl;
        public final String serviceType;

        public DeviceInfo(String udn, String name, String host, String location, String controlUrl, String serviceType) {
            this.udn = udn;
            this.name = name;
            this.host = host;
            this.location = location;
            this.controlUrl = controlUrl;
            this.serviceType = (serviceType == null || serviceType.isEmpty()) ? DEFAULT_AVT_SERVICE : serviceType;
        }
    }

    /** UPnP SOAP 调用异常（携带 HTTP 状态码与 UPnP 标准错误码） */
    public static final class SoapException extends Exception {
        public final int httpCode;
        public final int upnpErrorCode;
        public final String upnpErrorDescription;

        public SoapException(int httpCode, int upnpErrorCode, String upnpErrorDescription) {
            super(buildMessage(httpCode, upnpErrorCode, upnpErrorDescription));
            this.httpCode = httpCode;
            this.upnpErrorCode = upnpErrorCode;
            this.upnpErrorDescription = upnpErrorDescription != null ? upnpErrorDescription : "";
        }

        private static String buildMessage(int httpCode, int errCode, String desc) {
            if (errCode > 0) {
                String extra = (desc != null && !desc.isEmpty()) ? (" " + desc) : "";
                return "HTTP " + httpCode + " (UPnP " + errCode + extra + ")";
            }
            if (desc != null && !desc.isEmpty()) {
                return "HTTP " + httpCode + " (" + desc + ")";
            }
            return "HTTP " + httpCode;
        }
    }

    /**
     * 解析设备描述 XML，优先绑定实际声明了 AVTransport 服务的子设备（MediaRenderer）。
     */
    public static DeviceInfo parseDeviceXml(String xml, String location) {
        if (xml == null || xml.trim().isEmpty() || location == null || location.trim().isEmpty()) {
            return null;
        }
        try {
            // 清理部分国产电视 XML 前导 BOM 或非法空白字符
            String cleaned = xml.replace("\uFEFF", "").trim();
            int firstLt = cleaned.indexOf('<');
            if (firstLt > 0) cleaned = cleaned.substring(firstLt);

            DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
            dbf.setNamespaceAware(true);
            try { dbf.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true); } catch (Throwable ignored) {}
            try { dbf.setFeature("http://xml.org/sax/features/external-general-entities", false); } catch (Throwable ignored) {}
            try { dbf.setFeature("http://xml.org/sax/features/external-parameter-entities", false); } catch (Throwable ignored) {}
            dbf.setExpandEntityReferences(false);

            DocumentBuilder db = dbf.newDocumentBuilder();
            Document doc = db.parse(new InputSource(new StringReader(cleaned)));
            Element root = doc.getDocumentElement();
            if (root == null) return null;

            String urlBase = firstDirectChildText(root, "URLBase");
            NodeList allServices = root.getElementsByTagName("*");

            Element matchedService = null;
            String matchedServiceType = "";
            String matchedControlUrl = "";

            for (int i = 0; i < allServices.getLength(); i++) {
                Node n = allServices.item(i);
                if (n.getNodeType() != Node.ELEMENT_NODE) continue;
                if (!"service".equalsIgnoreCase(localTagName(n))) continue;
                Element svcEl = (Element) n;
                String sType = firstDirectChildText(svcEl, "serviceType");
                String cUrl = firstDirectChildText(svcEl, "controlURL");
                if (sType.toLowerCase(Locale.US).contains("avtransport") && !cUrl.isEmpty()) {
                    matchedService = svcEl;
                    matchedServiceType = sType;
                    matchedControlUrl = cUrl;
                    break;
                }
            }

            if (matchedService == null) return null;

            // 向上查找拥有该 AVTransport 服务的最近一层 <device> 节点，缺失时回退根 <device>
            String friendlyName = "";
            String udn = "";
            Node parent = matchedService.getParentNode();
            while (parent != null && parent.getNodeType() == Node.ELEMENT_NODE) {
                if ("device".equalsIgnoreCase(localTagName(parent))) {
                    Element devEl = (Element) parent;
                    if (friendlyName.isEmpty()) friendlyName = firstDirectChildText(devEl, "friendlyName");
                    if (udn.isEmpty()) udn = firstDirectChildText(devEl, "UDN");
                }
                parent = parent.getParentNode();
            }

            String absControl = resolveControlUrl(location.trim(), urlBase, matchedControlUrl);
            if (absControl == null || absControl.isEmpty()) return null;

            URL locUrl = new URL(location.trim());
            URL ctrlUrl = new URL(absControl);
            String host = ctrlUrl.getHost() != null && !ctrlUrl.getHost().isEmpty()
                    ? ctrlUrl.getHost() : locUrl.getHost();
            String finalUdn = udn.isEmpty() ? absControl : udn;
            String finalName = friendlyName.isEmpty() ? ("DLNA 设备 (" + host + ")") : friendlyName;
            String normServiceType = normalizeServiceType(matchedServiceType);
            return new DeviceInfo(finalUdn, finalName, host, location.trim(), absControl, normServiceType);
        } catch (Throwable e) {
            return null;
        }
    }

    private static String normalizeServiceType(String raw) {
        if (raw == null) return DEFAULT_AVT_SERVICE;
        String trimmed = raw.trim();
        if (trimmed.toLowerCase(Locale.US).startsWith("urn:") && trimmed.toLowerCase(Locale.US).contains("avtransport")) {
            return trimmed;
        }
        return DEFAULT_AVT_SERVICE;
    }

    /**
     * 规范化解析 AVTransport controlURL：
     * - 修复 URLBase 指向 127.0.0.1 / 0.0.0.0 / 异网段残留地址导致连接被拒的问题；
     * - 修复 URLBase 缺少末尾斜杠时的相对路径拼接；
     * - 修复相对路径首段含冒号（如 _urn:schemas-upnp-org:service:AVTransport_control）被误判为协议的缺陷。
     */
    public static String resolveControlUrl(String location, String urlBase, String rawControlUrl) {
        if (location == null || rawControlUrl == null) return null;
        String loc = location.trim();
        String ctrl = rawControlUrl.trim();
        if (loc.isEmpty() || ctrl.isEmpty()) return null;

        try {
            URL locUrl = new URL(loc);
            String locHost = locUrl.getHost();
            int locPort = locUrl.getPort();

            // 若 controlURL 本身已是 http(s) 绝对地址
            String lowerCtrl = ctrl.toLowerCase(Locale.US);
            if (lowerCtrl.startsWith("http://") || lowerCtrl.startsWith("https://")) {
                URL abs = new URL(ctrl);
                if (isLoopbackOrInvalidHost(abs.getHost()) && !isLoopbackOrInvalidHost(locHost)) {
                    int port = abs.getPort() > 0 ? abs.getPort() : locPort;
                    return rebuildUrlWithHostPort(abs, locUrl.getProtocol(), locHost, port);
                }
                return abs.toString();
            }

            // 确定基准 URL：校验 URLBase 的有效性，避免固件写死 127.0.0.1 或异网段 IP
            URL base = locUrl;
            if (urlBase != null && !urlBase.trim().isEmpty()) {
                try {
                    String ub = urlBase.trim();
                    URL candidate = new URL(ub);
                    String ubHost = candidate.getHost();
                    if (!isLoopbackOrInvalidHost(ubHost) && isSameHostOrSubnet(locHost, ubHost)) {
                        String ubPath = candidate.getPath();
                        if (ubPath == null || ubPath.isEmpty()) {
                            candidate = new URL(candidate.getProtocol(), candidate.getHost(), candidate.getPort(), "/");
                        } else if (!ubPath.endsWith("/")) {
                            candidate = new URL(candidate.getProtocol(), candidate.getHost(), candidate.getPort(), ubPath + "/");
                        }
                        base = candidate;
                    }
                } catch (Throwable ignored) {}
            }

            if (base.getPath() == null || base.getPath().isEmpty()) {
                base = new URL(base.getProtocol(), base.getHost(), base.getPort(), "/");
            }

            // 若相对路径不以 / 开头，且第一个 / 之前含冒号（如 _urn:schemas...），补 ./ 防止被当作 scheme
            String safeRel = ctrl;
            if (!safeRel.startsWith("/")) {
                int slashIdx = safeRel.indexOf('/');
                int colonIdx = safeRel.indexOf(':');
                if (colonIdx >= 0 && (slashIdx < 0 || colonIdx < slashIdx)) {
                    safeRel = "./" + safeRel;
                }
            }

            return new URL(base, safeRel).toString();
        } catch (Throwable e) {
            return null;
        }
    }

    private static boolean isLoopbackOrInvalidHost(String host) {
        if (host == null) return true;
        String h = host.trim().toLowerCase(Locale.US);
        return h.isEmpty() || "localhost".equals(h) || "0.0.0.0".equals(h)
                || h.startsWith("127.") || "::1".equals(h) || "[::1]".equals(h);
    }

    private static boolean isSameHostOrSubnet(String hostA, String hostB) {
        if (hostA == null || hostB == null) return false;
        if (hostA.equalsIgnoreCase(hostB)) return true;
        int[] a = parseIpv4Octets(hostA);
        int[] b = parseIpv4Octets(hostB);
        if (a != null && b != null) {
            return a[0] == b[0] && a[1] == b[1] && a[2] == b[2];
        }
        return false;
    }

    static int[] parseIpv4Octets(String ip) {
        if (ip == null) return null;
        String[] parts = ip.trim().split("\\.");
        if (parts.length != 4) return null;
        int[] out = new int[4];
        for (int i = 0; i < 4; i++) {
            try {
                if (parts[i].isEmpty() || parts[i].length() > 3) return null;
                int v = Integer.parseInt(parts[i]);
                if (v < 0 || v > 255) return null;
                out[i] = v;
            } catch (NumberFormatException e) {
                return null;
            }
        }
        return out;
    }

    private static String rebuildUrlWithHostPort(URL orig, String scheme, String host, int port) throws Exception {
        String file = orig.getFile() != null && !orig.getFile().isEmpty() ? orig.getFile() : "/";
        return new URL(scheme, host, port, file).toString();
    }

    /**
     * 从本机网卡中挑选与目标电视处于同一网段的局域网 IPv4 地址；
     * 若无精确 /24 匹配，优先返回 wlan/eth 接口上的私有网段 IPv4 地址。
     */
    public static String findBestLocalIpv4ForTarget(String targetHost) {
        int[] targetOctets = parseIpv4Octets(targetHost);
        String bestIp = null;
        int bestScore = -1;
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback() || ni.isPointToPoint()) continue;
                String ifName = ni.getName() != null ? ni.getName().toLowerCase(Locale.US) : "";
                if (isVirtualOrCellularInterface(ifName)) continue;

                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address) || !addr.isSiteLocalAddress()) continue;
                    String ip = addr.getHostAddress();
                    int[] octets = parseIpv4Octets(ip);
                    if (octets == null) continue;

                    int score = 10;
                    if (ifName.startsWith("wlan") || ifName.startsWith("ap") || ifName.startsWith("eth") || ifName.startsWith("en")) {
                        score += 20;
                    }
                    if (targetOctets != null) {
                        if (octets[0] == targetOctets[0] && octets[1] == targetOctets[1] && octets[2] == targetOctets[2]) {
                            score += 100;
                        } else if (octets[0] == targetOctets[0] && octets[1] == targetOctets[1]) {
                            score += 50;
                        }
                    }
                    if (score > bestScore) {
                        bestScore = score;
                        bestIp = ip;
                    }
                }
            }
        } catch (Throwable ignored) {}
        return bestIp;
    }

    /** 判断是否为 VPN 隧道或蜂窝移动网络等不支持局域网 DLNA 的接口 */
    public static boolean isVirtualOrCellularInterface(String ifName) {
        if (ifName == null) return false;
        String n = ifName.toLowerCase(Locale.US);
        return n.startsWith("tun") || n.startsWith("tap") || n.startsWith("ppp")
                || n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("pdp")
                || n.startsWith("dummy") || n.startsWith("clat") || n.startsWith("v4-");
    }

    /** 构建标准 SOAP 信封 */
    public static String buildSoapEnvelope(String bodyXml) {
        return "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
                + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" "
                + "s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
                + "<s:Body>" + bodyXml + "</s:Body>"
                + "</s:Envelope>";
    }

    /** 构建 SetAVTransportURI 请求体 */
    public static String buildSetUriBody(String serviceType, String mediaUrl, String metadata) {
        String svc = (serviceType == null || serviceType.isEmpty()) ? DEFAULT_AVT_SERVICE : serviceType;
        return "<u:SetAVTransportURI xmlns:u=\"" + xmlEscape(svc) + "\">"
                + "<InstanceID>0</InstanceID>"
                + "<CurrentURI>" + xmlEscape(mediaUrl) + "</CurrentURI>"
                + "<CurrentURIMetaData>" + xmlEscape(metadata != null ? metadata : "") + "</CurrentURIMetaData>"
                + "</u:SetAVTransportURI>";
    }

    /**
     * 生成按兼容性排序的三级 DIDL-Lite 元数据候选列表：
     * 1. 带标准 DLNA 协议标志的媒体格式元数据（兼容小米/海信/TCL/乐播/奇异果等主流电视）；
     * 2. 无第四段标志的通用精简元数据（兼容对 flags 解析严格的老款电视）；
     * 3. 空元数据 ""（兼容不接受任何外部 DIDL XML 的极简渲染器）。
     */
    public static List<String> buildDidlCandidates(String mediaUrl, String title) {
        String safeTitle = (title == null || title.trim().isEmpty()) ? "NovaHub 视频" : title.trim();
        String lower = mediaUrl == null ? "" : mediaUrl.toLowerCase(Locale.US);
        boolean isHls = lower.contains(".m3u8");
        boolean isFlv = lower.contains(".flv");

        String primaryMime = isHls ? "application/vnd.apple.mpegurl" : (isFlv ? "video/x-flv" : "video/mp4");
        String fallbackMime = isHls ? "application/x-mpegURL" : "video/*";

        List<String> list = new ArrayList<>(3);
        list.add(buildDidlXml(mediaUrl, safeTitle, "http-get:*:" + primaryMime + ":" + DLNA_STREAM_FLAGS));
        list.add(buildDidlXml(mediaUrl, safeTitle, "http-get:*:" + fallbackMime + ":*"));
        list.add("");
        return list;
    }

    private static String buildDidlXml(String mediaUrl, String title, String protocolInfo) {
        return "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" "
                + "xmlns:dc=\"http://purl.org/dc/elements/1.1/\" "
                + "xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">"
                + "<item id=\"0\" parentID=\"-1\" restricted=\"1\">"
                + "<dc:title>" + xmlEscape(title) + "</dc:title>"
                + "<upnp:class>object.item.videoItem</upnp:class>"
                + "<res protocolInfo=\"" + xmlEscape(protocolInfo) + "\">" + xmlEscape(mediaUrl) + "</res>"
                + "</item></DIDL-Lite>";
    }

    /** 解析 HTTP 4xx/5xx 响应中的 UPnP SOAP Fault 错误码与描述 */
    public static SoapException parseSoapFault(int httpCode, String errorXml) {
        int errCode = 0;
        String errDesc = "";
        if (errorXml != null && !errorXml.isEmpty()) {
            Matcher cm = ERROR_CODE_PAT.matcher(errorXml);
            if (cm.find()) {
                try { errCode = Integer.parseInt(cm.group(1)); } catch (NumberFormatException ignored) {}
            }
            Matcher dm = ERROR_DESC_PAT.matcher(errorXml);
            if (dm.find()) {
                errDesc = dm.group(1).trim();
            }
        }
        return new SoapException(httpCode, errCode, errDesc);
    }

    /** 解析 GetTransportInfo 响应中的 CurrentTransportState（如 PLAYING / TRANSITIONING / STOPPED） */
    public static String parseTransportState(String soapResponseXml) {
        if (soapResponseXml == null || soapResponseXml.isEmpty()) return "";
        Matcher m = TRANSPORT_STATE_PAT.matcher(soapResponseXml);
        return m.find() ? m.group(1).trim().toUpperCase(Locale.US) : "";
    }

    public static String xmlEscape(String raw) {
        if (raw == null) return "";
        return raw.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&apos;");
    }

    public static String formatHms(int totalSec) {
        int safe = Math.max(0, totalSec);
        int h = safe / 3600;
        int m = (safe % 3600) / 60;
        int s = safe % 60;
        return String.format(Locale.US, "%02d:%02d:%02d", h, m, s);
    }

    private static String localTagName(Node node) {
        String local = node.getLocalName();
        if (local != null && !local.isEmpty()) return local;
        String name = node.getNodeName();
        int colon = name != null ? name.indexOf(':') : -1;
        return colon >= 0 ? name.substring(colon + 1) : (name != null ? name : "");
    }

    private static String firstDirectChildText(Element parent, String tagName) {
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node child = children.item(i);
            if (child.getNodeType() == Node.ELEMENT_NODE && tagName.equalsIgnoreCase(localTagName(child))) {
                String txt = child.getTextContent();
                if (txt != null && !txt.trim().isEmpty()) {
                    return txt.trim();
                }
            }
        }
        return "";
    }
}
