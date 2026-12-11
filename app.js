/* NovaHub · 星隅 v3.0.0 — 纯本地无后台双核旗舰版（影视聚合 + 无损音乐 + 万能傻瓜式导源中心） */
"use strict";

const WEB_VERSION = "v3.0.3";

/* ============ 0. 首次启动自动载入个人歌单与观看种子数据 ============ */
if (typeof window !== "undefined" && typeof window.applyNovaV3SeedIfEmpty === "function") {
  window.applyNovaV3SeedIfEmpty();
}

/* ============ 1. 本地存储与 WebDAV 变动自动备份防抖 ============ */
const K = {
  SOURCE: "source",
  VIDEO: "video",
  LIKE: "like",
  HISTORY: "history",
  WEBDAV: "webdav",
  MODE: "mode",
  THEME: "theme",
  LAYOUT: "layout",
};
const _mem = {};
const get = (k, d) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? (k in _mem ? _mem[k] : d) : JSON.parse(v);
  } catch {
    return k in _mem ? _mem[k] : d;
  }
};

const SYNC_KEYS = [
  K.LIKE,
  K.HISTORY,
  "history_deleted",
  "history_cleared_at",
  "channels",
  "music_favs",
  "music_fav_groups",
  "music_hist",
  "m_br",
  "progress",
  "skip_cfg",
  "nh_shist_vod",
  "nh_shist_music",
  "nh_shist_audio",
  "nh_music_sources_v3",
  "audio_shelf",
  "audio_hist",
  "audio_prog",
];
const SYNC_WATCH = new Set([K.SOURCE, ...SYNC_KEYS]);
let _webdavTimer = null;
let _isRestoring = false;
let _bootReady = false;

function scheduleWebdavAutoSync() {
  if (!_bootReady || _isRestoring) return;
  const dav = get(K.WEBDAV, null);
  if (!dav || !dav.url || !dav.auto) return;
  clearTimeout(_webdavTimer);
  _webdavTimer = setTimeout(() => {
    const payload = buildBackupPayloadObj();
    NovaLocal.webdavPutBackup({ url: dav.url, user: dav.user, pass: dav.pwd }, payload).catch(() => {});
  }, 3200);
}

const set = (k, v) => {
  _mem[k] = v;
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
  if (k === K.LIKE || k === K.SOURCE) {
    try {
      NovaLocal.syncNativeWatchList(get(K.LIKE, []), getVodSources());
    } catch {}
  }
  if (SYNC_WATCH.has(k)) {
    scheduleWebdavAutoSync();
  }
};

const isAppClient = () => !!(window.NovaNative && typeof window.NovaNative.getAppVersion === "function");

/* ============ 2. 定制 24x24 纯矢量图标引擎 ============ */
const IC = {
  brand: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5 14.5 9.5 21.5 12l-7 2.5L12 21.5l-2.5-7-7-2.5 7-2.5L12 2.5Z"/><circle cx="12" cy="12" r="2.1" fill="#0C0D10"/></svg>`,
  search: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>`,
  film: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7.5 4v16M16.5 4v16M3 9.5h4.5M16.5 9.5H21M3 14.5h4.5M16.5 14.5H21"/></svg>`,
  music: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6.2l11-2v11.8"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>`,
  tv: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6.5" width="18" height="13" rx="2.5"/><path d="m8.5 2.5 3.5 4 3.5-4"/></svg>`,
  cloud: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H7a4.5 4.5 0 0 1-.4-8.98A6 6 0 0 1 18.3 8.5a4 4 0 0 1-.8 10.5Z"/></svg>`,
  user: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>`,
  disc: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M12 6.5a5.5 5.5 0 0 1 5.5 5.5"/></svg>`,
  headphones: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="3.5" height="6" rx="1.5"/><rect x="17.5" y="13" width="3.5" height="6" rx="1.5"/></svg>`,
  heart: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.4a4.3 4.3 0 0 1 7.5 2.9c0 5.6-7.5 10.2-7.5 10.2Z"/></svg>`,
  heartFill: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M12 20.8c-.3 0-.6-.1-.8-.3C9.6 19.4 3.8 15 3.8 10.2 3.8 7.3 6 5.1 8.8 5.1c1.4 0 2.6.6 3.2 1.6.6-1 1.8-1.6 3.2-1.6 2.8 0 5 2.2 5 5.1 0 4.8-5.8 9.2-7.4 10.3-.2.2-.5.3-.8.3Z"/></svg>`,
  play: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 5.2c0-1.1 1.2-1.8 2.2-1.2l10.2 6.8c.9.6.9 1.8 0 2.4L9.7 20c-1 .6-2.2-.1-2.2-1.2V5.2Z"/></svg>`,
  pause: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="4.5" width="4" height="15" rx="1.4"/><rect x="13.5" y="4.5" width="4" height="15" rx="1.4"/></svg>`,
  prev: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M18.5 5.6c0-.9-1-1.4-1.7-.9L8.5 11V5.5c0-.6-.4-1-1-1s-1 .4-1 1v13c0 .6.4 1 1 1s1-.4 1-1V13l8.3 6.3c.7.5 1.7 0 1.7-.9V5.6Z"/></svg>`,
  next: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M5.5 5.6c0-.9 1-1.4 1.7-.9L15.5 11V5.5c0-.6.4-1 1-1s1 .4 1 1v13c0 .6-.4 1-1 1s-1-.4-1-1V13l-8.3 6.3c-.7.5-1.7 0-1.7-.9V5.6Z"/></svg>`,
  repeat: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="m7 22-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>`,
  repeatOne: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="m7 22-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/><path d="M11 10h1.5v4"/></svg>`,
  shuffle: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m18 3 3 3-3 3"/><path d="m18 15 3 3-3 3"/><path d="M3 6h3.5a4 4 0 0 1 3.3 1.7l4.4 6.6a4 4 0 0 0 3.3 1.7H21"/><path d="M3 18h3.5a4 4 0 0 0 3.3-1.7l.8-1.2M14.2 8.8l.4-.6A4 4 0 0 1 17.8 6.5H21"/></svg>`,
  queue: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h10M4 18h10"/><path d="m16.5 13 4.5 2.5-4.5 2.5v-5Z" fill="currentColor" stroke="none"/></svg>`,
  fullscreen: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4"/></svg>`,
  back: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
  chevronRight: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>`,
  chevronDown: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
  plus: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>`,
  bolt: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M13.5 2 5 13.5h6.2L9.8 22 19 10.2h-6.3L13.5 2Z"/></svg>`,
  database: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/></svg>`,
  upload: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0-4 4m4-4 4 4"/><path d="M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1"/></svg>`,
  download: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12m0 0-4-4m4 4 4-4"/><path d="M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1"/></svg>`,
  save: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z"/><path d="M14 3v6h6M12 17v-5m-2.5 2.5L12 17l2.5-2.5"/></svg>`,
  folder: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/></svg>`,
  trash: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M10 11v5M14 11v5"/></svg>`,
  wave: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4"/></svg>`,
  clock: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`,
  forward: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M4 6.5c0-.8.9-1.3 1.6-.8l7.5 5.5c.6.4.6 1.2 0 1.6l-7.5 5.5c-.7.5-1.6 0-1.6-.8v-11Zm9 0c0-.8.9-1.3 1.6-.8l7.5 5.5c.6.4.6 1.2 0 1.6l-7.5 5.5c-.7.5-1.6 0-1.6-.8v-11Z"/></svg>`,
  rewind: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M20 6.5c0-.8-.9-1.3-1.6-.8l-7.5 5.5c-.6.4-.6 1.2 0 1.6l7.5 5.5c.7.5 1.6 0 1.6-.8v-11Zm-9 0c0-.8-.9-1.3-1.6-.8l-7.5 5.5c-.6.4-.6 1.2 0 1.6l7.5 5.5c.7.5 1.6 0 1.6-.8v-11Z"/></svg>`,
  list: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h11"/></svg>`,
  sort: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7 4-3 3 3 3M4 7h12M17 20l3-3-3-3M20 17H8"/></svg>`,
  crown: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8 4.5 4 4.5-6 4.5 6L21 8l-2 10H5L3 8Z"/></svg>`,
  pip: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="15" rx="2"/><rect x="11.5" y="10.5" width="7" height="5.5" rx="1" fill="currentColor" stroke="none"/></svg>`,
  volume: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.8a9 9 0 0 1 0 12.4"/></svg>`,
  sun: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2.5 12H5M19 12h2.5M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>`,
  bell: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
};
const ico = (name) => IC[name] || "";
window._imgPh = (el, iconName, cls) => {
  const d = document.createElement("div");
  d.className = cls;
  d.innerHTML = ico(iconName);
  el.replaceWith(d);
};

/* ============ 3. 内置精选片源初始化与本地影视配置 ============ */
const BUILTIN_VOD_SOURCES = [{"id":"jyzy","name":"金鹰资源","api":"https://jyzyapi.com/provide/vod/","type":"mac","enabled":true},{"id":"jszy","name":"极速资源","api":"https://jszyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"tyysapi","name":"天涯影视","api":"https://tyyszyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"360zy","name":"360资源","api":"https://360zy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"hhzy","name":"豪华资源","api":"https://hhzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"yayazy","name":"丫丫资源","api":"https://cj.yayazy.net/api.php/provide/vod/","type":"mac","enabled":true},{"id":"gszy","name":"光速资源","api":"https://api.guangsuapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"hnzy","name":"红牛资源","api":"https://www.hongniuzy2.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"huya","name":"虎牙资源","api":"https://www.huyaapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"zuidame","name":"最大影视","api":"http://zuidazy.me/api.php/provide/vod/","type":"mac","enabled":true},{"id":"ffzy","name":"非凡资源","api":"https://api.ffzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"bdzy","name":"百度资源","api":"https://api.apibdzy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"wjzy","name":"无尽资源","api":"https://api.wujinapi.me/api.php/provide/vod/","type":"mac","enabled":true},{"id":"mdzy","name":"魔都资源","api":"https://www.mdzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"sdzy","name":"闪电资源","api":"https://sdzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"tyys","name":"天涯资源","api":"https://tyyszy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"zdzy","name":"最大资源","api":"https://api.zuidapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"modu","name":"魔都动漫","api":"https://caiji.moduapi.cc/api.php/provide/vod/","type":"mac","enabled":true},{"id":"maotai","name":"茅台资源","api":"https://caiji.maotaizy.cc/api.php/provide/vod/","type":"mac","enabled":true},{"id":"lzi","name":"量子资源","api":"https://cj.lziapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"bfzy","name":"暴风资源","api":"https://bfzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"wolong","name":"卧龙资源","api":"https://wolongzyw.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"yhzy","name":"樱花动漫","api":"https://m3u8.apiyhzy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"feisu","name":"飞速资源","api":"https://www.feisuzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"suoni","name":"索尼资源","api":"https://suoniapi.com/api.php/provide/vod/","type":"mac","enabled":true}];
const ADULT_STORE_KEY = "nh_allow_adult";
const HOME_SOURCE_KEY = "nh_home_source";
const VOD_CONCURRENCY_KEY = "nh_vod_concurrency";
const VOD_TIMEOUT_KEY = "nh_vod_timeout";
const SEARCH_VIEW_KEY = "nh_search_view";

let sources = get(K.SOURCE, []);
(function initVodSources() {
  if (!Array.isArray(sources) || sources.length === 0) {
    sources = BUILTIN_VOD_SOURCES.map((s) => ({ ...s, isAdult: NovaImporter.isAdultSource(s) }));
    try { localStorage.setItem(K.SOURCE, JSON.stringify(sources)); } catch {}
  } else if (localStorage.getItem("nh_v3_src_merged") !== "1") {
    const merged = NovaImporter.dedupeVodSources(BUILTIN_VOD_SOURCES, sources);
    sources = merged.list;
    try {
      localStorage.setItem(K.SOURCE, JSON.stringify(sources));
      localStorage.setItem("nh_v3_src_merged", "1");
    } catch {}
  }
})();

function getVodSources() {
  return Array.isArray(sources) && sources.length ? sources : BUILTIN_VOD_SOURCES;
}
function saveVodSources(nextList) {
  sources = Array.isArray(nextList) ? nextList : [];
  set(K.SOURCE, sources);
  clearVodClientCaches();
}
function isAdultAllowed() {
  try { return localStorage.getItem(ADULT_STORE_KEY) === "1"; } catch { return false; }
}
function setAdultAllowed(enabled) {
  try { localStorage.setItem(ADULT_STORE_KEY, enabled ? "1" : "0"); } catch {}
  clearVodClientCaches();
}
function getVodConcurrency() {
  const n = Number(get(VOD_CONCURRENCY_KEY, 8));
  return [4, 8, 12].includes(n) ? n : 8;
}
function getVodTimeoutMs() {
  const n = Number(get(VOD_TIMEOUT_KEY, 5000));
  return [3500, 5000, 8000].includes(n) ? n : 5000;
}
function getSearchViewMode() {
  try { return localStorage.getItem(SEARCH_VIEW_KEY) === "list" ? "list" : "grid"; } catch { return "grid"; }
}
function setSearchViewMode(m) {
  try { localStorage.setItem(SEARCH_VIEW_KEY, m === "list" ? "list" : "grid"); } catch {}
}

let viewRequest = 0;
const _searchCache = new Map();
const historyBlocked = new Set();
function clearVodClientCaches() {
  _searchCache.clear();
  NovaLocal.NovaCache.clearTemp().catch(() => {});
}
function historyState() {
  return Object.fromEntries(["history", "progress", "history_deleted", "history_cleared_at"].map((k) => [
    k,
    get(k, k === "history" ? [] : k === "history_cleared_at" ? 0 : {}),
  ]));
}
function applyHistoryState(state) {
  for (const k of ["history", "progress", "history_deleted", "history_cleared_at"]) set(k, state[k]);
}

/* ============ 4. 基础 DOM 与网络辅助工具 ============ */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function syncOverlayHost(el) {
  if (!el) return;
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  const targetParent = (fsEl && fsEl.appendChild) ? fsEl : document.body;
  if (targetParent && el.parentElement !== targetParent) {
    try { targetParent.appendChild(el); } catch {}
  }
}
function toast(msg, ms = 1800) {
  const t = $("#toast");
  if (!t) return;
  syncOverlayHost(t);
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hidden"), ms);
}
function modal(title, bodyHtml) {
  return new Promise((resolve) => {
    const m = $("#modal");
    syncOverlayHost(m);
    if (typeof _fsUiTimer !== "undefined" && _fsUiTimer) { clearTimeout(_fsUiTimer); _fsUiTimer = null; }
    const okBtn = $("#modalOk");
    const cancelBtn = $("#modalCancel");
    if (okBtn) okBtn.textContent = "确定";
    if (cancelBtn) {
      cancelBtn.textContent = "取消";
      cancelBtn.style.display = "";
    }
    $("#modalTitle").textContent = title;
    $("#modalBody").innerHTML = bodyHtml;
    m.classList.remove("hidden");
    const resetBtns = () => {
      if (okBtn) { okBtn.textContent = "确定"; okBtn.onclick = null; }
      if (cancelBtn) { cancelBtn.textContent = "取消"; cancelBtn.style.display = ""; cancelBtn.onclick = null; }
    };
    const ok = () => { m.classList.add("hidden"); resetBtns(); resolve(true); };
    const cancel = () => { m.classList.add("hidden"); resetBtns(); resolve(false); };
    if (okBtn) okBtn.onclick = ok;
    if (cancelBtn) cancelBtn.onclick = cancel;
  });
}

async function fetchJson(url, timeout = 8000) {
  return NovaLocal.fetchJson(url, { timeoutMs: timeout });
}
async function fetchText(url, timeout = 7000) {
  return NovaLocal.fetchText(url, { timeoutMs: timeout });
}

/* ============ 5. 纯净双核路由（影视 ↔ 音乐 + 视图回退栈） ============ */
let appMode = get(K.MODE, "vod");
if (!["vod", "music", "audio"].includes(appMode)) appMode = "vod";

const routes = {
  home: renderHome,
  live: renderLive,
  webdav: renderWebdav,
  me: renderMe,
  m_discover: renderMusicDiscover,
  m_player: renderMusicPlayer,
  m_fav: renderMusicFav,
  a_discover: () => renderAudioDiscover(),
  a_player: () => renderAudioPlayer(),
  a_shelf: () => renderAudioShelf(),
};
let currentRoute = "home";
const viewStack = [];
function pushView(fn) {
  viewStack.push(fn);
  document.body.classList.add("detail-view");
  history.pushState({ depth: viewStack.length }, "");
}
let _playerPushed = false;
let _skipNextPop = false;

function closePlayer(fromPop = false) {
  if (typeof P !== "undefined" && P.vodKey && !P.isLive) {
    const v = $("#video");
    if (v && v.currentTime > 1) saveProgress(P.vodKey, P.idx, v.currentTime, true);
  }
  if (typeof castState !== "undefined" && castState.active && typeof stopActiveCast === "function") {
    stopActiveCast(true);
  }
  if (typeof openFsEpDrawer === "function") openFsEpDrawer(false);
  if (typeof setPlayerFullscreen === "function") setPlayerFullscreen(false);
  destroyPlayers();
  $("#playerLayer").classList.add("hidden");
  document.body.style.overflow = "";
  syncModeFab();
  if (_playerPushed) {
    _playerPushed = false;
    if (!fromPop) {
      _skipNextPop = true;
      history.back();
    }
  }
}

function goBack(fromPop = false) {
  if (typeof cancelActiveSearch === "function") cancelActiveSearch(true);
  if (!$("#playerLayer").classList.contains("hidden")) { closePlayer(fromPop); return; }
  if (viewStack.length > 0) {
    viewStack.pop();
    document.body.classList.toggle("detail-view", viewStack.length > 0);
    const prev = viewStack[viewStack.length - 1];
    if (prev) prev();
    else routes[currentRoute]();
    window.scrollTo(0, 0);
  } else {
    routes[currentRoute]();
  }
}

let _appBackPending = false;
let _appBackTimer;
function requestAppBack() {
  if (_appBackPending) return true;
  const visible = (selector) => {
    const element = $(selector);
    return element && !element.classList.contains("hidden");
  };
  if (visible("#modal")) { $("#modalCancel").click(); return true; }
  if (visible("#fsEpDrawer")) { openFsEpDrawer(false); return true; }
  if (visible("#searchHistPop")) { hideSearchHistPop(); return true; }
  if (typeof _homeState !== "undefined" && _homeState.openDropdown && typeof closeHomeDropdowns === "function") { closeHomeDropdowns(); return true; }
  if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return true; }
  if ($("#playerLayer")?.classList.contains("is-fs")) { setPlayerFullscreen(false); return true; }
  const player = visible("#playerLayer");
  if (!player && !viewStack.length) {
    if (typeof _searchLoading !== "undefined" && _searchLoading && typeof cancelSearchAndLeave === "function") {
      cancelSearchAndLeave();
      return true;
    }
    const defRoute = appMode === "music" ? "m_discover" : (appMode === "audio" ? "a_discover" : "home");
    // 先从播放器/收藏等子页返回对应首屏（保留当前搜索结果），再按一次才清空搜索回默认榜单
    if (currentRoute && currentRoute !== defRoute) {
      go(defRoute);
      return true;
    }
    if (appMode === "music" && typeof mIsSearch !== "undefined" && mIsSearch) {
      mIsSearch = false;
      discoverList = [];
      const inp = $("#searchInput");
      if (inp) { inp.value = ""; syncSearchClear(); }
      go("m_discover");
      return true;
    }
    if (appMode === "audio" && typeof aIsSearch !== "undefined" && aIsSearch) {
      aIsSearch = false;
      aSearchList = [];
      const inp = $("#searchInput");
      if (inp) { inp.value = ""; syncSearchClear(); }
      go("a_discover");
      return true;
    }
    if (appMode === "music" || appMode === "audio") {
      switchMode("vod", "home");
      return true;
    }
    return false;
  }
  const entry = history.state || {};
  const ownsEntry = player ? entry.player : entry.depth === viewStack.length;
  if (ownsEntry) {
    _appBackPending = true;
    clearTimeout(_appBackTimer);
    _appBackTimer = setTimeout(() => { _appBackPending = false; }, 1500);
    history.back();
  } else {
    goBack(true);
  }
  return true;
}
window.__nhHandleBack = requestAppBack;
window.addEventListener("popstate", () => {
  _appBackPending = false;
  clearTimeout(_appBackTimer);
  if (_skipNextPop) { _skipNextPop = false; return; }
  goBack(true);
});
const backBar = (title) => `<header class="back-bar"><button class="nav-back" type="button" aria-label="返回上一页" onclick="requestAppBack()">${ico("back")}</button><h1 class="back-bar-title">${esc(title)}</h1><span aria-hidden="true"></span></header>`;

function renderTabbar() {
  const tb = $("#tabbar");
  const tabs = appMode === "music"
    ? [
        { route: "m_discover", icon: "disc", text: "曲库" },
        { route: "m_player", icon: "headphones", text: "播放器" },
        { route: "m_fav", icon: "heart", activeIcon: "heartFill", text: "歌单" },
        { route: "me", icon: "user", text: "设置" },
      ]
    : appMode === "audio"
    ? [
        { route: "a_discover", icon: "headphones", text: "听书馆" },
        { route: "a_player", icon: "play", text: "正在听" },
        { route: "a_shelf", icon: "heart", activeIcon: "heartFill", text: "书架" },
        { route: "me", icon: "user", text: "设置" },
      ]
    : [
        { route: "home", icon: "film", text: "影视" },
        { route: "live", icon: "tv", text: "电视" },
        { route: "me", icon: "user", text: "设置" },
      ];
  let pills = $("#nhModePills");
  if (!pills && $(".topbar")) {
    pills = document.createElement("div");
    pills.id = "nhModePills";
    pills.className = "mode-pills";
    pills.innerHTML = `<span class="mode-pill-slider" aria-hidden="true"></span>` + [
      { m: "vod", label: "影视放映" },
      { m: "music", label: "无损音乐" },
      { m: "audio", label: "有声听书" },
    ].map((x) => `<button class="mode-pill" data-m="${x.m}">${x.label}</button>`).join("");
    pills.querySelectorAll(".mode-pill").forEach((b) => {
      b.onclick = () => switchMode(b.dataset.m);
    });
    const anchor = $("#searchHistPop") || $(".topbar");
    anchor.insertAdjacentElement("afterend", pills);
  }
  if (pills) {
    const order = ["vod", "music", "audio"];
    const idx = Math.max(0, order.indexOf(appMode));
    pills.querySelectorAll(".mode-pill").forEach((b) => b.classList.toggle("active", b.dataset.m === appMode));
    const slider = pills.querySelector(".mode-pill-slider");
    if (slider) slider.style.transform = `translateX(calc(${idx} * (100% + 6px)))`;
  }
  tb.innerHTML = tabs.map((t) => {
    const on = currentRoute === t.route;
    return `<a href="#" class="tab ${on ? "active" : ""}" data-route="${t.route}"><span class="ico">${ico(on && t.activeIcon ? t.activeIcon : t.icon)}</span>${t.text}</a>`;
  }).join("");
  tb.querySelectorAll(".tab").forEach((el) => el.addEventListener("click", (e) => {
    e.preventDefault();
    go(el.dataset.route);
  }));
}

function updateTopbar() {
  const logo = $("#brandLogo");
  const inp = $("#searchInput");
  if (!logo || !inp) return;
  const enabledCount = NovaLocal.selectActiveVodSources(getVodSources(), isAdultAllowed()).length;
  logo.innerHTML = `<span class="brand-mark">${ico("brand")}</span><span>Nova<span class="brand-dot">.</span>Hub</span><span id="nhNodeBadge" class="nh-node-badge" role="button" tabindex="0" title="纯本地直连模式">${enabledCount}源</span>`;
  const badge = $("#nhNodeBadge");
  if (badge) badge.onclick = () => openSmartImporterModal();
  inp.placeholder = appMode === "music"
    ? "搜索无损歌曲、歌手或专辑"
    : (appMode === "audio" ? "搜索有声小说、评书或主播" : "搜索剧名、电影或第几季");
}

function switchMode(mode, targetRoute) {
  if (!["vod", "music", "audio"].includes(mode)) mode = "vod";
  if (typeof cancelActiveSearch === "function") cancelActiveSearch(true);
  appMode = mode;
  set(K.MODE, mode);
  updateTopbar();
  syncModeFab();
  const defRoute = mode === "music" ? "m_discover" : (mode === "audio" ? "a_discover" : "home");
  go(targetRoute || defRoute);
}

const HOME_SWIPE_ORDER = ["vod", "music", "audio"];
function resolveHomeSwipeMode(curMode, dx, dy, dt) {
  if (dt > 750 || Math.abs(dx) < 64 || Math.abs(dx) <= Math.abs(dy) * 1.6) return "";
  const idx = HOME_SWIPE_ORDER.indexOf(curMode);
  if (idx < 0) return "";
  const nextIdx = dx < 0 ? idx + 1 : idx - 1;
  if (nextIdx < 0 || nextIdx >= HOME_SWIPE_ORDER.length) return "";
  return HOME_SWIPE_ORDER[nextIdx];
}

function bindHomeSwipeNavigation() {
  if (bindHomeSwipeNavigation._bound) return;
  bindHomeSwipeNavigation._bound = true;
  let active = false, sx = 0, sy = 0, st = 0;
  const isHidden = (sel) => {
    const el = $(sel);
    return !el || el.classList.contains("hidden");
  };
  const isOnModuleHome = () => {
    if (viewStack.length > 0) return false;
    const okRoute = (appMode === "vod" && currentRoute === "home")
      || (appMode === "music" && currentRoute === "m_discover")
      || (appMode === "audio" && currentRoute === "a_discover");
    if (!okRoute) return false;
    return isHidden("#playerLayer") && isHidden("#modal") && isHidden("#searchHistPop");
  };
  const hasHScrollParent = (target) => {
    let el = target && target.nodeType === 1 ? target : target?.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      if (el.scrollWidth > el.clientWidth + 4) {
        const ox = getComputedStyle(el).overflowX;
        if (ox === "auto" || ox === "scroll") return true;
      }
      el = el.parentElement;
    }
    return false;
  };
  document.addEventListener("touchstart", (e) => {
    if (!e.touches || e.touches.length !== 1 || !isOnModuleHome()) { active = false; return; }
    const t = e.touches[0];
    const vw = window.innerWidth || document.documentElement.clientWidth || 360;
    if (t.clientX < 28 || t.clientX > vw - 28) { active = false; return; }
    const target = e.target;
    if (target && target.closest && target.closest("input, textarea, select, [contenteditable]")) { active = false; return; }
    if (hasHScrollParent(target)) { active = false; return; }
    active = true;
    sx = t.clientX;
    sy = t.clientY;
    st = Date.now();
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (active && (!e.touches || e.touches.length !== 1)) active = false;
  }, { passive: true });
  document.addEventListener("touchend", (e) => {
    if (!active) return;
    active = false;
    if (!isOnModuleHome() || !e.changedTouches || !e.changedTouches.length) return;
    const t = e.changedTouches[0];
    const nextMode = resolveHomeSwipeMode(appMode, t.clientX - sx, t.clientY - sy, Date.now() - st);
    if (nextMode && nextMode !== appMode) switchMode(nextMode);
  }, { passive: true });
  document.addEventListener("touchcancel", () => { active = false; }, { passive: true });
}

let _bootDone = false;
function go(route) {
  const applyRoute = () => {
    if (typeof cancelActiveSearch === "function") cancelActiveSearch(true);
    currentRoute = route;
    document.body.dataset.route = route || "";
    hideSearchHistPop();
    viewStack.length = 0;
    document.body.classList.remove("detail-view");
    const isMp = (route === "m_player" && !!curSong) || (route === "a_player" && !!curAudioBook);
    const vEl = $("#view");
    if (vEl) vEl.classList.toggle("view-mplayer", isMp);
    document.body.classList.toggle("in-mplayer", isMp);
    renderTabbar();
    (routes[route] || renderHome)();
    updateMiniBar();
    window.scrollTo(0, 0);
  };
  if (_bootDone && typeof document.startViewTransition === "function") {
    const t = document.startViewTransition(applyRoute);
    t.finished.finally(() => {
      const v = $("#view");
      if (v) { v.setAttribute("tabindex", "-1"); v.focus({ preventScroll: true }); }
    });
  } else {
    applyRoute();
  }
}

/* ============ 搜索动效、分模块历史与阶梯交错辅助 ============ */
const _searchHistKey = () => "nh_shist_" + appMode;
const getSearchHist = () => get(_searchHistKey(), []);
function addSearchHist(q) {
  if (!q) return;
  const list = [q, ...getSearchHist().filter((x) => x !== q)].slice(0, 8);
  set(_searchHistKey(), list);
}
function hideSearchHistPop() {
  const pop = $("#searchHistPop");
  if (pop) pop.classList.add("hidden");
}
function renderSearchHistPop() {
  const pop = $("#searchHistPop");
  if (!pop) return;
  const list = getSearchHist();
  if (!list.length) { pop.classList.add("hidden"); return; }
  pop.innerHTML = `
    <div class="sh-head"><span>最近搜索</span><button class="sh-clear" id="shClearAll" type="button">清空历史</button></div>
    <div class="sh-chips">${list.map((w) => `<button class="sh-chip" type="button" data-kw="${esc(w)}">${esc(w)}</button>`).join("")}</div>`;
  pop.classList.remove("hidden");
  pop.querySelector("#shClearAll").onclick = (e) => { e.stopPropagation(); set(_searchHistKey(), []); hideSearchHistPop(); };
  pop.querySelectorAll(".sh-chip").forEach((c) => {
    c.onclick = (e) => {
      e.stopPropagation();
      $("#searchInput").value = c.dataset.kw;
      syncSearchClear();
      triggerSearch();
    };
  });
}
function syncSearchClear() {
  const inp = $("#searchInput"), clr = $("#searchClear");
  if (inp && clr) clr.classList.toggle("hidden", !inp.value.trim());
}
let _searchAbort = null;
let _searchLoading = false;
function setSearchLoading(on) {
  _searchLoading = !!on;
  const bar = $("#topProgress"), btn = $("#searchBtn");
  if (bar) bar.classList.toggle("hidden", !on);
  if (btn) {
    btn.disabled = false;
    btn.classList.toggle("is-cancel", !!on);
    btn.setAttribute("aria-label", on ? "取消搜索" : "搜索");
    btn.textContent = on ? "取消" : "搜索";
  }
}
function cancelActiveSearch(silent = false) {
  const hadActive = _searchLoading || !!_searchAbort;
  if (_searchAbort) {
    try { _searchAbort.abort(); } catch {}
    _searchAbort = null;
  }
  if (typeof vodClient !== "undefined" && typeof vodClient.cancel === "function") {
    vodClient.cancel();
  }
  if (typeof viewRequest !== "undefined") viewRequest++;
  setSearchLoading(false);
  if (!silent && hadActive && typeof toast === "function") toast("已取消搜索");
}
function cancelSearchAndLeave() {
  cancelActiveSearch(false);
  if (viewStack.length > 0) {
    goBack();
  } else if (typeof routes[currentRoute] === "function") {
    routes[currentRoute]();
  }
}
function renderSearchLoadingHtml(q, sub = "正在匹配多路资源，请稍候…") {
  return `<div class="search-loading-box" role="status" aria-live="polite">
    <div class="nh-spinner-lg" aria-hidden="true"></div>
    <div class="search-loading-title">正在搜索「${esc(q)}」</div>
    <div class="search-loading-sub">${esc(sub)}</div>
    <button type="button" class="btn ghost" data-cancel-search="1" style="margin-top:12px;padding:6px 18px;font-size:12.5px">取消搜索</button>
  </div>`;
}
function renderSkeletonHtml(type = "grid", count = 6, bare = false) {
  if (type === "list") {
    return `<div class="sk-list">${Array.from({ length: count }, () => `<div class="sk-row"></div>`).join("")}</div>`;
  }
  const cards = Array.from({ length: count }, () => `<div class="sk-card"><div class="sk-poster"></div><div class="sk-line"></div><div class="sk-line short"></div></div>`).join("");
  return bare ? cards : `<div class="sk-grid">${cards}</div>`;
}
function applyStagger(container) {
  if (!container) return;
  container.classList.add("nh-stagger");
  if (!CSS.supports("animation-delay: calc(sibling-index() * 0.1s)")) {
    [...container.children].slice(0, 12).forEach((el, idx) => el.style.setProperty("--sibling-index", idx));
  }
}


/* ============ 6. 影视 & 音乐双核统一搜索入口 ============ */
const triggerSearch = () => {
  const q = $("#searchInput").value.trim();
  $("#searchInput").blur();
  hideSearchHistPop();
  if (q) addSearchHist(q);
  if (appMode === "music") {
    if (q) searchMusic(q); else go("m_discover");
  } else if (appMode === "audio") {
    if (q) searchAudiobooksView(q); else go("a_discover");
  } else {
    if (q) doSearch(q); else go("home");
  }
};
$("#searchBtn").addEventListener("click", () => {
  if (_searchLoading) { cancelSearchAndLeave(); return; }
  triggerSearch();
});
document.addEventListener("click", (e) => {
  if (e.target && e.target.closest && e.target.closest("[data-cancel-search]")) {
    cancelSearchAndLeave();
  }
});
$("#searchInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); triggerSearch(); }
});
$("#searchInput").addEventListener("input", syncSearchClear);
$("#searchInput").addEventListener("focus", renderSearchHistPop);
if ($("#searchClear")) {
  $("#searchClear").addEventListener("click", () => {
    $("#searchInput").value = "";
    syncSearchClear();
    $("#searchInput").focus();
    renderSearchHistPop();
  });
}
document.addEventListener("click", (e) => {
  if (!e.target.closest(".search-box") && !e.target.closest("#searchHistPop")) hideSearchHistPop();
});

/* ============ 7. 纯本地无损多音源音乐模块 ============ */
/* ============ 现代音乐模块（榜单 / 双源搜歌 / 专辑视图 / 动态歌词 / 收藏 / Mini 条） ============ */
const MUSIC_CHARTS = [
  { id: "3778678", name: "热歌榜" },
  { id: "19723756", name: "飙升榜" },
  { id: "3779629", name: "新歌榜" },
  { id: "2884035", name: "原创榜" },
  { id: "3001835560", name: "ACG 专区" },
  { id: "2250011882", name: "华语经典" },
  { id: "1978921795", name: "电子律动" },
  { id: "2809513713", name: "欧美流行" },
];
const M_MODES = ["order", "loop", "shuffle"];
const M_MODE_META = {
  order: { icon: "repeat", label: "顺序" },
  loop: { icon: "repeatOne", label: "单曲" },
  shuffle: { icon: "shuffle", label: "随机" },
};
const renderModeBtnHtml = () => `${ico(M_MODE_META[mPlayMode].icon)}<span style="font-size:11.5px">${M_MODE_META[mPlayMode].label}</span>`;

let curChart = "3778678";
let discoverList = get("music_queue", []);
let musicQueue = discoverList;
let curSongIdx = -1;
let curSong = null;
let curLyrics = [];
let activeLrcIdx = -1;
let mPlayMode = get("m_mode", "order");
let mErrCount = 0;
let mIsSearch = false;
let mSearchQuery = "";
let mSearchView = "track"; // "track" | "album"（搜索默认直接呈现在列表中的单曲）
let mSrcFilter = "all"; // "all" | "kuwo" | "netease"
let mPlayToken = 0;
let mSwitching = false;
const DEFAULT_HOT_ARTISTS = ["周杰伦", "林俊杰", "陈奕迅", "G.E.M.邓紫棋", "薛之谦", "毛不易", "陶喆", "王菲"];

const audioEl = new Audio();
audioEl.preload = "auto";
audioEl.style.display = "none";
if (document.body) document.body.appendChild(audioEl);
const songKey = (s) => (s ? `${s.source || "netease"}:${s.id || s.name}` : "");
const getMusicFavs = () => get("music_favs", []);
const isMusicFav = (song) => !!song && getMusicFavs().some((x) => songKey(x) === songKey(song));
function toggleMusicFav(song) {
  if (!song) return;
  let favs = getMusicFavs();
  const key = songKey(song);
  const idx = favs.findIndex((x) => songKey(x) === key);
  if (idx >= 0) {
    favs.splice(idx, 1);
    set("music_favs", favs);
    toast("已取消收藏");
    if (currentRoute.startsWith("m_")) routes[currentRoute]();
    return;
  }
  const defGrp = (typeof curMusicFavGroup !== "undefined" && curMusicFavGroup !== "全部") ? curMusicFavGroup : "我喜欢的音乐";
  const groups = (typeof getMusicFavGroups === "function" ? getMusicFavGroups() : ["我喜欢的音乐"]).filter((g) => g !== "全部");
  nhPrompt("收藏到歌单分组", defGrp, (grp) => {
    const g = grp === "全部" ? "我喜欢的音乐" : grp;
    const custom = get("music_fav_groups", []);
    if (!custom.includes(g) && g !== "我喜欢的音乐") { custom.push(g); set("music_fav_groups", custom); }
    favs.unshift({ ...song, url: song.url || "", group: g });
    set("music_favs", favs);
    toast(`已收藏到「${g}」`);
    if (currentRoute.startsWith("m_")) routes[currentRoute]();
  }, groups);
  return;
}
function addMusicHist(song) {
  if (!song) return;
  const key = songKey(song);
  let h = get("music_hist", []).filter((x) => songKey(x) !== key);
  h.unshift(song);
  set("music_hist", h.slice(0, 30));
}

function parseLrc(raw) {
  if (!raw) return [];
  let offsetSec = 0;
  const offMatch = String(raw).match(/\[offset\s*:\s*([+-]?\d+)\]/i);
  if (offMatch) {
    // 标准 LRC 规范：正值表示歌词整体提前，负值表示延后
    offsetSec = -(Number(offMatch[1]) || 0) / 1000;
  }
  const map = new Map();
  String(raw).split(/\r?\n/).forEach((line) => {
    const tags = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!tags.length) return;
    const text = line.replace(/\[[^\]]+\]/g, "").trim();
    if (!text) return;
    tags.forEach((m) => {
      const ms = m[3] ? (m[3].length === 1 ? Number(m[3]) * 100 : m[3].length === 2 ? Number(m[3]) * 10 : Number(m[3])) / 1000 : 0;
      const t = Math.max(0, Number((Number(m[1]) * 60 + Number(m[2]) + ms + offsetSec).toFixed(2)));
      map.set(t, map.has(t) ? map.get(t) + "\n" + text : text);
    });
  });
  return [...map.entries()].map(([t, text]) => ({ t, text })).sort((a, b) => a.t - b.t);
}


async function loadChart(chartId = curChart) {
  curChart = chartId;
  mIsSearch = false;
  const cached = get("chart_" + chartId, null);
  if (cached && cached.length && !discoverList.length) {
    discoverList = cached;
    if (currentRoute === "m_discover") renderMusicDiscover();
  }
  try {
    const d = await NovaLocal.fetchJson(`https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(chartId)}&n=45`, {
      headers: { Referer: "https://music.163.com/" },
      timeoutMs: 6500,
    });
    const tracks = d?.playlist?.tracks;
    if (Array.isArray(tracks) && tracks.length) {
      discoverList = tracks.slice(0, 45).map((tr) => ({
        id: String(tr.id || ""),
        name: tr.name || "未知歌曲",
        artist: (tr.ar || tr.artists || []).map((a) => a?.name).filter(Boolean).join(" / ") || "未知歌手",
        album: tr.al?.name || tr.album?.name || "",
        source: "gd:netease",
        pic: (tr.al?.picUrl || "").replace(/^http:\/\//, "https://"),
        url: "",
        lrc: "",
      }));
      set("chart_" + chartId, discoverList);
      set("music_queue", discoverList);
      if (currentRoute === "m_discover") renderMusicDiscover();
      return;
    }
  } catch {}

  const apis = [
    `https://api.injahow.cn/meting/?type=playlist&id=${chartId}`,
    `https://api.i-meto.com/meting/api?server=netease&type=playlist&id=${chartId}`,
  ];
  for (const u of apis) {
    try {
      const list = await fetchJson(u, 7000);
      if (Array.isArray(list) && list.length) {
        discoverList = list.slice(0, 40).map((x) => ({
          id: String(x.id || ((x.url || "").match(/[?&]id=(\d+)/)?.[1] || "")),
          name: x.name || x.title || "未知歌曲",
          artist: x.artist || x.author || "未知歌手",
          album: x.album || "",
          source: "gd:netease",
          pic: (x.pic || "").replace(/^http:\/\//, "https://"),
          url: (x.url || "").replace(/^http:\/\//, "https://"),
          lrc: x.lrc || "",
        }));
        set("chart_" + chartId, discoverList);
        set("music_queue", discoverList);
        if (currentRoute === "m_discover") renderMusicDiscover();
        return;
      }
    } catch {}
  }
  if (!discoverList.length && currentRoute === "m_discover") toast("榜单加载较慢，可直接搜索歌曲或播放本地歌单");
}

function isFakeCoverTrack(name, q) {
  const ql = String(q || "").toLowerCase();
  const fakeRe = /原唱|翻唱|伴奏|纯音乐|八音盒|铃声|童声|儿歌|DJ|慢摇|remix|cover|instrumental|karaoke|3d环绕|吉他版|钢琴版|古筝|二胡|萨克斯|唢呐|戏腔|朗诵|变调/i;
  return fakeRe.test(String(name || "")) && !fakeRe.test(ql);
}

function sortByExactMatch(list, query, getTitle, getSub) {
  const kw = String(query || "").trim().toLowerCase();
  if (!kw || !Array.isArray(list) || list.length < 2) return list;
  const score = (item) => {
    const title = String(getTitle(item) || "").trim().toLowerCase();
    const sub = getSub ? String(getSub(item) || "").trim().toLowerCase() : "";
    if (title === kw) return 0;
    if (title.startsWith(kw)) return 1;
    if (title.includes(kw)) return 2;
    if (sub && (sub === kw || sub.includes(kw))) return 3;
    return 4;
  };
  return list.sort((a, b) => score(a) - score(b));
}

async function searchMusic(q) {
  if (!q) return;
  cancelActiveSearch(true);
  const mine = ++viewRequest;
  const ac = new AbortController();
  _searchAbort = ac;
  setSearchLoading(true);
  const view = $("#view");
  if (view) view.innerHTML = `<div class="section-title">${ico("search")} 搜索：${esc(q)}</div>${renderSearchLoadingHtml(q, "正在并发检索无损曲库与多音源池…")}`;
  try {
    const rawTracks = await NovaLocal.searchMusicTracks(q, { limit: 45 });
    if (mine !== viewRequest || ac.signal.aborted) return;
    const filtered = rawTracks.filter((t) => t && t.name && !isFakeCoverTrack(t.name, q));
    const list = sortByExactMatch(filtered.length ? filtered : rawTracks, q, (x) => x.name, (x) => x.artist);
    if (list.length) {
      discoverList = list;
      musicQueue = list;
      mIsSearch = true;
      mSearchQuery = q;
      mSearchView = "track";
      mSrcFilter = "all";
      set("music_queue", discoverList);
      curSongIdx = -1;
      if (appMode !== "music") switchMode("music", "m_discover");
      else go("m_discover");
      return;
    }
    if ($("#view")) $("#view").innerHTML = `<div class="empty">未找到「${esc(q)}」相关曲目<br>可在导源中心添加更多自定义 Meting 音乐源</div>`;
    toast("未找到匹配的曲目");
  } finally {
    if (_searchAbort === ac) _searchAbort = null;
    if (mine === viewRequest) setSearchLoading(false);
  }
}

const M_BR_OPTS = [
  { v: "999", label: "无损 FLAC" },
  { v: "320", label: "极高 320k" },
  { v: "192", label: "高品 192k" },
  { v: "128", label: "标准 128k" },
];
let mBr = String(get("m_br", "999") || "999");
if (!["128", "192", "320", "999"].includes(mBr)) mBr = "999";
const brSelectHtml = () => `<select id="mBrSel" class="ui-select">${M_BR_OPTS.map((o) => `<option value="${o.v}" ${mBr === o.v ? "selected" : ""}>${o.label}</option>`).join("")}</select>`;

async function changeBr(newBr) {
  mBr = String(newBr || "999");
  set("m_br", mBr);
  toast("已切换音质：" + (M_BR_OPTS.find((o) => o.v === mBr)?.label || mBr));
  if (curSong) {
    const token = ++mPlayToken;
    const pos = audioEl.currentTime || 0;
    const wasPlaying = !audioEl.paused;
    curSong._tried128 = false;
    const playUrl = ensureHttpsAudio(await resolveSongUrl(curSong));
    if (token !== mPlayToken || !playUrl) return;
    audioEl.src = playUrl;
    audioEl.load();
    audioEl.addEventListener("loadedmetadata", () => {
      if (token !== mPlayToken) return;
      if (pos > 1 && isFinite(audioEl.duration) && pos < audioEl.duration) audioEl.currentTime = pos;
      if (wasPlaying) audioEl.play().catch(() => {});
    }, { once: true });
    if (wasPlaying) audioEl.play().catch(() => {});
  }
}

function ensureHttpsAudio(u) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (location.protocol === "https:" && s.startsWith("http://")) return "https://" + s.slice(7);
  return s;
}

