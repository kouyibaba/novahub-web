/**
 * NovaHub 网页版专用轻量代理（Vercel Serverless Function）：
 * - 仅响应 GET / OPTIONS，供 GitHub Pages / PWA 网页版绕过浏览器 CORS 与防盗链限制；
 * - Android APK 继续走本地原生 HttpURLConnection，不消耗本接口额度；
 * - 内置来源白名单、防 SSRF 校验、域名白名单请求头及响应体积上限。
 */

const UA_DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const UA_MOBILE =
  "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const MAX_BYTES = 6 * 1024 * 1024;
const TIMEOUT_MS = 10000;

export function isAllowedOrigin(req) {
  const ref = String(req.headers.referer || "").toLowerCase();
  const orig = String(req.headers.origin || "").toLowerCase();
  const host = String(req.headers.host || "").toLowerCase();
  if (!ref && !orig) return true;
  const check = (val) => {
    if (!val) return false;
    try {
      const h = new URL(val).hostname.toLowerCase();
      if (h === "kouyibaba.github.io" || h === "localhost" || h === "127.0.0.1") return true;
      if (host && h === host.split(":")[0]) return true;
    } catch {}
    return false;
  };
  return check(orig) || check(ref);
}

export function isSafeTargetUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return null;
  if (h === "::1" || h === "::" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return null;
  if (/^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(h)) {
    return null;
  }
  return u;
}

export function upstreamHeadersFor(urlObj) {
  const h = urlObj.hostname.toLowerCase();
  if (h === "douban.com" || h.endsWith(".douban.com") || h === "doubanio.com" || h.endsWith(".doubanio.com")) {
    return { "User-Agent": UA_DESKTOP, Referer: "https://movie.douban.com/" };
  }
  if (h === "music.163.com" || h.endsWith(".music.163.com")) {
    return { "User-Agent": UA_DESKTOP, Referer: "https://music.163.com/" };
  }
  if (h === "y.qq.com" || h.endsWith(".y.qq.com")) {
    return { "User-Agent": UA_DESKTOP, Referer: "https://y.qq.com/" };
  }
  if (h === "nmobi.kuwo.cn") {
    return { "User-Agent": "okhttp/3.10.0" };
  }
  return { "User-Agent": UA_MOBILE };
}

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "GET") {
    res.statusCode = 405;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }
  if (!isAllowedOrigin(req)) {
    res.statusCode = 403;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Forbidden origin" }));
    return;
  }

  const parsed = new URL(req.url || "/", "https://proxy.local");
  const targetRaw = (req.query && req.query.url) || parsed.searchParams.get("url") || "";
  const target = isSafeTargetUrl(targetRaw);
  if (!target) {
    res.statusCode = 400;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Invalid target url" }));
    return;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(target.href, {
      method: "GET",
      headers: upstreamHeadersFor(target),
      redirect: "follow",
      signal: ctrl.signal,
    });
    const finalUrl = isSafeTargetUrl(upstream.url || target.href);
    if (!finalUrl) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Blocked redirect target" }));
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > MAX_BYTES) {
      res.statusCode = 413;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Response too large" }));
      return;
    }
    const ctype = upstream.headers.get("content-type") || "application/octet-stream";
    res.statusCode = upstream.status;
    res.setHeader("Content-Type", ctype);
    res.setHeader(
      "Cache-Control",
      /^image\//i.test(ctype) ? "public, max-age=86400, s-maxage=86400" : "no-store"
    );
    res.end(buf);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: String((err && err.message) || err || "Upstream failed") }));
  } finally {
    clearTimeout(timer);
  }
}
