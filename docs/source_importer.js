/* NovaHub v3.0.0 — 万能傻瓜式导源嗅探、测速体检与长片名季数提取引擎（UMD 兼容浏览器与 Node 测试） */
"use strict";

(function (root, factory) {
  const api = factory();
  root.NovaImporter = api;
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof window === "object" ? window : globalThis, function () {
  // 18+ 分类、站点与标题高置信度识别规则（与服务端 catalog.py 保持一致）
  const ADULT_CATEGORY_RE = /成人|色情|情色|伦理|福利|理论|三级|午夜|写真|里番|无码|有码|人妻|熟女|丝袜|偷拍|自拍|主播秀|主播直播|探花|女优|少妇|巨乳|美乳|萝莉|门事件|抖阴|黑料|泄密|网红流出|野外露出|口交|颜射|素人|强奸|乱伦|凌辱|多p|调教|制服诱惑|制服丝袜|老鸭|黑木耳|激情|香艳|18\+|18禁|av资源|(?:^|[^a-z])(?:av|sm)(?![a-z])/i;
  const ADULT_SOURCE_RE = /森林|slapibf|奥斯卡|aosikazy|探探|apittzy|玉兔|辣椒|老色逼|色猫|semao|色窝|色南国|麻豆|精东|天美|蜜桃|草榴|香蕉|草莓|大象|黄瓜|丝瓜|番号|奶香香|乐播|lbapi|美少女|湿乐园|小鸡|花魁|滴滴|155api|155资源|鲨鱼|shayu|鸡坤|jkun|搞机|红杏|杏吧|桃花|羞羞|含羞草|hsck|淫水机|黄av|百万资源|老鸭|黑木耳|成人|色情|伦理|福利|av资源/i;
  const ADULT_TITLE_RE = /无码|有码|中文字幕|av女优|成人视频|三级片|色情|丝袜诱惑|人妻|巨乳|偷拍|探花|门事件|黑料|里番|抖阴|乱伦|调教|老鸭|黑木耳|(?:^|[^a-z])(?:fc2|heyzo|carib|tokyo-?hot|1pondo)(?![a-z])/i;

  // 常见采集站域名到友好中文名速查表（当用户只粘贴裸链接时自动赋予清晰名称）
  const KNOWN_HOST_NAMES = {
    "ffzyapi.com": "非凡资源",
    "jszyapi.com": "极速资源",
    "guangsuapi.com": "光速资源",
    "hongniuzy2.com": "红牛资源",
    "apibdzy.com": "百度资源",
    "360zy.com": "360资源",
    "wujinapi.me": "无尽资源",
    "wujinapi.com": "无尽资源",
    "mdzyapi.com": "魔都资源",
    "sdzyapi.com": "闪电资源",
    "tyyszy.com": "天涯资源",
    "tyyszyapi.com": "天涯影视",
    "zuidapi.com": "最大资源",
    "zuidazy.me": "最大影视",
    "moduapi.cc": "魔都动漫",
    "huyaapi.com": "虎牙资源",
    "maotaizy.cc": "茅台资源",
    "lziapi.com": "量子资源",
    "bfzyapi.com": "暴风资源",
    "wolongzyw.com": "卧龙资源",
    "apiyhzy.com": "樱花动漫",
    "feisuzyapi.com": "飞速资源",
    "suoniapi.com": "索尼资源",
    "hhzyapi.com": "豪华资源",
    "jyzyapi.com": "金鹰资源",
    "yayazy.net": "丫丫资源",
    "ikunzyapi.com": "爱坤资源",
    "subocaiji.com": "速播资源",
    "xinlangapi.com": "新浪资源",
    "dbzy.tv": "豆瓣资源",
    "ukzy.ukubf4.com": "U酷资源",
  };

  function isAdultCategory(name) {
    return !!(name && ADULT_CATEGORY_RE.test(String(name)));
  }

  function isAdultSource(source) {
    if (!source || typeof source !== "object") return false;
    if (source.isAdult || source.is_adult) return true;
    const name = String(source.name || "");
    if (ADULT_SOURCE_RE.test(name) || ADULT_CATEGORY_RE.test(name)) return true;
    const api = String(source.api || source.url || "");
    try {
      const host = new URL(api).hostname;
      return !!(host && ADULT_SOURCE_RE.test(host));
    } catch {
      return ADULT_SOURCE_RE.test(api);
    }
  }

  function isAdultItem(item) {
    if (!item || typeof item !== "object") return false;
    const typeName = item.typeName || item.type_name || "";
    if (isAdultCategory(typeName)) return true;
    const title = item.name || item.vod_name || "";
    return !!(title && ADULT_TITLE_RE.test(String(title)));
  }

  /**
   * 从长片名中智能提取「第X季 / 最终季 / 第X部 / 剧场版 / 特别篇 / 4K / 粤语」角标
   */
  function extractSeasonBadge(rawTitle) {
    const t = String(rawTitle || "").trim();
    if (!t) return "";
    // 1. 明确季数：第1季 / 第一季 / 第十二季
    const cnSeason = t.match(/第\s*([0-9]{1,2}|[一二三四五六七八九十百]{1,3})\s*季/);
    if (cnSeason) return `第${cnSeason[1]}季`;
    // 2. 英文季数：S01 / S2 / Season 3（排除紧跟在字母数字后的型号名）
    const enSeason = t.match(/(?:^|[\s·•:：\-_/(\[【])(?:Season\s*|S)0*([1-9][0-9]?)(?=$|[\s·•:：\-_/)\]】季集E])/i);
    if (enSeason) return `第${enSeason[1]}季`;
    // 3. 最终季 / 完结季 / 前传
    const finalM = t.match(/(最终季|完结季|完结篇|特别季|前传)/);
    if (finalM) return finalM[1];
    // 4. 第X部（系列电影或长篇动画）
    const partM = t.match(/第\s*([0-9]{1,2}|[一二三四五六七八九十]{1,2})\s*部/);
    if (partM) return `第${partM[1]}部`;
    // 5. 剧场版 / 特别篇 / OVA / SP / 导演剪辑版
    const spM = t.match(/(剧场版|特别篇|番外篇|先导篇|导演剪辑版|未删减版|OVA)/i);
    if (spM) return spM[1].toUpperCase() === "OVA" ? "OVA" : spM[1];
    // 6. 语种或画质特殊版本标识
    const langM = t.match(/(粤语版?|国语版?|4K|蓝光)/i);
    if (langM) {
      const v = langM[1];
      if (/^4k$/i.test(v)) return "4K";
      if (/^粤语/.test(v)) return "粤语";
      if (/^国语/.test(v)) return "国语";
      return v;
    }
    return "";
  }

  /**
   * 零 eval 宽松 JSON 解析器：
   * 支持剥离 TVBox 订阅中的 // 行注释、/* 块注释、尾随逗号，以及酷我接口的单引号字符串。
   */
  function parseLooseJson(rawText) {
    if (typeof rawText !== "string") return null;
    let text = rawText.replace(/^\uFEFF/, "").trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {}

    let out = "";
    let i = 0;
    const len = text.length;
    let inDouble = false;
    let inSingle = false;

    while (i < len) {
      const ch = text[i];
      const next = i + 1 < len ? text[i + 1] : "";

      if (inDouble) {
        if (ch === "\\" && i + 1 < len) {
          out += ch + next;
          i += 2;
          continue;
        }
        if (ch === '"') inDouble = false;
        out += ch;
        i++;
        continue;
      }

      if (inSingle) {
        if (ch === "\\" && i + 1 < len) {
          if (next === "'") {
            out += "'";
          } else if (next === '"') {
            out += '\\"';
          } else {
            out += ch + next;
          }
          i += 2;
          continue;
        }
        if (ch === "'") {
          inSingle = false;
          out += '"';
          i++;
          continue;
        }
        if (ch === '"') {
          out += '\\"';
          i++;
          continue;
        }
        if (ch === "\n" || ch === "\r") {
          out += "\\n";
          i++;
          continue;
        }
        out += ch;
        i++;
        continue;
      }

      // 非字符串状态：剥离 // 行注释与 /* */ 块注释
      if (ch === "/" && next === "/") {
        i += 2;
        while (i < len && text[i] !== "\n" && text[i] !== "\r") i++;
        continue;
      }
      if (ch === "/" && next === "*") {
        i += 2;
        while (i + 1 < len && !(text[i] === "*" && text[i + 1] === "/")) i++;
        i += 2;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        out += ch;
        i++;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        out += '"';
        i++;
        continue;
      }
      out += ch;
      i++;
    }

    // 清理对象与数组中的尾随逗号
    const cleaned = out.replace(/,\s*([}\]])/g, "$1").trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      // 尝试截取外层首个 {...} 或 [...]（部分接口带前导杂音）
      const objStart = cleaned.indexOf("{");
      const arrStart = cleaned.indexOf("[");
      let start = -1;
      let endChar = "";
      if (objStart >= 0 && (arrStart < 0 || objStart < arrStart)) {
        start = objStart;
        endChar = "}";
      } else if (arrStart >= 0) {
        start = arrStart;
        endChar = "]";
      }
      if (start >= 0) {
        const end = cleaned.lastIndexOf(endChar);
        if (end > start) {
          try {
            return JSON.parse(cleaned.slice(start, end + 1));
          } catch {}
        }
      }
      return null;
    }
  }

  /** UTF-8 安全 Base64 解码（同时兼容 TVBox 的 `前缀**Base64正文` 混淆格式） */
  function tryDecodeBase64Text(raw) {
    if (typeof raw !== "string") return null;
    let candidate = raw.trim();
    if (!candidate) return null;
    const starIdx = candidate.indexOf("**");
    if (starIdx >= 0 && starIdx < 128) {
      candidate = candidate.slice(starIdx + 2).trim();
    }
    const compact = candidate.replace(/\s+/g, "");
    if (compact.length < 24 || !/^[A-Za-z0-9+/=_-]+$/.test(compact)) return null;
    const std = compact.replace(/-/g, "+").replace(/_/g, "/");
    const padded = std + "=".repeat((4 - (std.length % 4)) % 4);
    try {
      let decoded = "";
      if (typeof Buffer === "function") {
        decoded = Buffer.from(padded, "base64").toString("utf8");
      } else if (typeof atob === "function") {
        const bin = atob(padded);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      }
      if (!decoded) return null;
      if (/[{\[#]|https?:\/\//i.test(decoded)) return decoded.trim();
    } catch {}
    return null;
  }

  function normalizeHttpUrl(raw) {
    const s = String(raw || "").trim().replace(/[.,;!?，。；！？)）\]】]+$/, "");
    if (!/^https?:\/\//i.test(s)) return "";
    try {
      const u = new URL(s);
      if (u.protocol !== "http:" && u.protocol !== "https:") return "";
      if (!u.hostname || u.hostname === "localhost" || u.hostname.startsWith("127.")) return "";
      return u.toString();
    } catch {
      return "";
    }
  }

  function vodApiUrl(url) {
    // 只为无参数的目录地址补斜线，不能把斜线拼到查询参数值里。
    const base = url.split("#")[0];
    return base.includes("?") || base.endsWith("/") ? base : base + "/";
  }

  function canonicalApiKey(apiUrl) {
    const clean = normalizeHttpUrl(apiUrl);
    if (!clean) return "";
    try {
      const u = new URL(clean);
      const host = u.hostname.toLowerCase().replace(/^(?:www)\./, "");
      const path = u.pathname.replace(/\/+$/, "").toLowerCase();
      return `${host}${path}${u.search}`;
    } catch {
      return clean.replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
    }
  }

  function friendlyNameFromUrl(apiUrl, fallbackPrefix) {
    try {
      const u = new URL(apiUrl);
      const host = u.hostname.toLowerCase();
      for (const [domain, cnName] of Object.entries(KNOWN_HOST_NAMES)) {
        if (host === domain || host.endsWith("." + domain)) return cnName;
      }
      const parts = host.replace(/^(?:www|api|cj|caiji|vod|m3u8)\./i, "").split(".");
      const core = parts[0] || host;
      return `${fallbackPrefix || "片源"} (${core})`;
    } catch {
      return fallbackPrefix || "导入源";
    }
  }

  function makeSourceId(apiUrl, preferredId) {
    const cleanPref = String(preferredId || "").trim().replace(/^c:/, "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (cleanPref && cleanPref.length <= 28) return cleanPref;
    const key = canonicalApiKey(apiUrl);
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return "src_" + (h >>> 0).toString(36);
  }

  function isDirectVodCmsUrl(url, itemType) {
    const u = normalizeHttpUrl(url);
    if (!u) return false;
    if (/\.(?:jar|js|py|apk|png|jpg|jpeg|gif|svg|css)(?:$|\?)/i.test(u)) return false;
    if (/^csp_/i.test(String(url || ""))) return false;
    // TVBox: type 3 为 jar 爬虫，type 4 为远程爬虫解析，type 0 为 XML CMS，type 1 为 JSON CMS
    if (itemType !== undefined && itemType !== null) {
      const tStr = String(itemType).trim().toLowerCase();
      if (tStr === "3" || tStr === "4") return false;
      if (tStr === "1" || tStr === "mac" || tStr === "json") return true;
      if (tStr === "0" || tStr === "xml") return false;
    }
    return /\/provide\/vod|api\.php\/provide|\/inc\/api|vod\/?$/i.test(u);
  }

  function isPlaylistShareText(text) {
    return /(?:music\.163\.com|163cn\.tv|y\.qq\.com|c\.y\.qq\.com|c6\.y\.qq\.com|u\.y\.qq\.com)/i.test(text)
      && /(?:playlist|disstid|歌单|分享)/i.test(text);
  }

  function isMetingOrMusicUrl(url) {
    const u = normalizeHttpUrl(url);
    if (!u) return false;
    return /meting|music-api\.gdstudio|types=search|server=(?:netease|tencent|kuwo|kugou)|\/api\.php\?types=/i.test(u);
  }

  /** 解析 .m3u / .m3u8 播放列表或 TVBox `分类,#genre#` + `频道名,http://...` 直播源文本 */
  function parseLiveChannelsText(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return [];
    const lines = text.split(/\r?\n/);
    const channels = [];
    const seen = new Set();

    if (/^#EXTM3U/i.test(text) || /#EXTINF:/i.test(text)) {
      let pendingName = "";
      let pendingGroup = "直播频道";
      for (const rawLn of lines) {
        const ln = rawLn.trim();
        if (!ln) continue;
        if (ln.startsWith("#EXTINF:")) {
          const grpM = ln.match(/group-title="([^"]+)"/i);
          if (grpM && grpM[1].trim()) pendingGroup = grpM[1].trim();
          const commaIdx = ln.lastIndexOf(",");
          pendingName = commaIdx >= 0 ? ln.slice(commaIdx + 1).trim() : "";
        } else if (!ln.startsWith("#")) {
          const url = normalizeHttpUrl(ln);
          if (url && !seen.has(url)) {
            seen.add(url);
            channels.push({
              name: pendingName || friendlyNameFromUrl(url, "频道"),
              url,
              group: pendingGroup || "直播频道",
            });
          }
          pendingName = "";
        }
      }
      return channels;
    }

    // TVBox TXT 直播格式：央视频道,#genre# 以及 CCTV1,http://...
    let currentGroup = "导入直播";
    let genreMarkers = 0;
    for (const rawLn of lines) {
      const ln = rawLn.trim();
      if (!ln || ln.startsWith("#") || ln.startsWith("//")) continue;
      const comma = ln.indexOf(",");
      if (comma <= 0) continue;
      const left = ln.slice(0, comma).trim();
      const right = ln.slice(comma + 1).trim();
      if (/^#genre#/i.test(right)) {
        currentGroup = left || "导入直播";
        genreMarkers++;
        continue;
      }
      const firstUrl = right.split("#")[0].trim();
      const url = normalizeHttpUrl(firstUrl);
      if (left && url && (genreMarkers > 0 || /\.(?:m3u8|flv|ts)(?:$|\?)|\/live\/|iptv/i.test(url))) {
        if (!seen.has(url)) {
          seen.add(url);
          channels.push({ name: left.slice(0, 50), url, group: currentGroup });
        }
      }
    }
    return channels;
  }

  /** 从结构化 JSON 对象中提取影视源、多仓列表、直播源与音乐源 */
  function extractFromObject(obj) {
    const res = {
      vodSources: [],
      repos: [],
      liveChannels: [],
      musicSources: [],
    };
    if (!obj || typeof obj !== "object") return res;

    // 1. TVBox 多仓格式：{ urls: [ { url, name } ] } 或 { storeHouse: [...] }
    const repoArr = Array.isArray(obj.urls) ? obj.urls : (Array.isArray(obj.storeHouse) ? obj.storeHouse : null);
    if (repoArr && repoArr.length > 0) {
      for (const r of repoArr) {
        if (!r || typeof r !== "object") continue;
        const u = normalizeHttpUrl(r.url || r.api);
        if (u) {
          res.repos.push({
            name: String(r.name || r.sourceName || friendlyNameFromUrl(u, "订阅仓")).slice(0, 60),
            url: u,
          });
        }
      }
    }

    // 2. LibreTV / MoonTV 格式：{ api_site: { dyttzy: { api, name }, ... } }
    if (obj.api_site && typeof obj.api_site === "object" && !Array.isArray(obj.api_site)) {
      for (const [key, val] of Object.entries(obj.api_site)) {
        if (!val || typeof val !== "object") continue;
        const u = normalizeHttpUrl(val.api || val.url);
        if (!u) continue;
        const item = {
          id: makeSourceId(u, key),
          name: String(val.name || key || friendlyNameFromUrl(u, "片源")).slice(0, 60),
          api: vodApiUrl(u),
          type: "mac",
          enabled: true,
        };
        item.isAdult = isAdultSource(item);
        res.vodSources.push(item);
      }
    }

    // 3. 音乐音源格式：{ music_sources: [...] } 或单个 { type: "music" | "meting", api: "..." }
    const musicArr = Array.isArray(obj.music_sources) ? obj.music_sources : (Array.isArray(obj.musicSources) ? obj.musicSources : null);
    if (musicArr) {
      for (const m of musicArr) {
        if (!m || typeof m !== "object") continue;
        const u = normalizeHttpUrl(m.api || m.url);
        if (!u) continue;
        res.musicSources.push({
          id: makeSourceId(u, m.id || m.key),
          name: String(m.name || friendlyNameFromUrl(u, "音乐源")).slice(0, 50),
          api: u,
          kind: String(m.kind || m.type || "meting").toLowerCase(),
          server: String(m.server || "netease"),
          enabled: m.enabled !== false,
        });
      }
    } else if (!Array.isArray(obj) && /^(?:music|meting|gdstudio)$/i.test(String(obj.type || obj.kind || ""))) {
      const u = normalizeHttpUrl(obj.api || obj.url);
      if (u) {
        res.musicSources.push({
          id: makeSourceId(u, obj.id),
          name: String(obj.name || friendlyNameFromUrl(u, "音乐源")).slice(0, 50),
          api: u,
          kind: String(obj.kind || obj.type || "meting").toLowerCase() === "gdstudio" ? "gdstudio" : "meting",
          server: String(obj.server || "netease"),
          enabled: obj.enabled !== false,
        });
      }
    }

    // 4. TVBox 单仓 { sites: [...] } / ZY-Player 数组 / NovaHub { sources: [...] }
    const siteList = Array.isArray(obj)
      ? obj
      : (Array.isArray(obj.sites) ? obj.sites : (Array.isArray(obj.sources) ? obj.sources : (Array.isArray(obj.api_site) ? obj.api_site : null)));

    if (siteList) {
      for (const s of siteList) {
        if (!s || typeof s !== "object") continue;
        if (/^(?:music|meting)$/i.test(String(s.type || s.kind || ""))) {
          const mu = normalizeHttpUrl(s.api || s.url);
          if (mu) {
            res.musicSources.push({
              id: makeSourceId(mu, s.id),
              name: String(s.name || friendlyNameFromUrl(mu, "音乐源")).slice(0, 50),
              api: mu,
              kind: "meting",
              server: String(s.server || "netease"),
              enabled: s.enabled !== false,
            });
          }
          continue;
        }
        const rawApi = s.api || s.url || "";
        if (!isDirectVodCmsUrl(rawApi, s.type)) continue;
        const cleanApi = normalizeHttpUrl(rawApi);
        if (!cleanApi) continue;
        const cleanName = String(s.name || s.key || friendlyNameFromUrl(cleanApi, "片源"))
          .replace(/^[🟢🔴🟡⚡📺🎬\s]+/, "")
          .trim()
          .slice(0, 60) || friendlyNameFromUrl(cleanApi, "片源");
        const src = {
          id: makeSourceId(cleanApi, s.id || s.key),
          name: cleanName,
          api: vodApiUrl(cleanApi),
          type: "mac",
          enabled: s.enabled !== false,
        };
        src.isAdult = isAdultSource(src);
        res.vodSources.push(src);
      }
    }

    // 5. TVBox 单仓附带的 lives: [ { url } 或 { channels: [...] } ]
    if (Array.isArray(obj.lives)) {
      for (const lv of obj.lives) {
        if (!lv || typeof lv !== "object") continue;
        if (Array.isArray(lv.channels)) {
          const grp = String(lv.group || "电视直播");
          for (const ch of lv.channels) {
            if (!ch || !Array.isArray(ch.urls) || !ch.urls.length) continue;
            const u = normalizeHttpUrl(String(ch.urls[0]).split("$")[0]);
            if (u) res.liveChannels.push({ name: String(ch.name || "直播"), url: u, group: grp });
          }
        }
      }
    }

    return res;
  }

  /** 按规范化 API 地址合并去重影视片源列表 */
  function dedupeVodSources(existingList, incomingList) {
    const map = new Map();
    const order = [];
    const put = (item, isUpdate) => {
      if (!item || !item.api) return;
      const key = canonicalApiKey(item.api);
      if (!key) return;
      const cleanApi = normalizeHttpUrl(item.api);
      if (!cleanApi) return;
      const normalized = {
        id: item.id || makeSourceId(cleanApi),
        name: String(item.name || friendlyNameFromUrl(cleanApi, "片源")).trim(),
        api: vodApiUrl(cleanApi),
        type: "mac",
        enabled: item.enabled !== false,
        isAdult: isAdultSource(item),
        latency: typeof item.latency === "number" ? item.latency : 0,
        alive: item.alive !== undefined ? !!item.alive : undefined,
        checkedAt: item.checkedAt || 0,
      };
      if (!map.has(key)) {
        map.set(key, normalized);
        order.push(key);
      } else if (isUpdate) {
        const prev = map.get(key);
        map.set(key, {
          ...prev,
          name: normalized.name && !/^片源\s*\(/.test(normalized.name) ? normalized.name : prev.name,
          isAdult: prev.isAdult || normalized.isAdult,
        });
      }
    };
    for (const s of (existingList || [])) put(s, false);
    const beforeCount = order.length;
    for (const s of (incomingList || [])) put(s, true);
    return {
      list: order.map((k) => map.get(k)),
      addedCount: order.length - beforeCount,
      totalCount: order.length,
    };
  }

  /**
   * 探测单个未知 HTTP(S) URL 的真实资源类型（订阅仓 / 苹果 CMS 影视源 / 直播 M3U / Meting 音乐源）
   */
  async function probeUnknownUrl(rawUrl, fetchTextFn) {
    const url = normalizeHttpUrl(rawUrl);
    if (!url) return null;

    if (isMetingOrMusicUrl(url)) {
      const endpoint = new URL(url);
      const server = endpoint.searchParams.get("server") || endpoint.searchParams.get("source") || "netease";
      const gd = /gdstudio/i.test(endpoint.hostname) || endpoint.searchParams.has("types");
      for (const key of ["server","source","types","type","id","name","count","pages","br"]) endpoint.searchParams.delete(key);
      endpoint.hash = "";
      const base = endpoint.href;
      return {
        kind: "music_source",
        musicSource: {
          id: makeSourceId(base),
          name: friendlyNameFromUrl(base, "Meting音源"),
          api: base,
          kind: gd ? "gdstudio" : "meting",
          server,
          enabled: true,
        },
      };
    }

    if (typeof fetchTextFn !== "function") {
      // 离线/无网络探测函数时根据 URL 形态做静态推断
      if (isDirectVodCmsUrl(url)) {
        const src = {
          id: makeSourceId(url),
          name: friendlyNameFromUrl(url, "片源"),
          api: vodApiUrl(url),
          type: "mac",
          enabled: true,
        };
        src.isAdult = isAdultSource(src);
        return { kind: "vod_source", vodSource: src };
      }
      if (/\.m3u8?(?:$|\?)/i.test(url)) {
        return { kind: "live_channel", liveChannel: { name: friendlyNameFromUrl(url, "直播"), url, group: "导入直播" } };
      }
      return null;
    }

    // 1. 先直接 GET 原链接（可能是 TVBox 订阅 JSON、多仓 JSON、M3U 直播列表或直接就是 CMS 接口）
    try {
      const body = await fetchTextFn(url, { timeoutMs: 5500 });
      if (typeof body === "string" && body.trim()) {
        const decoded = tryDecodeBase64Text(body) || body;
        const live = parseLiveChannelsText(decoded);
        if (live.length > 0) {
          return { kind: "live_list", liveChannels: live };
        }
        const parsed = parseLooseJson(decoded);
        if (parsed && typeof parsed === "object") {
          // 判断是否为苹果 CMS 本身返回的数据 ({ code: 1, list: [...], class: [...] })
          if (Array.isArray(parsed.list) || Array.isArray(parsed.class)) {
            const src = {
              id: makeSourceId(url),
              name: friendlyNameFromUrl(url, "片源"),
              api: vodApiUrl(url),
              type: "mac",
              enabled: true,
            };
            src.isAdult = isAdultSource(src);
            return { kind: "vod_source", vodSource: src };
          }
          // 否则尝试作为 TVBox / LibreTV / ZY 订阅包解析
          const sub = extractFromObject(parsed);
          if (sub.vodSources.length || sub.repos.length || sub.liveChannels.length || sub.musicSources.length) {
            return { kind: "bundle", bundle: sub };
          }
        }
      }
    } catch {}

    // 2. 若用户只粘贴了域名（如 https://hhzyapi.com），自动补全 /api.php/provide/vod/ 探测是否为苹果 CMS 站
    try {
      const u = new URL(url);
      if (u.pathname === "/" || u.pathname === "") {
        const tryVod = `${u.origin}/api.php/provide/vod/?ac=list&pg=1`;
        const body = await fetchTextFn(tryVod, { timeoutMs: 4000 });
        const parsed = parseLooseJson(body || "");
        if (parsed && (Array.isArray(parsed.list) || Array.isArray(parsed.class))) {
          const api = `${u.origin}/api.php/provide/vod/`;
          const src = {
            id: makeSourceId(api),
            name: friendlyNameFromUrl(api, "片源"),
            api,
            type: "mac",
            enabled: true,
          };
          src.isAdult = isAdultSource(src);
          return { kind: "vod_source", vodSource: src };
        }
      }
    } catch {}

    // 3. 若本身就符合 /provide/vod 形态，仍保留入库交给后续测速器判定
    if (isDirectVodCmsUrl(url)) {
      const src = {
        id: makeSourceId(url),
        name: friendlyNameFromUrl(url, "片源"),
        api: vodApiUrl(url),
        type: "mac",
        enabled: true,
      };
      src.isAdult = isAdultSource(src);
      return { kind: "vod_source", vodSource: src };
    }
    return null;
  }

  /**
   * 傻瓜式万能单入口嗅探器：
   * 用户无需区分片源/多仓/直播/音乐源/歌单口令，粘贴任意文本、链接或文件内容自动识别分流。
   * @param {string} rawInput 用户粘贴或选文件读取的原始文本
   * @param {{ fetchText?: (url: string, opts?: any) => Promise<string>, autoFollowRepos?: number }} options
   */
  async function parseAny(rawInput, options) {
    const opts = options || {};
    const fetchText = opts.fetchText;
    const autoFollowRepos = typeof opts.autoFollowRepos === "number" ? opts.autoFollowRepos : 3;

    const result = {
      kind: "empty", // vod | multi_repo | live | music_source | playlist | mixed | empty
      vodSources: [],
      repos: [],
      liveChannels: [],
      musicSources: [],
      playlistShare: "",
      summary: "",
    };

    const raw = String(rawInput || "").trim();
    if (!raw) return result;

    // 1. 优先识别网易云/QQ音乐歌单分享链接或口令
    if (isPlaylistShareText(raw)) {
      result.kind = "playlist";
      result.playlistShare = raw;
      result.summary = "识别到外部音乐歌单分享链接";
      return result;
    }

    // 2. 尝试 Base64 解码（兼容 TVBox 加密/编码订阅内容）
    const text = tryDecodeBase64Text(raw) || raw;

    // 3. 尝试作为 M3U / TXT 直播列表解析
    const liveFromText = parseLiveChannelsText(text);
    if (liveFromText.length > 0 && !text.trim().startsWith("{") && !text.trim().startsWith("[")) {
      result.kind = "live";
      result.liveChannels = liveFromText;
      result.summary = `识别到 ${liveFromText.length} 个电视直播频道`;
      return result;
    }

    // 4. 尝试作为 JSON（含带注释的 TVBox 宽松 JSON）解析
    const obj = parseLooseJson(text);
    if (obj && typeof obj === "object") {
      const extracted = extractFromObject(obj);
      result.vodSources = dedupeVodSources([], extracted.vodSources).list;
      result.repos = extracted.repos;
      result.liveChannels = extracted.liveChannels;
      result.musicSources = extracted.musicSources;

      // 若属于 TVBox 多仓（含多个子仓且当前尚未直接解出单仓 sites），自动并发拉取前 N 个精选子仓！
      if (result.vodSources.length === 0 && result.repos.length > 0 && typeof fetchText === "function" && autoFollowRepos > 0) {
        const pickRepos = result.repos.slice(0, autoFollowRepos);
        const subTasks = pickRepos.map(async (rp) => {
          try {
            const subBody = await fetchText(rp.url, { timeoutMs: 6000 });
            const subText = tryDecodeBase64Text(subBody || "") || subBody || "";
            const subObj = parseLooseJson(subText);
            return subObj ? extractFromObject(subObj) : null;
          } catch {
            return null;
          }
        });
        const subResults = await Promise.all(subTasks);
        let mergedVod = result.vodSources;
        for (const sr of subResults) {
          if (!sr) continue;
          mergedVod = dedupeVodSources(mergedVod, sr.vodSources).list;
          result.liveChannels.push(...sr.liveChannels);
          result.musicSources.push(...sr.musicSources);
        }
        result.vodSources = mergedVod;
      }
      return finalizeSummary(result);
    }

    // 5. 提取混排聊天文本中的所有 HTTP(S) 链接（支持同时含 `名称 https://...` 的微信转发格式）
    const urlMatches = [];
    const lines = text.split(/\r?\n/);
    for (const ln of lines) {
      const m = ln.match(/^(?:[\d.、)\s-]*)([^\s:：https]{1,24})[\s:：,，-]+(https?:\/\/[^\s"'<>]+)/i);
      if (m) {
        urlMatches.push({ hintName: m[1].trim(), url: m[2].trim() });
      } else {
        const allInLine = ln.match(/https?:\/\/[^\s\u3000"'<>]+/gi) || [];
        for (const u of allInLine) urlMatches.push({ hintName: "", url: u });
      }
    }

    if (urlMatches.length > 0) {
      const uniqueUrls = [];
      const seenU = new Set();
      for (const item of urlMatches) {
        const clean = normalizeHttpUrl(item.url);
        if (clean && !seenU.has(clean)) {
          seenU.add(clean);
          uniqueUrls.push({ hintName: item.hintName, url: clean });
        }
      }

      const capped = uniqueUrls.slice(0, 25);
      const probed = await Promise.all(
        capped.map(async (entry) => {
          const p = await probeUnknownUrl(entry.url, fetchText);
          if (p && p.kind === "vod_source" && entry.hintName) {
            p.vodSource.name = entry.hintName;
            p.vodSource.isAdult = isAdultSource(p.vodSource);
          }
          if (p && p.kind === "music_source" && entry.hintName) {
            p.musicSource.name = entry.hintName;
          }
          return p;
        })
      );

      let vodAcc = [];
      for (const p of probed) {
        if (!p) continue;
        if (p.kind === "vod_source") vodAcc.push(p.vodSource);
        else if (p.kind === "music_source") result.musicSources.push(p.musicSource);
        else if (p.kind === "live_channel") result.liveChannels.push(p.liveChannel);
        else if (p.kind === "live_list") result.liveChannels.push(...p.liveChannels);
        else if (p.kind === "bundle") {
          vodAcc.push(...p.bundle.vodSources);
          result.repos.push(...p.bundle.repos);
          result.liveChannels.push(...p.bundle.liveChannels);
          result.musicSources.push(...p.bundle.musicSources);
        }
      }

      // 若提取出来的仍是 TVBox 多仓且无直接片源，自动跟进前几个子仓
      if (vodAcc.length === 0 && result.repos.length > 0 && typeof fetchText === "function" && autoFollowRepos > 0) {
        const subResults = await Promise.all(
          result.repos.slice(0, autoFollowRepos).map(async (rp) => {
            try {
              const subBody = await fetchText(rp.url, { timeoutMs: 6000 });
              const subText = tryDecodeBase64Text(subBody || "") || subBody || "";
              const subObj = parseLooseJson(subText);
              return subObj ? extractFromObject(subObj) : null;
            } catch {
              return null;
            }
          })
        );
        for (const sr of subResults) {
          if (!sr) continue;
          vodAcc.push(...sr.vodSources);
          result.liveChannels.push(...sr.liveChannels);
          result.musicSources.push(...sr.musicSources);
        }
      }

      result.vodSources = dedupeVodSources([], vodAcc).list;
      return finalizeSummary(result);
    }

    // 6. 无 URL 且多行 `歌名 - 歌手` 格式 → 归入纯文本歌单导入
    if (lines.length >= 2 && lines.some((l) => /\s[-—–]\s/.test(l))) {
      result.kind = "playlist";
      result.playlistShare = raw;
      result.summary = "识别到纯文本歌曲清单";
      return result;
    }

    return result;
  }

  function finalizeSummary(result) {
    const parts = [];
    if (result.vodSources.length) parts.push(`${result.vodSources.length} 个影视片源`);
    if (result.musicSources.length) parts.push(`${result.musicSources.length} 个音乐音源`);
    if (result.liveChannels.length) parts.push(`${result.liveChannels.length} 个直播频道`);
    if (result.repos.length && !result.vodSources.length) parts.push(`${result.repos.length} 个多仓订阅`);

    const typeCount =
      (result.vodSources.length ? 1 : 0) +
      (result.musicSources.length ? 1 : 0) +
      (result.liveChannels.length ? 1 : 0);

    if (typeCount > 1) result.kind = "mixed";
    else if (result.vodSources.length) result.kind = "vod";
    else if (result.musicSources.length) result.kind = "music_source";
    else if (result.liveChannels.length) result.kind = "live";
    else if (result.repos.length) result.kind = "multi_repo";
    else result.kind = "empty";

    result.summary = parts.length ? `成功识别 ${parts.join("、")}` : "未识别到可用片源或音乐源";
    return result;
  }

  /**
   * 并发测速体检影视片源：
   * 活源记录毫秒延迟并置顶启用，死源自动标记 alive=false 并停用沉底。
   */
  async function probeVodSources(sources, fetchTextFn, options) {
    const opts = options || {};
    const concurrency = Math.max(1, Math.min(12, opts.concurrency || 6));
    const timeoutMs = Math.max(1500, Math.min(12000, opts.timeoutMs || 7500));
    const autoDisableDead = opts.autoDisableDead !== false;
    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;

    const list = (sources || []).map((s) => ({ ...s }));
    let cursor = 0;
    let finished = 0;

    async function worker() {
      while (cursor < list.length) {
        const idx = cursor++;
        const src = list[idx];
        const t0 = Date.now();
        try {
          const sep = src.api.includes("?") ? "&" : "?";
          const body = await fetchTextFn(`${src.api}${sep}ac=list&pg=1`, { timeoutMs });
          const data = parseLooseJson(body || "");
          const ok = !!(data && (Array.isArray(data.list) || Array.isArray(data.class) || data.code === 1));
          const cost = Math.max(1, Date.now() - t0);
          src.alive = ok || autoDisableDead ? ok : undefined;
          src.latency = ok ? cost : 99999;
          src.checkedAt = Date.now();
          if (!ok && autoDisableDead) src.enabled = false;
          if (ok && src.enabled === undefined) src.enabled = true;
        } catch (error) {
          // 网页无法区分跨域拦截与断网。只有明确失效的响应才可参与清理。
          src.alive = autoDisableDead || [404, 410].includes(error?.status) ? false : undefined;
          src.latency = 99999;
          src.checkedAt = Date.now();
          if (autoDisableDead) src.enabled = false;
        }
        finished++;
        if (onProgress) onProgress(finished, list.length, src);
      }
    }

    const workers = [];
    for (let i = 0; i < Math.min(concurrency, list.length); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    // 排序：活源优先 -> 启用优先 -> 延迟从低到高
    list.sort((a, b) => {
      const aAlive = a.alive ? 1 : 0;
      const bAlive = b.alive ? 1 : 0;
      if (aAlive !== bAlive) return bAlive - aAlive;
      const aEn = a.enabled !== false ? 1 : 0;
      const bEn = b.enabled !== false ? 1 : 0;
      if (aEn !== bEn) return bEn - aEn;
      return (a.latency || 99999) - (b.latency || 99999);
    });

    return {
      list,
      aliveCount: list.filter((s) => s.alive).length,
      deadCount: list.filter((s) => s.alive === false).length,
      unknownCount: list.filter((s) => s.alive === undefined).length,
    };
  }

  return {
    isAdultCategory,
    isAdultSource,
    isAdultItem,
    extractSeasonBadge,
    parseLooseJson,
    tryDecodeBase64Text,
    normalizeHttpUrl,
    canonicalApiKey,
    friendlyNameFromUrl,
    makeSourceId,
    parseLiveChannelsText,
    dedupeVodSources,
    parseAny,
    probeVodSources,
  };
});