async function resolveSongUrl(song, brOverride = null) {
  const res = await NovaLocal.resolveMusicTrackUrl(song, brOverride || mBr);
  if (res && res.pic && !song.pic) song.pic = res.pic;
  if (res && res.fallbackTrack) {
    song._resolvedTrack = res.fallbackTrack;
  } else {
    delete song._resolvedTrack;
  }
  if (res && res.fallbackSource) {
    toast(`原音源受限，已自动切至「${res.fallbackSource}」`, 1600);
  }
  return ensureHttpsAudio(res?.url || song?.url || "");
}

async function loadSongLyrics(song, token, ownerSong = null) {
  const targetOwner = ownerSong || song;
  curLyrics = [];
  activeLrcIdx = -1;
  try {
    const lrcRaw = await NovaLocal.fetchMusicLyric(song);
    if (token !== mPlayToken) return;
    const parsed = parseLrc(lrcRaw);
    if (parsed.length && curSong && songKey(curSong) === songKey(targetOwner)) {
      curLyrics = parsed;
      const t = audioEl.currentTime || 0;
      let ni = -1;
      for (let i = 0; i < curLyrics.length; i++) {
        if (t >= curLyrics[i].t) ni = i; else break;
      }
      activeLrcIdx = ni;
      updateMiniBar();
      syncMediaSessionTitle();
      syncMediaSessionState();
    }
  } catch {}
  if (token === mPlayToken && currentRoute === "m_player") renderLyricsBox();
}

function stopMusicForVideo() {
  mPlayToken++;
  mSwitching = true;
  try { audioEl.pause(); } catch {}
  mSwitching = false;
  if (typeof pauseAudiobook === "function") pauseAudiobook();
  
  updateMiniBar();
  if ("mediaSession" in navigator && !curSong) {
    try { navigator.mediaSession.playbackState = "none"; } catch {}
  }
}

/** 播放音乐时同步暂停正在播放的视频与听书 */
function pauseVideoForAudio() {
  const v = $("#video");
  if (v && !v.paused) {
    try { v.pause(); } catch {}
  }
  if (typeof pauseAudiobook === "function") pauseAudiobook();
}

async function playSongFromList(list, idx, openPlayerView = false) {
  
  
  const song = list[idx];
  if (!song) return;
  pauseVideoForAudio();
  const token = ++mPlayToken;
  musicQueue = list;
  curSongIdx = idx;
  curSong = song;
  song._tried128 = false;
  addMusicHist(song);
  curLyrics = []; activeLrcIdx = -1;

  mSwitching = true;
  audioEl.pause();
  audioEl.removeAttribute("src");
  audioEl.load();
  mSwitching = false;

  if (openPlayerView) go("m_player");
  else {
    updateMiniBar();
    if (currentRoute.startsWith("m_")) routes[currentRoute]();
  }
  // 先解析实际可播音频流（若发生跨音源换源则拿换源后的同源曲目拉歌词，保证时间轴精准同步）
  const playUrl = ensureHttpsAudio(await resolveSongUrl(song));
  if (token !== mPlayToken) return;
  if (!playUrl) { handleMusicError(); return; }
  const lrcTrack = song._resolvedTrack || song;
  loadSongLyrics(lrcTrack, token, song);
  audioEl.src = playUrl;
  audioEl.currentTime = 0;
  audioEl.load();
  audioEl.play().then(() => {
    if (token !== mPlayToken) return;
    mErrCount = 0;
    updateMiniBar();
    if (currentRoute === "m_player") syncPlayerUi();
  }).catch(() => {});
}

function nextMusicIdx(step = 1) {
  if (!musicQueue.length) return -1;
  if (mPlayMode === "shuffle") return Math.floor(Math.random() * musicQueue.length);
  return (curSongIdx + step + musicQueue.length) % musicQueue.length;
}
function handleMusicError() {
  if (!musicQueue.length) return;
  if (mErrCount >= 4) { mErrCount = 0; toast("连续多首受版权限制，请切换其他曲目"); return; }
  mErrCount++;
  toast("当前音源受限，已自动切至下一首");
  const ni = nextMusicIdx(1);
  if (ni >= 0 && ni !== curSongIdx) playSongFromList(musicQueue, ni, currentRoute === "m_player");
}
audioEl.onerror = async () => {
  if (mSwitching || !audioEl.getAttribute("src")) return;
  if (!curSong) return;
  // 高码率或 FLAC 流若偶发解码/加载失败，先降级尝试 128k MP3 再决定切歌
  if (!curSong._tried128 && mBr !== "128") {
    curSong._tried128 = true;
    const token = mPlayToken;
    const fbUrl = ensureHttpsAudio(await resolveSongUrl(curSong, "128"));
    if (token !== mPlayToken) return;
    if (fbUrl && fbUrl !== audioEl.src) {
      audioEl.src = fbUrl;
      audioEl.load();
      audioEl.play().catch(() => {});
      return;
    }
  }
  handleMusicError();
};
function paintRange(el, pct, bufPct = 0) {
  if (!el) return;
  const p = Math.max(0, Math.min(100, Number(pct) || 0)).toFixed(2) + "%";
  const b = Math.max(0, Math.min(100, Number(bufPct) || 0)).toFixed(2) + "%";
  el.style.setProperty("--p", p);
  el.style.setProperty("--b", b);
}

function getBufferedPct(media) {
  try {
    if (!media || !isFinite(media.duration) || media.duration <= 0 || !media.buffered?.length) return 0;
    const end = media.buffered.end(media.buffered.length - 1);
    return (end / media.duration) * 100;
  } catch { return 0; }
}

/** 提取当前高亮单行歌词文本 */
function getCurrentLyricLine() {
  return activeLrcIdx >= 0 && curLyrics[activeLrcIdx]
    ? curLyrics[activeLrcIdx].text.replace(/\n/g, " ").trim()
    : "";
}

/** 同步媒体通知状态至 Android 原生前台通知栏（支持歌词、封面、进度与总时长） */
function syncNativeMedia(title, artist, isPlaying, mediaType = "audio", opts = null) {
  const o = opts || {};
  const t = String(title || "NovaHub");
  const a = String(artist || "");
  if (window.NovaNative && typeof window.NovaNative.updateMediaRich === "function") {
    try {
      const posMs = Math.max(0, Math.round(Number(o.positionMs) || 0));
      const durMs = Math.max(0, Math.round(Number(o.durationMs) || 0));
      const spd = Number(o.speed) > 0 ? Number(o.speed) : 1;
      window.NovaNative.updateMediaRich(
        t, a, String(o.lyric || ""), String(o.coverUrl || ""),
        !!isPlaying, posMs, durMs, spd, String(mediaType || "audio")
      );
      return;
    } catch {}
  }
  if (window.NovaNative && typeof window.NovaNative.updateMediaNotification === "function") {
    try { window.NovaNative.updateMediaNotification(t, a, !!isPlaying, mediaType); } catch {}
  }
}

function clearNativeMedia() {
  if (window.NovaNative && typeof window.NovaNative.clearMediaNotification === "function") {
    try { window.NovaNative.clearMediaNotification(); } catch {}
  }
}

/** 供原生 Android 通知栏进度条拖拽回调跳转指定毫秒 */
window.__nhMediaSeek = (posMs) => {
  const sec = Math.max(0, (Number(posMs) || 0) / 1000);
  const layer = $("#playerLayer");
  const isVideoActive = layer && !layer.classList.contains("hidden");
  if (isVideoActive) {
    const v = $("#video");
    if (v && !P.isLive && isFinite(v.duration) && v.duration > 0) {
      v.currentTime = Math.min(v.duration, sec);
      syncVideoMediaSession();
    }
    return;
  }
  if (!curSong || !isFinite(audioEl.duration) || audioEl.duration <= 0) return;
  const target = Math.min(audioEl.duration, sec);
  audioEl.currentTime = target;
  if (curLyrics.length) {
    let ni = -1;
    for (let i = 0; i < curLyrics.length; i++) {
      if (target >= curLyrics[i].t) ni = i; else break;
    }
    activeLrcIdx = ni;
    updateMiniBar();
    syncMediaSessionTitle();
    if (currentRoute === "m_player") highlightLyric(ni);
  }
  if (currentRoute === "m_player") {
    const pct = (target / audioEl.duration) * 100;
    const seek = $("#mSeek"), curT = $("#mCurTime");
    if (seek && !seek._dragging) {
      seek.value = String(Math.round(pct * 10));
      paintRange(seek, pct, getBufferedPct(audioEl));
    }
    if (curT) curT.textContent = fmt(target);
  }
  syncAudioPositionState();
  syncMediaSessionState();
};

/** 供原生 Android 通知栏按钮回调操控当前网页播放 */
window.__nhMediaAction = (act) => {
  const layer = $("#playerLayer");
  const isVideoActive = layer && !layer.classList.contains("hidden");
  if (isVideoActive) {
    const v = $("#video");
    if (!v) return;
    if (act === "play_pause") { v.paused ? v.play().catch(() => {}) : v.pause(); }
    else if (act === "prev" && P.eps.length > 1 && P.idx > 0) { P.idx -= 1; renderEpisodes(); mountSource(P.eps[P.idx].url); }
    else if (act === "next" && P.eps.length > 1 && P.idx + 1 < P.eps.length) { P.idx += 1; renderEpisodes(); mountSource(P.eps[P.idx].url); }
    else if (act === "close") { v.pause(); clearNativeMedia(); }
    return;
  }
  if (!curSong) { clearNativeMedia(); return; }
  if (act === "play_pause") { audioEl.paused ? audioEl.play().catch(() => {}) : audioEl.pause(); }
  else if (act === "prev") { const pi = nextMusicIdx(-1); if (pi >= 0) playSongFromList(musicQueue, pi, currentRoute === "m_player"); }
  else if (act === "next") { const ni = nextMusicIdx(1); if (ni >= 0) playSongFromList(musicQueue, ni, currentRoute === "m_player"); }
  else if (act === "close") { audioEl.pause(); clearNativeMedia(); }
};

audioEl.onloadedmetadata = () => {
  const dur = isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
  const pct = dur ? (audioEl.currentTime / dur) * 100 : 0;
  if (currentRoute === "m_player") {
    const seek = $("#mSeek"), curT = $("#mCurTime"), durT = $("#mDurTime");
    if (seek && !seek._dragging) {
      seek.value = dur ? String(Math.round(pct * 10)) : "0";
      paintRange(seek, pct, getBufferedPct(audioEl));
    }
    if (curT) curT.textContent = fmt(audioEl.currentTime || 0);
    if (durT) durT.textContent = fmt(dur);
  }
  syncMediaSessionState();
  syncAudioPositionState();
};
audioEl.onseeked = audioEl.onratechange = () => {
  syncAudioPositionState();
  syncMediaSessionState();
};
audioEl.onended = () => {
  if (mSleepMode === "track") {
    clearSleepTimer();
    toast("本曲播完已定时停止");
    return;
  }
  if (mPlayMode === "loop") { audioEl.currentTime = 0; audioEl.play().catch(() => {}); return; }
  const ni = nextMusicIdx(1);
  if (ni >= 0) playSongFromList(musicQueue, ni, currentRoute === "m_player");
};
audioEl.onplay = audioEl.onpause = () => {
  if (!audioEl.paused) pauseVideoForAudio();
  updateMiniBar();
  syncMediaSessionState();
  syncAudioPositionState();
  drawPipLyrics();
  if (currentRoute === "m_player") syncPlayerUi();
};
audioEl.ontimeupdate = () => {
  if (curLyrics.length) {
    const t = audioEl.currentTime;
    let ni = -1;
    for (let i = 0; i < curLyrics.length; i++) {
      if (t >= curLyrics[i].t) ni = i; else break;
    }
    if (ni !== activeLrcIdx) {
      activeLrcIdx = ni;
      updateMiniBar();
      syncMediaSessionTitle();
      syncMediaSessionState();
      drawPipLyrics();
      if (currentRoute === "m_player") highlightLyric(ni);
    }
  }
  const dur = isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
  if (currentRoute === "m_player" && dur) {
    const pct = (audioEl.currentTime / dur) * 100;
    const seek = $("#mSeek");
    if (seek && !seek._dragging) {
      seek.value = String(Math.round(pct * 10));
      paintRange(seek, pct, getBufferedPct(audioEl));
    }
    const curT = $("#mCurTime"), durT = $("#mDurTime");
    if (curT) curT.textContent = fmt(audioEl.currentTime || 0);
    if (durT) durT.textContent = fmt(dur);
  }
};

function syncAudioPositionState() {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
  if (!curSong || !isFinite(audioEl.duration) || audioEl.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audioEl.duration,
      playbackRate: audioEl.playbackRate || 1,
      position: Math.max(0, Math.min(audioEl.duration, audioEl.currentTime || 0)),
    });
  } catch {}
}

function syncMediaSessionTitle() {
  if (!curSong) { document.title = "NovaHub · 星隅"; return; }
  const lrc = activeLrcIdx >= 0 && curLyrics[activeLrcIdx] ? curLyrics[activeLrcIdx].text.replace(/\n/g, " ") : "";
  document.title = lrc ? `${lrc} - ${curSong.name}` : `${curSong.name} - ${curSong.artist || "NovaHub"}`;
}

function syncMediaSessionState() {
  if (!curSong) return;
  const durMs = isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration * 1000 : 0;
  const posMs = isFinite(audioEl.currentTime) && audioEl.currentTime > 0 ? audioEl.currentTime * 1000 : 0;
  syncNativeMedia(curSong.name || "未知歌曲", curSong.artist || "NovaHub 音乐", !audioEl.paused, "audio", {
    lyric: getCurrentLyricLine(),
    coverUrl: curSong.pic || "",
    positionMs: posMs,
    durationMs: durMs,
    speed: audioEl.playbackRate || 1,
  });
  if (!("mediaSession" in navigator)) return;
  try {
    const artUrl = curSong.pic || new URL("icon.svg", location.href).href;
    const artType = artUrl.endsWith(".svg") ? "image/svg+xml" : "image/jpeg";
    navigator.mediaSession.playbackState = audioEl.paused ? "paused" : "playing";
    navigator.mediaSession.metadata = new MediaMetadata({
      title: curSong.name || "未知歌曲",
      artist: curSong.artist || "未知歌手",
      album: curSong.album || "NovaHub · 星隅",
      artwork: [{ src: artUrl, sizes: artUrl.endsWith(".svg") ? "any" : "512x512", type: artType }],
    });
    navigator.mediaSession.setActionHandler("play", () => audioEl.play().catch(() => {}));
    navigator.mediaSession.setActionHandler("pause", () => audioEl.pause());
    navigator.mediaSession.setActionHandler("stop", () => { audioEl.pause(); audioEl.currentTime = 0; });
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      const pi = nextMusicIdx(-1); if (pi >= 0) playSongFromList(musicQueue, pi, currentRoute === "m_player");
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      const ni = nextMusicIdx(1); if (ni >= 0) playSongFromList(musicQueue, ni, currentRoute === "m_player");
    });
    navigator.mediaSession.setActionHandler("seekbackward", (d) => {
      const step = d?.seekOffset || 10;
      if (isFinite(audioEl.duration)) {
        audioEl.currentTime = Math.max(0, audioEl.currentTime - step);
        syncAudioPositionState();
      }
    });
    navigator.mediaSession.setActionHandler("seekforward", (d) => {
      const step = d?.seekOffset || 10;
      if (isFinite(audioEl.duration)) {
        audioEl.currentTime = Math.min(audioEl.duration, audioEl.currentTime + step);
        syncAudioPositionState();
      }
    });
    navigator.mediaSession.setActionHandler("seekto", (d) => {
      if (d.seekTime != null && isFinite(audioEl.duration)) {
        audioEl.currentTime = d.seekTime;
        syncAudioPositionState();
      }
    });
  } catch {}
}

function updateMiniBar() {
  const bar = $("#miniBar");
  if (!bar) return;
  if (appMode === "audio") {
    if (!curAudioBook || !curAudioChapter || currentRoute === "a_player") { bar.classList.add("hidden"); return; }
    bar.classList.remove("hidden");
    const playing = !bookAudioEl.paused;
    bar.innerHTML = `
      ${curAudioBook.pic ? `<img class="mini-cov ${playing ? "playing" : ""}" src="${esc(curAudioBook.pic)}" onerror="_imgPh(this,'headphones','mini-cov')">` : `<div class="mini-cov">${ico("headphones")}</div>`}
      <div class="mini-info"><div class="mini-title">${esc(curAudioBook.name)}${playing ? `<span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>` : ""}</div><div class="mini-sub">${esc(curAudioChapter.name || "")}</div></div>
      <button id="miniPlayBtn" class="mini-btn" aria-label="播放暂停">${ico(playing ? "pause" : "play")}</button>
      <button id="miniNextBtn" class="mini-btn" aria-label="下一集">${ico("next")}</button>`;
    $("#miniPlayBtn").onclick = (e) => { e.stopPropagation(); toggleAudiobookPlay(); };
    $("#miniNextBtn").onclick = (e) => { e.stopPropagation(); stepAudiobookChapter(1); };
    bar.onclick = (e) => { if (!e.target.closest("button")) switchMode("audio", "a_player"); };
    return;
  }
  if (appMode !== "music" || !curSong || currentRoute === "m_player") { bar.classList.add("hidden"); return; }
  bar.classList.remove("hidden");
  const lrcLine = activeLrcIdx >= 0 && curLyrics[activeLrcIdx] ? curLyrics[activeLrcIdx].text.replace(/\n/g, " ") : (curSong.artist || "点击查看歌词");
  const cls = "mini-cov" + (audioEl.paused ? "" : " playing");
  bar.innerHTML = `
    ${curSong.pic ? `<img class="${cls}" src="${esc(curSong.pic)}" onerror="_imgPh(this,'disc','${cls}')">` : `<div class="${cls}">${ico("disc")}</div>`}
    <div class="mini-info"><div class="mini-title">${esc(curSong.name)}${audioEl.paused ? "" : `<span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>`}</div><div class="mini-sub">${esc(lrcLine)}</div></div>
    <button id="miniPlay" aria-label="播放暂停">${ico(audioEl.paused ? "play" : "pause")}</button>
    <button id="miniNext" aria-label="下一曲">${ico("next")}</button>`;
  bar.onclick = (e) => { if (!e.target.closest("button")) switchMode("music", "m_player"); };
  $("#miniPlay").onclick = (e) => { e.stopPropagation(); audioEl.paused ? audioEl.play().catch(() => {}) : audioEl.pause(); };
  $("#miniNext").onclick = (e) => { e.stopPropagation(); const ni = nextMusicIdx(1); if (ni >= 0) playSongFromList(musicQueue, ni, false); };
}

function paintMusicList(container, list) {
  if (!list.length) { container.innerHTML = `<div class="empty">暂无曲目</div>`; return; }
  container.innerHTML = "";
  list.forEach((m, i) => {
    const active = curSong && songKey(curSong) === songKey(m);
    const fav = isMusicFav(m);
    const sub = [cleanArtistText(m.artist) || "未知歌手", m.album ? `《${m.album}》` : ""].filter(Boolean).join(" · ");
    const row = document.createElement("div");
    row.className = "m-row" + (active ? " active" : "");
    row.innerHTML = `
      ${m.pic ? `<img class="m-cov" loading="lazy" src="${esc(m.pic)}" onerror="_imgPh(this,'music','m-cov')">` : `<div class="m-cov">${ico("music")}</div>`}
      <div class="r-main">
        <div class="r-title">${active ? `<span class="m-playing-ind">${ico("wave")}</span>` : ""}${esc(m.name)}</div>
        <div class="r-sub">${esc(sub)}</div>
      </div>
      <button class="m-dl-btn" type="button" aria-label="下载歌曲" title="下载">${ico("download")}</button>
      <button class="m-fav ${fav ? "on" : ""}" aria-label="收藏">${ico(fav ? "heartFill" : "heart")}</button>`;
    row.onclick = (e) => {
      const dlBtn = e.target.closest(".m-dl-btn");
      if (dlBtn) {
        e.stopPropagation();
        downloadMusicTrack(m);
        return;
      }
      const favBtn = e.target.closest(".m-fav");
      if (favBtn) {
        e.stopPropagation();
        favBtn.classList.remove("fav-pop");
        void favBtn.offsetWidth;
        favBtn.classList.add("fav-pop");
        toggleMusicFav(m);
        return;
      }
      playSongFromList(list, i, true);
    };
    container.appendChild(row);
  });
  applyStagger(container);
}

/** 清洗歌手文本中的转义反斜杠（如酷我历史数据残留的 "陈小春\\ / 李昊" 或 "陈小春\\/李昊"） */
function cleanArtistText(raw) {
  return String(raw || "")
    .replace(/\\u0026|\\&|\\\/|&/g, " / ")
    .replace(/\\+/g, "")
    .replace(/\s*\/\s*/g, " / ")
    .replace(/^\/\s*|\s*\/$/g, "")
    .trim();
}

/** 从曲目列表提取独立歌手名并按出现频次降序排列 */
function extractArtistsFromSongs(songs, limit = 10) {
  const counts = new Map();
  (songs || []).forEach((s) => {
    cleanArtistText(s?.artist).split(/[\/\\,&、;；]+/).forEach((part) => {
      const name = part.replace(/[\u00a0\\\/]+/g, " ").trim();
      if (!name || name === "未知歌手" || name === "群星" || name.length > 24) return;
      counts.set(name, (counts.get(name) || 0) + 1);
    });
  });
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map((e) => e[0]);
}

/** 选定歌手并直接搜索关于 TA 的单曲 */
function searchArtistSongs(artist) {
  const name = String(artist || "").replace(/\s*\([^)]*\)|\s*（[^）]*）/g, "").trim();
  if (!name) return;
  const inp = $("#searchInput");
  if (inp) inp.value = name;
  if (typeof syncSearchClear === "function") syncSearchClear();
  addSearchHist(name);
  searchMusic(name);
}

function paintAlbumList(container, list) {
  if (!list.length) { container.innerHTML = `<div class="empty">暂无专辑</div>`; return; }
  const map = new Map();
  list.forEach((m) => {
    const key = (m.album || "单曲收录").trim();
    if (!map.has(key)) map.set(key, { name: key, artist: m.artist || "未知歌手", pic: m.pic || "", songs: [] });
    const g = map.get(key);
    if (!g.pic && m.pic) g.pic = m.pic;
    g.songs.push(m);
  });
  // 将默认兜底的「单曲收录」固定沉底，真实专辑优先排前
  const albums = [...map.values()].sort((a, b) => {
    if (a.name === "单曲收录" && b.name !== "单曲收录") return 1;
    if (b.name === "单曲收录" && a.name !== "单曲收录") return -1;
    return b.songs.length - a.songs.length;
  });
  container.innerHTML = "";
  albums.forEach((alb, ai) => {
    const card = document.createElement("div");
    card.className = "alb-card";
    card.innerHTML = `
      <div class="alb-head">
        ${alb.pic ? `<img class="alb-cov" loading="lazy" src="${esc(alb.pic)}" onerror="_imgPh(this,'disc','alb-cov')">` : `<div class="alb-cov">${ico("disc")}</div>`}
        <div class="r-main"><div class="r-title">《${esc(alb.name)}》</div><div class="r-sub">${esc(alb.artist)} · ${alb.songs.length} 首</div></div>
        <button class="btn primary alb-play" style="padding:5px 11px;font-size:12px;margin-right:4px">${ico("play")} 播放</button>
        <span class="r-arrow alb-arr">${ico(ai === 0 ? "chevronDown" : "chevronRight")}</span>
      </div>
      <div class="alb-tracks ${ai === 0 ? "" : "hidden"}"></div>`;
    const tracksEl = card.querySelector(".alb-tracks");
    paintMusicList(tracksEl, alb.songs);
    card.querySelector(".alb-play").onclick = (e) => { e.stopPropagation(); playSongFromList(alb.songs, 0, true); };
    card.querySelector(".alb-head").onclick = () => {
      const hid = tracksEl.classList.toggle("hidden");
      card.querySelector(".alb-arr").innerHTML = ico(hid ? "chevronRight" : "chevronDown");
    };
    container.appendChild(card);
  });
}

function renderMusicDiscover() {
  const filtered = mSrcFilter === "all" ? discoverList : discoverList.filter((x) => (x.source || "netease") === mSrcFilter);
  const albumCnt = new Set(filtered.map((x) => (x.album || "单曲收录").trim())).size;
  const relArtists = mIsSearch ? extractArtistsFromSongs(filtered, 8) : [];
  $("#view").innerHTML = `
    
    <div id="adminBannerSlot">${typeof renderAdminBannerHtml === "function" ? renderAdminBannerHtml(false) : ""}</div>
    <div class="m-chips">${MUSIC_CHARTS.map((c) => `<button class="m-chip ${!mIsSearch && curChart === c.id ? "active" : ""}" data-id="${c.id}">${c.name}</button>`).join("")}</div>
    ${mIsSearch ? `
      <div class="m-search-bar">
        <span>搜索「<strong>${esc(mSearchQuery || "")}</strong>」· 共 <strong>${filtered.length}</strong> 首</span>
        <button id="mBackChartBtn" class="btn ghost" style="padding:4px 10px;font-size:12px" type="button">返回榜单</button>
      </div>
      ${relArtists.length ? `<div class="m-artist-bar"><span class="m-artist-bar-lbl">搜歌手：</span>${relArtists.map((a) => `<button class="m-artist-chip" type="button" data-artist="${esc(a)}">${esc(a)}</button>`).join("")}</div>` : ""}
      <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
        <button class="m-chip ${mSearchView === "track" ? "active" : ""}" data-v="track">${ico("music")} 全部单曲 (${filtered.length})</button>
        <button class="m-chip ${mSearchView === "album" ? "active" : ""}" data-v="album">${ico("disc")} 按专辑 (${albumCnt})</button>
      </div>` : ""}
    <div class="section-title" style="justify-content:space-between">
      <span>${mIsSearch ? (mSearchView === "album" ? `专辑分组 (${albumCnt})` : `单曲结果 (${filtered.length})`) : `精选曲目 (${filtered.length})`}</span>
      ${brSelectHtml()}
    </div>
    <div id="mListWrap"></div>`;
  $("#mBrSel").onchange = (e) => changeBr(e.target.value);
  if (typeof bindAdminBanners === "function") bindAdminBanners($("#view"));
  document.querySelectorAll(".m-chip[data-id]").forEach((el) => el.onclick = () => { mIsSearch = false; discoverList = []; loadChart(el.dataset.id); });
  if (mIsSearch) {
    $("#mBackChartBtn")?.addEventListener("click", () => { mIsSearch = false; discoverList = []; loadChart(curChart); });
    document.querySelectorAll(".m-artist-chip[data-artist]").forEach((el) => el.onclick = () => searchArtistSongs(el.dataset.artist));
    document.querySelectorAll(".m-chip[data-v]").forEach((el) => el.onclick = () => { mSearchView = el.dataset.v; renderMusicDiscover(); });
  }
  const wrap = $("#mListWrap");
  if (!discoverList.length) { wrap.innerHTML = `<div class="empty">正在载入精选曲库…</div>`; loadChart(curChart); return; }
  if (mIsSearch && mSearchView === "album") paintAlbumList(wrap, filtered);
  else { wrap.className = "group"; paintMusicList(wrap, filtered); }
}

