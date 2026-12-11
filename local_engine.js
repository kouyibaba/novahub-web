/* NovaHub v3.0.0 — 纯本地无后台双核引擎（原生无跨域 HTTP 桥 + IndexedDB 缓存 + 影视多源聚合 + 无损多音源池 + WebDAV） */
"use strict";

(function (root, factory) {
  const Importer = root.NovaImporter || ((typeof require === "function") ? require("./source_importer.js") : null);
  const api = factory(root, Importer);
  root.NovaLocal = api;
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
})(typeof window === "object" ? window : globalThis, function (root, Importer) {
  const UA_DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
  const UA_MOBILE = "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

  // 精选公共订阅源地址（一键同步精选片源时并发拉取合并）
  const CURATED_SUBSCRIPTION_URLS = [
    "https://kouyibaba.github.io/novahub-web/sources.json",
    "https://gist.githubusercontent.com/Shupian0510/2d02c1377bcec7c4cbb4abdc7cee0baa/raw/libretv-33-sources.json",
  ];

  // 默认内置多音源池（无需配置开箱即用，支持在设置中开关或粘贴新增自定义 Meting 源）
  const BUILTIN_MUSIC_SOURCES = [
    {
      id: "kuwo_direct",
      name: "酷我无损直连 (2000k FLAC / 320k)",
      kind: "kuwo",
      api: "http://nmobi.kuwo.cn/mobi.s",
      builtin: true,
      enabled: true,
    },
    {
      id: "gd_netease",
      name: "GDStudio 聚合音源 (网易云曲库)",
      kind: "gdstudio",
      server: "netease",
      api: "https://music-api.gdstudio.xyz/api.php",
      builtin: true,
      enabled: true,
    },
    {
      id: "gd_tencent",
      name: "GDStudio 聚合音源 (QQ音乐曲库)",
      kind: "gdstudio",
      server: "tencent",
      api: "https://music-api.gdstudio.xyz/api.php",
      builtin: true,
      enabled: true,
    },
    {
      id: "meting_injahow",
      name: "公共 Meting 云音源 (备用兜底)",
      kind: "meting",
      server: "netease",
      api: "https://api.injahow.cn/meting/",
      builtin: true,
      enabled: true,
    },
  ];

  /* ==================== 1. 原生无跨域 HTTP 桥（自动回退 Web fetch） ==================== */
  let _reqSeq = 0;
  const _pendingHttp = new Map();

  if (root && typeof root === "object") {
    root.__nhNativeHttpDone = function (reqId, resObj) {
      const entry = _pendingHttp.get(reqId);
      if (!entry) return;
      _pendingHttp.delete(reqId);
      clearTimeout(entry.timer);
      entry.resolve(resObj || { ok: false, status: 0, error: "Empty native response" });
    };
  }

  function hasNativeHttp() {
    return !!(root && root.NovaNative && typeof root.NovaNative.httpRequest === "function");
  }

  /**
   * 统一网络请求：
   * - APK 内走 Android 原生 HttpURLConnection（无视 CORS，支持自定义 UA / Referer / WebDAV Basic Auth）
   * - 浏览器内走标准 fetch（公开 GET 若遇跨域自动尝试公共 CORS 穿透以便电脑端调试预览）
   */
  async function httpRequest(url, options) {
    const opts = options || {};
    const method = String(opts.method || "GET").toUpperCase();
    const headers = opts.headers || {};
    const body = opts.body !== undefined && opts.body !== null ? String(opts.body) : "";
    const timeoutMs = Math.max(1500, Math.min(30000, opts.timeoutMs || 7000));

    if (hasNativeHttp()) {
      const reqId = "nh_" + (++_reqSeq) + "_" + Date.now();
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          _pendingHttp.delete(reqId);
          resolve({ ok: false, status: 0, body: "", error: "Request timeout" });
        }, timeoutMs + 1500);
        _pendingHttp.set(reqId, { resolve, timer });
        try {
          root.NovaNative.httpRequest(reqId, url, method, JSON.stringify(headers), body, timeoutMs);
        } catch (e) {
          clearTimeout(timer);
          _pendingHttp.delete(reqId);
          resolve({ ok: false, status: 0, body: "", error: String(e && e.message || e) });
        }
      });
    }

    // 浏览器标准 fetch 回退
    const fetchOnce = async (targetUrl, customHdrs) => {
      const ctrl = typeof AbortController === "function" ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const safeHeaders = {};
        for (const [k, v] of Object.entries(customHdrs || {})) {
          // 浏览器禁止前端脚本设置 User-Agent / Referer / Origin 头
          if (/^(?:user-agent|referer|origin|host)$/i.test(k)) continue;
          safeHeaders[k] = v;
        }
        const resp = await fetch(targetUrl, {
          method,
          headers: safeHeaders,
          body: (method === "POST" || method === "PUT") && body ? body : undefined,
          signal: ctrl ? ctrl.signal : undefined,
        });
        const txt = await resp.text();
        return { ok: resp.ok, status: resp.status, body: txt, finalUrl: resp.url || targetUrl };
      } finally {
        if (t) clearTimeout(t);
      }
    };

    try {
      return await fetchOnce(url, headers);
    } catch (err) {
      if (method === "GET" && !headers.Authorization && /^https?:\/\//i.test(url)) {
        try {
          const proxyUrl = "https://api.allorigins.win/raw?url=" + encodeURIComponent(url);
          return await fetchOnce(proxyUrl, {});
        } catch {}
      }
      return { ok: false, status: 0, body: "", error: String(err && err.message || err) };
    }
  }

  async function fetchText(url, opts) {
    const r = await httpRequest(url, opts);
    if (!r || (!r.ok && !r.body)) {
      throw new Error((r && r.error) || `HTTP ${(r && r.status) || 0}`);
    }
    return r.body || "";
  }

  async function fetchJson(url, opts) {
    const txt = await fetchText(url, opts);
    const data = Importer.parseLooseJson(txt);
    if (!data) throw new Error("Invalid JSON response");
    return data;
  }

  /* ==================== 2. IndexedDB 本地缓存空间管理器（附内存回退） ==================== */
  const DB_NAME = "novahub_v3_cache";
  const STORE_NAME = "kv";
  let _dbPromise = null;
  const _memCache = new Map();

  function openCacheDb() {
    if (_dbPromise) return _dbPromise;
    if (!root || !root.indexedDB) {
      _dbPromise = Promise.resolve(null);
      return _dbPromise;
    }
    _dbPromise = new Promise((resolve) => {
      try {
        const req = root.indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: "key" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return _dbPromise;
  }

  const NovaCache = {
    async get(key) {
      const now = Date.now();
      if (_memCache.has(key)) {
        const item = _memCache.get(key);
        if (item.exp > now) return item.value;
        _memCache.delete(key);
      }
      const db = await openCacheDb();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const req = tx.objectStore(STORE_NAME).get(key);
          req.onsuccess = () => {
            const row = req.result;
            if (!row || (row.exp && row.exp <= now)) {
              resolve(null);
              return;
            }
            resolve(row.value);
          };
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    },

    async set(key, value, ttlMs, category) {
      const now = Date.now();
      const ttl = Math.max(5000, ttlMs || 15 * 60 * 1000);
      let rawLen = 64;
      try {
        rawLen = JSON.stringify(value).length * 2;
      } catch {}
      const record = {
        key,
        value,
        category: category || "general",
        size: rawLen,
        at: now,
        exp: now + ttl,
      };
      _memCache.set(key, record);
      if (_memCache.size > 150) {
        const firstKey = _memCache.keys().next().value;
        if (firstKey) _memCache.delete(firstKey);
      }
      const db = await openCacheDb();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).put(record);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    },

    async stats() {
      const summary = {
        totalBytes: 0,
        totalEntries: 0,
        vodBytes: 0,
        musicBytes: 0,
        localStorageBytes: 0,
      };
      try {
        if (root && root.localStorage) {
          for (let i = 0; i < root.localStorage.length; i++) {
            const k = root.localStorage.key(i) || "";
            const v = root.localStorage.getItem(k) || "";
            summary.localStorageBytes += (k.length + v.length) * 2;
          }
        }
      } catch {}

      const db = await openCacheDb();
      if (!db) {
        for (const row of _memCache.values()) {
          summary.totalEntries++;
          summary.totalBytes += row.size || 0;
          if (row.category === "vod") summary.vodBytes += row.size || 0;
          if (row.category === "music") summary.musicBytes += row.size || 0;
        }
        return summary;
      }
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const req = tx.objectStore(STORE_NAME).getAll();
          req.onsuccess = () => {
            const rows = req.result || [];
            for (const row of rows) {
              const sz = row.size || 0;
              summary.totalEntries++;
              summary.totalBytes += sz;
              if (row.category === "vod") summary.vodBytes += sz;
              else if (row.category === "music") summary.musicBytes += sz;
            }
            resolve(summary);
          };
          req.onerror = () => resolve(summary);
        } catch {
          resolve(summary);
        }
      });
    },

    async clearTemp() {
      _memCache.clear();
      try {
        if (root && root.sessionStorage) root.sessionStorage.clear();
      } catch {}
      const db = await openCacheDb();
      if (!db) return true;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    },
  };

  /* ==================== 3. 本地影视多源并发聚合引擎 ==================== */
  const TRAD_MAP = {
    "資": "资", "源": "源", "影": "影", "視": "视", "動": "动", "畫": "画",
    "漫": "漫", "網": "网", "國": "国", "語": "语", "無": "无", "盡": "尽",
    "極": "极", "樂": "乐", "紅": "红", "閃": "闪", "電": "电", "點": "点",
    "庫": "库", "頻": "频", "愛": "爱", "歡": "欢", "雲": "云", "劇": "剧",
  };

  function toSimp(str) {
    return String(str || "").replace(/[資源影視動畫漫網國語無盡極樂紅閃電點庫頻愛歡雲劇]/g, (c) => TRAD_MAP[c] || c);
  }

  /** 归一化片名用于跨源合并同一部作品（保留季数区分，防止把第一季和第二季错并成同一张卡！） */
  function normalizeVodTitleKey(title) {
    let s = toSimp(title).toLowerCase().trim();
    const badge = Importer.extractSeasonBadge(s);
    s = s
      .replace(/(?:1080p|720p|4k|hd|bd|tc|ts|uhd|国语|粤语|中字|未删减版?|完整版|抢先版)/gi, "")
      .replace(/[\s·•:：\-—_/\\()（）【】\[\]《》<>!！?？,，.。'"]+/g, "");
    return badge ? `${s}__${badge.toLowerCase()}` : s;
  }

  /** 将各采集站五花八门的 type_name 精准归入五大标准分类频道 */
  function classifyVodSection(typeName, vodName) {
    const t = toSimp(`${typeName || ""}`).toLowerCase();
    const n = toSimp(`${vodName || ""}`).toLowerCase();
    if (/短剧|爽剧|微短剧|女频|男频|战神|赘婿/.test(t) || /短剧/.test(n)) return "short";
    if (/动漫|动画|番剧|国漫|日漫|美漫|里番|少儿|儿童/.test(t)) return "anime";
    if (/综艺|真人秀|脱口秀|晚会|选秀|演唱会/.test(t)) return "variety";
    if (/剧|连续剧|国产|内地|陆剧|港剧|香港剧|台剧|台湾剧|韩剧|韩国剧|日剧|日本剧|美剧|欧美剧|泰剧|海外剧/.test(t) && !/剧情片|喜剧片|动作片/.test(t)) {
      return "tv";
    }
    if (/片|电影|动作|喜剧|爱情|科幻|恐怖|剧情|战争|悬疑|犯罪|奇幻|冒险|惊悚|灾难|纪录|动画电影|邵氏|经典/.test(t)) {
      return "movie";
    }
    return "other";
  }

  /** 兼容旧版 c: 前缀及平板数据库 s_* 哈希源 ID 的源解析器 */
  function resolveVodSource(srcId, sources) {
    const list = Array.isArray(sources) ? sources : [];
    if (!srcId) return list[0] || null;
    const raw = String(srcId).trim();
    const stripped = raw.replace(/^c:/, "");
    const aliasMap = (root && root.__NH_LEGACY_SRC_ALIAS__) || {};
    const targetId = aliasMap[stripped] || stripped;
    return (
      list.find((s) => s.id === raw || s.id === stripped || s.id === targetId) ||
      list.find((s) => `c:${s.id}` === raw) ||
      null
    );
  }

  /** 将苹果 CMS 单条 vod 记录标准化为前端卡片对象 */
  function normalizeMacVodItem(vod, src) {
    if (!vod || typeof vod !== "object" || !src) return null;
    const id = String(vod.vod_id !== undefined ? vod.vod_id : (vod.id || "")).trim();
    const name = String(vod.vod_name || vod.name || "").trim();
    if (!id || !name) return null;
    const typeName = String(vod.type_name || vod.typeName || "").trim();
    const pic = String(vod.vod_pic || vod.pic || "").trim();
    const remark = String(vod.vod_remarks || vod.remark || "").trim();
    const year = String(vod.vod_year || vod.year || "").trim();
    const area = String(vod.vod_area || vod.area || "").trim();
    const lang = String(vod.vod_lang || vod.lang || "").trim();
    const seasonBadge = Importer.extractSeasonBadge(name) || Importer.extractSeasonBadge(remark);
    return {
      id,
      srcId: src.id,
      srcName: src.name,
      name,
      pic,
      remark,
      year: /^[12]\d{3}$/.test(year) ? year : "",
      area,
      lang,
      typeName,
      section: classifyVodSection(typeName, name),
      seasonBadge,
      routes: [{ srcId: src.id, srcName: src.name, id, remark }],
    };
  }

  /** 合并来自多个片源的同名同季影片，聚合多条备用播放线路 */
  function mergeVodCards(items) {
    const map = new Map();
    const out = [];
    for (const item of items) {
      if (!item) continue;
      const key = normalizeVodTitleKey(item.name);
      if (!key) continue;
      if (!map.has(key)) {
        const clone = {
          ...item,
          routes: [...(item.routes || [{ srcId: item.srcId, srcName: item.srcName, id: item.id, remark: item.remark }])],
        };
        map.set(key, clone);
        out.push(clone);
      } else {
        const target = map.get(key);
        if (!target.pic && item.pic) target.pic = item.pic;
        if (!target.year && item.year) target.year = item.year;
        if (!target.typeName && item.typeName) target.typeName = item.typeName;
        if (!target.remark && item.remark) target.remark = item.remark;
        if (!target.seasonBadge && item.seasonBadge) target.seasonBadge = item.seasonBadge;
        const incomingRoutes = item.routes || [{ srcId: item.srcId, srcName: item.srcName, id: item.id, remark: item.remark }];
        for (const r of incomingRoutes) {
          if (!target.routes.some((x) => x.srcId === r.srcId && String(x.id) === String(r.id))) {
            target.routes.push(r);
          }
        }
      }
    }
    return out;
  }

  /** 解析苹果 CMS vod_play_from / vod_play_url 并智能优选高清 m3u8/mp4 直链线路 */
  function parseVodPlayGroups(vodPlayFrom, vodPlayUrl) {
    const fromArr = String(vodPlayFrom || "").split("$$$");
    const urlArr = String(vodPlayUrl || "").split("$$$");
    const groups = [];

    for (let i = 0; i < urlArr.length; i++) {
      const rawGroup = String(urlArr[i] || "").trim();
      if (!rawGroup) continue;
      const groupName = String(fromArr[i] || `线路${i + 1}`).trim() || `线路${i + 1}`;
      const episodes = [];
      let directMediaCount = 0;

      for (const seg of rawGroup.split("#")) {
        const s = seg.trim();
        if (!s) continue;
        const idx = s.indexOf("$");
        const epName = idx >= 0 ? s.slice(0, idx).trim() : `第${episodes.length + 1}集`;
        const epUrl = idx >= 0 ? s.slice(idx + 1).trim() : s;
        if (!/^https?:\/\//i.test(epUrl)) continue;
        if (/\.(?:m3u8|mp4|flv|mkv|webm)(?:$|\?|&)/i.test(epUrl)) {
          directMediaCount++;
        }
        episodes.push({ name: epName || `第${episodes.length + 1}集`, url: epUrl });
      }

      if (!episodes.length) continue;
      let score = directMediaCount > 0 ? 100 : 10;
      if (/m3u8/i.test(groupName)) score += 30;
      if (/4k|蓝光|1080|超清|极速|官方/i.test(groupName)) score += 15;
      score += Math.min(20, episodes.length * 0.2);

      groups.push({
        name: groupName,
        episodes,
        isDirect: directMediaCount > 0,
        score,
      });
    }

    // 若存在至少一组 m3u8/mp4 直链播放组，则剔除纯 HTML 套壳解析组，防止点播黑屏！
    const hasDirect = groups.some((g) => g.isDirect);
    const filtered = hasDirect ? groups.filter((g) => g.isDirect) : groups;
    filtered.sort((a, b) => b.score - a.score);
    return filtered;
  }

  /** 挑选启用且通过成人过滤策略的优选片源（按测速延迟升序） */
  function selectActiveVodSources(allSources, allowAdult) {
    const list = (Array.isArray(allSources) ? allSources : []).filter((s) => {
      if (!s || s.enabled === false || !s.api) return false;
      if (!allowAdult && Importer.isAdultSource(s)) return false;
      return true;
    });
    list.sort((a, b) => {
      const aAlive = a.alive === true ? 0 : (a.alive === false ? 2 : 1);
      const bAlive = b.alive === true ? 0 : (b.alive === false ? 2 : 1);
      if (aAlive !== bAlive) return aAlive - bAlive;
      return (a.latency || 5000) - (b.latency || 5000);
    });
    return list;
  }

  /**
   * 拉取单个苹果 CMS 源的原生分类列表（优先读取 ac=list 的 class 字段，若缺失则回退 ac=detail 并按 18+ 规则过滤）。
   */
  async function fetchVodSourceCategories(src, options) {
    if (!src || !src.api) return [];
    const opts = options || {};
    const allowAdult = !!opts.allowAdult;
    const forceRefresh = !!opts.forceRefresh;
    const cacheKey = `vod_cats:${src.id}:${allowAdult ? 1 : 0}`;
    if (!forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) return cached;
    }

    const sep = src.api.includes("?") ? "&" : "?";
    const timeoutMs = Math.max(6500, opts.timeoutMs || 7000);
    let data = null;
    try {
      data = await fetchJson(`${src.api}${sep}ac=list&pg=1`, { timeoutMs });
    } catch {}
    if (!data || !Array.isArray(data.class) || !data.class.length) {
      try {
        data = await fetchJson(`${src.api}${sep}ac=detail&pg=1`, { timeoutMs });
      } catch {}
    }
    const rawCats = (data && Array.isArray(data.class)) ? data.class : [];
    const cats = [];
    const seen = new Set();
    for (const c of rawCats) {
      if (!c) continue;
      const id = String(c.type_id !== undefined ? c.type_id : (c.id || "")).trim();
      const name = String(c.type_name || c.name || "").trim();
      if (!id || !name || seen.has(id)) continue;
      if (!allowAdult && Importer.isAdultCategory(name)) continue;
      seen.add(id);
      const pid = String(c.type_pid !== undefined ? c.type_pid : (c.pid !== undefined ? c.pid : "")).trim();
      cats.push({
        id,
        pid,
        name,
        section: classifyVodSection(name, ""),
      });
    }
    if (cats.length > 0) {
      await NovaCache.set(cacheKey, cats, 2 * 3600 * 1000, "vod");
    }
    return cats;
  }

  /** 为多源聚合的大类筛选在各源原生分类中生成按优先级排序的候选分类 ID 列表（防止父分类为空壳时加载失败） */
  function pickCandidateTypeIdsForSection(cats, section) {
    if (!Array.isArray(cats) || !cats.length || !section || section === "all") return [];
    const exactPrefer = {
      tv: /^(?:电视剧|连续剧|国产剧|内地剧|陆剧)$/,
      movie: /^(?:电影|电影片|动作片|剧情片|喜剧片)$/,
      anime: /^(?:动漫|动画|国产动漫|日本动漫|动漫电影|番剧)$/,
      variety: /^(?:综艺|内地综艺|日韩综艺|欧美综艺|真人秀)$/,
      short: /^(?:短剧|爽剧|微短剧|热门短剧|现代都市)$/,
    }[section];
    const out = [];
    const pushId = (id) => {
      if (id && !out.includes(id)) out.push(id);
    };
    if (exactPrefer) {
      for (const c of cats) {
        if (exactPrefer.test(c.name)) pushId(c.id);
      }
    }
    for (const c of cats) {
      if (c.section === section) pushId(c.id);
    }
    return out.slice(0, 4);
  }

  /** 为多源聚合的大类筛选在各源原生分类中选择最贴合的主分类 ID */
  function pickPrimaryTypeIdForSection(cats, section) {
    const list = pickCandidateTypeIdsForSection(cats, section);
    return list[0] || "";
  }

  /**
   * 首页多源并发或单源推荐流：
   * - 单源传 typeId 时直接请求 `&t=<typeId>` 拉取真实原生分类，不再内存误过滤；
   * - 多源聚合选择大类时自动匹配各源真实 `type_id` 带着 `&t=` 并发拉取。
   */
  async function fetchVodHomeFeed(options) {
    const opts = options || {};
    const allowAdult = !!opts.allowAdult;
    const section = opts.section || "all";
    const rawTypeId = String(opts.typeId || "").trim();
    const typeId = rawTypeId && rawTypeId !== "all" ? rawTypeId : "";
    const page = Math.max(1, opts.page || 1);
    const forceRefresh = !!opts.forceRefresh;
    const preferredSrcId = opts.sourceId || "";
    const reqTimeout = Math.max(6500, opts.timeoutMs || 6500);

    let activeSources = selectActiveVodSources(opts.sources || [], allowAdult);
    const isSingleSource = !!(preferredSrcId && preferredSrcId !== "all");
    if (isSingleSource) {
      const pinned = resolveVodSource(preferredSrcId, activeSources);
      if (pinned) activeSources = [pinned];
    }
    if (!activeSources.length) return { items: [], hasMore: false, usedSources: [], sourceOkCount: 0 };

    const pickCount = isSingleSource ? 1 : Math.min(5, activeSources.length);
    const picked = activeSources.slice(0, pickCount);
    const cacheKey = `vod_home_v2:${allowAdult ? 1 : 0}:${preferredSrcId || "auto"}:${typeId || section}:p${page}:${picked.map((s) => s.id).join(",")}`;

    if (!forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
        return cached;
      }
    }

    const collected = [];
    let sourceOkCount = 0;
    let resolvedTypeId = typeId;
    let resolvedTypeName = "";

    const pullSourceList = async (src, tid, pg) => {
      const sep = src.api.includes("?") ? "&" : "?";
      const tParam = tid ? `&t=${encodeURIComponent(tid)}` : "";
      const data = await fetchJson(`${src.api}${sep}ac=detail${tParam}&pg=${pg}`, { timeoutMs: reqTimeout });
      if (!data || !Array.isArray(data.list)) return { ok: false, items: [] };
      const items = [];
      for (const rawVod of data.list) {
        const card = normalizeMacVodItem(rawVod, src);
        if (!card) continue;
        if (!allowAdult && Importer.isAdultItem(card)) continue;
        items.push(card);
      }
      return { ok: true, items };
    };

    if (isSingleSource) {
      const src = picked[0];
      try {
        const firstTry = await pullSourceList(src, typeId, page);
        if (firstTry.ok) sourceOkCount = 1;
        if (firstTry.items.length > 0) {
          collected.push(...firstTry.items);
        } else if (page === 1) {
          // 默认无参或所选父分类返回为空（如首页被 18+ 过滤清空或父级为空壳）→ 自动读取该源真实原生分类并兜底拉取首个非空分类
          const cats = await fetchVodSourceCategories(src, { allowAdult, timeoutMs: reqTimeout }).catch(() => []);
          if (cats.length > 0) {
            let candidates = [];
            if (typeId) {
              const curCat = cats.find((c) => c.id === typeId);
              const children = cats.filter((c) => c.pid && c.pid === typeId && c.id !== typeId);
              const sameSec = curCat ? cats.filter((c) => c.section === curCat.section && c.id !== typeId) : [];
              candidates = [...children, ...sameSec];
            } else {
              // 优先尝试含具体影视内容的子分类（非纯父级容器），再回退全部分类
              const parentIds = new Set(cats.map((c) => c.pid).filter((p) => p && p !== "0"));
              const leafCats = cats.filter((c) => !parentIds.has(c.id));
              candidates = leafCats.length ? [...leafCats, ...cats.filter((c) => parentIds.has(c.id))] : cats;
            }
            const tried = new Set(typeId ? [typeId] : []);
            for (const cand of candidates.slice(0, 5)) {
              if (!cand || !cand.id || tried.has(cand.id)) continue;
              tried.add(cand.id);
              try {
                const retry = await pullSourceList(src, cand.id, 1);
                if (retry.ok) sourceOkCount = 1;
                if (retry.items.length > 0) {
                  collected.push(...retry.items);
                  resolvedTypeId = cand.id;
                  resolvedTypeName = cand.name || "";
                  break;
                }
              } catch {}
            }
          }
        }
      } catch {}
    } else if (section === "all") {
      await Promise.all(
        picked.map(async (src) => {
          try {
            const res = await pullSourceList(src, "", page);
            if (res.ok) sourceOkCount++;
            if (res.items.length > 0) {
              collected.push(...res.items);
            } else if (page === 1) {
              const cats = await fetchVodSourceCategories(src, { allowAdult, timeoutMs: reqTimeout }).catch(() => []);
              if (cats.length > 0) {
                const retry = await pullSourceList(src, cats[0].id, 1).catch(() => ({ ok: false, items: [] }));
                if (retry.ok && !res.ok) sourceOkCount++;
                if (retry.items.length > 0) collected.push(...retry.items);
              }
            }
          } catch {}
        })
      );
    } else {
      // 多源聚合按大类浏览：先读取各源原生分类映射出候选 type_id 列表，主分类为空时自动尝试同大类子分类
      const catPairs = await Promise.all(
        picked.map(async (src) => {
          try {
            const cats = await fetchVodSourceCategories(src, { allowAdult, timeoutMs: reqTimeout });
            return { src, typeIds: pickCandidateTypeIdsForSection(cats, section) };
          } catch {
            return { src, typeIds: [] };
          }
        })
      );
      const matchedPairs = catPairs.filter((p) => p.typeIds.length > 0);
      if (matchedPairs.length > 0) {
        await Promise.all(
          matchedPairs.map(async ({ src, typeIds }) => {
            let okOnce = false;
            for (const tid of typeIds.slice(0, 2)) {
              try {
                const res = await pullSourceList(src, tid, page);
                if (res.ok && !okOnce) { okOnce = true; sourceOkCount++; }
                if (res.items.length > 0) {
                  collected.push(...res.items);
                  break;
                }
              } catch {}
            }
          })
        );
      } else {
        // 所有源均未提供原生分类时回退到首页分页 + 客户端分类过滤
        await Promise.all(
          picked.map(async (src) => {
            try {
              const res = await pullSourceList(src, "", page);
              if (res.ok) sourceOkCount++;
              for (const card of res.items) {
                if (card.section !== section) continue;
                collected.push(card);
              }
            } catch {}
          })
        );
      }
    }

    const merged = mergeVodCards(collected);
    const payload = {
      items: merged,
      hasMore: isSingleSource ? collected.length >= 16 : collected.length >= 12,
      usedSources: picked.map((s) => ({ id: s.id, name: s.name })),
      sourceOkCount,
      resolvedTypeId,
      resolvedTypeName,
    };
    if (merged.length > 0) {
      await NovaCache.set(cacheKey, payload, 20 * 60 * 1000, "vod");
    }
    return payload;
  }

  /**
   * 多源并发流式搜索（快源先出结果实时回调 onPartial，同名同季自动合并多线路）
   */
  async function searchVodMulti(keyword, options) {
    const q = String(keyword || "").trim();
    if (!q) return [];
    const opts = options || {};
    const allowAdult = !!opts.allowAdult;
    const concurrency = Math.max(2, Math.min(14, opts.concurrency || 8));
    const timeoutMs = Math.max(2000, Math.min(12000, opts.timeoutMs || 5000));
    const onPartial = typeof opts.onPartial === "function" ? opts.onPartial : null;
    const signal = opts.signal || null;

    const activeSources = selectActiveVodSources(opts.sources || [], allowAdult).slice(0, opts.maxSources || 24);
    if (!activeSources.length) return [];

    const cacheKey = `vod_search:${allowAdult ? 1 : 0}:${q.toLowerCase()}:${activeSources.length}`;
    if (!opts.forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) {
        if (onPartial) onPartial(cached, true);
        return cached;
      }
    }

    const rawMatches = [];
    let cursor = 0;
    const qLower = toSimp(q).toLowerCase();

    const rankCards = (cards) => {
      return cards.slice().sort((a, b) => {
        const an = toSimp(a.name).toLowerCase();
        const bn = toSimp(b.name).toLowerCase();
        const aExact = an === qLower ? 2 : (an.startsWith(qLower) ? 1 : 0);
        const bExact = bn === qLower ? 2 : (bn.startsWith(qLower) ? 1 : 0);
        if (aExact !== bExact) return bExact - aExact;
        const aRoutes = (a.routes || []).length;
        const bRoutes = (b.routes || []).length;
        if (aRoutes !== bRoutes) return bRoutes - aRoutes;
        return String(b.year || "").localeCompare(String(a.year || ""));
      });
    };

    async function worker() {
      while (cursor < activeSources.length) {
        if (signal && signal.aborted) return;
        const src = activeSources[cursor++];
        try {
          const sep = src.api.includes("?") ? "&" : "?";
          // 优先 ac=detail 一次拿到封面图与备注，部分老站不支持 detail 搜索时自动降级 ac=list
          let data = await fetchJson(`${src.api}${sep}ac=detail&wd=${encodeURIComponent(q)}`, { timeoutMs });
          if (!data || !Array.isArray(data.list)) {
            data = await fetchJson(`${src.api}${sep}ac=list&wd=${encodeURIComponent(q)}`, { timeoutMs: 3500 });
          }
          const list = (data && Array.isArray(data.list)) ? data.list : [];
          let added = false;
          for (const rawVod of list) {
            const card = normalizeMacVodItem(rawVod, src);
            if (!card) continue;
            if (!allowAdult && Importer.isAdultItem(card)) continue;
            rawMatches.push(card);
            added = true;
          }
          if (added && onPartial && !(signal && signal.aborted)) {
            onPartial(rankCards(mergeVodCards(rawMatches)), false);
          }
        } catch {}
      }
    }

    const workers = [];
    for (let i = 0; i < Math.min(concurrency, activeSources.length); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    const finalCards = rankCards(mergeVodCards(rawMatches));
    if (finalCards.length > 0 && !(signal && signal.aborted)) {
      await NovaCache.set(cacheKey, finalCards, 15 * 60 * 1000, "vod");
    }
    return finalCards;
  }

  /**
   * 拉取单部影片完整详情与多线路剧集（自动聚合备用片源 routes）
   */
  async function fetchVodDetail(srcId, vodId, allSources, knownRoutes) {
    const primarySrc = resolveVodSource(srcId, allSources);
    if (!primarySrc) throw new Error("未找到对应的影视源，请在导源中心检查片源");

    const fetchSingleRoute = async (sObj, vId) => {
      const sep = sObj.api.includes("?") ? "&" : "?";
      const data = await fetchJson(`${sObj.api}${sep}ac=detail&ids=${encodeURIComponent(vId)}`, { timeoutMs: 6500 });
      const vod = data && Array.isArray(data.list) ? data.list[0] : null;
      if (!vod) return null;
      const groups = parseVodPlayGroups(vod.vod_play_from, vod.vod_play_url);
      return { vod, groups, src: sObj };
    };

    const mainRes = await fetchSingleRoute(primarySrc, vodId);
    if (!mainRes) throw new Error("该片源暂时无响应，请尝试切换其他线路");

    const vod = mainRes.vod;
    const allGroups = mainRes.groups.map((g) => ({
      ...g,
      name: `${primarySrc.name} · ${g.name}`,
      srcId: primarySrc.id,
      vodId: String(vodId),
    }));

    // 若存在同名聚合的其他片源路线，后台一并拉取前 3 条备用源线路，方便播放卡顿时一键秒切！
    const extraRoutes = (Array.isArray(knownRoutes) ? knownRoutes : [])
      .filter((r) => r && !(resolveVodSource(r.srcId, allSources)?.id === primarySrc.id && String(r.id) === String(vodId)))
      .slice(0, 3);

    if (extraRoutes.length > 0) {
      const extras = await Promise.all(
        extraRoutes.map(async (r) => {
          const sObj = resolveVodSource(r.srcId, allSources);
          if (!sObj) return null;
          try {
            return await fetchSingleRoute(sObj, r.id);
          } catch {
            return null;
          }
        })
      );
      for (const ex of extras) {
        if (!ex || !ex.groups.length) continue;
        for (const g of ex.groups.slice(0, 2)) {
          allGroups.push({
            ...g,
            name: `${ex.src.name} · ${g.name}`,
            srcId: ex.src.id,
            vodId: String(ex.vod.vod_id || ""),
          });
        }
      }
    }

    const maxEpisodes = allGroups.reduce((mx, g) => Math.max(mx, g.episodes.length), 0);
    const cleanDesc = String(vod.vod_content || vod.vod_blurb || "暂无简介")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .trim();

    return {
      id: String(vod.vod_id || vodId),
      srcId: primarySrc.id,
      srcName: primarySrc.name,
      api: primarySrc.api,
      name: String(vod.vod_name || "").trim(),
      pic: String(vod.vod_pic || "").trim(),
      remark: String(vod.vod_remarks || "").trim(),
      year: String(vod.vod_year || "").trim(),
      area: String(vod.vod_area || "").trim(),
      lang: String(vod.vod_lang || "").trim(),
      typeName: String(vod.type_name || "").trim(),
      actor: String(vod.vod_actor || "").trim(),
      director: String(vod.vod_director || "").trim(),
      desc: cleanDesc || "暂无简介",
      seasonBadge: Importer.extractSeasonBadge(vod.vod_name) || Importer.extractSeasonBadge(vod.vod_remarks),
      episodeCount: maxEpisodes,
      groups: allGroups,
    };
  }

  /** 一键从内置精选订阅与自定义订阅 URL 同步合并最新可用片源 */
  async function syncCuratedVodSubscriptions(existingSources, extraSubUrls) {
    const urls = [...new Set([...CURATED_SUBSCRIPTION_URLS, ...(extraSubUrls || [])])];
    let current = Array.isArray(existingSources) ? existingSources : [];
    let totalAdded = 0;

    const results = await Promise.all(
      urls.map(async (u) => {
        try {
          const txt = await fetchText(u, { timeoutMs: 7000 });
          return await Importer.parseAny(txt, { fetchText, autoFollowRepos: 2 });
        } catch {
          return null;
        }
      })
    );

    for (const r of results) {
      if (!r || !r.vodSources.length) continue;
      const merged = Importer.dedupeVodSources(current, r.vodSources);
      current = merged.list;
      totalAdded += merged.addedCount;
    }
    return { list: current, addedCount: totalAdded };
  }

  /** 将收藏剧集同步给 Android 原生后台 JobScheduler，以便出新集时弹系统状态栏提醒 */
  function syncNativeWatchList(likeItems, sources) {
    if (!root || !root.NovaNative || typeof root.NovaNative.syncWatchList !== "function") return;
    try {
      const watchItems = [];
      for (const item of (Array.isArray(likeItems) ? likeItems : []).slice(0, 25)) {
        if (!item || !item.id || !item.name) continue;
        const src = resolveVodSource(item.srcId, sources);
        if (!src || !src.api) continue;
        watchItems.push({
          key: `${src.id}:${item.id}`,
          srcId: src.id,
          vodId: String(item.id),
          api: src.api,
          name: String(item.name),
          count: Number(item.episodeCount || item.lastCount || 0),
          remark: String(item.remark || ""),
        });
      }
      root.NovaNative.syncWatchList(JSON.stringify(watchItems));
    } catch {}
  }

  /* ==================== 4. 本地多音源无损音乐与歌单导入引擎 ==================== */
  const MUSIC_SRC_KEY = "nh_music_sources_v3";

  function decodeHtmlEntities(str) {
    return String(str || "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .trim();
  }

  function getMusicSources() {
    let saved = [];
    try {
      if (root && root.localStorage) {
        const raw = root.localStorage.getItem(MUSIC_SRC_KEY);
        if (raw) saved = JSON.parse(raw) || [];
      }
    } catch {}

    const map = new Map();
    for (const b of BUILTIN_MUSIC_SOURCES) {
      map.set(b.id, { ...b });
    }
    for (const s of (Array.isArray(saved) ? saved : [])) {
      if (!s || !s.id) continue;
      if (map.has(s.id)) {
        map.set(s.id, { ...map.get(s.id), enabled: s.enabled !== false });
      } else if (s.api) {
        map.set(s.id, {
          id: s.id,
          name: s.name || Importer.friendlyNameFromUrl(s.api, "自定义音源"),
          kind: s.kind || "meting",
          server: s.server || "netease",
          api: s.api,
          builtin: false,
          enabled: s.enabled !== false,
        });
      }
    }
    return [...map.values()];
  }

  function saveMusicSources(list) {
    try {
      if (root && root.localStorage) {
        root.localStorage.setItem(MUSIC_SRC_KEY, JSON.stringify(list || []));
      }
    } catch {}
  }

  function addCustomMusicSources(incoming) {
    const cur = getMusicSources();
    const seenApi = new Set(cur.map((x) => Importer.canonicalApiKey(x.api)));
    let added = 0;
    for (const m of (incoming || [])) {
      if (!m || !m.api) continue;
      const k = Importer.canonicalApiKey(m.api);
      if (!k || seenApi.has(k)) continue;
      seenApi.add(k);
      cur.push({
        id: m.id || Importer.makeSourceId(m.api),
        name: m.name || Importer.friendlyNameFromUrl(m.api, "Meting音源"),
        kind: m.kind || "meting",
        server: m.server || "netease",
        api: m.api,
        builtin: false,
        enabled: true,
      });
      added++;
    }
    saveMusicSources(cur);
    return { list: cur, addedCount: added };
  }

  function upgradeHttps(url) {
    const s = String(url || "").trim();
    return s.startsWith("http://") ? "https://" + s.slice(7) : s;
  }

  /** 酷我曲库直连搜索（利用零 eval 宽松 JSON 解析器解码酷我单引号响应） */
  async function searchKuwoDirect(query, limit) {
    const q = String(query || "").trim();
    if (!q) return [];
    const rn = Math.max(1, Math.min(60, limit || 35));
    const url = `http://search.kuwo.cn/r.s?all=${encodeURIComponent(q)}&ft=music&newsearch=1&alflac=1&itemset=web_2013&client=kt&cluster=0&pn=0&rn=${rn}&vermerge=1&rformat=json&encoding=utf8&show_copyright_off=0&pcmp4=1&ver=mbox&vipver=MUSIC_8.7.6.0.BCS31`;
    const txt = await fetchText(url, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 5500 });
    const data = Importer.parseLooseJson(txt);
    if (!data || !Array.isArray(data.abslist)) return [];
    const out = [];
    for (const it of data.abslist) {
      if (String(it.ONLINE || "1") === "0") continue;
      if (!String(it.N_MINFO || "").trim()) continue;
      const rid = String(it.MUSICRID || "").replace("MUSIC_", "").trim();
      if (!rid) continue;
      const picShort = String(it.web_albumpic_short || "");
      const pic = picShort ? `https://img2.kuwo.cn/star/albumcover/${picShort.replace("120/", "500/")}` : "";
      out.push({
        id: rid,
        name: decodeHtmlEntities(it.SONGNAME || it.NAME),
        artist: decodeHtmlEntities(it.ARTIST).replace(/\\u0026|\\&|\\\/|&/g, " / ").replace(/\s*\/\s*/g, " / ").replace(/^\/+|\/+$/g, "").trim(),
        album: decodeHtmlEntities(it.ALBUM) || "单曲收录",
        source: "kuwo",
        pic,
        url: "",
        lrc: "",
      });
    }
    return out;
  }

  /** GDStudio 多平台聚合音源搜索 */
  async function searchGdStudio(srcCfg, query, limit) {
    const server = srcCfg.server || "netease";
    const cnt = Math.max(1, Math.min(50, limit || 25));
    const sep = srcCfg.api.includes("?") ? "&" : "?";
    const url = `${srcCfg.api}${sep}types=search&source=${encodeURIComponent(server)}&name=${encodeURIComponent(query)}&count=${cnt}&pages=1`;
    const arr = await fetchJson(url, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 6500 });
    if (!Array.isArray(arr)) return [];
    return arr
      .map((it) => {
        if (!it || !it.id || !it.name) return null;
        const artist = Array.isArray(it.artist) ? it.artist.join(" / ") : String(it.artist || "");
        return {
          id: String(it.id),
          picId: String(it.pic_id || it.id || ""),
          lyricId: String(it.lyric_id || it.id || ""),
          name: decodeHtmlEntities(it.name),
          artist: decodeHtmlEntities(artist),
          album: decodeHtmlEntities(it.album || "单曲收录"),
          source: `gd:${server}`,
          apiBase: srcCfg.api,
          pic: "",
          url: "",
          lrc: "",
        };
      })
      .filter(Boolean);
  }

  /** 通用 Meting API 搜索（兼容用户导入的任意自建或第三方 Meting 接口） */
  async function searchMetingSource(srcCfg, query, limit) {
    const server = srcCfg.server || "netease";
    const sep = srcCfg.api.includes("?") ? "&" : "?";
    const url = `${srcCfg.api}${sep}server=${encodeURIComponent(server)}&type=search&id=${encodeURIComponent(query)}`;
    const arr = await fetchJson(url, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 6500 });
    if (!Array.isArray(arr)) return [];
    return arr.slice(0, limit || 30).map((it, idx) => ({
      id: String(it.id || `${server}_${idx}_${Date.now()}`),
      name: decodeHtmlEntities(it.name || it.title || ""),
      artist: decodeHtmlEntities(it.artist || it.author || ""),
      album: decodeHtmlEntities(it.album || "单曲收录"),
      source: `meting:${srcCfg.id}`,
      apiBase: srcCfg.api,
      pic: upgradeHttps(it.pic || it.cover || ""),
      url: upgradeHttps(it.url || ""),
      lrc: it.lrc || "",
    })).filter((x) => x.name);
  }

  /** 多音源池智能聚合搜歌（主源优先 + 备用源并发兜底去重） */
  async function searchMusicTracks(query, options) {
    const q = String(query || "").trim();
    if (!q) return [];
    const opts = options || {};
    const limit = opts.limit || 40;
    const enabledSources = getMusicSources().filter((s) => s.enabled !== false);
    if (!enabledSources.length) return [];

    // 优先并发跑前 2 个启用音源，若全空则继续跑剩余备用源
    const runBatch = async (batch) => {
      const lists = await Promise.all(
        batch.map(async (s) => {
          try {
            if (s.kind === "kuwo") return await searchKuwoDirect(q, limit);
            if (s.kind === "gdstudio") return await searchGdStudio(s, q, Math.min(25, limit));
            return await searchMetingSource(s, q, Math.min(25, limit));
          } catch {
            return [];
          }
        })
      );
      const merged = [];
      const seen = new Set();
      for (const arr of lists) {
        for (const t of arr) {
          const key = `${t.name.toLowerCase().trim()}__${t.artist.toLowerCase().trim()}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(t);
        }
      }
      return merged;
    };

    let tracks = await runBatch(enabledSources.slice(0, 2));
    if (tracks.length === 0 && enabledSources.length > 2) {
      tracks = await runBatch(enabledSources.slice(2));
    }
    return tracks.slice(0, limit);
  }

  /** 酷我无损直连取流（999=2000kflac 逐级降级至 128kmp3） */
  async function resolveKuwoUrl(rid, br) {
    const chains = {
      "999": ["2000kflac", "320kmp3", "192kmp3", "128kmp3"],
      "320": ["320kmp3", "192kmp3", "128kmp3"],
      "192": ["192kmp3", "128kmp3"],
      "128": ["128kmp3"],
    };
    const steps = chains[String(br || "999")] || chains["999"];
    for (const brTry of steps) {
      try {
        const u = `http://nmobi.kuwo.cn/mobi.s?f=web&user=0&type=convert_url_with_sign&rid=${encodeURIComponent(rid)}&br=${brTry}&source=kwplayer_ar_5.1.0.0_B_jiakong_vh.apk`;
        const data = await fetchJson(u, { headers: { "User-Agent": "okhttp/3.10.0" }, timeoutMs: 4500 });
        const playUrl = data && data.data && data.data.url ? String(data.data.url) : "";
        if (playUrl) {
          return { url: upgradeHttps(playUrl), br: (data.data && data.data.bitrate) || brTry };
        }
      } catch {}
    }
    try {
      const u2 = `https://antiserver.kuwo.cn/anti.s?type=convert_url3&rid=${encodeURIComponent(rid)}&format=mp3`;
      const d2 = await fetchJson(u2, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 4500 });
      if (d2 && d2.url) return { url: upgradeHttps(d2.url), br: 128 };
    } catch {}
    return { url: "", br: 0 };
  }

  /** GDStudio 取播放直链与封面 */
  async function resolveGdStudioUrl(track, br) {
    const server = String(track.source || "gd:netease").split(":")[1] || "netease";
    const apiBase = track.apiBase || "https://music-api.gdstudio.xyz/api.php";
    const sep = apiBase.includes("?") ? "&" : "?";
    const brVal = String(br || "999") === "999" ? "999" : String(br || "320");
    const u = `${apiBase}${sep}types=url&source=${encodeURIComponent(server)}&id=${encodeURIComponent(track.id)}&br=${brVal}`;
    const data = await fetchJson(u, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 6000 });
    let pic = track.pic || "";
    if (!pic && track.picId) {
      try {
        const pu = `${apiBase}${sep}types=pic&source=${encodeURIComponent(server)}&id=${encodeURIComponent(track.picId)}&size=500`;
        const pd = await fetchJson(pu, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 4000 });
        if (pd && pd.url) pic = upgradeHttps(pd.url);
      } catch {}
    }
    return {
      url: data && data.url ? upgradeHttps(data.url) : "",
      br: (data && data.br) || brVal,
      pic,
    };
  }

  /** 严格评分匹配同曲目（区分 Live/伴奏/DJ/翻唱版本，绝不盲目兜底返回无关首条） */
  function pickBestTrackMatch(candidates, wantName, wantArtist) {
    if (!Array.isArray(candidates) || !candidates.length) return null;
    const rawNorm = (s) => toSimp(String(s || "")).toLowerCase().replace(/[\s\-_·.,，。'"!！?？:：]+/g, "");
    const stripParen = (s) => toSimp(String(s || ""))
      .replace(/[\(\[（【][^)\]）】]*[\)\]）】]/g, "")
      .toLowerCase()
      .replace(/[\s\-_·.,，。'"!！?？:：]+/g, "");
    const splitArtists = (s) => toSimp(String(s || ""))
      .toLowerCase()
      .split(/[\/&、,，;；\s]+|feat\.?|ft\.?/i)
      .map((x) => x.replace(/[\s\-_·.]+/g, ""))
      .filter((x) => x.length >= 1);
    const hardExcludeRe = /(伴奏|纯音乐|instrumental|karaoke|dj|remix|翻唱|cover|慢摇|加速版|0\.8x|1\.2x|铃声|片段)/i;
    const liveRe = /(live|现场|演唱会)/i;

    const wnRaw = rawNorm(wantName);
    const wnBase = stripParen(wantName) || wnRaw;
    if (!wnBase) return null;
    const wantHasHard = hardExcludeRe.test(String(wantName || ""));
    const wantHasLive = liveRe.test(String(wantName || ""));
    const wantArtists = splitArtists(wantArtist);

    let bestItem = null;
    let bestScore = -1;

    for (const c of candidates) {
      if (!c || !c.name) continue;
      // 硬性版本冲突：原曲不是伴奏/DJ/翻唱/纯音乐，绝不误配这些非原唱版本
      if (!wantHasHard && hardExcludeRe.test(String(c.name || ""))) continue;

      const cnRaw = rawNorm(c.name);
      const cnBase = stripParen(c.name) || cnRaw;
      if (!cnBase) continue;

      let nameScore = 0;
      if (cnRaw === wnRaw) nameScore = 100;
      else if (cnBase === wnBase) nameScore = 90;
      else if (cnBase.includes(wnBase) || wnBase.includes(cnBase)) {
        const ratio = Math.min(cnBase.length, wnBase.length) / Math.max(cnBase.length, wnBase.length);
        if (ratio >= 0.65) nameScore = Math.round(70 * ratio);
      }
      if (nameScore <= 0) continue;

      // Live 版本与录音室版时间轴差异大：原曲非 Live 时大幅降权
      if (!wantHasLive && liveRe.test(String(c.name || ""))) {
        nameScore -= 60;
      }

      let artistScore = 0;
      const candArtists = splitArtists(c.artist);
      if (wantArtists.length > 0) {
        if (candArtists.length > 0) {
          const hit = wantArtists.some((wa) => candArtists.some((ca) => ca === wa || (wa.length >= 2 && ca.includes(wa)) || (ca.length >= 2 && wa.includes(ca))));
          if (hit) artistScore = 60;
          else artistScore = -80; // 明确提供了歌手但完全不匹配，拒绝误配同名不同人的歌
        }
      }

      const total = nameScore + artistScore;
      if (total > bestScore) {
        bestScore = total;
        bestItem = c;
      }
    }

    // 最低置信度门槛：必须歌名匹配且未发生歌手/版本严重冲突，宁缺毋滥
    return bestScore >= 60 ? bestItem : null;
  }

  /**
   * 智能解析单曲可播放直链（支持无损 999 优先，若当前源下架自动跨音源换源续播！）
   */
  async function resolveMusicTrackUrl(track, bitrate) {
    if (!track) return { url: "", br: 0 };
    const br = String(bitrate || "999");
    const srcTag = String(track.source || "kuwo");

    // 1. 按曲目原属音源解析
    try {
      if (srcTag === "kuwo") {
        const r = await resolveKuwoUrl(track.id, br);
        if (r.url) return r;
      } else if (srcTag.startsWith("gd:")) {
        const r = await resolveGdStudioUrl(track, br);
        if (r.url) return r;
      } else if (track.url && /^https?:\/\//i.test(track.url)) {
        return { url: upgradeHttps(track.url), br: 320, pic: track.pic };
      }
    } catch {}

    // 2. 原音源无版权或失效 → 自动按「歌名 + 歌手」跨音源无感换源取流！
    const keyword = `${track.name || ""} ${track.artist || ""}`.trim();
    if (!keyword) return { url: "", br: 0 };

    const backups = getMusicSources().filter((s) => s.enabled !== false);
    for (const b of backups) {
      if (srcTag === "kuwo" && b.kind === "kuwo") continue;
      if (srcTag === `gd:${b.server}` && b.kind === "gdstudio") continue;
      try {
        let list = [];
        if (b.kind === "kuwo") list = await searchKuwoDirect(keyword, 6);
        else if (b.kind === "gdstudio") list = await searchGdStudio(b, keyword, 6);
        else list = await searchMetingSource(b, keyword, 6);
        const best = pickBestTrackMatch(list, track.name, track.artist);
        if (!best) continue;
        if (b.kind === "kuwo") {
          const r = await resolveKuwoUrl(best.id, br);
          if (r.url) return { ...r, pic: track.pic || best.pic, fallbackSource: b.name, fallbackTrack: best };
        } else if (b.kind === "gdstudio") {
          const r = await resolveGdStudioUrl(best, br);
          if (r.url) return { ...r, pic: track.pic || r.pic, fallbackSource: b.name, fallbackTrack: best };
        } else if (best.url) {
          return { url: best.url, br: 320, pic: track.pic || best.pic, fallbackSource: b.name, fallbackTrack: best };
        }
      } catch {}
    }
    return { url: "", br: 0 };
  }

  /** 多级精准歌词获取（优先按原曲目真实 ID 直取，避免按关键词盲搜导致歌词错歌或不同步） */
  async function fetchMusicLyric(track) {
    if (!track) return "";
    if (track.lrc && track.lrc.includes("[")) return track.lrc;
    const srcTag = String(track.source || "kuwo");
    const rawId = String(track.lyricId || track.id || "").trim();
    const cacheKey = `music_lrc_v2:${srcTag}:${rawId}:${(track.name || "").toLowerCase()}:${(track.artist || "").toLowerCase()}`;
    const cached = await NovaCache.get(cacheKey);
    if (typeof cached === "string" && cached.length > 10) return cached;

    let lrcText = "";
    const hasTimeline = (txt) => typeof txt === "string" && /\[\d{1,3}:\d{2}/.test(txt);

    // 1. 优先按曲目原属音源 + 真实 ID 直取（与音频流 100% 同版本同时间轴）
    if ((srcTag === "kuwo" || !track.source) && track.id && track.id !== "0") {
      try {
        const u = `http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(track.id)}`;
        const d = await fetchJson(u, { headers: { "User-Agent": UA_MOBILE }, timeoutMs: 3500 });
        const lrclist = (d && d.data && Array.isArray(d.data.lrclist)) ? d.data.lrclist : [];
        const lines = [];
        for (const item of lrclist) {
          const sec = parseFloat(item.time || 0) || 0;
          const mm = String(Math.floor(sec / 60)).padStart(2, "0");
          const ss = (sec % 60).toFixed(2).padStart(5, "0");
          const txt = decodeHtmlEntities(item.lineLyric || "");
          if (txt) lines.push(`[${mm}:${ss}]${txt}`);
        }
        if (lines.length) lrcText = lines.join("\n");
      } catch {}
    } else if (srcTag.startsWith("gd:") && rawId) {
      const server = srcTag.split(":")[1] || "netease";
      // 1a. 网易云数字 ID 直连官方歌词接口（低延迟且精确匹配原曲版本）
      if (server === "netease" && /^\d+$/.test(rawId)) {
        try {
          const hdr = { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" };
          const lu = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(rawId)}&lv=1&kv=1&tv=-1`;
          const ld = await fetchJson(lu, { headers: hdr, timeoutMs: 4000 });
          const cand = String((ld && ld.lrc && ld.lrc.lyric) || (ld && ld.tlyric && ld.tlyric.lyric) || "").trim();
          if (hasTimeline(cand)) lrcText = cand;
        } catch {}
      }
      // 1b. GDStudio 按原音源与原 lyricId/id 直取歌词
      if (!lrcText) {
        try {
          const apiBase = track.apiBase || "https://music-api.gdstudio.xyz/api.php";
          const sep = apiBase.includes("?") ? "&" : "?";
          const lu = `${apiBase}${sep}types=lyric&source=${encodeURIComponent(server)}&id=${encodeURIComponent(rawId)}`;
          const ld = await fetchJson(lu, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 5000 });
          const cand = String((ld && (ld.lyric || ld.tlyric)) || "").trim();
          if (hasTimeline(cand)) lrcText = cand;
        } catch {}
      }
    }

    // 2. 网易云官方公开接口严格按「歌名 + 歌手」检索 LRC（不匹配绝不兜底错歌）
    if (!lrcText && track.name) {
      try {
        const qStr = `${track.name} ${track.artist || ""}`.trim();
        const hdr = { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" };
        const su = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(qStr)}&type=1&limit=8`;
        const sd = await fetchJson(su, { headers: hdr, timeoutMs: 4000 });
        const songs = (sd && sd.result && Array.isArray(sd.result.songs)) ? sd.result.songs : [];
        if (songs.length > 0) {
          const mapped = songs.map((s) => ({
            id: String(s.id),
            name: s.name || "",
            artist: Array.isArray(s.artists) ? s.artists.map((a) => a.name).join("/") : "",
          }));
          const best = pickBestTrackMatch(mapped, track.name, track.artist);
          if (best && best.id) {
            const lu = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(best.id)}&lv=1&kv=1&tv=-1`;
            const ld = await fetchJson(lu, { headers: hdr, timeoutMs: 4000 });
            const cand = String((ld && ld.lrc && ld.lrc.lyric) || (ld && ld.tlyric && ld.tlyric.lyric) || "").trim();
            if (hasTimeline(cand)) lrcText = cand;
          }
        }
      } catch {}
    }

    // 3. GDStudio 严格匹配兜底
    if (!lrcText && track.name) {
      try {
        const qStr = `${track.name} ${track.artist || ""}`.trim();
        const su = `https://music-api.gdstudio.xyz/api.php?types=search&source=netease&name=${encodeURIComponent(qStr)}&count=8&pages=1`;
        const items = await fetchJson(su, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 5500 });
        if (Array.isArray(items) && items.length > 0) {
          const normItems = items.map((it) => ({
            id: String(it.lyric_id || it.id || ""),
            name: it.name || "",
            artist: Array.isArray(it.artist) ? it.artist.join("/") : String(it.artist || ""),
          }));
          const best = pickBestTrackMatch(normItems, track.name, track.artist);
          if (best && best.id) {
            const lu = `https://music-api.gdstudio.xyz/api.php?types=lyric&source=netease&id=${encodeURIComponent(best.id)}`;
            const ld = await fetchJson(lu, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 5500 });
            const cand = String((ld && (ld.lyric || ld.tlyric)) || "").trim();
            if (hasTimeline(cand)) lrcText = cand;
          }
        }
      } catch {}
    }

    if (lrcText) {
      await NovaCache.set(cacheKey, lrcText, 7 * 24 * 3600 * 1000, "music");
    }
    return lrcText;
  }

  /**
   * 纯本地解析网易云 / QQ 音乐歌单分享口令或纯文本清单，并自动并发匹配站内无损可播曲目
   */
  async function importExternalPlaylist(rawInput, options) {
    const opts = options || {};
    const maxLimit = Math.max(1, Math.min(100, opts.limit || 60));
    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
    const text = String(rawInput || "").trim();
    if (!text) throw new Error("请粘贴歌单分享链接、口令或歌曲清单");

    let playlistName = "导入歌单";
    const rawSongs = [];
    const urlMatch = text.match(/https?:\/\/[^\s\u3000"'<>]+/i);

    if (urlMatch) {
      const shareUrl = Importer.normalizeHttpUrl(urlMatch[0]);
      if (!shareUrl) throw new Error("分享链接格式无效");
      let resolvedUrl = shareUrl;
      let pageBody = "";
      if (!/(?:disstid=|id=|playlist\/)(\d{4,})/.test(shareUrl)) {
        const resp = await httpRequest(shareUrl, { headers: { "User-Agent": UA_MOBILE }, timeoutMs: 7000 });
        resolvedUrl = resp.finalUrl || shareUrl;
        pageBody = resp.body || "";
      }
      const combined = `${resolvedUrl}\n${pageBody}`;

      if (/163\.com|163cn\.tv/i.test(combined)) {
        const idm = resolvedUrl.match(/[?&]id=(\d{4,})/) || resolvedUrl.match(/\/playlist\/(\d{4,})/) || combined.match(/(?:playlist\?id=|\/playlist\/)(\d{4,})/);
        if (!idm) throw new Error("未能从网易云分享链接中提取到歌单 ID");
        const pid = idm[1];
        const d = await fetchJson(`https://music.163.com/api/v6/playlist/detail?id=${pid}&n=100`, {
          headers: { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" },
          timeoutMs: 8000,
        });
        const pl = (d && d.playlist) || {};
        playlistName = String(pl.name || "").trim() || `网易云歌单 ${pid}`;
        for (const tr of (pl.tracks || [])) {
          const nm = String(tr.name || "").trim();
          if (!nm) continue;
          const ars = (tr.ar || tr.artists || []).map((a) => a && a.name).filter(Boolean).join(" / ");
          rawSongs.push({ name: nm, artist: ars });
        }
      } else if (/qq\.com/i.test(combined)) {
        const idm = resolvedUrl.match(/[?&](?:disstid|id)=(\d{4,})/) || resolvedUrl.match(/\/playlist\/(\d{4,})/) || combined.match(/(?:disstid|dissid)["':=\s]+(\d{4,})/);
        if (!idm) throw new Error("未能从 QQ 音乐分享链接中提取到歌单 ID");
        const pid = idm[1];
        try {
          const cdUrl = `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${pid}&format=json&inCharset=utf8&outCharset=utf-8`;
          const d = await fetchJson(cdUrl, { headers: { "User-Agent": UA_DESKTOP, "Referer": "https://y.qq.com/" }, timeoutMs: 8000 });
          const cd = (d && Array.isArray(d.cdlist) && d.cdlist[0]) || {};
          playlistName = decodeHtmlEntities(cd.dissname || "") || `QQ音乐歌单 ${pid}`;
          for (const tr of (cd.songlist || [])) {
            const nm = decodeHtmlEntities(tr.songname || tr.name || "");
            if (!nm) continue;
            const ars = (tr.singer || []).map((a) => decodeHtmlEntities(a && a.name)).filter(Boolean).join(" / ");
            rawSongs.push({ name: nm, artist: ars });
          }
        } catch {}
        if (!rawSongs.length) {
          const reqObj = {
            req_0: {
              module: "music.srfDissInfo.aiDissInfo",
              method: "uniform_get_Dissinfo",
              param: { disstid: Number(pid), song_begin: 0, song_num: 100 },
            },
          };
          const uFcg = "https://u.y.qq.com/cgi-bin/musicu.fcg?data=" + encodeURIComponent(JSON.stringify(reqObj));
          const d = await fetchJson(uFcg, { headers: { "User-Agent": UA_DESKTOP, "Referer": "https://y.qq.com/" }, timeoutMs: 8000 });
          const info = (d && d.req_0 && d.req_0.data) || {};
          playlistName = decodeHtmlEntities(info.dirinfo && info.dirinfo.title) || `QQ音乐歌单 ${pid}`;
          for (const tr of (info.songlist || [])) {
            const nm = decodeHtmlEntities(tr.title || tr.name || "");
            if (!nm) continue;
            const ars = (tr.singer || []).map((a) => decodeHtmlEntities(a && a.name)).filter(Boolean).join(" / ");
            rawSongs.push({ name: nm, artist: ars });
          }
        }
      } else {
        throw new Error("目前支持网易云音乐、QQ音乐分享口令或每行「歌名 - 歌手」文本");
      }
    } else {
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.replace(/^\s*\d+[.、)\s]+/, "").trim();
        if (!line || line.length > 120) continue;
        const parts = line.split(/\s*[-—–·]\s*/);
        if (parts.length >= 2 && parts[0].trim()) {
          rawSongs.push({ name: parts[0].trim(), artist: parts.slice(1).join(" ").trim() });
        } else {
          rawSongs.push({ name: line, artist: "" });
        }
      }
    }

    if (!rawSongs.length) {
      throw new Error("未能解析出歌曲列表（如为私密歌单请先设为公开）");
    }

    const subset = rawSongs.slice(0, maxLimit);
    const matched = new Array(subset.length).fill(null);
    let cursor = 0;
    let done = 0;

    async function worker() {
      while (cursor < subset.length) {
        const i = cursor++;
        const item = subset[i];
        const q = item.artist ? `${item.name} ${item.artist}` : item.name;
        try {
          let cands = await searchKuwoDirect(q, 6);
          if (!cands.length && item.artist) cands = await searchKuwoDirect(item.name, 6);
          if (!cands.length) cands = await searchMusicTracks(q, { limit: 5 });
          const best = pickBestTrackMatch(cands, item.name, item.artist);
          if (best) matched[i] = best;
        } catch {}
        done++;
        if (onProgress) onProgress(done, subset.length);
      }
    }

    const workers = [];
    for (let i = 0; i < Math.min(6, subset.length); i++) workers.push(worker());
    await Promise.all(workers);

    const tracks = [];
    const seenIds = new Set();
    for (const tr of matched) {
      if (!tr) continue;
      const k = `${tr.source}:${tr.id}`;
      if (seenIds.has(k)) continue;
      seenIds.add(k);
      tracks.push(tr);
    }

    return {
      playlistName,
      total: rawSongs.length,
      processed: subset.length,
      matchedCount: tracks.length,
      tracks,
    };
  }

  /* ==================== 5. 纯本地 WebDAV 变动自动备份与恢复（原生桥免跨域） ==================== */
  function encodeBasicAuth(user, pass) {
    const raw = `${user || ""}:${pass || ""}`;
    if (typeof Buffer === "function") return "Basic " + Buffer.from(raw, "utf8").toString("base64");
    const bytes = new TextEncoder().encode(raw);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return "Basic " + btoa(bin);
  }

  function buildWebDavFileUrl(cfg) {
    const base = String((cfg && cfg.url) || "").trim();
    if (!base) throw new Error("请先填写 WebDAV 服务器地址");
    if (/\.json$/i.test(base)) return base;
    return base.replace(/\/+$/, "") + "/novahub-v3-backup.json";
  }

  async function webdavPutBackup(cfg, payloadObj) {
    const targetUrl = buildWebDavFileUrl(cfg);
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
    };
    if (cfg.user || cfg.pass) {
      headers["Authorization"] = encodeBasicAuth(cfg.user, cfg.pass);
    }
    const res = await httpRequest(targetUrl, {
      method: "PUT",
      headers,
      body: JSON.stringify(payloadObj, null, 2),
      timeoutMs: 12000,
    });
    if (!res.ok && res.status !== 201 && res.status !== 204) {
      throw new Error(res.error || `WebDAV 上传失败 (HTTP ${res.status})`);
    }
    return { ok: true, url: targetUrl, status: res.status };
  }

  async function webdavGetBackup(cfg) {
    const targetUrl = buildWebDavFileUrl(cfg);
    const headers = { Accept: "application/json" };
    if (cfg.user || cfg.pass) {
      headers["Authorization"] = encodeBasicAuth(cfg.user, cfg.pass);
    }
    const res = await httpRequest(targetUrl, { method: "GET", headers, timeoutMs: 12000 });
    if (!res.ok) {
      throw new Error(res.error || `WebDAV 读取失败 (HTTP ${res.status})`);
    }
    const data = Importer.parseLooseJson(res.body || "");
    if (!data || typeof data !== "object") {
      throw new Error("云端备份文件格式无效");
    }
    return data;
  }

  /* ============================================================================
   * 6. 真人有声小说（听书）多源直连引擎：酷我有声专辑 + 网易云有声电台 + 喜马拉雅公开免费专辑
   * ============================================================================ */

  const AUDIOBOOK_CATS = [
    { id: "hot", name: "热门必听", seeds: ["凡人修仙传", "盗墓笔记", "斗破苍穹", "诡秘之主", "三体", "明朝那些事儿"] },
    { id: "xuanhuan", name: "玄幻修仙", seeds: ["凡人修仙传", "遮天", "完美世界", "斗罗大陆", "剑来", "牧神记"] },
    { id: "xuanyi", name: "悬疑推理", seeds: ["盗墓笔记", "鬼吹灯", "白夜追凶", "茅山后裔", "十宗罪", "民调局异闻录"] },
    { id: "history", name: "历史评书", seeds: ["明朝那些事儿", "三国演义 评书", "单田芳", "郭德纲 相声", "大秦帝国", "康熙大帝"] },
    { id: "urban", name: "都市爽文", seeds: ["庆余年", "赘婿", "大奉打更人", "雪中悍刀行", "重生之都市修仙", "黄金瞳"] },
    { id: "scifi", name: "科幻经典", seeds: ["三体 有声", "流浪地球", "球状闪电", "基地", "沙丘", "吞噬星空"] },
  ];

  function normalizeKuwoAlbumPic(rawPic) {
    const p = String(rawPic || "").trim();
    if (!p) return "";
    if (/^https?:\/\//i.test(p)) return upgradeHttps(p);
    return `https://img2.kuwo.cn/star/albumcover/${p.replace(/^\/+/, "").replace("120/", "500/")}`;
  }

  function cleanAudiobookArtist(raw) {
    return decodeHtmlEntities(raw || "")
      .replace(/\\u0026|\\&|\\\/|&/g, " / ")
      .replace(/\\+/g, "")
      .replace(/\s*\/\s*/g, " / ")
      .replace(/^\/\s*|\s*\/$/g, "")
      .trim();
  }

  /** 酷我有声书/专辑直连搜索 */
  async function searchKuwoAudiobooks(query, limit) {
    const q = String(query || "").trim();
    if (!q) return [];
    const rn = Math.max(1, Math.min(30, limit || 16));
    const url = `http://search.kuwo.cn/r.s?all=${encodeURIComponent(q)}&ft=album&itemset=web_2013&client=kt&pn=0&rn=${rn}&rformat=json&encoding=utf8`;
    const txt = await fetchText(url, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 5500 });
    const data = Importer.parseLooseJson(txt);
    const list = data && Array.isArray(data.albumlist) ? data.albumlist : [];
    const out = [];
    for (const it of list) {
      const id = String(it.albumid || it.id || "").trim();
      const name = decodeHtmlEntities(it.name || it.album || "").trim();
      if (!id || !name) continue;
      const count = parseInt(it.songnum || it.tracknum || 0, 10) || 0;
      out.push({
        id,
        source: "kuwo_album",
        sourceName: "酷我有声",
        name,
        artist: cleanAudiobookArtist(it.artist || it.author || "酷我主播") || "酷我主播",
        pic: normalizeKuwoAlbumPic(it.pic || it.hts_pic),
        count,
        desc: decodeHtmlEntities(it.info || "").trim(),
      });
    }
    return out;
  }

  /** 网易云有声电台 / 播客搜索（type=1009） */
  async function searchNeteaseDjAudiobooks(query, limit) {
    const q = String(query || "").trim();
    if (!q) return [];
    const lim = Math.max(1, Math.min(30, limit || 16));
    const url = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(q)}&type=1009&limit=${lim}`;
    const data = await fetchJson(url, {
      headers: { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" },
      timeoutMs: 5500,
    });
    const radios = (data && data.result && Array.isArray(data.result.djRadios)) ? data.result.djRadios : [];
    const out = [];
    for (const r of radios) {
      const id = String(r.id || "").trim();
      const name = decodeHtmlEntities(r.name || "").trim();
      if (!id || !name) continue;
      const count = parseInt(r.programCount || 0, 10) || 0;
      if (count <= 0) continue;
      out.push({
        id,
        source: "netease_dj",
        sourceName: "网易有声",
        name,
        artist: cleanAudiobookArtist((r.dj && r.dj.nickname) || "网易主播") || "网易主播",
        pic: upgradeHttps(r.picUrl || r.intervenePicUrl || ""),
        count,
        desc: decodeHtmlEntities(r.desc || r.rcmdText || "").trim(),
      });
    }
    return out;
  }

  /** 喜马拉雅移动端公开免费专辑搜索（兜底源，自动过滤纯付费 VIP 专辑） */
  async function searchXmlyAudiobooks(query, limit) {
    const q = String(query || "").trim();
    if (!q) return [];
    const rows = Math.max(1, Math.min(20, limit || 12));
    const url = `https://m.ximalaya.com/m-revision/page/search?kw=${encodeURIComponent(q)}&core=album&page=1&rows=${rows}`;
    const data = await fetchJson(url, {
      headers: { "User-Agent": UA_MOBILE, "Referer": "https://m.ximalaya.com/" },
      timeoutMs: 5000,
    });
    const docs = (data && data.data && data.data.albumViews && Array.isArray(data.data.albumViews.albums))
      ? data.data.albumViews.albums
      : [];
    const out = [];
    for (const row of docs) {
      const info = row && (row.albumInfo || row);
      if (!info) continue;
      if (info.isPaid || info.priceTypeEnum === 2) continue;
      const id = String(info.id || info.albumId || "").trim();
      const name = decodeHtmlEntities(info.title || "").trim();
      if (!id || !name) continue;
      const picRaw = String(info.cover || info.coverPath || "").trim();
      const pic = picRaw.startsWith("//") ? "https:" + picRaw : upgradeHttps(picRaw);
      out.push({
        id,
        source: "xmly",
        sourceName: "喜马免费",
        name,
        artist: cleanAudiobookArtist(info.nickname || info.anchorName || "喜马主播") || "喜马主播",
        pic,
        count: parseInt(info.tracks || info.trackCount || 0, 10) || 0,
        desc: decodeHtmlEntities(info.intro || info.customTitle || "").trim(),
      });
    }
    return out;
  }

  /** 多源聚合有声小说搜索 */
  async function searchAudiobooks(query, options) {
    const q = String(query || "").trim();
    if (!q) return [];
    const opts = options || {};
    const limit = opts.limit || 24;
    const cacheKey = `audiobook_search_v1:${q.toLowerCase()}`;
    if (!opts.forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) return cached;
    }

    const [kwRes, neRes, xmRes] = await Promise.all([
      searchKuwoAudiobooks(q, 14).catch(() => []),
      searchNeteaseDjAudiobooks(q, 14).catch(() => []),
      searchXmlyAudiobooks(q, 10).catch(() => []),
    ]);

    const merged = [];
    const seen = new Set();
    const all = [...neRes, ...kwRes, ...xmRes];
    for (const b of all) {
      const k = `${b.source}:${b.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      merged.push(b);
    }

    // 优先展示集数丰富（>=5集，更像完整长篇有声书）且书名贴合关键词的专辑
    const ql = toSimp(q).toLowerCase();
    merged.sort((a, b) => {
      const an = toSimp(a.name).toLowerCase();
      const bn = toSimp(b.name).toLowerCase();
      const aMatch = an === ql ? 3 : (an.includes(ql) ? 2 : 0);
      const bMatch = bn === ql ? 3 : (bn.includes(ql) ? 2 : 0);
      if (aMatch !== bMatch) return bMatch - aMatch;
      const aRich = (a.count || 0) >= 5 ? 1 : 0;
      const bRich = (b.count || 0) >= 5 ? 1 : 0;
      if (aRich !== bRich) return bRich - aRich;
      return (b.count || 0) - (a.count || 0);
    });

    const out = merged.slice(0, limit);
    if (out.length > 0) {
      await NovaCache.set(cacheKey, out, 30 * 60 * 1000, "music");
    }
    return out;
  }

  /** 拉取分类有声小说推荐流 */
  async function fetchAudiobookFeed(catId, options) {
    const opts = options || {};
    const cat = AUDIOBOOK_CATS.find((c) => c.id === catId) || AUDIOBOOK_CATS[0];
    const cacheKey = `audiobook_feed_v1:${cat.id}`;
    if (!opts.forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) return cached;
    }

    const batches = await Promise.all(
      cat.seeds.map((kw) => searchAudiobooks(kw, { limit: 6 }).catch(() => []))
    );
    const out = [];
    const seen = new Set();
    for (const list of batches) {
      for (const b of list.slice(0, 4)) {
        const k = `${b.source}:${b.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(b);
      }
    }
    if (out.length > 0) {
      await NovaCache.set(cacheKey, out, 6 * 3600 * 1000, "music");
    }
    return out;
  }

  /** 分页拉取有声小说章节目录（支持正序 / 倒序与大长篇分页） */
  async function fetchAudiobookChapters(book, options) {
    if (!book || !book.id) return { chapters: [], total: 0, page: 1, pageSize: 50, hasMore: false };
    const opts = options || {};
    const page = Math.max(1, Number(opts.page) || 1);
    const pageSize = Math.max(10, Math.min(100, Number(opts.pageSize) || 50));
    const asc = opts.asc !== false;
    const cacheKey = `audiobook_ch_v1:${book.source}:${book.id}:p${page}:s${pageSize}:${asc ? 1 : 0}`;
    if (!opts.forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (cached && Array.isArray(cached.chapters) && cached.chapters.length > 0) return cached;
    }

    let chapters = [];
    let total = Number(book.count) || 0;

    if (book.source === "kuwo_album") {
      const sortby = asc ? 0 : 1;
      const url = `http://search.kuwo.cn/r.s?stype=albuminfo&albumid=${encodeURIComponent(book.id)}&show_copyright_off=0&alflac=1&vipver=1&sortby=${sortby}&pn=${page - 1}&rn=${pageSize}&rformat=json&encoding=utf8`;
      const txt = await fetchText(url, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 6500 });
      const data = Importer.parseLooseJson(txt);
      const list = (data && Array.isArray(data.musiclist)) ? data.musiclist : [];
      total = parseInt((data && (data.songnum || data.total)) || total || list.length, 10) || list.length;
      chapters = list.map((it, i) => {
        const rid = String(it.id || it.musicrid || "").replace(/^MUSIC_/, "").trim();
        return {
          id: rid,
          name: decodeHtmlEntities(it.name || it.songname || `第${(page - 1) * pageSize + i + 1}集`).trim(),
          artist: cleanAudiobookArtist(it.artist || book.artist || ""),
          duration: parseInt(it.duration || 0, 10) || 0,
          source: "kuwo_album",
          bookId: book.id,
          pic: book.pic || "",
          url: "",
        };
      }).filter((x) => x.id);
    } else if (book.source === "netease_dj") {
      const offset = (page - 1) * pageSize;
      const url = `https://music.163.com/api/dj/program/byradio?radioId=${encodeURIComponent(book.id)}&limit=${pageSize}&offset=${offset}&asc=${asc ? "true" : "false"}`;
      const data = await fetchJson(url, {
        headers: { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" },
        timeoutMs: 6500,
      });
      const progs = (data && Array.isArray(data.programs)) ? data.programs : [];
      total = parseInt((data && data.count) || total || progs.length, 10) || progs.length;
      chapters = progs.map((p, i) => {
        const songId = String((p.mainSong && p.mainSong.id) || p.mainTrackId || p.id || "").trim();
        return {
          id: songId,
          programId: String(p.id || ""),
          name: decodeHtmlEntities(p.name || `第${offset + i + 1}集`).trim(),
          artist: cleanAudiobookArtist((p.dj && p.dj.nickname) || book.artist || ""),
          duration: Math.round((Number(p.duration) || 0) / 1000),
          source: "netease_dj",
          bookId: book.id,
          pic: upgradeHttps(p.coverUrl || book.pic || ""),
          url: "",
        };
      }).filter((x) => x.id);
    } else if (book.source === "xmly") {
      const url = `https://m.ximalaya.com/m-revision/common/album/queryAlbumTrackRecordsByPage?albumId=${encodeURIComponent(book.id)}&page=${page}&pageSize=${pageSize}&asc=${asc ? "true" : "false"}`;
      const data = await fetchJson(url, {
        headers: { "User-Agent": UA_MOBILE, "Referer": "https://m.ximalaya.com/" },
        timeoutMs: 6500,
      });
      const list = (data && data.data && Array.isArray(data.data.trackDetailInfos)) ? data.data.trackDetailInfos : [];
      total = parseInt((data && data.data && data.data.totalCount) || total || list.length, 10) || list.length;
      chapters = list.map((row, i) => {
        const info = row && (row.trackInfo || row);
        if (!info) return null;
        const playUrl = info.playPathAacv164 || info.playPath64 || info.playPath32 || info.playPath || "";
        return {
          id: String(info.id || info.trackId || `${book.id}_${page}_${i}`),
          name: decodeHtmlEntities(info.title || `第${(page - 1) * pageSize + i + 1}集`).trim(),
          artist: book.artist || "",
          duration: parseInt(info.duration || 0, 10) || 0,
          source: "xmly",
          bookId: book.id,
          pic: book.pic || "",
          url: upgradeHttps(playUrl),
        };
      }).filter((x) => x && (x.url || x.id));
    }

    const res = {
      chapters,
      total,
      page,
      pageSize,
      hasMore: page * pageSize < total,
    };
    if (chapters.length > 0) {
      await NovaCache.set(cacheKey, res, 2 * 3600 * 1000, "music");
    }
    return res;
  }

  /** 解析有声书单集音频播放直链 */
  async function resolveAudiobookTrackUrl(chapter) {
    if (!chapter) return { url: "" };
    if (chapter.url && /^https?:\/\//i.test(chapter.url)) {
      return { url: upgradeHttps(chapter.url) };
    }
    if (chapter.source === "kuwo_album") {
      const r = await resolveKuwoUrl(chapter.id, "128");
      if (r && r.url) return { url: r.url };
    } else if (chapter.source === "netease_dj") {
      try {
        const r = await resolveGdStudioUrl({ source: "gd:netease", id: chapter.id }, "128");
        if (r && r.url) return { url: r.url };
      } catch {}
      if (/^\d+$/.test(String(chapter.id || ""))) {
        return { url: `https://music.163.com/song/media/outer/url?id=${encodeURIComponent(chapter.id)}.mp3` };
      }
    }
    return { url: "" };
  }

  return {
    CURATED_SUBSCRIPTION_URLS,
    BUILTIN_MUSIC_SOURCES,
    AUDIOBOOK_CATS,
    hasNativeHttp,
    httpRequest,
    fetchText,
    fetchJson,
    NovaCache,
    normalizeVodTitleKey,
    classifyVodSection,
    resolveVodSource,
    normalizeMacVodItem,
    mergeVodCards,
    parseVodPlayGroups,
    selectActiveVodSources,
    fetchVodSourceCategories,
    pickCandidateTypeIdsForSection,
    fetchVodHomeFeed,
    searchVodMulti,
    fetchVodDetail,
    syncCuratedVodSubscriptions,
    syncNativeWatchList,
    getMusicSources,
    saveMusicSources,
    addCustomMusicSources,
    searchMusicTracks,
    pickBestTrackMatch,
    resolveMusicTrackUrl,
    fetchMusicLyric,
    importExternalPlaylist,
    searchAudiobooks,
    fetchAudiobookFeed,
    fetchAudiobookChapters,
    resolveAudiobookTrackUrl,
    webdavPutBackup,
    webdavGetBackup,
  };
});
