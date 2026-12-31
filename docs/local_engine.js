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

  // 曲库索引只提供歌名、歌手及专辑。可播放地址仅由提供音频的线路返回。
  const GD_API = "https://music-api.gdstudio.xyz/api.php";
  const BUILTIN_MUSIC_SOURCES = [
    {id:"netease_direct", name:"网易云音乐", kind:"netease", api:"https://music.163.com/api/cloudsearch/pc"},
    {id:"kuwo_direct", name:"酷我音乐", kind:"kuwo", api:"https://search.kuwo.cn/r.s"},
    {id:"kg_catalog", name:"酷狗音乐", kind:"kugou", api:"https://songsearch.kugou.com/song_search_v2", catalog:true},
    {id:"qq_catalog", name:"QQ 音乐", kind:"qq", api:"https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg", catalog:true},
    {id:"audius", name:"Audius", kind:"audius", api:"https://api.audius.co/v1/tracks/search"},
    {id:"itunes_hk", name:"iTunes 港区", kind:"itunes", api:"https://itunes.apple.com/search", catalog:true},
    {id:"deezer", name:"Deezer", kind:"deezer", api:"https://api.deezer.com/search/track", catalog:true},
    {id:"lrclib", name:"LRCLIB", kind:"lrclib", api:"https://lrclib.net/api/search", catalog:true},
    {id:"saavn", name:"JioSaavn", kind:"saavn", api:"https://www.jiosaavn.com/api.php", catalog:true},
    ...[["netease","网易云"],["tencent","QQ 音乐"],["joox","JOOX"],["bilibili","哔哩哔哩"]]
      .map(([server,label]) => ({id:"gd_" + server, name:"GD · " + label, kind:"gdstudio", server, api:GD_API,
        enabled:false}))
  ].map(s => ({builtin:true,enabled:true,...s}));

  /* ==================== 1. 原生无跨域 HTTP 桥（自动回退 Web fetch） ==================== */
  let _reqSeq = 0;
  const _pendingHttp = new Map();

  if (root && typeof root === "object") {
    root.__nhNativeHttpDone = function (reqId, resObj) {
      const entry = _pendingHttp.get(reqId);
      if (!entry) return;
      _pendingHttp.delete(reqId);
      clearTimeout(entry.timer);
      entry.cleanup();
      entry.resolve(resObj || { ok: false, status: 0, error: "Empty native response" });
    };
  }

  function hasNativeHttp() {
    return !!(root && root.NovaNative && typeof root.NovaNative.httpRequest === "function");
  }

  // HTTPS 页面不能直接读取明文资源。只替换协议，保留原主机、路径和签名参数。
  function webResourceUrl(url) {
    if (!url || hasNativeHttp() || root.location?.protocol !== "https:") return url;
    return String(url).replace(/^http:\/\//i, "https://");
  }

  // 从随包清单取白名单，不从个人订阅、测速结果或备份中扩展。
  let relayVodApis = null;
  function configureWebRelay(builtins, enabled) {
    relayVodApis = enabled && !root.NovaNative
      ? new Set(builtins.map(s => webResourceUrl(s.api))) : null;
  }

  function publicRelayTarget(url, opts, headers) {
    if (!relayVodApis || root.NovaNative || opts.privateRequest || opts.body != null) return false;
    if (Object.keys(headers).some(k => !/^(user-agent|referer)$/i.test(k))) return false;
    try {
      const u = new URL(url);
      if (u.protocol !== "https:" || u.username || u.password || u.hash) return false;
      const base = u.origin + u.pathname;
      const keys = [...u.searchParams.keys()];
      if (new Set(keys).size !== keys.length) return false;
      if (opts.vod && relayVodApis.has(base)) {
        return ["list","detail"].includes(u.searchParams.get("ac"))
          && keys.every(k => ["ac","pg","t","wd","ids"].includes(k));
      }
      if (opts.douban && u.origin === "https://movie.douban.com") {
        if (u.pathname === "/j/search_subjects")
          return keys.every(k => ["type","tag","sort","page_limit","page_start"].includes(k));
        if (u.pathname === "/j/chart/top_list")
          return keys.every(k => ["type","interval_id","action","start","limit"].includes(k));
      }
    } catch {}
    return false;
  }

  // 只在当前页面记住中转的繁忙和短时故障状态，不保存目标地址或搜索内容。
  const webRelays = [
    {url: target => "https://cors.tools/proxy?url=" + encodeURIComponent(target), maxWait:9500},
    {url: target => "https://proxy.cors.dev/" + target, maxWait:9500},
    {url: target => "https://api.allorigins.win/raw?url=" + encodeURIComponent(target), maxWait:3000}
  ].map(service => ({...service, pending:0, errors:0, retryAt:0}));

  // 中转需要再向上游请求一次，给这一步额外留 3 秒，直连仍用原超时。
  const relayWait = (relay, timeoutMs) => Math.min(timeoutMs + 3000, relay.maxWait);

  function validRelayResponse(body, opts, target) {
    const data = Importer.parseLooseJson(body);
    const url = new URL(target);
    if (opts.vod) {
      if (opts.categories) return Array.isArray(data?.class);
      const rows = vodRows(data);
      if (!rows || data.error) return false;
      const id = url.searchParams.get("ids");
      if (id) return String(rows[0]?.vod_id ?? rows[0]?.id ?? "") === id;
      return !rows.length || rows.some(row => (row?.vod_id != null || row?.id) && (row.vod_name || row.name));
    }
    const rows = url.pathname === "/j/search_subjects" ? data?.subjects : data;
    return Array.isArray(rows) && (!rows.length || rows.some(row => row?.title));
  }

  /**
   * 统一网络请求：
   * - APK 内走 Android 原生 HttpURLConnection（无视 CORS，支持自定义 UA / Referer / WebDAV Basic Auth）
   * - 浏览器先直连，内置片源和豆瓣公开榜单连接失败时逐个尝试公共中转
   */
  async function httpRequest(url, options) {
    const opts = options || {};
    const method = String(opts.method || "GET").toUpperCase();
    const headers = opts.headers || {};
    const body = opts.body !== undefined && opts.body !== null ? String(opts.body) : "";
    const timeoutMs = Math.max(1500, Math.min(30000, opts.timeoutMs || 7000));

    const signal = opts.signal;
    const stopped = error => ({ ok: false, status: 0, body: "", error });
    if (signal?.aborted) return stopped("已取消");
    if (hasNativeHttp()) {
      const reqId = "nh_" + (++_reqSeq) + "_" + Date.now();
      return new Promise((resolve) => {
        const abort = () => {
          if (!_pendingHttp.delete(reqId)) return;
          clearTimeout(timer);
          cleanup();
          try { root.NovaNative.cancelHttpRequest?.(reqId); } catch {}
          resolve(stopped(signal?.aborted ? "已取消" : "请求超时"));
        };
        const cleanup = () => signal?.removeEventListener("abort", abort);
        const timer = setTimeout(abort, timeoutMs + 1500);
        _pendingHttp.set(reqId, { resolve, timer, cleanup });
        signal?.addEventListener("abort", abort, { once: true });
        try {
          root.NovaNative.httpRequest(reqId, url, method, JSON.stringify(headers), body, timeoutMs);
        } catch (e) {
          root.__nhNativeHttpDone(reqId, stopped(String(e.message || e)));
        }
      });
    }

    // 浏览器标准 fetch 回退
    const fetchOnce = async (targetUrl, customHdrs, relay = null) => {
      if (signal?.aborted) return stopped("已取消");
      const ctrl = typeof AbortController === "function" ? new AbortController() : null;
      const abort = () => ctrl?.abort();
      signal?.addEventListener("abort", abort, { once: true });
      const wait = relay ? relayWait(relay, timeoutMs) : timeoutMs;
      const t = ctrl ? setTimeout(() => ctrl.abort(), wait) : null;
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
          // 公开影视接口不需要当前站点的来源页或 Cookie。保留浏览器正常的跨域检查。
          ...(relay || (opts.vod && !opts.privateRequest && method === "GET")
            ? {referrerPolicy:"no-referrer", credentials:"omit"} : {}),
          ...(relay ? {cache:"no-store"} : {}),
          redirect: relay || opts.privateRequest ? "error" : "follow",
          body: (method === "POST" || method === "PUT") && body ? body : undefined,
          signal: ctrl ? ctrl.signal : undefined,
        });
        const txt = await resp.text();
        return { ok: resp.ok, status: resp.status, body: txt, finalUrl: resp.url || targetUrl };
      } catch (err) {
        return { ...stopped(String(err?.message || err)), timedOut: !signal?.aborted && err?.name === "AbortError" };
      } finally {
        if (t) clearTimeout(t);
        signal?.removeEventListener("abort", abort);
      }
    };

    const publicGet = method === "GET" && !opts.privateRequest &&
      !Object.keys(headers).some(k => /^(authorization|cookie)$/i.test(k));
    const target = publicGet ? webResourceUrl(url) : url;
    const direct = await fetchOnce(target, headers);
    if (signal?.aborted) return stopped("已取消");
    const retryable = direct.status === 0 || direct.status === 408 || direct.status >= 500;
    if (direct.ok || !publicGet || !retryable || !publicRelayTarget(target, opts, headers)) return direct;

    // 不同片源优先用较空闲的线路，同一个请求始终串行，AllOrigins 留到最后。
    const [first, second, last] = webRelays;
    const routes = first.pending > second.pending ? [second, first, last] : webRelays;
    let attempted = false;
    for (const relay of routes) {
      if (signal?.aborted) return stopped("已取消");
      if (!relayVodApis || root.NovaNative) break;
      if (relay.retryAt > Date.now()) continue;
      attempted = true;
      relay.pending++;
      let retry;
      try {
        retry = await fetchOnce(relay.url(target), {}, relay);
      } finally {
        relay.pending--;
      }
      if (signal?.aborted) return stopped("已取消");
      // 限流或连续连接失败时让后续片源暂时跳过该服务。单个片源的错误不影响其他源。
      if (retry.status === 429 || (retry.status === 0 && ++relay.errors >= 2)) {
        relay.retryAt = Date.now() + 30000;
        relay.errors = 0;
      } else if (retry.status) {
        relay.errors = 0;
      }
      if (retry.ok && validRelayResponse(retry.body, opts, target)) return retry;
    }
    // 中转服务的错误码与上游不同，不能用它的 404 清理用户的片源。
    return attempted ? {...direct, relayFailed:true} : direct;
  }

  async function fetchText(url, opts) {
    const r = await httpRequest(url, opts);
    if (!r || !r.ok) {
      const error = new Error(r?.error || `HTTP ${r?.status || 0}`);
      error.status = r?.status || 0;
      error.timedOut = !!r?.timedOut;
      error.relayFailed = !!r?.relayFailed;
      throw error;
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
    _dbPromise = new Promise((resolve) => {
      try {
        // 隐私模式下，读取 indexedDB 属性本身就可能抛出 SecurityError。
        if (!root?.indexedDB) return resolve(null);
        const req = root.indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: "key" });
          }
        };
        // 有些手机浏览器会一直挂起打开请求，缓存不可用时仍要能读取片源。
        let timer;
        const useMemory = () => {
          clearTimeout(timer);
          req.onsuccess = () => req.result.close();
          resolve(null);
        };
        if (!hasNativeHttp()) timer = setTimeout(useMemory, 1500);
        req.onsuccess = () => {
          clearTimeout(timer);
          resolve(req.result);
        };
        req.onerror = req.onblocked = useMemory;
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

    async prune(db, now) {
      return new Promise(resolve => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const entries = [];
        let total = 0;
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (c) {
            const {key, at, size = 0, exp} = c.value;
            if (exp && exp <= now) c.delete();
            else { entries.push({ key, at, size }); total += size; }
            c.continue();
          } else {
            entries.sort((a,b) => a.at-b.at);
            while (entries.length && (entries.length > 350 || total > 32 * 1024 * 1024)) {
              const oldest = entries.shift();
              store.delete(oldest.key);
              total -= oldest.size;
            }
          }
        };
        tx.oncomplete = tx.onabort = () => resolve();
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
      if (!this.lastPrune || now - this.lastPrune > 600000) {
        this.lastPrune = now;
        this.prune(db, now).catch(() => {});
      }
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
          const req = tx.objectStore(STORE_NAME).openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return resolve(summary);
            const row = cursor.value;
            if (!row.exp || row.exp > Date.now()) {
              const size = row.size || 0;
              summary.totalEntries++;
              summary.totalBytes += size;
              if (row.category === "vod") summary.vodBytes += size;
              else if (row.category === "music") summary.musicBytes += size;
            }
            cursor.continue();
          };
          req.onerror = () => resolve(summary);
        } catch {
          resolve(summary);
        }
      });
    },

    async clearTemp() {
      _memCache.clear();
      manualPage = null;
      try {
        this.lastPrune = 0;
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
      doubanId: String(vod.vod_douban_id || "").trim(),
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
      const title = normalizeVodTitleKey(item.name);
      if (!title) continue;
      let key = [title, item.year || "", item.section || classifyVodSection(item.typeName, item.name)].join("|");
      const known = map.get(key);
      if (+known?.doubanId > 0 && +item.doubanId > 0 && item.doubanId !== known.doubanId) key += "|" + item.doubanId;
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

  // 最近的播放表现权重较高，两周后恢复中性。
  function routeHealth(id, records, now = Date.now()) {
    const entry = records?.["src:" + id];
    if (!entry || !Number.isFinite(entry.cost)) return 0;
    const age = Math.max(0, now - entry.at);
    return age < 14 * 86400000 ? (entry.cost - 4000) * Math.exp(-age / (4 * 86400000)) : 0;
  }

  // Keep only bounded, device-local timing data. URLs and film names are never stored.
  function nextRouteStats(records, id, event, elapsed, at = Date.now()) {
    const key = "src:" + id;
    const old = records[key];
    const cost = event === "start" ? Math.max(200,Math.min(12000,elapsed)) : event === "stall" ? 15000 : 23000;
    const entry = {at, cost:Math.round((4000 + routeHealth(id,records,at)) * .55 + cost * .45),
      starts:(old?.starts || 0) + (event === "start" ? 1 : 0),
      errors:(old?.errors || 0) + (event === "error" ? 1 : 0),
      stalls:(old?.stalls || 0) + (event === "stall" ? 1 : 0)};
    return Object.fromEntries([[key,entry], ...Object.entries(records)
      .filter(([k,v]) => k !== key && v?.at > at - 14 * 86400000)
      .sort((a,b) => b[1].at-a[1].at).slice(0,79)]);
  }

  function matchChartMovie(target, cards, allowConsensus = false) {
    if (!target?.name || target.type !== "movie") return null;
    const title = s => String(s || "").trim().toLowerCase()
      .replace(/[（(【](?:原声|國語|国语|粤语|粵語|普通话|英语|日语|国配)版?[）)】]$/, "")
      .replace(/[\s·•:：\-—_《》]/g,"");
    const candidates = cards.filter(c => c && title(c.name) === title(target.name)
      && !["tv","variety","short"].includes(c.section || classifyVodSection(c.typeName,c.name))
      && !/预告|花絮|解说|片段|trailer|更新至|全\d+集/i.test([c.name,c.typeName,c.remark].join(" "))
      && !(target.year && c.year && String(c.year) !== String(target.year))
      && !(target.id && +c.doubanId > 0 && String(c.doubanId) !== String(target.id)));
    const exact = candidates.find(c => +c.doubanId > 0 && String(c.doubanId) === String(target.id));
    if (exact) return exact;
    if (target.year) return candidates.find(c => String(c.year) === String(target.year)) || null;
    if (!allowConsensus || new Set(candidates.map(c => c.year).filter(Boolean)).size !== 1) return null;
    return candidates.find(c => c.year && new Set(c.routes?.map(r=>r.srcId)).size >= 2) || null;
  }

  function selectActiveVodSources(allSources, allowAdult) {
    const list = (Array.isArray(allSources) ? allSources : []).filter((s) => {
      if (!s || s.enabled === false || !s.api) return false;
      if (!allowAdult && Importer.isAdultSource(s)) return false;
      return true;
    });
    let stats = {};
    try { stats = JSON.parse(root.localStorage?.getItem("vod_route_stats") || "{}"); } catch {}
    const now = Date.now();
    list.sort((a, b) => {
      const aAlive = a.alive === true ? 0 : (a.alive === false ? 2 : 1);
      const bAlive = b.alive === true ? 0 : (b.alive === false ? 2 : 1);
      if (aAlive !== bAlive) return aAlive - bAlive;
      return routeHealth(a.id,stats,now) - routeHealth(b.id,stats,now)
        || (a.latency || 5000) - (b.latency || 5000);
    });
    return list;
  }

  function vodUrl(src, action, query) {
    const base = src.api.split("#")[0];
    const sep = !base.includes("?") ? "?" : /[?&]$/.test(base) ? "" : "&";
    return webResourceUrl(`${base}${sep}ac=${action}&${query}`);
  }

  function vodRows(data) {
    if (Array.isArray(data?.list)) return data.list;
    if (!hasNativeHttp() && Array.isArray(data?.data?.list)) return data.data.list;
    return null;
  }

  // 有些接口允许直接打开，却不允许网页脚本读取。只接受用户主动交给本页的 JSON。
  // 暂存一页，原始记录和分集链接不进入 IndexedDB、收藏或备份。
  let manualPage = null;
  function webVodPageUrl(src, {keyword, typeId, page = 1} = {}) {
    if (hasNativeHttp() || !src?.api || src.enabled === false) return "";
    const query = keyword ? `wd=${encodeURIComponent(keyword)}`
      : (typeId ? `t=${encodeURIComponent(typeId)}&` : "") + `pg=${page}`;
    try {
      const u = new URL(vodUrl(src, "detail", query));
      return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
    } catch { return ""; }
  }

  function importVodPage(src, text, allowAdult = false) {
    if (!webVodPageUrl(src) || (!allowAdult && Importer.isAdultSource(src))) throw new Error("请先选择可用的片源");
    if (typeof text !== "string" || text.length > 4 * 1024 * 1024) throw new Error("片单太大，请只选一页");
    let list;
    try { list = vodRows(JSON.parse(text.replace(/^\uFEFF/, ""))); }
    catch { throw new Error("请粘贴完整的 JSON 内容或选择下载的 JSON 文件"); }
    if (!list?.length) throw new Error("没有读到片单，请换一个片源");
    const rows = new Map();
    const items = [];
    for (const vod of list.slice(0, 100)) {
      if (!vod?.vod_id || typeof vod.vod_name !== "string" || typeof vod.vod_play_url !== "string") continue;
      const card = normalizeMacVodItem(vod, src);
      if (!card || rows.has(card.id) || (!allowAdult && Importer.isAdultItem(card))) continue;
      if (!parseVodPlayGroups(vod.vod_play_from, vod.vod_play_url).length) continue;
      rows.set(card.id, vod);
      items.push(card);
    }
    if (!items.length) throw new Error("这页没有可用的分集地址，请换一个片源");
    manualPage = {src, api:src.api, rows, items};
    return items;
  }

  function manualItems(sources, {allowAdult, keyword, section, typeId}) {
    const p = manualPage;
    if (!p || hasNativeHttp() || !sources.includes(p.src) || p.src.api !== p.api) return [];
    const q = toSimp(keyword).toLowerCase();
    return p.items.filter(card => (allowAdult || !Importer.isAdultItem(card))
      && (!q || toSimp(card.name).toLowerCase().includes(q))
      && (!section || section === "all" || card.section === section)
      && (!typeId || String(p.rows.get(card.id).type_id) === typeId));
  }

  // 只统计本次读取的结果，不追加探测，不保存关键词或接口地址。
  function failureCounts(failures) {
    const counts = {};
    for (const type of failures.values()) counts[type] = (counts[type] || 0) + 1;
    return counts;
  }

  async function readVodRows(src, query, {timeoutMs, signal, failures, search = false}) {
    const web = !hasNativeHttp();
    const read = async action => vodRows(await fetchJson(vodUrl(src, action, query), {
      timeoutMs: action === "list" ? Math.min(timeoutMs, 3500) : timeoutMs, signal, vod:true
    }));
    try {
      let rows;
      try {
        rows = await read("detail");
      } catch (e) {
        // 只在服务端能响应却不支持详情格式时改读简表。断网、跨域和限流不重复请求。
        if (!web || signal?.aborted || (e.status !== undefined && ![400,405,422].includes(e.status))) throw e;
      }
      if (!rows && !signal?.aborted && (web || search)) rows = await read("list");
      if (!rows) throw new Error("片源没有返回影片列表");
      failures.delete(src);
      return rows;
    } catch (e) {
      const type = e.relayFailed ? "relay" : e.timedOut || signal?.aborted ? "timeout" : e.status === 0 ? "network"
        : e.status ? `HTTP ${e.status}` : "format";
      failures.set(src, type);
      throw e;
    }
  }

  /** 拉取单个苹果 CMS 源的原生分类列表。 */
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
      data = await fetchJson(`${src.api}${sep}ac=list&pg=1`, { timeoutMs, signal: opts.signal, vod:true, categories:true });
    } catch {}
    if (!data || !Array.isArray(data.class) || !data.class.length) {
      try {
        data = await fetchJson(`${src.api}${sep}ac=detail&pg=1`, { timeoutMs, signal: opts.signal, vod:true, categories:true });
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

    const activeSources = selectActiveVodSources(opts.sources || [], allowAdult);
    const isSingleSource = !!(preferredSrcId && preferredSrcId !== "all");
    const webAuto = !hasNativeHttp() && !isSingleSource;
    const pool = isSingleSource ? [resolveVodSource(preferredSrcId, activeSources)].filter(Boolean)
      : activeSources.slice(0, webAuto ? 40 : 5);
    const empty = { items: [], hasMore: false, usedSources: [], sourceOkCount: 0 };
    if (!pool.length || opts.signal?.aborted) return empty;
    const scope = webAuto ? "vod_home_web" : "vod_home_v2";
    const cacheKey = (pg, list) => `${scope}:${allowAdult ? 1 : 0}:${preferredSrcId || "auto"}:${typeId || section}:p${pg}:${list.map(s=>s.id).join(",")}`;

    // 首屏按原顺序每批读取 5 个源。沿用首屏的来源翻页，避免切到另一批源的第二页。
    let candidates = pool;
    if (webAuto && page > 1) {
      const previous = opts.usedSources || (await NovaCache.get(cacheKey(1, pool)))?.usedSources;
      const ids = new Set((previous || []).map(s => s.id));
      candidates = ids.size ? pool.filter(s => ids.has(s.id)) : pool.slice(0, 5);
    }
    const key = cacheKey(page, candidates);
    if (!forceRefresh) {
      const cached = await NovaCache.get(key);
      if (Array.isArray(cached?.items) && cached.items.length) return cached;
    }
    const budget = webAuto && page === 1 && pool.length > 5 ? new AbortController() : null;
    const stop = () => budget?.abort();
    const signal = budget?.signal || opts.signal;
    // 首屏给一次完整的直连和逐条中转留出时间。第一批有结果后仍只等 900ms。
    const relayBudget = budget && pool.some(s => relayVodApis?.has(webResourceUrl(s.api)))
      ? webRelays.reduce((sum, r) => sum + relayWait(r, reqTimeout), 0) : 0;
    let timer = budget && setTimeout(stop, reqTimeout + Math.max(reqTimeout, relayBudget));
    const failures = new Map();
    const firstResult = () => {
      clearTimeout(timer);
      timer = setTimeout(stop, 900);
    };
    if (budget) opts.signal?.addEventListener("abort", stop, {once:true});
    try {
      let result = empty;
      const rolling = budget && section === "all";
      const step = rolling ? candidates.length : 5;
      for (let i = 0; i < candidates.length && !signal?.aborted && !opts.signal?.aborted; i += step) {
        const batch = await fetchVodHomeBatch(candidates.slice(i,i+step), {
          allowAdult, section, typeId, page, reqTimeout, signal, isSingleSource, failures,
          firstResult: rolling ? firstResult : null
        });
        if (opts.signal?.aborted) return empty;
        if (batch.items.length) {
          await NovaCache.set(key, batch, 20 * 60 * 1000, "vod");
          return batch;
        }
        if (batch.sourceOkCount || !result.sourceOkCount) result = batch;
      }
      if (!result.sourceOkCount && page === 1 && !opts.signal?.aborted) {
        const items = manualItems(pool, {allowAdult, section:isSingleSource ? "all" : section, typeId});
        if (items.length) return {...empty, items, manual:true};
      }
      return { ...result, failures: failureCounts(failures) };
    } finally {
      if (budget) {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", stop);
      }
    }
  }

  async function fetchVodHomeBatch(picked, {allowAdult, section, typeId, page, reqTimeout, signal, isSingleSource, failures, firstResult}) {
    const collected = [];
    let sourceOkCount = 0;
    let resolvedTypeId = typeId;
    let resolvedTypeName = "";

    const pullSourceList = async (src, tid, pg) => {
      const tParam = tid ? `t=${encodeURIComponent(tid)}&` : "";
      const list = await readVodRows(src, `${tParam}pg=${pg}`, {timeoutMs:reqTimeout, signal, failures});
      const items = [];
      for (const rawVod of list) {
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
          const cats = await fetchVodSourceCategories(src, { allowAdult, timeoutMs: reqTimeout, signal }).catch(() => []);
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
      // 最多五个请求同时在途，哪个先结束就补哪个空位。展示和翻页仍使用同一组。
      let winner = -1;
      const groups = new Map();
      async function latest(src, group) {
        let res = await pullSourceList(src, "", page);
        sourceOkCount++;
        if (!res.items.length && page === 1 && !signal?.aborted) {
          const cats = await fetchVodSourceCategories(src, {allowAdult, timeoutMs:reqTimeout, signal});
          if (cats.length && !signal?.aborted) res = await pullSourceList(src, cats[0].id, 1);
        }
        if (!res.items.length) return;
        if (winner < 0) firstResult?.();
        if (winner < 0 || group < winner) winner = group;
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(...res.items);
      }
      const pending = new Set();
      for (let i = 0; i < picked.length && !signal?.aborted; i++) {
        if (i && i % 5 === 0 && pending.size) {
          // 给同组快源短暂的返回机会，避免一条失败回复就触发下一组。
          let grace;
          await Promise.race([Promise.all(pending), new Promise(resolve => { grace = setTimeout(resolve, 200); })]);
          clearTimeout(grace);
        }
        if (pending.size >= 5) await Promise.race(pending);
        const group = Math.floor(i / 5) * 5;
        if (signal?.aborted || (winner >= 0 && group > winner)) break;
        const task = latest(picked[i], group).catch(() => {}).finally(() => pending.delete(task));
        pending.add(task);
      }
      await Promise.all(pending);
      if (winner >= 0) {
        picked = picked.slice(winner, winner + 5);
        collected.push(...groups.get(winner));
      }
    } else {
      // 多源聚合按大类浏览：先读取各源原生分类映射出候选 type_id 列表，主分类为空时自动尝试同大类子分类
      const catPairs = await Promise.all(
        picked.map(async (src) => {
          try {
            const cats = await fetchVodSourceCategories(src, { allowAdult, timeoutMs: reqTimeout, signal });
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
    return {
      items: merged,
      hasMore: isSingleSource ? collected.length >= 16 : collected.length >= 12,
      usedSources: picked.map((s) => ({ id: s.id, name: s.name })),
      sourceOkCount,
      resolvedTypeId,
      resolvedTypeName,
    };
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

    const activeSources = selectActiveVodSources(opts.sources || [], allowAdult).slice(0, opts.maxSources || 40);
    if (!activeSources.length) {
      opts.onUnavailable?.(0);
      return [];
    }

    const cacheKey = `vod_search:${allowAdult ? 1 : 0}:${q.toLowerCase()}:${activeSources.map(s => s.id + "@" + s.api).join("|")}`;
    if (!opts.forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) {
        if (onPartial) onPartial(cached, true);
        return cached;
      }
    }

    const rawMatches = [];
    let readable = 0;
    const failures = new Map();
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
          const list = await readVodRows(src, `wd=${encodeURIComponent(q)}`, {timeoutMs, signal, failures, search:true});
          if (signal?.aborted) return;
          readable++;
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

    if (!readable && !signal?.aborted) {
      const local = manualItems(activeSources, {allowAdult, keyword:q});
      if (local.length) {
        opts.onManual?.();
        return local;
      }
      opts.onUnavailable?.(activeSources.length, failureCounts(failures));
    }
    const finalCards = rankCards(mergeVodCards(rawMatches));
    if (finalCards.length > 0 && !(signal && signal.aborted)) {
      await NovaCache.set(cacheKey, finalCards, 15 * 60 * 1000, "vod");
    }
    return finalCards;
  }

  /**
   * 拉取单部影片完整详情与多线路剧集（自动聚合备用片源 routes）
   */
  function sameWork(a, b) {
    if (!a?.name || !b?.name || normalizeVodTitleKey(a.name) !== normalizeVodTitleKey(b.name)) return false;
    if (+a.doubanId > 0 && +b.doubanId > 0 && String(a.doubanId) !== String(b.doubanId)) return false;
    if (a.year && b.year && String(a.year) !== String(b.year)) return false;
    return !a.typeName || !b.typeName || classifyVodSection(a.typeName, a.name) === classifyVodSection(b.typeName, b.name);
  }

  async function fetchVodDetail(srcId, vodId, allSources, knownRoutes, onExtra) {
    const primarySrc = resolveVodSource(srcId, allSources);
    if (!primarySrc) throw new Error("未找到对应的影视源，请在导源中心检查片源");

    const fetchSingleRoute = async (sObj, vId) => {
      const saved = !hasNativeHttp() && manualPage?.src === sObj && sObj.api === manualPage.api
        && sObj.enabled !== false && manualPage.rows.get(String(vId));
      const vod = saved || vodRows(await fetchJson(vodUrl(sObj,"detail",`ids=${encodeURIComponent(vId)}`),
        {timeoutMs:6500, vod:true}))?.[0];
      if (!vod || (vod.vod_id && String(vod.vod_id) !== String(vId))) return null;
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

    async function loadExtras() {
      const more = [];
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
        if (!ex || !ex.groups.length || !sameWork(normalizeMacVodItem(vod, primarySrc), normalizeMacVodItem(ex.vod, ex.src))) continue;
        for (const g of ex.groups.slice(0, 2)) {
          more.push({
            ...g,
            name: `${ex.src.name} · ${g.name}`,
            srcId: ex.src.id,
            vodId: String(ex.vod.vod_id || ""),
          });
        }
      }
      return more;
    }
    if (extraRoutes.length) {
      if (allGroups.length && onExtra) loadExtras().then(onExtra).catch(() => {});
      else allGroups.push(...await loadExtras());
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
      doubanId: String(vod.vod_douban_id || "").trim(),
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
      for (const item of (Array.isArray(likeItems) ? likeItems : []).slice(0, 500)) {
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
      if (!s || !s.id || (s.id === "meting_injahow" && s.builtin)) continue;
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
    const sourceKey = s => [Importer.canonicalApiKey(s.api),s.kind || "meting",s.server || "netease"].join("|");
    const seenApi = new Set(cur.map(sourceKey));
    let added = 0;
    for (const m of (incoming || [])) {
      if (!m || !m.api) continue;
      const k = sourceKey(m);
      if (!Importer.canonicalApiKey(m.api) || seenApi.has(k)) continue;
      seenApi.add(k);
      let id = Importer.makeSourceId(m.api,m.id);
      const base = id;
      for (let i=2; cur.some(s=>s.id === id); i++) id = base + "_" + i;
      cur.push({
        id,
        name: m.name || Importer.friendlyNameFromUrl(m.api, "Meting音源"),
        kind: m.kind || "meting",
        server: m.server || "netease",
        api: m.api,
        builtin: false,
        enabled: m.enabled !== false,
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
  async function searchKuwoDirect(query, limit, page = 1, signal) {
    const q = String(query || "").trim();
    if (!q) return [];
    const rn = Math.max(1, Math.min(60, limit || 35));
    const url = `https://search.kuwo.cn/r.s?all=${encodeURIComponent(q)}&ft=music&newsearch=1&alflac=1&itemset=web_2013&client=kt&cluster=0&pn=${page-1}&rn=${rn}&vermerge=1&rformat=json&encoding=utf8&show_copyright_off=0&pcmp4=1&ver=mbox&vipver=MUSIC_8.7.6.0.BCS31`;
    const txt = await fetchText(url, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 5000, signal });
    const data = Importer.parseLooseJson(txt);
    if (!Array.isArray(data?.abslist)) throw new Error("酷我搜索暂不可用");
    const out = [];
    for (const it of data.abslist) {
      if (String(it.ONLINE ?? "1") === "0") continue;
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
  async function searchGdStudio(srcCfg, query, limit, page = 1, signal) {
    const server = srcCfg.server || "netease";
    const cnt = Math.max(1, Math.min(50, limit || 25));
    const sep = srcCfg.api.includes("?") ? "&" : "?";
    const url = `${srcCfg.api}${sep}types=search&source=${encodeURIComponent(server)}&name=${encodeURIComponent(query)}&count=${cnt}&pages=${page}`;
    const arr = await fetchJson(url, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 5000, signal });
    if (!Array.isArray(arr)) throw new Error("音源不支持搜索或暂时无法使用");
    return arr.slice(0,cnt)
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
  async function searchMetingSource(srcCfg, query, limit, signal) {
    const server = srcCfg.server || "netease";
    const sep = srcCfg.api.includes("?") ? "&" : "?";
    const url = `${srcCfg.api}${sep}server=${encodeURIComponent(server)}&type=search&id=${encodeURIComponent(query)}`;
    const arr = await fetchJson(url, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 5000, signal });
    if (!Array.isArray(arr)) throw new Error("音源不支持搜索或暂时无法使用");
    return arr.slice(0, limit || 30).filter(Boolean).map(it => ({
      id: String(it.id || [server,it.name || it.title,it.artist || it.author,it.album].join("_")),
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

  function musicText(value) {
    return decodeHtmlEntities(String(value || "").replace(/<\/?em>/gi,"")).normalize("NFKC");
  }
  function musicNorm(value) {
    return toSimp(musicText(value)).toLowerCase().replace(/[\s\-_·.,，。'"!！?？:：、\/&《》]+/g,"");
  }

  // Keep alternate IDs for playback and source filters, not just the first provider's ID.
  function mergeMusicTracks(lists, query, limit) {
    const key = musicNorm(query);
    const terms = musicText(query).split(/[\s\-—–·《》]+/).map(musicNorm).filter(Boolean);
    const groups = new Map();
    lists.forEach(list => list.forEach((track,i) => {
      if (!track?.name || !track.id) return;
      const title = musicNorm(track.name), artist = musicNorm(track.artist);
      const identity = title && artist ? title + "|" + artist : track.source + ":" + track.id;
      let group = groups.get(identity);
      if (!group) {
        const both = title + artist;
        const exact = title === key || both === key || artist + title === key;
        const variant = /伴奏|翻唱|原唱|纯音乐|钢琴版|卡拉OK|\bdj\b|remix|cover|instrumental|karaoke/i;
        let rank = exact ? 0 : terms.length > 1 && terms.every(t=>both.includes(t)) ? 1 :
          artist === key ? 2 : title.startsWith(key) ? 3 : title.includes(key) ? 4 : artist.includes(key) ? 5 : 6;
        if (variant.test(track.name) && !variant.test(query)) rank += 5;
        group = {rank, i, tracks:[]};
        groups.set(identity,group);
      }
      group.i = Math.min(i,group.i);
      if (!group.tracks.some(x => x.sourceId === track.sourceId && x.id === track.id)) group.tracks.push(track);
    }));
    return [...groups.values()].sort((a,b) => a.rank-b.rank ||
      Number(a.tracks.every(t=>t.catalog)) - Number(b.tracks.every(t=>t.catalog)) || a.i-b.i)
      .slice(0,limit).map(group => {
        group.tracks.sort((a,b) => Number(!!a.catalog)-Number(!!b.catalog));
        const [best,...others] = group.tracks;
        const {alternates,...main} = best;
        return {...main, pic:main.pic || others.find(t=>t.pic)?.pic || "",
          alternates:others.map(({alternates,...t})=>t)};
      });
  }

  async function searchCatalog(s, query, limit, page, signal) {
    const keyword = encodeURIComponent(query);
    const offset = (page - 1) * limit;
    const params = {
      qq:`format=json&key=${keyword}`,
      netease:`s=${keyword}&type=1&limit=${limit}&offset=${offset}`,
      kugou:`keyword=${keyword}&page=${page}&pagesize=${limit}&platform=WebFilter&filter=2&iscorrection=1&privilege_filter=0`,
      audius:`query=${keyword}&limit=${limit}&offset=${offset}&app_name=NovaHub`,
      deezer:`q=${keyword}&limit=${limit}&index=${offset}`,
      itunes:`term=${keyword}&country=hk&entity=song&limit=${limit}&offset=${offset}`,
      lrclib:`q=${keyword}`,
      saavn:`__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=${limit}&p=${page}&q=${keyword}`
    };
    const data = await fetchJson(s.api + "?" + params[s.kind],{signal, timeoutMs:5000});
    const names = items => Array.isArray(items) ? items.map(x=>x?.name).filter(Boolean).join(" / ") : "";
    const track = (id,name,artist,album,pic) => ({
      id:String(id || ""), source:s.kind, name:musicText(name), artist:musicText(artist),
      album:musicText(album), pic:/^https?:\/\//i.test(pic) ? upgradeHttps(pic) : ""
    });
    let rows, parse;
    switch (s.kind) {
      case "qq":
        rows = data.data?.song?.itemlist;
        parse = x => track(x.mid || x.id, x.name, x.singer, x.album);
        break;
      case "netease":
        rows = data.result?.songs || (data.result?.songCount === 0 ? [] : null);
        parse = x => track(x.id, x.name, names(x.ar || x.artists), (x.al || x.album)?.name, (x.al || x.album)?.picUrl);
        break;
      case "kugou":
        rows = data.status === 1 && data.data?.lists;
        parse = x => track(x.FileHash || x.Audioid, x.SongName, x.SingerName, x.AlbumName, x.Image?.replace("{size}","240"));
        break;
      case "audius":
        rows = data.data;
        parse = x => x.is_streamable && !x.is_stream_gated && x.access?.stream !== false && /^[a-zA-Z0-9_-]+$/.test(x.id)
          ? track(x.id, x.title, x.user?.name, x.genre, x.artwork?.["150x150"]) : null;
        break;
      case "deezer":
        rows = data.data;
        parse = x => track(x.id, x.title, x.artist?.name, x.album?.title, x.album?.cover_medium);
        break;
      case "itunes":
        rows = data.results;
        parse = x => track(x.trackId, x.trackName, x.artistName, x.collectionName);
        break;
      case "lrclib":
        rows = data;
        parse = x => track(x.id, x.trackName || x.name, x.artistName, x.albumName);
        break;
      case "saavn":
        rows = data.results;
        parse = x => track(x.id, x.title, names(x.more_info?.artistMap?.primary_artists), x.more_info?.album, x.image);
        break;
    }
    if (!Array.isArray(rows)) throw new Error("曲库暂未返回有效结果");
    return rows.slice(0,limit).filter(Boolean).map(parse).filter(t=>t?.id && t.name);
  }

  const musicSearchCache = new Map();
  async function searchMusicSource(s, q, size, page, signal) {
    const cacheKey = JSON.stringify([s.id,s.kind,s.api,s.server,q,size,page]);
    const cached = musicSearchCache.get(cacheKey);
    if (cached && Date.now()-cached.at < 180000) return cached.rows;
    let list;
    if (s.kind === "kuwo") list = await searchKuwoDirect(q,size,page,signal);
    else if (s.kind === "gdstudio") list = await searchGdStudio(s,q,size,page,signal);
    else if (!s.builtin || s.kind === "meting") list = await searchMetingSource(s,q,size,signal);
    else list = await searchCatalog(s,q,size,page,signal);
    const rows = list.map(t=>({...t,sourceId:s.id,sourceName:s.name,catalog:!!s.catalog}));
    if (!signal?.aborted && rows.length) {
      if (musicSearchCache.size >= 60) musicSearchCache.delete(musicSearchCache.keys().next().value);
      musicSearchCache.set(cacheKey,{at:Date.now(),rows});
    }
    return rows;
  }

  async function searchMusicTracks(query, opts = {}) {
    const q = String(query || "").normalize("NFKC").trim().replace(/\s+/g," ");
    if (!q || opts.signal?.aborted) return [];
    const page = Math.max(1,Number(opts.page) || 1);
    const limit = Math.max(1, Math.min(500,opts.limit || 100));
    const size = Math.min(30,limit);
    const sources = getMusicSources().filter(s => s.enabled !== false &&
      (!opts.audioOnly || !s.catalog) && (!opts.exclude || !opts.exclude.has(s.id)) &&
      (page === 1 || !["lrclib","meting","qq"].includes(s.kind)));
    const lists = sources.map(()=>[]);
    const status = {total:sources.length,done:0,failed:0,hits:0,more:false};
    let cursor = 0;
    async function worker() {
      while (cursor < sources.length && !opts.signal?.aborted) {
        const i = cursor++, s = sources[i];
        try {
          lists[i] = await searchMusicSource(s,q,size,page,opts.signal);
          if (lists[i].length) status.hits++;
          if (lists[i].length >= size && !["lrclib","meting","qq"].includes(s.kind)) status.more = true;
        } catch { status.failed++; }
        if (opts.signal?.aborted) return;
        status.done++;
        opts.onProgress?.({...status}, lists[i]);
      }
    }
    await Promise.all(Array.from({length:Math.min(sources.length,5)},worker));
    return opts.signal?.aborted ? [] : mergeMusicTracks(lists,q,limit);
  }

  /** 酷我无损直连取流（999=2000kflac 逐级降级至 128kmp3） */
  async function resolveKuwoUrl(rid, br, signal) {
    const chains = {
      "999": ["2000kflac", "320kmp3", "192kmp3", "128kmp3"],
      "320": ["320kmp3", "192kmp3", "128kmp3"],
      "192": ["192kmp3", "128kmp3"],
      "128": ["128kmp3"],
    };
    const steps = chains[String(br || "999")] || chains["999"];
    for (const brTry of steps) {
      if (signal?.aborted) return {url:""};
      try {
        const u = `http://nmobi.kuwo.cn/mobi.s?f=web&user=0&type=convert_url_with_sign&rid=${encodeURIComponent(rid)}&br=${brTry}&source=kwplayer_ar_5.1.0.0_B_jiakong_vh.apk`;
        const data = await fetchJson(u, { headers: { "User-Agent": "okhttp/3.10.0" }, timeoutMs: 2800, signal });
        const playUrl = data && data.data && data.data.url ? String(data.data.url) : "";
        if (playUrl) {
          return { url: upgradeHttps(playUrl), br: (data.data && data.data.bitrate) || brTry };
        }
      } catch {}
    }
    try {
      const u2 = `https://antiserver.kuwo.cn/anti.s?type=convert_url3&rid=${encodeURIComponent(rid)}&format=mp3`;
      const d2 = await fetchJson(u2, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 2800, signal });
      if (d2 && d2.url) return { url: upgradeHttps(d2.url), br: 128 };
    } catch {}
    return { url: "", br: 0 };
  }

  /** GDStudio 取播放直链与封面 */
  async function resolveGdStudioUrl(track, br, signal) {
    const server = String(track.source || "gd:netease").split(":")[1] || "netease";
    const apiBase = track.apiBase || "https://music-api.gdstudio.xyz/api.php";
    const sep = apiBase.includes("?") ? "&" : "?";
    const brVal = String(br || "999") === "999" ? "999" : String(br || "320");
    const u = `${apiBase}${sep}types=url&source=${encodeURIComponent(server)}&id=${encodeURIComponent(track.id)}&br=${brVal}`;
    const data = await fetchJson(u, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 4500, signal });
    if (!data?.url) return {url:""};
    let pic = track.pic || "";
    if (!pic && track.picId) {
      try {
        const pu = `${apiBase}${sep}types=pic&source=${encodeURIComponent(server)}&id=${encodeURIComponent(track.picId)}&size=500`;
        const pd = await fetchJson(pu, { headers: { "User-Agent": UA_DESKTOP }, timeoutMs: 2000, signal });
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

  async function resolveAudioCandidate(track, br, signal) {
    const src = track.source || "kuwo";
    if (src === "netease" && /^\d+$/.test(track.id)) {
      const rate = br === "999" ? 999000 : Number(br)*1000;
      let data;
      try {
        data = await fetchJson(`https://music.163.com/api/song/enhance/player/url?ids=%5B${track.id}%5D&br=${rate}`,
          {headers:{"Referer":"https://music.163.com/"},timeoutMs:4500,signal});
      } catch (error) {
        // 备用歌单已提供本曲音频时，仅在网页无法读取接口时尝试原有直链。
        if (!hasNativeHttp() && !signal?.aborted && error.status === 0 && track.sourceId === "netease_direct"
            && /^https?:\/\//i.test(track.url)) {
          return {url:upgradeHttps(track.url), pic:track.pic, streamOnly:true};
        }
        throw error;
      }
      const audio = data?.data?.[0];
      if (audio && String(audio.id) === String(track.id) && !audio.freeTrialInfo && /^https?:\/\//i.test(audio.url)) {
        return {url:upgradeHttps(audio.url),br:audio.br/1000,pic:track.pic};
      }
    } else if (src === "audius" && /^[a-zA-Z0-9_-]+$/.test(track.id)) {
      return {url:`https://api.audius.co/v1/tracks/${track.id}/stream?app_name=NovaHub`,pic:track.pic,streamOnly:true};
    } else if (src === "kuwo") return resolveKuwoUrl(track.id,br,signal);
    else if (src.startsWith("gd:")) return resolveGdStudioUrl(track,br,signal);
    else if (!track.catalog && /^https?:\/\//i.test(track.url)) return {url:upgradeHttps(track.url),pic:track.pic};
    return null;
  }

  function matchingRecording(a,b) {
    const versions = /现场|伴奏|翻唱|原唱|纯音乐|钢琴版|加速|降调|混音|粤语|国语|日语|英文|\blive\b|\bdj\b|remix|cover|instrumental|karaoke|acoustic|re-?master(?:ed)?/ig;
    const version = x => (musicText(x.name).toLowerCase().match(versions) || []).sort().join(",");
    if (version(a) !== version(b)) return false;
    const artist = musicNorm(a.artist);
    if (!artist || artist === "未知歌手" || artist !== musicNorm(b.artist)) return false;
    return musicNorm(a.name) === musicNorm(b.name);
  }

  async function resolveMusicTrackUrl(track, bitrate) {
    const empty = {url:"",br:0};
    if (!track) return empty;
    const br = String(bitrate || "999");
    const enabled = new Set(getMusicSources().filter(s=>s.enabled).map(s=>s.id));
    const seen = new Set(), excluded = new Set();
    const ac = new AbortController();
    const timer = setTimeout(()=>ac.abort(),16000);
    const attempt = async candidate => {
      if (ac.signal.aborted || candidate.catalog || (candidate.sourceId && !enabled.has(candidate.sourceId))) return;
      if (candidate !== track && !matchingRecording(track,candidate)) return;
      const key = [candidate.sourceId || candidate.source,candidate.id].join(":");
      if (seen.has(key) || (candidate.sourceId && excluded.has(candidate.sourceId))) return;
      seen.add(key);
      if (candidate.sourceId) excluded.add(candidate.sourceId);
      try {
        const r = await resolveAudioCandidate(candidate,br,ac.signal);
        if (!r?.url || !/^https?:\/\//i.test(r.url)) return;
        if (candidate === track) return r;
        return {...r,pic:track.pic || r.pic || candidate.pic,fallbackSource:candidate.sourceName || candidate.source,fallbackTrack:candidate};
      } catch {}
    };
    try {
      const legacy = track.source === "gd:netease" && !track.sourceId && !track.apiBase;
      const known = [legacy ? {...track,source:"netease",sourceId:"netease_direct",sourceName:"网易云音乐"} : track,
        ...(Array.isArray(track.alternates) ? track.alternates : [])];
      for (const candidate of known) {
        const r = await attempt(candidate);
        if (r) return r;
      }
      if (!track.name || !track.artist || ac.signal.aborted) return empty;
      const q = `${track.name} ${track.artist}`;
      const other = await searchMusicTracks(q,{limit:12, audioOnly:true, exclude:excluded, signal:ac.signal});
      for (const row of other) {
        for (const candidate of [row,...row.alternates]) {
          const r = await attempt(candidate);
          if (r) return r;
        }
      }
      return empty;
    } finally { clearTimeout(timer); ac.abort(); }
  }

  /** 提取网易云歌词文本，若含 yrc 逐字时间轴则优先返回，否则回退标准 LRC */
  function pickNeteaseLyricText(ld) {
    const yrc = String((ld && ld.yrc && ld.yrc.lyric) || "").trim();
    if (/\[\d+,\d+\]\(\d+,\d+,\d+\)/.test(yrc)) return yrc;
    return String((ld && ld.lrc && ld.lrc.lyric) || (ld && ld.tlyric && ld.tlyric.lyric) || "").trim();
  }

  /** 多级精准歌词获取（优先按原曲目真实 ID 直取，避免按关键词盲搜导致歌词错歌或不同步） */
  async function fetchMusicLyric(track) {
    if (!track) return "";
    if (track.lrc && track.lrc.includes("[")) return track.lrc;
    const srcTag = String(track.source || "kuwo");
    const rawId = String(track.lyricId || track.id || "").trim();
    const cacheKey = `music_lrc_v3:${srcTag}:${rawId}:${(track.name || "").toLowerCase()}:${(track.artist || "").toLowerCase()}`;
    const cached = await NovaCache.get(cacheKey);
    if (typeof cached === "string" && cached.length > 10) return cached;

    let lrcText = "";
    const hasTimeline = (txt) => typeof txt === "string" && (/\[\d{1,3}:\d{2}/.test(txt) || /\[\d+,\d+\]\(\d+,\d+,\d+\)/.test(txt));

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
    } else if ((srcTag === "netease" || srcTag.startsWith("gd:")) && rawId) {
      const server = srcTag.split(":")[1] || "netease";
      // 1a. 网易云数字 ID 直连官方歌词接口（低延迟且精确匹配原曲版本）
      if (server === "netease" && /^\d+$/.test(rawId)) {
        try {
          const hdr = { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" };
          const lu = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(rawId)}&lv=1&kv=1&tv=-1&yv=1`;
          const ld = await fetchJson(lu, { headers: hdr, timeoutMs: 4000 });
          const cand = pickNeteaseLyricText(ld);
          if (hasTimeline(cand)) lrcText = cand;
        } catch {}
      }
      // 1b. GDStudio 按原音源与原 lyricId/id 直取歌词
      if (!lrcText && srcTag.startsWith("gd:")) {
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
            const lu = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(best.id)}&lv=1&kv=1&tv=-1&yv=1`;
            const ld = await fetchJson(lu, { headers: hdr, timeoutMs: 4000 });
            const cand = pickNeteaseLyricText(ld);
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
          let cands = await searchKuwoDirect(q, 6).catch(()=>[]);
          if (!cands.length && item.artist) cands = await searchKuwoDirect(item.name, 6).catch(()=>[]);
          if (!cands.length) cands = await searchMusicTracks(q, { limit: 5, audioOnly:true });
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
    const server = new URL(base);
    if (server.protocol !== "https:" || server.username || server.password || server.hash || server.search)
      throw new Error("请使用 HTTPS 目录地址，账号与密码请单独填写");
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
      method: "PUT", privateRequest: true, signal: cfg.signal,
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
    const res = await httpRequest(targetUrl, { method: "GET", privateRequest: true, headers, timeoutMs: 12000 });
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
   * 6. v3.1.0 体验增强引擎：豆瓣热榜、实时搜索联想、歌词多候选与追剧更新监测
   * ============================================================================ */

  // 豆瓣电影分类榜的公开类型编号，与热门推荐分开。
  const MOVIE_GENRES = [
    [11,"剧情"],[24,"喜剧"],[5,"动作"],[13,"爱情"],[17,"科幻"],[25,"动画"],
    [10,"悬疑"],[19,"惊悚"],[20,"恐怖"],[1,"纪录片"],[23,"短片"],[14,"音乐"],
    [7,"歌舞"],[28,"家庭"],[8,"儿童"],[2,"传记"],[4,"历史"],[22,"战争"],
    [3,"犯罪"],[27,"西部"],[16,"奇幻"],[15,"冒险"],[12,"灾难"],[29,"武侠"],
    [30,"古装"],[18,"运动"],[31,"黑色电影"]
  ];

  function doubanPoster(raw) {
    const url = upgradeHttps(raw);
    return /^https:\/\/img\d*\.doubanio\.com\/view\/photo\/[a-z0-9_]+\/public\/p\d+\.(?:jpe?g|png|webp)$/i.test(url) ? url : "";
  }

  function rankedMovies(rows) {
    if (!Array.isArray(rows)) return [];
    const ordered = rows.map(row => {
      if (!row?.title || !row.id) return null;
      const rate = Number(row.score || row.rating?.[0]);
      if (!(rate > 0 && rate <= 10)) return null;
      const name = decodeHtmlEntities(String(row.title)).trim();
      if (!name) return null;
      return {
        id: String(row.id), name, rate: rate.toFixed(1),
        votes: Math.max(0, Number(row.vote_count) || 0),
        region: Array.isArray(row.regions) ? row.regions.slice(0, 2).join(" / ") : "",
        year: String(row.release_date || "").match(/^\d{4}/)?.[0] || "",
        pic: doubanPoster(row.cover_url || row.cover), type: "movie",
      };
    }).filter(Boolean).sort((a,b) => b.rate - a.rate || b.votes - a.votes);
    const seen = new Set();
    return ordered.filter(row => !seen.has(row.id) && seen.add(row.id)).slice(0,10);
  }

  async function fetchMovieTop10(genre, {forceRefresh = false, signal, localOnly = false} = {}) {
    const code = Number(genre);
    if (!MOVIE_GENRES.some(([id]) => id === code)) throw new Error("未知电影类型");
    const key = "movie_top10_v1:" + code;
    const cached = await NovaCache.get(key);
    if (signal?.aborted) throw new Error("已取消");
    if (!forceRefresh && cached?.items?.length === 10 && Date.now() - cached.at < 3 * 3600000) {
      return {...cached, from: "cache"};
    }
    const saved = () => {
      const backup = root.__NH_MOVIE_CHARTS__?.[code];
      if (cached?.items?.length === 10 && cached.at >= (backup?.at || 0)) return {...cached, from:"stale"};
      const items = rankedMovies(backup?.items);
      return items.length === 10 ? {items, at:backup.at, from:"bundled"} : null;
    };
    if (localOnly) return saved();
    try {
      const rows = await fetchJson(`https://movie.douban.com/j/chart/top_list?type=${code}&interval_id=100:90&action=&start=0&limit=100`, {
        douban:true,
        headers: {"User-Agent": UA_DESKTOP, "Referer": "https://movie.douban.com/"},
        timeoutMs: 7000, signal
      });
      const items = rankedMovies(rows);
      if (signal?.aborted || items.length !== 10) throw new Error("未取得完整榜单");
      const result = {items, at: Date.now()};
      await NovaCache.set(key, result, 30 * 86400000, "vod");
      return {...result, from: "online"};
    } catch (err) {
      if (signal?.aborted) throw err;
      const fallback = saved();
      if (fallback) return fallback;
      throw err;
    }
  }

  /** 从观看历史与影视库中统计用户偏好的电影类型 */
  function inferHistoryGenres(history = [], library = []) {
    const counts = new Map();
    const bump = (id, weight = 1) => counts.set(id, (counts.get(id) || 0) + weight);
    const matchText = (txt, weight) => {
      const s = String(txt || "");
      if (!s) return;
      for (const [id, name] of MOVIE_GENRES) {
        if (s.includes(name) || (name === "纪录片" && s.includes("纪录")) || (name === "黑色电影" && s.includes("黑色"))) {
          bump(id, weight);
        }
      }
    };
    for (const h of Array.isArray(history) ? history.slice(0, 60) : []) {
      matchText([h?.typeName, h?.genre, h?.remark, h?.name].filter(Boolean).join(" "), 2);
    }
    for (const lib of Array.isArray(library) ? library.slice(0, 60) : []) {
      const w = lib?.status === "watched" || lib?.status === "watching" ? 2 : 1;
      matchText([lib?.typeName, lib?.genre, lib?.tag, lib?.name].filter(Boolean).join(" "), w);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => ({ id, name: MOVIE_GENRES.find(([gid]) => gid === id)?.[1] || "", count }))
      .filter((x) => x.name);
  }

  function normalizeSearchMovies(rows, genreLabel = "") {
    if (!Array.isArray(rows)) return [];
    const curYear = new Date().getFullYear();
    const out = [];
    const seen = new Set();
    for (const row of rows) {
      const title = decodeHtmlEntities(String(row?.title || "")).trim();
      const id = String(row?.id || title);
      if (!title || !id || seen.has(id)) continue;
      const rateNum = Number(row?.rate || row?.score || row?.rating?.[0] || 0);
      if (!(rateNum > 0 && rateNum <= 10)) continue;
      seen.add(id);
      const yearStr = String(row?.year || row?.release_date || "").match(/\d{4}/)?.[0] || "";
      const yNum = Number(yearStr) || 0;
      const isRecent = yNum >= curYear - 6;
      out.push({
        id,
        name: title,
        rate: rateNum.toFixed(1),
        votes: Math.max(0, Number(row?.vote_count) || 0),
        region: Array.isArray(row?.regions) ? row.regions.slice(0, 2).join(" / ") : (row?.region || ""),
        year: yearStr,
        pic: doubanPoster(row?.cover_url || row?.cover),
        type: "movie",
        tag: genreLabel,
        _recentScore: (isRecent ? 2.5 : yNum >= curYear - 12 ? 1.0 : 0) + rateNum,
      });
    }
    return out.sort((a, b) => b._recentScore - a._recentScore || Number(b.year || 0) - Number(a.year || 0) || Number(b.rate) - Number(a.rate));
  }

  async function searchDoubanGenreMovies(tagName, { signal } = {}) {
    const headers = { "User-Agent": UA_DESKTOP, "Referer": "https://movie.douban.com/" };
    const urls = [
      `https://movie.douban.com/j/new_search_subjects?sort=S&range=6.5,10&tags=${encodeURIComponent("电影," + tagName)}&start=0`,
      `https://movie.douban.com/j/search_subjects?type=movie&tag=${encodeURIComponent(tagName)}&sort=recommend&page_limit=45&page_start=0`,
    ];
    for (const url of urls) {
      try {
        const res = await fetchJson(url, { douban: true, headers, timeoutMs: 6500, signal });
        const list = Array.isArray(res?.data) ? res.data : Array.isArray(res?.subjects) ? res.subjects : [];
        const items = normalizeSearchMovies(list, tagName);
        if (items.length >= 4) return items;
      } catch (err) {
        if (signal?.aborted) throw err;
      }
    }
    return [];
  }

  /**
   * 今晚看什么增强推荐：
   * - mode="recent": 优先在线搜索近年评价不错的高分电影，失败回退离线榜单；
   * - mode="classic": 直接走经典高分分类榜；
   * - genre="guess": 根据观影历史偏好类型自动推荐，无明显偏好时推荐豆瓣高分热门新片；
   * - genre="adult": 限制级分类推荐（结合 R 级高分标签）。
   */
  async function fetchTonightMovies(genre, { mode = "recent", preferredGenres = [], forceRefresh = false, signal } = {}) {
    if (genre === "guess") {
      const topPrefs = (Array.isArray(preferredGenres) ? preferredGenres : []).slice(0, 2);
      const tags = topPrefs.length ? topPrefs.map((g) => g.name) : ["热门", "豆瓣高分"];
      const cacheKey = `tonight_guess_v1:${tags.join(",")}`;
      if (!forceRefresh) {
        const cached = await NovaCache.get(cacheKey);
        if (cached?.items?.length && Date.now() - cached.at < 3 * 3600000) {
          return { ...cached, from: "cache", reason: topPrefs.length ? `根据你常看的「${topPrefs.map((g) => g.name).join(" / ")}」推荐` : "全网近期高分口碑推荐" };
        }
      }
      const merged = [];
      const seen = new Set();
      for (const t of tags) {
        const rows = await searchDoubanGenreMovies(t, { signal });
        for (const r of rows) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            merged.push(r);
          }
        }
      }
      if (merged.length) {
        const result = { items: merged.slice(0, 40), at: Date.now() };
        await NovaCache.set(cacheKey, result, 6 * 3600000, "vod");
        return { ...result, from: "online", reason: topPrefs.length ? `根据你常看的「${topPrefs.map((g) => g.name).join(" / ")}」推荐` : "全网近期高分口碑推荐" };
      }
      const fallbackCode = topPrefs[0]?.id || 11;
      const fb = await fetchMovieTop10(fallbackCode, { signal });
      return { ...fb, reason: topPrefs.length ? `离线兜底 · ${topPrefs[0].name}` : "离线口碑榜单" };
    }

    if (genre === "adult") {
      const cacheKey = "tonight_adult_v1";
      if (!forceRefresh) {
        const cached = await NovaCache.get(cacheKey);
        if (cached?.items?.length && Date.now() - cached.at < 6 * 3600000) {
          return { ...cached, from: "cache", reason: "高分尺度向 / R 级电影推荐" };
        }
      }
      const merged = [];
      const seen = new Set();
      for (const t of ["情色", "R级", "犯罪"]) {
        const rows = await searchDoubanGenreMovies(t, { signal });
        for (const r of rows) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            merged.push(r);
          }
        }
        if (merged.length >= 24) break;
      }
      if (merged.length) {
        const result = { items: merged.slice(0, 36), at: Date.now() };
        await NovaCache.set(cacheKey, result, 6 * 3600000, "vod");
        return { ...result, from: "online", reason: "高分尺度向 / R 级电影推荐" };
      }
      const fb = await fetchMovieTop10(3, { signal });
      return { ...fb, reason: "离线犯罪/尺度向高分榜" };
    }

    const code = Number(genre);
    const genreEntry = MOVIE_GENRES.find(([id]) => id === code);
    if (!genreEntry) throw new Error("未知电影类型");
    if (mode === "classic") {
      return await fetchMovieTop10(code, { forceRefresh, signal });
    }
    const cacheKey = `tonight_recent_v1:${code}`;
    if (!forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (cached?.items?.length && Date.now() - cached.at < 6 * 3600000) {
        return { ...cached, from: "cache", reason: `网上近期高分 · ${genreEntry[1]}` };
      }
    }
    const items = await searchDoubanGenreMovies(genreEntry[1], { signal });
    if (items.length) {
      const result = { items: items.slice(0, 36), at: Date.now() };
      await NovaCache.set(cacheKey, result, 6 * 3600000, "vod");
      return { ...result, from: "online", reason: `网上近期高分 · ${genreEntry[1]}` };
    }
    return await fetchMovieTop10(code, { forceRefresh, signal });
  }

  const DOUBAN_HOT_TABS = [
    { id: "movie_hot", name: "热门电影", type: "movie", tag: "热门" },
    { id: "tv_cn", name: "热门国产剧", type: "tv", tag: "国产剧" },
    { id: "movie_top", name: "豆瓣高分", type: "movie", tag: "豆瓣高分" },
    { id: "tv_us", name: "热门美剧", type: "tv", tag: "美剧" },
    { id: "tv_anime", name: "热门动漫", type: "tv", tag: "日本动画" },
    { id: "tv_variety", name: "热门综艺", type: "tv", tag: "综艺" },
  ];

  /** 拉取豆瓣公开热门影视榜单（6 小时本地缓存，点片即全网搜源播放） */
  async function fetchDoubanHotList(tabId, options) {
    const opts = options || {};
    const tab = DOUBAN_HOT_TABS.find((t) => t.id === tabId) || DOUBAN_HOT_TABS[0];
    const limit = Math.max(6, Math.min(30, Number(opts.limit) || 20));
    const cacheKey = `douban_hot_v2:${tab.id}:${limit}`;
    if (!opts.forceRefresh) {
      const cached = await NovaCache.get(cacheKey);
      if (Array.isArray(cached) && cached.length > 0) return cached;
    }

    const url = `https://movie.douban.com/j/search_subjects?type=${encodeURIComponent(tab.type)}&tag=${encodeURIComponent(tab.tag)}&sort=recommend&page_limit=${limit}&page_start=0`;
    const data = await fetchJson(url, {
      douban:true,
      headers: {
        "User-Agent": UA_DESKTOP,
        "Referer": "https://movie.douban.com/",
      },
      timeoutMs: 6500,
      signal: opts.signal,
    });
    const list = (data && Array.isArray(data.subjects)) ? data.subjects : [];
    const out = list
      .map((it) => {
        const title = decodeHtmlEntities(it.title || "").trim();
        if (!title) return null;
        return {
          id: String(it.id || title),
          name: title,
          rate: String(it.rate || "").trim(),
          pic: doubanPoster(it.cover || it.cover_url),
          year: String(it.year || it.release_date || "").match(/^\d{4}/)?.[0] || "",
          isNew: !!it.is_new,
          tag: tab.name,
          type: tab.type,
        };
      })
      .filter(Boolean);

    if (out.length > 0) {
      await NovaCache.set(cacheKey, out, 6 * 3600 * 1000, "vod");
    }
    return out;
  }

  /** 顶栏实时搜索联想词（影视走豆瓣联想，音乐走网易云/酷我联想） */
  async function fetchSearchSuggestions(keyword, mode) {
    const q = String(keyword || "").trim();
    if (q.length < 1) return [];
    const m = mode === "music" ? "music" : "vod";
    const cacheKey = `search_sug_v1:${m}:${q.toLowerCase()}`;
    const cached = await NovaCache.get(cacheKey);
    if (Array.isArray(cached) && cached.length > 0) return cached;

    const out = [];
    const seen = new Set();
    const pushSug = (text, sub = "") => {
      const t = String(text || "").trim();
      if (!t || seen.has(t.toLowerCase())) return;
      seen.add(t.toLowerCase());
      out.push({ text: t, sub: String(sub || "").trim() });
    };

    try {
      if (m === "music") {
        const u = `https://music.163.com/api/search/suggest/web?s=${encodeURIComponent(q)}`;
        const d = await fetchJson(u, {
          headers: { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" },
          timeoutMs: 3000,
        });
        const res = d && d.result ? d.result : {};
        for (const ar of (res.artists || []).slice(0, 3)) {
          pushSug(ar.name, "歌手");
        }
        for (const s of (res.songs || []).slice(0, 6)) {
          const arName = Array.isArray(s.artists) && s.artists[0] ? s.artists[0].name : "";
          pushSug(s.name, arName ? `歌曲 · ${arName}` : "歌曲");
        }
      } else {
        const u = `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(q)}`;
        const arr = await fetchJson(u, {
          headers: { "User-Agent": UA_DESKTOP, "Referer": "https://movie.douban.com/" },
          timeoutMs: 3000,
        });
        if (Array.isArray(arr)) {
          for (const it of arr.slice(0, 8)) {
            if (!it || !it.title) continue;
            pushSug(decodeHtmlEntities(it.title), [it.year, it.type === "movie" ? "电影" : it.type === "tv" ? "剧集" : ""].filter(Boolean).join(" · "));
          }
        }
      }
    } catch {}

    const trimmed = out.slice(0, 8);
    if (trimmed.length > 0) {
      await NovaCache.set(cacheKey, trimmed, 15 * 60 * 1000, m === "music" ? "music" : "vod");
    }
    return trimmed;
  }

  /** 拉取歌曲的多条候选歌词（用于播放页手动换歌词） */
  async function searchMusicLyricCandidates(track) {
    if (!track || !track.name) return [];
    const qStr = `${track.name} ${track.artist || ""}`.trim();
    const out = [];
    const seen = new Set();
    try {
      const hdr = { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" };
      const su = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(qStr)}&type=1&limit=8`;
      const sd = await fetchJson(su, { headers: hdr, timeoutMs: 4500 });
      const songs = (sd && sd.result && Array.isArray(sd.result.songs)) ? sd.result.songs : [];
      for (const s of songs) {
        const id = String(s.id || "");
        if (!id || seen.has("ne:" + id)) continue;
        seen.add("ne:" + id);
        out.push({
          source: "netease",
          id,
          name: s.name || "",
          artist: Array.isArray(s.artists) ? s.artists.map((a) => a.name).join(" / ") : "",
          album: (s.album && s.album.name) || "",
        });
      }
    } catch {}
    try {
      const kwList = await searchKuwoDirect(qStr, 6);
      for (const k of kwList) {
        if (!k.id || seen.has("kw:" + k.id)) continue;
        seen.add("kw:" + k.id);
        out.push({
          source: "kuwo",
          id: k.id,
          name: k.name || "",
          artist: k.artist || "",
          album: k.album || "",
        });
      }
    } catch {}
    return out.slice(0, 12);
  }

  /** 按指定来源与 ID 拉取单条 LRC 歌词（供手动换歌词使用） */
  async function fetchMusicLyricByCandidate(cand) {
    if (!cand || !cand.id) return "";
    if (cand.source === "kuwo") {
      try {
        const u = `http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(cand.id)}`;
        const d = await fetchJson(u, { headers: { "User-Agent": UA_MOBILE }, timeoutMs: 4000 });
        const lrclist = (d && d.data && Array.isArray(d.data.lrclist)) ? d.data.lrclist : [];
        return lrclist
          .map((item) => {
            const sec = parseFloat(item.time || 0) || 0;
            const mm = String(Math.floor(sec / 60)).padStart(2, "0");
            const ss = (sec % 60).toFixed(2).padStart(5, "0");
            const txt = decodeHtmlEntities(item.lineLyric || "");
            return txt ? `[${mm}:${ss}]${txt}` : "";
          })
          .filter(Boolean)
          .join("\n");
      } catch {
        return "";
      }
    }
    try {
      const hdr = { "User-Agent": UA_DESKTOP, "Referer": "https://music.163.com/" };
      const lu = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(cand.id)}&lv=1&kv=1&tv=-1&yv=1`;
      const ld = await fetchJson(lu, { headers: hdr, timeoutMs: 4500 });
      return pickNeteaseLyricText(ld);
    } catch {
      return "";
    }
  }

  /** 并发静默监测追剧收藏更新（返回每部有新更新的剧集增量） */
  async function checkVodLikesUpdate(likes, sources, options) {
    const opts = options || {};
    const list = Array.isArray(likes) ? likes.slice(0, 12) : [];
    const results = {};
    if (!list.length) return results;

    await Promise.all(
      list.map(async (item) => {
        if (!item || !item.srcId || !item.id) return;
        const src = resolveVodSource(item.srcId, sources || []);
        if (!src || !src.api) return;
        const vodKey = `${item.srcId}:${item.id}`;
        try {
          const data = await fetchJson(vodUrl(src, "detail", `ids=${encodeURIComponent(item.id)}`), {
            timeoutMs: opts.timeoutMs || 5500, signal: opts.signal, vod:true,
          });
          const raw = data && Array.isArray(data.list) && data.list[0] ? data.list[0] : null;
          if (!raw) return;
          if (raw.vod_id && String(raw.vod_id) !== String(item.id)) return;
          opts.onChecked?.(vodKey);
          const groups = parseVodPlayGroups(raw.vod_play_from, raw.vod_play_url);
          const latestCount = groups.reduce((mx, g) => Math.max(mx, g.episodes.length), 0);
          const latestRemark = String(raw.vod_remarks || "").trim();
          const oldCount = Number(item.episodeCount) || 0;
          const oldRemark = String(item.remark || "").trim();
          const delta = oldCount > 0 && latestCount > oldCount ? latestCount - oldCount : 0;
          const remarkChanged = !!(latestRemark && oldRemark && latestRemark !== oldRemark && /更新至|第\d+集|全\d+集/.test(latestRemark));
          if (delta > 0 || remarkChanged) {
            results[vodKey] = {
              latestCount,
              latestRemark,
              delta,
              hasNew: true,
            };
          }
        } catch {}
      })
    );
    return results;
  }

  return {
    CURATED_SUBSCRIPTION_URLS,
    BUILTIN_MUSIC_SOURCES,
    DOUBAN_HOT_TABS,
    MOVIE_GENRES,
    fetchMovieTop10,
    fetchTonightMovies,
    inferHistoryGenres,
    doubanPoster,
    hasNativeHttp,
    configureWebRelay,
    webResourceUrl,
    httpRequest,
    fetchText,
    fetchJson,
    NovaCache,
    normalizeVodTitleKey,
    sameWork,
    classifyVodSection,
    resolveVodSource,
    normalizeMacVodItem,
    mergeVodCards,
    parseVodPlayGroups,
    webVodPageUrl, importVodPage,
    selectActiveVodSources,
    matchChartMovie, routeHealth, nextRouteStats,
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
    mergeMusicTracks,
    pickBestTrackMatch,
    resolveMusicTrackUrl,
    fetchMusicLyric,
    searchMusicLyricCandidates,
    fetchMusicLyricByCandidate,
    importExternalPlaylist,
    fetchDoubanHotList,
    fetchSearchSuggestions,
    checkVodLikesUpdate,
    buildWebDavFileUrl,
    webdavPutBackup,
    webdavGetBackup,
  };
});