function renderLyricsBox() {
  const box = $("#lrcBox");
  if (!box) return;
  const isInstrumental = !curLyrics.length || (curLyrics.length <= 2 && /纯音乐|没有填词|请欣赏/.test(curLyrics.map((l) => l.text).join("")));
  if (isInstrumental) { box.innerHTML = `<div class="lrc-line active" style="margin-top:24px">🎵 纯音乐 · 沉浸伴奏聆听</div>`; return; }
  box.innerHTML = curLyrics.map((l, i) => `<div class="lrc-line ${i === activeLrcIdx ? "active" : ""}" data-i="${i}">${esc(l.text).replace(/\n/g, "<br>")}</div>`).join("");
  box.querySelectorAll(".lrc-line").forEach((el) => el.onclick = () => {
    const l = curLyrics[+el.dataset.i];
    if (l && isFinite(audioEl.duration) && audioEl.duration > 0) { audioEl.currentTime = l.t; if (audioEl.paused) audioEl.play().catch(() => {}); }
  });
  highlightLyric(activeLrcIdx);
}
function highlightLyric(idx) {
  const box = $("#lrcBox");
  if (!box) return;
  box.querySelectorAll(".lrc-line").forEach((el, i) => el.classList.toggle("active", i === idx));
  const cur = box.querySelector(`.lrc-line[data-i="${idx}"]`);
  if (cur) box.scrollTop = Math.max(0, cur.offsetTop - box.clientHeight / 2 + cur.clientHeight / 2);
}
function syncPlayerUi() {
  const disc = $("#mDisc"), btn = $("#mPlayMain");
  if (disc) disc.classList.toggle("playing", !audioEl.paused);
  if (btn) btn.innerHTML = ico(audioEl.paused ? "play" : "pause");
}

/** 底部弹出当前队列 / 最近播放抽屉，支持选歌手直搜单曲 */
function openMusicQueueSheet() {
  const old = $("#mQueueMask");
  if (old) old.remove();
  const mask = document.createElement("div");
  mask.id = "mQueueMask";
  mask.className = "m-queue-mask";
  let tab = musicQueue.length ? "queue" : "hist";
  const curArtists = curSong ? extractArtistsFromSongs([curSong], 4) : [];

  const renderSheet = () => {
    const hist = get("music_hist", []);
    const activeList = tab === "queue" ? musicQueue : hist;
    mask.innerHTML = `
      <div class="m-queue-sheet">
        <div class="m-q-head">
          <div class="m-q-tabs">
            <button class="m-chip ${tab === "queue" ? "active" : ""}" data-qtab="queue" type="button">当前队列 (${musicQueue.length})</button>
            <button class="m-chip ${tab === "hist" ? "active" : ""}" data-qtab="hist" type="button">最近播放 (${hist.length})</button>
          </div>
          <button id="mQueueClose" class="btn ghost" style="padding:4px 10px;font-size:12px" type="button">关闭</button>
        </div>
        ${curArtists.length ? `<div class="m-artist-bar" style="padding:0"><span class="m-artist-bar-lbl">听 TA 的歌：</span>${curArtists.map((a) => `<button class="m-artist-chip" type="button" data-qart="${esc(a)}">${esc(a)}</button>`).join("")}</div>` : ""}
        <div class="m-q-list group" id="mQueueList"></div>
      </div>`;
    const ql = mask.querySelector("#mQueueList");
    paintMusicList(ql, activeList);
    ql.querySelectorAll(".m-row").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (!e.target.closest(".m-fav")) mask.remove();
      }, true);
    });
    mask.querySelector("#mQueueClose").onclick = () => mask.remove();
    mask.querySelectorAll("[data-qtab]").forEach((b) => {
      b.onclick = () => { tab = b.dataset.qtab; renderSheet(); };
    });
    mask.querySelectorAll("[data-qart]").forEach((b) => {
      b.onclick = () => { mask.remove(); searchArtistSongs(b.dataset.qart); };
    });
  };

  mask.onclick = (e) => { if (e.target === mask) mask.remove(); };
  document.body.appendChild(mask);
  renderSheet();
}

function renderMusicPlayer() {
  const vEl = $("#view");
  const isMp = currentRoute === "m_player" && !!curSong;
  if (vEl) vEl.classList.toggle("view-mplayer", isMp);
  document.body.classList.toggle("in-mplayer", isMp);
  if (!curSong) {
    const hist = get("music_hist", []);
    const favs = getMusicFavs();
    const artistPool = extractArtistsFromSongs([...hist, ...favs], 8);
    DEFAULT_HOT_ARTISTS.forEach((a) => { if (artistPool.length < 8 && !artistPool.includes(a)) artistPool.push(a); });
    $("#view").innerHTML = `
      <div class="m-recent-panel">
        <div class="m-artist-bar">
          <span class="m-artist-bar-lbl">选歌手听单曲：</span>
          ${artistPool.map((a) => `<button class="m-artist-chip" type="button" data-art="${esc(a)}">${esc(a)}</button>`).join("")}
        </div>
        <div class="section-title" style="justify-content:space-between">
          <span>${ico("clock")} 最近播放 (${hist.length})</span>
          <div style="display:flex;gap:6px">
            ${hist.length ? `<button id="mClearHistBtn" class="btn ghost" style="padding:3px 9px;font-size:11.5px" type="button">清空</button>` : ""}
            <button class="btn ghost" onclick="go('m_discover')" style="padding:3px 9px;font-size:11.5px" type="button">曲库榜单</button>
          </div>
        </div>
        <div id="mRecentWrap" class="${hist.length ? "group" : ""}"></div>
      </div>`;
    $("#view").querySelectorAll(".m-artist-chip[data-art]").forEach((btn) => {
      btn.onclick = () => searchArtistSongs(btn.dataset.art);
    });
    const clearBtn = $("#mClearHistBtn");
    if (clearBtn) clearBtn.onclick = () => { set("music_hist", []); renderMusicPlayer(); toast("已清空最近播放"); };
    const rw = $("#mRecentWrap");
    if (hist.length) paintMusicList(rw, hist);
    else rw.innerHTML = `<div class="empty">暂无最近播放记录<br>可点击上方歌手快速搜单曲，或进入曲库挑选歌曲<br><br><button class="btn primary" onclick="go('m_discover')">前往精选曲库</button></div>`;
    return;
  }
  const fav = isMusicFav(curSong);
  const dur = isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
  const artists = extractArtistsFromSongs([curSong], 4);
  const artistHtml = artists.length
    ? `<div class="m-artist-links">${artists.map((ar) => `<button class="m-artist-link" type="button" data-art="${esc(ar)}" title="搜索${esc(ar)}的单曲">${ico("search")} ${esc(ar)}</button>`).join("")}</div>`
    : `<div class="m-player-artist">${esc(curSong.artist || "")}</div>`;
  $("#view").innerHTML = `
    <div class="m-player">
      <div class="m-player-head">
        <button class="btn ghost" onclick="go('m_discover')" style="padding:5px 10px;font-size:12.5px;flex-shrink:0">${ico("back")} ${typeof mIsSearch !== "undefined" && mIsSearch ? "搜索结果" : "曲库"}</button>
        <div class="m-player-meta">
          <div class="m-player-title">${esc(curSong.name)}</div>
          ${artistHtml}
        </div>
        <button id="mPlayerFav" class="m-fav ${fav ? "on" : ""}" style="font-size:20px;flex-shrink:0" aria-label="收藏">${ico(fav ? "heartFill" : "heart")}</button>
      </div>
      <div id="mDisc" class="m-disc ${audioEl.paused ? "" : "playing"}">
        ${curSong.pic ? `<img src="${esc(curSong.pic)}" onerror="_imgPh(this,'disc','m-disc-ph')">` : `<div class="m-disc-ph">${ico("disc")}</div>`}
      </div>
      <div id="lrcBox" class="lrc-box"></div>
      <div class="m-tools">
        <button id="mSleepBtn" class="m-tool-btn ${mSleepMode ? "active" : ""}">${ico("clock")} <span id="mSleepTxt">${sleepLabel()}</span></button>
        <button id="mPipBtn" class="m-tool-btn ${pipActive ? "active" : ""}">${ico("pip")} 悬浮歌词</button>
        <button id="mDownloadBtn" class="m-tool-btn">${ico("download")} 下载</button>
        ${brSelectHtml()}
      </div>
      <div class="m-prog">
        <span id="mCurTime">${fmt(audioEl.currentTime || 0)}</span>
        <input id="mSeek" type="range" min="0" max="1000" value="${dur ? Math.round((audioEl.currentTime / dur) * 1000) : 0}">
        <span id="mDurTime">${fmt(dur)}</span>
      </div>
      <div class="m-ctrl">
        <button id="mModeBtn" class="m-mode-btn">${renderModeBtnHtml()}</button>
        <button id="mPrevBtn" aria-label="上一曲">${ico("prev")}</button>
        <button id="mPlayMain" class="m-play-btn" aria-label="播放暂停">${ico(audioEl.paused ? "play" : "pause")}</button>
        <button id="mNextBtn" aria-label="下一曲">${ico("next")}</button>
        <button id="mListBtn" aria-label="播放队列与最近播放">${ico("queue")}</button>
      </div>
    </div>`;
  renderLyricsBox();
  $("#view").querySelectorAll(".m-artist-link[data-art]").forEach((btn) => {
    btn.onclick = () => searchArtistSongs(btn.dataset.art);
  });
  $("#mBrSel").onchange = (e) => {
    
    changeBr(e.target.value);
  };
  $("#mSleepBtn").onclick = cycleSleepTimer;
  $("#mPipBtn").onclick = togglePipLyrics;
  $("#mDownloadBtn")?.addEventListener("click", () => downloadMusicTrack(curSong));
  $("#mPlayerFav").onclick = () => toggleMusicFav(curSong);
  $("#mModeBtn").onclick = () => {
    mPlayMode = M_MODES[(M_MODES.indexOf(mPlayMode) + 1) % M_MODES.length];
    set("m_mode", mPlayMode);
    $("#mModeBtn").innerHTML = renderModeBtnHtml();
  };
  $("#mPlayMain").onclick = () => { audioEl.paused ? audioEl.play().catch(() => {}) : audioEl.pause(); syncPlayerUi(); };
  $("#mPrevBtn").onclick = () => { const pi = nextMusicIdx(-1); if (pi >= 0) playSongFromList(musicQueue, pi, true); };
  $("#mNextBtn").onclick = () => { const ni = nextMusicIdx(1); if (ni >= 0) playSongFromList(musicQueue, ni, true); };
  $("#mListBtn").onclick = openMusicQueueSheet;
  const sk = $("#mSeek");
  paintRange(sk, dur ? (audioEl.currentTime / dur) * 100 : 0, getBufferedPct(audioEl));
  sk.oninput = () => {
    sk._dragging = true;
    paintRange(sk, sk.value / 10, getBufferedPct(audioEl));
    if (isFinite(audioEl.duration) && audioEl.duration > 0) $("#mCurTime").textContent = fmt((sk.value / 1000) * audioEl.duration);
  };
  sk.onchange = () => { sk._dragging = false; if (isFinite(audioEl.duration) && audioEl.duration > 0) { audioEl.currentTime = (sk.value / 1000) * audioEl.duration; syncAudioPositionState(); } };
}

let curMusicFavGroup = "全部";
function getMusicFavGroups() {
  const custom = get("music_fav_groups", []);
  const fromFavs = getMusicFavs().map((x) => x.group).filter(Boolean);
  return ["全部", "我喜欢的音乐", ...new Set([...custom, ...fromFavs].filter((g) => g && g !== "全部" && g !== "我喜欢的音乐"))];
}

function nhPrompt(title, defVal, onOk, options = null) {
  const old = document.getElementById("nhPromptMask");
  if (old) old.remove();
  const mask = document.getElementById("nhPromptMask") || document.createElement("div");
  mask.id = "nhPromptMask";
  mask.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.68);display:flex;align-items:center;justify-content:center;padding:24px;backdrop-filter:blur(4px)";
  const selHtml = Array.isArray(options) && options.length
    ? `<select id="nhPromptSel" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(212,175,55,.35);background:#0c0d11;color:#f3ead8;font-size:14px;outline:none;margin-bottom:10px">${options.map((o) => `<option value="${esc(o)}" ${o === defVal ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`
    : "";
  mask.innerHTML = `<div style="width:100%;max-width:340px;background:#14151a;border:1px solid rgba(212,175,55,.35);border-radius:14px;padding:18px;box-shadow:0 16px 40px rgba(0,0,0,.6)">
    <div style="font-size:15px;font-weight:600;color:#f3ead8;margin-bottom:12px">${esc(title)}</div>
    ${selHtml}
    <input id="nhPromptInp" type="text" value="${esc(defVal || "")}" placeholder="或输入新分组名称" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:#0c0d11;color:#fff;font-size:14px;outline:none;margin-bottom:14px" />
    <div style="display:flex;gap:10px;justify-content:flex-end">
      <button id="nhPromptCancel" class="btn ghost sm" style="padding:7px 14px">取消</button>
      <button id="nhPromptOk" class="btn sm" style="padding:7px 16px;background:linear-gradient(135deg,#e7c66b,#b68928);color:#111;border:none;border-radius:8px;font-weight:600">确定</button>
    </div>
  </div>`;
  document.body.appendChild(mask);
  const inp = mask.querySelector("#nhPromptInp");
  const sel = mask.querySelector("#nhPromptSel");
  if (sel) sel.onchange = () => { inp.value = sel.value; };
  inp.focus();
  const close = () => mask.remove();
  mask.querySelector("#nhPromptCancel").onclick = close;
  mask.onclick = (e) => { if (e.target === mask) close(); };
  mask.querySelector("#nhPromptOk").onclick = () => { const v = inp.value.trim(); close(); if (v) onOk(v); };
  inp.onkeydown = (e) => { if (e.key === "Enter") mask.querySelector("#nhPromptOk").click(); };
}

function renderMusicFav() {
  const favs = getMusicFavs().map((x) => ({ ...x, group: x.group || "我喜欢的音乐" }));
  const groups = getMusicFavGroups();
  if (!groups.includes(curMusicFavGroup)) curMusicFavGroup = "全部";
  const shown = curMusicFavGroup === "全部" ? favs : favs.filter((x) => x.group === curMusicFavGroup);
  const hist = get("music_hist", []);
  $("#view").innerHTML = `
    <div class="m-chips" id="mFavGroups">
      ${groups.map((g) => `<button class="m-chip ${curMusicFavGroup === g ? "active" : ""}" data-fg="${esc(g)}">${esc(g)}</button>`).join("")}
      <button class="m-chip" id="addFavGroupBtn">+ 新建分组</button>
      <button class="m-chip" id="importPlaylistBtn">+ 导入歌单</button>
    </div>
    <div class="section-title" style="justify-content:space-between">
      <span>${ico("heartFill")} ${esc(curMusicFavGroup)} (${shown.length})</span>
      ${curMusicFavGroup !== "全部" && curMusicFavGroup !== "我喜欢的音乐" ? `<button class="btn ghost sm" id="delFavGroupBtn">删除分组</button>` : ""}
    </div>
    <div class="group" id="mFavList"></div>
    <div class="section-title">${ico("clock")} 最近播放 (${hist.length})</div>
    <div class="group" id="mHistList"></div>`;
  $("#mFavGroups").querySelectorAll("[data-fg]").forEach((el) => {
    el.onclick = () => { curMusicFavGroup = el.dataset.fg; renderMusicFav(); };
  });
  $("#importPlaylistBtn")?.addEventListener("click", openPlaylistImportModal);
  $("#addFavGroupBtn").onclick = () => {
    nhPrompt("新建歌单分组", "", (name) => {
      if (name === "全部") return;
      const custom = get("music_fav_groups", []);
      if (!custom.includes(name) && name !== "我喜欢的音乐") {
        custom.push(name);
        set("music_fav_groups", custom);
      }
      curMusicFavGroup = name;
      renderMusicFav();
    });
  };
  const delBtn = $("#delFavGroupBtn");
  if (delBtn) delBtn.onclick = () => {
    const g = curMusicFavGroup;
    set("music_fav_groups", get("music_fav_groups", []).filter((x) => x !== g));
    set("music_favs", getMusicFavs().map((x) => x.group === g ? { ...x, group: "我喜欢的音乐" } : x));
    curMusicFavGroup = "全部";
    renderMusicFav();
    toast(`已删除分组「${g}」，歌曲已移回默认分组`);
  };
  paintMusicList($("#mFavList"), shown);
  if (shown.length) {
    $("#mFavList").querySelectorAll(".m-row").forEach((row, idx) => {
      const btn = document.createElement("button");
      btn.className = "m-act";
      btn.title = "移动分组";
      btn.textContent = shown[idx].group === "我喜欢的音乐" ? "分组" : shown[idx].group;
      btn.style.cssText = "font-size:11px;padding:2px 6px;border-radius:6px;border:1px solid var(--line);color:var(--text-2);margin-right:4px";
      btn.onclick = (e) => {
        e.stopPropagation();
        nhPrompt(`将「${shown[idx].name}」移动到分组`, shown[idx].group, (target) => {
          if (target === "全部") return;
          const custom = get("music_fav_groups", []);
          if (!custom.includes(target) && target !== "我喜欢的音乐") { custom.push(target); set("music_fav_groups", custom); }
          const k = songKey(shown[idx]);
          set("music_favs", getMusicFavs().map((x) => songKey(x) === k ? { ...x, group: target } : x));
          renderMusicFav();
          toast(`已移入「${target}」`);
        });
      };
      row.insertBefore(btn, row.lastElementChild);
    });
  }
  paintMusicList($("#mHistList"), hist);
}


async function openPlaylistImportModal(prefillText = "") {
  const html = `
    <div style="font-size:12.5px;color:var(--text-2);line-height:1.6;margin-bottom:8px">
      支持直接粘贴 <strong>网易云音乐</strong> / <strong>QQ 音乐</strong> 分享口令或链接，或每行一首（<code>晴天 - 周杰伦</code>）本地匹配无损曲库：
    </div>
    <textarea id="plImportText" class="pl-import-area" placeholder="粘贴歌单分享链接/文案，或每行一首：歌名 - 歌手">${esc(prefillText)}</textarea>
    <div style="margin-top:8px">
      <div style="font-size:12px;color:var(--muted);margin-bottom:4px">保存到的歌单分组名（留空默认用原歌单名）</div>
      <input id="plImportGroup" class="pl-import-input" placeholder="例如：开车常听 / 留空自动命名">
    </div>`;
  const okPromise = modal("导入外部音乐歌单", html);
  const okBtn = $("#modalOk");
  if (okBtn) okBtn.textContent = "开始智能匹配";
  setTimeout(() => $("#plImportText")?.focus(), 40);
  const confirmed = await okPromise;
  if (!confirmed) return;

  const rawText = ($("#plImportText")?.value || "").trim();
  const customGroup = ($("#plImportGroup")?.value || "").trim();
  if (!rawText) { toast("请先粘贴歌单链接或曲目列表"); return; }

  await executePlaylistImportText(rawText, customGroup);
}

async function executePlaylistImportText(rawText, customGroup = "") {
  toast("正在本地解析歌单并匹配无损曲库…", 5000);
  try {
    const res = await NovaLocal.importExternalPlaylist(rawText, {
      limit: 65,
      onProgress: (done, total) => {
        if (done % 8 === 0 || done === total) toast(`正在匹配无损曲目 (${done}/${total})…`, 1500);
      },
    });
    const tracks = Array.isArray(res?.tracks) ? res.tracks : [];
    if (!tracks.length) {
      toast("未能匹配到可播曲目，请检查歌单是否公开");
      return;
    }
    const targetGroup = (customGroup || res.playlistName || "导入歌单").slice(0, 24);
    const customGroups = get("music_fav_groups", []);
    if (targetGroup !== "我喜欢的音乐" && targetGroup !== "全部" && !customGroups.includes(targetGroup)) {
      customGroups.push(targetGroup);
      set("music_fav_groups", customGroups);
    }
    const existing = getMusicFavs();
    const seen = new Set(existing.map((x) => songKey(x)));
    let added = 0;
    const toPrepend = [];
    for (const tr of tracks) {
      const k = songKey(tr);
      if (seen.has(k)) continue;
      seen.add(k);
      toPrepend.push({ ...tr, url: tr.url || "", group: targetGroup });
      added++;
    }
    set("music_favs", [...toPrepend, ...existing]);
    curMusicFavGroup = targetGroup;
    if (appMode !== "music") switchMode("music", "m_fav");
    else go("m_fav");
    toast(`导入完成！共识别 ${res.total} 首，入库 ${added} 首到「${targetGroup}」`, 3200);
  } catch (e) {
    toast("歌单导入失败：" + (e.message || "解析异常"), 2800);
  }
}

/* ============ 8. 纯本地影视首页（多源智能聚合 + 节点/频道筛选 + 长片名季数角标） ============ */
const HOME_SECTIONS = [
  { id: "all", name: "全部最新" },
  { id: "tv", name: "电视剧" },
  { id: "movie", name: "电影" },
  { id: "anime", name: "动漫" },
  { id: "variety", name: "综艺" },
  { id: "short", name: "短剧" },
];

const _homeState = {
  selectedSource: (() => { try { return localStorage.getItem(HOME_SOURCE_KEY) || ""; } catch { return ""; } })(),
  selectedSection: "all",
  selectedTypeId: "",
  openDropdown: "",
  sourceCatsMap: new Map(),
  page: 1,
  hasMore: false,
  items: [],
  loadingMore: false,
  reqId: 0,
};

let _homeDdOutsideBound = false;
function closeHomeDropdowns() {
  if (!_homeState.openDropdown) return;
  _homeState.openDropdown = "";
  document.querySelectorAll(".vod-dd.open").forEach((el) => {
    el.classList.remove("open");
    const btn = el.querySelector(".vod-dd-trigger");
    if (btn) btn.setAttribute("aria-expanded", "false");
  });
}
function bindHomeDropdownDismiss() {
  if (_homeDdOutsideBound) return;
  _homeDdOutsideBound = true;
  document.addEventListener("click", (e) => {
    if (!_homeState.openDropdown) return;
    if (!e.target?.closest?.(".vod-dd")) closeHomeDropdowns();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && _homeState.openDropdown) closeHomeDropdowns();
  });
}

function saveSelectedHomeSource(srcId) {
  _homeState.selectedSource = srcId || "";
  try { localStorage.setItem(HOME_SOURCE_KEY, _homeState.selectedSource); } catch {}
}

function renderHome() {
  const mine = ++viewRequest;
  const likes = get(K.LIKE, []);
  const rows = NovaHistory.merge({}, historyState()).history.filter((x) => x.srcId && !String(x.id).startsWith("ep-"));
  const activeSources = NovaLocal.selectActiveVodSources(getVodSources(), isAdultAllowed());
  if (_homeState.selectedSource && !activeSources.some((s) => s.id === _homeState.selectedSource)) {
    saveSelectedHomeSource("");
  }

  $("#view").innerHTML = `
    ${rows.length ? `<div class="section-title" style="justify-content:space-between"><span>${ico("clock")} 继续观看</span><div><button class="btn ghost" id="manageHistory">管理</button><button class="btn ghost" id="clearHistory">清空</button></div></div><div class="grid" id="histGrid"></div>` : ""}
    ${likes.length ? `<div class="section-title">${ico("heart")} 我的追剧收藏（自动监测更新）</div><div class="grid" id="likeGrid"></div>` : ""}
    <div class="section-title" style="justify-content:space-between">
      <span id="homeSectionLabel">${ico("film")} ${_homeState.selectedSource ? "节点片库" : "多源聚合热映"}</span>
      <div style="display:flex;align-items:center;gap:6px">
        <button class="btn ghost" id="homeQuickProbeBtn" type="button" style="padding:3px 9px;font-size:11.5px">${ico("bolt")} 测速排优</button>
        <button class="btn ghost" id="refreshHomeVod" type="button" style="padding:3px 9px;font-size:11.5px">刷新</button>
      </div>
    </div>
    <div class="vod-filter-bar" id="homeFilterBar">
      <div class="vod-dd" id="homeSourceBar"></div>
      <div class="vod-dd" id="homeCatBar"></div>
    </div>
    <div class="grid" id="homeGrid">${renderSkeletonHtml("grid", 12, true)}</div>
    <div class="home-more-wrap hidden" id="homeMoreWrap"><button class="btn ghost" id="homeLoadMoreBtn" type="button">加载更多</button></div>`;

  if (rows.length) {
    paintGrid($("#histGrid"), rows.slice(0, 12).map((x) => {
      const prog = getProgress(NovaHistory.key(x));
      return {
        ...x,
        _fromHistory: true,
        remark: prog ? (prog.epName ? `${prog.epName} ${fmt(prog.time)}` : `第${prog.idx + 1}集 ${fmt(prog.time)}`) : x.remark,
      };
    }));
    $("#manageHistory").onclick = () => renderHistoryManager();
    $("#clearHistory").onclick = async () => {
      if (await modal("清空观看历史", "将删除全部观看历史和续播进度，收藏片单会完整保留。")) {
        if (P.vodKey) historyBlocked.add(P.vodKey);
        applyHistoryState(NovaHistory.clear(historyState(), Date.now()));
        renderHome();
      }
    };
  }
  if (likes.length) paintGrid($("#likeGrid"), likes.slice(0, 12));

  bindHomeDropdownDismiss();
  _homeState.openDropdown = "";

  const renderBars = (catsLoading = false) => {
    const sBar = $("#homeSourceBar");
    const cBar = $("#homeCatBar");
    const curSources = NovaLocal.selectActiveVodSources(getVodSources(), isAdultAllowed());
    const activeSrcObj = _homeState.selectedSource
      ? curSources.find((s) => s.id === _homeState.selectedSource) || null
      : null;
    const lbl = $("#homeSectionLabel");
    if (lbl) {
      lbl.innerHTML = `${ico("film")} ${activeSrcObj ? esc(activeSrcObj.name) : "多源聚合热映"}`;
    }

    if (sBar) {
      const srcOpen = _homeState.openDropdown === "source";
      sBar.classList.toggle("open", srcOpen);
      const activeMs = activeSrcObj && activeSrcObj.alive && activeSrcObj.latency && activeSrcObj.latency < 9000
        ? ` · ${activeSrcObj.latency}ms` : "";
      const activeSrcLabel = activeSrcObj ? `${activeSrcObj.name}${activeMs}` : "⚡ 智能多源聚合";
      sBar.innerHTML = `
        <button class="vod-dd-trigger" type="button" aria-expanded="${srcOpen ? "true" : "false"}" data-dd="source">
          <span class="vod-dd-k">片源</span>
          <span class="vod-dd-v">${esc(activeSrcLabel)}</span>
          <span class="vod-dd-meta">${curSources.length}源</span>
          <span class="vod-dd-caret">${ico("chevronDown")}</span>
        </button>
        <div class="vod-dd-panel">
          <div class="vod-dd-grid">
            <button class="vod-dd-opt ${!_homeState.selectedSource ? "active" : ""}" data-src="" type="button">
              <span class="vod-dd-opt-name">⚡ 智能多源聚合</span>
              <span class="vod-dd-opt-sub">自动优选</span>
            </button>
            ${curSources.map((s) => {
              const msTxt = s.alive && s.latency && s.latency < 9000 ? `${s.latency}ms` : "";
              return `<button class="vod-dd-opt ${_homeState.selectedSource === s.id ? "active" : ""}" data-src="${esc(s.id)}" type="button">
                <span class="vod-dd-opt-name">${esc(s.name)}</span>
                ${msTxt ? `<span class="vod-dd-opt-sub">${esc(msTxt)}</span>` : ""}
              </button>`;
            }).join("")}
          </div>
        </div>`;
      sBar.querySelector(".vod-dd-trigger").onclick = (e) => {
        e.stopPropagation();
        _homeState.openDropdown = _homeState.openDropdown === "source" ? "" : "source";
        renderBars(catsLoading);
      };
      sBar.querySelectorAll(".vod-dd-opt").forEach((b) => {
        b.onclick = (e) => {
          e.stopPropagation();
          const next = b.dataset.src || "";
          _homeState.openDropdown = "";
          if (next === _homeState.selectedSource) { renderBars(false); return; }
          saveSelectedHomeSource(next);
          _homeState.selectedTypeId = "";
          _homeState.page = 1;
          renderBars(!!next);
          if (next) ensureSingleSourceCats(next);
          loadFeed(false, false);
        };
      });
    }

    if (cBar) {
      const catOpen = _homeState.openDropdown === "cat";
      cBar.classList.toggle("open", catOpen);
      if (_homeState.selectedSource) {
        const catKey = `${_homeState.selectedSource}:${isAdultAllowed() ? 1 : 0}`;
        const nativeCats = _homeState.sourceCatsMap.get(catKey) || null;
        if (nativeCats && _homeState.selectedTypeId && !nativeCats.some((c) => c.id === _homeState.selectedTypeId)) {
          _homeState.selectedTypeId = "";
        }
        const curCatObj = nativeCats && _homeState.selectedTypeId
          ? nativeCats.find((c) => c.id === _homeState.selectedTypeId)
          : null;
        const activeCatLabel = curCatObj
          ? curCatObj.name
          : (catsLoading && !nativeCats ? "读取分类中…" : "全部最新");
        const catCountTxt = nativeCats ? `${nativeCats.length + 1}类` : "";
        cBar.innerHTML = `
          <button class="vod-dd-trigger" type="button" aria-expanded="${catOpen ? "true" : "false"}" data-dd="cat">
            <span class="vod-dd-k">分类</span>
            <span class="vod-dd-v">${esc(activeCatLabel)}</span>
            ${catCountTxt ? `<span class="vod-dd-meta">${catCountTxt}</span>` : ""}
            <span class="vod-dd-caret">${ico("chevronDown")}</span>
          </button>
          <div class="vod-dd-panel">
            ${catsLoading && !nativeCats
              ? `<div class="vod-dd-empty">正在读取该片源原生分类…</div>`
              : `<div class="vod-dd-grid">
                  <button class="vod-dd-opt ${!_homeState.selectedTypeId ? "active" : ""}" data-tid="" type="button"><span class="vod-dd-opt-name">全部最新</span></button>
                  ${(nativeCats || []).map((c) => `<button class="vod-dd-opt ${_homeState.selectedTypeId === c.id ? "active" : ""}" data-tid="${esc(c.id)}" type="button"><span class="vod-dd-opt-name">${esc(c.name)}</span></button>`).join("")}
                </div>`}
          </div>`;
        cBar.querySelector(".vod-dd-trigger").onclick = (e) => {
          e.stopPropagation();
          _homeState.openDropdown = _homeState.openDropdown === "cat" ? "" : "cat";
          renderBars(catsLoading);
        };
        cBar.querySelectorAll(".vod-dd-opt[data-tid]").forEach((b) => {
          b.onclick = (e) => {
            e.stopPropagation();
            const nextTid = b.dataset.tid || "";
            _homeState.openDropdown = "";
            if (nextTid === _homeState.selectedTypeId) { renderBars(false); return; }
            _homeState.selectedTypeId = nextTid;
            _homeState.page = 1;
            renderBars(false);
            loadFeed(false, false);
          };
        });
      } else {
        const curSec = HOME_SECTIONS.find((sec) => sec.id === _homeState.selectedSection) || HOME_SECTIONS[0];
        cBar.innerHTML = `
          <button class="vod-dd-trigger" type="button" aria-expanded="${catOpen ? "true" : "false"}" data-dd="cat">
            <span class="vod-dd-k">分类</span>
            <span class="vod-dd-v">${esc(curSec.name)}</span>
            <span class="vod-dd-meta">${HOME_SECTIONS.length}类</span>
            <span class="vod-dd-caret">${ico("chevronDown")}</span>
          </button>
          <div class="vod-dd-panel">
            <div class="vod-dd-grid">
              ${HOME_SECTIONS.map((sec) =>
                `<button class="vod-dd-opt ${_homeState.selectedSection === sec.id ? "active" : ""}" data-sec="${sec.id}" type="button"><span class="vod-dd-opt-name">${sec.name}</span></button>`
              ).join("")}
            </div>
          </div>`;
        cBar.querySelector(".vod-dd-trigger").onclick = (e) => {
          e.stopPropagation();
          _homeState.openDropdown = _homeState.openDropdown === "cat" ? "" : "cat";
          renderBars(catsLoading);
        };
        cBar.querySelectorAll(".vod-dd-opt[data-sec]").forEach((b) => {
          b.onclick = (e) => {
            e.stopPropagation();
            const next = b.dataset.sec || "all";
            _homeState.openDropdown = "";
            if (next === _homeState.selectedSection) { renderBars(false); return; }
            _homeState.selectedSection = next;
            _homeState.page = 1;
            renderBars(false);
            loadFeed(false, false);
          };
        });
      }
    }
  };

  const ensureSingleSourceCats = async (srcId, force = false) => {
    const src = NovaLocal.resolveVodSource(srcId, getVodSources());
    if (!src) return;
    const catKey = `${src.id}:${isAdultAllowed() ? 1 : 0}`;
    if (!force && _homeState.sourceCatsMap.has(catKey)) {
      renderBars(false);
      return;
    }
    try {
      const cats = await NovaLocal.fetchVodSourceCategories(src, {
        allowAdult: isAdultAllowed(),
        timeoutMs: Math.max(6500, getVodTimeoutMs()),
        forceRefresh: force,
      });
      _homeState.sourceCatsMap.set(catKey, cats || []);
    } catch {}
    if (mine === viewRequest && _homeState.selectedSource === srcId) {
      renderBars(false);
    }
  };

  const syncMoreBtn = () => {
    const wrap = $("#homeMoreWrap");
    const btn = $("#homeLoadMoreBtn");
    if (!wrap || !btn) return;
    if (!_homeState.hasMore) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    btn.disabled = _homeState.loadingMore;
    btn.textContent = _homeState.loadingMore ? "正在加载下一页…" : `加载更多（第 ${_homeState.page + 1} 页）`;
  };

  const loadFeed = async (force = false, append = false) => {
    const reqId = ++_homeState.reqId;
    const grid = $("#homeGrid");
    if (!grid) return;
    if (!append) {
      grid.innerHTML = renderSkeletonHtml("grid", 12, true);
    } else {
      _homeState.loadingMore = true;
      syncMoreBtn();
    }
    const refBtn = $("#refreshHomeVod");
    if (refBtn && force) { refBtn.disabled = true; refBtn.textContent = "刷新中…"; }
    try {
      const res = await NovaLocal.fetchVodHomeFeed({
        sources: getVodSources(),
        sourceId: _homeState.selectedSource || "all",
        section: _homeState.selectedSection,
        typeId: _homeState.selectedSource ? _homeState.selectedTypeId : "",
        page: _homeState.page,
        allowAdult: isAdultAllowed(),
        timeoutMs: Math.max(6500, getVodTimeoutMs()),
        forceRefresh: force,
      });
      if (mine !== viewRequest || reqId !== _homeState.reqId || !$("#homeGrid")) return;
      if (_homeState.selectedSource && res.resolvedTypeId && res.resolvedTypeId !== _homeState.selectedTypeId) {
        _homeState.selectedTypeId = res.resolvedTypeId;
        const catKey = `${_homeState.selectedSource}:${isAdultAllowed() ? 1 : 0}`;
        const existingCats = _homeState.sourceCatsMap.get(catKey);
        if ((!existingCats || !existingCats.length) && res.resolvedTypeName) {
          _homeState.sourceCatsMap.set(catKey, [{ id: res.resolvedTypeId, name: res.resolvedTypeName, section: "other" }]);
        }
        renderBars(false);
      }
      _homeState.hasMore = !!res.hasMore;
      if (append) {
        _homeState.items = _homeState.items.concat(res.items || []);
        appendGridItems($("#homeGrid"), res.items || []);
      } else {
        _homeState.items = res.items || [];
        if (_homeState.items.length) {
          paintGrid($("#homeGrid"), _homeState.items);
        } else {
          const emptyMsg = res.sourceOkCount > 0
            ? "该分类下暂无片单，可点击上方其他分类或切回「全部最新」"
            : "当前片源连接超时或暂无响应，可切换上方其他片源节点";
          $("#homeGrid").innerHTML = `<div class="empty" style="grid-column:1/-1">${emptyMsg}<br><div style="display:flex;gap:8px;justify-content:center;margin-top:12px;flex-wrap:wrap"><button class="btn ghost" id="homeEmptyResetBtn" type="button">看全部最新</button><button class="btn primary" id="homeEmptyImportBtn" type="button">${ico("bolt")} 万能导源中心</button></div></div>`;
          $("#homeEmptyResetBtn")?.addEventListener("click", () => {
            _homeState.selectedTypeId = "";
            _homeState.selectedSection = "all";
            _homeState.page = 1;
            renderBars(false);
            loadFeed(true, false);
          });
          $("#homeEmptyImportBtn")?.addEventListener("click", () => openSmartImporterModal());
        }
      }
    } catch (e) {
      if (!append && $("#homeGrid")) {
        $("#homeGrid").innerHTML = `<div class="empty" style="grid-column:1/-1">片源连接较慢：${esc(e.message || "超时")}<br><button class="btn ghost" id="homeRetryBtn" style="margin-top:10px" type="button">重试加载</button></div>`;
        $("#homeRetryBtn")?.addEventListener("click", () => loadFeed(true, false));
      }
    } finally {
      _homeState.loadingMore = false;
      syncMoreBtn();
      const b = $("#refreshHomeVod");
      if (b) { b.disabled = false; b.textContent = "刷新"; }
    }
  };

  renderBars(!!_homeState.selectedSource);
  if (_homeState.selectedSource) ensureSingleSourceCats(_homeState.selectedSource, false);
  loadFeed(false, false);

  $("#refreshHomeVod")?.addEventListener("click", () => {
    _homeState.page = 1;
    if (_homeState.selectedSource) ensureSingleSourceCats(_homeState.selectedSource, true);
    loadFeed(true, false);
  });
  $("#homeLoadMoreBtn")?.addEventListener("click", () => {
    if (_homeState.loadingMore || !_homeState.hasMore) return;
    _homeState.page += 1;
    loadFeed(false, true);
  });
  $("#homeQuickProbeBtn")?.addEventListener("click", async () => {
    await runQuickSourceProbeAndClean(false);
    if (currentRoute === "home") renderHome();
  });
}

function renderHistoryManager(_fromBack = false) {
  if (!_fromBack) pushView(() => renderHistoryManager(true));
  ++viewRequest;
  const rows = NovaHistory.merge({}, historyState()).history;
  $("#view").innerHTML = backBar("观看历史") + '<div class="group" id="historyRows"></div>';
  const host = $("#historyRows");
  if (!rows.length) host.innerHTML = '<div class="empty">暂无观看记录</div>';
  rows.forEach((item) => {
    const el = document.createElement("div");
    el.className = "row";
    el.innerHTML = `<div class="r-main"><div class="r-title">${esc(item.name)}</div><div class="r-sub">${esc(item.remark || "")}</div></div><button class="btn ghost danger" aria-label="删除观看记录">删除</button>`;
    el.querySelector("button").onclick = () => {
      const k = NovaHistory.key(item);
      historyBlocked.add(k);
      applyHistoryState(NovaHistory.remove(historyState(), k, Date.now()));
      renderHistoryManager(true);
    };
    host.appendChild(el);
  });
}

/* ============ 9. 长片名季数醒目角标卡片 + 搜索完整列表双视图 ============ */
function renderVodCardHtml(v) {
  const badge = v.seasonBadge || NovaImporter.extractSeasonBadge(v.name) || "";
  const routeCnt = Array.isArray(v.routes) ? v.routes.length : 1;
  const subParts = [v.year, v.typeName, routeCnt > 1 ? `${routeCnt}源可用` : (v.srcName || "")].filter(Boolean);
  return `
    <div class="card" data-pic="${esc(v.pic || "")}" data-name="${esc(v.name)}" title="${esc(v.name)}">
      ${badge ? `<span class="season-badge">${esc(badge)}</span>` : ""}
      ${v.pic ? `<img class="poster" loading="lazy" src="${esc(v.pic)}" onerror="_imgPh(this,'film','poster-ph')">` : `<div class="poster-ph">${ico("film")}</div>`}
      ${v.remark ? `<span class="tag">${esc(v.remark)}</span>` : ""}
      <div class="name">${esc(v.name)}</div>
      ${subParts.length ? `<div class="sub">${esc(subParts.join(" · "))}</div>` : ""}
    </div>`;
}

function renderVodListItemHtml(v) {
  const badge = v.seasonBadge || NovaImporter.extractSeasonBadge(v.name) || "";
  const routes = Array.isArray(v.routes) && v.routes.length ? v.routes : [{ srcName: v.srcName || "" }];
  const srcNames = [...new Set(routes.map((r) => r.srcName).filter(Boolean))];
  const srcText = srcNames.length
    ? `命中 ${routes.length} 路片源：${srcNames.slice(0, 5).join(" / ")}${srcNames.length > 5 ? " 等" : ""}`
    : `共 ${routes.length} 条播放源`;
  const metaParts = [v.year, v.area, v.typeName].filter(Boolean).join(" · ");
  return `
    <div class="vod-list-item">
      <div class="vod-list-poster-wrap">
        ${v.pic ? `<img loading="lazy" src="${esc(v.pic)}" onerror="_imgPh(this,'film','poster-ph')">` : `<div class="poster-ph" style="height:100%">${ico("film")}</div>`}
      </div>
      <div class="vod-list-body">
        <div class="vod-list-title">${esc(v.name)}</div>
        <div class="vod-list-badges">
          ${badge ? `<span class="vod-pill-season">${esc(badge)}</span>` : ""}
          ${v.remark ? `<span class="vod-pill-remark">${esc(v.remark)}</span>` : ""}
          ${metaParts ? `<span class="vod-pill-meta">${esc(metaParts)}</span>` : ""}
        </div>
        <div class="vod-list-sources">${esc(srcText)}</div>
      </div>
    </div>`;
}

function paintGrid(el, items) {
  if (!el) return;
  el.innerHTML = items.map(renderVodCardHtml).join("");
  el.querySelectorAll(".card").forEach((c, i) => {
    c.onclick = () => openDetail(items[i]);
  });
  applyStagger(el);
}

function paintVodList(el, items) {
  if (!el) return;
  el.innerHTML = items.map(renderVodListItemHtml).join("");
  el.querySelectorAll(".vod-list-item").forEach((row, i) => {
    row.onclick = () => openDetail(items[i]);
  });
  applyStagger(el);
}

function appendGridItems(el, items) {
  if (!el || !items || !items.length) return;
  const startIdx = el.querySelectorAll(".card").length;
  el.insertAdjacentHTML("beforeend", items.map(renderVodCardHtml).join(""));
  const cards = el.querySelectorAll(".card");
  items.forEach((item, offset) => {
    const card = cards[startIdx + offset];
    if (card) card.onclick = () => openDetail(item);
  });
}

function renderPagedEpisodes(container, eps, activeIdx, onSelect, stateObj, showTitle = true) {
  if (!container) return;
  if (!eps || !eps.length) { container.innerHTML = ""; return; }
  const st = stateObj || { page: null, reversed: false };
  const pageSize = 20;
  const total = eps.length;
  const order = eps.map((_, idx) => idx);
  if (st.reversed) order.reverse();

  const totalPages = Math.ceil(total / pageSize);
  let curPos = activeIdx >= 0 ? order.indexOf(activeIdx) : 0;
  if (curPos < 0) curPos = 0;
  if (st.page == null || st.page < 0 || st.page >= totalPages) {
    st.page = Math.floor(curPos / pageSize);
  }
  const start = st.page * pageSize;
  const slice = order.slice(start, start + pageSize);

  const rangesHtml = totalPages > 1 ? `<div class="ep-range-bar">${Array.from({ length: totalPages }, (_, p) => {
    const sIdx = p * pageSize, eIdx = Math.min(total - 1, (p + 1) * pageSize - 1);
    const label = st.reversed ? `${order[sIdx] + 1}-${order[eIdx] + 1}` : `${sIdx + 1}-${eIdx + 1}`;
    return `<button class="m-chip ${p === st.page ? "active" : ""}" data-epage="${p}" type="button">${label}</button>`;
  }).join("")}</div>` : "";

  const headHtml = (showTitle || total > 10) ? `
    <div class="ep-head-bar">
      <div class="section-title" style="margin:0">选集 (${total})</div>
      <button class="btn ghost ep-rev-btn" style="padding:4px 10px;font-size:12px" type="button">${ico("sort")} ${st.reversed ? "倒序" : "正序"}</button>
    </div>` : "";

  container.innerHTML = `${headHtml}${rangesHtml}<div class="ep-wrap">${slice.map((origIdx) => `<div class="ep ${origIdx === activeIdx ? "active" : ""}" data-i="${origIdx}">${esc(eps[origIdx].name)}</div>`).join("")}</div>`;

  container.querySelector(".ep-rev-btn")?.addEventListener("click", () => {
    st.reversed = !st.reversed;
    st.page = 0;
    renderPagedEpisodes(container, eps, activeIdx, onSelect, st, showTitle);
  });
  container.querySelectorAll("[data-epage]").forEach((btn) => {
    btn.onclick = () => {
      st.page = +btn.dataset.epage;
      renderPagedEpisodes(container, eps, activeIdx, onSelect, st, showTitle);
    };
  });
  container.querySelectorAll(".ep").forEach((el) => {
    el.onclick = () => onSelect(+el.dataset.i);
  });
}

/* ============ 10. 纯本地多源影片详情与线路秒切 ============ */
async function openDetail(v, _fromBack) {
  if (!_fromBack) pushView(() => openDetail(v, true));
  const mine = ++viewRequest;
  if (!v || !v.id) return toast("该记录缺少影片 ID，请重新搜索");
  $("#view").innerHTML = backBar(v.name || "影片详情") + renderSearchLoadingHtml(v.name || "", "正在直连片源获取高清线路与分集…");
  try {
    const routesList = Array.isArray(v.routes) && v.routes.length ? v.routes : [{ srcId: v.srcId, id: v.id }];
    let detail = null;
    let lastErr = null;
    for (const rt of routesList.slice(0, 4)) {
      try {
        detail = await NovaLocal.fetchVodDetail(rt.srcId || v.srcId, rt.id || v.id, getVodSources(), routesList);
        if (detail && detail.groups && detail.groups.length) break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (mine !== viewRequest) return;
    if (!detail || !detail.groups || !detail.groups.length) {
      throw lastErr || new Error("当前片源暂无可播放的 m3u8 / mp4 视频流");
    }

    const vodKey = NovaHistory.key(v);
    const saved = getProgress(vodKey);
    let activeGroupIdx = resolveSavedGroupIdx(detail.groups, saved);
    const getCurEps = () => detail.groups[activeGroupIdx]?.episodes || [];
    const likedList = get(K.LIKE, []);
    const likedIdx = likedList.findIndex((x) => NovaHistory.key(x) === vodKey);
    let isLiked = likedIdx >= 0;

    if (isLiked && detail.episodeCount > 0) {
      likedList[likedIdx] = { ...likedList[likedIdx], episodeCount: detail.episodeCount, remark: detail.remark || likedList[likedIdx].remark };
      set(K.LIKE, likedList);
    }

    const badge = detail.seasonBadge || "";
    const metaLine = [detail.year, detail.area, detail.lang, detail.typeName].filter(Boolean).join(" · ");

    $("#view").innerHTML = `
      ${backBar(detail.name)}
      <div class="form">
        <div style="display:flex;gap:12px">
          ${detail.pic ? `<img src="${esc(detail.pic)}" style="width:96px;aspect-ratio:3/4.2;object-fit:cover;border-radius:10px;flex-shrink:0" onerror="this.style.display='none'">` : ""}
          <div style="min-width:0;flex:1">
            <div style="font-size:16px;font-weight:700;line-height:1.4;word-break:break-word">${esc(detail.name)}</div>
            <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px">
              ${badge ? `<span class="vod-pill-season">${esc(badge)}</span>` : ""}
              ${detail.remark ? `<span class="vod-pill-remark">${esc(detail.remark)}</span>` : ""}
            </div>
            <div class="hint" style="margin-top:6px">${esc(metaLine)}</div>
            ${detail.actor ? `<div class="hint" style="margin-top:4px">主演：${esc(detail.actor.slice(0, 60))}</div>` : ""}
          </div>
        </div>
        <div class="hint" style="margin-top:10px;line-height:1.6">${esc(detail.desc.slice(0, 260))}</div>
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="btn primary" id="btnPlay0">${ico("play")} 立即播放</button>
          <button class="btn ghost" id="btnLike">${ico(isLiked ? "heartFill" : "heart")} ${isLiked ? "追剧收藏中" : "收藏追更"}</button>
          <button class="btn ghost" id="btnVodDetailDownload">${ico("download")} 下载</button>
        </div>
      </div>
      ${detail.groups.length > 1 ? `<div class="section-title" style="margin-top:12px">播放线路 (${detail.groups.length})</div><div class="vod-source-bar" id="detailGroupBar"></div>` : ""}
      <div id="eps" style="margin-top:12px"></div>`;

    const epPageState = { page: null, reversed: false };

    const startPlay = (idx, time = 0) => {
      const eps = getCurEps();
      if (!eps[idx]) return toast("暂无可用播放剧集");
      const curGrp = detail.groups[activeGroupIdx] || null;
      const backupGroups = detail.groups.filter((_, gi) => gi !== activeGroupIdx);
      const managedCtx = {
        item: { name: detail.name, year: detail.year, typeName: detail.typeName, pic: detail.pic },
        allGroups: detail.groups.slice(),
        activeGroupIdx,
        routes: routesList.slice(),
        backupGroups: backupGroups.slice(),
        attempts: 0,
        tried: new Set([detail.srcId + ":" + detail.id]),
      };
      play(detail.name + " · " + eps[idx].name, eps[idx].url, eps, idx, vodKey, time, false, managedCtx);
      historyBlocked.delete(vodKey);
      addHistory({
        ...v,
        id: detail.id,
        srcId: detail.srcId,
        srcName: detail.srcName,
        name: detail.name,
        pic: detail.pic,
        remark: detail.remark,
        seasonBadge: badge,
        routes: routesList,
      });
      P.historyVersion = {
        deleted_at: get("history_deleted", {})[vodKey] || 0,
        cleared_at: get("history_cleared_at", 0),
      };
      // 立即记忆所选播放线路与分集/语种版本，避免回放时退回默认线路或另一语种
      saveProgress(vodKey, idx, time || 0, false, {
        groupIdx: activeGroupIdx,
        groupName: curGrp?.name || "",
        epName: eps[idx].name || "",
        forceMeta: true,
      });
    };

    const renderGroupBarAndEps = () => {
      const gBar = $("#detailGroupBar");
      if (gBar) {
        gBar.innerHTML = detail.groups.map((g, gi) =>
          `<button class="m-chip ${gi === activeGroupIdx ? "active" : ""}" data-gi="${gi}" type="button">${esc(g.name)} (${g.episodes.length})</button>`
        ).join("");
        gBar.querySelectorAll(".m-chip").forEach((btn) => {
          btn.onclick = () => {
            activeGroupIdx = Number(btn.dataset.gi) || 0;
            epPageState.page = null;
            renderGroupBarAndEps();
          };
        });
      }
      const eps = getCurEps();
      const matchedSavedIdx = resolveSavedEpisodeIdx(eps, saved, activeGroupIdx, detail.groups[activeGroupIdx]?.name);
      renderPagedEpisodes($("#eps"), eps, matchedSavedIdx, (i) => startPlay(i), epPageState, true);
    };

    renderGroupBarAndEps();

    $("#btnPlay0").onclick = () => {
      const eps = getCurEps();
      const targetIdx = resolveSavedEpisodeIdx(eps, saved, activeGroupIdx, detail.groups[activeGroupIdx]?.name);
      startPlay(targetIdx >= 0 ? targetIdx : 0, saved?.time || 0);
    };
    $("#btnVodDetailDownload")?.addEventListener("click", () => {
      const eps = getCurEps();
      const matchedIdx = resolveSavedEpisodeIdx(eps, saved, activeGroupIdx, detail.groups[activeGroupIdx]?.name);
      const targetIdx = matchedIdx >= 0 ? matchedIdx : 0;
      const ep = eps[targetIdx];
      if (!ep) return toast("暂无可下载的剧集");
      downloadVodEpisode(detail.name, ep.name, ep.url);
    });
    $("#btnLike").onclick = () => {
      const list = get(K.LIKE, []);
      const i = list.findIndex((x) => NovaHistory.key(x) === vodKey);
      if (i < 0) {
        list.unshift({
          ...v,
          id: detail.id,
          srcId: detail.srcId,
          srcName: detail.srcName,
          name: detail.name,
          pic: detail.pic,
          remark: detail.remark,
          seasonBadge: badge,
          episodeCount: detail.episodeCount,
          routes: routesList,
        });
        isLiked = true;
        toast("已加入追剧收藏，更新新集时将自动在手机通知栏提醒");
      } else {
        list.splice(i, 1);
        isLiked = false;
        toast("已取消追剧收藏");
      }
      set(K.LIKE, list);
      $("#btnLike").innerHTML = ico(isLiked ? "heartFill" : "heart") + (isLiked ? " 追剧收藏中" : " 收藏追更");
    };
    if (v._fromHistory && getCurEps().length) $("#btnPlay0").click();
  } catch (e) {
    if (mine === viewRequest) {
      $("#view").innerHTML = backBar(v.name || "影片详情") + `<div class="empty">${esc(e.message || "加载失败")}<br><button class="btn ghost" id="detailSearchAgainBtn" style="margin-top:10px" type="button">全网重新搜索此片</button></div>`;
      $("#detailSearchAgainBtn")?.addEventListener("click", () => doSearch(v.name || ""));
    }
  }
}

function addHistory(item) {
  const state = historyState();
  const k = NovaHistory.key(item);
  const row = { ...item, at: Date.now(), deleted_at: state.history_deleted[k] || 0, cleared_at: state.history_cleared_at || 0 };
  state.history = [row, ...state.history.filter((x) => NovaHistory.key(x) !== k)].slice(0, 100);
  applyHistoryState(NovaHistory.merge({}, state));
}

/** 提取分集或线路名称中的语种标签（用于普通话/国语/粤语/英语等多版本影片的精准匹配） */
function detectVodLangTag(text) {
  const s = String(text || "").toLowerCase();
  if (!s) return "";
  if (/普通话|国语|國語|中文|中字国|mandarin/.test(s)) return "mandarin";
  if (/粤语|粵語|港版|cantonese/.test(s)) return "cantonese";
  if (/台语|閩南|闽南|台配/.test(s)) return "taiwanese";
  if (/日语|日語|日配/.test(s)) return "japanese";
  if (/韩语|韓語|韩配/.test(s)) return "korean";
  if (/英语|英語|原声|原音|english/.test(s)) return "english";
  return "";
}

/** 在指定分集列表中按名称与语种精准匹配目标分集索引 */
function matchEpisodeIndex(eps, wantName, fallbackIdx = -1) {
  if (!Array.isArray(eps) || !eps.length) return -1;
  const target = String(wantName || "").trim();
  if (target) {
    const exact = eps.findIndex((e) => String(e?.name || "").trim() === target);
    if (exact >= 0) return exact;
    const norm = (s) => String(s || "").toLowerCase().replace(/[\s·\-_().（）【】\[\]]+/g, "");
    const tn = norm(target);
    const fuzzy = eps.findIndex((e) => norm(e?.name) === tn);
    if (fuzzy >= 0) return fuzzy;
    const wantLang = detectVodLangTag(target);
    if (wantLang) {
      const langIdx = eps.findIndex((e) => detectVodLangTag(e?.name) === wantLang);
      if (langIdx >= 0) return langIdx;
    }
  }
  if (typeof fallbackIdx === "number" && fallbackIdx >= 0 && fallbackIdx < eps.length) {
    return fallbackIdx;
  }
  return -1;
}

/** 根据已保存进度恢复上次选择的播放线路索引（防止普通话/粤语等不同线路在回放时重置回线路 0） */
function resolveSavedGroupIdx(groups, saved) {
  if (!Array.isArray(groups) || !groups.length || !saved) return 0;
  if (saved.groupName) {
    const byName = groups.findIndex((g) => String(g?.name || "").trim() === String(saved.groupName).trim());
    if (byName >= 0) return byName;
  }
  if (Number.isInteger(saved.groupIdx) && saved.groupIdx >= 0 && saved.groupIdx < groups.length) {
    // 若同时记录了分集名，核验该线路确实包含对应分集或同语种分集
    if (!saved.epName || matchEpisodeIndex(groups[saved.groupIdx]?.episodes || [], saved.epName, -1) >= 0) {
      return saved.groupIdx;
    }
  }
  if (saved.epName) {
    const byEp = groups.findIndex((g) => matchEpisodeIndex(g?.episodes || [], saved.epName, -1) >= 0);
    if (byEp >= 0) return byEp;
  }
  return 0;
}

/** 根据已保存进度恢复上次播放的分集索引（优先按分集名称与语种匹配） */
function resolveSavedEpisodeIdx(eps, saved, curGroupIdx = 0, curGroupName = "") {
  if (!Array.isArray(eps) || !eps.length || !saved) return -1;
  const byName = matchEpisodeIndex(eps, saved.epName, -1);
  if (byName >= 0) return byName;
  const sameGroup = (!saved.groupName || String(saved.groupName).trim() === String(curGroupName || "").trim())
    && (!Number.isInteger(saved.groupIdx) || saved.groupIdx === curGroupIdx);
  if (sameGroup && Number.isInteger(saved.idx) && saved.idx >= 0 && saved.idx < eps.length) {
    return saved.idx;
  }
  if (Number.isInteger(saved.idx) && saved.idx >= 0 && saved.idx < eps.length) {
    return saved.idx;
  }
  return -1;
}

function saveProgress(vodKey, idx, time, immediate = false, extra = null) {
  const forceMeta = !!(extra && extra.forceMeta);
  if (!vodKey || historyBlocked.has(vodKey)) return;
  if (!forceMeta && (!time || time < 1)) return;
  const src = isAppClient() ? "app" : "web";
  const p = get("progress", {});
  const prev = p[vodKey] || {};
  const isCurrent = typeof P !== "undefined" && P.vodKey === vodKey;
  const activeGrpIdx = extra && Number.isInteger(extra.groupIdx)
    ? extra.groupIdx
    : (isCurrent && P.managed && Number.isInteger(P.managed.activeGroupIdx)
      ? P.managed.activeGroupIdx
      : (Number.isInteger(prev.groupIdx) ? prev.groupIdx : 0));
  const activeGrpName = (extra && typeof extra.groupName === "string")
    ? extra.groupName
    : (isCurrent && P.managed && Array.isArray(P.managed.allGroups) && P.managed.allGroups[activeGrpIdx]?.name
      ? P.managed.allGroups[activeGrpIdx].name
      : (prev.groupName || ""));
  const epName = (extra && typeof extra.epName === "string")
    ? extra.epName
    : (isCurrent && Array.isArray(P.eps) && P.eps[idx]?.name
      ? P.eps[idx].name
      : (prev.idx === idx ? (prev.epName || "") : ""));
  const nextTime = Math.max(0, Math.floor(Number(time) || 0));
  p[vodKey] = {
    idx,
    time: nextTime,
    groupIdx: activeGrpIdx,
    groupName: activeGrpName,
    epName,
    at: Date.now(),
    src,
    ...(isCurrent ? P.historyVersion || {} : {}),
  };
  set("progress", p);
  if (immediate) scheduleWebdavAutoSync();
}
function getProgress(vodKey) {
  return vodKey ? (get("progress", {})[vodKey] || null) : null;
}

/* ============ 11. 多源流式影视搜索（支持「海报网格 / 完整列表」一键切换） ============ */
const VOD_CATS = ["全部", "电视剧", "电影", "动漫", "综艺", "短剧", "其他"];
function classifyVodItem(typeName, remark, name) {
  const sec = NovaLocal.classifyVodSection(typeName, name);
  if (sec === "tv") return "电视剧";
  if (sec === "movie") return "电影";
  if (sec === "anime") return "动漫";
  if (sec === "variety") return "综艺";
  if (sec === "short") return "短剧";
  const r = String(remark || "");
  if (/全\d+集|更新至|第\s*\d+\s*集/.test(r)) return "电视剧";
  return "其他";
}

function renderSearchResults(q, isStreaming = false) {
  const entry = _searchCache.get(q);
  if (!entry || !entry.results.length) {
    if (!isStreaming) {
      $("#view").innerHTML = `${backBar("搜索：" + q)}<div class="empty">未检索到「${esc(q)}」<br>可在导源中心一键同步更多精选片源</div>`;
    }
    return;
  }
  const { results } = entry;
  const counts = {};
  results.forEach((item) => {
    const c = classifyVodItem(item.typeName, item.remark, item.name);
    counts[c] = (counts[c] || 0) + 1;
  });
  const activeCat = entry.activeCat && (entry.activeCat === "全部" || counts[entry.activeCat]) ? entry.activeCat : "全部";
  entry.activeCat = activeCat;
  const shown = activeCat === "全部" ? results : results.filter((x) => classifyVodItem(x.typeName, x.remark, x.name) === activeCat);
  const viewMode = getSearchViewMode();

  const catsHtml = VOD_CATS.filter((c) => c === "全部" || counts[c] > 0).map((c) => {
    const cnt = c === "全部" ? results.length : counts[c];
    return `<button class="m-chip ${activeCat === c ? "active" : ""}" data-vcat="${c}" type="button">${c} (${cnt})</button>`;
  }).join("");

  const streamHint = isStreaming ? " · 仍在检索更多片源…" : "";
  $("#view").innerHTML = `
    ${backBar(`检索结果 (${shown.length}${streamHint})`)}
    <div class="search-toolbar">
      <div class="vod-cat-bar" id="vodCatBar">${catsHtml}</div>
      <div class="view-mode-switch" role="group" aria-label="视图切换">
        <button type="button" class="view-mode-btn ${viewMode === "grid" ? "active" : ""}" data-vmode="grid">海报</button>
        <button type="button" class="view-mode-btn ${viewMode === "list" ? "active" : ""}" data-vmode="list">完整列表</button>
      </div>
    </div>
    <div class="${viewMode === "list" ? "vod-list" : "grid"}" id="sGrid"></div>`;

  if (viewMode === "list") paintVodList($("#sGrid"), shown);
  else paintGrid($("#sGrid"), shown);

  $("#vodCatBar")?.querySelectorAll(".m-chip").forEach((btn) => {
    btn.onclick = () => {
      entry.activeCat = btn.dataset.vcat || "全部";
      renderSearchResults(q, false);
    };
  });
  $("#view").querySelectorAll("[data-vmode]").forEach((btn) => {
    btn.onclick = () => {
      setSearchViewMode(btn.dataset.vmode);
      renderSearchResults(q, false);
    };
  });
}

async function doSearch(q, _fromBack) {
  if (!_fromBack) pushView(() => doSearch(q, true));
  cancelActiveSearch(true);
  const mine = ++viewRequest;
  if (_fromBack && _searchCache.has(q) && Date.now() - _searchCache.get(q).ts < 180000) {
    setSearchLoading(false);
    renderSearchResults(q, false);
    return;
  }
  const ac = new AbortController();
  _searchAbort = ac;
  setSearchLoading(true);
  $("#view").innerHTML = backBar("搜索：" + q) + renderSearchLoadingHtml(q, "正在多源并发检索（自动提取季数与聚合多线路）…");

  let lastPaintAt = 0;
  try {
    const finalResults = await NovaLocal.searchVodMulti(q, {
      sources: getVodSources(),
      allowAdult: isAdultAllowed(),
      concurrency: getVodConcurrency(),
      timeoutMs: getVodTimeoutMs(),
      signal: ac.signal,
      onPartial: (partialList, fromCache) => {
        if (mine !== viewRequest || ac.signal.aborted) return;
        const now = Date.now();
        if (!fromCache && now - lastPaintAt < 260) return;
        lastPaintAt = now;
        _searchCache.set(q, { ts: now, results: partialList, activeCat: _searchCache.get(q)?.activeCat || "全部" });
        renderSearchResults(q, !fromCache);
      },
    });
    if (mine !== viewRequest || ac.signal.aborted) return;
    if (_searchCache.size >= 25) _searchCache.delete(_searchCache.keys().next().value);
    _searchCache.set(q, { ts: Date.now(), results: finalResults, activeCat: _searchCache.get(q)?.activeCat || "全部" });
    renderSearchResults(q, false);
  } catch (e) {
    if (mine === viewRequest) $("#view").innerHTML = backBar("搜索：" + q) + `<div class="empty">${esc(e.message || "搜索失败")}</div>`;
  } finally {
    if (_searchAbort === ac) _searchAbort = null;
    if (mine === viewRequest) setSearchLoading(false);
  }
}

/* ============ 视频播放器 ============ */
const P = {
  hls: null,
  flv: null,
  eps: [],
  idx: 0,
  title: "",
  vodKey: "",
  isLive: false,
  _epState: null,
  _net: { bps: 0, visible: false, stallTimer: null, lastProgressTime: -1, fragLoadedMap: new Map() },
};

/** 格式化视频实时下载速率（供缓冲加载层与测试复用） */
function formatNetSpeed(bytesPerSec) {
  const bps = Number(bytesPerSec) || 0;
  if (!isFinite(bps) || bps <= 0) return "测速中…";
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1048576) return `${Math.round(bps / 1024)} KB/s`;
  return `${(bps / 1048576).toFixed(2)} MB/s`;
}
if (typeof window !== "undefined") window.__nhFormatSpeed = formatNetSpeed;

function resolveDisplaySpeedText() {
  let bps = P._net.bps || 0;
  if (bps <= 0 && P.hls && P.hls.bandwidthEstimate > 0) {
    bps = P.hls.bandwidthEstimate / 8;
  }
  if (bps > 0) return "当前网速：" + formatNetSpeed(bps);
  if (typeof navigator !== "undefined" && navigator.connection && navigator.connection.downlink > 0) {
    return `网络估计：${(navigator.connection.downlink * 0.125).toFixed(1)} MB/s`;
  }
  return "当前网速：测速中…";
}

function showPlayerLoading(label = "正在缓冲…") {
  const el = $("#playerLoading");
  if (!el) return;
  const txt = $("#playerLoadingText");
  const spd = $("#playerLoadingSpeed");
  const swBtn = $("#btnLoadingSwitchRoute");
  if (txt) txt.textContent = label || "正在缓冲…";
  if (spd) spd.textContent = resolveDisplaySpeedText();
  el.classList.remove("hidden");
  P._net.visible = true;
  if (swBtn) swBtn.classList.add("hidden");
  clearTimeout(P._net.stallTimer);
  if (!P.isLive) {
    P._net.stallTimer = setTimeout(() => {
      if (P._net.visible && !$("#playerLayer")?.classList.contains("hidden")) {
        $("#btnLoadingSwitchRoute")?.classList.remove("hidden");
      }
    }, 4000);
  }
}

function updatePlayerLoadingSpeed(bps) {
  if (!isFinite(bps) || bps <= 0) return;
  P._net.bps = P._net.bps > 0 ? (P._net.bps * 0.45 + bps * 0.55) : bps;
  if (P._net.visible) {
    const spd = $("#playerLoadingSpeed");
    if (spd) spd.textContent = "当前网速：" + formatNetSpeed(P._net.bps);
  }
}

function hidePlayerLoading() {
  clearTimeout(P._net.stallTimer);
  P._net.stallTimer = null;
  P._net.visible = false;
  $("#playerLoading")?.classList.add("hidden");
  $("#btnLoadingSwitchRoute")?.classList.add("hidden");
}
function getSkipCfg(vodKey) {
  if (!vodKey) return null;
  const map = get("skip_cfg", {});
  const cfg = map && typeof map === "object" ? map[vodKey] : null;
  if (!cfg || typeof cfg !== "object") return null;
  return {
    intro: Math.max(0, Math.min(600, Math.floor(Number(cfg.intro) || 0))),
    outro: Math.max(0, Math.min(600, Math.floor(Number(cfg.outro) || 0))),
    enabled: cfg.enabled !== false,
  };
}
function saveSkipCfg(vodKey, cfg) {
  if (!vodKey) return;
  const map = { ...(get("skip_cfg", {}) || {}) };
  const intro = Math.max(0, Math.min(600, Math.floor(Number(cfg?.intro) || 0)));
  const outro = Math.max(0, Math.min(600, Math.floor(Number(cfg?.outro) || 0)));
  const enabled = !!cfg?.enabled && (intro > 0 || outro > 0);
  if (!intro && !outro) delete map[vodKey];
  else map[vodKey] = { intro, outro, enabled };
  set("skip_cfg", map);
  syncVodToolButtons();
}
async function openSkipCfgModal() {
  if (P.isLive || !P.vodKey) return toast("当前视频不支持片头片尾设置");
  const cur = getSkipCfg(P.vodKey) || { intro: 0, outro: 0, enabled: true };
  const curSec = Math.floor($("#video")?.currentTime || 0);
  const okPromise = modal("跳过片头 / 片尾（本剧记忆）", `
    <div class="form" style="margin:0;border:none;padding:0">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-bottom:8px">
        <input id="skipEnabledIn" type="checkbox" style="width:auto" ${(cur.enabled || (!cur.intro && !cur.outro)) ? "checked" : ""}>
        <span>启用本剧自动跳过片头 / 片尾</span>
      </label>
      <div class="skip-cfg-grid">
        <div class="skip-cfg-col">
          <label>跳过片头（秒）</label>
          <input id="skipIntroIn" type="number" min="0" max="600" inputmode="numeric" value="${cur.intro}">
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            <button type="button" class="m-chip" data-skip-intro="${curSec}">设为当前 (${fmt(curSec)})</button>
            <button type="button" class="m-chip" data-skip-intro="90">90s</button>
            <button type="button" class="m-chip" data-skip-intro="120">120s</button>
            <button type="button" class="m-chip" data-skip-intro="0">清空</button>
          </div>
        </div>
        <div class="skip-cfg-col">
          <label>提前跳过片尾（秒，连播下一集）</label>
          <input id="skipOutroIn" type="number" min="0" max="600" inputmode="numeric" value="${cur.outro}">
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            <button type="button" class="m-chip" data-skip-outro="60">60s</button>
            <button type="button" class="m-chip" data-skip-outro="90">90s</button>
            <button type="button" class="m-chip" data-skip-outro="120">120s</button>
            <button type="button" class="m-chip" data-skip-outro="0">清空</button>
          </div>
        </div>
      </div>
      <div class="hint skip-cfg-hint">设置按剧集记忆并随账号云端同步；续播历史进度时不会覆盖你的历史断点。</div>
    </div>`);
  setTimeout(() => {
    const autoEnable = (val) => {
      const chk = $("#skipEnabledIn");
      if (chk && Number(val) > 0) chk.checked = true;
    };
    document.querySelectorAll("[data-skip-intro]").forEach((b) => {
      b.onclick = () => {
        const el = $("#skipIntroIn");
        if (el) el.value = b.dataset.skipIntro;
        autoEnable(b.dataset.skipIntro);
      };
    });
    document.querySelectorAll("[data-skip-outro]").forEach((b) => {
      b.onclick = () => {
        const el = $("#skipOutroIn");
        if (el) el.value = b.dataset.skipOutro;
        autoEnable(b.dataset.skipOutro);
      };
    });
    ["#skipIntroIn", "#skipOutroIn"].forEach((sel) => {
      $(sel)?.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          $("#modalOk")?.click();
        }
      });
    });
  }, 0);
  if (!(await okPromise)) return;
  const intro = Number($("#skipIntroIn")?.value) || 0;
  const outro = Number($("#skipOutroIn")?.value) || 0;
  const enabled = !!$("#skipEnabledIn")?.checked;
  saveSkipCfg(P.vodKey, { intro, outro, enabled });
  scheduleWebdavAutoSync();
  toast(enabled && (intro > 0 || outro > 0) ? `已保存片头 ${intro}s / 片尾 ${outro}s` : "已关闭本剧跳过片头片尾");
}

function syncVodToolButtons() {
  const isLive = !!P.isLive;
  const hasMulti = !!(P.eps && P.eps.length > 1);
  const hasNext = !isLive && hasMulti && P.idx + 1 < P.eps.length;
  const skipCfg = !isLive && P.vodKey ? getSkipCfg(P.vodKey) : null;
  const skipOn = !!(skipCfg && skipCfg.enabled && (skipCfg.intro > 0 || skipCfg.outro > 0));
  $("#btnFwd30")?.classList.toggle("hidden", isLive);
  $("#btnFwd60")?.classList.toggle("hidden", isLive);
  $("#btnSkipCfg")?.classList.toggle("hidden", isLive || !P.vodKey);
  $("#btnSkipCfg")?.classList.toggle("active", skipOn);
  const swBtn = $("#btnSwitchRoute");
  if (swBtn) {
    swBtn.classList.toggle("hidden", isLive);
    const gLen = P.managed?.allGroups?.length || 0;
    swBtn.textContent = gLen > 1 ? `换源 (${gLen})` : "换源";
  }
  $("#btnVodDownload")?.classList.toggle("hidden", isLive);
  $("#btnNextEp")?.classList.toggle("hidden", !hasNext);
  $("#btnFsEp")?.classList.toggle("hidden", !hasMulti);
}

/* 剧集下一集静默预缓存池（8MB LRU 上限，默认开启） */
const _vodPrefetch = {
  cache: new Map(),
  totalBytes: 0,
  maxBytes: 8 * 1024 * 1024,
  activeCtrl: null,
  activeUrl: "",
  doneUrls: new Set(),
};

function abortVodPrefetch() {
  if (_vodPrefetch.activeCtrl) {
    try { _vodPrefetch.activeCtrl.abort(); } catch {}
    _vodPrefetch.activeCtrl = null;
  }
  _vodPrefetch.activeUrl = "";
}

function putVodPrefetchEntry(url, entry) {
  if (!url || !entry || !entry.bytes) return;
  if (_vodPrefetch.cache.has(url)) {
    _vodPrefetch.totalBytes -= _vodPrefetch.cache.get(url).bytes;
    _vodPrefetch.cache.delete(url);
  }
  while (_vodPrefetch.totalBytes + entry.bytes > _vodPrefetch.maxBytes && _vodPrefetch.cache.size) {
    const oldestKey = _vodPrefetch.cache.keys().next().value;
    const oldVal = _vodPrefetch.cache.get(oldestKey);
    _vodPrefetch.cache.delete(oldestKey);
    if (oldVal) _vodPrefetch.totalBytes -= oldVal.bytes;
  }
  if (entry.bytes <= _vodPrefetch.maxBytes) {
    _vodPrefetch.cache.set(url, entry);
    _vodPrefetch.totalBytes += entry.bytes;
  }
}

function resolvePlaylistEntries(m3u8Text, baseUrl) {
  const lines = String(m3u8Text || "").split(/\r?\n/);
  const streams = [], segs = [];
  let isMaster = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-STREAM-INF")) { isMaster = true; continue; }
    if (line.startsWith("#")) continue;
    try {
      const abs = new URL(line, baseUrl).href;
      if (isMaster) streams.push(abs); else segs.push(abs);
    } catch {}
  }
  return { streams, segs };
}

async function prefetchNextEpisode(nextUrl) {
  if (!nextUrl || P.isLive || _vodPrefetch.doneUrls.has(nextUrl) || _vodPrefetch.activeUrl === nextUrl) return;
  if (!/\.m3u8(\?|$)/i.test(nextUrl)) return;
  abortVodPrefetch();
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  _vodPrefetch.activeCtrl = ctrl;
  _vodPrefetch.activeUrl = nextUrl;
  const sig = ctrl ? ctrl.signal : undefined;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 14000) : null;
  try {
    const resp = await fetch(nextUrl, { signal: sig });
    if (!resp.ok) return;
    const txt = await resp.text();
    putVodPrefetchEntry(nextUrl, { text: txt, bytes: txt.length * 2 });
    let mediaUrl = nextUrl, mediaTxt = txt;
    const parsed = resolvePlaylistEntries(txt, nextUrl);
    if (parsed.streams.length) {
      mediaUrl = parsed.streams[0];
      const r2 = await fetch(mediaUrl, { signal: sig });
      if (r2.ok) {
        mediaTxt = await r2.text();
        putVodPrefetchEntry(mediaUrl, { text: mediaTxt, bytes: mediaTxt.length * 2 });
      }
    }
    const { segs } = resolvePlaylistEntries(mediaTxt, mediaUrl);
    for (const segUrl of segs.slice(0, 3)) {
      if (sig && sig.aborted) break;
      if (_vodPrefetch.cache.has(segUrl)) continue;
      const sr = await fetch(segUrl, { signal: sig });
      if (!sr.ok) break;
      const buf = await sr.arrayBuffer();
      if (buf.byteLength > 3 * 1024 * 1024) break;
      putVodPrefetchEntry(segUrl, { buf, bytes: buf.byteLength });
    }
    _vodPrefetch.doneUrls.add(nextUrl);
  } catch {} finally {
    if (timer) clearTimeout(timer);
    if (_vodPrefetch.activeCtrl === ctrl) {
      _vodPrefetch.activeCtrl = null;
      _vodPrefetch.activeUrl = "";
    }
  }
}

function makePrefetchHlsLoader() {
  const Base = window.Hls && window.Hls.DefaultConfig && window.Hls.DefaultConfig.loader;
  if (!Base) return undefined;
  return class PrefetchAwareLoader extends Base {
    load(context, config, callbacks) {
      const cached = context && context.url ? _vodPrefetch.cache.get(context.url) : null;
      if (cached) {
        const isBuf = context.responseType === "arraybuffer";
        const data = isBuf ? cached.buf : cached.text;
        if (data !== undefined) {
          const len = isBuf ? cached.buf.byteLength : cached.text.length;
          const now = performance.now();
          this.stats = this.stats || {};
          this.stats.aborted = false;
          this.stats.loaded = len;
          this.stats.total = len;
          this.stats.loading = { start: now, first: now + 1, end: now + 2 };
          this.stats.parsing = { start: now + 2, end: now + 3 };
          this.stats.buffering = { start: now, first: now + 1, end: now + 2 };
          Promise.resolve().then(() => {
            callbacks.onSuccess({ url: context.url, data }, this.stats, context, null);
          });
          return;
        }
      }
      return super.load(context, config, callbacks);
    }
  };
}

function play(title, url, eps = [], idx = 0, vodKey = "", seekTime = 0, isLive = false, managedCtx = null) {
  
  
  stopMusicForVideo();
  const layer = $("#playerLayer");
  const wasHidden = layer.classList.contains("hidden");
  P.managed = managedCtx || null;
  P.title = title; P.eps = eps; P.idx = idx; P.vodKey = vodKey; P.isLive = !!isLive; P._outroSkippedIdx = -1;
  P._epState = { page: null, reversed: false };
  $("#playerTitle").textContent = title;
  $("#seek")?.classList.toggle("hidden", P.isLive);
  $("#timeText")?.classList.toggle("hidden", P.isLive);
  $("#liveBadge")?.classList.toggle("hidden", !P.isLive);
  syncVodToolButtons();
  if (typeof openFsEpDrawer === "function") openFsEpDrawer(false);
  layer.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  if (wasHidden) {
    _playerPushed = true;
    history.pushState({ player: true }, "");
  }
  syncModeFab();
  renderEpisodes();
  mountSource(url, seekTime);
}
function selectEpisodeIndex(i) {
  if (!P.eps || !P.eps[i]) return;
  if (P.vodKey && !P.isLive) {
    const v = $("#video");
    if (v && v.currentTime > 1) saveProgress(P.vodKey, P.idx, v.currentTime, true);
  }
  if (P.managed) P.managed.generation++;
  P.idx = i;
  P._outroSkippedIdx = -1;
  syncVodToolButtons();
  renderEpisodes();
  mountSource(P.eps[i].url);
  $("#playerTitle").textContent = P.title.replace(/ · .*$/, "") + " · " + P.eps[i].name;
  if (typeof castState !== "undefined" && castState.active && typeof syncCastEpisode === "function") {
    syncCastEpisode();
  }
}
function renderEpisodes() {
  const el = $("#epList");
  syncVodToolButtons();
  if (!P.eps || P.eps.length <= 1) { if (el) el.innerHTML = ""; return; }
  renderPagedEpisodes(el, P.eps, P.idx, selectEpisodeIndex, P._epState || (P._epState = { page: null, reversed: false }), false);
  const fsBody = $("#fsEpBody");
  if (fsBody && !$("#fsEpDrawer")?.classList.contains("hidden")) {
    renderPagedEpisodes(fsBody, P.eps, P.idx, (i) => { selectEpisodeIndex(i); openFsEpDrawer(false); }, P._epState, false);
  }
}
async function retryManagedPlayback(mountToken) {
  const ctx = P.managed;
  if (!ctx || P.isLive || ctx.retrying || mountToken !== P.mountToken || ctx.attempts >= 3) return false;
  ctx.retrying = true;
  const label = P.eps[P.idx]?.name || "";
  const time = $("#video")?.currentTime || getProgress(P.vodKey)?.time || 0;
  try {
    if (Array.isArray(ctx.backupGroups) && ctx.backupGroups.length > 0) {
      const wantLang = detectVodLangTag(label);
      if (wantLang) {
        // 优先尝试含同语种分集或同语种线路名的备用线路，避免普通话掉线后误切粤语
        ctx.backupGroups.sort((a, b) => {
          const aMatch = (a.episodes || []).some((e) => detectVodLangTag(e?.name) === wantLang) || detectVodLangTag(a.name) === wantLang ? 0 : 1;
          const bMatch = (b.episodes || []).some((e) => detectVodLangTag(e?.name) === wantLang) || detectVodLangTag(b.name) === wantLang ? 0 : 1;
          return aMatch - bMatch;
        });
      }
      while (ctx.backupGroups.length > 0) {
        const nextGrp = ctx.backupGroups.shift();
        const eps = nextGrp.episodes || [];
        const index = matchEpisodeIndex(eps, label, P.idx);
        if (index < 0) continue;
        ctx.attempts++;
        if (Array.isArray(ctx.allGroups)) {
          const gi = ctx.allGroups.indexOf(nextGrp);
          if (gi >= 0) ctx.activeGroupIdx = gi;
        }
        P.eps = eps;
        P.idx = index;
        const baseTitle = (P.title || "").split(" · ")[0] || ctx.item?.name || "影片";
        P.title = `${baseTitle} · ${eps[index].name}`;
        if ($("#playerTitle")) $("#playerTitle").textContent = P.title;
        renderEpisodes();
        mountSource(eps[index].url, time);
        toast("已自动切换备用线路：" + (nextGrp.name || "备用源"));
        return true;
      }
    }
    const cards = await NovaLocal.searchVodMulti(ctx.item.name, {
      sources: getVodSources(),
      allowAdult: isAdultAllowed(),
      concurrency: getVodConcurrency(),
      timeoutMs: getVodTimeoutMs(),
    });
    for (const card of cards) {
      for (const rt of (card.routes || [])) {
        if (ctx.attempts >= 3) break;
        const key = rt.srcId + ":" + rt.id;
        if (ctx.tried.has(key)) continue;
        ctx.tried.add(key);
        ctx.attempts++;
        const detail = await NovaLocal.fetchVodDetail(rt.srcId, rt.id, getVodSources(), []).catch(() => null);
        if (mountToken !== P.mountToken || $("#playerLayer").classList.contains("hidden")) return false;
        if (!detail || !detail.groups || !detail.groups.length) continue;
        const eps = detail.groups[0].episodes;
        let index = eps.findIndex((e) => String(e.name).trim() === String(label).trim());
        if (index < 0 && P.idx < eps.length) index = P.idx;
        if (index < 0) continue;
        P.eps = eps;
        P.idx = index;
        renderEpisodes();
        mountSource(eps[index].url, time);
        toast("已自动切换至「" + detail.srcName + "」并保留播放进度");
        return true;
      }
    }
    tip("当前影片暂无其他可用备用线路");
    return false;
  } catch {
    return false;
  } finally {
    ctx.retrying = false;
  }
}

function destroyPlayers() {
  P.mountToken = (P.mountToken || 0) + 1;
  abortVodPrefetch();
  if (P._prefetchTimer) { clearTimeout(P._prefetchTimer); P._prefetchTimer = null; }
  if (P._net) {
    hidePlayerLoading();
    P._net.bps = 0;
    P._net.lastProgressTime = -1;
    P._net.fragLoadedMap?.clear?.();
  }
  if (P.hls) { P.hls.destroy(); P.hls = null; }
  if (P.flv) { P.flv.destroy(); P.flv = null; }
  const v = $("#video"); v.removeAttribute("src"); v.load();
  if ("mediaSession" in navigator && !curSong) {
    try { navigator.mediaSession.playbackState = "none"; } catch {}
  }
  if (!curSong) clearNativeMedia();
}
function tip(msg, isHtml = false) {
  if (msg) hidePlayerLoading();
  const el = $("#playerTip");
  if (isHtml) el.innerHTML = msg || "";
  else el.textContent = msg || "";
  el.style.display = msg ? "flex" : "none";
}

/** 播放器内无缝切换到指定线路分组（保留当前集数与播放进度） */
function switchToPlayerGroup(groupIdx) {
  const ctx = P.managed;
  if (!ctx || !Array.isArray(ctx.allGroups) || !ctx.allGroups[groupIdx]) return false;
  const grp = ctx.allGroups[groupIdx];
  const eps = grp.episodes || [];
  if (!eps.length) return toast("该线路暂无可用分集");
  const curEpName = String(P.eps[P.idx]?.name || "").trim();
  let targetIdx = matchEpisodeIndex(eps, curEpName, Math.min(P.idx || 0, eps.length - 1));
  if (targetIdx < 0) targetIdx = 0;
  const v = $("#video");
  const resumeSec = (v && isFinite(v.currentTime) && v.currentTime > 1) ? v.currentTime : (getProgress(P.vodKey)?.time || 0);

  ctx.activeGroupIdx = groupIdx;
  if (ctx.generation !== undefined) ctx.generation++;
  P.eps = eps;
  P.idx = targetIdx;
  syncVodToolButtons();
  renderEpisodes();
  const baseTitle = (P.title || "").split(" · ")[0] || ctx.item?.name || "影片";
  P.title = `${baseTitle} · ${eps[targetIdx].name}`;
  $("#playerTitle").textContent = P.title;
  if (P.vodKey && !P.isLive) {
    saveProgress(P.vodKey, targetIdx, resumeSec, true, {
      groupIdx,
      groupName: grp.name || "",
      epName: eps[targetIdx].name || "",
      forceMeta: true,
    });
  }
  mountSource(eps[targetIdx].url, resumeSec);
  toast(`已切换至「${grp.name}」并保留进度`, 2000);
  return true;
}

/** 播放过程中弹出片源/线路切换面板（支持切换已聚合线路 + 全网搜备用源无缝续播） */
async function openPlayerRouteSwitcher() {
  if (P.isLive) return toast("直播模式请直接在下方频道列表中切换");
  const ctx = P.managed;
  const vodName = (ctx?.item?.name || (P.title || "").split(" · ")[0] || "").trim();
  const groups = Array.isArray(ctx?.allGroups) ? ctx.allGroups : [];
  const activeIdx = ctx?.activeGroupIdx ?? 0;

  const groupsHtml = groups.length
    ? groups.map((g, gi) => `
        <button type="button" class="route-switch-item ${gi === activeIdx ? "active" : ""}" data-sw-group="${gi}">
          <span>${esc(g.name)} (${g.episodes.length}集)</span>
          <span class="rs-badge">${gi === activeIdx ? "● 当前播放" : "点击切换"}</span>
        </button>`).join("")
    : `<div class="hint" style="margin-bottom:8px">当前仅加载了单一播放地址，点击下方按钮可检索其他片源。</div>`;

  const p = modal(`切换片源 / 线路 · ${vodName}`, `
    <div style="text-align:left">
      <div class="hint" style="margin:0 0 6px">切换线路将尽量匹配同一集并从当前进度无缝续播：</div>
      <div class="route-switch-list" id="swExistingList">${groupsHtml}</div>
      ${vodName ? `
        <button type="button" class="btn primary block" id="btnSwSearchMore" style="margin-top:6px">${ico("search")} 搜索全网更多备用片源</button>
        <div id="swExtraBox" style="margin-top:8px"></div>` : ""}
    </div>`);

  if ($("#modalCancel")) $("#modalCancel").style.display = "none";
  if ($("#modalOk")) $("#modalOk").textContent = "关闭";

  setTimeout(() => {
    $("#swExistingList")?.querySelectorAll("[data-sw-group]").forEach((btn) => {
      btn.onclick = () => {
        const gi = Number(btn.dataset.swGroup);
        $("#modal")?.classList.add("hidden");
        switchToPlayerGroup(gi);
      };
    });

    $("#btnSwSearchMore")?.addEventListener("click", async () => {
      const btn = $("#btnSwSearchMore");
      const extraBox = $("#swExtraBox");
      if (!btn || !extraBox || !vodName) return;
      btn.disabled = true;
      btn.textContent = "正在检索全网可用片源…";
      extraBox.innerHTML = `<div class="hint">正在并发搜索「${esc(vodName)}」其他片源…</div>`;
      try {
        const cards = await NovaLocal.searchVodMulti(vodName, {
          sources: getVodSources(),
          allowAdult: isAdultAllowed(),
          concurrency: getVodConcurrency(),
          timeoutMs: getVodTimeoutMs(),
        });
        const allRoutes = [];
        const seenR = new Set();
        for (const c of cards) {
          for (const r of (c.routes || [])) {
            const k = `${r.srcId}:${r.id}`;
            if (seenR.has(k)) continue;
            seenR.add(k);
            allRoutes.push({ ...r, vodTitle: c.name, remark: r.remark || c.remark || "" });
          }
        }
        if (!allRoutes.length) {
          extraBox.innerHTML = `<div class="hint">未搜索到其他片源</div>`;
          btn.disabled = false;
          btn.textContent = "重新搜索全网备用片源";
          return;
        }
        extraBox.innerHTML = `<div class="route-switch-list" style="max-height:28vh">${allRoutes.map((rt, ri) => `
          <button type="button" class="route-switch-item" data-sw-remote="${ri}">
            <span>${esc(rt.srcName || rt.srcId)} · ${esc(rt.vodTitle)}${rt.remark ? ` (${esc(rt.remark)})` : ""}</span>
            <span class="rs-badge">载入并播放</span>
          </button>`).join("")}</div>`;

        extraBox.querySelectorAll("[data-sw-remote]").forEach((rBtn) => {
          rBtn.onclick = async () => {
            const rt = allRoutes[Number(rBtn.dataset.swRemote)];
            if (!rt) return;
            rBtn.disabled = true;
            rBtn.querySelector(".rs-badge").textContent = "获取中…";
            try {
              const d = await NovaLocal.fetchVodDetail(rt.srcId, rt.id, getVodSources(), []);
              if (!d || !d.groups || !d.groups.length) throw new Error("该源暂无有效视频流");
              if (!P.managed) {
                P.managed = { item: { name: vodName }, allGroups: [], activeGroupIdx: 0, attempts: 0, tried: new Set(), generation: 0 };
              }
              const startOffset = P.managed.allGroups.length;
              P.managed.allGroups.push(...d.groups);
              $("#modal")?.classList.add("hidden");
              switchToPlayerGroup(startOffset);
            } catch (err) {
              toast("该源加载失败：" + (err.message || "网络异常"));
              rBtn.disabled = false;
              rBtn.querySelector(".rs-badge").textContent = "重试";
            }
          };
        });
        btn.textContent = `已找到 ${allRoutes.length} 路候选源`;
      } catch (err) {
        extraBox.innerHTML = `<div class="hint">搜索失败：${esc(err.message || "网络异常")}</div>`;
        btn.disabled = false;
        btn.textContent = "搜索全网更多备用片源";
      }
    });
  }, 0);

  await p;
}
async function ensureHlsReady() {
  if (window.Hls) return true;
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (window.Hls) return true;
  }
  return false;
}
async function mountSource(url, seekTime = 0, _proxyTried = false) {
  destroyPlayers();
  stopMusicForVideo();
  const mountToken = P.mountToken;
  const v = $("#video");
  const skipCfg = (!P.isLive && P.vodKey) ? getSkipCfg(P.vodKey) : null;
  const introTarget = (skipCfg && skipCfg.enabled && skipCfg.intro > 0 && seekTime < skipCfg.intro) ? skipCfg.intro : 0;
  const finalSeek = introTarget > seekTime ? introTarget : seekTime;
  const isIntroSkip = introTarget > 0 && finalSeek === introTarget;
  if (finalSeek > 1 && !P.isLive) {
    let seekDone = false;
    const applySeek = () => {
      if (seekDone) return;
      if (v.duration && finalSeek < (isIntroSkip ? Math.max(0, v.duration - 10) : v.duration)) {
        seekDone = true;
        v.currentTime = finalSeek;
        toast(isIntroSkip ? "已自动跳过片头 (" + fmt(finalSeek) + ")" : ("已续播至 " + fmt(finalSeek)));
      }
    };
    v.addEventListener("loadedmetadata", applySeek, { once: true });
    v.addEventListener("canplay", applySeek, { once: true });
  }
  const isHls = /\.m3u8(\?|$)/i.test(url) || url.includes("/api/live/m3u8");
  const isFlv = /\.flv(\?|$)/i.test(url);
  const isMp4 = /\.(mp4|mkv|webm|ts)(\?|$)/i.test(url);
  $("#qualitySel").innerHTML = "<option>自动</option>";
  paintRange($("#seek"), 0, 0);
  tip("");
  showPlayerLoading("正在连接视频流…");
  if (isHls) await ensureHlsReady();
  if (mountToken !== P.mountToken) return;
  if (isHls && window.Hls && Hls.isSupported()) {
    const hlsCfg = {
      maxBufferLength: 30,
      manifestLoadingTimeOut: 18000,
      manifestLoadingMaxRetry: 3,
      manifestLoadingRetryDelay: 800,
      levelLoadingTimeOut: 15000,
      levelLoadingMaxRetry: 3,
      fragLoadingTimeOut: 20000,
      fragLoadingMaxRetry: 4,
      startFragPrefetch: true,
    };
    const customLoader = makePrefetchHlsLoader();
    if (customLoader) hlsCfg.loader = customLoader;
    P.hls = new Hls(hlsCfg);
    let softMediaRecovered = false;
    let softNetRetried = false;
    P.hls.on(Hls.Events.FRAG_LOAD_PROGRESS, (_e, data) => {
      if (mountToken !== P.mountToken || !data) return;
      const stats = data.stats || data.frag?.stats;
      const loaded = Number(stats?.loaded || 0);
      if (loaded <= 0) return;
      const key = String(data.frag?.sn ?? "0") + "_" + String(data.frag?.level ?? 0);
      const now = performance.now();
      const prev = P._net.fragLoadedMap.get(key);
      if (prev && now > prev.t) {
        const dt = (now - prev.t) / 1000;
        const delta = loaded - prev.bytes;
        if (delta > 0 && dt >= 0.08) {
          updatePlayerLoadingSpeed(delta / dt);
          P._net.fragLoadedMap.set(key, { bytes: loaded, t: now });
        }
      } else {
        P._net.fragLoadedMap.set(key, { bytes: loaded, t: now });
        if (P._net.fragLoadedMap.size > 20) {
          const fk = P._net.fragLoadedMap.keys().next().value;
          if (fk) P._net.fragLoadedMap.delete(fk);
        }
      }
    });
    P.hls.on(Hls.Events.FRAG_LOADED, (_e, data) => {
      if (mountToken !== P.mountToken || !data) return;
      const stats = data.stats || data.frag?.stats;
      const loaded = Number(stats?.loaded || 0);
      const tStart = stats?.loading?.start ?? stats?.trequest ?? 0;
      const tEnd = stats?.loading?.end ?? stats?.tload ?? performance.now();
      if (loaded > 0 && tEnd > tStart) {
        updatePlayerLoadingSpeed((loaded * 1000) / Math.max(10, tEnd - tStart));
      }
    });
    P.hls.loadSource(url); P.hls.attachMedia(v);
    P.hls.on(Hls.Events.MANIFEST_PARSED, () => {
      tip("");
      showPlayerLoading("正在缓冲首帧…");
      v.play().catch(() => {});
      const lv = P.hls.levels || [];
      $("#qualitySel").innerHTML = "<option value='-1'>自动</option>" + lv.map((l, i) => `<option value="${i}">${Math.round((l.height || l.bitrate / 1000))}P</option>`).join("");
      if (!P.isLive && P.eps && P.idx + 1 < P.eps.length && P.eps[P.idx + 1]?.url) {
        const nextUrl = P.eps[P.idx + 1].url;
        P._prefetchTimer = setTimeout(() => {
          if (mountToken === P.mountToken && !$("#playerLayer")?.classList.contains("hidden")) {
            prefetchNextEpisode(nextUrl);
          }
        }, 8000);
      }
    });
    P.hls.on(Hls.Events.ERROR, (_e, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !softMediaRecovered && P.hls) {
        softMediaRecovered = true;
        P.hls.recoverMediaError();
        return;
      }
      if (!P.isLive && d.type === Hls.ErrorTypes.NETWORK_ERROR && !softNetRetried && P.hls) {
        softNetRetried = true;
        showPlayerLoading("首帧连接较慢，正在重连…");
        setTimeout(() => {
          if (mountToken === P.mountToken && P.hls) P.hls.startLoad();
        }, 450);
        return;
      }
      if (!P.isLive && v.canPlayType("application/vnd.apple.mpegurl")) {
        destroyPlayers();
        v.src = url;
        v.play().catch(() => {});
        tip("");
      } else if (P.isLive) {
        tip(
          `<span>当前直播频道暂不可用 (${esc(d.details || d.type || "连接失败")})</span>` +
          (P.eps && P.eps.length > 1 ? `<button id="nextLiveChBtn" class="btn primary" style="margin-top:10px;padding:6px 14px;font-size:13px">切下一个频道</button>` : ""),
          true
        );
        $("#nextLiveChBtn")?.addEventListener("click", () => selectEpisodeIndex((P.idx + 1) % P.eps.length));
      } else {
        if(!P.managed)tip("视频流异常：" + d.type);
        else retryManagedPlayback(mountToken);
      }
    });
    P.hls.on(Hls.Events.LEVEL_SWITCHED, (_e, d) => { if (P.hls.autoLevelEnabled) $("#qualitySel").value = String(d.level); });
  } else if (isFlv && window.flvjs && flvjs.isSupported()) {
    P.flv = flvjs.createPlayer({ type: "flv", url, isLive: true });
    P.flv.attachMediaElement(v); P.flv.load(); P.flv.play().catch(() => {});
    tip("");
  } else if (isHls && v.canPlayType("application/vnd.apple.mpegurl")) {
    v.src = url;
    v.play().catch(() => {}); tip("");
  } else {
    v.src = url; v.play().catch(() => {});
    if (isMp4) tip("");
  }
  v.onerror = async () => {
    if(mountToken!==P.mountToken)return;
    if (P.isLive) {
      tip(
        `<span>当前直播频道暂不可用</span>` +
        (P.eps && P.eps.length > 1 ? `<button id="nextLiveChBtn" class="btn primary" style="margin-top:10px;padding:6px 14px;font-size:13px">切下一个频道</button>` : ""),
        true
      );
      $("#nextLiveChBtn")?.addEventListener("click", () => selectEpisodeIndex((P.idx + 1) % P.eps.length));
      return;
    }
    if(P.managed && await retryManagedPlayback(mountToken))return;
    const kw = (P.title || "").split(" · ")[0].trim();
    tip(
      `<span>当前线路无法播放</span>` +
      (kw ? `<button id="switchSrcBtn" class="btn primary" style="margin-top:10px;padding:6px 14px;font-size:13px">${ico("search")} 检索其他可用片源</button>` : ""),
      true
    );
    const btn = $("#switchSrcBtn");
    if (btn) btn.onclick = () => { closePlayer(); doSearch(kw); };
  };
  v.onplaying = () => { tip(""); };
  v.onloadedmetadata = () => {
    const rate = parseFloat($("#rateSel")?.value || "1") || 1;
    v.playbackRate = rate;
  };
  v.onended = () => {
    if (P.eps && P.idx + 1 < P.eps.length) {
      if(P.managed)P.managed.generation++;
      P.idx += 1;
      renderEpisodes();
      const nextEp = P.eps[P.idx];
      $("#playerTitle").textContent = P.title.replace(/ · .*$/, "") + " · " + nextEp.name;
      toast(`自动连播：${nextEp.name}`);
      mountSource(nextEp.url, 0);
    }
  };
}
$("#rateSel").addEventListener("change", (e) => {
  const v = $("#video");
  const r = parseFloat(e.target.value) || 1;
  v.playbackRate = r;
  syncVideoMediaSession();
  toast(`播放倍速：${r}x`);
});
$("#qualitySel").addEventListener("change", (e) => {
  if (P.hls) { const i = +e.target.value; P.hls.currentLevel = i; P.hls.nextLevel = i; }
});
let _fsUiTimer = null;
let _lastBoxSwipeAt = 0;

function showGestureToast(msg, autoHideMs = 0) {
  const el = $("#playerGestureToast");
  if (!el) return;
  clearTimeout(showGestureToast._t);
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
  if (autoHideMs > 0) {
    showGestureToast._t = setTimeout(() => el.classList.add("hidden"), autoHideMs);
  }
}

function seekByDelta(deltaSec) {
  const v = $("#video");
  if (!v || P.isLive || !isFinite(v.duration) || v.duration <= 0) return;
  const next = Math.max(0, Math.min(Math.max(0, v.duration - 0.5), (v.currentTime || 0) + deltaSec));
  v.currentTime = next;
  if (P.vodKey) saveProgress(P.vodKey, P.idx, next, false);
  showFsControls(true);
  showGestureToast(`${deltaSec >= 0 ? "快进" : "快退"} ${Math.abs(deltaSec) >= 60 ? `${Math.round(Math.abs(deltaSec) / 60)} 分钟` : `${Math.abs(deltaSec)} 秒`} (${fmt(next)})`, 1200);
}

function playNextEpisode() {
  if (!P.eps || P.isLive) return;
  if (P.idx + 1 >= P.eps.length) {
    toast("已是最后一集");
    return;
  }
  selectEpisodeIndex(P.idx + 1);
  toast(`切换至：${P.eps[P.idx].name}`);
}

function openFsEpDrawer(open) {
  const drawer = $("#fsEpDrawer");
  const body = $("#fsEpBody");
  if (!drawer || !body) return;
  const show = open === undefined ? drawer.classList.contains("hidden") : !!open;
  if (!show) {
    drawer.classList.add("hidden");
    showFsControls(true);
    return;
  }
  if (!P.eps || P.eps.length <= 1) return toast("当前影片仅单集");
  if (_fsUiTimer) { clearTimeout(_fsUiTimer); _fsUiTimer = null; }
  renderPagedEpisodes(body, P.eps, P.idx, (i) => {
    selectEpisodeIndex(i);
    openFsEpDrawer(false);
  }, P._epState || (P._epState = { page: null, reversed: false }), false);
  drawer.classList.remove("hidden");
}

function syncFitButton() {
  const b = $("#btnFit");
  const isCover = $("#playerLayer")?.classList.contains("fs-cover");
  if (b) b.textContent = isCover ? "适应" : "铺满";
}

function showFsControls(autoHide = true) {
  const layer = $("#playerLayer");
  if (!layer) return;
  layer.classList.remove("fs-ui-hide");
  if (_fsUiTimer) { clearTimeout(_fsUiTimer); _fsUiTimer = null; }
  if (autoHide && layer.classList.contains("is-fs") && !$("#video")?.paused) {
    _fsUiTimer = setTimeout(() => {
      if ($("#playerLayer")?.classList.contains("is-fs") && !$("#video")?.paused) {
        $("#playerLayer").classList.add("fs-ui-hide");
      }
    }, 3500);
  }
}

function toggleFsControls() {
  const layer = $("#playerLayer");
  if (!layer || !layer.classList.contains("is-fs")) return;
  if (layer.classList.contains("fs-ui-hide")) showFsControls(true);
  else {
    if (_fsUiTimer) { clearTimeout(_fsUiTimer); _fsUiTimer = null; }
    layer.classList.add("fs-ui-hide");
  }
}

function updateFsRotate() {
  const layer = $("#playerLayer");
  if (!layer) return;
  const nativeFs = !!(window.NovaNative && typeof window.NovaNative.setFullscreen === "function");
  if (!layer.classList.contains("is-fs") || nativeFs) {
    layer.classList.remove("fs-rotate");
    return;
  }
  layer.classList.toggle("fs-rotate", window.innerHeight > window.innerWidth);
}

/** 同步视频播放至手机状态栏 / 锁屏 MediaSession 及 APK 原生通知栏 */
function syncVideoMediaSession() {
  const layer = $("#playerLayer");
  const v = $("#video");
  if (!layer || layer.classList.contains("hidden") || !P.title) return;
  const hasDur = !P.isLive && v && isFinite(v.duration) && v.duration > 0;
  syncNativeMedia(P.title, P.isLive ? "电视直播" : "NovaHub 影院", !!(v && !v.paused), "video", {
    lyric: "",
    coverUrl: "",
    positionMs: hasDur && isFinite(v.currentTime) ? v.currentTime * 1000 : 0,
    durationMs: hasDur ? v.duration * 1000 : 0,
    speed: v ? (v.playbackRate || 1) : 1,
  });
  if (!("mediaSession" in navigator)) return;
  try {
    const artUrl = new URL("icon.svg", location.href).href;
    navigator.mediaSession.playbackState = v && !v.paused ? "playing" : "paused";
    navigator.mediaSession.metadata = new MediaMetadata({
      title: P.title,
      artist: P.isLive ? "电视直播" : "NovaHub 影院",
      album: "NovaHub · 星隅",
      artwork: [{ src: artUrl, sizes: "any", type: "image/svg+xml" }],
    });
    if (v && !P.isLive && isFinite(v.duration) && v.duration > 0 && typeof navigator.mediaSession.setPositionState === "function") {
      navigator.mediaSession.setPositionState({
        duration: v.duration,
        playbackRate: v.playbackRate || 1,
        position: Math.max(0, Math.min(v.duration, v.currentTime || 0)),
      });
    }
    navigator.mediaSession.setActionHandler("play", () => v && v.play().catch(() => {}));
    navigator.mediaSession.setActionHandler("pause", () => v && v.pause());
    navigator.mediaSession.setActionHandler("seekto", (d) => {
      if (v && !P.isLive && d.seekTime != null && isFinite(v.duration)) {
        v.currentTime = d.seekTime;
        syncVideoMediaSession();
      }
    });
  } catch {}
}

$("#playerBack").onclick = requestAppBack;
$("#playerFav").onclick = () => toast("已记录至观看历史");
$("#btnPlay").onclick = () => { const v = $("#video"); v.paused ? v.play() : v.pause(); showFsControls(true); };
$("#btnFit")?.addEventListener("click", () => {
  $("#playerLayer")?.classList.toggle("fs-cover");
  syncFitButton();
  showFsControls(true);
});
function syncFsButtons(isFs) {
  const b = $("#btnFs");
  if (b) b.innerHTML = `${ico("fullscreen")} ${isFs ? "退出" : "全屏"}`;
  const bf = $("#btnBoxFs");
  if (bf) {
    bf.innerHTML = ico("fullscreen");
    bf.setAttribute("aria-label", isFs ? "退出全屏" : "全屏播放");
  }
}
async function setPlayerFullscreen(enter) {
  const layer = $("#playerLayer"), v = $("#video");
  if (!layer) return;
  syncFsButtons(!!enter);
  if (enter) {
    layer.classList.add("is-fs");
    syncFitButton();
    showFsControls(true);
    if (window.NovaNative && typeof window.NovaNative.setFullscreen === "function") {
      try { window.NovaNative.setFullscreen(true); } catch {}
      return;
    }
    const reqFs = layer.requestFullscreen || layer.webkitRequestFullscreen;
    if (reqFs) {
      try {
        await reqFs.call(layer, { navigationUI: "hide" });
      } catch {
        try { await reqFs.call(layer); } catch {}
      }
      await screen.orientation?.lock?.("landscape").catch(() => {});
      setTimeout(updateFsRotate, 220);
      return;
    }
    if (v && v.webkitEnterFullscreen) {
      try { v.webkitEnterFullscreen(); return; } catch {}
    }
    setTimeout(updateFsRotate, 120);
  } else {
    layer.classList.remove("is-fs", "fs-ui-hide", "fs-rotate", "fs-cover");
    if (typeof openFsEpDrawer === "function") openFsEpDrawer(false);
    if (_fsUiTimer) { clearTimeout(_fsUiTimer); _fsUiTimer = null; }
    syncFitButton();
    if (window.NovaNative && typeof window.NovaNative.setFullscreen === "function") {
      try { window.NovaNative.setFullscreen(false); } catch {}
    }
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      try { (document.exitFullscreen || document.webkitExitFullscreen)?.call(document); } catch {}
    }
    try { screen.orientation?.unlock?.(); } catch {}
  }
}
window.__nhExitFs = () => setPlayerFullscreen(false);
window.addEventListener("resize", updateFsRotate);
window.addEventListener("orientationchange", () => setTimeout(updateFsRotate, 120));
["fullscreenchange", "webkitfullscreenchange"].forEach((ev) => {
  document.addEventListener(ev, () => {
    syncOverlayHost($("#modal"));
    syncOverlayHost($("#toast"));
    const nativeFs = !!(window.NovaNative && typeof window.NovaNative.setFullscreen === "function");
    if (!nativeFs && !document.fullscreenElement && !document.webkitFullscreenElement) {
      $("#playerLayer")?.classList.remove("is-fs", "fs-ui-hide", "fs-rotate", "fs-cover");
      if (_fsUiTimer) { clearTimeout(_fsUiTimer); _fsUiTimer = null; }
      syncFitButton();
      syncFsButtons(false);
      try { screen.orientation?.unlock?.(); } catch {}
    }
  });
});

$("#btnFs").onclick = () => {
  const layer = $("#playerLayer");
  const isFs = !!(layer && layer.classList.contains("is-fs")) || !!(document.fullscreenElement || document.webkitFullscreenElement);
  setPlayerFullscreen(!isFs);
};
$("#btnFwd30")?.addEventListener("click", () => seekByDelta(30));
$("#btnFwd60")?.addEventListener("click", () => seekByDelta(60));
$("#btnNextEp")?.addEventListener("click", playNextEpisode);
$("#btnFsEp")?.addEventListener("click", () => openFsEpDrawer());
$("#btnSkipCfg")?.addEventListener("click", openSkipCfgModal);
$("#btnSwitchRoute")?.addEventListener("click", openPlayerRouteSwitcher);
$("#btnLoadingSwitchRoute")?.addEventListener("click", openPlayerRouteSwitcher);
$("#fsEpClose")?.addEventListener("click", () => openFsEpDrawer(false));
$("#btnVodDownload")?.addEventListener("click", () => {
  const ep = (P.eps && P.eps[P.idx]) || null;
  if (!ep || !ep.url) return toast("当前无可用下载线路");
  const title = (P.title || "视频").split(" · ")[0];
  downloadVodEpisode(title, ep.name || "正片", ep.url);
});
$("#btnCast")?.addEventListener("click", openCastModal);


/* ============ 12. 纯本地投屏（局域网 DLNA + 系统无线投屏 + 外部播放器 + AirPlay） ============ */
const castState = {
  active: false,
  mode: "",
  targetName: "",
  udn: "",
  paused: false,
  devices: [],
  scanning: false,
};

function getCurrentCastRawUrl() {
  const ep = (P.eps && P.eps[P.idx]) || null;
  if (ep && ep.url) return ep.url;
  const v = $("#video");
  return v?.currentSrc || v?.src || "";
}

function renderCastBar() {
  const bar = $("#castBar");
  if (!bar) return;
  if (!castState.active) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    $("#btnCast")?.classList.remove("active");
    return;
  }
  $("#btnCast")?.classList.add("active");
  const hasNext = !!(P.eps && P.eps.length > 1 && !P.isLive && P.idx + 1 < P.eps.length);
  bar.classList.remove("hidden");
  bar.innerHTML = `
    <div class="cast-bar-meta">
      <span class="cast-dot"></span>
      <span>正在投屏：DLNA · ${esc(castState.targetName || "电视")}</span>
    </div>
    <div class="cast-bar-btns">
      <button type="button" class="cast-mini-btn accent" data-cast-act="toggle">${castState.paused ? "继续" : "暂停"}</button>
      ${!P.isLive ? `<button type="button" class="cast-mini-btn" data-cast-act="rew">-30s</button>
      <button type="button" class="cast-mini-btn" data-cast-act="fwd">+30s</button>` : ""}
      ${hasNext ? `<button type="button" class="cast-mini-btn" data-cast-act="next">下一集</button>` : ""}
      <button type="button" class="cast-mini-btn danger" data-cast-act="stop">退出</button>
    </div>`;
  bar.querySelectorAll("[data-cast-act]").forEach((btn) => {
    btn.onclick = () => handleCastBarAction(btn.dataset.castAct);
  });
}

async function handleCastBarAction(act) {
  if (!castState.active) return;
  if (act === "stop") { await stopActiveCast(false); return; }
  if (act === "next") { playNextEpisode(); return; }
  if (act === "toggle") {
    const nextAction = castState.paused ? "play" : "pause";
    window.NovaNative?.controlDlna?.(nextAction, "");
    castState.paused = !castState.paused;
    renderCastBar();
    return;
  }
  if (act === "rew" || act === "fwd") {
    const delta = act === "rew" ? -30 : 30;
    const v = $("#video");
    const baseSec = Math.max(0, Math.floor((v?.currentTime || 0) + delta));
    if (v) v.currentTime = baseSec;
    window.NovaNative?.controlDlna?.("seek", String(baseSec));
    toast(`已发送跳转指令（${fmt(baseSec)}）`);
  }
}

async function syncCastEpisode() {
  if (!castState.active || !castState.udn) return;
  const rawUrl = getCurrentCastRawUrl();
  if (!rawUrl) return;
  window.NovaNative?.castDlna?.(castState.udn, rawUrl, P.title || "NovaHub 视频");
}

async function stopActiveCast(silent = false) {
  castState.active = false;
  castState.mode = "";
  castState.paused = false;
  renderCastBar();
  try { window.NovaNative?.controlDlna?.("stop", ""); } catch {}
  if (!silent) toast("已退出投屏");
}

async function startDlnaCast(udn, name) {
  const rawUrl = getCurrentCastRawUrl();
  if (!rawUrl) return toast("当前线路无有效视频地址");
  try { $("#video")?.pause(); } catch {}
  castState.active = true;
  castState.mode = "dlna";
  castState.udn = udn;
  castState.targetName = name || "DLNA 电视";
  castState.paused = false;
  renderCastBar();
  window.NovaNative?.castDlna?.(udn, rawUrl, P.title || "NovaHub 视频");
  toast(`正在推送至 ${castState.targetName}…`);
}

function closeCastModal() {
  $("#modal")?.classList.add("hidden");
  $("#modalOk").onclick = $("#modalCancel").onclick = null;
}

function renderCastDeviceList() {
  const box = $("#castDlnaList");
  if (!box) return;
  if (castState.scanning) {
    box.innerHTML = `<div class="hint" style="padding:6px 0">正在扫描同一 Wi-Fi 下支持 DLNA 的电视/盒子…</div>`;
    return;
  }
  if (!castState.devices.length) {
    box.innerHTML = `<div class="hint" style="padding:6px 0">未发现 DLNA 电视，请确保手机与电视连在同一 Wi-Fi，或使用下方系统投屏 / 外部播放器。</div>`;
    return;
  }
  box.innerHTML = castState.devices.map((d) => `
    <button type="button" class="cast-dev-item" data-dlna-udn="${esc(d.udn)}" data-dlna-name="${esc(d.name)}">
      <span>${esc(d.name)}</span>
      <small>${esc(d.host || "DLNA")} · 点击直投</small>
    </button>`).join("");
  box.querySelectorAll("[data-dlna-udn]").forEach((btn) => {
    btn.onclick = () => {
      closeCastModal();
      startDlnaCast(btn.dataset.dlnaUdn, btn.dataset.dlnaName);
    };
  });
}

window.__nhDlnaDevices = (res) => {
  castState.scanning = false;
  castState.devices = Array.isArray(res?.devices) ? res.devices : [];
  renderCastDeviceList();
};
window.__nhDlnaResult = (res) => {
  if (!res) return;
  if (res.message) toast(res.message);
  if (!res.ok && res.action === "cast") {
    castState.active = false;
    renderCastBar();
  }
};
function triggerDlnaScan() {
  if (!window.NovaNative || typeof window.NovaNative.scanDlnaDevices !== "function") return;
  castState.scanning = true;
  renderCastDeviceList();
  window.NovaNative.scanDlnaDevices();
}

async function openCastModal() {
  const rawUrl = getCurrentCastRawUrl();
  if (!rawUrl) return toast("当前没有可投屏的视频地址");
  const hasNativeCast = !!(window.NovaNative && typeof window.NovaNative.hasCastBridge === "function" && window.NovaNative.hasCastBridge());
  const hasAirPlay = !!(typeof $("#video")?.webkitShowPlaybackTargetPicker === "function");

  const modalPromise = modal("投屏与外部播放", `
    <div style="text-align:left">
      ${hasNativeCast ? `
      <div class="cast-section">
        <div class="cast-section-head">
          <span>1. 局域网 DLNA 电视直投</span>
          <button type="button" id="btnScanDlna" class="cast-mini-btn accent">重新扫描</button>
        </div>
        <div id="castDlnaList" class="cast-dev-list"></div>
      </div>` : ""}
      <div class="cast-section" style="margin-bottom:0">
        <div class="cast-section-head"><span>${hasNativeCast ? "2." : "1."} 系统投屏与外部播放器</span></div>
        <div class="cast-more-grid">
          ${hasNativeCast ? `<button type="button" id="btnSysCast" class="cast-more-btn">系统无线投屏</button>
          <button type="button" id="btnExtPlay" class="cast-more-btn">外部播放器打开</button>` : ""}
          ${hasAirPlay ? `<button type="button" id="btnAirPlay" class="cast-more-btn">AirPlay 隔空播放</button>` : ""}
          <button type="button" id="btnCopyCastUrl" class="cast-more-btn">复制视频直链</button>
        </div>
      </div>
    </div>`);

  setTimeout(() => {
    if (hasNativeCast) {
      $("#btnScanDlna")?.addEventListener("click", triggerDlnaScan);
      triggerDlnaScan();
      $("#btnSysCast")?.addEventListener("click", () => {
        closeCastModal();
        window.NovaNative.openSystemCastSettings();
      });
      $("#btnExtPlay")?.addEventListener("click", () => {
        closeCastModal();
        window.NovaNative.openExternalPlayer(rawUrl, P.title || "NovaHub 视频");
      });
    }
    $("#btnAirPlay")?.addEventListener("click", () => {
      closeCastModal();
      try { $("#video")?.webkitShowPlaybackTargetPicker?.(); } catch { toast("当前设备不支持 AirPlay"); }
    });
    $("#btnCopyCastUrl")?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(rawUrl); toast("已复制视频直链"); } catch { toast(rawUrl, 3000); }
    });
  }, 0);
  await modalPromise;
}

["pointerdown", "input", "change"].forEach((ev) => {
  $(".player-ctrl")?.addEventListener(ev, () => showFsControls(true));
  $(".player-head")?.addEventListener(ev, () => showFsControls(true));
});
(() => {
  const v = $("#video");
  if (!v) return;
  v.addEventListener("play", () => { stopMusicForVideo(); syncVideoMediaSession(); showFsControls(true); });
  v.addEventListener("playing", () => { hidePlayerLoading(); tip(""); });
  v.addEventListener("canplay", () => { if (!v.paused && v.readyState >= 3) hidePlayerLoading(); });
  v.addEventListener("waiting", () => {
    if (!$("#playerLayer")?.classList.contains("hidden") && (v.currentSrc || P.hls || P.flv)) {
      showPlayerLoading("视频缓冲中…");
    }
  });
  v.addEventListener("stalled", () => {
    if (!$("#playerLayer")?.classList.contains("hidden") && !v.paused && (v.currentSrc || P.hls || P.flv)) {
      showPlayerLoading("网络较慢，正在缓冲…");
    }
  });
  v.addEventListener("seeking", () => {
    if (!$("#playerLayer")?.classList.contains("hidden") && (v.currentSrc || P.hls || P.flv)) {
      showPlayerLoading("正在定位缓冲…");
    }
  });
  v.addEventListener("seeked", () => {
    syncVideoMediaSession();
    if (!v.paused && v.readyState >= 3) hidePlayerLoading();
  });
  v.addEventListener("pause", () => {
    hidePlayerLoading();
    syncVideoMediaSession();
    showFsControls(false);
    if (P.vodKey && !P.isLive && v.currentTime > 1) saveProgress(P.vodKey, P.idx, v.currentTime, true);
  });
  v.addEventListener("ended", hidePlayerLoading);
  v.addEventListener("loadedmetadata", syncVideoMediaSession);
})();
$("#seek").addEventListener("input", (e) => {
  const v = $("#video");
  if (!v.duration || P.isLive) return;
  v.currentTime = (e.target.value / 1000) * v.duration;
  paintRange(e.target, e.target.value / 10, getBufferedPct(v));
});
let _lastPaused = null;
let _lastCloudSyncTick = 0;
setInterval(() => {
  const v = $("#video");
  if (!v) return;
  if (_lastPaused !== v.paused) {
    _lastPaused = v.paused;
    $("#btnPlay").innerHTML = ico(v.paused ? "play" : "pause");
  }
  if (!v.duration || !isFinite(v.duration) || P.isLive) return;
  if (!v.paused && v.readyState >= 3 && P._net.visible) {
    if (P._net.lastProgressTime >= 0 && v.currentTime > P._net.lastProgressTime + 0.05) {
      hidePlayerLoading();
    }
  }
  P._net.lastProgressTime = v.currentTime;
  const pct = (v.currentTime / v.duration) * 100;
  const sk = $("#seek");
  if (sk) {
    sk.value = String(Math.round(pct * 10));
    paintRange(sk, pct, getBufferedPct(v));
  }
  $("#timeText").textContent = fmt(v.currentTime) + " / " + fmt(v.duration);
  if (P.vodKey && Math.floor(v.currentTime) % 5 === 0) {
    const nowMs = Date.now();
    const shouldCloud = nowMs - _lastCloudSyncTick >= 10000;
    if (shouldCloud) _lastCloudSyncTick = nowMs;
    saveProgress(P.vodKey, P.idx, v.currentTime, shouldCloud);
  }
  if (!v.paused && P.vodKey && P.eps && P.idx + 1 < P.eps.length && P._outroSkippedIdx !== P.idx) {
    const sc = getSkipCfg(P.vodKey);
    if (sc && sc.enabled && sc.outro > 0 && v.duration > sc.outro + 30 && (v.duration - v.currentTime) <= sc.outro) {
      P._outroSkippedIdx = P.idx;
      toast("已自动跳过片尾，连播下一集");
      selectEpisodeIndex(P.idx + 1);
    }
  }
}, 500);
function fmt(s) {
  s = isFinite(s) && s > 0 ? Math.floor(s) : 0;
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}

/* 播放器全屏及竖屏通用手势：左半屏上下调亮度、右半屏上下调声音、左右滑调进度、双击暂停/播放、长按左快退/右3.0x快进 */
(() => {
  const box = $(".player-box");
  const v = $("#video");
  const hud = $("#playerHud");
  const dimmer = $("#playerDimmer");
  let _hudTimer = null;
  let _curBright = 1.0;
  let sx = 0, sy = 0, startTime = 0, startBright = 1.0, startVol = 1.0, targetTime = -1;
  let gestureMode = "", isLeftHalf = true;
  let _lpTimer = null, _rewTimer = null, _prevRate = 1, _wasPausedBeforeLp = false;
  let _clickTimer = null, _lastTapAt = 0, _ignoreNextDblClick = false;

  const showHud = (iconName, text, pct) => {
    if (!hud) return;
    clearTimeout(_hudTimer);
    hud.innerHTML = `<div class="player-hud-row">${ico(iconName)}<span>${esc(text)}</span></div><div class="player-hud-bar"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;
    hud.classList.remove("hidden");
  };
  const hideHudSoon = () => {
    clearTimeout(_hudTimer);
    _hudTimer = setTimeout(() => hud?.classList.add("hidden"), 700);
  };
  const clearLongPressTimers = () => {
    if (_lpTimer) { clearTimeout(_lpTimer); _lpTimer = null; }
    if (_rewTimer) { clearInterval(_rewTimer); _rewTimer = null; }
  };
  const togglePlayPause = () => {
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      showGestureToast("继续播放", 900);
    } else {
      v.pause();
      showGestureToast("已暂停", 900);
    }
    showFsControls(true);
  };

  box.addEventListener("contextmenu", (e) => e.preventDefault());
  box.addEventListener("dblclick", (e) => {
    if (e.target.closest("button, #fsEpDrawer")) return;
    if (_ignoreNextDblClick) { _ignoreNextDblClick = false; return; }
    if (_clickTimer) { clearTimeout(_clickTimer); _clickTimer = null; }
    togglePlayPause();
  });
  box.addEventListener("click", (e) => {
    if (e.target.closest("button, #fsEpDrawer")) return;
    if (Date.now() - _lastBoxSwipeAt < 280) return;
    const now = Date.now();
    if (now - _lastTapAt <= 260) {
      _lastTapAt = 0;
      if (_clickTimer) { clearTimeout(_clickTimer); _clickTimer = null; }
      _ignoreNextDblClick = true;
      setTimeout(() => { _ignoreNextDblClick = false; }, 120);
      togglePlayPause();
      return;
    }
    _lastTapAt = now;
    if (_clickTimer) clearTimeout(_clickTimer);
    _clickTimer = setTimeout(() => {
      _clickTimer = null;
      if ($("#playerLayer")?.classList.contains("is-fs")) toggleFsControls();
    }, 260);
  });
  box.addEventListener("touchstart", (e) => {
    if (e.target.closest("button, #fsEpDrawer")) return;
    if (e.touches.length !== 1) { clearLongPressTimers(); return; }
    const t = e.touches[0];
    sx = t.clientX;
    sy = t.clientY;
    startTime = v.currentTime || 0;
    targetTime = -1;
    gestureMode = "";
    const rect = box.getBoundingClientRect();
    const rotated = $("#playerLayer")?.classList.contains("fs-rotate");
    const relX = rotated ? (t.clientY - rect.top) / Math.max(rect.height, 1) : (t.clientX - rect.left) / Math.max(rect.width, 1);
    isLeftHalf = relX < 0.5;
    if (window.NovaNative && typeof window.NovaNative.getBrightness === "function") {
      try {
        const nb = window.NovaNative.getBrightness();
        if (nb >= 0 && nb <= 1) _curBright = nb;
      } catch {}
    }
    startBright = _curBright;
    if (window.NovaNative && typeof window.NovaNative.getVolume === "function") {
      try {
        const nv = window.NovaNative.getVolume();
        startVol = nv >= 0 && nv <= 1 ? nv : (v.volume || 1);
      } catch { startVol = v.volume || 1; }
    } else {
      startVol = v.volume ?? 1;
    }
    clearLongPressTimers();
    if (!P.isLive && v.duration && isFinite(v.duration)) {
      _lpTimer = setTimeout(() => {
        _lpTimer = null;
        if (gestureMode) return;
        if (!isLeftHalf) {
          gestureMode = "longpress_fwd";
          _prevRate = parseFloat($("#rateSel")?.value || v.playbackRate || "1") || 1;
          _wasPausedBeforeLp = v.paused;
          if (v.paused) v.play().catch(() => {});
          v.playbackRate = 3.0;
          showGestureToast("⏩ 3.0x 快进中");
        } else {
          gestureMode = "longpress_rew";
          _wasPausedBeforeLp = v.paused;
          const stepBack = () => {
            if (!v || !v.duration) return;
            v.currentTime = Math.max(0, (v.currentTime || 0) - 5);
            showGestureToast(`⏪ 快退中 (${fmt(v.currentTime)})`);
          };
          stepBack();
          _rewTimer = setInterval(stepBack, 260);
        }
      }, 450);
    }
  }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 1) return;
    if (gestureMode === "longpress_fwd" || gestureMode === "longpress_rew") {
      e.preventDefault();
      return;
    }
    const rotated = $("#playerLayer")?.classList.contains("fs-rotate");
    const rawDx = e.touches[0].clientX - sx;
    const rawDy = e.touches[0].clientY - sy;
    const dx = rotated ? rawDy : rawDx;
    const dy = rotated ? -rawDx : rawDy;

    if (!gestureMode) {
      if (Math.abs(dx) < 14 && Math.abs(dy) < 14) return;
      clearLongPressTimers();
      if (Math.abs(dx) > Math.abs(dy)) {
        if (P.isLive || !v.duration) return;
        gestureMode = "seek";
      } else {
        gestureMode = isLeftHalf ? "bright" : "vol";
      }
    }
    e.preventDefault();
    if (gestureMode === "seek") {
      const delta = Math.round((dx / Math.max(rotated ? box.clientHeight : box.clientWidth, 300)) * 120);
      targetTime = Math.max(0, Math.min(v.duration, startTime + delta));
      const diff = Math.round(targetTime - startTime);
      tip(
        `<span style="display:inline-flex;align-items:center;gap:6px;font-weight:600;color:var(--accent)">${ico(diff >= 0 ? "forward" : "rewind")} ${diff >= 0 ? "+" : ""}${diff}s (${fmt(targetTime)} / ${fmt(v.duration)})</span>`,
        true
      );
    } else if (gestureMode === "bright") {
      const span = Math.max((rotated ? box.clientWidth : box.clientHeight) * 0.72, 180);
      _curBright = Math.max(0.15, Math.min(1.0, startBright - dy / span));
      if (window.NovaNative && typeof window.NovaNative.setBrightness === "function") {
        try { window.NovaNative.setBrightness(_curBright); } catch {}
      } else if (dimmer) {
        dimmer.style.opacity = ((1 - _curBright) * 0.85).toFixed(2);
      }
      showHud("sun", `亮度 ${Math.round(_curBright * 100)}%`, _curBright * 100);
    } else if (gestureMode === "vol") {
      const span = Math.max((rotated ? box.clientWidth : box.clientHeight) * 0.72, 180);
      const nextVol = Math.max(0, Math.min(1, startVol - dy / span));
      if (window.NovaNative && typeof window.NovaNative.setVolume === "function") {
        try { window.NovaNative.setVolume(nextVol); } catch {}
      } else {
        v.muted = nextVol === 0;
        v.volume = nextVol;
      }
      showHud("volume", `音量 ${Math.round(nextVol * 100)}%`, nextVol * 100);
    }
  }, { passive: false });
  const endTouchGesture = () => {
    clearLongPressTimers();
    if (gestureMode === "longpress_fwd") {
      v.playbackRate = _prevRate || 1;
      if (_wasPausedBeforeLp) v.pause();
      showGestureToast("");
      if (P.vodKey && v.currentTime > 1) saveProgress(P.vodKey, P.idx, v.currentTime, false);
      _lastBoxSwipeAt = Date.now();
    } else if (gestureMode === "longpress_rew") {
      showGestureToast("");
      if (P.vodKey && v.currentTime > 1) saveProgress(P.vodKey, P.idx, v.currentTime, false);
      _lastBoxSwipeAt = Date.now();
    } else if (gestureMode === "seek") {
      if (targetTime >= 0 && v.duration) v.currentTime = targetTime;
      tip("");
      _lastBoxSwipeAt = Date.now();
    } else if (gestureMode) {
      _lastBoxSwipeAt = Date.now();
      hideHudSoon();
    }
    gestureMode = "";
  };
  box.addEventListener("touchend", endTouchGesture);
  box.addEventListener("touchcancel", endTouchGesture);
})();

/* ============ 直播（高清 HTTPS 实测频道 + 分类 + 代理容灾） ============ */
const LIVE_CATS = ["全部", "央视纪录", "地方卫视", "新闻资讯", "电影文旅", "少儿自然", "自定义"];
const DEFAULT_CHANNELS = [
  { name: "CCTV-9 纪录", cat: "央视纪录", url: "https://xykt-fix.github.io/Y77.m3u8" },
  { name: "CCTV+ 1", cat: "央视纪录", url: "https://cd-live-stream.news.cctvplus.com/live/smil:CHANNEL1.smil/playlist.m3u8" },
  { name: "CCTV+ 2", cat: "央视纪录", url: "https://cd-live-stream.news.cctvplus.com/live/smil:CHANNEL2.smil/playlist.m3u8" },
  { name: "CCTV-4 欧洲", cat: "央视纪录", url: "https://r.eu.cdn-redge.media/livehls/oeu/mt/live/cctv_4/live.livx/playlist.m3u8" },
  { name: "发现中国 1080P", cat: "央视纪录", url: "https://fastlive.cctvplus.com/out/v1/8442c3bfd4c64a3984389328f6087879/index.m3u8" },
  { name: "行游中国 1080P", cat: "央视纪录", url: "https://fastlive.cctvplus.com/out/v1/ca6f9297b7314a63959435028af287fc/index.m3u8" },
  { name: "河北卫视 4K", cat: "地方卫视", url: "https://event.pull.hebtv.com/live/live101.m3u8" },
  { name: "广州综合", cat: "地方卫视", url: "https://tencentplaybusiness.gztv.com/live/zonghes.m3u8" },
  { name: "安徽卫视 1080P", cat: "地方卫视", url: "https://restream.pdtvhd.com/memfs/c1cd2ed0-3b2b-4c25-af98-a7fb0b1eb130.m3u8" },
  { name: "湖南经视", cat: "地方卫视", url: "https://p8.vzan.com/slowlive/415983998730568937/live.m3u8" },
  { name: "西藏汉语", cat: "地方卫视", url: "https://pili-live-hls-zdzz-tv.zzxwcm.cn/zdzz-tv/nqzh.m3u8" },
  { name: "白城综合", cat: "地方卫视", url: "https://stream2.jlntv.cn/baicheng1/sd/live.m3u8" },
  { name: "CGTN 国际 1080P", cat: "新闻资讯", url: "https://amg00405-rakutentv-cgtn-rakuten-i9tar.amagi.tv/master.m3u8" },
  { name: "CGTN 财经 1080P", cat: "新闻资讯", url: "https://fastlive.cctvplus.com/out/v1/2b3d8a0c805d437f9dc85b764c2ac599/index.m3u8" },
  { name: "兰州新闻综合", cat: "新闻资讯", url: "https://liveplus.lzr.com.cn/xwzh/HD/live.m3u8" },
  { name: "安顺新闻综合", cat: "新闻资讯", url: "https://hplayer1.juyun.tv/camera/154379194.m3u8" },
  { name: "TTV 新闻", cat: "新闻资讯", url: "https://live.wcetv.com/hls/master-ttvnews.m3u8" },
  { name: "哈尔滨影视", cat: "电影文旅", url: "https://stream.hrbtv.net/yspd/playlist.m3u8" },
  { name: "兰州文旅", cat: "电影文旅", url: "https://liveplus.lzr.com.cn/wlpd/HD/live.m3u8" },
  { name: "Love Nature 1080P", cat: "电影文旅", url: "https://mumbai-edge.smartplaytv.in/LoveNature/index.m3u8" },
  { name: "金砖中文 1080P", cat: "电影文旅", url: "https://chibrics.mediacdn.ru/cdn/brics/chinese/playlist.m3u8" },
  { name: "BabyFirst 少儿", cat: "少儿自然", url: "https://cdn.fast.jwp.services/v1/channel/1_jB6940Ei_TvhvIHDL/manifest.m3u8" },
  { name: "大爱电视 HD", cat: "少儿自然", url: "https://pull.daaiplus.com/live-DAAIPLUS/live-DAAIPLUS_HD.m3u8" },
];
const CH_VER = "20261127-v5";
const DEAD_LIVE_PATTERNS = ["live.example.com", "ivi.bupt.edu.cn", "ali-m-l.cztv.com/channels/lantian/channel10/1080p.m3u8"];
function mergeLiveChannels(rawList) {
  const customCh = (Array.isArray(rawList) ? rawList : []).filter(
    (c) => c && c.url && !DEAD_LIVE_PATTERNS.some((bad) => String(c.url).includes(bad))
  );
  const seen = new Set(DEFAULT_CHANNELS.map((c) => c.url));
  return DEFAULT_CHANNELS.concat(customCh.filter((c) => !seen.has(c.url)).map((c) => ({ ...c, cat: c.cat || "自定义" })));
}
let channels = get("channels", null);
if (!channels || !channels.length || get("ch_ver", "") !== CH_VER) {
  channels = mergeLiveChannels(channels);
  set("channels", channels);
  set("ch_ver", CH_VER);
}
const saveChannels = () => set("channels", channels);
let curLiveCat = "全部";

function parseM3uLines(txt) {
  const lines = String(txt || "").split(/\r?\n/);
  const list = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (ln.startsWith("#EXTINF")) {
      const gm = ln.match(/group-title="([^"]*)"/i);
      const grp = gm ? gm[1].trim() : "";
      const nm = ln.split(",").slice(1).join(",").trim() || "频道" + (list.length + 1);
      const u = (lines[i + 1] || "").trim();
      if (u && !u.startsWith("#")) {
        list.push({ name: nm, url: u, cat: LIVE_CATS.includes(grp) ? grp : "自定义" });
        i++;
      }
    } else if (ln && !ln.startsWith("#") && /^https?:\/\//i.test(ln)) {
      list.push({ name: "频道" + (list.length + 1), url: ln, cat: "自定义" });
    }
  }
  return list;
}

function renderLive() {
  const counts = {};
  channels.forEach((c) => {
    const k = c.cat || "自定义";
    counts[k] = (counts[k] || 0) + 1;
  });
  const activeCat = curLiveCat === "全部" || counts[curLiveCat] ? curLiveCat : "全部";
  curLiveCat = activeCat;
  const shown = activeCat === "全部" ? channels : channels.filter((c) => (c.cat || "自定义") === activeCat);
  const catsHtml = LIVE_CATS.filter((cat) => cat === "全部" || counts[cat] > 0).map((cat) => {
    const n = cat === "全部" ? channels.length : counts[cat];
    return `<button class="m-chip ${activeCat === cat ? "active" : ""}" data-lcat="${cat}" type="button">${cat} (${n})</button>`;
  }).join("");
  $("#view").innerHTML = `
    <div class="section-title">${ico("tv")} 高清直播频道 (${shown.length})</div>
    <div class="live-cat-bar" id="liveCatBar">${catsHtml}</div>
    <div class="ch-grid" id="chGrid"></div>
    <button class="btn ghost block" id="addCh">${ico("plus")} 添加频道 / 导入 M3U 订阅链接</button>
    <div class="hint">已收录实测 HTTPS 频道，支持 M3U 订阅 URL 或文本批量导入。</div>`;
  $("#liveCatBar")?.querySelectorAll(".m-chip").forEach((b) => {
    b.onclick = () => { curLiveCat = b.dataset.lcat || "全部"; renderLive(); };
  });
  $("#chGrid").innerHTML = shown.map((c, i) => `<div class="ch" data-i="${i}"><span class="dot"></span><span>${esc(c.name)}</span></div>`).join("") || `<div class="empty">当前分类暂无频道</div>`;
  $("#chGrid").querySelectorAll(".ch").forEach((el) => el.onclick = () => {
    const c = shown[+el.dataset.i];
    play(c.name, c.url, shown.map((x) => ({ name: x.name, url: x.url })), +el.dataset.i, "", 0, true);
  });
  $("#addCh").onclick = async () => {
    if (!(await modal("添加频道 / 导入 M3U 订阅", `
      <div class="form" style="margin:0;border:none;padding:0">
        <label>M3U 订阅链接（可选，自动拉取并按分类归档）</label><input id="mSubUrl" placeholder="https://.../cn.m3u">
        <label>频道名称（单个添加）</label><input id="mName" placeholder="如 CCTV-9">
        <label>播放地址（m3u8 / flv）</label><input id="mUrl" placeholder="https://...m3u8">
        <label>或粘贴 M3U 列表文本</label><textarea id="mM3u" placeholder="#EXTINF:-1,频道名&#10;https://...m3u8"></textarea>
      </div>`))) return;
    const subUrl = $("#mSubUrl")?.value.trim(), name = $("#mName")?.value.trim(), url = $("#mUrl")?.value.trim(), m3u = $("#mM3u")?.value.trim();
    if (subUrl) {
      toast("正在拉取订阅列表…");
      try {
        const txt = await fetchText(subUrl, 10000);
        const parsed = parseM3uLines(txt);
        const seen = new Set(channels.map((x) => x.url));
        const fresh = parsed.filter((x) => !seen.has(x.url));
        channels = channels.concat(fresh);
        saveChannels(); renderLive(); toast(`已导入 ${fresh.length} 个新频道`);
      } catch (e) { toast("订阅拉取失败：" + e.message); }
    } else if (m3u) {
      const parsed = parseM3uLines(m3u);
      const seen = new Set(channels.map((x) => x.url));
      const fresh = parsed.filter((x) => !seen.has(x.url));
      channels = channels.concat(fresh);
      saveChannels(); renderLive(); toast(`已导入 ${fresh.length} 个频道`);
    } else if (name && url) {
      channels.push({ name, url, cat: "自定义" }); saveChannels(); renderLive(); toast("频道已添加");
    } else toast("请填写完整信息");
  };
}

/* ============ 13. ⚡ 傻瓜式万能导源中心（片源 / 多仓 / 直播 / 音乐源 / 歌单一键自动识别测速） ============ */
async function handleUniversalSourceImport(rawText, sourceLabel = "输入内容") {
  const text = String(rawText || "").trim();
  if (!text) {
    toast("未检测到有效内容，请粘贴链接、配置文本或选择文件");
    return false;
  }
  toast(`正在智能嗅探${sourceLabel}…`, 4000);
  try {
    const parsed = await NovaImporter.parseAny(text, {
      fetchText: (u, o) => NovaLocal.fetchText(u, o),
      autoFollowRepos: 3,
    });

    if (parsed.kind === "empty") {
      const maybeObj = NovaImporter.parseLooseJson(text);
      if (maybeObj && (maybeObj.data || maybeObj.music_favs || maybeObj.history)) {
        restore(maybeObj);
        toast("识别为星隅完整备份文件，已成功恢复全部收藏与记录！", 2800);
        if (routes[currentRoute]) routes[currentRoute]();
        return true;
      }
      toast("未识别到支持的片源、音乐源、直播源或歌单链接", 2600);
      return false;
    }

    if (parsed.kind === "playlist" && parsed.playlistShare) {
      await executePlaylistImportText(parsed.playlistShare);
      return true;
    }

    const reportParts = [];
    let needProbeVod = false;

    if (parsed.vodSources.length > 0) {
      const merged = NovaImporter.dedupeVodSources(getVodSources(), parsed.vodSources);
      saveVodSources(merged.list);
      reportParts.push(`影视源 +${merged.addedCount}（共 ${merged.totalCount} 个）`);
      needProbeVod = parsed.vodSources.length > 0;
    }

    if (parsed.musicSources.length > 0) {
      const mRes = NovaLocal.addCustomMusicSources(parsed.musicSources);
      reportParts.push(`音乐源 +${mRes.addedCount}`);
    }

    if (parsed.liveChannels.length > 0) {
      const seen = new Set(channels.map((c) => c.url));
      const fresh = parsed.liveChannels
        .filter((c) => c && c.url && !seen.has(c.url))
        .map((c) => ({ name: c.name, url: c.url, cat: LIVE_CATS.includes(c.group) ? c.group : "自定义" }));
      if (fresh.length) {
        channels = channels.concat(fresh);
        saveChannels();
      }
      reportParts.push(`直播频道 +${fresh.length}`);
    }

    updateTopbar();
    if (needProbeVod) {
      toast(`已导入：${reportParts.join("，")}，正在自动测速排优…`, 3500);
      await runQuickSourceProbeAndClean(false);
    } else {
      toast(`导入成功：${reportParts.join("，") || parsed.summary}`, 3000);
    }
    if (routes[currentRoute]) routes[currentRoute]();
    return true;
  } catch (e) {
    toast("导源解析异常：" + (e.message || "请检查格式"), 2800);
    return false;
  }
}

async function runQuickSourceProbeAndClean(removeDead = false) {
  const cur = getVodSources();
  if (!cur.length) return;
  toast(`正在并发测速 ${cur.length} 个影视片源…`, 5000);
  const res = await NovaImporter.probeVodSources(
    cur,
    (u, o) => NovaLocal.fetchText(u, o),
    {
      concurrency: 8,
      timeoutMs: 7500,
      autoDisableDead: true,
      onProgress: (done, total) => {
        if (done % 6 === 0 || done === total) {
          toast(`片源测速体检中 (${done}/${total})…`, 1400);
        }
      },
    }
  );
  let nextList = res.list;
  if (removeDead && res.aliveCount > 0) {
    nextList = nextList.filter((s) => s.alive);
  }
  saveVodSources(nextList);
  updateTopbar();
  toast(
    removeDead
      ? `体检清理完成：保留 ${nextList.length} 个极速活源，已清除 ${res.deadCount} 个失效死源`
      : `测速完成：${res.aliveCount} 个活源已按速度置顶，${res.deadCount} 个失效源已自动停用`,
    3000
  );
}

function triggerLocalSourceFilePick() {
  const fileIn = $("#globalSourceFileIn");
  if (!fileIn) return;
  fileIn.value = "";
  fileIn.onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const txt = await f.text();
      $("#modal")?.classList.add("hidden");
      await handleUniversalSourceImport(txt, `文件「${f.name}」`);
    } catch (err) {
      toast("读取文件失败：" + (err.message || "编码不支持"));
    }
    fileIn.value = "";
  };
  fileIn.click();
}

async function openSmartImporterModal() {
  const vodCnt = getVodSources().length;
  const aliveVodCnt = NovaLocal.selectActiveVodSources(getVodSources(), isAdultAllowed()).length;
  const musicCnt = NovaLocal.getMusicSources().filter((s) => s.enabled !== false).length;

  const html = `
    <div style="text-align:left">
      <div class="hint" style="font-size:12.5px;line-height:1.6;margin-bottom:10px">
        无需区分格式！随便粘贴 <strong>TVBox 单仓/多仓链接或 JSON</strong>、<strong>微信群转发的采集接口链接</strong>、<strong>M3U/TXT 直播源</strong>、<strong>Meting 音乐源</strong> 或 <strong>网易云/QQ歌单分享口令</strong>，全部自动识别并测速去死源：
      </div>
      <textarea id="smartImportInput" class="pl-import-area" style="min-height:108px" placeholder="在此粘贴任意片源链接、JSON 文本、Meting 音乐接口或歌单分享口令…"></textarea>
      <div class="importer-quick-grid">
        <button type="button" class="btn ghost" id="btnPickImportFile">${ico("folder")} 选手机本地文件</button>
        <button type="button" class="btn ghost" id="btnReadClipImport">${ico("bolt")} 读剪贴板直接导</button>
        <button type="button" class="btn ghost" id="btnSyncCuratedSrc">${ico("cloud")} 一键同步精选源</button>
        <button type="button" class="btn ghost" id="btnOpenSrcManage">${ico("database")} 管理源 (${aliveVodCnt}/${vodCnt})</button>
      </div>
      <div class="hint" style="margin-top:10px;font-size:11.5px">
        当前生效：${aliveVodCnt} 个影视源 · ${musicCnt} 个无损/聚合音乐源 · ${channels.length} 个直播频道
      </div>
    </div>`;

  const p = modal("⚡ 万能傻瓜式导源中心", html);
  const okBtn = $("#modalOk");
  if (okBtn) okBtn.textContent = "智能识别并导入";

  setTimeout(() => {
    $("#btnPickImportFile")?.addEventListener("click", () => triggerLocalSourceFilePick());
    $("#btnReadClipImport")?.addEventListener("click", async () => {
      try {
        const clip = await navigator.clipboard.readText();
        if (!clip || !clip.trim()) {
          toast("剪贴板为空或系统限制读取，请长按上方输入框粘贴");
          $("#smartImportInput")?.focus();
          return;
        }
        const inp = $("#smartImportInput");
        if (inp) inp.value = clip;
        $("#modal")?.classList.add("hidden");
        await handleUniversalSourceImport(clip, "剪贴板");
      } catch {
        toast("请长按上方输入框点击「粘贴」，再点下方导入");
        $("#smartImportInput")?.focus();
      }
    });
    $("#btnSyncCuratedSrc")?.addEventListener("click", async () => {
      $("#modal")?.classList.add("hidden");
      toast("正在同步云端精选片源库…", 4500);
      const syncRes = await NovaLocal.syncCuratedVodSubscriptions(getVodSources(), []);
      saveVodSources(syncRes.list);
      await runQuickSourceProbeAndClean(false);
      if (routes[currentRoute]) routes[currentRoute]();
    });
    $("#btnOpenSrcManage")?.addEventListener("click", () => {
      $("#modal")?.classList.add("hidden");
      openVodSourceManagerModal();
    });
  }, 0);

  const confirmed = await p;
  if (!confirmed) return;
  const val = ($("#smartImportInput")?.value || "").trim();
  if (!val) {
    toast("请先粘贴内容，或点击「选手机本地文件 / 一键同步精选源」");
    return;
  }
  await handleUniversalSourceImport(val, "粘贴内容");
}

async function openVodSourceManagerModal() {
  const renderRows = () => {
    const box = $("#vodSrcManageBox");
    if (!box) return;
    const list = getVodSources();
    if (!list.length) {
      box.innerHTML = '<div class="empty">暂无片源，请点击同步精选源</div>';
      return;
    }
    box.innerHTML = list.map((s, idx) => {
      const dotCls = s.alive === true ? "alive" : (s.alive === false ? "dead" : "");
      const msHtml = s.alive === true && s.latency < 9999
        ? `<span class="src-ms">${s.latency}ms</span>`
        : (s.alive === false ? `<span class="src-ms dead">失效</span>` : "");
      const adultTag = NovaImporter.isAdultSource(s) ? `<span class="badge gray" style="font-size:10px">18+</span>` : "";
      return `
        <div class="src-manage-row">
          <span class="src-dot ${dotCls}"></span>
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:600;display:flex;align-items:center;gap:5px;flex-wrap:wrap">
              <span>${esc(s.name)}</span>${adultTag}${msHtml}
            </div>
            <div class="hint" style="margin:2px 0 0;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.api)}</div>
          </div>
          <button type="button" class="btn ghost" data-toggle-src="${idx}" style="padding:4px 9px;font-size:11.5px">${s.enabled !== false ? "已启用" : "已停用"}</button>
          <button type="button" class="btn ghost danger" data-del-src="${idx}" style="padding:4px 8px;font-size:11.5px">删</button>
        </div>`;
    }).join("");

    box.querySelectorAll("[data-toggle-src]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.toggleSrc);
        const cur = getVodSources().slice();
        if (!cur[i]) return;
        cur[i] = { ...cur[i], enabled: cur[i].enabled === false };
        saveVodSources(cur);
        updateTopbar();
        renderRows();
      };
    });
    box.querySelectorAll("[data-del-src]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.delSrc);
        const cur = getVodSources().slice();
        cur.splice(i, 1);
        saveVodSources(cur);
        updateTopbar();
        renderRows();
      };
    });
  };

  const p = modal("影视片源体检与管理", `
    <div style="text-align:left">
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
        <button type="button" class="btn primary" id="btnProbeAllSrc" style="padding:6px 11px;font-size:12px">${ico("bolt")} 全源测速排优</button>
        <button type="button" class="btn ghost danger" id="btnCleanDeadSrc" style="padding:6px 11px;font-size:12px">${ico("trash")} 一键清理死源</button>
        <button type="button" class="btn ghost" id="btnResetBuiltinSrc" style="padding:6px 11px;font-size:12px">恢复内置25源</button>
      </div>
      <div class="src-manage-list" id="vodSrcManageBox"></div>
    </div>`);

  const cancelBtn = $("#modalCancel");
  if (cancelBtn) cancelBtn.style.display = "none";
  const okBtn = $("#modalOk");
  if (okBtn) okBtn.textContent = "完成";

  setTimeout(() => {
    renderRows();
    $("#btnProbeAllSrc")?.addEventListener("click", async () => {
      await runQuickSourceProbeAndClean(false);
      renderRows();
    });
    $("#btnCleanDeadSrc")?.addEventListener("click", async () => {
      await runQuickSourceProbeAndClean(true);
      renderRows();
    });
    $("#btnResetBuiltinSrc")?.addEventListener("click", () => {
      const merged = NovaImporter.dedupeVodSources(BUILTIN_VOD_SOURCES, getVodSources());
      saveVodSources(merged.list.map((s) => ({ ...s, enabled: true })));
      updateTopbar();
      renderRows();
      toast("已恢复并合并内置 25 路精选源");
    });
  }, 0);

  await p;
  if (routes[currentRoute]) routes[currentRoute]();
}

async function openMusicSourceManagerModal() {
  const renderRows = () => {
    const box = $("#musicSrcManageBox");
    if (!box) return;
    const list = NovaLocal.getMusicSources();
    box.innerHTML = list.map((s, idx) => `
      <div class="src-manage-row">
        <span class="src-dot ${s.enabled !== false ? "alive" : ""}"></span>
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:600">${esc(s.name)}</div>
          <div class="hint" style="margin:2px 0 0;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.api)}</div>
        </div>
        <button type="button" class="btn ghost" data-mtoggle="${idx}" style="padding:4px 9px;font-size:11.5px">${s.enabled !== false ? "已启用" : "已停用"}</button>
        ${!s.builtin ? `<button type="button" class="btn ghost danger" data-mdel="${idx}" style="padding:4px 8px;font-size:11.5px">删</button>` : ""}
      </div>`).join("");

    box.querySelectorAll("[data-mtoggle]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.mtoggle);
        const cur = NovaLocal.getMusicSources();
        if (!cur[i]) return;
        cur[i].enabled = cur[i].enabled === false;
        NovaLocal.saveMusicSources(cur);
        renderRows();
      };
    });
    box.querySelectorAll("[data-mdel]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.mdel);
        const cur = NovaLocal.getMusicSources();
        cur.splice(i, 1);
        NovaLocal.saveMusicSources(cur);
        renderRows();
      };
    });
  };

  const p = modal("无损音乐音源池管理", `
    <div style="text-align:left">
      <div class="hint" style="margin-bottom:10px;line-height:1.55">
        播放时优先请求无损 FLAC，当某首歌在主源无版权时会自动跨音源无缝切换；也可在导源中心粘贴任意第三方 Meting 接口地址扩充音源池。
      </div>
      <div class="src-manage-list" id="musicSrcManageBox"></div>
    </div>`);
  if ($("#modalCancel")) $("#modalCancel").style.display = "none";
  if ($("#modalOk")) $("#modalOk").textContent = "完成";
  setTimeout(renderRows, 0);
  await p;
  if (currentRoute === "me") renderMe();
}

/* ============ 14. WebDAV 原生免跨域自动同步 & 本地备份恢复 ============ */
function buildBackupPayloadObj() {
  return {
    version: 3,
    app: "NovaHub-v3.0.0",
    time: Date.now(),
    data: Object.fromEntries([K.SOURCE, ...SYNC_KEYS].map((k) => [k, get(k, null)])),
  };
}

function renderWebdav(_fromBack = false) {
  if (!_fromBack && currentRoute !== "webdav") pushView(() => renderWebdav(true));
  const d = get(K.WEBDAV, { url: "", user: "", pwd: "", auto: true });
  $("#view").innerHTML = `
    ${currentRoute !== "webdav" ? backBar("WebDAV 与本地备份") : ""}
    <div class="section-title">${ico("cloud")} WebDAV 自动云备份（坚果云 / Alist / 家庭 NAS）</div>
    <div class="form">
      <label>服务器地址</label><input id="davUrl" value="${esc(d.url || "")}" placeholder="https://dav.jianguoyun.com/dav/NovaHub/">
      <label>账号</label><input id="davUser" value="${esc(d.user || "")}" autocomplete="username">
      <label>应用密码</label><input id="davPwd" type="password" value="${esc(d.pwd || "")}" autocomplete="current-password">
      <label style="display:flex;align-items:center;gap:8px;margin-top:8px;cursor:pointer">
        <input id="davAuto" type="checkbox" style="width:auto" ${d.auto !== false ? "checked" : ""}>
        <span>收藏歌单或观看进度变动时自动静默备份至 WebDAV</span>
      </label>
      <div class="hint">凭据仅保存在本机，APK 内通过原生通道直连无任何跨域限制。</div>
    </div>
    <button class="btn primary block" id="davSave">保存连接配置</button>
    <div class="group">
      <div class="row" id="davExport"><span class="r-ico">${ico("upload")}</span><div class="r-main"><div class="r-title">立即上传备份至 WebDAV</div><div class="r-sub">同步片源、歌单、收藏与观看进度到云端</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
      <div class="row" id="davImport"><span class="r-ico">${ico("download")}</span><div class="r-main"><div class="r-title">从 WebDAV 恢复数据</div><div class="r-sub">拉取云端备份并智能合并至本机</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
    </div>
    <div class="section-title">${ico("save")} 手机本地文件备份</div>
    <div class="group">
      <div class="row" id="locExport"><span class="r-ico">${ico("save")}</span><div class="r-main"><div class="r-title">导出 JSON 完整备份文件</div><div class="r-sub">打包全部好用的片源、音乐收藏与观看进度</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
      <div class="row" id="locImport"><span class="r-ico">${ico("folder")}</span><div class="r-main"><div class="r-title">从手机本地 JSON 文件恢复</div><div class="r-sub">选择之前导出的备份文件恢复</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
    </div>
    <input type="file" id="fileIn" accept=".json,application/json,*/*" style="display:none">`;

  const saveCfg = () => {
    const cfg = {
      url: $("#davUrl").value.trim(),
      user: $("#davUser").value.trim(),
      pwd: $("#davPwd").value,
      auto: !!$("#davAuto")?.checked,
    };
    set(K.WEBDAV, cfg);
    return cfg;
  };
  $("#davSave").onclick = () => { saveCfg(); toast("WebDAV 配置已保存"); };
  $("#davExport").onclick = async () => {
    const c = saveCfg();
    if (!c.url) return toast("请先填写 WebDAV 服务器地址");
    toast("正在上传备份至 WebDAV…");
    try {
      await NovaLocal.webdavPutBackup({ url: c.url, user: c.user, pass: c.pwd }, buildBackupPayloadObj());
      toast("WebDAV 云端备份成功！");
    } catch (e) {
      toast("上传失败：" + e.message, 2800);
    }
  };
  $("#davImport").onclick = async () => {
    const c = saveCfg();
    if (!c.url) return toast("请先填写 WebDAV 服务器地址");
    toast("正在从 WebDAV 拉取备份…");
    try {
      const obj = await NovaLocal.webdavGetBackup({ url: c.url, user: c.user, pass: c.pwd });
      restore(obj);
      toast("WebDAV 数据已成功合并恢复！");
    } catch (e) {
      toast("恢复失败：" + e.message, 2800);
    }
  };
  $("#locExport").onclick = () => {
    const json = JSON.stringify(buildBackupPayloadObj(), null, 2);
    const fname = "novahub-v3-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("备份文件已生成下载");
  };
  $("#locImport").onclick = () => $("#fileIn").click();
  $("#fileIn").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      restore(JSON.parse(await f.text()));
      toast("本地备份数据已恢复");
    } catch {
      toast("JSON 备份文件解析失败");
    }
    e.target.value = "";
  };
}

function restore(obj) {
  const d = obj.data || obj;
  if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("备份格式无效");
  const merged = NovaHistory.merge(historyState(), d);
  try {
    _isRestoring = true;
    for (const k of SYNC_KEYS) {
      if (d[k] !== undefined && d[k] !== null && !["history", "progress", "history_deleted", "history_cleared_at"].includes(k)) {
        set(k, d[k]);
      }
    }
    if (d.channels !== undefined && typeof mergeLiveChannels === "function") set("channels", mergeLiveChannels(d.channels));
    applyHistoryState(merged);
    if (d.music_fav && !d.music_favs) set("music_favs", d.music_fav);
    if (Array.isArray(d.source) && d.source.length) {
      const mSrc = NovaImporter.dedupeVodSources(getVodSources(), d.source);
      saveVodSources(mSrc.list);
    }
  } finally {
    _isRestoring = false;
  }
  updateTopbar();
}

/* ============ 15. 设置中心（万能导源英雄卡 + 5 大纯本地配置组） ============ */
function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return b + " B";
  if (b < 1048576) return (b / 1024).toFixed(1) + " KB";
  return (b / 1048576).toFixed(2) + " MB";
}

function renderMe() {
  const allVod = getVodSources();
  const activeVod = NovaLocal.selectActiveVodSources(allVod, isAdultAllowed());
  const musicSrcs = NovaLocal.getMusicSources();
  const activeMusicCnt = musicSrcs.filter((s) => s.enabled !== false).length;
  const favSongCnt = getMusicFavs().length;
  const favVodCnt = get(K.LIKE, []).length;
  const curConc = getVodConcurrency();
  const curTimeout = getVodTimeoutMs();
  const dav = get(K.WEBDAV, {});

  let notifyEnabled = true;
  if (window.NovaNative && typeof window.NovaNative.getNotificationStatus === "function") {
    try {
      const st = JSON.parse(window.NovaNative.getNotificationStatus() || "{}");
      notifyEnabled = !!st.enabled;
    } catch {}
  }

  $("#view").innerHTML = `
    <div class="importer-hero">
      <div class="importer-hero-head">
        <div class="importer-hero-title">${ico("bolt")} 万能傻瓜式导源中心</div>
        <span class="badge">纯本地 v3.0.0</span>
      </div>
      <div class="importer-hero-desc">
        手机复制链接或选本地文件即可自动识别：<strong>TVBox 单多仓 / 苹果CMS片源 / M3U直播 / Meting音乐源 / 网易QQ歌单</strong>，自动去重测速置顶活源。
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn primary" id="heroPasteImportBtn" style="flex:1.3">${ico("plus")} 粘贴链接 / 口令导入</button>
        <button class="btn ghost" id="heroFileImportBtn" style="flex:1">${ico("folder")} 选本地文件</button>
      </div>
      <div class="importer-quick-grid">
        <button class="btn ghost" id="heroSyncCuratedBtn">${ico("cloud")} 一键同步精选源</button>
        <button class="btn ghost" id="heroProbeCleanBtn">${ico("bolt")} 全源测速去死源</button>
      </div>
      <div class="importer-stat-bar">
        <span class="importer-stat-pill">活跃片源 ${activeVod.length} / ${allVod.length}</span>
        <span class="importer-stat-pill">无损音源 ${activeMusicCnt} 路</span>
        <span class="importer-stat-pill">直播 ${channels.length} 台</span>
        <span class="importer-stat-pill">收藏 ${favSongCnt} 曲 · ${favVodCnt} 剧</span>
      </div>
    </div>

    <div class="section-title">1. 片源与搜索偏好</div>
    <div class="group">
      <div class="row" id="rowManageVodSrc">
        <span class="r-ico">${ico("database")}</span>
        <div class="r-main">
          <div class="r-title">影视片源开关与测速体检</div>
          <div class="r-sub">当前启用 ${activeVod.length} 个片源，支持单源开关与一键清理失效死源</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <div class="row" id="rowVodPerf">
        <span class="r-ico">${ico("film")}</span>
        <div class="r-main">
          <div class="r-title">多源并发路数与超时阈值</div>
          <div class="r-sub">当前：${curConc} 路并发 · 单源超时 ${(curTimeout / 1000).toFixed(1)} 秒</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <div class="row" id="toggleAdultRow" role="switch" aria-checked="${isAdultAllowed() ? "true" : "false"}">
        <span class="r-ico">${ico("film")}</span>
        <div class="r-main">
          <div class="r-title">显示 18+ 敏感内容</div>
          <div class="r-sub">${isAdultAllowed() ? "已开启完整片源与分类显示（仅本机生效）" : "已自动隔离并隐藏成人采集站与敏感分类"}</div>
        </div>
        <span class="nh-toggle ${isAdultAllowed() ? "on" : ""}" aria-hidden="true"></span>
      </div>
    </div>

    <div class="section-title">2. 无损音乐与追更提醒</div>
    <div class="group">
      <div class="row" id="rowMusicBr">
        <span class="r-ico">${ico("headphones")}</span>
        <div class="r-main">
          <div class="r-title">默认音乐播放音质</div>
          <div class="r-sub">当前：${M_BR_OPTS.find((x) => x.v === mBr)?.label || "无损 FLAC"}（已默认解锁最高无损）</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <div class="row" id="rowManageMusicSrc">
        <span class="r-ico">${ico("music")}</span>
        <div class="r-main">
          <div class="r-title">音乐音源池管理</div>
          <div class="r-sub">已启用 ${activeMusicCnt} 路音源（酷我无损 + GDStudio + Meting 自动换源）</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <div class="row" id="rowImportPlaylist">
        <span class="r-ico">${ico("queue")}</span>
        <div class="r-main">
          <div class="r-title">导入网易云 / QQ 音乐歌单</div>
          <div class="r-sub">当前已收藏 ${favSongCnt} 首歌曲（完整保留个人歌单）</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      ${isAppClient() ? `
      <div class="row" id="rowNotifyPerm">
        <span class="r-ico">${ico("bell")}</span>
        <div class="r-main">
          <div class="r-title">追剧新集数 & 新版本状态栏通知</div>
          <div class="r-sub">${notifyEnabled ? "系统通知已开启（后台自动检查收藏剧集更新与新版本）" : "通知权限未开启，点击前往系统设置开启"}</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>` : ""}
    </div>

    <div class="section-title">3. 手机缓存空间与云同步备份</div>
    <div class="group">
      <div class="row" id="rowClearTempCache">
        <span class="r-ico">${ico("wave")}</span>
        <div class="r-main">
          <div class="r-title">清理临时片单与歌词缓存（不伤收藏）</div>
          <div class="r-sub" id="cacheSizeSub">正在统计本机 IndexedDB 缓存占用…</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <div class="row" id="goWebdav">
        <span class="r-ico">${ico("cloud")}</span>
        <div class="r-main">
          <div class="r-title">WebDAV 自动云同步 & 本地 JSON 备份</div>
          <div class="r-sub">${dav && dav.url ? "已配置 WebDAV：" + dav.url : "支持坚果云 / NAS 自动备份与手机本地文件恢复"}</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
    </div>

    <div class="section-title">4. 版本更新与维护</div>
    <div class="group">
      ${window.NovaNative && typeof window.NovaNative.checkUpdate === "function" ? `
      <div class="row" id="checkApkUpdate">
        <span class="r-ico">${ico("download")}</span>
        <div class="r-main">
          <div class="r-title">检查客户端 APK 新版本</div>
          <div class="r-sub" id="apkVerSub">正在读取原生壳版本…</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>` : ""}
      <div class="row" id="refreshWebHotfix">
        <span class="r-ico">${ico("bolt")}</span>
        <div class="r-main">
          <div class="r-title">检查免重装网页界面热更新</div>
          <div class="r-sub" id="webAssetVerSub">当前版本：${WEB_VERSION}（同源本地离线秒开已启用）</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <div class="row danger" id="clearAll">
        <span class="r-ico">${ico("trash")}</span>
        <div class="r-main"><div class="r-title">恢复出厂默认数据</div><div class="r-sub">清空自定义数据并恢复初始精选片源与默认歌单</div></div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
    </div>

    <div class="hint" style="text-align:center;padding:8px 0 18px">
      NovaHub · 星隅 ${WEB_VERSION} 纯本地无后台旗舰版 · 影视放映 & 无损音乐双核驱动
    </div>`;

  NovaLocal.NovaCache.stats().then((st) => {
    const el = $("#cacheSizeSub");
    if (!el) return;
    el.textContent = `临时缓存：${formatBytes(st.totalBytes)}（${st.totalEntries} 项） · 收藏与配置：${formatBytes(st.localStorageBytes)}`;
  }).catch(() => {});

  $("#heroPasteImportBtn")?.addEventListener("click", openSmartImporterModal);
  $("#heroFileImportBtn")?.addEventListener("click", triggerLocalSourceFilePick);
  $("#heroSyncCuratedBtn")?.addEventListener("click", async () => {
    toast("正在拉取精选片源库…", 4000);
    const syncRes = await NovaLocal.syncCuratedVodSubscriptions(getVodSources(), []);
    saveVodSources(syncRes.list);
    await runQuickSourceProbeAndClean(false);
    renderMe();
  });
  $("#heroProbeCleanBtn")?.addEventListener("click", async () => {
    await runQuickSourceProbeAndClean(false);
    renderMe();
  });

  $("#rowManageVodSrc")?.addEventListener("click", openVodSourceManagerModal);
  $("#rowVodPerf")?.addEventListener("click", async () => {
    const ok = await modal("多源并发与超时设置", `
      <div class="form" style="margin:0;border:none;padding:0;text-align:left">
        <label>搜索并发片源路数</label>
        <select id="selVodConc" class="ui-select" style="width:100%">
          <option value="4" ${curConc === 4 ? "selected" : ""}>4 路（省流稳健）</option>
          <option value="8" ${curConc === 8 ? "selected" : ""}>8 路（推荐均衡）</option>
          <option value="12" ${curConc === 12 ? "selected" : ""}>12 路（极速狂暴）</option>
        </select>
        <label style="margin-top:10px">单片源等待超时阈值</label>
        <select id="selVodTimeout" class="ui-select" style="width:100%">
          <option value="3500" ${curTimeout === 3500 ? "selected" : ""}>3.5 秒（快源优先，不等待慢站）</option>
          <option value="5000" ${curTimeout === 5000 ? "selected" : ""}>5.0 秒（推荐标准）</option>
          <option value="8000" ${curTimeout === 8000 ? "selected" : ""}>8.0 秒（弱网兼容）</option>
        </select>
      </div>`);
    if (!ok) return;
    set(VOD_CONCURRENCY_KEY, Number($("#selVodConc")?.value || 8));
    set(VOD_TIMEOUT_KEY, Number($("#selVodTimeout")?.value || 5000));
    renderMe();
    toast("搜索并发策略已更新");
  });

  $("#toggleAdultRow")?.addEventListener("click", async () => {
    if (isAdultAllowed()) {
      setAdultAllowed(false);
      updateTopbar();
      renderMe();
      toast("已关闭并隐藏 18+ 内容");
      return;
    }
    const ok = await modal(
      "开启 18+ 内容显示",
      '<div class="hint" style="font-size:13px;line-height:1.7">开启后将展示片源中自带的成人与敏感分类，仅保存在当前手机本地。<br>请确认您已年满 18 周岁。</div>'
    );
    if (!ok) return;
    setAdultAllowed(true);
    updateTopbar();
    renderMe();
    toast("已开启 18+ 内容显示");
  });

  $("#rowMusicBr")?.addEventListener("click", async () => {
    const ok = await modal("默认音乐播放音质", `
      <div class="form" style="margin:0;border:none;padding:0;text-align:left">
        <label>选择默认首选音质（曲源不支持时会自动平滑降级）</label>
        <select id="selDefMusicBr" class="ui-select" style="width:100%">
          ${M_BR_OPTS.map((o) => `<option value="${o.v}" ${mBr === o.v ? "selected" : ""}>${o.label}</option>`).join("")}
        </select>
      </div>`);
    if (!ok) return;
    await changeBr($("#selDefMusicBr")?.value || "999");
    renderMe();
  });

  $("#rowManageMusicSrc")?.addEventListener("click", openMusicSourceManagerModal);
  $("#rowImportPlaylist")?.addEventListener("click", () => openPlaylistImportModal(""));

  $("#rowNotifyPerm")?.addEventListener("click", () => {
    if (!notifyEnabled) {
      window.NovaNative?.openNotificationSettings?.();
    } else {
      NovaLocal.syncNativeWatchList(get(K.LIKE, []), getVodSources());
      window.NovaNative?.showLocalNotification?.("NovaHub 追更提醒已就绪", `正在为您后台守护 ${favVodCnt} 部收藏剧集与版本更新`);
      toast("已发送测试通知到手机顶部状态栏");
    }
  });

  $("#rowClearTempCache")?.addEventListener("click", async () => {
    await NovaLocal.NovaCache.clearTemp();
    _searchCache.clear();
    toast("临时片单与歌词缓存已清空（歌单与收藏毫发无损）");
    renderMe();
  });

  $("#goWebdav")?.addEventListener("click", () => renderWebdav(false));

  if ($("#checkApkUpdate") && window.NovaNative) {
    try {
      const ver = window.NovaNative.getAppVersion ? window.NovaNative.getAppVersion() : "v3.0.0";
      $("#apkVerSub").textContent = `当前客户端壳版本：${ver}（直连 GitHub Releases 检测更新）`;
    } catch {}
    $("#checkApkUpdate").onclick = () => {
      try { window.NovaNative.checkUpdate(); } catch { toast("触发更新检查失败"); }
    };
  }

  if (window.NovaNative && typeof window.NovaNative.getWebAssetVersion === "function") {
    try {
      const wInfo = JSON.parse(window.NovaNative.getWebAssetVersion() || "{}");
      if (wInfo.version && $("#webAssetVerSub")) {
        $("#webAssetVerSub").textContent = `当前界面版本：${wInfo.version} (${wInfo.source === "hotfix" ? "已应用云端热更包" : "APK内置离线秒开包"})`;
      }
    } catch {}
  }

  $("#refreshWebHotfix")?.addEventListener("click", () => {
    if (window.NovaNative && typeof window.NovaNative.checkWebHotfix === "function") {
      toast("正在检查云端最新网页热更新包…");
      window.NovaNative.checkWebHotfix(true);
    } else {
      toast("正在刷新最新界面…");
      location.replace(location.pathname + "?t=" + Date.now());
    }
  });

  $("#clearAll")?.addEventListener("click", async () => {
    if (await modal("恢复出厂默认", "将清空自定义缓存并恢复为内置 25 路精选片源与初始歌单备份，确定继续？")) {
      await NovaLocal.NovaCache.clearTemp();
      localStorage.clear();
      for (const k of Object.keys(_mem)) delete _mem[k];
      if (typeof window.applyNovaV3SeedIfEmpty === "function") window.applyNovaV3SeedIfEmpty();
      sources = BUILTIN_VOD_SOURCES.slice();
      set(K.SOURCE, sources);
      channels = DEFAULT_CHANNELS.slice();
      saveChannels();
      updateTopbar();
      renderMe();
      toast("已恢复初始默认配置与初始歌单");
    }
  });
}

/* ============ 16. 双模块悬浮球 & 媒体直链下载 ============ */
const FAB_META = {
  vod: { icon: "film", label: "影视放映" },
  music: { icon: "music", label: "无损音乐" },
  audio: { icon: "headphones", label: "有声听书" },
};
function syncModeFab() {
  const fab = $("#modeFab");
  const btn = $("#fabBtn");
  const menu = $("#fabMenu");
  if (!fab || !btn || !menu) return;
  const inFsLayer = !$("#playerLayer").classList.contains("hidden");
  fab.classList.toggle("edge-hidden", inFsLayer);
  if (inFsLayer) menu.classList.add("hidden");
  btn.innerHTML = ico(FAB_META[appMode]?.icon || "film");
  menu.querySelectorAll(".fab-item").forEach((el) => {
    const m = el.dataset.mode;
    if (!FAB_META[m]) return;
    el.innerHTML = `${ico(FAB_META[m].icon)}<span>${FAB_META[m].label}</span>`;
    el.classList.toggle("active", m === appMode);
  });
}

function sanitizeDownloadName(name, fallback = "novahub-media") {
  const cleaned = String(name || "").replace(/[\\/:*?"<>|\r\n\x00-\x1f]+/g, "_").trim();
  return cleaned || fallback;
}
function triggerBrowserFileDownload(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
function enqueueNativeOrBrowserDownload(rawUrl, filename) {
  const safeName = sanitizeDownloadName(filename);
  if (window.NovaNative && typeof window.NovaNative.downloadMedia === "function") {
    try {
      if (window.NovaNative.downloadMedia(rawUrl, safeName)) {
        toast(`已加入系统下载队列：${safeName}`);
        return;
      }
    } catch {}
  }
  triggerBrowserFileDownload(rawUrl, safeName);
  toast(`已开始下载：${safeName}`);
}

async function downloadMusicTrack(song) {
  if (!song) return;
  toast("正在解析无损音频下载直链…");
  try {
    const playUrl = ensureHttpsAudio(await resolveSongUrl(song));
    if (!playUrl) return toast("暂无可下载的音频直链");
    const extMatch = playUrl.match(/\.(flac|mp3|m4a|aac|ogg|wav)(\?|$)/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : (mBr === "999" ? "flac" : "mp3");
    enqueueNativeOrBrowserDownload(playUrl, `${song.name || "歌曲"} - ${song.artist || "未知歌手"}.${ext}`);
  } catch (e) {
    toast("音频下载失败：" + (e.message || "网络异常"), 2400);
  }
}

async function downloadVodEpisode(title, epName, rawUrl) {
  if (!rawUrl) return toast("暂无可用下载链接");
  const baseName = `${title || "视频"} - ${epName || "正片"}`;
  const isHls = /\.m3u8(\?|$)/i.test(rawUrl);
  if (!isHls) {
    const extMatch = rawUrl.match(/\.(mp4|mkv|webm|flv|ts|m4v)(\?|$)/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : "mp4";
    enqueueNativeOrBrowserDownload(rawUrl, `${baseName}.${ext}`);
    return;
  }
  const ok = await modal("HLS 视频流下载", `
    <div style="text-align:left;font-size:13px;line-height:1.65">
      <div>当前剧集为 <code>M3U8</code> 分片流，可一键复制直链到系统浏览器 / 1DM / Seal 等高速下载器合并保存，或调用外部播放器缓存：</div>
      <input class="pl-import-input" style="margin-top:10px" readonly value="${esc(rawUrl)}">
    </div>`);
  const okBtn = $("#modalOk");
  if (okBtn) okBtn.textContent = "复制 M3U8 直链";
  if (ok) {
    try { await navigator.clipboard.writeText(rawUrl); toast("已复制 M3U8 直链"); } catch { toast(rawUrl, 3000); }
  }
}

/* ============ 音乐睡眠定时关闭 & 画中画悬浮歌词窗 ============ */
let mSleepMode = ""; // "" | "15" | "30" | "60" | "track"
let mSleepTimer = null;
let mSleepEndAt = 0;

function sleepLabel() {
  if (!mSleepMode) return "定时关闭";
  if (mSleepMode === "track") return "播完本曲";
  const left = Math.max(1, Math.ceil((mSleepEndAt - Date.now()) / 60000));
  return `${left}分后停`;
}
function clearSleepTimer() {
  clearTimeout(mSleepTimer);
  mSleepTimer = null; mSleepMode = ""; mSleepEndAt = 0;
  const b = $("#mSleepBtn"), t = $("#mSleepTxt");
  if (b) b.classList.remove("active");
  if (t) t.textContent = "定时关闭";
}
function cycleSleepTimer() {
  const order = ["", "15", "30", "60", "track"];
  const next = order[(order.indexOf(mSleepMode) + 1) % order.length];
  clearSleepTimer();
  mSleepMode = next;
  if (next === "15" || next === "30" || next === "60") {
    const mins = Number(next);
    mSleepEndAt = Date.now() + mins * 60000;
    mSleepTimer = setTimeout(() => {
      audioEl.pause();
      clearSleepTimer();
      toast("定时结束，已暂停播放");
    }, mins * 60000);
    toast(`已设定 ${mins} 分钟后停止播放`);
  } else if (next === "track") {
    toast("已设定播完当前曲目后停止");
  } else {
    toast("已关闭睡眠定时");
  }
  const b = $("#mSleepBtn"), t = $("#mSleepTxt");
  if (b) b.classList.toggle("active", !!mSleepMode);
  if (t) t.textContent = sleepLabel();
}

let pipActive = false, pipCanvas = null, pipCtx = null, pipVideo = null;
function drawPipLyrics() {
  if (!pipCtx || !pipCanvas) return;
  const w = pipCanvas.width, h = pipCanvas.height;
  pipCtx.fillStyle = "#0E1015";
  pipCtx.fillRect(0, 0, w, h);
  pipCtx.strokeStyle = "rgba(229,184,105,0.45)";
  pipCtx.lineWidth = 2;
  pipCtx.strokeRect(6, 6, w - 12, h - 12);

  const title = curSong ? `${curSong.name} · ${curSong.artist || ""}` : "NovaHub · 星隅";
  const curLine = activeLrcIdx >= 0 && curLyrics[activeLrcIdx] ? curLyrics[activeLrcIdx].text.replace(/\n/g, " ") : (curSong ? curSong.name : "暂无播放");
  const nextLine = activeLrcIdx >= 0 && curLyrics[activeLrcIdx + 1] ? curLyrics[activeLrcIdx + 1].text.replace(/\n/g, " ") : "";

  pipCtx.textAlign = "center";
  pipCtx.fillStyle = "#8C93A3";
  pipCtx.font = "500 18px sans-serif";
  pipCtx.fillText(title.slice(0, 32), w / 2, 42);

  pipCtx.fillStyle = "#E5B869";
  pipCtx.font = "700 26px sans-serif";
  pipCtx.fillText(curLine.slice(0, 26), w / 2, 102);

  if (nextLine) {
    pipCtx.fillStyle = "#B6BCC8";
    pipCtx.font = "400 18px sans-serif";
    pipCtx.fillText(nextLine.slice(0, 32), w / 2, 146);
  }
}

async function togglePipLyrics() {
  if (!("pictureInPictureEnabled" in document) || !document.pictureInPictureEnabled) {
    return toast("当前浏览器不支持画中画悬浮窗");
  }
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      return;
    }
    if (!pipCanvas) {
      pipCanvas = document.createElement("canvas");
      pipCanvas.width = 640; pipCanvas.height = 180;
      pipCtx = pipCanvas.getContext("2d");
      pipVideo = document.createElement("video");
      pipVideo.muted = true; pipVideo.playsInline = true;
      pipVideo.style.cssText = "position:fixed;left:-9999px;width:1px;height:1px;opacity:0";
      document.body.appendChild(pipVideo);
      pipVideo.addEventListener("enterpictureinpicture", () => { pipActive = true; $("#mPipBtn")?.classList.add("active"); });
      pipVideo.addEventListener("leavepictureinpicture", () => { pipActive = false; $("#mPipBtn")?.classList.remove("active"); });
    }
    drawPipLyrics();
    if (!pipVideo.srcObject) pipVideo.srcObject = pipCanvas.captureStream(5);
    await pipVideo.play();
    await pipVideo.requestPictureInPicture();
  } catch (e) {
    toast("悬浮窗开启失败：" + (e.message || "浏览器限制"), 2200);
  }
}


/* ============ 17. 原生热更新回调、追剧通知跳转与首屏秒开初始化 ============ */
window.__nhWebHotfixDone = async (res) => {
  if (!res) return;
  if (res.updated) {
    const ok = await modal(
      "发现最新界面热更新 (" + (res.version || "新版") + ")",
      `<div class="hint" style="font-size:13px;line-height:1.65">${esc(res.notes || "已完成静态包热更新下载")}。<br>点击确定立即无损刷新生效！</div>`
    );
    if (ok) location.reload();
  } else if (res.manual) {
    toast(res.ok ? `当前已是最新界面包 (${res.version || WEB_VERSION})` : ("热更检查失败：" + (res.error || "请检查网络")));
  }
};

window.__nhOpenWatchTarget = (target) => {
  const s = String(target || "");
  if (!s.startsWith("vod:")) return false;
  const parts = s.split(":");
  const srcId = parts[1] || "";
  const vodId = parts.slice(2).join(":");
  if (!vodId) return false;
  const liked = get(K.LIKE, []).find((x) => String(x.id) === String(vodId));
  if (appMode !== "vod") switchMode("vod", "home");
  openDetail(liked || { srcId, id: vodId, name: "追更剧集" });
  return true;
};

function dismissSplash(bootAt) {
  const splash = $("#nhSplash");
  if (!splash) return;
  const elapsed = performance.now() - bootAt;
  const wait = Math.max(0, 180 - elapsed);
  setTimeout(() => {
    splash.style.transition = "opacity 0.24s ease";
    splash.style.opacity = "0";
    setTimeout(() => splash.remove(), 250);
  }, wait);
}

/* ============ 17. 真人有声小说（纯听不看）模块 ============ */
const AUDIO_RATES = [1.0, 1.25, 1.5, 1.75, 2.0, 0.75];
const AUDIO_SLEEP_MODES = [0, -1, 15, 30, 60]; // 0=关, -1=播完本集, >0=分钟
const bookAudioEl = new Audio();
bookAudioEl.preload = "auto";
bookAudioEl.style.display = "none";
if (document.body) document.body.appendChild(bookAudioEl);

let curAudioCat = "hot";
let aIsSearch = false;
let aSearchQuery = "";
let aSearchList = [];
let aFeedCache = {};
let curAudioBook = null;
let curAudioChapters = [];
let curAudioPage = 1;
let curAudioPageSize = 50;
let curAudioTotal = 0;
let curAudioAsc = true;
let curAudioChapterIdx = -1;
let curAudioChapter = null;
let aPlayToken = 0;
let aPlaybackRate = Number(get("audio_rate", 1.0)) || 1.0;
if (!AUDIO_RATES.includes(aPlaybackRate)) aPlaybackRate = 1.0;
let aSleepMode = 0;
let aSleepEndAt = 0;
let aSleepTimer = null;
let _aLastSaveAt = 0;

const bookKey = (b) => (b ? `${b.source || "kuwo_album"}:${b.id || b.name}` : "");
const getAudioShelf = () => get("audio_shelf", []);
const isAudioInShelf = (b) => !!b && getAudioShelf().some((x) => bookKey(x) === bookKey(b));
const getAudioHist = () => get("audio_hist", []);
const getAudioProgMap = () => get("audio_prog", {});
const getAudioProg = (b) => (b ? (getAudioProgMap()[bookKey(b)] || null) : null);

function saveAudioProg(book, chapter, idx, page, asc, time, immediate = false) {
  if (!book || !chapter) return;
  const k = bookKey(book);
  const map = getAudioProgMap();
  map[k] = {
    chapterId: chapter.id,
    chapterName: chapter.name || "",
    idx: Math.max(0, Number(idx) || 0),
    page: Math.max(1, Number(page) || 1),
    asc: asc !== false,
    time: Math.max(0, Math.floor(Number(time) || 0)),
    duration: Math.max(0, Math.floor(Number(bookAudioEl.duration) || Number(chapter.duration) || 0)),
    at: Date.now(),
  };
  set("audio_prog", map);
  if (immediate) scheduleWebdavAutoSync();
}

function addAudioHist(book) {
  if (!book) return;
  const k = bookKey(book);
  const list = getAudioHist().filter((x) => bookKey(x) !== k);
  list.unshift({
    id: book.id,
    source: book.source,
    sourceName: book.sourceName || "",
    name: book.name,
    artist: book.artist || "",
    pic: book.pic || "",
    count: book.count || 0,
    desc: book.desc || "",
    at: Date.now(),
  });
  set("audio_hist", list.slice(0, 30));
}

function toggleAudioShelf(book) {
  if (!book) return false;
  const k = bookKey(book);
  let list = getAudioShelf();
  const exists = list.some((x) => bookKey(x) === k);
  if (exists) {
    list = list.filter((x) => bookKey(x) !== k);
    toast("已移出听书书架");
  } else {
    list.unshift({
      id: book.id,
      source: book.source,
      sourceName: book.sourceName || "",
      name: book.name,
      artist: book.artist || "",
      pic: book.pic || "",
      count: book.count || 0,
      desc: book.desc || "",
      at: Date.now(),
    });
    toast("已加入听书书架");
  }
  set("audio_shelf", list);
  return !exists;
}

function pauseAudiobook() {
  try {
    if (!bookAudioEl.paused) {
      if (curAudioBook && curAudioChapter && bookAudioEl.currentTime > 1) {
        saveAudioProg(curAudioBook, curAudioChapter, curAudioChapterIdx, curAudioPage, curAudioAsc, bookAudioEl.currentTime, true);
      }
      bookAudioEl.pause();
    }
  } catch {}
  if (currentRoute === "a_player") syncAudioPlayerUi();
  updateMiniBar();
}

function pauseMusicAndVideoForAudiobook() {
  try {
    const v = $("#video");
    if (v && !v.paused) v.pause();
  } catch {}
  try {
    if (!audioEl.paused) audioEl.pause();
  } catch {}
}

function audioSleepLabel() {
  if (aSleepMode === -1) return "播完本集";
  if (aSleepMode > 0 && aSleepEndAt > Date.now()) {
    return `${Math.max(1, Math.ceil((aSleepEndAt - Date.now()) / 60000))}分后停`;
  }
  return "定时关闭";
}

function cycleAudioSleepTimer() {
  const nextIdx = (AUDIO_SLEEP_MODES.indexOf(aSleepMode) + 1) % AUDIO_SLEEP_MODES.length;
  aSleepMode = AUDIO_SLEEP_MODES[nextIdx];
  clearTimeout(aSleepTimer);
  aSleepTimer = null;
  aSleepEndAt = 0;
  if (aSleepMode > 0) {
    aSleepEndAt = Date.now() + aSleepMode * 60000;
    aSleepTimer = setTimeout(() => {
      pauseAudiobook();
      aSleepMode = 0;
      aSleepEndAt = 0;
      toast("定时关闭已触发，已暂停听书");
      if (currentRoute === "a_player") syncAudioPlayerUi();
    }, aSleepMode * 60000);
    toast(`听书将在 ${aSleepMode} 分钟后自动暂停`);
  } else if (aSleepMode === -1) {
    toast("将在播完当前章节后自动暂停");
  } else {
    toast("已关闭定时暂停");
  }
  if (currentRoute === "a_player") syncAudioPlayerUi();
}

function syncAudioNativeAndSession() {
  if (!curAudioBook || !curAudioChapter) return;
  const durMs = isFinite(bookAudioEl.duration) && bookAudioEl.duration > 0 ? bookAudioEl.duration * 1000 : 0;
  const posMs = isFinite(bookAudioEl.currentTime) && bookAudioEl.currentTime > 0 ? bookAudioEl.currentTime * 1000 : 0;
  syncNativeMedia(curAudioBook.name || "有声听书", curAudioChapter.name || curAudioBook.artist || "", !bookAudioEl.paused, "audio", {
    lyric: curAudioChapter.name || "",
    coverUrl: curAudioBook.pic || "",
    positionMs: posMs,
    durationMs: durMs,
    speed: bookAudioEl.playbackRate || 1,
  });
  if ("mediaSession" in navigator) {
    try {
      const artUrl = curAudioBook.pic || (location.origin + location.pathname.replace(/[^/]*$/, "") + "icon.svg");
      navigator.mediaSession.metadata = new MediaMetadata({
        title: curAudioChapter.name || curAudioBook.name,
        artist: `${curAudioBook.name} · ${curAudioBook.artist || "有声书"}`,
        album: curAudioBook.name || "NovaHub 听书",
        artwork: [{ src: artUrl, sizes: artUrl.endsWith(".svg") ? "any" : "512x512", type: artUrl.endsWith(".svg") ? "image/svg+xml" : "image/jpeg" }],
      });
      navigator.mediaSession.playbackState = bookAudioEl.paused ? "paused" : "playing";
      navigator.mediaSession.setActionHandler("play", () => toggleAudiobookPlay(true));
      navigator.mediaSession.setActionHandler("pause", () => pauseAudiobook());
      navigator.mediaSession.setActionHandler("previoustrack", () => stepAudiobookChapter(-1));
      navigator.mediaSession.setActionHandler("nexttrack", () => stepAudiobookChapter(1));
    } catch {}
  }
}

function syncAudioPlayerUi() {
  const btn = $("#aPlayMain");
  const cov = $("#aCoverDisc");
  const rateBtn = $("#aRateBtn");
  const sleepBtn = $("#aSleepBtn");
  const sleepTxt = $("#aSleepTxt");
  if (btn) btn.innerHTML = ico(bookAudioEl.paused ? "play" : "pause");
  if (cov) cov.classList.toggle("playing", !bookAudioEl.paused);
  if (rateBtn) rateBtn.textContent = `${aPlaybackRate}x 倍速`;
  if (sleepBtn) sleepBtn.classList.toggle("active", aSleepMode !== 0);
  if (sleepTxt) sleepTxt.textContent = audioSleepLabel();
}

function toggleAudiobookPlay(forcePlay = false) {
  if (!curAudioBook || !curAudioChapter) return;
  if (forcePlay || bookAudioEl.paused) {
    pauseMusicAndVideoForAudiobook();
    bookAudioEl.playbackRate = aPlaybackRate;
    bookAudioEl.play().catch(() => toast("播放启动失败，请重试或切下一集"));
  } else {
    pauseAudiobook();
  }
}

async function playAudiobookChapter(book, chapters, idx, opts = {}) {
  const ch = chapters && chapters[idx];
  if (!book || !ch) return;
  pauseMusicAndVideoForAudiobook();
  const token = ++aPlayToken;
  curAudioBook = book;
  curAudioChapters = chapters;
  curAudioChapterIdx = idx;
  curAudioChapter = ch;
  if (opts.page) curAudioPage = opts.page;
  if (opts.pageSize) curAudioPageSize = opts.pageSize;
  if (opts.total !== undefined) curAudioTotal = opts.total;
  if (opts.asc !== undefined) curAudioAsc = opts.asc;
  const resumeSec = Math.max(0, Number(opts.resumeSec) || 0);

  addAudioHist(book);
  saveAudioProg(book, ch, idx, curAudioPage, curAudioAsc, resumeSec, false);

  try {
    bookAudioEl.pause();
    bookAudioEl.removeAttribute("src");
    bookAudioEl.load();
  } catch {}

  if (opts.openPlayer !== false) {
    go("a_player");
  } else {
    updateMiniBar();
    if (currentRoute === "a_player") renderAudioPlayer();
  }

  try {
    const res = await NovaLocal.resolveAudiobookTrackUrl(ch);
    if (token !== aPlayToken) return;
    const playUrl = ensureHttpsAudio(res?.url || ch.url || "");
    if (!playUrl) {
      toast("该集暂无可用音频流，尝试下一集…");
      setTimeout(() => { if (token === aPlayToken) stepAudiobookChapter(1); }, 900);
      return;
    }
    bookAudioEl.src = playUrl;
    bookAudioEl.playbackRate = aPlaybackRate;
    bookAudioEl.load();
    bookAudioEl.addEventListener("loadedmetadata", () => {
      if (token !== aPlayToken) return;
      bookAudioEl.playbackRate = aPlaybackRate;
      if (resumeSec > 1 && isFinite(bookAudioEl.duration) && resumeSec < bookAudioEl.duration - 2) {
        bookAudioEl.currentTime = resumeSec;
      }
      syncAudioPlayerUi();
    }, { once: true });
    await bookAudioEl.play();
    if (token !== aPlayToken) return;
    syncAudioPlayerUi();
    syncAudioNativeAndSession();
    updateMiniBar();
  } catch {
    if (token === aPlayToken) toast("该集音频加载受限，可点击下一集继续收听");
  }
}

async function stepAudiobookChapter(delta) {
  if (!curAudioBook) return;
  const nextIdx = curAudioChapterIdx + delta;
  if (nextIdx >= 0 && nextIdx < curAudioChapters.length) {
    playAudiobookChapter(curAudioBook, curAudioChapters, nextIdx, { openPlayer: currentRoute === "a_player" });
    return;
  }
  // 跨页自动翻页连播
  const nextPage = delta > 0 ? curAudioPage + 1 : curAudioPage - 1;
  if (nextPage < 1 || (delta > 0 && curAudioPage * curAudioPageSize >= curAudioTotal)) {
    toast(delta > 0 ? "已经是最后一集了" : "已经是第一集了");
    return;
  }
  toast(`正在加载第 ${nextPage} 页章节…`, 1400);
  try {
    const res = await NovaLocal.fetchAudiobookChapters(curAudioBook, {
      page: nextPage,
      pageSize: curAudioPageSize,
      asc: curAudioAsc,
    });
    if (!res.chapters.length) return toast("暂无更多章节");
    const targetIdx = delta > 0 ? 0 : res.chapters.length - 1;
    playAudiobookChapter(curAudioBook, res.chapters, targetIdx, {
      page: nextPage,
      pageSize: res.pageSize,
      total: res.total,
      asc: curAudioAsc,
      openPlayer: currentRoute === "a_player",
    });
  } catch {
    toast("加载相邻章节失败，请稍后重试");
  }
}

bookAudioEl.onplay = () => { syncAudioPlayerUi(); syncAudioNativeAndSession(); updateMiniBar(); };
bookAudioEl.onpause = () => { syncAudioPlayerUi(); syncAudioNativeAndSession(); updateMiniBar(); };
bookAudioEl.onended = () => {
  if (aSleepMode === -1) {
    aSleepMode = 0;
    toast("本集已播完，按定时设置自动暂停");
    syncAudioPlayerUi();
    return;
  }
  stepAudiobookChapter(1);
};
bookAudioEl.ontimeupdate = () => {
  const cur = bookAudioEl.currentTime || 0;
  const dur = isFinite(bookAudioEl.duration) && bookAudioEl.duration > 0 ? bookAudioEl.duration : 0;
  const now = Date.now();
  if (curAudioBook && curAudioChapter && cur > 1 && now - _aLastSaveAt >= 5000) {
    _aLastSaveAt = now;
    saveAudioProg(curAudioBook, curAudioChapter, curAudioChapterIdx, curAudioPage, curAudioAsc, cur, false);
  }
  if (currentRoute === "a_player" && dur) {
    const pct = (cur / dur) * 100;
    const seek = $("#aSeek");
    if (seek && !seek._dragging) {
      seek.value = String(Math.round(pct * 10));
      paintRange(seek, pct, getBufferedPct(bookAudioEl));
    }
    const curT = $("#aCurTime"), durT = $("#aDurTime");
    if (curT) curT.textContent = fmt(cur);
    if (durT) durT.textContent = fmt(dur);
  }
};

function renderAudiobookCards(container, books) {
  if (!container) return;
  if (!Array.isArray(books) || !books.length) {
    container.innerHTML = `<div class="empty">暂无相关有声小说，试试顶部搜索其他书名或主播</div>`;
    return;
  }
  container.innerHTML = "";
  books.forEach((b) => {
    const prog = getAudioProg(b);
    const card = document.createElement("div");
    card.className = "ab-row";
    const metaParts = [
      cleanArtistText(b.artist) || "真人演播",
      b.count ? `共${b.count}集` : "",
      b.sourceName || "",
    ].filter(Boolean);
    card.innerHTML = `
      ${b.pic ? `<img class="ab-cov" loading="lazy" src="${esc(b.pic)}" onerror="_imgPh(this,'headphones','ab-cov')">` : `<div class="ab-cov">${ico("headphones")}</div>`}
      <div class="ab-main">
        <div class="ab-title">${esc(b.name)}</div>
        <div class="ab-meta">${esc(metaParts.join(" · "))}</div>
        ${prog ? `<div class="ab-prog">上次听到：${esc(prog.chapterName || `第${prog.idx + 1}集`)} ${fmt(prog.time)}</div>`
          : (b.desc ? `<div class="ab-desc">${esc(b.desc.slice(0, 60))}</div>` : "")}
      </div>
      <span class="r-arrow">${ico("chevronRight")}</span>`;
    card.onclick = () => openAudiobookDetail(b);
    container.appendChild(card);
  });
  applyStagger(container);
}

async function searchAudiobooksView(q) {
  if (!q) return;
  cancelActiveSearch(true);
  const mine = ++viewRequest;
  const ac = new AbortController();
  _searchAbort = ac;
  setSearchLoading(true);
  const view = $("#view");
  if (view) view.innerHTML = `<div class="section-title">${ico("search")} 搜有声书：${esc(q)}</div>${renderSearchLoadingHtml(q, "正在并发检索酷我有声、网易云电台与喜马拉雅免费专辑…")}`;
  try {
    const list = await NovaLocal.searchAudiobooks(q, { limit: 30 });
    if (mine !== viewRequest || ac.signal.aborted) return;
    aSearchList = list;
    aIsSearch = true;
    aSearchQuery = q;
    if (appMode !== "audio") switchMode("audio", "a_discover");
    else go("a_discover");
  } catch {
    if (mine === viewRequest && $("#view")) {
      $("#view").innerHTML = `<div class="empty">搜索「${esc(q)}」超时，请重试</div>`;
    }
  } finally {
    if (_searchAbort === ac) _searchAbort = null;
    if (mine === viewRequest) setSearchLoading(false);
  }
}

async function resumeAudiobookDirectly(book) {
  if (!book) return;
  const prog = getAudioProg(book);
  const page = prog?.page || 1;
  const asc = prog ? prog.asc !== false : true;
  toast(`正在续播《${book.name}》…`, 1400);
  try {
    const res = await NovaLocal.fetchAudiobookChapters(book, { page, pageSize: 50, asc });
    if (!res.chapters.length) return openAudiobookDetail(book);
    let idx = prog ? res.chapters.findIndex((c) => c.id === prog.chapterId) : 0;
    if (idx < 0) idx = prog && prog.idx < res.chapters.length ? prog.idx : 0;
    playAudiobookChapter(book, res.chapters, idx, {
      page,
      pageSize: res.pageSize,
      total: res.total,
      asc,
      resumeSec: prog?.time || 0,
      openPlayer: true,
    });
  } catch {
    openAudiobookDetail(book);
  }
}

async function renderAudioDiscover() {
  const mine = ++viewRequest;
  const hist = getAudioHist();
  const cats = NovaLocal.AUDIOBOOK_CATS || [];
  $("#view").innerHTML = `
    ${!aIsSearch && hist.length ? `
      <div class="section-title" style="justify-content:space-between">
        <span>${ico("clock")} 继续收听</span>
        <button class="btn ghost" id="aClearHistBtn" type="button" style="padding:3px 9px;font-size:11.5px">清空</button>
      </div>
      <div class="ab-hist-strip" id="aHistStrip"></div>` : ""}
    <div class="m-chips" id="aCatChips">
      ${cats.map((c) => `<button class="m-chip ${!aIsSearch && curAudioCat === c.id ? "active" : ""}" data-acat="${c.id}" type="button">${esc(c.name)}</button>`).join("")}
    </div>
    ${aIsSearch ? `
      <div class="m-search-bar">
        <span>搜书「<strong>${esc(aSearchQuery)}</strong>」· 共 <strong>${aSearchList.length}</strong> 部</span>
        <button id="aBackFeedBtn" class="btn ghost" style="padding:4px 10px;font-size:12px" type="button">返回推荐</button>
      </div>` : ""}
    <div class="section-title">${ico("headphones")} ${aIsSearch ? "有声小说结果" : (cats.find((c) => c.id === curAudioCat)?.name || "精选有声小说")}</div>
    <div class="group" id="aBookList"></div>`;

  if (!aIsSearch && hist.length) {
    const strip = $("#aHistStrip");
    if (strip) {
      strip.innerHTML = hist.slice(0, 6).map((b, i) => {
        const prog = getAudioProg(b);
        return `<button class="ab-hist-card" data-ah="${i}" type="button">
          ${b.pic ? `<img src="${esc(b.pic)}" onerror="this.style.display='none'">` : `<div class="ab-hist-ph">${ico("headphones")}</div>`}
          <div class="ab-hist-info">
            <div class="ab-hist-t">${esc(b.name)}</div>
            <div class="ab-hist-s">${esc(prog?.chapterName || "点击继续听")}${prog?.time ? ` · ${fmt(prog.time)}` : ""}</div>
          </div>
          <span class="ab-hist-play">${ico("play")}</span>
        </button>`;
      }).join("");
      strip.querySelectorAll(".ab-hist-card").forEach((el) => {
        el.onclick = () => resumeAudiobookDirectly(hist[Number(el.dataset.ah)]);
      });
    }
    $("#aClearHistBtn")?.addEventListener("click", () => {
      set("audio_hist", []);
      renderAudioDiscover();
      toast("已清空收听记录");
    });
  }

  $("#aCatChips")?.querySelectorAll(".m-chip[data-acat]").forEach((btn) => {
    btn.onclick = () => {
      aIsSearch = false;
      curAudioCat = btn.dataset.acat;
      renderAudioDiscover();
    };
  });
  $("#aBackFeedBtn")?.addEventListener("click", () => {
    aIsSearch = false;
    aSearchList = [];
    renderAudioDiscover();
  });

  const box = $("#aBookList");
  if (aIsSearch) {
    renderAudiobookCards(box, aSearchList);
    return;
  }
  if (aFeedCache[curAudioCat]?.length) {
    renderAudiobookCards(box, aFeedCache[curAudioCat]);
    return;
  }
  box.innerHTML = `<div class="empty">正在拉取真人演播有声书库…</div>`;
  try {
    const books = await NovaLocal.fetchAudiobookFeed(curAudioCat);
    if (mine !== viewRequest) return;
    aFeedCache[curAudioCat] = books;
    renderAudiobookCards($("#aBookList"), books);
  } catch {
    if (mine === viewRequest && $("#aBookList")) {
      $("#aBookList").innerHTML = `<div class="empty">书库加载较慢，可直接在顶部搜索想听的小说名</div>`;
    }
  }
}

async function openAudiobookDetail(book) {
  if (!book) return;
  const prog = getAudioProg(book);
  let page = prog?.page || 1;
  let asc = prog ? prog.asc !== false : true;
  let pageSize = 50;
  let lastChapters = [];
  let total = Number(book.count) || 0;

  const renderPage = async () => {
    const mine = ++viewRequest;
    const inShelf = isAudioInShelf(book);
    $("#view").innerHTML = `
      ${backBar(book.name)}
      <div class="form">
        <div style="display:flex;gap:12px">
          ${book.pic ? `<img src="${esc(book.pic)}" style="width:92px;height:92px;object-fit:cover;border-radius:12px;flex-shrink:0" onerror="this.style.display='none'">` : `<div class="ab-cov" style="width:92px;height:92px">${ico("headphones")}</div>`}
          <div style="min-width:0;flex:1">
            <div style="font-size:16px;font-weight:700;line-height:1.4">${esc(book.name)}</div>
            <div class="hint" style="margin-top:5px">${esc([cleanArtistText(book.artist) || "真人演播", total ? `共 ${total} 集` : "", book.sourceName || ""].filter(Boolean).join(" · "))}</div>
            ${book.desc ? `<div class="hint" style="margin-top:6px;line-height:1.5">${esc(book.desc.slice(0, 120))}</div>` : ""}
          </div>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="btn primary" id="abPlayResumeBtn" type="button">${ico("play")} ${prog ? "继续收听" : "开始听书"}</button>
          <button class="btn ghost" id="abShelfBtn" type="button">${ico(inShelf ? "heartFill" : "heart")} ${inShelf ? "已在书架" : "加入书架"}</button>
          <button class="btn ghost" id="abSortBtn" type="button">${asc ? "正序 ↑" : "倒序 ↓"}</button>
        </div>
      </div>
      <div class="section-title" style="justify-content:space-between;margin-top:10px">
        <span id="abChTitle">章节目录（第 ${page} 页）</span>
        <div style="display:flex;gap:6px" id="abPager"></div>
      </div>
      <div class="group" id="abChList"><div class="empty">正在读取音频章节目录…</div></div>`;

    $("#abShelfBtn").onclick = () => {
      const nowIn = toggleAudioShelf(book);
      $("#abShelfBtn").innerHTML = `${ico(nowIn ? "heartFill" : "heart")} ${nowIn ? "已在书架" : "加入书架"}`;
    };
    $("#abSortBtn").onclick = () => { asc = !asc; page = 1; renderPage(); };

    try {
      const res = await NovaLocal.fetchAudiobookChapters(book, { page, pageSize, asc });
      if (mine !== viewRequest) return;
      lastChapters = res.chapters || [];
      total = res.total || lastChapters.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const tEl = $("#abChTitle");
      if (tEl) tEl.textContent = `章节目录（共 ${total} 集 · 第 ${page}/${totalPages} 页）`;
      const pager = $("#abPager");
      if (pager && totalPages > 1) {
        pager.innerHTML = `
          <button class="btn ghost" id="abPrevPg" type="button" style="padding:3px 9px;font-size:11.5px" ${page <= 1 ? "disabled" : ""}>上一页</button>
          <button class="btn ghost" id="abNextPg" type="button" style="padding:3px 9px;font-size:11.5px" ${page >= totalPages ? "disabled" : ""}>下一页</button>`;
        $("#abPrevPg")?.addEventListener("click", () => { if (page > 1) { page--; renderPage(); } });
        $("#abNextPg")?.addEventListener("click", () => { if (page < totalPages) { page++; renderPage(); } });
      }
      const listEl = $("#abChList");
      if (!lastChapters.length) {
        listEl.innerHTML = `<div class="empty">该有声书暂无可播章节，请返回尝试其他演播版本</div>`;
        return;
      }
      listEl.innerHTML = "";
      lastChapters.forEach((ch, idx) => {
        const isPlayingThis = curAudioBook && bookKey(curAudioBook) === bookKey(book) && curAudioChapter && curAudioChapter.id === ch.id;
        const isSavedThis = prog && prog.chapterId === ch.id;
        const row = document.createElement("div");
        row.className = "m-row" + (isPlayingThis ? " active" : "");
        row.innerHTML = `
          <div class="ab-ep-num">${(page - 1) * pageSize + idx + 1}</div>
          <div class="r-main">
            <div class="r-title">${isPlayingThis ? `<span class="m-playing-ind">${ico("wave")}</span>` : ""}${esc(ch.name)}</div>
            <div class="r-sub">${ch.duration ? fmt(ch.duration) : "音频流"}${isSavedThis && prog.time ? ` · 上次听到 ${fmt(prog.time)}` : ""}</div>
          </div>
          <span class="r-arrow">${ico("play")}</span>`;
        row.onclick = () => {
          const resume = isSavedThis ? (prog.time || 0) : 0;
          playAudiobookChapter(book, lastChapters, idx, { page, pageSize, total, asc, resumeSec: resume, openPlayer: true });
        };
        listEl.appendChild(row);
      });

      $("#abPlayResumeBtn").onclick = () => {
        let idx = prog ? lastChapters.findIndex((c) => c.id === prog.chapterId) : 0;
        if (idx < 0) idx = 0;
        const resume = (prog && lastChapters[idx]?.id === prog.chapterId) ? (prog.time || 0) : 0;
        playAudiobookChapter(book, lastChapters, idx, { page, pageSize, total, asc, resumeSec: resume, openPlayer: true });
      };
    } catch {
      if (mine === viewRequest && $("#abChList")) {
        $("#abChList").innerHTML = `<div class="empty">读取章节失败，请返回重试或切换其他版本</div>`;
      }
    }
  };

  pushView(renderPage);
  renderPage();
}

function renderAudioPlayer() {
  const vEl = $("#view");
  const isAp = currentRoute === "a_player" && !!curAudioBook;
  if (vEl) vEl.classList.toggle("view-mplayer", isAp);
  document.body.classList.toggle("in-mplayer", isAp);
  if (!curAudioBook || !curAudioChapter) {
    const hist = getAudioHist();
    $("#view").innerHTML = `
      <div class="m-recent-panel">
        <div class="section-title" style="justify-content:space-between">
          <span>${ico("clock")} 最近收听 (${hist.length})</span>
          <button class="btn ghost" onclick="go('a_discover')" style="padding:3px 9px;font-size:11.5px" type="button">听书馆</button>
        </div>
        <div id="aRecentWrap" class="${hist.length ? "group" : ""}"></div>
      </div>`;
    const rw = $("#aRecentWrap");
    if (hist.length) renderAudiobookCards(rw, hist);
    else rw.innerHTML = `<div class="empty">还没有正在收听的有声小说<br>前往听书馆挑选一部真人演播小说开始收听<br><br><button class="btn primary" onclick="go('a_discover')">前往听书馆</button></div>`;
    return;
  }
  const inShelf = isAudioInShelf(curAudioBook);
  const dur = isFinite(bookAudioEl.duration) && bookAudioEl.duration > 0 ? bookAudioEl.duration : (curAudioChapter.duration || 0);
  const cur = bookAudioEl.currentTime || 0;
  $("#view").innerHTML = `
    <div class="m-player ab-player">
      <div class="m-player-head">
        <button class="btn ghost" id="aPlayerBackBtn" style="padding:5px 10px;font-size:12.5px;flex-shrink:0" type="button">${ico("back")} 目录</button>
        <div class="m-player-meta">
          <div class="m-player-title">${esc(curAudioBook.name)}</div>
          <div class="m-player-artist">${esc(cleanArtistText(curAudioBook.artist) || "真人演播")}</div>
        </div>
        <button id="aPlayerShelf" class="m-fav ${inShelf ? "on" : ""}" style="font-size:20px;flex-shrink:0" aria-label="收藏书架">${ico(inShelf ? "heartFill" : "heart")}</button>
      </div>
      <div class="ab-stage">
        <div id="aCoverDisc" class="ab-stage-cover ${bookAudioEl.paused ? "" : "playing"}">
          ${curAudioBook.pic ? `<img src="${esc(curAudioBook.pic)}" onerror="_imgPh(this,'headphones','m-disc-ph')">` : `<div class="m-disc-ph">${ico("headphones")}</div>`}
        </div>
        <div class="ab-ch-now">${esc(curAudioChapter.name)}</div>
        <div class="ab-ch-sub">第 ${(curAudioPage - 1) * curAudioPageSize + curAudioChapterIdx + 1} 集${curAudioTotal ? ` / 共 ${curAudioTotal} 集` : ""} · 纯音频连播模式</div>
      </div>
      <div class="m-tools">
        <button id="aRateBtn" class="m-tool-btn active" type="button">${aPlaybackRate}x 倍速</button>
        <button id="aSleepBtn" class="m-tool-btn ${aSleepMode !== 0 ? "active" : ""}" type="button">${ico("clock")} <span id="aSleepTxt">${audioSleepLabel()}</span></button>
        <button id="aDirBtn" class="m-tool-btn" type="button">${ico("queue")} 选集</button>
      </div>
      <div class="m-prog">
        <span id="aCurTime">${fmt(cur)}</span>
        <input id="aSeek" type="range" min="0" max="1000" value="${dur ? Math.round((cur / dur) * 1000) : 0}">
        <span id="aDurTime">${fmt(dur)}</span>
      </div>
      <div class="m-ctrl">
        <button id="aPrevBtn" type="button" aria-label="上一集">${ico("prev")}</button>
        <button id="aBack15Btn" type="button" class="ab-skip-btn" aria-label="快退15秒">-15s</button>
        <button id="aPlayMain" type="button" class="m-play-btn" aria-label="播放暂停">${ico(bookAudioEl.paused ? "play" : "pause")}</button>
        <button id="aFwd30Btn" type="button" class="ab-skip-btn" aria-label="快进30秒">+30s</button>
        <button id="aNextBtn" type="button" aria-label="下一集">${ico("next")}</button>
      </div>
    </div>`;

  $("#aPlayerBackBtn").onclick = () => openAudiobookDetail(curAudioBook);
  $("#aDirBtn").onclick = () => openAudiobookDetail(curAudioBook);
  $("#aPlayerShelf").onclick = () => {
    const nowIn = toggleAudioShelf(curAudioBook);
    const btn = $("#aPlayerShelf");
    btn.classList.toggle("on", nowIn);
    btn.innerHTML = ico(nowIn ? "heartFill" : "heart");
  };
  $("#aRateBtn").onclick = () => {
    const ni = (AUDIO_RATES.indexOf(aPlaybackRate) + 1) % AUDIO_RATES.length;
    aPlaybackRate = AUDIO_RATES[ni];
    set("audio_rate", aPlaybackRate);
    bookAudioEl.playbackRate = aPlaybackRate;
    syncAudioPlayerUi();
    toast(`已切换播放倍速：${aPlaybackRate}x`);
  };
  $("#aSleepBtn").onclick = cycleAudioSleepTimer;
  $("#aPlayMain").onclick = () => toggleAudiobookPlay();
  $("#aPrevBtn").onclick = () => stepAudiobookChapter(-1);
  $("#aNextBtn").onclick = () => stepAudiobookChapter(1);
  $("#aBack15Btn").onclick = () => {
    bookAudioEl.currentTime = Math.max(0, (bookAudioEl.currentTime || 0) - 15);
    toast("后退 15 秒", 900);
  };
  $("#aFwd30Btn").onclick = () => {
    const maxT = isFinite(bookAudioEl.duration) && bookAudioEl.duration > 0 ? bookAudioEl.duration - 1 : (bookAudioEl.currentTime || 0) + 30;
    bookAudioEl.currentTime = Math.min(maxT, (bookAudioEl.currentTime || 0) + 30);
    toast("快进 30 秒", 900);
  };

  const sk = $("#aSeek");
  paintRange(sk, dur ? (cur / dur) * 100 : 0, getBufferedPct(bookAudioEl));
  sk.oninput = () => {
    sk._dragging = true;
    paintRange(sk, sk.value / 10, getBufferedPct(bookAudioEl));
    if (isFinite(bookAudioEl.duration) && bookAudioEl.duration > 0) $("#aCurTime").textContent = fmt((sk.value / 1000) * bookAudioEl.duration);
  };
  sk.onchange = () => {
    sk._dragging = false;
    if (isFinite(bookAudioEl.duration) && bookAudioEl.duration > 0) {
      bookAudioEl.currentTime = (sk.value / 1000) * bookAudioEl.duration;
    }
  };
}

function renderAudioShelf() {
  const shelf = getAudioShelf();
  const hist = getAudioHist();
  $("#view").innerHTML = `
    <div class="section-title">${ico("heart")} 我的听书书架 (${shelf.length})</div>
    <div class="group" id="aShelfList"></div>
    ${hist.length ? `<div class="section-title" style="margin-top:14px">${ico("clock")} 最近收听 (${hist.length})</div><div class="group" id="aShelfHistList"></div>` : ""}`;
  const sl = $("#aShelfList");
  if (shelf.length) renderAudiobookCards(sl, shelf);
  else sl.innerHTML = `<div class="empty">听书书架还是空的<br>在听书馆点击「加入书架」即可在此快速续听<br><br><button class="btn primary" onclick="go('a_discover')">去听书馆逛逛</button></div>`;
  if (hist.length) renderAudiobookCards($("#aShelfHistList"), hist);
}

const _bootAt = performance.now();
$("#topSearchIco").innerHTML = ico("search");
if ($("#quickImportIco")) $("#quickImportIco").innerHTML = ico("bolt");
$("#btnQuickImport")?.addEventListener("click", openSmartImporterModal);
$("#playerBack").innerHTML = ico("back");
$("#playerFav").innerHTML = `${ico("heart")} 收藏`;
$("#btnPlay").innerHTML = ico("play");
syncFsButtons(false);
if ($("#btnBoxFs")) $("#btnBoxFs").onclick = $("#btnFs").onclick;
updateTopbar();
syncSearchClear();
syncModeFab();
bindHomeSwipeNavigation();
NovaLocal.syncNativeWatchList(get(K.LIKE, []), getVodSources());
go(appMode === "music" ? "m_discover" : (appMode === "audio" ? "a_discover" : "home"));
_bootDone = true;
_bootReady = true;
dismissSplash(_bootAt);
