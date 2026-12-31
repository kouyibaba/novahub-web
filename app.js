/* NovaHub · 星隅 v3.2.8 — 纯本地无后台双核旗舰版（影视聚合 + 无损音乐 + 导入资源） */
"use strict";

const WEB_VERSION = "v3.2.9";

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
const pendingStorage = new Set();
const get = (k, d) => {
  try {
    if (pendingStorage.has(k)) return _mem[k];
    const v = localStorage.getItem(k);
    return v === null ? (k in _mem ? _mem[k] : d) : JSON.parse(v);
  } catch {
    return k in _mem ? _mem[k] : d;
  }
};

const SYNC_KEYS = [
  K.LIKE,
  K.HISTORY,
  "vod_library",
  "history_deleted",
  "history_cleared_at",
  "channels",
  "music_favs",
  "music_fav_groups",
  "music_hist",
  "music_queue",
  "m_br",
  "m_mode",
  "m_rec_group",
  "m_car_theme",
  "progress",
  "skip_cfg",
  "nh_shist_vod",
  "nh_shist_music",
  "nh_music_sources_v3",
  "live_favs",
  "live_recent",
  "vod_rate",
  "vod_home_layout",
  "vod_updates",
  "vod_auto_stall",
  "nh_vod_concurrency",
  "nh_vod_timeout",
  "nh_douban_collapsed",
  "nh_movie_genre",
  "m_lrc_offsets",
  "m_lrc_custom",
];
const SYNC_WATCH = new Set([K.SOURCE, ...SYNC_KEYS]);
let _webdavTimer = null;
let _isRestoring = false;
let _bootReady = false;

let davGeneration = 0;
let davController = null;
let davQueue = Promise.resolve();
function cancelBackup() {
  ++davGeneration;
  clearTimeout(_webdavTimer);
  _webdavTimer = null;
  davController?.abort();
}
function uploadBackup(cfg, auto) {
  const version = davGeneration;
  const job = davQueue.then(async () => {
    if (version !== davGeneration) throw new Error("备份配置已变更");
    const latest = get(K.WEBDAV, null);
    if (!latest || (auto && !latest.auto) || latest.url !== cfg.url) throw new Error("已取消备份");
    const ctrl = davController = new AbortController();
    try {
      await NovaLocal.webdavPutBackup({ url: latest.url, user: latest.user, pass: latest.pwd, signal: ctrl.signal }, buildBackupPayloadObj());
      if (version === davGeneration) set("dav_status", "上次成功备份 " + new Date().toLocaleString());
    } catch (e) {
      if (version === davGeneration) {
        set("dav_status", "上次上传失败，请检查连接后重试");
        if (auto) toast("自动备份失败，请检查 WebDAV 设置");
      }
      throw e;
    } finally {
      if (davController === ctrl) davController = null;
    }
  });
  davQueue = job.catch(() => {});
  return job;
}
function scheduleWebdavAutoSync() {
  if (!_bootReady || _isRestoring) return;
  clearTimeout(_webdavTimer);
  const dav = get(K.WEBDAV, null);
  if (!dav?.url || !dav.auto) return;
  const generation = davGeneration;
  _webdavTimer = setTimeout(() => {
    if (generation === davGeneration) uploadBackup(dav, true).catch(() => {});
  }, 3200);
}

const set = (k, v) => {
  if (k === K.WEBDAV) cancelBackup();
  _mem[k] = v;
  try {
    localStorage.setItem(k, JSON.stringify(v));
    pendingStorage.delete(k);
  } catch {
    pendingStorage.add(k);
    if (_isRestoring) throw new Error("本机空间不足，未完成恢复");
    if (_bootReady) toast("存储空间不足，改动只在本次打开期间有效，请及时导出");
  }
  if (_isRestoring) return;
  if (k === K.LIKE || k === K.SOURCE) {
    try {
      NovaLocal.syncNativeWatchList(get(K.LIKE, []), getVodSources());
    } catch {}
  }
  if (SYNC_WATCH.has(k)) {
    scheduleWebdavAutoSync();
  }
  return !pendingStorage.has(k);
};

const isAppClient = () => !!(window.NovaNative && typeof window.NovaNative.getAppVersion === "function");

/* ============ 2. 定制 24x24 纯矢量图标引擎 ============ */
const IC = {
  brand: `<svg class="svg-ico" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5 14.5 9.5 21.5 12l-7 2.5L12 21.5l-2.5-7-7-2.5 7-2.5L12 2.5Z"/><circle cx="12" cy="12" r="2.1" fill="#0C0D10"/></svg>`,
  search: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>`,
  chart: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 11h6v10H3zM9 4h6v17H9zM15 14h6v7h-6z"/></svg>`,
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
  moon: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13A9 9 0 1 1 11 3a7 7 0 0 0 9.6 10ZM17 2v6m-3-3h6"/></svg>`,
  library: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v16M8 4v16M12 6v14m3-15 5 14"/></svg>`,
  calendar: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM8 3v4m8-4v4M3 10h18m-13 5 2 2 5-4"/></svg>`,
  sliders: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z"/></svg>`,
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
  car: `<svg class="svg-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17H3.8A1.8 1.8 0 0 1 2 15.2V12l2.4-5.4A2 2 0 0 1 6.2 5.4h11.6a2 2 0 0 1 1.8 1.2L22 12v3.2a1.8 1.8 0 0 1-1.8 1.8H19"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/><path d="M3.5 11.5h17"/></svg>`,
};
const ico = (name) => IC[name] || "";
window._imgPh = (el, iconName, cls) => {
  const d = document.createElement("div");
  d.className = cls;
  d.innerHTML = ico(iconName);
  el.replaceWith(d);
};

/* ============ 3. 内置精选片源初始化与本地影视配置 ============ */
const BUILTIN_VOD_SOURCES = [{"id":"jyzy","name":"金鹰资源","api":"https://jyzyapi.com/provide/vod/","type":"mac","enabled":true},{"id":"jszy","name":"极速资源","api":"https://jszyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"tyysapi","name":"天涯影视","api":"https://tyyszyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"360zy","name":"360资源","api":"https://360zy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"hhzy","name":"豪华资源","api":"https://hhzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"yayazy","name":"丫丫资源","api":"https://cj.yayazy.net/api.php/provide/vod/","type":"mac","enabled":true},{"id":"gszy","name":"光速资源","api":"https://api.guangsuapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"hnzy","name":"红牛资源","api":"https://www.hongniuzy2.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"huya","name":"虎牙资源","api":"https://www.huyaapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"zuidame","name":"最大影视","api":"http://zuidazy.me/api.php/provide/vod/","type":"mac","enabled":true},{"id":"ffzy","name":"非凡资源","api":"https://api.ffzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"bdzy","name":"百度资源","api":"https://api.apibdzy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"wjzy","name":"无尽资源","api":"https://api.wujinapi.me/api.php/provide/vod/","type":"mac","enabled":true},{"id":"mdzy","name":"魔都资源","api":"https://www.mdzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"sdzy","name":"闪电资源","api":"https://sdzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"tyys","name":"天涯资源","api":"https://tyyszy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"zdzy","name":"最大资源","api":"https://api.zuidapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"modu","name":"魔都动漫","api":"https://caiji.moduapi.cc/api.php/provide/vod/","type":"mac","enabled":true},{"id":"maotai","name":"茅台资源","api":"https://caiji.maotaizy.cc/api.php/provide/vod/","type":"mac","enabled":true},{"id":"lzi","name":"量子资源","api":"https://cj.lziapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"bfzy","name":"暴风资源","api":"https://bfzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"wolong","name":"卧龙资源","api":"https://wolongzyw.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"yhzy","name":"樱花动漫","api":"https://m3u8.apiyhzy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"feisu","name":"飞速资源","api":"https://www.feisuzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"suoni","name":"索尼资源","api":"https://suoniapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"ikunzy","name":"爱坤资源","api":"https://ikunzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"iqiyizy","name":"爱奇艺资源","api":"https://iqiyizyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"dyttzy","name":"电影天堂","api":"https://caiji.dyttzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"ffzycj","name":"非凡资源 · 备用","api":"https://cj.ffzyapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"jinying2","name":"金鹰资源2","api":"https://jinyingzy.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"maoyan","name":"猫眼资源","api":"https://api.maoyanapi.top/api.php/provide/vod/","type":"mac","enabled":true},{"id":"ruyi","name":"如意资源","api":"https://cj.rycjapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"subo","name":"速播资源","api":"https://subocj.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"subo2","name":"速博资源","api":"https://subocaiji.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"xinlang","name":"新浪资源","api":"https://api.xinlangapi.com/xinlangapi.php/provide/vod/","type":"mac","enabled":true},{"id":"uku88","name":"U酷资源","api":"https://api.ukuapi88.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"uku","name":"U酷资源2","api":"https://api.ukuapi.com/api.php/provide/vod/","type":"mac","enabled":true},{"id":"niuniu","name":"牛牛资源","api":"https://api.niuniuzy.me/api.php/provide/vod/","type":"mac","enabled":true},{"id":"wujin2","name":"无尽 · 备用","api":"https://api.wujinapi.com/api.php/provide/vod/","type":"mac","enabled":true}];
const ADULT_STORE_KEY = "nh_allow_adult";
const HOME_SOURCE_KEY = "nh_home_source";
const VOD_CONCURRENCY_KEY = "nh_vod_concurrency";
const VOD_TIMEOUT_KEY = "nh_vod_timeout";
const SEARCH_VIEW_KEY = "nh_search_view";
const WEB_RELAY_KEY = "nh_web_relay";
const webRelayEnabled = () => !window.NovaNative && get(WEB_RELAY_KEY, true) === true;
if (!window.NovaNative) NovaLocal.configureWebRelay(BUILTIN_VOD_SOURCES, webRelayEnabled());

let sources = get(K.SOURCE, []);
(function initVodSources() {
  const cold = !Array.isArray(sources) || !sources.length;
  const version = "nh_sources_320";
  if (cold || !get(version, false)) {
    const incoming = cold || !get("nh_v3_src_merged", false) ? BUILTIN_VOD_SOURCES : BUILTIN_VOD_SOURCES.slice(25);
    sources = NovaImporter.dedupeVodSources(cold ? [] : sources, incoming).list;
    if (set(K.SOURCE, sources)) {
      set(version, true);
      set("nh_v3_src_merged", true);
    }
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
let activeChoice = null;
function closeChoice() {
  if (!activeChoice) return false;
  const {sheet, trigger} = activeChoice;
  activeChoice = null;
  sheet.close?.();
  sheet.remove();
  document.body.classList.remove("chart-picking");
  trigger.setAttribute("aria-expanded","false");
  trigger.focus({preventScroll:true});
  return true;
}

function pickOptions(trigger, title, labels, selected, choose, grid = false) {
  closeChoice();
  const sheet = document.createElement("dialog");
  sheet.className = "genre-sheet";
  sheet.setAttribute("aria-label", title);
  sheet.innerHTML = `<div class="genre-panel">
    <header class="genre-heading"><h2>${esc(title)}</h2><button class="btn ghost" type="button" data-cancel>取消</button></header>
    <div class="genre-grid ${grid ? "" : "option-list"}">
      ${labels.map((text,i) => `<button type="button" class="genre-choice" data-choice="${i}" aria-pressed="${selected === i}">${esc(text)}</button>`).join("")}
    </div></div>`;
  activeChoice = {sheet,trigger};
  syncOverlayHost(sheet);
  document.body.classList.add("chart-picking");
  trigger.setAttribute("aria-expanded","true");
  sheet.oncancel = e => { e.preventDefault(); closeChoice(); };
  sheet.onclick = e => {
    if (e.target === sheet || e.target.closest("[data-cancel]")) return closeChoice();
    const b = e.target.closest("[data-choice]");
    if (!b) return;
    closeChoice();
    if (trigger.isConnected) choose(+b.dataset.choice);
  };
  if (sheet.showModal) sheet.showModal();
  else sheet.setAttribute("open","");
  sheet.querySelector('[aria-pressed="true"]')?.focus();
}

// The hidden select remains the value source for the music, settings and player handlers.
function syncChoices(root) {
  const names = {rateSel:"播放倍速",qualitySel:"画质",mBrSel:"播放音质",nhPromptSel:"选择歌单",
    selVodConc:"并发片源路数",selVodTimeout:"片源等待时间",selDefMusicBr:"默认播放音质"};
  root?.querySelectorAll("select").forEach(sel => {
    const title = names[sel.id];
    if (!title) return;
    if (!sel.choice) {
      const b = sel.choice = document.createElement("button");
      b.type = "button";
      b.className = "ui-select custom-choice";
      b.dataset.choiceFor = sel.id;
      b.setAttribute("aria-haspopup","dialog");
      sel.hidden = true;
      sel.after(b);
      b.onclick = () => {
        const options = Array.from(sel.options);
        pickOptions(b, title, options.map(o => o.text), sel.selectedIndex, i => {
          if (sel.options[i] !== options[i] || options[i].disabled) return;
          sel.selectedIndex = i;
          syncChoices(root);
          sel.dispatchEvent(new Event("change",{bubbles:true}));
        });
      };
    }
    const label = sel.options[sel.selectedIndex]?.text || title;
    sel.choice.hidden = sel.classList.contains("hidden");
    sel.choice.setAttribute("aria-label", title + "，" + label);
    sel.choice.innerHTML = `<span>${esc(label)}</span>${ico("chevronDown")}`;
  });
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
    syncChoices($("#modalBody"));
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
if (!["vod", "music"].includes(appMode)) appMode = "vod";

const routes = {
  home: renderHome,
  charts: () => renderMovieCharts(),
  live: renderLive,
  webdav: renderWebdav,
  me: renderMe,
  m_discover: renderMusicDiscover,
  m_player: renderMusicPlayer,
  m_fav: renderMusicFav,
};
let currentRoute = "home";
const viewStack = [];
let homeRequest = null;
let webPosters = null;
function stopWebPosters() {
  webPosters?.controller.abort();
  webPosters?.observer.disconnect();
  webPosters = null;
}
function pushView(fn) {
  homeRequest?.abort();
  stopWebPosters();
  viewStack.push(fn);
  document.body.classList.add("detail-view");
  history.pushState({ depth: viewStack.length }, "");
}
let _playerPushed = false;
let _skipNextPop = false;

function closePlayer(fromPop = false) {
  if (typeof P !== "undefined" && P.vodKey && !P.isLive) {
    const v = $("#video");
    if (v && v.currentTime >= 1) saveProgress(P.vodKey, P.idx, v.currentTime, true);
    P.managed?.onClose?.();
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
  if (typeof P !== "undefined" && P.isLive && currentRoute === "live") renderLive();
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
function dismissChartGenres() {
  const sheet = $("#chartGenres");
  if (!sheet?.open) return false;
  if (sheet.close) sheet.close();
  else { sheet.open = false; sheet.removeAttribute("open"); }
  document.body.classList.remove("chart-picking");
  const trigger = $("#chartGenre");
  trigger?.setAttribute("aria-expanded","false");
  trigger?.focus({preventScroll:true});
  return true;
}
function requestAppBack() {
  if (typeof closeChoice === "function" && closeChoice()) return true;
  if (dismissChartGenres()) return true;
  if (_appBackPending) return true;
  const visible = (selector) => {
    const element = $(selector);
    return element && !element.classList.contains("hidden");
  };
  if (visible("#modal")) { $("#modalCancel").click(); return true; }
  if (visible("#carLyricLayer")) { closeCarLyricMode(); return true; }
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
    const defRoute = appMode === "music" ? "m_discover" : "home";
    // 先从播放器/收藏等音乐子页返回曲库（保留当前搜索结果），再按一次才清空搜索回默认榜单
    if (currentRoute && currentRoute !== defRoute) {
      go(defRoute);
      return true;
    }
    if (appMode === "music" && typeof mIsSearch !== "undefined" && mIsSearch) {
      mIsSearch = false;
      discoverList = [];
      if (typeof mSearchQuery !== "undefined") mSearchQuery = "";
      if (typeof resolveDefaultChartId === "function") curChart = resolveDefaultChartId();
      const inp = $("#searchInput");
      if (inp) { inp.value = ""; syncSearchClear(); }
      go("m_discover");
      return true;
    }
    if (appMode === "music") {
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
  if (typeof closeChoice === "function" && closeChoice()) return;
  if (dismissChartGenres()) return;
  goBack(true);
});
const backBar = (title) => `<header class="back-bar"><button class="nav-back" type="button" aria-label="返回上一页" onclick="requestAppBack()">${ico("back")}</button><h1 class="back-bar-title">${esc(title)}</h1><span aria-hidden="true"></span></header>`;

function renderTabbar() {
  const tb = $("#tabbar");
  const music = appMode === "music";
  const tabs = music ? [
    {route:"m_discover", icon:"disc", text:"曲库"},
    {route:"m_player", icon:"headphones", text:"播放器"},
    {route:"m_fav", icon:"heart", activeIcon:"heartFill", text:"歌单"},
  ] : [
    {route:"home", icon:"film", text:"影视"},
    {route:"charts", icon:"chart", text:"电影 TOP10"},
    {route:"live", icon:"tv", text:"电视"},
  ];
  tabs.push({route:"me", icon:"user", text:"设置"});
  tb.setAttribute("aria-label", music ? "音乐导航" : "影视导航");
  $("#nhModePills").dataset.mode = appMode;
  $("#nhModePills").querySelectorAll(".mode-pill").forEach(btn => {
    const on = btn.dataset.m === appMode;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", String(on));
    btn.onclick = () => { if (btn.dataset.m !== appMode) switchMode(btn.dataset.m); };
  });
  tb.innerHTML = tabs.map((t) => {
    const on = currentRoute === t.route;
    return `<a href="#" class="tab ${on ? "active" : ""}" data-route="${t.route}" aria-current="${on ? "page" : "false"}"><span class="ico">${ico(on && t.activeIcon ? t.activeIcon : t.icon)}</span>${t.text}</a>`;
  }).join("");
  tb.querySelectorAll(".tab").forEach((el) => el.addEventListener("click", (e) => {
    e.preventDefault();
    const route = el.dataset.route;
    // 主动点击底部「曲库」Tab 时，清除残留搜索状态并回到歌单推荐或榜单首屏
    if (route === "m_discover" && typeof mIsSearch !== "undefined" && mIsSearch) {
      clearMusicSearchState(true);
      curChart = resolveDefaultChartId();
      go("m_discover");
      return;
    }
    if (route === currentRoute && !viewStack.length) {
      window.scrollTo({top: 0, behavior: "smooth"});
      return;
    }
    go(route);
  }));
}

function updateTopbar() {
  const logo = $("#brandLogo");
  const inp = $("#searchInput");
  if (!logo || !inp) return;
  const music = appMode === "music";
  const enabledCount = music ? NovaLocal.getMusicSources().filter(s => s.enabled !== false).length
    : NovaLocal.selectActiveVodSources(getVodSources(), isAdultAllowed()).length;
  logo.innerHTML = `<span class="brand-mark">${ico("brand")}</span><span>Nova<span class="brand-dot">.</span>Hub</span><span id="nhNodeBadge" class="nh-node-badge" role="button" tabindex="0" title="${music ? "管理音乐源" : "管理影视源"}">${enabledCount}${music ? "音源" : "源"}</span>`;
  const badge = $("#nhNodeBadge");
  if (badge) {
    badge.onclick = () => music ? openMusicSourceManagerModal() : openVodSourceManagerModal();
    badge.onkeydown = e => { if (e.key === "Enter" || e.key === " ") badge.click(); };
  }
  inp.placeholder = appMode === "music" ? "搜索歌曲、歌手或专辑" : "搜索剧名、电影或第几季";
}

function switchMode(mode, targetRoute, afterRender) {
  if (!["vod", "music"].includes(mode)) mode = "vod";
  if (typeof cancelActiveSearch === "function") cancelActiveSearch(true);
  const leavingMusic = appMode === "music" && mode !== "music";
  if (appMode !== mode && $("#searchInput")) { $("#searchInput").value = ""; syncSearchClear(); }
  // 离开音乐模块后自动清除上次搜歌残留，下次切回音乐展示推荐/榜单首屏
  if (leavingMusic && typeof clearMusicSearchState === "function") {
    clearMusicSearchState(false);
    if (typeof resolveDefaultChartId === "function") curChart = resolveDefaultChartId();
  }
  appMode = mode;
  set(K.MODE, mode);
  updateTopbar();
  syncModeFab();
  const defRoute = mode === "music" ? "m_discover" : "home";
  go(targetRoute || defRoute, afterRender);
}

const HOME_SWIPE_ORDER = ["vod", "music"];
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
    const okRoute = (appMode === "vod" && currentRoute === "home") || (appMode === "music" && currentRoute === "m_discover");
    if (!okRoute) return false;
    return isHidden("#playerLayer") && isHidden("#carLyricLayer") && isHidden("#modal") && isHidden("#searchHistPop");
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
    if (target && target.closest && target.closest("input, textarea, select, [contenteditable], #miniBar, #carLyricLayer")) { active = false; return; }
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
let navigationId = 0;
function go(route, afterRender) {
  const id = ++navigationId;
  const applyRoute = () => {
    if (id !== navigationId) return;
    if (typeof cancelActiveSearch === "function") cancelActiveSearch(true);
    currentRoute = route;
    document.body.dataset.route = route || "";
    hideSearchHistPop();
    viewStack.length = 0;
    document.body.classList.remove("detail-view");
    const isMp = route === "m_player" && !!curSong;
    const vEl = $("#view");
    if (vEl) vEl.classList.toggle("view-mplayer", isMp);
    document.body.classList.toggle("in-mplayer", isMp);
    renderTabbar();
    (routes[route] || renderHome)();
    updateMiniBar();
    window.scrollTo(0, 0);
    afterRender?.();
  };
  if (_bootDone && typeof document.startViewTransition === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    const t = document.startViewTransition(applyRoute);
    t.finished.then(() => {
      if (id !== navigationId || afterRender) return;
      const v = $("#view");
      if (v) { v.setAttribute("tabindex", "-1"); v.focus({ preventScroll: true }); }
    }, () => {});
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
  ++_sugToken;
  clearTimeout(_sugTimer);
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
let _sugTimer = null;
let _sugToken = 0;
function renderSearchSuggestPop(q, items) {
  const pop = $("#searchHistPop");
  if (!pop) return;
  if (!Array.isArray(items) || !items.length) {
    if (!q) renderSearchHistPop();
    else pop.classList.add("hidden");
    return;
  }
  pop.innerHTML = `
    <div class="sh-head"><span>猜你想搜</span><span style="font-size:11px;color:var(--muted)">点击直搜</span></div>
    <div class="sh-sug-list">${items.map((it) => `
      <button class="sh-sug-item" type="button" data-kw="${esc(it.text)}">
        <span class="sh-sug-t">${ico("search")} ${esc(it.text)}</span>
        ${it.sub ? `<span class="sh-sug-s">${esc(it.sub)}</span>` : ""}
      </button>`).join("")}
    </div>`;
  pop.classList.remove("hidden");
  pop.querySelectorAll(".sh-sug-item").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      $("#searchInput").value = b.dataset.kw;
      syncSearchClear();
      triggerSearch();
    };
  });
}
function scheduleSearchSuggest() {
  clearTimeout(_sugTimer);
  const inp = $("#searchInput");
  const q = inp ? inp.value.trim() : "";
  if (q.length < 2) {
    if (!q && document.activeElement === inp) renderSearchHistPop();
    else hideSearchHistPop();
    return;
  }
  const tk = ++_sugToken;
  const modeAtReq = appMode;
  _sugTimer = setTimeout(async () => {
    try {
      const list = await NovaLocal.fetchSearchSuggestions(q, modeAtReq);
      if (tk !== _sugToken || modeAtReq !== appMode || document.activeElement !== inp || inp.value.trim() !== q) return;
      renderSearchSuggestPop(q, list);
    } catch {}
  }, 260);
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
  dismissChartGenres();
  closeChoice();
  stopWebPosters();
  calendarRequest?.abort();
  calendarRequest = null;
  doubanRequest?.abort();
  doubanRequest = null;
  homeRequest?.abort();
  homeRequest = null;
  chartRequest?.abort();
  chartRequest = null;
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
  if (!container || !window.CSS?.supports) return;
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
$("#searchInput").addEventListener("input", () => {
  syncSearchClear();
  scheduleSearchSuggest();
});
$("#searchInput").addEventListener("focus", () => {
  const q = $("#searchInput")?.value.trim() || "";
  if (q.length >= 2) scheduleSearchSuggest();
  else renderSearchHistPop();
});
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

const RECOMMEND_CHART_ID = "__recommend__";
const M_REC_CACHE_KEY = "m_rec_cache_v1";
const M_REC_TTL_MS = 6 * 3600 * 1000;

const songKey = (s) => (s ? `${s.source === "netease" ? "gd:netease" : s.source || "netease"}:${s.id || s.name}` : "");
const getMusicFavs = () => get("music_favs", []);
const isMusicFav = (song) => !!song && getMusicFavs().some((x) => songKey(x) === songKey(song));

function hasMusicPersonalSignals() {
  return getMusicFavs().length > 0 || get("music_hist", []).length > 0;
}
function resolveDefaultChartId() {
  return hasMusicPersonalSignals() ? RECOMMEND_CHART_ID : "3778678";
}
function invalidateMusicRecommendations() {
  try {
    localStorage.removeItem(M_REC_CACHE_KEY);
    delete _mem[M_REC_CACHE_KEY];
  } catch {}
}

let curChart = resolveDefaultChartId();
let curRecGroup = get("m_rec_group", "全部") || "全部";
let mRecMeta = { reason: "", group: "全部", empty: false, loading: false };
let discoverList = [];
let musicQueue = get("music_queue", []);
let curSongIdx = -1;
let curSong = null;
let curLyrics = [];
let activeLrcIdx = -1;
let mPlayMode = get("m_mode", "order");
let mErrCount = 0;
let mIsSearch = false;
let mSearchQuery = "";
let mSearchView = "track"; // "track" | "album"（搜索默认直接呈现在列表中的单曲）
let mSrcFilter = "all", mSearchNote = "", mCanPage = false, mPage = 1;
let musicChartGeneration = 0;
let mPlayToken = 0;
let mSwitching = false;
const DEFAULT_HOT_ARTISTS = ["周杰伦", "林俊杰", "陈奕迅", "G.E.M.邓紫棋", "薛之谦", "毛不易", "陶喆", "王菲"];

function clearMusicSearchState(clearInput = true) {
  mIsSearch = false;
  mSearchQuery = "";
  mSearchNote = "";
  mCanPage = false;
  mPage = 1;
  mSrcFilter = "all";
  discoverList = [];
  if (clearInput && appMode === "music") {
    const inp = $("#searchInput");
    if (inp && inp.value) {
      inp.value = "";
      if (typeof syncSearchClear === "function") syncSearchClear();
    }
  }
}

const audioEl = new Audio();
audioEl.preload = "auto";
audioEl.style.display = "none";
if (document.body) document.body.appendChild(audioEl);
// Keep the same favorites, lyric offsets and offline cache keys as older NetEase chart entries.
function toggleMusicFav(song) {
  if (!song) return;
  let favs = getMusicFavs();
  const key = songKey(song);
  const idx = favs.findIndex((x) => songKey(x) === key);
  if (idx >= 0) {
    favs.splice(idx, 1);
    set("music_favs", favs);
    invalidateMusicRecommendations();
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
    invalidateMusicRecommendations();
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
    // 支持网易云 YRC 逐字歌词格式：[lineStartMs,lineDurMs](wordStartMs,wordDurMs,0)词...
    const yrcHead = line.match(/^\[(\d+),(\d+)\](.+)$/);
    if (yrcHead && /\(\d+,\d+,\d+\)/.test(yrcHead[3])) {
      const lineT = Math.max(0, Number(((Number(yrcHead[1]) / 1000) + offsetSec).toFixed(3)));
      const lineEnd = Math.max(lineT + 0.3, Number((((Number(yrcHead[1]) + Number(yrcHead[2])) / 1000) + offsetSec).toFixed(3)));
      const words = [];
      let plain = "";
      const wordRe = /\((\d+),(\d+),\d+\)([^(]*)/g;
      let wm;
      while ((wm = wordRe.exec(yrcHead[3])) !== null) {
        const wText = wm[3];
        if (!wText) continue;
        plain += wText;
        words.push({
          t: Math.max(0, Number(((Number(wm[1]) / 1000) + offsetSec).toFixed(3))),
          d: Math.max(0.05, Number(wm[2]) / 1000),
          text: wText,
        });
      }
      const cleanText = plain.trim();
      if (!cleanText || !words.length) return;
      map.set(lineT, { t: lineT, end: lineEnd, text: cleanText, words });
      return;
    }

    const tags = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!tags.length) return;
    const text = line.replace(/\[[^\]]+\]/g, "").trim();
    if (!text) return;
    tags.forEach((m) => {
      const ms = m[3] ? (m[3].length === 1 ? Number(m[3]) * 100 : m[3].length === 2 ? Number(m[3]) * 10 : Number(m[3])) / 1000 : 0;
      const t = Math.max(0, Number((Number(m[1]) * 60 + Number(m[2]) + ms + offsetSec).toFixed(2)));
      const prev = map.get(t);
      map.set(t, prev ? { t, text: prev.text + "\n" + text } : { t, text });
    });
  });
  return [...map.values()].sort((a, b) => a.t - b.t);
}


function normRecName(name) {
  return String(name || "").toLowerCase().replace(/[\s\-_·.,，。'"!！?？()（）【】《》]+/g, "");
}

function shuffleArr(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 基于用户歌单与听歌记录生成个性化推荐列表（相似单曲 + 常听歌手多源融合） */
async function loadPlaylistRecommendations(opts = {}) {
  const force = !!opts.force;
  const groups = typeof getMusicFavGroups === "function" ? getMusicFavGroups() : ["全部", "我喜欢的音乐"];
  const reqGroup = opts.group || curRecGroup || "全部";
  const group = groups.includes(reqGroup) ? reqGroup : "全部";
  curRecGroup = group;
  set("m_rec_group", group);

  const generation = ++musicChartGeneration;
  mSrcFilter = "all";
  curChart = RECOMMEND_CHART_ID;
  mIsSearch = false;

  const favs = getMusicFavs().map((x) => ({ ...x, group: x.group || "我喜欢的音乐" }));
  const hist = get("music_hist", []);
  const groupFavs = group === "全部" ? favs : favs.filter((x) => x.group === group);
  const seedSongs = groupFavs.length
    ? (group === "全部" ? [...groupFavs, ...hist.slice(0, 12)] : groupFavs)
    : [...favs, ...hist];

  if (!seedSongs.length) {
    discoverList = [];
    mRecMeta = { empty: true, loading: false, group, reason: "收藏几首喜欢的歌或导入歌单后，即可为你量身推荐" };
    if (currentRoute === "m_discover") renderMusicDiscover();
    return;
  }

  const fp = `${group}|${seedSongs.length}|${seedSongs.slice(0, 6).map(songKey).join(",")}|${hist.slice(0, 3).map(songKey).join(",")}`;
  const cached = get(M_REC_CACHE_KEY, null);
  if (!force && cached && cached.fp === fp && Array.isArray(cached.tracks) && cached.tracks.length
      && Date.now() - (cached.at || 0) < M_REC_TTL_MS) {
    discoverList = cached.tracks;
    mRecMeta = { ...(cached.meta || {}), empty: false, loading: false, group };
    if (!curSong && discoverList.length) musicQueue = discoverList;
    if (currentRoute === "m_discover") renderMusicDiscover();
    return;
  }

  mRecMeta = {
    empty: false,
    loading: true,
    group,
    reason: group === "全部" ? "正在结合你的歌单与听歌记录生成推荐…" : `正在根据歌单「${group}」为你挑选相似歌曲…`,
  };
  if (currentRoute === "m_discover") renderMusicDiscover();

  const ownedKeys = new Set([...favs, ...hist.slice(0, 12)].map(songKey));
  const ownedNames = new Set([...favs, ...hist.slice(0, 12)].map((x) => normRecName(x.name)).filter(Boolean));

  const rankedArtists = extractArtistsFromSongs(seedSongs, 10);
  const artistSeeds = rankedArtists.length
    ? [rankedArtists[0], ...shuffleArr(rankedArtists.slice(1)).slice(0, 2)].filter((v, i, a) => v && a.indexOf(v) === i)
    : shuffleArr(DEFAULT_HOT_ARTISTS).slice(0, 3);

  const neteaseSeeds = shuffleArr(
    seedSongs.filter((s) => s && (s.source === "netease" || s.sourceId === "netease_direct" || (/^\d+$/.test(String(s.id || "")) && s.source !== "kuwo")))
  ).slice(0, 3);

  try {
    const [simiBatches, artistBatches] = await Promise.all([
      Promise.all(neteaseSeeds.map(async (s) => {
        try {
          const d = await NovaLocal.fetchJson(`https://music.163.com/api/v1/discovery/simiSong?songid=${encodeURIComponent(s.id)}`, {
            headers: { Referer: "https://music.163.com/" },
            timeoutMs: 5500,
          });
          return Array.isArray(d?.songs) ? d.songs.map((tr) => ({
            id: String(tr.id || ""),
            name: tr.name || "未知歌曲",
            artist: (tr.artists || tr.ar || []).map((a) => a?.name).filter(Boolean).join(" / ") || "未知歌手",
            album: tr.album?.name || tr.al?.name || "",
            source: "netease",
            sourceId: "netease_direct",
            pic: (tr.album?.picUrl || tr.al?.picUrl || "").replace(/^http:\/\//, "https://"),
            url: "",
            lrc: "",
          })) : [];
        } catch {
          return [];
        }
      })),
      Promise.all(artistSeeds.map((art) => NovaLocal.searchMusicTracks(art, { limit: 15, audioOnly: true }).catch(() => []))),
    ]);

    if (generation !== musicChartGeneration || mIsSearch) return;

    const simiPool = shuffleArr(simiBatches.flat());
    const artistPool = shuffleArr(artistBatches.flat());

    // 先交错合并相似单曲与歌手曲目，优先排除已收藏与重复歌名
    const interleave = [];
    const maxLen = Math.max(simiPool.length, artistPool.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < simiPool.length) interleave.push(simiPool[i]);
      if (i < artistPool.length) interleave.push(artistPool[i]);
    }

    const pickTracks = (skipOwned) => {
      const seenKeys = new Set();
      const seenNames = new Set();
      const artistHits = new Map();
      const res = [];
      for (const t of interleave) {
        if (!t || !t.name || isFakeCoverTrack(t.name, "")) continue;
        const k = songKey(t);
        const nn = normRecName(t.name);
        if (!k || seenKeys.has(k) || (nn && seenNames.has(nn))) continue;
        if (skipOwned && (ownedKeys.has(k) || (nn && ownedNames.has(nn)))) continue;
        const mainArtist = cleanArtistText(t.artist).split(/\s*\/\s*/)[0] || "";
        if (mainArtist && (artistHits.get(mainArtist) || 0) >= 6) continue;
        seenKeys.add(k);
        if (nn) seenNames.add(nn);
        if (mainArtist) artistHits.set(mainArtist, (artistHits.get(mainArtist) || 0) + 1);
        res.push(t);
        if (res.length >= 40) break;
      }
      return res;
    };

    let recList = pickTracks(true);
    if (recList.length < 12) recList = pickTracks(false);

    if (!recList.length && cached && Array.isArray(cached.tracks) && cached.tracks.length) {
      recList = cached.tracks;
    }

    const basisLabel = group === "全部" ? "你的歌单与常听偏好" : `歌单「${group}」`;
    const artistHint = artistSeeds.slice(0, 3).join(" / ");
    mRecMeta = {
      empty: false,
      loading: false,
      group,
      reason: recList.length
        ? `基于${basisLabel}${artistHint ? `（${artistHint} 等）` : ""}为你推荐`
        : "推荐暂时连接较慢，点击「换一批」重试或切换榜单",
    };
    discoverList = recList;
    if (recList.length) {
      set(M_REC_CACHE_KEY, { fp, at: Date.now(), meta: mRecMeta, tracks: recList.map(({ alternates, ...t }) => t) });
      if (!curSong) musicQueue = discoverList;
    }
    if (currentRoute === "m_discover") renderMusicDiscover();
  } catch {
    if (generation !== musicChartGeneration || mIsSearch) return;
    if (cached && Array.isArray(cached.tracks) && cached.tracks.length) {
      discoverList = cached.tracks;
      mRecMeta = { ...(cached.meta || {}), empty: false, loading: false, group };
    } else {
      mRecMeta = { empty: false, loading: false, group, reason: "网络波动，暂未拉取到推荐，可点击「换一批」重试" };
    }
    if (currentRoute === "m_discover") renderMusicDiscover();
  }
}

async function loadChart(chartId = curChart) {
  if (chartId === RECOMMEND_CHART_ID) {
    return loadPlaylistRecommendations();
  }
  const generation = ++musicChartGeneration;
  mSrcFilter = "all";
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
    if (generation !== musicChartGeneration) return;
    const tracks = d?.playlist?.tracks;
    if (Array.isArray(tracks) && tracks.length) {
      discoverList = tracks.slice(0, 45).map((tr) => ({
        id: String(tr.id || ""),
        name: tr.name || "未知歌曲",
        artist: (tr.ar || tr.artists || []).map((a) => a?.name).filter(Boolean).join(" / ") || "未知歌手",
        album: tr.al?.name || tr.album?.name || "",
        source: "netease", sourceId:"netease_direct",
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
    if (generation !== musicChartGeneration) return;
    try {
      const list = await fetchJson(u, 7000);
      if (generation !== musicChartGeneration) return;
      if (Array.isArray(list) && list.length) {
        discoverList = list.slice(0, 40).map((x) => ({
          id: String(x.id || ((x.url || "").match(/[?&]id=(\d+)/)?.[1] || "")),
          name: x.name || x.title || "未知歌曲",
          artist: x.artist || x.author || "未知歌手",
          album: x.album || "",
          source: "netease", sourceId:"netease_direct",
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
  if (generation !== musicChartGeneration || discoverList.length || currentRoute !== "m_discover" || mIsSearch) return;
  const wrap = $("#mListWrap");
  if (!NovaLocal.hasNativeHttp() && wrap) {
    wrap.innerHTML = `<div class="empty">网页暂时读不到音乐榜单，可直接搜索歌曲或打开本地歌单。<br>
      <button class="btn ghost" id="retryMusicChart" type="button">重试</button></div>`;
    $("#retryMusicChart").onclick = () => {
      wrap.innerHTML = '<div class="empty">正在载入精选曲库…</div>';
      loadChart(chartId);
    };
  } else toast("榜单加载较慢，可直接搜索歌曲或播放本地歌单");
}

function isFakeCoverTrack(name, q) {
  const ql = String(q || "").toLowerCase();
  const fakeRe = /原唱|翻唱|伴奏|纯音乐|八音盒|铃声|童声|儿歌|DJ|慢摇|remix|cover|instrumental|karaoke|3d环绕|吉他版|钢琴版|古筝|二胡|萨克斯|唢呐|戏腔|朗诵|变调/i;
  return fakeRe.test(String(name || "")) && !fakeRe.test(ql);
}

function musicVariants(row) {
  const {alternates,...primary} = row;
  return [primary,...(Array.isArray(alternates) ? alternates : [])];
}

function musicResultsForSource(list, sourceId) {
  if (sourceId === "all") return list;
  return list.flatMap(row => {
    const variants = musicVariants(row);
    const index = variants.findIndex(t => t.sourceId === sourceId);
    if (index < 0) return [];
    const [selected] = variants.splice(index,1);
    return [{...selected,alternates:variants}];
  });
}

function musicSearchSources() {
  const sources = new Map();
  for (const row of discoverList) for (const t of musicVariants(row)) {
    if (t.sourceId) sources.set(t.sourceId,t.sourceName);
  }
  return [["all","全部来源"], ...sources];
}

async function searchMusic(q, page = 1) {
  q = String(q || "").trim();
  if (!q) return;
  cancelActiveSearch(true);
  ++musicChartGeneration;
  const mine = ++viewRequest;
  const ac = new AbortController();
  _searchAbort = ac;
  setSearchLoading(true);
  const more = page > 1;
  const view = $("#view");
  if (more) {
    $("#mMoreMusic").disabled = true;
    $("#mMoreMusic").textContent = "正在搜索更多…";
  } else {
    view.innerHTML = `<div class="section-title">${ico("search")} 搜索「${esc(q)}」</div>
      ${renderSearchLoadingHtml(q,"正在搜索已启用的曲库…")}
      <div class="music-progress" role="status" id="mProgress"></div>
      <button type="button" class="btn ghost block" hidden id="mShowNow">先看已找到的歌曲</button>`;
  }
  let status = {total:0,hits:0,failed:0,more:false};
  const partial = [];
  const active = () => mine === viewRequest && !ac.signal.aborted;
  function show(rows, early = false) {
    if (!active()) return;
    ac.abort();
    _searchAbort = null;
    setSearchLoading(false);
    const before = more ? discoverList.length : 0;
    if (!more) {
      mSearchView = "track";
      mSrcFilter = "all";
      discoverList = rows;
    } else {
      // Keep existing scroll positions when appending another page.
      const previous = discoverList.flatMap(musicVariants);
      const merged = NovaLocal.mergeMusicTracks([previous,rows.flatMap(musicVariants)],q,600);
      const byId = new Map();
      for (const x of merged) for (const t of musicVariants(x)) byId.set(songKey(t),x);
      discoverList = [...new Set([...discoverList.map(x=>byId.get(songKey(x)) || x),...merged])].slice(0,600);
    }
    mIsSearch = true;
    mSearchQuery = q;
    mPage = page;
    const interrupted = status.total > 0 && status.total === status.failed;
    mCanPage = !early && !!status.more && discoverList.length > before && discoverList.length < 600;
    mSearchNote = early ? "已停止等待其余曲库" : !status.total ? "尚未启用音乐源" :
      interrupted ? "暂时连不上曲库，请稍后重试" :
      (more ? `本页新增 ${discoverList.length - before} 首` : `${status.hits} 路返回歌曲`)
      + (status.failed ? ` · ${status.failed} 路暂时不可用` : "");
    if (more && interrupted) { mPage--; mCanPage = true; }
    if (!curSong && discoverList.length) {
      musicQueue = discoverList;
      curSongIdx = -1;
    }
    if (more) renderMusicDiscover();
    else if (appMode !== "music") switchMode("music","m_discover");
    else go("m_discover");
  }
  if (!more) $("#mShowNow").onclick = () => show(NovaLocal.mergeMusicTracks(partial,q,300),true);
  try {
    const list = await NovaLocal.searchMusicTracks(q,{limit:300,page,signal:ac.signal,
      onProgress(stats,rows) {
        if (!active()) return;
        status = stats;
        if (!more) {
          if (rows.length) { partial.push(rows); $("#mShowNow").hidden = false; }
          $("#mProgress").textContent = `已查 ${stats.done} / ${stats.total} 路 · ${stats.hits} 路找到歌曲`;
        }
      }
    });
    show(list);
  } catch {
    if (!active()) return;
    if (more) renderMusicDiscover();
    else view.innerHTML = '<div class="empty">搜索没有完成，请重试</div>';
    toast("曲库搜索未完成");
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
    setAudioSource(playUrl);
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

/** 为音频元素设置播放地址：在 APK 内优先使用同源 HTTPS 拦截代理，避免 Mixed Content 拦截 */
function setAudioSource(rawUrl) {
  const cleanUrl = String(rawUrl || "").trim();
  if (!cleanUrl) {
    audioEl._rawUrl = "";
    audioEl._localProxied = false;
    audioEl.removeAttribute?.("crossorigin");
    try { audioEl.crossOrigin = null; } catch {}
    audioEl.removeAttribute?.("src");
    return "";
  }
  audioEl._rawUrl = cleanUrl;
  let targetUrl = cleanUrl;
  let proxiedFlag = false;
  const pageOrigin = (location.origin && location.origin !== "null") ? location.origin : "";
  if (cleanUrl.startsWith("blob:") || (pageOrigin && cleanUrl.startsWith(pageOrigin))) {
    // 离线缓存或同源流原生支持频谱分析，无需代理
  } else if (window.NovaNative && typeof window.NovaNative.getLocalMediaUrl === "function") {
    try {
      const proxied = String(window.NovaNative.getLocalMediaUrl(cleanUrl) || "").trim();
      const sameOriginProxy = (pageOrigin && proxied.startsWith(pageOrigin))
        || proxied.startsWith("https://kouyibaba.github.io/novahub-web/__nh_local__/");
      // 仅使用同源 HTTPS 拦截地址（v3.2.9+），或同协议地址；跳过旧版 v3.2.8 在 HTTPS 下会触发 Mixed Content 的 http://127.0.0.1
      if (proxied && (sameOriginProxy || location.protocol !== "https:")) {
        targetUrl = proxied;
        proxiedFlag = true;
      }
    } catch {}
  }
  audioEl._localProxied = proxiedFlag;
  audioEl.removeAttribute?.("crossorigin");
  try { audioEl.crossOrigin = null; } catch {}
  if (proxiedFlag && targetUrl.startsWith("http://")) {
    audioEl.crossOrigin = "anonymous";
  }
  audioEl.src = targetUrl;
  return targetUrl;
}

function isAudioAnalyserEligible(src) {
  if (!src) return false;
  const pageOrigin = (location.origin && location.origin !== "null") ? location.origin : "";
  if (src.startsWith("blob:") || (pageOrigin && src.startsWith(pageOrigin))
      || src.startsWith("https://kouyibaba.github.io/novahub-web/__nh_local__/")) return true;
  if (src.startsWith("http://127.0.0.1:") && audioEl._localProxied) return true;
  return false;
}

async function resolveSongUrl(song, brOverride = null) {
  const res = await NovaLocal.resolveMusicTrackUrl(song, brOverride || mBr);
  song._streamOnly = !!res?.streamOnly || !!(res?.fallbackTrack || song).source?.startsWith("gd:");
  if (res && res.pic && !song.pic) song.pic = res.pic;
  if (res && res.fallbackTrack) {
    song._resolvedTrack = res.fallbackTrack;
  } else {
    delete song._resolvedTrack;
  }
  if (res && res.fallbackSource) {
    toast(`原音源受限，已自动切至「${res.fallbackSource}」`, 1600);
  }
  return ensureHttpsAudio(res?.url || "");
}

const MUSIC_OFFLINE_CACHE = "novahub-music-offline-v1";
const getLyricOffset = (song) => {
  if (!song) return 0;
  const map = get("m_lrc_offsets", {});
  return Number(map[songKey(song)]) || 0;
};
function saveLyricOffset(song, sec) {
  if (!song) return;
  const map = get("m_lrc_offsets", {});
  const v = Number((Number(sec) || 0).toFixed(2));
  if (Math.abs(v) < 0.01) delete map[songKey(song)];
  else map[songKey(song)] = v;
  set("m_lrc_offsets", map);
}
const getCustomLyric = (song) => (song ? (get("m_lrc_custom", {})[songKey(song)] || "") : "");
function saveCustomLyric(song, lrcRaw) {
  if (!song) return;
  const map = get("m_lrc_custom", {});
  const k = songKey(song);
  if (!lrcRaw) delete map[k];
  else map[k] = String(lrcRaw);
  // 控制本地存储体积，最多保留最近 30 首自定义歌词
  const keys = Object.keys(map);
  if (keys.length > 30) delete map[keys[0]];
  set("m_lrc_custom", map);
}

let _curOfflineBlobUrl = "";
async function getOfflineMusicBlobUrl(song) {
  if (!song || typeof caches === "undefined") return "";
  try {
    const cache = await caches.open(MUSIC_OFFLINE_CACHE);
    const keyReq = new Request("https://offline.novahub.local/track/" + encodeURIComponent(songKey(song)));
    const resp = await cache.match(keyReq);
    if (!resp) return "";
    const blob = await resp.blob();
    if (!blob || blob.size < 4096) return "";
    if (_curOfflineBlobUrl) { try { URL.revokeObjectURL(_curOfflineBlobUrl); } catch {} }
    _curOfflineBlobUrl = URL.createObjectURL(blob);
    return _curOfflineBlobUrl;
  } catch {
    return "";
  }
}

async function cacheSongOffline(song) {
  if (!song || song.source === "audius" || song.source?.startsWith("gd:") || typeof caches === "undefined") return false;
  try {
    const cache = await caches.open(MUSIC_OFFLINE_CACHE);
    const keyReq = new Request("https://offline.novahub.local/track/" + encodeURIComponent(songKey(song)));
    if (await cache.match(keyReq)) return true;
    const playUrl = await resolveSongUrl(song, "320");
    if (song._streamOnly) return false;
    if (!playUrl) return false;
    const resp = await fetch(playUrl, { mode: "cors" });
    if (!resp.ok) return false;
    await cache.put(keyReq, resp.clone());
    return true;
  } catch {
    return false;
  }
}

function syncLyricHighlightNow() {
  if (!curLyrics.length) return;
  const t = (audioEl.currentTime || 0) + getLyricOffset(curSong);
  let ni = -1;
  for (let i = 0; i < curLyrics.length; i++) {
    if (t >= curLyrics[i].t) ni = i; else break;
  }
  activeLrcIdx = ni;
  updateMiniBar();
  syncMediaSessionTitle();
  syncMediaSessionState();
  drawPipLyrics();
  if (carLyricActive) highlightCarLyric(ni);
  if (currentRoute === "m_player") highlightLyric(ni);
}

async function openLyricAdjustModal() {
  if (!curSong) return;
  const targetSong = curSong;
  const renderOffsetTxt = () => {
    const off = getLyricOffset(targetSong);
    return off === 0 ? "0.0s（默认）" : `${off > 0 ? "+" : ""}${off.toFixed(1)}s（${off > 0 ? "提前" : "延后"}）`;
  };
  const p = modal(`歌词微调与换词 · ${targetSong.name}`, `
    <div style="text-align:left">
      <div class="hint" style="margin:0 0 8px">时间轴偏移：<strong id="lrcOffVal">${renderOffsetTxt()}</strong></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
        <button type="button" class="btn ghost" id="lrcOffMinus" style="flex:1">-0.5s 延后</button>
        <button type="button" class="btn ghost" id="lrcOffReset">重置</button>
        <button type="button" class="btn ghost" id="lrcOffPlus" style="flex:1">+0.5s 提前</button>
      </div>
      <div class="hint" style="margin:0 0 8px">若当前歌词不是这首歌或版本不对，可手动换一条：</div>
      <button type="button" class="btn primary block" id="lrcSearchCandBtn">${ico("search")} 搜索更多版本歌词</button>
      <div id="lrcCandBox" style="margin-top:8px"></div>
    </div>`);
  if ($("#modalCancel")) $("#modalCancel").style.display = "none";
  if ($("#modalOk")) $("#modalOk").textContent = "完成";

  setTimeout(() => {
    const stepOff = (delta) => {
      const next = delta === 0 ? 0 : Number((getLyricOffset(targetSong) + delta).toFixed(1));
      saveLyricOffset(targetSong, next);
      if ($("#lrcOffVal")) $("#lrcOffVal").textContent = renderOffsetTxt();
      syncLyricHighlightNow();
    };
    $("#lrcOffMinus")?.addEventListener("click", () => stepOff(-0.5));
    $("#lrcOffPlus")?.addEventListener("click", () => stepOff(0.5));
    $("#lrcOffReset")?.addEventListener("click", () => stepOff(0));

    $("#lrcSearchCandBtn")?.addEventListener("click", async () => {
      const btn = $("#lrcSearchCandBtn");
      const box = $("#lrcCandBox");
      if (!btn || !box) return;
      btn.disabled = true;
      btn.textContent = "正在检索候选歌词…";
      try {
        const cands = await NovaLocal.searchMusicLyricCandidates(targetSong);
        if (!cands.length) {
          box.innerHTML = `<div class="hint">未找到更多候选歌词</div>`;
          btn.disabled = false;
          btn.textContent = "重新搜索候选歌词";
          return;
        }
        box.innerHTML = `<div class="route-switch-list" style="max-height:28vh">${cands.map((c, i) => `
          <button type="button" class="route-switch-item" data-lci="${i}">
            <span>${esc(c.name)} · ${esc(c.artist || "未知歌手")}${c.album ? ` (${esc(c.album)})` : ""}</span>
            <span class="rs-badge">${c.source === "kuwo" ? "酷我" : "网易云"}</span>
          </button>`).join("")}</div>`;
        box.querySelectorAll("[data-lci]").forEach((cb) => {
          cb.onclick = async () => {
            const c = cands[Number(cb.dataset.lci)];
            if (!c) return;
            cb.disabled = true;
            cb.querySelector(".rs-badge").textContent = "载入中…";
            const raw = await NovaLocal.fetchMusicLyricByCandidate(c);
            const parsed = parseLrc(raw);
            if (!parsed.length) {
              toast("该候选暂无时间轴歌词，请试下一条");
              cb.disabled = false;
              cb.querySelector(".rs-badge").textContent = "无歌词";
              return;
            }
            saveCustomLyric(targetSong, raw);
            if (curSong && songKey(curSong) === songKey(targetSong)) {
              curLyrics = parsed;
              syncLyricHighlightNow();
              if (carLyricActive) renderCarLyricsBox();
              if (currentRoute === "m_player") renderLyricsBox();
            }
            $("#modal")?.classList.add("hidden");
            toast("已切换并记住该版本歌词");
          };
        });
        btn.textContent = `找到 ${cands.length} 条候选歌词`;
      } catch {
        box.innerHTML = `<div class="hint">检索失败，请稍后重试</div>`;
        btn.disabled = false;
        btn.textContent = "搜索更多版本歌词";
      }
    });
  }, 0);
  await p;
}

/** 私人漫游无限电台：基于用户常听歌手与收藏风格生成混洗连播歌单 */
async function startPersonalRoam() {
  toast("正在为你调制专属私人漫游电台…", 1800);
  const favs = getMusicFavs();
  const hist = get("music_hist", []);
  const pool = extractArtistsFromSongs([...favs, ...hist], 10);
  DEFAULT_HOT_ARTISTS.forEach((a) => { if (pool.length < 8 && !pool.includes(a)) pool.push(a); });
  const picked = pool.slice().sort(() => Math.random() - 0.5).slice(0, 3);
  try {
    const batches = await Promise.all(
      picked.map((art) => NovaLocal.searchMusicTracks(art, { limit: 15, audioOnly:true }).catch(() => []))
    );
    const seen = new Set();
    const roamList = [];
    for (const list of batches) {
      for (const s of list) {
        if (!s || !s.name || isFakeCoverTrack(s.name, "")) continue;
        const k = songKey(s);
        if (seen.has(k)) continue;
        seen.add(k);
        roamList.push(s);
      }
    }
    if (!roamList.length) return toast("电台生成较慢，请稍后再试");
    // Fisher-Yates 洗牌
    for (let i = roamList.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [roamList[i], roamList[j]] = [roamList[j], roamList[i]];
    }
    toast(`私人漫游已开启（${picked.join(" / ")} 等 ${roamList.length} 首）`, 2000);
    playSongFromList(roamList, 0, true);
  } catch {
    toast("私人漫游加载失败，请稍后再试");
  }
}

async function loadSongLyrics(song, token, ownerSong = null) {
  const targetOwner = ownerSong || song;
  curLyrics = [];
  activeLrcIdx = -1;
  try {
    const customRaw = getCustomLyric(targetOwner);
    const lrcRaw = customRaw || await NovaLocal.fetchMusicLyric(song);
    if (token !== mPlayToken) return;
    const parsed = parseLrc(lrcRaw);
    if (parsed.length && curSong && songKey(curSong) === songKey(targetOwner)) {
      curLyrics = parsed;
      const t = (audioEl.currentTime || 0) + getLyricOffset(curSong);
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
  if (token === mPlayToken) {
    if (carLyricActive) renderCarLyricsBox();
    if (currentRoute === "m_player") renderLyricsBox();
  }
}

function stopMusicForVideo() {
  if (typeof carLyricActive !== "undefined" && carLyricActive) closeCarLyricMode();
  mPlayToken++;
  mSwitching = true;
  try { audioEl.pause(); } catch {}
  mSwitching = false;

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

}

async function playSongFromList(list, idx, openPlayerView = false) {


  const song = list[idx];
  if (!song) return;
  const token = ++mPlayToken;
  let matchedUrl = "";
  if (song.catalog) {
    toast("正在匹配同一首歌的音频…");
    matchedUrl = await getOfflineMusicBlobUrl(song) || await resolveSongUrl(song);
    if (token !== mPlayToken) return;
    if (!matchedUrl) return toast("暂未匹配到同一版本的音频，请选择其他结果",2800);
  }
  pauseVideoForAudio();
  musicQueue = list;
  if (Array.isArray(list) && list.length) {
    set("music_queue", list.slice(0, 80).map(({ alternates, ...t }) => t));
  }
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
  if (carLyricActive) syncCarLyricSong();
  // 优先检查本地离线缓存，未命中则解析在线直链（若发生跨音源换源则拿换源后同源曲目拉歌词）
  const offlineUrl = matchedUrl || await getOfflineMusicBlobUrl(song);
  if (token !== mPlayToken) return;
  const playUrl = offlineUrl || ensureHttpsAudio(await resolveSongUrl(song));
  if (token !== mPlayToken) return;
  if (!playUrl) { handleMusicError(); return; }
  const lrcTrack = song._resolvedTrack || song;
  loadSongLyrics(lrcTrack, token, song);
  setAudioSource(playUrl);
  audioEl.currentTime = 0;
  audioEl.load();
  audioEl.play().then(() => {
    if (token !== mPlayToken) return;
    mErrCount = 0;
    if (carLyricActive) ensureCarAudioAnalyser();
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
  // 若本机 CORS 代理拉流异常且尚未绑定 MediaElementSource，尝试直连原地址播放
  if (audioEl._localProxied && audioEl._rawUrl && !_carAnalyser) {
    const raw = audioEl._rawUrl;
    audioEl._localProxied = false;
    audioEl.removeAttribute?.("crossorigin");
    try { audioEl.crossOrigin = null; } catch {}
    audioEl.src = raw;
    audioEl.load();
    audioEl.play().catch(() => {});
    return;
  }
  // 高码率或 FLAC 流若偶发解码/加载失败，先降级尝试 128k MP3 再决定切歌
  if (!curSong._tried128 && mBr !== "128") {
    curSong._tried128 = true;
    const token = mPlayToken;
    const fbUrl = ensureHttpsAudio(await resolveSongUrl(curSong, "128"));
    if (token !== mPlayToken) return;
    if (fbUrl && fbUrl !== audioEl._rawUrl) {
      setAudioSource(fbUrl);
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
    if (carLyricActive) highlightCarLyric(ni);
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
    else if (act === "prev" && P.eps.length > 1 && P.idx > 0) selectEpisodeIndex(P.idx - 1);
    else if (act === "next" && P.eps.length > 1 && P.idx + 1 < P.eps.length) selectEpisodeIndex(P.idx + 1);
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
  let ni = nextMusicIdx(1);
  // A directory-only result is useful on deliberate selection but should not stop a playing queue.
  if (ni >= 0 && musicQueue[ni]?.catalog && !musicQueue[ni]._resolvedTrack) {
    const from = ni;
    do {
      ni = (ni+1) % musicQueue.length;
    } while (ni !== from && musicQueue[ni]?.catalog && !musicQueue[ni]._resolvedTrack);
    if (ni === from || ni === curSongIdx) return;
  }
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
    const t = (audioEl.currentTime || 0) + getLyricOffset(curSong);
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
      if (carLyricActive) highlightCarLyric(ni);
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

function peekMusicTrackName(step) {
  if (!musicQueue.length) return "";
  if (mPlayMode === "shuffle" && musicQueue.length > 1) return step > 0 ? "随机下一首" : "随机上一首";
  const base = curSongIdx >= 0 ? curSongIdx : 0;
  const idx = (base + step + musicQueue.length) % musicQueue.length;
  return musicQueue[idx]?.name || "";
}

let _miniSwipeSuppressClickAt = 0;
let _miniSwipeAnimating = false;
function bindMiniBarSwipe(bar) {
  if (!bar || bar._nhSwipeBound) return;
  bar._nhSwipeBound = true;
  const THRESHOLD = 52;
  let tracking = false, lockedAxis = "", sx = 0, sy = 0, dx = 0, activePid = null;

  const updateDragVisual = (offsetX) => {
    const card = bar.querySelector(".mini-card");
    const prevEl = bar.querySelector(".mini-peek-prev");
    const nextEl = bar.querySelector(".mini-peek-next");
    if (!card) return;
    const damped = Math.sign(offsetX) * Math.min(132, Math.pow(Math.abs(offsetX), 0.88) * 1.12);
    card.style.transition = "none";
    card.style.transform = `translateX(${damped.toFixed(1)}px)`;
    const ratio = Math.min(1, Math.abs(offsetX) / THRESHOLD);
    const ready = Math.abs(offsetX) >= THRESHOLD;
    if (prevEl) {
      prevEl.style.opacity = offsetX > 8 ? String(ratio) : "0";
      prevEl.classList.toggle("ready", offsetX >= THRESHOLD);
    }
    if (nextEl) {
      nextEl.style.opacity = offsetX < -8 ? String(ratio) : "0";
      nextEl.classList.toggle("ready", offsetX <= -THRESHOLD);
    }
    return ready;
  };

  const resetCard = (animated = true) => {
    const card = bar.querySelector(".mini-card");
    const prevEl = bar.querySelector(".mini-peek-prev");
    const nextEl = bar.querySelector(".mini-peek-next");
    if (prevEl) { prevEl.style.opacity = "0"; prevEl.classList.remove("ready"); }
    if (nextEl) { nextEl.style.opacity = "0"; nextEl.classList.remove("ready"); }
    if (card) {
      card.style.transition = animated ? "transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease" : "none";
      card.style.transform = "translateX(0px)";
      card.style.opacity = "1";
    }
  };

  const commitDockSwitch = (step) => {
    // step = 1: 左滑切下一首 (slideSign = -1); step = -1: 右滑切上一首 (slideSign = 1)
    if (!musicQueue.length || _miniSwipeAnimating) { resetCard(true); return; }
    const targetIdx = nextMusicIdx(step);
    if (targetIdx < 0) { resetCard(true); return; }
    _miniSwipeAnimating = true;
    _miniSwipeSuppressClickAt = Date.now();
    try { navigator.vibrate?.(12); } catch {}
    const slideSign = step > 0 ? -1 : 1;
    const card = bar.querySelector(".mini-card");
    const prevEl = bar.querySelector(".mini-peek-prev");
    const nextEl = bar.querySelector(".mini-peek-next");
    if (prevEl) prevEl.style.opacity = "0";
    if (nextEl) nextEl.style.opacity = "0";
    if (card) {
      card.style.transition = "transform 0.16s ease-in, opacity 0.16s ease-in";
      card.style.transform = `translateX(${slideSign * 145}px)`;
      card.style.opacity = "0.15";
    }
    setTimeout(() => {
      playSongFromList(musicQueue, targetIdx, false);
      const freshCard = bar.querySelector(".mini-card");
      if (freshCard) {
        freshCard.style.transition = "none";
        freshCard.style.transform = `translateX(${-slideSign * 92}px)`;
        freshCard.style.opacity = "0.35";
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            freshCard.style.transition = "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s ease-out";
            freshCard.style.transform = "translateX(0px)";
            freshCard.style.opacity = "1";
          });
        });
      }
      setTimeout(() => { _miniSwipeAnimating = false; }, 280);
    }, 155);
  };

  const startGesture = (x, y) => {
    if (_miniSwipeAnimating || !musicQueue.length) return false;
    tracking = true;
    lockedAxis = "";
    sx = x;
    sy = y;
    dx = 0;
    return true;
  };
  const moveGesture = (x, y, ev) => {
    if (!tracking) return;
    const curDx = x - sx;
    const curDy = y - sy;
    if (!lockedAxis) {
      if (Math.abs(curDx) < 10 && Math.abs(curDy) < 10) return;
      if (Math.abs(curDx) > Math.abs(curDy) * 1.25) {
        lockedAxis = "x";
      } else {
        lockedAxis = "y";
        tracking = false;
        resetCard(false);
        return;
      }
    }
    if (lockedAxis === "x") {
      if (ev && ev.cancelable) ev.preventDefault();
      dx = curDx;
      updateDragVisual(dx);
    }
  };
  const endGesture = (cancelled = false) => {
    if (!tracking) return;
    const finalAxis = lockedAxis;
    const finalDx = dx;
    tracking = false;
    lockedAxis = "";
    dx = 0;
    if (finalAxis !== "x") return;
    _miniSwipeSuppressClickAt = Date.now();
    if (!cancelled && Math.abs(finalDx) >= THRESHOLD) {
      commitDockSwitch(finalDx < 0 ? 1 : -1);
    } else {
      resetCard(true);
    }
  };

  bar.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1 || e.target.closest?.("button")) return;
    startGesture(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  bar.addEventListener("touchmove", (e) => {
    if (!tracking || e.touches.length !== 1) return;
    moveGesture(e.touches[0].clientX, e.touches[0].clientY, e);
  }, { passive: false });
  bar.addEventListener("touchend", () => endGesture(false));
  bar.addEventListener("touchcancel", () => endGesture(true));

  bar.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" || e.button > 0 || e.target.closest?.("button")) return;
    if (startGesture(e.clientX, e.clientY)) {
      activePid = e.pointerId;
      bar.setPointerCapture?.(e.pointerId);
    }
  });
  bar.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || activePid !== e.pointerId) return;
    moveGesture(e.clientX, e.clientY, e);
  });
  const endPtr = (e, cancelled) => {
    if (e.pointerType === "touch" || activePid !== e.pointerId) return;
    activePid = null;
    endGesture(cancelled);
  };
  bar.addEventListener("pointerup", (e) => endPtr(e, false));
  bar.addEventListener("pointercancel", (e) => endPtr(e, true));
}

function updateMiniBar() {
  const bar = $("#miniBar");
  if (!bar) return;
  if (appMode !== "music" || !curSong || currentRoute === "m_player") { bar.classList.add("hidden"); return; }
  bar.classList.remove("hidden");
  bindMiniBarSwipe(bar);
  const lrcLine = activeLrcIdx >= 0 && curLyrics[activeLrcIdx] ? curLyrics[activeLrcIdx].text.replace(/\n/g, " ") : (curSong.artist || "左右滑动切歌 · 点击看歌词");
  const cls = "mini-cov" + (audioEl.paused ? "" : " playing");
  const prevName = peekMusicTrackName(-1);
  const nextName = peekMusicTrackName(1);
  bar.innerHTML = `
    <div class="mini-peek mini-peek-prev" aria-hidden="true">${ico("prev")}<span>${esc(prevName ? "上一首 · " + prevName : "上一首")}</span></div>
    <div class="mini-peek mini-peek-next" aria-hidden="true"><span>${esc(nextName ? nextName + " · 下一首" : "下一首")}</span>${ico("next")}</div>
    <div class="mini-card">
      ${curSong.pic ? `<img class="${cls}" src="${esc(curSong.pic)}" onerror="_imgPh(this,'disc','${cls}')">` : `<div class="${cls}">${ico("disc")}</div>`}
      <div class="mini-info"><div class="mini-title">${esc(curSong.name)}${audioEl.paused ? "" : `<span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>`}</div><div class="mini-sub">${esc(lrcLine)}</div></div>
      <button id="miniPlay" type="button" aria-label="播放暂停">${ico(audioEl.paused ? "play" : "pause")}</button>
      <button id="miniNext" type="button" aria-label="下一曲">${ico("next")}</button>
    </div>`;
  bar.onclick = (e) => {
    if (Date.now() - _miniSwipeSuppressClickAt < 340) return;
    if (!e.target.closest("button")) switchMode("music", "m_player");
  };
  $("#miniPlay").onclick = (e) => { e.stopPropagation(); audioEl.paused ? audioEl.play().catch(() => {}) : audioEl.pause(); };
  $("#miniNext").onclick = (e) => { e.stopPropagation(); const ni = nextMusicIdx(1); if (ni >= 0) playSongFromList(musicQueue, ni, false); };
}

function paintMusicList(container, list) {
  if (!list.length) { container.innerHTML = `<div class="empty">暂无曲目</div>`; return; }
  container.innerHTML = "";
  const favoriteKeys = new Set(getMusicFavs().map(songKey));
  list.forEach((m, i) => {
    const active = curSong && songKey(curSong) === songKey(m);
    const fav = favoriteKeys.has(songKey(m));
    const source = m.sourceName ? `<span class="music-origin">${esc(m.sourceName)}${m.catalog ? " · 需匹配" : ""}</span>` : "";
    const sub = [cleanArtistText(m.artist) || "未知歌手", m.album ? `《${m.album}》` : ""].filter(Boolean).join(" · ");
    const row = document.createElement("div");
    row.className = "m-row" + (active ? " active" : "");
    row.innerHTML = `
      ${m.pic ? `<img class="m-cov" loading="lazy" src="${esc(m.pic)}" onerror="_imgPh(this,'music','m-cov')">` : `<div class="m-cov">${ico("music")}</div>`}
      <div class="r-main">
        <div class="r-title">${active ? `<span class="m-playing-ind">${ico("wave")}</span>` : ""}${esc(m.name)}</div>
        <div class="r-sub">${esc(sub)}</div>
        ${source}
      </div>
      ${m.source === "audius" || m.source?.startsWith("gd:") || m.catalog ? "" : `<button class="m-dl-btn" type="button" aria-label="下载歌曲" title="下载">${ico("download")}</button>`}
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
  const filters = mIsSearch ? musicSearchSources() : [];
  if (!filters.some(([id]) => id === mSrcFilter)) mSrcFilter = "all";
  const filtered = musicResultsForSource(discoverList,mSrcFilter);
  const albumCnt = new Set(filtered.map((x) => (x.album || "单曲收录").trim())).size;
  const relArtists = mIsSearch ? extractArtistsFromSongs(filtered, 8) : [];
  const isRec = !mIsSearch && curChart === RECOMMEND_CHART_ID;
  const favGroups = typeof getMusicFavGroups === "function" ? getMusicFavGroups() : ["全部"];
  const hasRealGroups = favGroups.length > 2;
  $("#view").innerHTML = `

    <div id="adminBannerSlot">${typeof renderAdminBannerHtml === "function" ? renderAdminBannerHtml(false) : ""}</div>
    <div class="m-chips">
      <button class="m-chip m-roam-chip ${isRec ? "active" : ""}" data-id="${RECOMMEND_CHART_ID}" type="button">✨ 为你推荐</button>
      ${MUSIC_CHARTS.map((c) => `<button class="m-chip ${!mIsSearch && curChart === c.id ? "active" : ""}" data-id="${c.id}">${c.name}</button>`).join("")}
      <button class="m-chip" id="mPersonalRoamBtn" type="button">🎲 漫游电台</button>
    </div>
    ${isRec ? `
      <div class="m-rec-bar">
        <span class="m-rec-reason">${esc(mRecMeta.reason || "根据你的歌单与常听歌手智能推荐")}</span>
        <div class="m-rec-actions">
          ${hasRealGroups ? `<button type="button" class="btn ghost sm" id="mRecGroupBtn" aria-haspopup="dialog">${esc(curRecGroup === "全部" ? "全部歌单" : curRecGroup)}${ico("chevronDown")}</button>` : ""}
          <button type="button" class="btn ghost sm" id="mRecRefreshBtn">换一批</button>
          ${filtered.length ? `<button type="button" class="btn primary sm" id="mRecPlayAllBtn">${ico("play")} 播放</button>` : ""}
        </div>
      </div>` : ""}
    ${mIsSearch ? `
      <div class="m-search-bar">
        <span>搜索「<strong>${esc(mSearchQuery || "")}</strong>」· 共 <strong>${filtered.length}</strong> 首</span>
        <button id="mBackChartBtn" class="btn ghost" style="padding:4px 10px;font-size:12px" type="button">返回推荐</button>
      </div>
      <div class="m-source-summary">
        <span>${esc(mSearchNote)}</span>
        <button type="button" class="btn ghost" id="mSourcePicker" aria-haspopup="dialog">${esc(filters.find(([id])=>id===mSrcFilter)[1])}${ico("chevronDown")}</button>
      </div>
      ${relArtists.length ? `<div class="m-artist-bar"><span class="m-artist-bar-lbl">搜歌手：</span>${relArtists.map((a) => `<button class="m-artist-chip" type="button" data-artist="${esc(a)}">${esc(a)}</button>`).join("")}</div>` : ""}
      <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
        <button class="m-chip ${mSearchView === "track" ? "active" : ""}" data-v="track">${ico("music")} 全部单曲 (${filtered.length})</button>
        <button class="m-chip ${mSearchView === "album" ? "active" : ""}" data-v="album">${ico("disc")} 按专辑 (${albumCnt})</button>
      </div>` : ""}
    <div class="section-title" style="justify-content:space-between">
      <span>${mIsSearch ? (mSearchView === "album" ? `专辑分组 (${albumCnt})` : `单曲结果 (${filtered.length})`) : (isRec ? `个性推荐 (${filtered.length})` : `精选曲目 (${filtered.length})`)}</span>
      ${brSelectHtml()}
    </div>
    <div id="mListWrap"></div>
    ${mIsSearch && mCanPage ? '<button type="button" class="btn ghost block" id="mMoreMusic">加载更多歌曲</button>' : ""}`;
  syncChoices($("#view"));
  $("#mBrSel").onchange = (e) => changeBr(e.target.value);
  $("#mPersonalRoamBtn")?.addEventListener("click", startPersonalRoam);
  if (typeof bindAdminBanners === "function") bindAdminBanners($("#view"));
  document.querySelectorAll(".m-chip[data-id]").forEach((el) => el.onclick = () => { clearMusicSearchState(true); loadChart(el.dataset.id); });
  if (isRec) {
    $("#mRecRefreshBtn")?.addEventListener("click", () => loadPlaylistRecommendations({ group: curRecGroup, force: true }));
    $("#mRecPlayAllBtn")?.addEventListener("click", () => { if (filtered.length) playSongFromList(filtered, 0, true); });
    $("#mRecGroupBtn")?.addEventListener("click", () => {
      const opts = favGroups.map((g) => g === "全部" ? "全部歌单（综合）" : g);
      const curIdx = Math.max(0, favGroups.indexOf(curRecGroup));
      pickOptions($("#mRecGroupBtn"), "选择推荐依据歌单", opts, curIdx, (i) => {
        loadPlaylistRecommendations({ group: favGroups[i], force: true });
      });
    });
  }
  if (mIsSearch) {
    $("#mSourcePicker").onclick = () => pickOptions($("#mSourcePicker"),"筛选曲库",
      filters.map(([id,label])=>label+" · "+musicResultsForSource(discoverList,id).length+" 首"),
      filters.findIndex(([id])=>id===mSrcFilter),i=>{ mSrcFilter=filters[i][0]; renderMusicDiscover(); });
    $("#mMoreMusic")?.addEventListener("click",()=>searchMusic(mSearchQuery,mPage+1));
    $("#mBackChartBtn")?.addEventListener("click", () => { clearMusicSearchState(true); loadChart(resolveDefaultChartId()); });
    document.querySelectorAll(".m-artist-chip[data-artist]").forEach((el) => el.onclick = () => searchArtistSongs(el.dataset.artist));
    document.querySelectorAll(".m-chip[data-v]").forEach((el) => el.onclick = () => { mSearchView = el.dataset.v; renderMusicDiscover(); });
  }
  const wrap = $("#mListWrap");
  if (!discoverList.length && mIsSearch) {
    wrap.innerHTML = `<div class="empty">未找到匹配歌曲。可以单独搜歌名，或加上歌手名。</div>
      <div class="music-retry"><button class="btn ghost" id="musicSourcesBtn">管理来源</button>
        <button class="btn primary" id="musicRetry">重新搜索</button></div>`;
    $("#musicSourcesBtn").onclick = openMusicSourceManagerModal;
    $("#musicRetry").onclick = () => searchMusic(mSearchQuery);
    return;
  }
  if (!discoverList.length && isRec) {
    if (mRecMeta.loading) {
      wrap.innerHTML = renderSkeletonHtml("list", 5, true);
      return;
    }
    if (mRecMeta.empty) {
      wrap.innerHTML = `<div class="empty">还没有收藏歌单或听歌记录，无法生成个性推荐<br><br>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
          <button class="btn primary" id="mRecImportBtn" type="button">导入网易云/QQ歌单</button>
          <button class="btn ghost" id="mRecFallbackChartBtn" type="button">先逛逛热歌榜</button>
        </div></div>`;
      $("#mRecImportBtn")?.addEventListener("click", () => openPlaylistImportModal());
      $("#mRecFallbackChartBtn")?.addEventListener("click", () => loadChart("3778678"));
      return;
    }
    if (mRecMeta.reason && /网络|较慢/.test(mRecMeta.reason)) {
      wrap.innerHTML = `<div class="empty">${esc(mRecMeta.reason)}<br><br>
        <button class="btn ghost" id="mRecRetryBtn" type="button">重试推荐</button></div>`;
      $("#mRecRetryBtn")?.addEventListener("click", () => loadPlaylistRecommendations({ group: curRecGroup, force: true }));
      return;
    }
    wrap.innerHTML = `<div class="empty">正在为你生成专属歌单推荐…</div>`;
    loadPlaylistRecommendations();
    return;
  }
  if (!discoverList.length) { wrap.innerHTML = `<div class="empty">正在载入精选曲库…</div>`; loadChart(curChart); return; }
  if (mIsSearch && mSearchView === "album") paintAlbumList(wrap, filtered);
  else { wrap.className = "group"; paintMusicList(wrap, filtered); }
}

let _lrcUserSeeking = false;
let _lrcPointerActive = false;
let _lrcSeekTargetIdx = -1;
let _lrcSeekTimer = null;
let _lrcAutoScrollUntil = 0;

function clearLrcSeekState(snapBack = false) {
  clearTimeout(_lrcSeekTimer);
  _lrcSeekTimer = null;
  _lrcUserSeeking = false;
  _lrcPointerActive = false;
  _lrcSeekTargetIdx = -1;
  $("#lrcWrap")?.classList.remove("seeking");
  $("#lrcBox")?.querySelectorAll(".lrc-line.seeking-target").forEach((el) => el.classList.remove("seeking-target"));
  if (snapBack) highlightLyric(activeLrcIdx, true);
}

function seekToLyricIndex(idx) {
  const l = curLyrics[idx];
  if (!l) return false;
  const dur = isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
  const rawTarget = Math.max(0, l.t - getLyricOffset(curSong));
  const target = dur > 0 ? Math.min(dur, rawTarget) : rawTarget;
  audioEl.currentTime = target;
  activeLrcIdx = idx;
  if (audioEl.paused) audioEl.play().catch(() => {});
  clearLrcSeekState(false);
  highlightLyric(idx, true);
  if (carLyricActive) highlightCarLyric(idx);
  updateMiniBar();
  syncMediaSessionTitle();
  syncAudioPositionState();
  if (dur > 0 && currentRoute === "m_player") {
    const pct = (target / dur) * 100;
    const seek = $("#mSeek"), curT = $("#mCurTime");
    if (seek && !seek._dragging) {
      seek.value = String(Math.round(pct * 10));
      paintRange(seek, pct, getBufferedPct(audioEl));
    }
    if (curT) curT.textContent = fmt(target);
  }
  return true;
}

function updateLrcSeekTarget() {
  const box = $("#lrcBox");
  const wrap = $("#lrcWrap");
  if (!box || !wrap || !curLyrics.length) return;
  const lines = box.querySelectorAll(".lrc-line[data-i]");
  if (!lines.length) return;
  const centerY = box.scrollTop + box.clientHeight / 2;
  let bestIdx = 0;
  let bestDist = Infinity;
  lines.forEach((el) => {
    const mid = el.offsetTop + el.clientHeight / 2;
    const dist = Math.abs(mid - centerY);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = +el.dataset.i;
    }
  });
  _lrcSeekTargetIdx = bestIdx;
  lines.forEach((el) => el.classList.toggle("seeking-target", +el.dataset.i === bestIdx));
  const timeEl = $("#lrcSeekTime");
  if (timeEl && curLyrics[bestIdx]) {
    timeEl.textContent = fmt(Math.max(0, curLyrics[bestIdx].t));
  }
  wrap.classList.add("seeking");
}

function scheduleLrcSeekReset() {
  clearTimeout(_lrcSeekTimer);
  _lrcSeekTimer = setTimeout(() => {
    if (!_lrcPointerActive) clearLrcSeekState(true);
  }, 3200);
}

function bindLrcBoxSeekHandlers() {
  const box = $("#lrcBox");
  if (!box || box._nhSeekBound) return;
  box._nhSeekBound = true;
  const beginUserScroll = () => {
    if (!curLyrics.length) return;
    _lrcPointerActive = true;
    _lrcUserSeeking = true;
    clearTimeout(_lrcSeekTimer);
  };
  const endUserScroll = () => {
    if (!_lrcPointerActive) return;
    _lrcPointerActive = false;
    if (_lrcUserSeeking) {
      updateLrcSeekTarget();
      scheduleLrcSeekReset();
    }
  };
  box.addEventListener("touchstart", beginUserScroll, { passive: true });
  box.addEventListener("touchend", endUserScroll, { passive: true });
  box.addEventListener("touchcancel", endUserScroll, { passive: true });
  box.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") beginUserScroll();
  }, { passive: true });
  box.addEventListener("pointerup", (e) => {
    if (e.pointerType !== "touch") endUserScroll();
  }, { passive: true });
  box.addEventListener("wheel", () => {
    if (!curLyrics.length) return;
    _lrcUserSeeking = true;
    updateLrcSeekTarget();
    scheduleLrcSeekReset();
  }, { passive: true });
  box.addEventListener("scroll", () => {
    if (!curLyrics.length) return;
    if (!_lrcPointerActive && Date.now() < _lrcAutoScrollUntil) return;
    _lrcUserSeeking = true;
    updateLrcSeekTarget();
    if (!_lrcPointerActive) scheduleLrcSeekReset();
  }, { passive: true });
  $("#lrcSeekGo")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const targetIdx = _lrcSeekTargetIdx >= 0 ? _lrcSeekTargetIdx : Math.max(0, activeLrcIdx);
    seekToLyricIndex(targetIdx);
  });
}

function renderLyricsBox() {
  const box = $("#lrcBox");
  if (!box) return;
  clearLrcSeekState(false);
  bindLrcBoxSeekHandlers();
  const isInstrumental = !curLyrics.length || (curLyrics.length <= 2 && /纯音乐|没有填词|请欣赏/.test(curLyrics.map((l) => l.text).join("")));
  if (isInstrumental) { box.innerHTML = `<div class="lrc-line active" style="margin-top:24px">🎵 纯音乐 · 沉浸伴奏聆听</div>`; return; }
  box.innerHTML = curLyrics.map((l, i) => `<div class="lrc-line ${i === activeLrcIdx ? "active" : ""}" data-i="${i}">${esc(l.text).replace(/\n/g, "<br>")}</div>`).join("");
  box.querySelectorAll(".lrc-line").forEach((el) => el.onclick = () => {
    seekToLyricIndex(+el.dataset.i);
  });
  highlightLyric(activeLrcIdx, true);
}
function highlightLyric(idx, forceScroll = false) {
  const box = $("#lrcBox");
  if (!box) return;
  box.querySelectorAll(".lrc-line").forEach((el, i) => el.classList.toggle("active", i === idx));
  if (_lrcUserSeeking && !forceScroll) return;
  const cur = box.querySelector(`.lrc-line[data-i="${idx}"]`);
  if (cur) {
    _lrcAutoScrollUntil = Date.now() + 420;
    box.scrollTop = Math.max(0, cur.offsetTop - box.clientHeight / 2 + cur.clientHeight / 2);
  }
}
function syncPlayerUi() {
  const disc = $("#mDisc"), btn = $("#mPlayMain");
  if (disc) disc.classList.toggle("playing", !audioEl.paused);
  if (btn) btn.innerHTML = ico(audioEl.paused ? "play" : "pause");
  if (carLyricActive) syncCarLyricPlayState();
}

/* ============ v3.2.7 车载上下双行放大歌词 + 音调联动呼吸氛围灯（三风格可切换 + 盲操切歌调进度） ============ */
const CAR_THEMES = [
  { id: "amber", short: "鎏金", label: "双行鎏金 · 音调呼吸灯" },
  { id: "hud", short: "HUD", label: "双行 HUD · 逐字流光" },
  { id: "fluid", short: "流体", label: "双行流体 · 音调频谱" },
];
const FLUID_PALETTES = [
  { a: "#58C4DC", b: "#193F5E" },
  { a: "#8B9EFF", b: "#26235E" },
  { a: "#F09868", b: "#59251F" },
  { a: "#4FD1A5", b: "#164A3B" },
  { a: "#E580B8", b: "#4F1D3D" },
  { a: "#E5B869", b: "#573915" },
];
let carLyricActive = false;
let carLyricTheme = (() => {
  const saved = get("m_car_theme", "amber");
  return CAR_THEMES.some((t) => t.id === saved) ? saved : "amber";
})();
let _carRafId = 0;
let _carWakeLock = null;
let _carFluidColors = FLUID_PALETTES[0];
let _carAudioCtx = null;
let _carAnalyser = null;
let _carFreqBuf = null;
let _carAnalyserFailed = false;
let _carToastTimer = null;
let _carSmoothHue = 38;
let _carSmoothEnergy = 0.25;
let _carAmbientEnergy = 0.22;
let _carBassAvg = 0.12;
let _carLastRenderedIdx = -999;
let _carDragPreviewIdx = -1;

function deriveSongFluidPalette(song) {
  const key = songKey(song) || String(song?.name || "");
  let h = 0;
  for (let i = 0; i < key.length; i++) h = ((h << 5) - h + key.charCodeAt(i)) | 0;
  const fallback = FLUID_PALETTES[Math.abs(h) % FLUID_PALETTES.length];
  _carFluidColors = fallback;
  if (!song?.pic || typeof Image === "undefined" || typeof document.createElement !== "function") return;
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const targetKey = songKey(song);
    img.onload = () => {
      if (!curSong || songKey(curSong) !== targetKey) return;
      try {
        const cv = document.createElement("canvas");
        cv.width = 16; cv.height = 16;
        const cx = cv.getContext("2d");
        if (!cx) return;
        cx.drawImage(img, 0, 0, 16, 16);
        const data = cx.getImageData(0, 0, 16, 16).data;
        let rSum = 0, gSum = 0, bSum = 0, weightSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (r + g + b) / 3;
          if (lum < 24 || lum > 240) continue;
          const w = 0.3 + sat * 2.2;
          rSum += r * w; gSum += g * w; bSum += b * w; weightSum += w;
        }
        if (weightSum > 2) {
          const boost = (v) => Math.min(245, Math.max(75, Math.round(v * 1.18)));
          const deep = (v) => Math.min(120, Math.max(18, Math.round(v * 0.42)));
          const r = rSum / weightSum, g = gSum / weightSum, b = bSum / weightSum;
          const toHex = (n) => n.toString(16).padStart(2, "0");
          _carFluidColors = {
            a: `#${toHex(boost(r))}${toHex(boost(g))}${toHex(boost(b))}`,
            b: `#${toHex(deep(r))}${toHex(deep(g))}${toHex(deep(b))}`,
          };
        }
      } catch {}
    };
    img.src = song.pic;
  } catch {}
}

function ensureCarAudioAnalyser() {
  const src = audioEl.currentSrc || audioEl.src || "";
  if (!isAudioAnalyserEligible(src)) return null;
  if (_carAnalyser) {
    if (_carAudioCtx?.state === "suspended") _carAudioCtx.resume().catch(() => {});
    return _carAnalyser;
  }
  if (_carAnalyserFailed) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) { _carAnalyserFailed = true; return null; }
  try {
    _carAudioCtx = _carAudioCtx || new Ctx();
    const node = _carAudioCtx.createMediaElementSource(audioEl);
    _carAnalyser = _carAudioCtx.createAnalyser();
    _carAnalyser.fftSize = 256;
    _carAnalyser.smoothingTimeConstant = 0.68;
    node.connect(_carAnalyser);
    _carAnalyser.connect(_carAudioCtx.destination);
    _carFreqBuf = new Uint8Array(_carAnalyser.frequencyBinCount);
    if (_carAudioCtx.state === "suspended") _carAudioCtx.resume().catch(() => {});
    return _carAnalyser;
  } catch {
    _carAnalyserFailed = true;
    return null;
  }
}

function isCarInstrumental() {
  return !curLyrics.length || (curLyrics.length <= 2 && /纯音乐|没有填词|请欣赏/.test(curLyrics.map((l) => l.text).join("")));
}

function splitCarLineSegPcts(text, linePct) {
  const segs = String(text || "").split("\n");
  if (segs.length <= 1) return [linePct];
  const weights = segs.map((s) => Math.max(1, s.replace(/\s+/g, "").length));
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  let passed = 0;
  return weights.map((w) => {
    const segStart = (passed / totalW) * 100;
    passed += w;
    const segEnd = (passed / totalW) * 100;
    if (linePct <= segStart) return 0;
    if (linePct >= segEnd) return 100;
    return Math.round(((linePct - segStart) / Math.max(0.01, segEnd - segStart)) * 100);
  });
}

/** 根据当前音频时间精确计算歌词索引、逐字/逐句覆盖进度以及歌词节拍脉冲 */
function computeCarLyricState(curT) {
  if (isCarInstrumental()) {
    return {
      instrumental: true,
      liveIdx: -1,
      showIdx: -1,
      linePct: 100,
      segPcts: [100],
      inSinging: !audioEl.paused,
      linePulse: 0,
      wordPulse: 0,
      syllableDensity: 0.35,
      lineProgress: 0.5,
    };
  }
  let liveIdx = -1;
  for (let i = 0; i < curLyrics.length; i++) {
    if (curT >= curLyrics[i].t) liveIdx = i; else break;
  }
  const previewing = _carDragPreviewIdx >= 0 && _carDragPreviewIdx < curLyrics.length;
  const showIdx = previewing ? _carDragPreviewIdx : liveIdx;

  // 前奏尚未进入第一句歌词：覆盖进度必须停在 0%，避免整句提前全亮
  if (showIdx < 0) {
    const waitLeft = curLyrics[0].t - curT;
    const preBeat = waitLeft <= 1.2 ? Math.max(0, 1 - waitLeft / 1.2) * 0.45 : 0;
    return {
      instrumental: false,
      liveIdx,
      showIdx: -1,
      linePct: 0,
      segPcts: splitCarLineSegPcts(curLyrics[0]?.text, 0),
      inSinging: false,
      linePulse: preBeat,
      wordPulse: 0,
      syllableDensity: 0.22,
      lineProgress: 0,
    };
  }

  const line = curLyrics[showIdx];
  if (previewing) {
    return {
      instrumental: false,
      liveIdx,
      showIdx,
      linePct: 100,
      segPcts: splitCarLineSegPcts(line.text, 100),
      inSinging: false,
      linePulse: 0.4,
      wordPulse: 0,
      syllableDensity: 0.45,
      lineProgress: 1,
    };
  }

  const startT = line.t;
  const nextT = curLyrics[showIdx + 1]?.t ?? (isFinite(audioEl.duration) && audioEl.duration > startT ? audioEl.duration : startT + 4.2);
  const totalSpan = Math.max(0.45, nextT - startT);
  const elapsed = Math.max(0, curT - startT);

  // 若存在逐字时间戳 (YRC)，直接按字时间精确踩点
  if (Array.isArray(line.words) && line.words.length) {
    const totalChars = line.words.reduce((s, w) => s + Math.max(1, w.text.trim().length), 0) || 1;
    let doneChars = 0;
    let activeWord = null;
    for (const w of line.words) {
      const wLen = Math.max(1, w.text.trim().length);
      if (curT >= w.t + w.d) {
        doneChars += wLen;
      } else if (curT >= w.t) {
        doneChars += wLen * Math.max(0, Math.min(1, (curT - w.t) / Math.max(0.05, w.d)));
        activeWord = w;
        break;
      } else {
        break;
      }
    }
    const lastW = line.words[line.words.length - 1];
    const singEnd = Math.max(line.end || 0, lastW.t + lastW.d);
    const linePct = Math.max(0, Math.min(100, Math.round((doneChars / totalChars) * 100)));
    const inSinging = curT <= singEnd + 0.25;
    const linePulse = Math.exp(-elapsed * 4.5);
    const wordPulse = activeWord
      ? Math.pow(Math.max(0, 1 - Math.min(1, (curT - activeWord.t) / Math.max(0.14, activeWord.d)) * 1.45), 1.7)
      : (inSinging ? 0.12 : 0);
    const sylDensity = Math.max(0.15, Math.min(1, totalChars / Math.max(1.2, (singEnd - startT) * 6.2)));
    return {
      instrumental: false,
      liveIdx,
      showIdx,
      linePct,
      segPcts: splitCarLineSegPcts(line.text, linePct),
      inSinging,
      linePulse,
      wordPulse,
      syllableDensity: sylDensity,
      lineProgress: linePct / 100,
    };
  }

  // 标准逐句 LRC：按字数估算实际演唱时长，并把音节节拍严格锚定在本句起点 startT
  const chars = (line.text || "").replace(/[\s，。！？,.!?、；;：:~～—\-]/g, "");
  const charCount = Math.max(1, chars.length);
  const sungSpan = totalSpan > 7
    ? Math.min(totalSpan * 0.92, Math.max(1.8, charCount * 0.34 + 0.8))
    : Math.max(0.45, totalSpan * 0.92);
  const rawPct = Math.max(0, Math.min(1, elapsed / sungSpan));
  const linePct = Math.max(0, Math.min(100, Math.round(rawPct * 100)));
  const inSinging = elapsed <= sungSpan + 0.18;
  const linePulse = Math.exp(-elapsed * 4.5);
  const sylDur = Math.max(0.18, Math.min(0.62, sungSpan / charCount));
  const sylPhase = (elapsed % sylDur) / sylDur;
  const wordPulse = inSinging ? Math.pow(Math.max(0, 1 - sylPhase * 2.1), 1.8) : 0;
  const sylDensity = Math.max(0.12, Math.min(1, charCount / Math.max(1.2, sungSpan * 6.2)));
  return {
    instrumental: false,
    liveIdx,
    showIdx,
    linePct,
    segPcts: splitCarLineSegPcts(line.text, linePct),
    inSinging,
    linePulse,
    wordPulse,
    syllableDensity: sylDensity,
    lineProgress: rawPct,
  };
}

/**
 * 采样实时音调高度 pitch ∈ [0, 1]（低音→中音人声→高音爆发）与响度能量 energy ∈ [0, 1]：
 * - 同源/离线音频通过频谱质心（Spectral Centroid）直接测量真实音调；
 * - 跨域直链严格锚定当前歌词句时间戳、逐字/音节脉冲与演唱停顿包络，让律动随歌词节奏起伏。
 */
function sampleCarPitchAndEnergy(nowMs, timing = null) {
  if (audioEl.paused) return { pitch: 0.22, energy: 0.08, realFft: false };
  const an = ensureCarAudioAnalyser();
  if (an && _carFreqBuf) {
    try {
      if (_carAudioCtx?.state === "suspended") _carAudioCtx.resume().catch(() => {});
      an.getByteFrequencyData(_carFreqBuf);
      let weighted = 0, magSum = 0, bassSum = 0, vocalSum = 0;
      const bins = Math.min(_carFreqBuf.length, 64);
      for (let i = 1; i < bins; i++) {
        const m = _carFreqBuf[i] || 0;
        weighted += i * m;
        magSum += m;
        if (i <= 4) bassSum += m;
        else if (i <= 18) vocalSum += m;
      }
      if (magSum > 20) {
        const centroid = weighted / (magSum * bins);
        const bass = bassSum / (4 * 255);
        const vocal = vocalSum / (14 * 255);
        _carBassAvg += (bass - _carBassAvg) * 0.08;
        const beatPunch = Math.max(0, bass - _carBassAvg) * 2.8;
        const pitch = Math.max(0, Math.min(1, (centroid - 0.04) / 0.42));
        const energy = Math.max(0.08, Math.min(1, bass * 0.58 + vocal * 0.36 + beatPunch));
        return { pitch, energy, realFft: true };
      }
    } catch {}
  }
  const curT = (audioEl.currentTime || (nowMs / 1000)) + getLyricOffset(curSong);
  const st = timing || computeCarLyricState(curT);
  if (!st.inSinging) {
    // 前奏或长间奏：平稳舒缓呼吸，不随无关正弦波乱跳
    const calmWave = 0.5 + 0.5 * Math.sin(curT * 1.1);
    return {
      pitch: Math.max(0.15, Math.min(0.48, 0.26 + calmWave * 0.16 + st.linePulse * 0.22)),
      energy: Math.max(0.1, Math.min(0.32, 0.12 + calmWave * 0.08 + st.linePulse * 0.25)),
      realFft: false,
    };
  }
  // 演唱中：句首重拍 + 音节脉冲 + 句中弧线起伏共同驱动能量与色相
  const phraseArch = Math.sin(Math.max(0, Math.min(1, st.lineProgress)) * Math.PI);
  const energy = Math.max(0.16, Math.min(1, 0.2 + st.linePulse * 0.42 + st.wordPulse * 0.46 + st.syllableDensity * 0.16));
  const pitch = Math.max(0, Math.min(1, 0.24 + st.syllableDensity * 0.34 + phraseArch * 0.24 + st.wordPulse * 0.2));
  return { pitch, energy, realFft: false };
}

/** 将音调高低 pitch ∈ [0, 1] 映射为护眼顺滑的氛围呼吸灯色相 Hue（低音沉稳深蓝紫 → 中音暖金/翡翠 → 高音冰青极光） */
function pitchToBreathHue(pitch, themeId) {
  const p = Math.max(0, Math.min(1, Number(pitch) || 0));
  if (themeId === "hud") {
    // 座舱 HUD：低音深海蓝 (232°) → 中音冰青 (178°) → 高音极光青白 (152°)
    return 236 - p * 84;
  }
  if (themeId === "fluid") {
    // 流体频谱：低音电光紫 (275°) → 中音珊瑚粉/橙 (340°/20°) → 高音清透天蓝 (195°)
    if (p < 0.5) return 268 + (p / 0.5) * 92; // 268 -> 360 (红/玫)
    return (360 + ((p - 0.5) / 0.5) * 200) % 360; // 0 -> 200 (琥珀->天青)
  }
  // 曜石鎏金：低音暖酒红/紫金 (14°) → 中音经典琥珀金 (42°) → 高音清亮天青金 (186°)
  if (p < 0.55) return 14 + (p / 0.55) * 34; // 14° -> 48°
  return 48 + ((p - 0.55) / 0.45) * 142; // 48° -> 190°
}

async function acquireCarWakeLock() {
  if (!navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
  try {
    _carWakeLock = await navigator.wakeLock.request("screen");
    _carWakeLock.addEventListener?.("release", () => { _carWakeLock = null; });
  } catch {}
}
function releaseCarWakeLock() {
  if (_carWakeLock) {
    try { _carWakeLock.release(); } catch {}
    _carWakeLock = null;
  }
}

function showCarGestureToast(msg, ms = 1100) {
  const el = $("#carGestureToast");
  if (!el) return;
  clearTimeout(_carToastTimer);
  if (!msg) { el.classList.add("hidden"); return; }
  el.textContent = msg;
  el.classList.remove("hidden");
  _carToastTimer = setTimeout(() => el.classList.add("hidden"), ms);
}

function applyCarThemeUi() {
  const layer = $("#carLyricLayer");
  if (!layer) return;
  const meta = CAR_THEMES.find((t) => t.id === carLyricTheme) || CAR_THEMES[0];
  layer.setAttribute("data-car-theme", meta.id);
  const btn = $("#carThemeBtn");
  if (btn) btn.textContent = "风格 · " + meta.short;
  if (carLyricActive) highlightCarLyric(_carDragPreviewIdx >= 0 ? _carDragPreviewIdx : activeLrcIdx, true);
}

function cycleCarLyricTheme(nextThemeId = "") {
  if (nextThemeId && CAR_THEMES.some((t) => t.id === nextThemeId)) {
    carLyricTheme = nextThemeId;
  } else {
    const idx = CAR_THEMES.findIndex((t) => t.id === carLyricTheme);
    carLyricTheme = CAR_THEMES[(idx + 1) % CAR_THEMES.length].id;
  }
  set("m_car_theme", carLyricTheme);
  applyCarThemeUi();
  const meta = CAR_THEMES.find((t) => t.id === carLyricTheme);
  if (meta) showCarGestureToast(meta.label, 1400);
  return carLyricTheme;
}

function syncCarLyricSong() {
  if (!curSong) { closeCarLyricMode(); return; }
  _carLastRenderedIdx = -999;
  _carDragPreviewIdx = -1;
  const titleEl = $("#carSongTitle"), artistEl = $("#carSongArtist");
  if (titleEl) titleEl.textContent = curSong.name || "未知歌曲";
  if (artistEl) artistEl.textContent = cleanArtistText(curSong.artist) || "";
  deriveSongFluidPalette(curSong);
  renderCarLyricsBox();
}

function syncCarLyricPlayState() {
  const btn = $("#mCarModeBtn");
  if (btn) btn.classList.toggle("active", carLyricActive);
}

function renderCarLyricsBox() {
  _carLastRenderedIdx = -999;
  highlightCarLyric(_carDragPreviewIdx >= 0 ? _carDragPreviewIdx : activeLrcIdx, true);
}

function applyCarKaraokeProgress(currEl, timing) {
  if (!currEl || !timing) return;
  currEl.style.setProperty("--car-kara-pct", timing.linePct + "%");
  const spans = currEl.querySelectorAll?.(".car-kara-span");
  if (spans && spans.length) {
    spans.forEach((sp, i) => {
      const segPct = timing.segPcts?.[i] ?? timing.linePct;
      sp.style?.setProperty("--car-kara-pct", segPct + "%");
    });
  }
}

function highlightCarLyric(idx, force = false) {
  const currEl = $("#carDualCurr");
  const nextEl = $("#carDualNext");
  if (!currEl || !nextEl) return;
  if (isCarInstrumental()) {
    currEl.innerHTML = `<span class="car-kara-span">${esc(curSong?.name || "纯音乐 · 沉浸伴奏聆听")}</span>`;
    nextEl.textContent = curSong?.artist ? cleanArtistText(curSong.artist) : "纯音乐 · 沉浸伴奏聆听";
    applyCarKaraokeProgress(currEl, { linePct: 100, segPcts: [100] });
    return;
  }
  const safeIdx = idx >= 0 && idx < curLyrics.length ? idx : 0;
  if (!force && safeIdx === _carLastRenderedIdx) return;
  _carLastRenderedIdx = safeIdx;
  const currLine = curLyrics[safeIdx];
  const nextLine = curLyrics[safeIdx + 1] || null;
  const segHtml = String(currLine.text || "")
    .split("\n")
    .map((seg, si) => `<span class="car-kara-span" data-kara-seg="${si}">${esc(seg)}</span>`)
    .join("<br>");
  currEl.innerHTML = segHtml;
  nextEl.innerHTML = nextLine ? esc(nextLine.text).replace(/\n/g, "<br>") : "";
  const curT = (audioEl.currentTime || 0) + getLyricOffset(curSong);
  applyCarKaraokeProgress(currEl, computeCarLyricState(curT));
  currEl.classList.remove("car-dual-swap");
  nextEl.classList.remove("car-dual-swap");
  void currEl.offsetWidth;
  currEl.classList.add("car-dual-swap");
  if (nextLine) nextEl.classList.add("car-dual-swap");
}

function startCarVisualLoop() {
  stopCarVisualLoop();
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const tick = (now) => {
    if (!carLyricActive || document.hidden) { _carRafId = 0; return; }
    const curT = (audioEl.currentTime || 0) + getLyricOffset(curSong);
    const timing = computeCarLyricState(curT);
    // 60fps 帧内直驱切行，消除浏览器 ontimeupdate (~250ms) 延迟导致歌词慢半拍的问题
    if (!audioEl.paused && _carDragPreviewIdx < 0 && !timing.instrumental && timing.liveIdx !== activeLrcIdx) {
      activeLrcIdx = timing.liveIdx;
      updateMiniBar();
      syncMediaSessionTitle();
      drawPipLyrics();
      highlightCarLyric(timing.liveIdx);
      if (currentRoute === "m_player") highlightLyric(timing.liveIdx);
    }

    const sample = reducedMotion ? { pitch: 0.45, energy: 0.14 } : sampleCarPitchAndEnergy(now, timing);
    const targetHue = pitchToBreathHue(sample.pitch, carLyricTheme);
    // 色相与全屏背景采用极平滑低通滤波，杜绝随鼓点闪烁（闪屏）；仅局部声波/能量条保留灵敏瞬态响应
    let hueDiff = ((targetHue - _carSmoothHue + 540) % 360) - 180;
    _carSmoothHue = (_carSmoothHue + hueDiff * 0.08 + 360) % 360;
    const attackRate = sample.energy > _carSmoothEnergy ? 0.46 : 0.18;
    _carSmoothEnergy += (sample.energy - _carSmoothEnergy) * attackRate;
    _carAmbientEnergy += (sample.energy - _carAmbientEnergy) * 0.045;

    const hue = Math.round(_carSmoothHue);
    const energy = _carSmoothEnergy;
    const ambient = _carAmbientEnergy;
    const tSec = now / 1000;
    const sat = carLyricTheme === "hud" ? 84 : 86;
    const lum = Math.round(58 + ambient * 5);
    const pitchColor = `hsl(${hue}, ${sat}%, ${lum}%)`;
    const pitchGlow = `hsla(${hue}, ${sat}%, ${Math.min(70, lum + 3)}%, ${(0.32 + ambient * 0.22).toFixed(3)})`;
    const pitchSoft = `hsla(${hue}, ${sat}%, ${Math.max(40, lum - 8)}%, ${(0.16 + ambient * 0.12).toFixed(3)})`;

    const layer = $("#carLyricLayer");
    if (layer) {
      layer.style.setProperty("--car-pitch-color", pitchColor);
      layer.style.setProperty("--car-pitch-glow", pitchGlow);
      layer.style.setProperty("--car-pitch-soft", pitchSoft);
      layer.style.setProperty("--car-breath-op", (0.54 + ambient * 0.20).toFixed(3));
    }
    const dot = $("#carBeatDot");
    if (dot && !reducedMotion) {
      dot.style.transform = `scale(${(0.90 + energy * 0.42).toFixed(3)})`;
    }

    const currEl = $("#carDualCurr");
    if (carLyricTheme === "hud") {
      const bar = $("#carHudMeterBar");
      if (bar) bar.style.height = `${Math.round(18 + energy * 80)}%`;
    }
    if (currEl) {
      applyCarKaraokeProgress(currEl, timing);
      if (!reducedMotion) {
        const sc = 1 + ambient * (carLyricTheme === "fluid" ? 0.018 : carLyricTheme === "hud" ? 0.008 : 0.014);
        currEl.style.transform = `scale(${sc.toFixed(4)})`;
      } else {
        currEl.style.transform = "";
      }
    }

    // 顶部迷你对称律动声波（有真实频谱时直接绘制实时频段，否则联动歌词音节与换句节拍）
    const mw = $("#carMiniWave");
    if (mw && mw.getContext && carLyricTheme !== "hud") {
      const mCtx = mw.getContext("2d");
      if (mCtx) {
        mCtx.clearRect(0, 0, 60, 20);
        mCtx.fillStyle = pitchColor;
        const hasRealBins = !!sample.realFft && !!_carFreqBuf;
        for (let i = 0; i < 11; i++) {
          const dist = 1 - Math.abs(i - 5) / 5.6;
          let bh = 2.5;
          if (!audioEl.paused && !reducedMotion) {
            if (hasRealBins) {
              const bandIdx = 1 + Math.abs(i - 5) * 3;
              const mag = Math.max(_carFreqBuf[bandIdx] || 0, _carFreqBuf[bandIdx + 1] || 0) / 255;
              bh = Math.max(2.5, 3 + mag * 16 * (0.48 + 0.52 * dist));
            } else {
              const pulse = timing.inSinging ? (timing.wordPulse * 0.72 + timing.linePulse * 0.45) : 0.15;
              const bandEnv = 0.55 + 0.45 * Math.cos((i - 5) * 0.75 + timing.lineProgress * 6.28);
              bh = Math.max(2.2, 2.8 + (energy * 9 + pulse * 8) * dist * bandEnv);
            }
          }
          mCtx.fillRect(i * 5 + 2, (20 - bh) / 2, 2.8, bh);
        }
      }
    }

    // 主背景音调呼吸氛围舞台 Canvas
    const cv = $("#carBgCanvas");
    if (cv && cv.getContext && layer) {
      const rect = layer.getBoundingClientRect();
      const w = Math.max(1, rect.width || 360);
      const h = Math.max(1, rect.height || 640);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
      if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
      const cx = cv.getContext("2d");
      if (cx) {
        cx.save();
        cx.scale(dpr, dpr);
        cx.clearRect(0, 0, w, h);
        // 中心主氛围光晕（使用超平滑 ambient 避免大面积闪屏）
        const rad = Math.min(w, h) * (0.42 + ambient * 0.12);
        const gCenter = cx.createRadialGradient(w * 0.5, h * 0.48, 8, w * 0.5, h * 0.48, rad * 1.45);
        gCenter.addColorStop(0, `hsla(${hue}, ${sat}%, ${lum}%, ${(0.10 + ambient * 0.07).toFixed(3)})`);
        gCenter.addColorStop(0.55, `hsla(${(hue + 24) % 360}, ${sat}%, 46%, ${(0.04 + ambient * 0.03).toFixed(3)})`);
        gCenter.addColorStop(1, "rgba(8, 10, 14, 0)");
        cx.fillStyle = gCenter;
        cx.fillRect(0, 0, w, h);

        if (carLyricTheme === "hud") {
          const gTop = cx.createLinearGradient(0, 0, w * 0.85, 0);
          gTop.addColorStop(0, `hsla(${hue}, 88%, 62%, ${(0.22 + ambient * 0.16).toFixed(3)})`);
          gTop.addColorStop(1, "rgba(4, 5, 7, 0)");
          cx.fillStyle = gTop;
          cx.fillRect(0, 0, w, 3);
        } else if (carLyricTheme === "fluid") {
          // 流体频谱底部双层柔和声浪
          for (let l = 0; l < 2; l++) {
            cx.beginPath();
            cx.moveTo(0, h);
            const amp = (16 + ambient * 24) * (l === 0 ? 1 : 0.65);
            const step = Math.max(10, Math.round(w / 32));
            for (let x = 0; x <= w; x += step) {
              const env = Math.sin((x / w) * Math.PI);
              const waveY = reducedMotion ? 0.6 : (0.55 + 0.45 * Math.sin(x * 0.02 + tSec * (4.2 + l * 1.9)));
              cx.lineTo(x, h - 10 - env * amp * waveY);
            }
            cx.lineTo(w, h);
            cx.closePath();
            cx.fillStyle = `hsla(${(hue + l * 22) % 360}, 86%, 62%, ${l === 0 ? "0.22" : "0.13"})`;
            cx.fill();
          }
        }
        cx.restore();
      }
    }
    if (typeof requestAnimationFrame === "function") {
      _carRafId = requestAnimationFrame(tick);
    }
  };
  if (typeof requestAnimationFrame === "function") {
    _carRafId = requestAnimationFrame(tick);
  }
}

function stopCarVisualLoop() {
  if (_carRafId && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(_carRafId);
  }
  _carRafId = 0;
}

let _carLastSwipeAt = 0;
function bindCarLyricLayerEvents() {
  const layer = $("#carLyricLayer");
  if (!layer || layer._nhBound) return;
  layer._nhBound = true;
  $("#carThemeBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cycleCarLyricTheme();
  });
  $("#carExitBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeCarLyricMode();
  });
  $("#carDualNext")?.addEventListener("click", (e) => {
    if (Date.now() - _carLastSwipeAt < 340) return;
    const nextIdx = (activeLrcIdx >= 0 ? activeLrcIdx : 0) + 1;
    if (curLyrics[nextIdx]) {
      e.stopPropagation();
      seekToLyricIndex(nextIdx);
      showCarGestureToast(`已跳转至 ${fmt(curLyrics[nextIdx].t)}`, 950);
    }
  });

  const stage = $("#carLrcStage");
  if (!stage) return;
  let sx = 0, sy = 0, tracking = false, axis = "", baseIdx = 0;
  stage.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) { tracking = false; return; }
    tracking = true;
    axis = "";
    sx = e.touches[0].clientX;
    sy = e.touches[0].clientY;
    baseIdx = activeLrcIdx >= 0 ? activeLrcIdx : 0;
    _carDragPreviewIdx = -1;
  }, { passive: true });
  stage.addEventListener("touchmove", (e) => {
    if (!tracking || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - sx;
    const dy = e.touches[0].clientY - sy;
    if (!axis) {
      if (Math.abs(dx) < 14 && Math.abs(dy) < 14) return;
      axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? "x" : "y";
    }
    if (axis === "y" && curLyrics.length > 1) {
      if (e.cancelable) e.preventDefault();
      // 上滑看后面歌词、下滑看前面歌词，松手直接调整进度
      const stepLines = Math.round(-dy / 44);
      const nextPreview = Math.max(0, Math.min(curLyrics.length - 1, baseIdx + stepLines));
      if (nextPreview !== _carDragPreviewIdx) {
        _carDragPreviewIdx = nextPreview;
        highlightCarLyric(nextPreview, true);
        showCarGestureToast(`松手跳至 ${fmt(curLyrics[nextPreview].t)}`, 2000);
      }
    }
  }, { passive: false });
  stage.addEventListener("touchend", (e) => {
    if (!tracking || !e.changedTouches?.length) return;
    tracking = false;
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (axis === "y" && _carDragPreviewIdx >= 0) {
      _carLastSwipeAt = Date.now();
      const targetIdx = _carDragPreviewIdx;
      _carDragPreviewIdx = -1;
      seekToLyricIndex(targetIdx);
      showCarGestureToast(`已跳转至 ${fmt(curLyrics[targetIdx].t)}`, 1000);
      axis = "";
      return;
    }
    _carDragPreviewIdx = -1;
    axis = "";
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      _carLastSwipeAt = Date.now();
      const step = dx < 0 ? 1 : -1;
      const ni = nextMusicIdx(step);
      if (ni >= 0) {
        try { navigator.vibrate?.(12); } catch {}
        playSongFromList(musicQueue, ni, currentRoute === "m_player");
        showCarGestureToast((step > 0 ? "下一首 · " : "上一首 · ") + (musicQueue[ni]?.name || ""), 1300);
      }
    }
  }, { passive: true });
  stage.addEventListener("touchcancel", () => {
    tracking = false;
    axis = "";
    _carDragPreviewIdx = -1;
    highlightCarLyric(activeLrcIdx, true);
  }, { passive: true });

  stage.addEventListener("click", (e) => {
    if (Date.now() - _carLastSwipeAt < 340) return;
    if (e.target.closest?.("button")) return;
    if (audioEl.paused) {
      audioEl.play().catch(() => {});
      showCarGestureToast("继续播放", 900);
    } else {
      audioEl.pause();
      showCarGestureToast("已暂停", 1100);
    }
  });
}

function openCarLyricMode(themeId = "") {
  if (!curSong) { toast("请先播放一首歌曲"); return false; }
  const layer = $("#carLyricLayer");
  if (!layer) return false;
  if (themeId && CAR_THEMES.some((t) => t.id === themeId)) {
    carLyricTheme = themeId;
    set("m_car_theme", carLyricTheme);
  }
  bindCarLyricLayerEvents();
  carLyricActive = true;
  layer.classList.remove("hidden");
  document.body.classList.add("in-car-lyric");
  applyCarThemeUi();
  syncCarLyricSong();
  syncCarLyricPlayState();
  acquireCarWakeLock();
  ensureCarAudioAnalyser();
  startCarVisualLoop();
  showCarGestureToast("上下滑调进度 · 左右滑切歌 · 单击暂停", 1800);
  return true;
}

function closeCarLyricMode() {
  if (!carLyricActive) return false;
  carLyricActive = false;
  _carDragPreviewIdx = -1;
  stopCarVisualLoop();
  releaseCarWakeLock();
  $("#carLyricLayer")?.classList.add("hidden");
  document.body.classList.remove("in-car-lyric");
  syncCarLyricPlayState();
  return true;
}

document.addEventListener("visibilitychange", () => {
  if (!carLyricActive) return;
  if (document.hidden) {
    stopCarVisualLoop();
  } else {
    acquireCarWakeLock();
    startCarVisualLoop();
  }
});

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
      <div id="lrcWrap" class="lrc-wrap">
        <div id="lrcSeekGuide" class="lrc-seek-guide" aria-hidden="true">
          <span id="lrcSeekTime" class="lrc-seek-time">00:00</span>
          <span class="lrc-seek-line"></span>
          <button id="lrcSeekGo" class="lrc-seek-go" type="button" aria-label="跳转到该句歌词">${ico("play")} 跳转</button>
        </div>
        <div id="lrcBox" class="lrc-box"></div>
      </div>
      <div class="m-tools">
        <button id="mCarModeBtn" class="m-tool-btn ${carLyricActive ? "active" : ""}" type="button">${ico("car")} 车载</button>
        <button id="mSleepBtn" class="m-tool-btn ${mSleepMode ? "active" : ""}">${ico("clock")} <span id="mSleepTxt">${sleepLabel()}</span></button>
        <button id="mLrcToolBtn" class="m-tool-btn ${getLyricOffset(curSong) !== 0 ? "active" : ""}" type="button">词调</button>
        <button id="mPipBtn" class="m-tool-btn ${pipActive ? "active" : ""}">${ico("pip")} 悬浮</button>
        ${curSong.source === "audius" || curSong.source?.startsWith("gd:") || curSong.catalog ? "" : `<button id="mDownloadBtn" class="m-tool-btn">${ico("download")} 下载</button>`}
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
  syncChoices($("#view"));
  $("#mBrSel").onchange = (e) => {

    changeBr(e.target.value);
  };
  $("#mCarModeBtn")?.addEventListener("click", () => openCarLyricMode());
  $("#mSleepBtn").onclick = cycleSleepTimer;
  $("#mLrcToolBtn")?.addEventListener("click", openLyricAdjustModal);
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

async function nhPrompt(title, defVal, onOk, options = null) {
  const select = options?.length ? `<select id="nhPromptSel">${options.map(o =>
    `<option value="${esc(o)}" ${o === defVal ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>` : "";
  const task = modal(title, `<div class="shelf-form">${select}<input id="nhPromptInp" type="text"
    aria-label="歌单分组名称" placeholder="输入新分组名称" value="${esc(defVal || "")}"></div>`);
  const input = $("#nhPromptInp");
  if (select) $("#nhPromptSel").onchange = e => { input.value = e.target.value; };
  else input.focus();
  input.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) $("#modalOk").click(); };
  if (await task && input.value.trim()) onOk(input.value.trim());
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
    <div class="section-title" style="justify-content:space-between;flex-wrap:wrap;gap:6px">
      <span>${ico("heartFill")} ${esc(curMusicFavGroup)} (${shown.length})</span>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${shown.length ? `<button class="btn ghost sm" id="batchCacheFavBtn" type="button">${ico("download")} 离线缓存</button>` : ""}
        ${shown.length ? `<button class="btn ghost sm" id="exportFavTxtBtn" type="button">导出清单</button>` : ""}
        ${curMusicFavGroup !== "全部" && curMusicFavGroup !== "我喜欢的音乐" ? `<button class="btn ghost sm" id="delFavGroupBtn">删除分组</button>` : ""}
      </div>
    </div>
    <div class="group" id="mFavList"></div>
    <div class="section-title">${ico("clock")} 最近播放 (${hist.length})</div>
    <div class="group" id="mHistList"></div>`;
  $("#mFavGroups").querySelectorAll("[data-fg]").forEach((el) => {
    el.onclick = () => { curMusicFavGroup = el.dataset.fg; renderMusicFav(); };
  });
  $("#importPlaylistBtn")?.addEventListener("click", () => openPlaylistImportModal());
  $("#exportFavTxtBtn")?.addEventListener("click", async () => {
    const txt = shown.map((s) => `${s.name} - ${cleanArtistText(s.artist) || "未知歌手"}`).join("\n");
    try {
      await navigator.clipboard.writeText(txt);
      toast(`已复制 ${shown.length} 首歌曲清单到剪贴板`);
    } catch {
      modal(`导出歌单 · ${curMusicFavGroup}`, `<textarea style="width:100%;height:42vh;background:#0c0d11;color:#fff;border:1px solid var(--border);border-radius:10px;padding:10px;font-size:12.5px" readonly>${esc(txt)}</textarea>`);
    }
  });
  $("#batchCacheFavBtn")?.addEventListener("click", async () => {
    const btn = $("#batchCacheFavBtn");
    if (!btn || btn.disabled) return;
    if (typeof caches === "undefined") return toast("当前浏览器不支持离线音频缓存");
    btn.disabled = true;
    let ok = 0;
    const total = Math.min(shown.length, 30);
    for (let i = 0; i < total; i++) {
      btn.textContent = `缓存中 ${i + 1}/${total}`;
      if (await cacheSongOffline(shown[i])) ok++;
    }
    btn.disabled = false;
    btn.innerHTML = `${ico("download")} 离线缓存`;
    toast(`离线缓存完成：成功 ${ok}/${total} 首（弱网自动秒播）`, 2400);
  });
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
    if (curRecGroup === g) { curRecGroup = "全部"; set("m_rec_group", "全部"); }
    invalidateMusicRecommendations();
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
    curRecGroup = targetGroup;
    set("m_rec_group", targetGroup);
    curChart = RECOMMEND_CHART_ID;
    invalidateMusicRecommendations();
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
  doubanTab: "movie_hot",
  doubanCollapsed: get("nh_douban_collapsed", false) === true,
  likesUpdateMap: get("vod_updates", {}),
  likesCheckedAt: 0,
  sourceCatsMap: new Map(),
  page: 1,
  hasMore: false,
  items: [],
  loadingMore: false,
  usedSources: [],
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

/* 封面先尝试豆瓣提供的图片和另一种尺寸，再从已启用的片源匹配海报。 */
function dbPoster(item) {
  const url = NovaLocal.doubanPoster(item.pic);
  const src = url ? `src="${esc(url)}"` : "data-no-cover";
  return `<img ${src} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"
    data-douban-id="${esc(item.id || "")}"
    data-title="${esc(item.name)}" data-year="${esc(item.year || "")}" data-type="${esc(item.type)}"
    onerror="_dbPosterRetry(this)">`;
}

let posterQueue = Promise.resolve();

// 官方海报和本页片库都缺图时，仅为屏幕内的公开榜单逐张补图。个人片架不参与。
function queueWebPoster(img, title, matches, use) {
  const id = img.dataset.doubanId;
  if (!webRelayEnabled() || !/^[1-9]\d*$/.test(id) || !img.closest?.("#doubanGrid, #chartList")
      || typeof IntersectionObserver !== "function") return use(null);
  if (!webPosters) {
    const controller = new AbortController(), tasks = new WeakMap(), visible = new WeakSet();
    const observer = new IntersectionObserver(entries => {
      for (const {target,isIntersecting} of entries) {
        if (!isIntersecting) { visible.delete(target); continue; }
        visible.add(target);
        posterQueue = posterQueue.then(async () => {
          if (!visible.has(target) || controller.signal.aborted) return;
          observer.unobserve(target);
          const task = tasks.get(target);
          tasks.delete(target);
          if (task) await task();
        }).catch(() => {});
      }
    });
    webPosters = {controller,observer,tasks};
  }
  const {controller:{signal},observer,tasks} = webPosters;
  tasks.set(img, async () => {
    if (signal.aborted || !img.isConnected || !webRelayEnabled()) return;
    const sources = getVodSources().filter(s => s.enabled !== false && BUILTIN_VOD_SOURCES.some(b => b.api === s.api));
    const results = await NovaLocal.searchVodMulti(title, {
      sources, maxSources:1, timeoutMs:3500, allowAdult:false, signal
    }).catch(() => []);
    if (!signal.aborted) use(results.find(item => item.doubanId === id && matches(item)));
  });
  observer.observe(img);
}

window._dbPosterRetry = img => {
  const url = NovaLocal.doubanPoster(img.src || "");
  if (!img.dataset.resized && url.includes("/s_ratio_poster/")) {
    img.dataset.resized = "1";
    img.src = url.replace("/s_ratio_poster/", "/m_ratio_poster/");
    return;
  }
  img.onerror = null;
  const {title, year, type} = img.dataset;
  // Only cover art is shared by dubbed editions. Playback must keep its language and episode.
  const coverKey = name => NovaLocal.normalizeVodTitleKey(String(name || "").trim()
    .replace(/[（(【](?:原声|國語|国语|粤语|粵語|普通话|英语|日语|国配|中英双语)版?[）)】]$/, ""));
  const titleKey = coverKey(title);
  const matches = item => item.pic && titleKey && coverKey(item.name) === titleKey
    && (!year || year === String(item.year)) && (type !== "movie" || item.section !== "tv")
    && /^https:\/\//i.test(item.pic) && !NovaLocal.doubanPoster(item.pic);
  const use = item => {
    if (!img.isConnected) return;
    const missing = () => _imgPh(img, "film", "db-cover-missing");
    if (!item) return missing();
    img.onerror = missing;
    img.src = item.pic;
  };
  const local = _homeState.items.find(matches);
  if (local || !title) return use(local);
  if (!NovaLocal.hasNativeHttp()) return queueWebPoster(img, title, matches, use);
  // Limit concurrent work on a weak connection. Never issue a full multi-source search for a poster.
  posterQueue = posterQueue.then(async () => {
    if (!img.isConnected) return;
    const results = await NovaLocal.searchVodMulti(title, {
      sources: getVodSources(), maxSources: 1, timeoutMs: 2400, allowAdult: false
    });
    use(results.find(matches));
  }).catch(() => use(null));
};

function watchedItem(item) {
  const state = historyState();
  return state.history.find(row => row.srcId && row.srcId !== "douban" && row.id &&
    sameShelfItem(row, item) && (!item.year || !row.year || String(row.year) === String(item.year)) &&
    state.progress[NovaHistory.key(row)]);
}

function searchChartMovie(item) {
  if (!item?.name) return;
  const watched = +item.id > 0 && watchedItem({...item,srcId:"douban"});
  if (watched) return openDetail({...watched, _fromHistory:true});
  $("#searchInput").value = item.name;
  syncSearchClear();
  return doSearch(item.name, false, item.type === "movie" ? item : null);
}

let chartGenre = Number(get("nh_movie_genre", 11));
let chartRequest = null;
let doubanRequest = null;
async function renderMovieCharts() {
  const mine = ++viewRequest;
  const genres = NovaLocal.MOVIE_GENRES;
  const genreButtons = cls => genres.map(([id, name]) =>
    `<button type="button" class="${cls}" data-genre="${id}" aria-pressed="${id === chartGenre}">${esc(name)}</button>`
  ).join("");
  if (!genres.some(([id]) => id === chartGenre)) chartGenre = 11;
  $("#view").innerHTML = `
    <section class="movie-charts">
      <header class="live-heading"><h1>电影 TOP10</h1>
        <button type="button" class="btn ghost" id="refreshChart">刷新</button>
      </header>
      <div class="chart-pick">
        <div id="chartTabs" class="m-chips" role="group" aria-label="电影分类">${genreButtons("m-chip")}</div>
        <button type="button" class="chart-all" id="chartGenre" aria-haspopup="dialog" aria-expanded="false" aria-controls="chartGenres">
          全部分类 ${ico("chevronDown")}
        </button>
      </div>
      <dialog id="chartGenres" class="genre-sheet" aria-labelledby="genreTitle">
        <div class="genre-panel">
          <header class="genre-heading" id="genreHeading">
            <h2 id="genreTitle">电影分类</h2>
            <button type="button" id="genreClose" aria-label="关闭分类">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
            </button>
          </header>
          <div class="genre-grid">${genreButtons("genre-choice")}</div>
        </div>
      </dialog>
      <div class="chart-caption"><strong id="chartName"></strong><span id="chartTime" role="status"></span></div>
      <div class="chart-info">豆瓣高分区最多取 100 部，按评分排序，同分看评价人数</div>
      <ol class="chart-list" id="chartList"></ol>
    </section>`;
  const list = $("#chartList"), pick = $("#chartGenre"), status = $("#chartTime");
  const refresh = $("#refreshChart"), sheet = $("#chartGenres");
  const load = async (id, forceRefresh = false) => {
    const genre = genres.find(([code]) => code === id);
    if (!genre) return;
    chartRequest?.abort();
    stopWebPosters();
    const ac = chartRequest = new AbortController();
    const active = () => mine === viewRequest && !ac.signal.aborted && chartRequest === ac;
    chartGenre = id;
    set("nh_movie_genre", id);
    sheet.querySelectorAll("[data-genre]").forEach(btn =>
      btn.setAttribute("aria-pressed",String(Number(btn.dataset.genre) === id)));
    $("#chartName").textContent = genre[1] + "榜";
    $("#chartTabs").querySelectorAll("[data-genre]").forEach(btn => {
      const on = Number(btn.dataset.genre) === id;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed",String(on));
      if (on) {
        const strip = $("#chartTabs");
        strip.scrollLeft = btn.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2;
      }
    });
    refresh.disabled = true;
    status.textContent = forceRefresh ? "正在刷新…" : "正在获取榜单…";
    if (!forceRefresh || !list.children?.length) list.innerHTML = `<li>${renderSkeletonHtml("list", 5)}</li>`;
    try {
      const result = await NovaLocal.fetchMovieTop10(id, {forceRefresh, signal: ac.signal});
      if (!active()) return;
      const date = new Date(result.at);
      const two = n => String(n).padStart(2,"0");
      const day = `${date.getFullYear()}-${two(date.getMonth()+1)}-${two(date.getDate())}`;
      const live = ["online","cache"].includes(result.from);
      status.textContent = live ? `${day} ${two(date.getHours())}:${two(date.getMinutes())} 更新` : `暂未连上豆瓣 · ${day} 保存的榜单`;
      list.innerHTML = result.items.map((item,i) => {
        const meta = [item.year,item.region].filter(Boolean).join(" · ");
        const votes = item.votes >= 10000 ? (item.votes / 10000).toFixed(1) + "万" : item.votes;
        return `<li><button type="button" class="chart-movie" data-rank="${i}" aria-label="第${i+1}名，${esc(item.name)}，${esc(item.rate)}分，匹配片源播放">
          <span class="chart-place">${String(i+1).padStart(2,"0")}</span>
          <span class="chart-pic">${dbPoster(item)}</span>
          <span class="chart-main"><strong>${esc(item.name)}</strong><small>${esc(meta)}</small></span>
          <span class="chart-rating"><b>${esc(item.rate)}</b><small>${votes ? votes+"人评价" : "豆瓣评分"}</small></span>
        </button></li>`;
      }).join("");
      list.querySelectorAll("img[data-no-cover]").forEach(window._dbPosterRetry);
      list.querySelectorAll(".chart-movie").forEach(btn => {
        btn.onclick = () => searchChartMovie(result.items[Number(btn.dataset.rank)]);
      });
    } catch {
      if (!active()) return;
      status.textContent = "暂时无法获取";
      list.innerHTML = '<li class="empty">请检查网络，点击右上角刷新重试</li>';
    } finally {
      if (active()) { refresh.disabled = false; chartRequest = null; }
    }
  };
  $("#chartTabs").querySelectorAll("[data-genre]").forEach(btn => {
    btn.onclick = () => load(Number(btn.dataset.genre));
  });
  pick.onclick = () => {
    if (sheet.open) return;
    if (sheet.showModal) sheet.showModal();
    else { sheet.open = true; sheet.setAttribute("open",""); }
    document.body.classList.add("chart-picking");
    pick.setAttribute("aria-expanded","true");
    const current = sheet.querySelector('[data-genre][aria-pressed="true"]');
    current?.focus({ preventScroll:true });
    current?.scrollIntoView?.({ block:"nearest" });
  };
  sheet.onclick = e => {
    if (e.target === sheet) return dismissChartGenres();
    const btn = e.target.closest("[data-genre]");
    if (!btn) return;
    const id = Number(btn.dataset.genre);
    dismissChartGenres();
    if (id !== chartGenre) return load(id);
  };
  sheet.oncancel = e => { e.preventDefault(); dismissChartGenres(); };
  $("#genreClose").onclick = dismissChartGenres;
  const heading = $("#genreHeading");
  let downY = null;
  heading.onpointerdown = e => {
    if (!e.isPrimary || e.target.closest("button")) return;
    downY = e.clientY;
    heading.setPointerCapture?.(e.pointerId);
  };
  heading.onpointerup = e => {
    if (downY !== null && e.clientY - downY > 48) dismissChartGenres();
    downY = null;
  };
  heading.onpointercancel = () => { downY = null; };
  refresh.onclick = () => load(chartGenre, true);
  await load(chartGenre);
}

const SHELF_STATUS = {want:"想看", watching:"在看", watched:"已看"};
const WEEK = ["日","一","二","三","四","五","六"];

function shelfId(item) {
  const db = item.srcId === "douban" ? item.id : item.doubanId;
  return +db > 0 ? "douban:" + db : NovaHistory.key(item);
}

function sameShelfItem(a, b) {
  return shelfId(a) === shelfId(b) || NovaHistory.key(a) === NovaHistory.key(b);
}

function shelfRecord(item) {
  return get("vod_library", []).find(x => sameShelfItem(x, item));
}

function writeShelf(item, fields) {
  const entries = get("vod_library", []);
  const old = entries.find(x => sameShelfItem(x, item));
  const next = entries.filter(x => !sameShelfItem(x, item));
  const source = old && item.srcId === "douban" ? old : item;
  const {srcId, id, name, pic, year, typeName, section, type, remark, routes, doubanId} = source;
  const row = {status:"", lists:[], days:[], ...old, srcId, id, name, pic, year, typeName, section,
    type, remark, routes, doubanId: doubanId || old?.doubanId, ...fields, at: Date.now()};
  if (row.status || row.lists.length || row.days.length) next.unshift(row);
  set("vod_library", next);
}

function updateShelfPlayback(item, finished) {
  const old = shelfRecord(item);
  // The history already provides the default watching list. Don't duplicate every history entry.
  if (finished && old?.status !== "watched") writeShelf(item, {status:"watched"});
  else if (!finished && old?.status === "want") writeShelf(item, {status:"watching"});
}

function shelfLists() {
  return [...new Set(get("vod_library", []).flatMap(x => x.lists))];
}

async function editShelf(item) {
  const old = shelfRecord(item) || {status:"", lists:[], days:[]};
  const lists = shelfLists();
  const liked = get(K.LIKE, []).some(x => sameShelfItem(x,item));
  const checked = yes => yes ? " checked" : "";
  const ok = await modal("影视库 · " + item.name, `
    <div class="shelf-form">
      <h4>观看状态</h4>
      <div class="shelf-picks">${Object.entries({...SHELF_STATUS, "":"不标记"}).map(([id,label]) =>
        `<label><input type="radio" name="watchStatus" value="${id}"${checked(old.status === id)}><span>${label}</span></label>`).join("")}</div>
      ${liked ? `<h4>每周追剧计划</h4>
        <div class="shelf-picks week-picks">${[1,2,3,4,5,6,0].map(d =>
          `<label><input type="checkbox" name="planDay" value="${d}"${checked(old.days.includes(d))}><span>${WEEK[d]}</span></label>`).join("")}</div>` : ""}
      <h4>加入片单</h4>
      <div class="shelf-picks">${lists.map((name,i) =>
        `<label><input type="checkbox" name="watchList" value="${i}"${checked(old.lists.includes(name))}><span>${esc(name)}</span></label>`).join("")}</div>
      <input type="text" id="newList" autocomplete="off" maxlength="24" placeholder="新建片单，例如 周末和家人看" aria-label="新建片单">
    </div>`);
  if (!ok) return false;
  const selected = key => Array.from(document.querySelectorAll(`#modalBody input[name="${key}"]:checked`), el => el.value);
  const names = selected("watchList").map(i => lists[i]);
  const name = $("#newList").value.trim();
  if (name && !names.includes(name)) names.push(name);
  writeShelf(item, {status:selected("watchStatus")[0] || "", lists:names, days:liked ? selected("planDay").map(Number) : []});
  toast("影视库已保存");
  return true;
}

function shelfRows(filter) {
  const records = get("vod_library", []);
  if (filter === "liked") return get(K.LIKE, []);
  if (filter.startsWith("list:")) return records.filter(row => row.lists.includes(filter.slice(5)));
  const result = records.filter(row => row.status === filter);
  if (filter === "watching") {
    for (const item of historyState().history) {
      if (!item.srcId || String(item.id).startsWith("ep-")) continue;
      if (records.some(r => r.status && sameShelfItem(r,item)) || result.some(r => sameShelfItem(r,item))) continue;
      result.push(item);
    }
    result.sort((a,b) => b.at-a.at);
  }
  return result;
}

function paintShelfRows(container, rows, describe, refresh, empty, editLabel = "编辑", resume = false) {
  container.innerHTML = rows.length ? rows.map((x,i) => `
    <article class="shelf-row">
      <button type="button" class="shelf-open" data-shelf="${i}">
        <span class="shelf-cover">${x.srcId === "douban" ? dbPoster(x) : x.pic
          ? `<img src="${esc(x.pic)}" alt="" loading="lazy" onerror="_imgPh(this,'film','resume-ph')">` : ico("film")}</span>
        <span><b>${esc(x.name)}</b><small>${esc(describe(x))}</small></span>
      </button>
      <button type="button" class="btn ghost" data-edit="${i}">${editLabel}</button>
    </article>`).join("") : `<div class="shelf-empty">${esc(empty)}</div>`;
  container.querySelectorAll("img[data-no-cover]").forEach(window._dbPosterRetry);
  container.querySelectorAll("[data-shelf]").forEach(b => b.onclick = () => {
    const x = rows[+b.dataset.shelf];
    const watched = resume && watchedItem(x);
    if (watched) return openDetail({...watched, _fromHistory:true});
    if (x.srcId === "douban") return searchChartMovie(x);
    const {lists, days, status, at, ...film} = x;
    openDetail(film);
  });
  container.querySelectorAll("[data-edit]").forEach(b => b.onclick = async () => {
    const mine = viewRequest;
    if (await editShelf(rows[+b.dataset.edit]) && mine === viewRequest) refresh();
  });
}

function openShelf(state = {tab:"want"}, back = false) {
  if (!back) pushView(() => openShelf(state,true));
  cancelActiveSearch(true);
  window.scrollTo(0,0);
  const paint = () => {
    const tabs = [...Object.entries(SHELF_STATUS), ["liked","收藏"], ...shelfLists().map(n => ["list:" + n,n])];
    if (!tabs.some(([id]) => id === state.tab)) state.tab = "want";
    const rows = shelfRows(state.tab);
    $("#view").innerHTML = backBar("我的影视库") + `<div class="m-chips shelf-tabs" id="shelfTabs">
      ${tabs.map(([id,label],i) => `<button class="m-chip ${state.tab === id ? "active" : ""}" data-tab="${i}">${esc(label)}</button>`).join("")}
      </div><div class="shelf-head"><h2>${esc(tabs.find(([id]) => id === state.tab)[1])}</h2><small>${rows.length} 部</small></div><div id="shelfRows"></div>`;
    $("#shelfTabs").querySelectorAll("[data-tab]").forEach(b => {
      b.onclick = () => { state.tab = tabs[+b.dataset.tab][0]; paint(); };
      if (b.classList.contains("active")) b.scrollIntoView({block:"nearest",inline:"nearest"});
    });
    paintShelfRows($("#shelfRows"), rows, x => {
      const p = getProgress(NovaHistory.key(x));
      return [x.year, p?.epName || x.remark, p?.time ? "上次看到 " + fmt(p.time) : ""].filter(Boolean).join(" · ") || "查看详情";
    }, paint, state.tab === "liked" ? "在影片详情点「收藏追更」，就能在这里找到它。" : "在影片详情点「影视库」，可以标记状态、创建片单。", "编辑", state.tab === "watching");
  };
  paint();
}

function clearVodUpdate(key) {
  delete _homeState.likesUpdateMap[key];
  set("vod_updates", _homeState.likesUpdateMap);
}

function rememberVodUpdates(result, batch) {
  const seen = _homeState.likesUpdateMap;
  const likes = get(K.LIKE, []);
  for (const item of batch) {
    const key = NovaHistory.key(item);
    const fresh = result[key];
    const current = likes.find(x => NovaHistory.key(x) === key);
    // Ignore a response that predates opening the updated detail or removing the favorite.
    if (!current || current.episodeCount !== item.episodeCount || current.remark !== item.remark || !fresh) continue;
    const old = seen[key];
    const same = old && old.latestCount === fresh.latestCount && old.latestRemark === fresh.latestRemark;
    seen[key] = {...fresh, foundAt:same ? old.foundAt : Date.now()};
  }
  const keys = new Set(likes.map(NovaHistory.key));
  _homeState.likesUpdateMap = Object.fromEntries(Object.entries(seen).filter(([key]) => keys.has(key)));
  set("vod_updates", _homeState.likesUpdateMap);
}

function nextWeek(start = new Date()) {
  return Array.from({length:7}, (_,i) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate()+i);
    return {day:date.getDay(), date:date.getDate(), label:i === 0 ? "今天" : i === 1 ? "明天" : "周" + WEEK[date.getDay()]};
  });
}

let calendarRequest;
function openCalendar(state = {day:0}, back = false) {
  if (!back) pushView(() => openCalendar(state,true));
  cancelActiveSearch(true);
  const mine = viewRequest;
  const week = nextWeek();
  window.scrollTo(0,0);
  $("#view").innerHTML = backBar("追剧日历") + `
    <div class="shelf-head"><h2>发现更新</h2><button class="btn ghost" id="scanLikes">检查更新</button></div>
    <div class="hint" id="scanStatus" role="status">按片源返回的集数和更新说明判断</div>
    <div id="newEpisodes"></div>
    <div class="shelf-head"><h2>我的追剧计划</h2><small>自行安排，每周重复</small></div>
    <div class="calendar-days" id="calendarDays"></div>
    <div id="plannedShows"></div>
    <div class="shelf-head"><h2>全部追剧收藏</h2></div>
    <div id="scheduleLikes"></div>`;
  const paint = () => {
    const likes = get(K.LIKE, []), updates = _homeState.likesUpdateMap;
    const update = x => updates[NovaHistory.key(x)];
    const fresh = likes.filter(x => update(x)?.hasNew).sort((a,b) => update(b).foundAt - update(a).foundAt);
    $("#scanLikes").disabled = !likes.length || !!calendarRequest;
    paintShelfRows($("#newEpisodes"),fresh, x => {
      const u = update(x);
      const date = new Date(u.foundAt);
      return [u.latestRemark || "新增 " + u.delta + " 集", (date.getMonth()+1) + "月" + date.getDate() + "日发现"].join(" · ");
    }, paint, "暂无新集记录");
    const plans = new Map();
    for (const item of get("vod_library", [])) {
      plans.set(shelfId(item), item.days);
      plans.set(NovaHistory.key(item), item.days);
    }
    const days = x => plans.get(shelfId(x)) || plans.get(NovaHistory.key(x)) || [];
    const planned = day => likes.filter(x => days(x).includes(day));
    $("#calendarDays").innerHTML = week.map((d,i) =>
      `<button type="button" data-day="${i}" aria-pressed="${state.day === i}" aria-label="${d.label}，${planned(d.day).length} 部"><small>${d.label}</small><b>${d.date}</b><i class="${planned(d.day).length ? "has-shows" : ""}"></i></button>`).join("");
    $("#calendarDays").querySelectorAll("[data-day]").forEach(b => b.onclick = () => { state.day = +b.dataset.day; paint(); });
    paintShelfRows($("#plannedShows"), planned(week[state.day].day), x => x.remark || "查看剧集", paint, "这天还没有安排，点下方「排期」选择每周追剧日。");
    paintShelfRows($("#scheduleLikes"), likes, x => days(x).map(d => "周" + WEEK[d]).join(" · ") || "尚未排期", paint,
      "在影片详情点「收藏追更」后，就可以安排追剧日。", "排期");
  };
  paint();
  $("#scanLikes").onclick = async () => {
    if (calendarRequest) return;
    const ac = calendarRequest = new AbortController();
    const likes = get(K.LIKE, []), checked = new Set();
    const current = () => !ac.signal.aborted && mine === viewRequest;
    $("#scanLikes").disabled = true;
    try {
      for (let i = 0; i < likes.length; i+=12) {
        $("#scanStatus").textContent = `正在检查 ${i+1}–${Math.min(i+12,likes.length)} / ${likes.length}`;
        const batch = likes.slice(i,i+12);
        const res = await NovaLocal.checkVodLikesUpdate(batch,getVodSources(),{signal:ac.signal,onChecked:k=>checked.add(k)});
        if (!current()) return;
        rememberVodUpdates(res,batch);
      }
      $("#scanStatus").textContent = `已检查 ${checked.size} 部` + (checked.size < likes.length ? ` · ${likes.length-checked.size} 部暂时无法确认` : "");
    } catch {
      if (current()) $("#scanStatus").textContent = "检查未完成，请稍后再试";
    } finally {
      if (calendarRequest === ac) calendarRequest = null;
      if (current()) paint();
    }
  };
}

function tonightPool(items, min) {
  const watched = [...historyState().history, ...get("vod_library", []).filter(x => ["watched","watching"].includes(x.status))];
  return items.filter(f => (min <= 0 ? (Number(f.rate) || 0) >= 0 : Number(f.rate) >= min) && !watched.some(x =>
    +x.doubanId > 0 ? String(x.doubanId) === String(f.id) : x.name === f.name && (!x.year || !f.year || String(x.year) === String(f.year))));
}

const _origFetchMovieTop10 = NovaLocal.fetchMovieTop10;

function openTonight(state = {genre:"guess", min:7.5, mode:"recent", id:""}, back = false) {
  if (!back) pushView(() => openTonight(state,true));
  cancelActiveSearch(true);
  window.scrollTo(0,0);
  const mine = viewRequest;
  const genres = [["guess", "猜你喜欢"], ...NovaLocal.MOVIE_GENRES, ["adult", "限制级"]];
  if (!genres.some(([id]) => id === state.genre)) state.genre = "guess";
  if (!state.mode) state.mode = "recent";
  const rates = [0, 7, 7.5, 8, 8.5];
  $("#view").innerHTML = backBar("今晚看什么") + `<div class="tonight">
    <div class="tonight-filters">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <button class="btn ghost" id="nightGenre" aria-haspopup="dialog"></button>
        <button class="btn ghost" id="nightMode" type="button" style="font-size:12px;padding:6px 10px">${state.mode === "classic" ? "经典总榜" : "近年口碑"}</button>
      </div>
      <div id="nightRates">${rates.map(n => `<button data-min="${n}">${n ? n+"+" : "不限"}</button>`).join("")}</div>
    </div>
    <div id="tonightCard" aria-live="polite"></div>
    <div class="hint" id="tonightHint"></div></div>`;
  const button = $("#nightGenre"), modeBtn = $("#nightMode"), card = $("#tonightCard"), hint = $("#tonightHint");
  let result, deck = [];
  function draw() {
    const eligible = tonightPool(result.items, state.min);
    let item = eligible.find(x => x.id === state.id);
    if (!item) {
      if (!deck.length) deck = eligible.slice();
      item = deck.splice(Math.floor(Math.random() * deck.length),1)[0];
    }
    if (!item) {
      card.innerHTML = '<div class="shelf-empty">这类电影里没有符合条件的未看影片，试试换个分类或降低评分。</div>';
      return;
    }
    state.id = item.id;
    deck = deck.filter(x => x.id !== item.id);
    const film = {...item, srcId: item.srcId || "douban", doubanId: item.srcId ? "" : item.id};
    const wanted = shelfRecord(film)?.status === "want";
    const genreLabel = genres.find(([id]) => id === state.genre)?.[1] || "推荐";
    const badgeText = item.tag || result.reason || `${genreLabel} · TOP ${result.items.indexOf(item)+1}`;
    const rateHtml = Number(item.rate) > 0
      ? `<div class="night-rating">${esc(item.rate)}<small> 豆瓣评分</small></div>`
      : `<div class="night-rating" style="font-size:16px">站内限制级片源推荐</div>`;
    card.innerHTML = `<article class="night-feature">
        <div class="night-poster">${item.srcId && item.pic ? `<img src="${esc(item.pic)}" alt="" loading="lazy" onerror="_imgPh(this,'film')">` : dbPoster(item)}</div>
        <div class="night-info"><small>${esc(badgeText)}</small>
          <h2>${esc(item.name)}</h2>
          <p>${esc([item.year, item.region || item.remark].filter(Boolean).join(" · "))}</p>
          ${rateHtml}
        </div>
      </article>
      <div class="night-actions"><button class="btn primary" id="nightPlay">${ico("play")} 播放</button>
        <button class="btn ghost" id="nightWant" aria-pressed="${wanted}">${ico(wanted ? "heartFill" : "heart")} ${wanted ? "已想看" : "想看"}</button>
        <button class="btn ghost" id="nightNext" ${eligible.length < 2 ? "disabled" : ""}>换一部</button></div>`;
    card.querySelectorAll("img[data-no-cover]").forEach(window._dbPosterRetry);
    $("#nightPlay").onclick = () => item.srcId ? openDetail(item) : searchChartMovie(item);
    $("#nightWant").onclick = () => {
      writeShelf(film,{status:wanted ? "" : "want"});
      draw();
      toast(wanted ? "已移出想看" : "已加入影视库 · 想看");
    };
    $("#nightNext").onclick = () => {
      if (!deck.length) deck = eligible.filter(x => x.id !== state.id);
      state.id = "";
      draw();
    };
  }
  function filter() {
    $("#nightRates").querySelectorAll("button").forEach(b => {
      b.setAttribute("aria-pressed", String(+b.dataset.min === state.min));
      b.onclick = () => { state.min = +b.dataset.min; state.id = ""; deck = []; filter(); };
    });
    if (result) draw();
  }
  async function load() {
    chartRequest?.abort();
    const ac = chartRequest = new AbortController();
    result = null;
    deck = [];
    button.innerHTML = esc(genres.find(([id]) => id === state.genre)[1]) + ico("chevronDown");
    if (modeBtn) {
      modeBtn.hidden = state.genre === "guess" || state.genre === "adult";
      modeBtn.textContent = state.mode === "classic" ? "经典总榜" : "近年口碑";
    }
    card.innerHTML = renderSkeletonHtml("list",2);
    hint.textContent = state.genre === "guess" ? "正在分析你的观影偏好并挑选高分好片…" : "正在挑选没看过的高分电影…";
    try {
      let res;
      const top10Overridden = NovaLocal.fetchMovieTop10 !== _origFetchMovieTop10;
      if (typeof state.genre === "number" && (state.mode === "classic" || top10Overridden)) {
        res = await NovaLocal.fetchMovieTop10(state.genre, { signal: ac.signal });
      } else if (typeof NovaLocal.fetchTonightMovies === "function") {
        const prefs = state.genre === "guess"
          ? (NovaLocal.inferHistoryGenres?.(historyState().history, get("vod_library", [])) || [])
          : [];
        const adultSources = (state.genre === "adult" && isAdultAllowed())
          ? NovaLocal.selectActiveVodSources(getVodSources(), true).filter((s) => NovaImporter.isAdultSource(s))
          : [];
        res = await NovaLocal.fetchTonightMovies(state.genre, {
          mode: state.mode,
          preferredGenres: prefs,
          signal: ac.signal,
        }).catch((err) => {
          if (!ac.signal.aborted && adultSources.length) {
            return { items: [], at: Date.now(), from: "online", reason: "站内限制级片源推荐" };
          }
          throw err;
        });
        if (adultSources.length && typeof NovaLocal.fetchVodHomeFeed === "function") {
          const extra = await NovaLocal.fetchVodHomeFeed({
            sources: adultSources.slice(0, 5),
            allowAdult: true,
            page: 1,
            timeoutMs: 4500,
            signal: ac.signal,
          }).catch(() => null);
          if (extra?.items?.length) {
            const mapped = extra.items.slice(0, 16).map((x) => ({
              ...x,
              rate: state.min > 0 ? String(Math.max(state.min, 7.5)) : "7.5",
              tag: `限制级片源 · ${x.srcName || "精选"}`,
            }));
            res = { ...res, items: [...mapped, ...(res.items || [])], reason: "已结合站内限制级片源与高分尺度向推荐" };
          }
        }
      } else {
        res = await NovaLocal.fetchMovieTop10(typeof state.genre === "number" ? state.genre : 11, { signal: ac.signal });
      }
      if (ac.signal.aborted || mine !== viewRequest) return;
      result = res;
      const srcLabel = ["stale","bundled"].includes(res.from) ? "离线榜单" : (res.reason || "豆瓣口碑");
      hint.textContent = `${srcLabel} · ${new Date(res.at || Date.now()).toLocaleDateString("zh-CN")} · 已过滤历史和已看影片`;
      if (state.genre === "adult" && !isAdultAllowed()) {
        const goBtn = document.createElement("button");
        goBtn.type = "button";
        goBtn.className = "btn ghost";
        goBtn.id = "tonightEnableAdult";
        goBtn.style.cssText = "padding:2px 8px;font-size:11px;margin-left:6px";
        goBtn.textContent = "去开启限制级片源";
        goBtn.onclick = () => go("me", () => {
          const row = $("#toggleAdultRow");
          row?.scrollIntoView?.({ block: "center" });
          row?.focus?.();
        });
        hint.appendChild(goBtn);
      }
      draw();
    } catch {
      if (!ac.signal.aborted && mine === viewRequest) {
        card.innerHTML = '<button class="btn ghost" id="retryTonight">重新加载</button>';
        hint.textContent = "当前分类暂时不可用";
        $("#retryTonight").onclick = load;
      }
    }
  }
  button.onclick = () => pickOptions(button,"电影分类",genres.map(g=>g[1]),genres.findIndex(g=>g[0]===state.genre),i => {
    state.genre = genres[i][0];
    state.id = "";
    load();
  }, true);
  modeBtn.onclick = () => {
    state.mode = state.mode === "classic" ? "recent" : "classic";
    state.id = "";
    load();
  };
  filter();
  return load();
}

const HOME_MODULES = {Resume:"继续观看", Likes:"追剧收藏", Douban:"豆瓣热门", Feed:"影视片库"};
function homeLayout(saved = get("vod_home_layout", [])) {
  const defaults = Object.keys(HOME_MODULES);
  const out = [];
  for (const row of Array.isArray(saved) ? saved : []) {
    if (defaults.includes(row?.id) && !out.some(x=>x.id===row.id)) out.push({id:row.id, hidden:!!row.hidden});
  }
  for (const id of defaults) if (!out.some(x => x.id === id)) out.push({id,hidden:false});
  return out;
}

async function customizeHome() {
  let layout = homeLayout();
  const task = modal("自定义首页", `<div id="layoutRows"></div>
    <button class="btn ghost" id="layoutReset">恢复默认布局</button>`);
  const box = $("#layoutRows");
  const paint = () => {
    box.innerHTML = layout.map(({id, hidden},i) => `<div class="layout-row">
      <label><input type="checkbox" data-show="${i}" ${hidden ? "" : "checked"}>${HOME_MODULES[id]}</label>
      ${[-1,1].map(n => `<button type="button" data-move="${i}" data-step="${n}" aria-label="${n<0?"上移":"下移"}${HOME_MODULES[id]}" ${!layout[i+n] ? "disabled" : ""}>${ico("chevronDown")}</button>`).join("")}
    </div>`).join("");
    box.querySelectorAll("[data-show]").forEach(b => b.onchange = () => { layout[+b.dataset.show].hidden = !b.checked; });
    box.querySelectorAll("[data-move]").forEach(b => b.onclick = () => {
      const i = +b.dataset.move, j = i + Number(b.dataset.step);
      if (!layout[j]) return;
      [layout[i],layout[j]] = [layout[j],layout[i]];
      paint();
    });
  };
  paint();
  $("#layoutReset").onclick = () => { layout = homeLayout([]); paint(); };
  if (await task) {
    set("vod_home_layout",layout);
    cancelActiveSearch(true);
    renderHome();
  }
}

function renderHome() {
  homeRequest?.abort();
  stopWebPosters();
  const mine = ++viewRequest;
  const likes = get(K.LIKE, []);
  const rows = NovaHistory.merge({}, historyState()).history.filter((x) => x.srcId && !String(x.id).startsWith("ep-"));
  const activeSources = NovaLocal.selectActiveVodSources(getVodSources(), isAdultAllowed());
  if (_homeState.selectedSource && !activeSources.some((s) => s.id === _homeState.selectedSource)) {
    saveSelectedHomeSource("");
  }

  $("#view").innerHTML = `
    <nav class="cinema-nav" aria-label="影视快捷入口">
      <button type="button" id="openTonight">${ico("moon")}今晚看什么</button>
      <button type="button" id="openShelf">${ico("library")}影视库</button>
      <button type="button" id="openCalendar">${ico("calendar")}追剧日历</button>
      <button type="button" id="customizeHome">${ico("sliders")}自定义</button>
    </nav>
    <div id="homeModules">
    <section id="homeResume">${rows.length ? `<div class="section-title" style="justify-content:space-between"><span>${ico("clock")} 继续观看</span><div><button class="btn ghost" id="manageHistory">管理</button><button class="btn ghost" id="clearHistory">清空</button></div></div><div class="resume-rail" id="histGrid"></div>` : ""}
    </section><section id="homeLikes">
    ${likes.length ? `<div class="section-title" style="justify-content:space-between"><span>${ico("heart")} 我的追剧收藏</span><span id="likeUpdateHint" class="hint" style="margin:0;font-size:11.5px"></span></div><div class="grid" id="likeGrid"></div>` : ""}
    </section><section id="homeDouban">
    <div class="section-title" style="justify-content:space-between">
      <span>${ico("bolt")} 豆瓣热门</span>
      <button class="db-toggle" id="toggleDoubanBtn" type="button" aria-controls="doubanWrap" aria-expanded="${!_homeState.doubanCollapsed}"></button>
    </div>
    <div id="doubanWrap" ${_homeState.doubanCollapsed ? "hidden" : ""}>
      <div class="m-chips" id="doubanTabs">
        ${(NovaLocal.DOUBAN_HOT_TABS || []).map((t) => `<button class="m-chip ${_homeState.doubanTab === t.id ? "active" : ""}" data-dbtab="${t.id}" type="button">${esc(t.name)}</button>`).join("")}
      </div>
      <div class="hint" id="doubanStatus" hidden></div>
      <div class="db-strip" id="doubanGrid"><div class="hint" style="padding:8px 2px">正在载入豆瓣高分热榜…</div></div>
    </div>
    </section><section id="homeFeed">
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
    <div class="home-pager" id="homePagerTop">
      <button class="btn ghost home-pager-btn" id="homePrevTop" type="button" disabled>上一页</button>
      <span class="home-pager-info" id="homePageInfoTop">第 1 页</span>
      <button class="btn ghost home-pager-btn" id="homeNextTop" type="button">下一页</button>
    </div>
    <div id="manualHomeStatus" class="hint" hidden></div>
    <div class="grid" id="homeGrid">${renderSkeletonHtml("grid", 12, true)}</div>
    <div class="home-more-wrap hidden" id="homeMoreWrap">
      <button class="btn ghost home-pager-btn" id="homePrevBot" type="button" disabled>上一页</button>
      <span class="home-pager-info" id="homePageInfoBot" style="margin:0 10px">第 1 页</span>
      <button class="btn ghost home-pager-btn" id="homeLoadMoreBtn" type="button">下一页</button>
    </div>
    </section></div>`;
  $("#openTonight").onclick = () => openTonight();
  $("#openShelf").onclick = () => openShelf();
  $("#openCalendar").onclick = () => openCalendar();
  $("#customizeHome").onclick = customizeHome;
  const layout = homeLayout();
  const modules = $("#homeModules");
  for (const section of layout) {
    const block = $("#home" + section.id);
    block.hidden = section.hidden || (section.id==="Resume" && !rows.length) || (section.id==="Likes" && !likes.length);
    modules.appendChild(block);
  }
  if (layout.every(x => $("#home"+x.id).hidden)) {
    const hint = document.createElement("div");
    hint.className = "shelf-empty";
    hint.textContent = "当前没有可显示的内容，点「自定义」选择首页栏目。";
    modules.appendChild(hint);
  }

  if (rows.length && !$("#homeResume").hidden) {
    const rail = $("#histGrid");
    rail.innerHTML = rows.slice(0,12).map((item,i) => {
      const p = getProgress(NovaHistory.key(item));
      const pct = p?.duration ? Math.min(100, Math.round(100 * p.time / p.duration)) : 0;
      const sub = [p?.epName || item.remark, String(p?.groupName || "").split(" · ")[0]].filter(Boolean).join(" · ") || "继续观看";
      return `<article class="resume-item">
        <button type="button" class="resume-open" data-resume="${i}">
          <div class="resume-poster">
            ${item.pic ? `<img src="${esc(item.pic)}" alt="" loading="lazy" onerror="_imgPh(this,'film','resume-ph')">` : `<span class="resume-ph">${ico("film")}</span>`}
            <span class="resume-badge">${ico("play")} ${p?.time ? fmt(p.time) : "续播"}</span>
            ${pct ? `<span class="resume-prog"><i style="width:${pct}%"></i></span>` : ""}
          </div>
          <div class="resume-meta">
            <b>${esc(item.name)}</b>
            <small>${esc(sub)}</small>
          </div>
        </button>
        <button type="button" class="resume-remove" aria-label="移除${esc(item.name)}" data-remove="${i}">×</button>
      </article>`;
    }).join("");
    rail.querySelectorAll("[data-resume]").forEach(b => b.onclick = () => openDetail({...rows[+b.dataset.resume], _fromHistory:true}));
    rail.querySelectorAll("[data-remove]").forEach(b => b.onclick = async () => {
      const item = rows[+b.dataset.remove];
      if (!await modal("移出继续观看", `删除《${esc(item.name)}》的观看历史和进度？收藏会保留。`)) return;
      const key = NovaHistory.key(item);
      historyBlocked.add(key);
      applyHistoryState(NovaHistory.remove(historyState(),key,Date.now()));
      renderHome();
    });
    $("#manageHistory").onclick = () => renderHistoryManager();
    $("#clearHistory").onclick = async () => {
      if (await modal("清空观看历史", "将删除全部观看历史和续播进度，收藏片单会完整保留。")) {
        if (P.vodKey) historyBlocked.add(P.vodKey);
        applyHistoryState(NovaHistory.clear(historyState(), Date.now()));
        renderHome();
      }
    };
  }
  let showAllLikes = false;
  const paintLikesWithBadges = () => {
    if (!likes.length || !$("#likeGrid")) return;
    let newCnt = 0;
    const mapped = (showAllLikes ? likes : likes.slice(0, 12)).map((x) => {
      const k = NovaHistory.key(x);
      const upd = _homeState.likesUpdateMap[k];
      if (upd && upd.hasNew) {
        newCnt++;
        return {
          ...x,
          remark: upd.latestRemark || x.remark,
          _newBadge: upd.delta > 0 ? `新更 +${upd.delta}` : "有更新",
        };
      }
      return x;
    });
    paintGrid($("#likeGrid"), mapped);
    const hint = $("#likeUpdateHint");
    if (hint) hint.textContent = newCnt > 0 ? `${newCnt} 部剧有新更新` : "自动监测更新";
  };
  if (likes.length && !$("#homeLikes").hidden) {
    paintLikesWithBadges();
    if (likes.length > 12) {
      const more = document.createElement("button");
      more.className = "btn ghost block";
      more.textContent = `查看全部 ${likes.length} 部收藏`;
      more.onclick = () => { showAllLikes = true; paintLikesWithBadges(); more.remove(); };
      $("#likeGrid").after(more);
    }
    if (Date.now() - _homeState.likesCheckedAt > 30 * 60 * 1000) {
      _homeState.likesCheckedAt = Date.now();
      const cursor = Number(get("like_cursor", 0)) % likes.length;
      const batch = likes.slice(cursor).concat(likes.slice(0, cursor)).slice(0, 12);
      set("like_cursor", (cursor + batch.length) % likes.length);
      NovaLocal.checkVodLikesUpdate(batch, getVodSources()).then((res) => {
        if (!res || !Object.keys(res).length) return;
        rememberVodUpdates(res, batch);
        if (mine === viewRequest && currentRoute === "home") paintLikesWithBadges();
      }).catch(() => {});
    }
  }

  const toggle = $("#toggleDoubanBtn"), wrap = $("#doubanWrap"), grid = $("#doubanGrid");
  let renderedTab = "";
  const syncDouban = () => {
    wrap.hidden = _homeState.doubanCollapsed;
    toggle.setAttribute("aria-expanded", String(!wrap.hidden));
    toggle.innerHTML = (wrap.hidden ? "展开" : "收起") + ico("chevronDown");
  };
  const loadDoubanHot = async () => {
    if (wrap.hidden || renderedTab === _homeState.doubanTab) return;
    doubanRequest?.abort();
    stopWebPosters();
    const request = doubanRequest = new AbortController();
    const active = () => mine === viewRequest && doubanRequest === request && !wrap.hidden && !request.signal.aborted;
    renderedTab = "";
    const status = $("#doubanStatus");
    status.hidden = true;
    grid.innerHTML = `<div class="hint" style="padding:8px 2px">正在加载豆瓣高分热榜…</div>`;
    try {
      const tab = _homeState.doubanTab;
      let items = await NovaLocal.fetchDoubanHotList(tab, { limit: 18, signal:request.signal }).catch(() => []);
      if (!active()) return;
      if (!items.length && !NovaLocal.hasNativeHttp() && (tab === "movie_hot" || tab === "movie_top")) {
        const genre = NovaLocal.MOVIE_GENRES.find(([id]) => id === chartGenre) || NovaLocal.MOVIE_GENRES[0];
        const saved = await NovaLocal.fetchMovieTop10(genre[0], {localOnly:true, signal:request.signal});
        if (!active()) return;
        if (saved) {
          items = saved.items;
          status.hidden = false;
          status.textContent = `热榜暂不可用，显示 ${new Date(saved.at).toLocaleDateString("zh-CN")} 保存的${genre[1]}电影榜`;
        }
      }
      if (!items.length) {
        grid.innerHTML = `<div class="hint" style="padding:8px 2px">豆瓣热榜暂未返回数据，可直接在下方浏览片源片库</div>`;
        return;
      }
      grid.innerHTML = items.map((it, idx) => `
        <button class="db-card" data-dbi="${idx}" type="button" title="${esc(it.name)}">
          <div class="db-poster-wrap">
            ${dbPoster(it)}
            ${it.rate ? `<span class="db-rate">★ ${esc(it.rate)}</span>` : ""}
            ${it.isNew ? `<span class="db-new">新</span>` : ""}
          </div>
          <div class="db-name">${esc(it.name)}</div>
        </button>`).join("");
      grid.querySelectorAll("img[data-no-cover]").forEach(window._dbPosterRetry);
      grid.querySelectorAll(".db-card").forEach((btn) => {
        btn.onclick = () => {
          searchChartMovie(items[Number(btn.dataset.dbi)]);
        };
      });
      if (status.hidden) renderedTab = tab;
    } catch {
      if (active()) grid.innerHTML = `<div class="hint" style="padding:8px 2px">豆瓣热榜连接较慢，可直接浏览下方片源片库</div>`;
    } finally {
      if (doubanRequest === request) doubanRequest = null;
    }
  };
  syncDouban();
  toggle.onclick = () => {
    _homeState.doubanCollapsed = !_homeState.doubanCollapsed;
    syncDouban();
    set("nh_douban_collapsed", wrap.hidden);
    if (!wrap.hidden) return loadDoubanHot();
    doubanRequest?.abort();
    doubanRequest = null;
  };
  $("#doubanTabs")?.querySelectorAll(".m-chip[data-dbtab]").forEach((b) => {
    b.onclick = () => {
      if (b.dataset.dbtab === _homeState.doubanTab) return;
      _homeState.doubanTab = b.dataset.dbtab;
      $("#doubanTabs").querySelectorAll(".m-chip").forEach((x) => x.classList.toggle("active", x.dataset.dbtab === _homeState.doubanTab));
      loadDoubanHot();
    };
  });
  if (!_homeState.doubanCollapsed && !$("#homeDouban").hidden) loadDoubanHot();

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
    const page = Math.max(1, Number(_homeState.page) || 1);
    const busy = !!_homeState.loadingMore;
    const hasMore = !!_homeState.hasMore;
    const topBar = $("#homePagerTop");
    const prevTop = $("#homePrevTop");
    const nextTop = $("#homeNextTop");
    const infoTop = $("#homePageInfoTop");
    const wrap = $("#homeMoreWrap");
    const prevBot = $("#homePrevBot");
    const nextBot = $("#homeLoadMoreBtn");
    const infoBot = $("#homePageInfoBot");

    if (topBar) topBar.classList.toggle("hidden", !hasMore && page <= 1);
    if (infoTop) infoTop.textContent = busy ? "加载中…" : `第 ${page} 页`;
    if (prevTop) prevTop.disabled = busy || page <= 1;
    if (nextTop) nextTop.disabled = busy || !hasMore;

    if (wrap) wrap.classList.toggle("hidden", !hasMore && page <= 1);
    if (infoBot) infoBot.textContent = busy ? "加载中…" : `第 ${page} 页`;
    if (prevBot) prevBot.disabled = busy || page <= 1;
    if (nextBot) {
      nextBot.disabled = busy || !hasMore;
      nextBot.textContent = busy ? "加载中…" : "下一页";
    }
  };

  const loadFeed = async (force = false, append = false) => {
    const grid = $("#homeGrid");
    if (!grid) return;
    homeRequest?.abort();
    const request = homeRequest = new AbortController();
    const active = () => mine === viewRequest && !request.signal.aborted && homeRequest === request;
    if (!append) {
      $("#manualHomeStatus").hidden = true;
      _homeState.loadingMore = true;
      syncMoreBtn();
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
        usedSources: append ? _homeState.usedSources : undefined,
        signal: request.signal,
        allowAdult: isAdultAllowed(),
        timeoutMs: Math.max(6500, getVodTimeoutMs()),
        forceRefresh: force,
      });
      if (!active() || !$("#homeGrid")) return;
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
        _homeState.usedSources = res.usedSources || [];
        _homeState.items = res.items || [];
        if (_homeState.items.length) {
          paintGrid($("#homeGrid"), _homeState.items);
          if (res.manual) showManualHomeStatus();
        } else {
          const web = !NovaLocal.hasNativeHttp();
          const emptyMsg = !activeSources.length ? "当前没有启用的片源，请在片源管理中选择"
            : res.sourceOkCount > 0 ? "该分类下暂无片单，可尝试其他分类"
            : web ? esc(webSourceError(res.failures)) : "当前片源连接超时或暂无响应，可切换上方其他片源节点";
          // 旧版测速和用户手动停用共用 enabled，不能在升级时擅自恢复。
          const disabled = web && !res.sourceOkCount ? getVodSources().filter(s =>
            s.enabled === false && s.checkedAt && s.alive === false && (isAdultAllowed() || !NovaImporter.isAdultSource(s))) : [];
          const offered = web && !res.sourceOkCount ? manualSources(_homeState.selectedSource) : [];
          grid.innerHTML = `<div class="empty" style="grid-column:1/-1">${emptyMsg}
            <div style="display:flex;gap:8px;justify-content:center;margin-top:12px;flex-wrap:wrap">
              ${offered.length ? manualVodButton() : ""}
              ${disabled.length ? `<button class="btn primary" id="homeReenableBtn" type="button">重新启用 ${disabled.length} 个测速失败的源</button>` : ""}
              ${activeSources.length ? '<button class="btn ghost" id="homeEmptyResetBtn" type="button">看全部最新</button>'
                : '<button class="btn ghost" id="homeManageBtn" type="button">管理片源</button>'}
              <button class="btn ghost" id="homeEmptyImportBtn" type="button">${ico("bolt")} 万能导源中心</button>
            </div></div>`;
          if (offered.length) $("#manualVodBtn").addEventListener("click", async () => {
            const items = await openManualVod(offered, {typeId:_homeState.selectedTypeId, page:_homeState.page});
            if (!items || mine !== viewRequest || grid !== $("#homeGrid")) return;
            _homeState.items = items;
            paintGrid(grid, items);
            showManualHomeStatus();
          });
          $("#homeReenableBtn")?.addEventListener("click", () => {
            saveVodSources(getVodSources().map(s => disabled.includes(s) ? {...s, enabled:true} : s));
            updateTopbar();
            saveSelectedHomeSource("");
            _homeState.page = 1;
            renderHome();
          });
          $("#homeManageBtn")?.addEventListener("click", openVodSourceManagerModal);
          $("#homeEmptyResetBtn")?.addEventListener("click", () => {
            if (web && !res.sourceOkCount) saveSelectedHomeSource("");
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
      if (active() && !append && $("#homeGrid")) {
        $("#homeGrid").innerHTML = `<div class="empty" style="grid-column:1/-1">片源连接较慢：${esc(e.message || "超时")}<br><button class="btn ghost" id="homeRetryBtn" style="margin-top:10px" type="button">重试加载</button></div>`;
        $("#homeRetryBtn")?.addEventListener("click", () => loadFeed(true, false));
      }
    } finally {
      if (homeRequest === request) {
        homeRequest = null;
        _homeState.loadingMore = false;
        syncMoreBtn();
        if (refBtn) { refBtn.disabled = false; refBtn.textContent = "刷新"; }
      }
    }
  };

  if (!$("#homeFeed").hidden) {
    renderBars(!!_homeState.selectedSource);
    if (_homeState.selectedSource) ensureSingleSourceCats(_homeState.selectedSource, false);
    loadFeed(false, false);
  }

  $("#refreshHomeVod")?.addEventListener("click", () => {
    _homeState.page = 1;
    if (_homeState.selectedSource) ensureSingleSourceCats(_homeState.selectedSource, true);
    loadFeed(true, false);
  });
  const goHomePage = (targetPage, scrollBack = false) => {
    if (_homeState.loadingMore) return;
    const next = Math.max(1, Number(targetPage) || 1);
    if (next === _homeState.page) return;
    if (next > _homeState.page && !_homeState.hasMore) return;
    _homeState.page = next;
    if (scrollBack) {
      $("#homeFeed")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
    loadFeed(false, false);
  };
  $("#homePrevTop")?.addEventListener("click", () => goHomePage((_homeState.page || 1) - 1, false));
  $("#homeNextTop")?.addEventListener("click", () => goHomePage((_homeState.page || 1) + 1, false));
  $("#homePrevBot")?.addEventListener("click", () => goHomePage((_homeState.page || 1) - 1, true));
  $("#homeLoadMoreBtn")?.addEventListener("click", () => goHomePage((_homeState.page || 1) + 1, true));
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
    const progress = getProgress(NovaHistory.key(item));
    const label = [progress?.epName || item.remark, progress?.time ? fmt(progress.time) : "", progress?.groupName].filter(Boolean).join(" · ");
    el.innerHTML = `<button type="button" class="r-main history-play"><span class="r-title">${esc(item.name)}</span>
      <span class="r-sub">${esc(label || "继续观看")}</span></button>
      <button type="button" class="btn ghost danger" aria-label="删除观看记录">删除</button>`;
    el.querySelector(".history-play").onclick = () => openDetail({...item, _fromHistory:true});
    el.querySelector(".danger").onclick = () => {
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
      ${v._newBadge ? `<span class="vod-new-badge">${esc(v._newBadge)}</span>` : ""}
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
      <div class="section-title" style="margin:0">${container.id === "epList"
        ? "正在播放 · " + esc(eps[activeIdx]?.name || "") : `选集 (${total})`}</div>
      <button class="btn ghost ep-rev-btn" style="padding:4px 10px;font-size:12px" type="button">${ico("sort")} ${st.reversed ? "倒序" : "正序"}</button>
    </div>` : "";

  container.innerHTML = `${headHtml}${rangesHtml}<div class="ep-wrap">${slice.map((origIdx) => `<button type="button" class="ep ${origIdx === activeIdx ? "active" : ""}" aria-current="${origIdx === activeIdx}" data-i="${origIdx}">${esc(eps[origIdx].name)}</button>`).join("")}</div>`;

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
async function openDetail(v, _fromBack, replaceView = false) {
  if (!v || !v.id) return toast("该记录缺少影片 ID，请重新搜索");
  // “继续观看”仅作用于这次点击，返回详情、收藏与追剧通知不应触发自动播放。
  const quick = !_fromBack && v._quickTarget;
  const fromHistory = !!v._fromHistory && !_fromBack;
  const resume = fromHistory || !!quick;
  if (_searchAbort) cancelActiveSearch(true);
  v = { ...v };
  delete v._quickTarget;
  delete v._fromHistory;
  if (!_fromBack && !replaceView) {
    pushView(() => openDetail(v, true));
    window.scrollTo(0,0);
  }
  const mine = ++viewRequest;
  $("#view").innerHTML = backBar(v.name || "影片详情") + renderSearchLoadingHtml(v.name || "", fromHistory ? "正在连接上次的片源…" : "正在直连片源获取高清线路与分集…");
  try {
    const routesList = Array.isArray(v.routes) && v.routes.length ? v.routes : [{ srcId: v.srcId, id: v.id }];
    const savedProgress = getProgress(NovaHistory.key(v)) || (resume && routesList
      .map(rt => getProgress(NovaHistory.key(rt))).find(Boolean));
    // 收藏沿用原标识。换源后实际播放的影片可能不在最初的聚合列表中。
    const route = savedProgress?.route;
    const preferred = route?.srcId && route.id
      ? routesList.find(rt => NovaHistory.key(rt) === NovaHistory.key(route)) || {srcId:route.srcId,id:route.id}
      : savedProgress?.groupName && routesList.find(rt => {
          const src = NovaLocal.resolveVodSource(rt.srcId, getVodSources());
          return src && String(savedProgress.groupName).startsWith(src.name + " · ");
        });
    const pool = preferred && !routesList.includes(preferred) ? [preferred, ...routesList] : routesList;
    const attempts = fromHistory ? [preferred || routesList[0]] : rankRoutes(pool, preferred);
    let detail = null;
    let lastErr = null;
    let showMore;
    let playing = null;
    let selectedRoute;
    for (const rt of attempts.slice(0, 4)) {
      if (mine !== viewRequest) return;
      try {
        const candidate = await NovaLocal.fetchVodDetail(rt.srcId || v.srcId, rt.id || v.id, getVodSources(), fromHistory ? [] : attempts, more => {
          if (mine !== viewRequest || selectedRoute !== rt || !more.length || !showMore) return;
          detail.groups.push(...more);
          showMore();
          if (playing && P.managed === playing) {
            playing.backupGroups.push(...more);
            syncVodToolButtons();
          }
        });
        if ((fromHistory || savedProgress || rt !== routesList[0]) && v.name && !NovaLocal.sameWork(v, candidate)) {
          lastErr = new Error("片源返回的影片与记录不符，已保留原进度");
          continue;
        }
        selectedRoute = rt;
        detail = candidate;
        if (detail && detail.groups && detail.groups.length) break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (mine !== viewRequest) return;
    if (!detail || !detail.groups || !detail.groups.length) {
      throw lastErr || new Error("当前片源暂无可播放的 m3u8 / mp4 视频流");
    }

    // Keep a single library identity even if another route served the detail.
    const identity = { srcId: v.srcId || detail.srcId, id: v.id || detail.id };
    const vodKey = NovaHistory.key(identity);
    // Recheck the returned detail, including its episode labels, before autoplay.
    const confirmed = quick && NovaLocal.matchChartMovie(quick, [{
      ...detail, year: detail.year || v.year,
      doubanId: +detail.doubanId > 0 ? detail.doubanId : v.doubanId
    }]);
    if (confirmed) { v.doubanId = quick.id; v.type = "movie"; }
    const libraryItem = {
      ...v, ...identity, name: detail.name, pic: detail.pic || v.pic, year: detail.year || v.year,
      typeName: detail.typeName || v.typeName, remark: detail.remark, routes: routesList,
      doubanId: +detail.doubanId > 0 ? detail.doubanId : v.doubanId
    };
    let saved = savedProgress || getProgress(vodKey);
    let activeGroupIdx = resolveSavedGroupIdx(detail.groups, saved);
    const getCurEps = () => detail.groups[activeGroupIdx]?.episodes || [];
    const likedList = get(K.LIKE, []);
    const likedIdx = likedList.findIndex((x) => NovaHistory.key(x) === vodKey);
    let isLiked = likedIdx >= 0;

    if (isLiked && detail.episodeCount > 0 && selectedRoute?.srcId === identity.srcId) {
      likedList[likedIdx] = { ...likedList[likedIdx], episodeCount: detail.episodeCount, remark: detail.remark || likedList[likedIdx].remark };
      set(K.LIKE, likedList);
      clearVodUpdate(vodKey);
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
          <button class="btn ghost" id="btnLibrary">${ico("list")} 影视库</button>
          <button class="btn ghost" id="btnVodDetailDownload">${ico("download")} 下载</button>
        </div>
      </div>
      <div id="routeWrap"><div class="section-title" id="routeCount"></div><div class="vod-source-bar" id="detailGroupBar"></div></div>
      <div id="eps" style="margin-top:12px"></div>`;

    const epPageState = { page: null, reversed: false };

    const startPlay = (idx, time = 0) => {
      const eps = getCurEps();
      if (!eps[idx]) return toast("暂无可用播放剧集");
      const curGrp = detail.groups[activeGroupIdx] || null;
      const backupGroups = detail.groups.filter((_, gi) => gi !== activeGroupIdx);
      const managedCtx = {
        item: { name: detail.name, year: detail.year, typeName: detail.typeName, pic: detail.pic, doubanId: libraryItem.doubanId },
        info: {desc:detail.desc, actor:detail.actor, area:detail.area, lang:detail.lang},
        allGroups: detail.groups,
        generation: 0,
        directResume: fromHistory || !!saved,
        onClose() {
          if (mine !== viewRequest || playing !== this) return;
          saved = getProgress(vodKey);
          activeGroupIdx = this.activeGroupIdx;
          epPageState.page = null;
          renderGroupBarAndEps();
          playing = null;
        },
        libraryItem,
        activeGroupIdx,
        routes: routesList.slice(),
        backupGroups: backupGroups.slice(),
        attempts: 0,
        tried: new Set([detail.srcId + ":" + detail.id]),
      };
      playing = managedCtx;
      play(detail.name + " · " + eps[idx].name, eps[idx].url, eps, idx, vodKey, time, false, managedCtx);
      historyBlocked.delete(vodKey);
      addHistory({ ...libraryItem, srcName: detail.srcName, seasonBadge: badge, typeName: detail.typeName || v.typeName || "" });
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
      $("#routeWrap")?.classList.toggle("hidden", detail.groups.length < 2);
      if ($("#routeCount")) $("#routeCount").textContent = `播放线路 (${detail.groups.length})`;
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
      const resumeTime = matchedSavedIdx >= 0 ? saved?.time || 0 : 0;
      $("#btnPlay0").innerHTML = ico("play") + (matchedSavedIdx >= 0
        ? " 继续观看 " + esc(saved.epName || "") + (resumeTime ? " · " + fmt(resumeTime) : "") : " 立即播放");
      renderPagedEpisodes($("#eps"), eps, matchedSavedIdx, i => startPlay(i, i === matchedSavedIdx ? resumeTime : 0), epPageState, true);
    };

    showMore = renderGroupBarAndEps;
    renderGroupBarAndEps();

    $("#btnPlay0").onclick = () => {
      const eps = getCurEps();
      const targetIdx = resolveSavedEpisodeIdx(eps, saved, activeGroupIdx, detail.groups[activeGroupIdx]?.name);
      startPlay(targetIdx >= 0 ? targetIdx : 0, targetIdx >= 0 ? saved?.time || 0 : 0);
    };
    $("#btnVodDetailDownload")?.addEventListener("click", () => {
      const eps = getCurEps();
      const matchedIdx = resolveSavedEpisodeIdx(eps, saved, activeGroupIdx, detail.groups[activeGroupIdx]?.name);
      const targetIdx = matchedIdx >= 0 ? matchedIdx : 0;
      const ep = eps[targetIdx];
      if (!ep) return toast("暂无可下载的剧集");
      downloadVodEpisode(detail.name, ep.name, ep.url);
    });
    $("#btnLibrary").onclick = () => editShelf(libraryItem);
    $("#btnLike").onclick = () => {
      const list = get(K.LIKE, []);
      const i = list.findIndex((x) => NovaHistory.key(x) === vodKey);
      if (i < 0) {
        list.unshift({ ...libraryItem, srcName: detail.srcName, seasonBadge: badge, episodeCount: detail.episodeCount });
        isLiked = true;
        toast("已加入追剧收藏，更新新集时将自动在手机通知栏提醒");
      } else {
        list.splice(i, 1);
        clearVodUpdate(vodKey);
        isLiked = false;
        toast("已取消追剧收藏");
      }
      set(K.LIKE, list);
      $("#btnLike").innerHTML = ico(isLiked ? "heartFill" : "heart") + (isLiked ? " 追剧收藏中" : " 收藏追更");
    };
    if (quick && (!confirmed || getCurEps().length !== 1 || detail.episodeCount > 1 ||
        /预告|片段|解说|花絮|特辑|番外|彩蛋|trailer|第\d+集/i.test(getCurEps()[0]?.name))) {
      toast("请先确认影片和分集");
    } else if (resume && getCurEps().length) {
      const idx = resolveSavedEpisodeIdx(getCurEps(), saved, activeGroupIdx, detail.groups[activeGroupIdx]?.name);
      const lang = detectVodLangTag(saved?.epName) || detectVodLangTag(saved?.groupName);
      const currentLang = detectVodLangTag(getCurEps()[idx]?.name) || detectVodLangTag(detail.groups[activeGroupIdx]?.name);
      if (saved && (idx < 0 || (lang && lang !== currentLang))) toast("暂时找不到上次的分集或语种，请手动选择");
      else $("#btnPlay0").click();
    }
  } catch (e) {
    if (mine === viewRequest) {
      const retry = fromHistory ? `<p>上次的片源暂不可用，观看进度已保留。</p>
        <button class="btn primary" id="retryResume" type="button">重试原片源</button>
        ${v.routes?.length ? '<button class="btn ghost" id="chooseKnownRoute" type="button">查看已知线路</button>' : ""}` : "";
      $("#view").innerHTML = backBar(v.name || "影片详情") + `<div class="empty">${esc(e.message || "加载失败")}${retry}<br><button class="btn ghost" id="detailSearchAgainBtn" style="margin-top:10px" type="button">全网重新搜索此片</button></div>`;
      $("#retryResume")?.addEventListener("click", () => openDetail({...v, _fromHistory:true}, false, true));
      $("#chooseKnownRoute")?.addEventListener("click", () => openDetail(v, true));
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
    // Never map a numbered episode to a trailer, or to another episode by array position.
    const episode = text => {
      if (/预告|花絮|特辑|番外|彩蛋|片段|解说|trailer/i.test(text)) return null;
      const lang = detectVodLangTag(text);
      const plain = text.replace(/国语|普通话|粤语|中文|英文|日语|韩语|原声|中字|双语|HD|BD|高清|1080p|720p|4k|正片|完整版|版|[\s()（）_-]/ig,"");
      const num = plain.match(/^(?:第|ep?)?0*(\d{1,3})(?:集|话|期|回|完)?$/i);
      if (num) return "ep:" + Number(num[1]) + ":" + lang;
      if (!plain) return "movie:" + lang;
      return null;
    };
    const wanted = episode(target);
    return wanted ? eps.findIndex(e => episode(String(e?.name || "")) === wanted) : -1;
  }
  return Number.isInteger(fallbackIdx) && fallbackIdx >= 0 && fallbackIdx < eps.length ? fallbackIdx : -1;
}

/** 根据已保存进度恢复上次选择的播放线路索引（防止普通话/粤语等不同线路在回放时重置回线路 0） */
function resolveSavedGroupIdx(groups, saved) {
  if (!Array.isArray(groups) || !groups.length || !saved) return 0;
  if (saved.groupName) {
    const byName = groups.findIndex((g) => String(g?.name || "").trim() === String(saved.groupName).trim());
    if (byName >= 0) return byName;
    // 用户修改片源显示名后，仍可用同一源、影片编号和线路名恢复。
    const line = String(saved.groupName).split(" · ").slice(1).join(" · ");
    if (line && saved.route) {
      const match = groups.findIndex(g => g.srcId === saved.route.srcId && String(g.vodId) === String(saved.route.id)
        && String(g.name).endsWith(" · " + line));
      if (match >= 0) return match;
    }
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
  if (!saved.epName && sameGroup && Number.isInteger(saved.idx) && saved.idx >= 0 && saved.idx < eps.length) {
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
  const group = isCurrent && P.managed?.allGroups?.[activeGrpIdx];
  // 播放地址可能带临时签名，只记录稳定编号，续播时直连该片源取新地址。
  const route = group?.srcId && group.vodId ? {srcId:group.srcId, id:String(group.vodId)} : prev.route;
  const nextTime = Math.max(0, Math.floor(Number(time) || 0));
  if (!forceMeta && prev.time === nextTime && prev.idx === idx && prev.groupIdx === activeGrpIdx && prev.epName === epName
      && prev.groupName === activeGrpName && prev.route?.srcId === route?.srcId && prev.route?.id === route?.id) return;
  p[vodKey] = {
    idx,
    duration: isCurrent && !forceMeta && Number.isFinite($("#video")?.duration) ? Math.floor($("#video").duration) : (prev.idx === idx ? prev.duration : 0),
    time: nextTime,
    groupIdx: activeGrpIdx,
    groupName: activeGrpName,
    route,
    epName,
    at: Date.now(),
    src,
    ...(isCurrent ? P.historyVersion || {} : {}),
  };
  set("progress", p);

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

function manualSources(id) {
  return NovaLocal.selectActiveVodSources(getVodSources(), isAdultAllowed())
    .filter(src => (!id || src.id === id) && NovaLocal.webVodPageUrl(src));
}
function manualVodButton() {
  return '<button class="btn primary" id="manualVodBtn" type="button">手动读片单</button>';
}
function showManualHomeStatus() {
  const status = $("#manualHomeStatus");
  status.hidden = false;
  status.textContent = "手动片单 · 仅本次打开有效";
}
async function openManualVod(list, query) {
  const task = modal("手动读片单", `<div class="form">
    <label for="manualVodSelect">选择已启用的片源</label>
    <select id="manualVodSelect">${list.map((s,i) => `<option value="${i}">${esc(s.name)}</option>`).join("")}</select>
    <a id="manualVodLink" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" class="btn ghost block">在新标签页打开${query.keyword ? "搜索结果" : "片单"} ↗</a>
    <div class="hint">如果能打开，请全选并复制返回的内容，回到这里粘贴。如果浏览器下载了文件，也可以直接选择文件。无需登录。</div>
    <textarea class="pl-import-area" id="manualVodText" placeholder="粘贴片源返回的 JSON" aria-label="片单内容" autocomplete="off" spellcheck="false"></textarea>
    <input id="manualVodFile" type="file" aria-label="选择片单文件" accept=".json,.txt,application/json,text/plain">
    <div class="hint" id="manualVodHint" role="status">仅保留本次手动读取的一页，刷新后清除。</div>
  </div>`);
  const select = $("#manualVodSelect"), input = $("#manualVodText"), file = $("#manualVodFile");
  const hint = $("#manualVodHint"), ok = $("#modalOk"), finish = ok.onclick;
  const current = () => list[Number(select.value)];
  select.onchange = () => {
    $("#manualVodLink").href = NovaLocal.webVodPageUrl(current(), query);
    input.value = file.value = "";
  };
  select.onchange();
  file.onchange = async () => {
    const picked = file.files?.[0];
    if (!picked) return;
    input.value = "";
    if (picked.size > 4 * 1024 * 1024) { hint.textContent = "文件太大，请只选一页。"; return; }
    try {
      const text = await picked.text();
      if (file.files[0] === picked) input.value = text;
    } catch { hint.textContent = "文件读取失败，请直接粘贴。"; }
  };
  let items;
  ok.textContent = "读取片单";
  ok.onclick = () => {
    try {
      items = NovaLocal.importVodPage(current(), input.value, isAdultAllowed());
      for (const [q, entry] of _searchCache) if (entry.manual) _searchCache.delete(q);
      finish();
    } catch (e) { hint.textContent = e.message; }
  };
  const accepted = await task;
  input.value = file.value = "";
  return accepted ? items : null;
}

function webSourceError(failures = {}) {
  const labels = {network:"连接失败", timeout:"超时", format:"格式不符", relay:"直连和中转均失败"};
  const counts = Object.entries(failures).map(([kind,n]) => `${labels[kind] || kind + " ×"} ${n}`);
  const hint = failures.network ? "。连接失败可能是网络异常或片源限制跨域读取" : "";
  return "网页暂时读不到片源。" + (counts.length ? counts.join("，") + hint + "。" : "") + "可切换片源后重试。";
}
function renderSearchResults(q, isStreaming = false) {
  const entry = _searchCache.get(q);
  if (!entry || !entry.results.length) {
    if (!isStreaming) {
      const message = entry?.error ? esc(entry.error) : `未检索到「${esc(q)}」<br>可在导源中心一键同步更多精选片源`;
      const offered = entry?.error ? manualSources() : [];
      $("#view").innerHTML = `${backBar("搜索：" + q)}<div class="empty">${message}
        ${offered.length ? `<div style="margin-top:12px">${manualVodButton()}</div>` : ""}</div>`;
      if (offered.length) $("#manualVodBtn").addEventListener("click", async () => {
        const mine = viewRequest;
        const items = await openManualVod(offered, {keyword:q});
        if (!items || mine !== viewRequest) return;
        _searchCache.set(q, {results:items, manual:true, activeCat:"全部"});
        renderSearchResults(q);
      });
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
    ${backBar(`${entry.manual ? "本次手动片单" : "检索结果"} (${shown.length}${streamHint})`)}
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

async function doSearch(q, _fromBack, movie = null) {
  if (!_fromBack) {
    pushView(() => doSearch(q, true));
    window.scrollTo(0,0);
  }
  cancelActiveSearch(true);
  const mine = ++viewRequest;
  // 返回时保留用户离开前的结果和筛选，主动提交搜索仍会刷新。
  if (_fromBack && _searchCache.has(q)) {
    setSearchLoading(false);
    renderSearchResults(q, false);
    return;
  }
  const ac = new AbortController();
  _searchAbort = ac;
  setSearchLoading(true);
  $("#view").innerHTML = backBar("搜索：" + q) + renderSearchLoadingHtml(q, movie ? "正在核对片名和年份，匹配后直接播放…" : "正在多源并发检索（自动提取季数与聚合多线路）…");

  const playMatch = (cards, complete) => {
    if (!movie || ac.signal.aborted || mine !== viewRequest) return false;
    const hit = NovaLocal.matchChartMovie(movie, cards, complete);
    if (!hit || (!complete && !(+hit.doubanId > 0) && !(hit.routes?.length >= 2))) return false;
    ac.abort();
    if (_searchAbort === ac) _searchAbort = null;
    setSearchLoading(false);
    // Keep the search page on the stack. Returning to it must never start another movie.
    openDetail({ ...hit, _quickTarget: { ...movie, year: movie.year || hit.year } });
    return true;
  };
  let lastPaintAt = 0;
  let sourceError = "";
  let manual = false;
  try {
    const finalResults = await NovaLocal.searchVodMulti(q, {
      sources: getVodSources(),
      allowAdult: isAdultAllowed(),
      concurrency: getVodConcurrency(),
      timeoutMs: getVodTimeoutMs(),
      signal: ac.signal,
      onManual: () => { manual = true; },
      onUnavailable: (count, failures) => {
        if (!NovaLocal.hasNativeHttp()) sourceError = count ? webSourceError(failures) : "当前没有启用的片源，请在片源管理中选择";
      },
      onPartial: (partialList, fromCache) => {
        if (mine !== viewRequest || ac.signal.aborted) return;
        const now = Date.now();
        if (!fromCache && now - lastPaintAt < 260) return;
        lastPaintAt = now;
        _searchCache.set(q, { results: partialList, activeCat: _searchCache.get(q)?.activeCat || "全部" });
        if (!playMatch(partialList, false)) renderSearchResults(q, !fromCache);
      },
    });
    if (mine !== viewRequest || ac.signal.aborted) return;
    if (_searchCache.size >= 25) _searchCache.delete(_searchCache.keys().next().value);
    _searchCache.set(q, { results: finalResults, manual, error:sourceError, activeCat: _searchCache.get(q)?.activeCat || "全部" });
    if (!manual && playMatch(finalResults, true)) return;
    renderSearchResults(q, false);
    if (movie && finalResults.length) toast("无法确认是同一部电影，请选择片源");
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
  clearTimeout(P._net.autoSwitch);
  P._net.autoSwitch = null;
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
  const layer = $("#playerLayer");
  layer.dataset.kind = isLive ? "live" : hasMulti ? "series" : "movie";
  $("#btnNextEp").disabled = !hasNext;
  const skipCfg = !isLive && P.vodKey ? getSkipCfg(P.vodKey) : null;
  const skipOn = !!(skipCfg && skipCfg.enabled && (skipCfg.intro > 0 || skipCfg.outro > 0));
  $("#btnFwd30")?.classList.toggle("hidden", isLive);
  $("#btnFwd60")?.classList.toggle("hidden", isLive);
  $("#btnSkipCfg")?.classList.toggle("hidden", isLive || !P.vodKey);
  $("#btnSkipCfg")?.classList.toggle("active", skipOn);
  $("#btnSubtitle")?.classList.toggle("hidden", isLive);
  $("#btnPlayerMore")?.classList.toggle("active", skipOn);
  const swBtn = $("#btnSwitchRoute");
  if (swBtn) {
    swBtn.classList.toggle("hidden", isLive);
    const gLen = P.managed?.allGroups?.length || 0;
    swBtn.innerHTML = gLen > 1 ? `换源<span class="route-total"> (${gLen})</span>` : "换源";
    swBtn.setAttribute("aria-label", gLen > 1 ? `换源，${gLen} 条线路` : "换源");
  }
  $("#btnVodDownload")?.classList.toggle("hidden", isLive);
  $("#btnNextEp")?.classList.toggle("hidden", !hasNext);
  $("#btnFsEp")?.classList.toggle("hidden", !hasMulti);
  if ($("#btnFsEp")) $("#btnFsEp").textContent = isLive ? "换台" : "选集";
  $("#rateSel")?.classList.toggle("hidden", isLive);
  syncChoices($("#playerLayer"));
  const title = $("#fsEpDrawer .fs-ep-head span");
  if (title) title.textContent = isLive ? "换台" : "选集";
  const fav = $("#playerFav");
  if (fav) {
    const on = isLive ? liveFavorite(P.eps[P.idx]?.url) : get(K.LIKE,[]).some(x => NovaHistory.key(x) === P.vodKey);
    fav.setAttribute("aria-pressed",String(on));
    fav.innerHTML = ico(on ? "heartFill" : "heart") + (on ? " 已收藏" : " 收藏");
  }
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
      const abs = NovaLocal.webResourceUrl(new URL(line, baseUrl).href);
      if (isMaster) streams.push(abs); else segs.push(abs);
    } catch {}
  }
  return { streams, segs };
}

async function prefetchNextEpisode(nextUrl) {
  nextUrl = NovaLocal.webResourceUrl(nextUrl);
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
      const url = NovaLocal.webResourceUrl(context?.url);
      if (url !== context?.url) context = { ...context, url };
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


  clearVideoSubtitle();
  stopMusicForVideo();
  const layer = $("#playerLayer");
  const wasHidden = layer.classList.contains("hidden");
  P.managed = managedCtx || null;
  P.title = title; P.eps = eps; P.idx = idx; P.vodKey = vodKey; P.isLive = !!isLive; P._outroSkippedIdx = -1;
  P._epState = { page: null, reversed: false };
  P.panel = "episodes";
  $("#epList").scrollTop = 0;
  if (P.isLive) recordLive(url);
  $("#playerTitle").textContent = title;
  $("#seek")?.classList.toggle("hidden", P.isLive);
  $("#timeText")?.classList.toggle("hidden", P.isLive);
  $("#liveBadge")?.classList.toggle("hidden", !P.isLive);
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
  if (!P.isLive && P.vodKey && P.idx === i) {
    // 点击当前集时保留断点，避免把正在播放的剧集误重置到开头。
    const v = $("#video");
    if (v.error || !v.readyState) mountSource(P.eps[i].url, v.currentTime || getProgress(P.vodKey)?.time || 0);
    else if (v.paused) v.play().catch(() => {});
    return;
  }
  if (P.vodKey && !P.isLive) {
    const v = $("#video");
    if (v && v.currentTime >= 1) saveProgress(P.vodKey, P.idx, v.currentTime, true);
  }
  if (P.managed) {
    P.managed.generation++;
    P.managed.attempts = 0;
    P.managed.backupGroups = P.managed.allGroups.filter((_, j) => j !== P.managed.activeGroupIdx);
    P.managed.tried = new Set(P.managed.allGroups.map(g => g.srcId + ":" + g.vodId));
  }
  P.idx = i;
  if (P._epState) P._epState.page = null;
  if (P.isLive) recordLive(P.eps[i].url);
  else if (P.vodKey) saveProgress(P.vodKey, i, 0, true, {forceMeta:true});
  P._outroSkippedIdx = -1;
  P.title = P.isLive ? P.eps[i].name : (P.managed?.item?.name || P.title.replace(/ · .*$/, "")) + " · " + P.eps[i].name;
  $("#playerTitle").textContent = P.title;
  renderEpisodes();
  mountSource(P.eps[i].url);
  if (typeof castState !== "undefined" && castState.active && typeof syncCastEpisode === "function") {
    syncCastEpisode();
  }
}
function showPlaybackPanel(panel) {
  const hasList = P.isLive || P.eps.length > 1;
  const info = !P.isLive && (!hasList || panel === "info");
  P.panel = info ? "info" : "episodes";
  $("#playerBelow").dataset.panel = P.panel;
  $("#showEpisodes").hidden = !hasList;
  $("#showEpisodes").textContent = (P.isLive ? "频道" : "选集") + " " + P.eps.length;
  $("#showEpisodes").setAttribute("aria-pressed", String(!info));
  $("#showInfo").hidden = !!P.isLive;
  $("#showInfo").setAttribute("aria-pressed", String(info));
  $("#locatePlaying").hidden = info || P.eps.length < 2;
  if (!info) return;

  const ctx = P.managed;
  const item = ctx?.item || {}, meta = ctx?.info || {};
  const route = ctx?.allGroups?.[ctx.activeGroupIdx]?.name;
  const fields = [item.year,meta.area,item.typeName,meta.lang].filter(Boolean).join(" · ");
  const infoBox = $("#playerInfo");
  infoBox.innerHTML = `<div class="playing-intro">
    ${item.pic ? `<img src="${esc(item.pic)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true">` : ""}
    <div><h2>${esc(item.name || P.title)}</h2>
    ${fields ? `<small>${esc(fields)}</small>` : ""}
    ${route ? `<small class="playing-route">${ico("wave")} ${esc(route)}</small>` : ""}
    ${ctx?.libraryItem ? `<button type="button" class="btn ghost" id="playingShelf">${ico("list")} 加入片单</button>` : ""}
    </div></div>
    ${meta.actor ? `<p class="playing-cast">主演 · ${esc(meta.actor)}</p>` : ""}
    <p>${esc(meta.desc || "片源暂未提供简介")}</p>`;
  if (ctx?.libraryItem) $("#playingShelf").onclick = () => editShelf(ctx.libraryItem);
  infoBox.scrollTop = 0;
}

function locatePlayingEpisode() {
  if (P.eps.length < 2) return;
  if (P._epState) P._epState.page = null;
  P.panel = "episodes";
  renderEpisodes();
  requestAnimationFrame(() => {
    const list = $("#epList");
    const active = list?.querySelector(".ep.active");
    if (!active || !list.clientHeight) return;
    const item = active.getBoundingClientRect();
    list.scrollTop += item.top - list.getBoundingClientRect().top - (list.clientHeight - item.height) / 2;
    list.querySelector(".ep-range-bar .active")?.scrollIntoView({block:"nearest",inline:"center"});
  });
}

$("#showEpisodes").onclick = () => showPlaybackPanel("episodes");
$("#showInfo").onclick = () => showPlaybackPanel("info");
$("#locatePlaying").onclick = locatePlayingEpisode;

function renderEpisodes() {
  const el = $("#epList");
  syncVodToolButtons();
  showPlaybackPanel(P.panel);
  if (!P.isLive && P.eps.length <= 1) { if (el) el.innerHTML = ""; return; }
  renderPagedEpisodes(el, P.eps, P.idx, selectEpisodeIndex, P._epState || (P._epState = { page: null, reversed: false }), false);
  const fsBody = $("#fsEpBody");
  if (fsBody && !$("#fsEpDrawer")?.classList.contains("hidden")) {
    renderPagedEpisodes(fsBody, P.eps, P.idx, (i) => { selectEpisodeIndex(i); openFsEpDrawer(false); }, P._epState, false);
  }
}
function rankRoutes(routes, preferred) {
  const stats = get("vod_route_stats", {});
  const now = Date.now();
  return routes.slice().sort((a,b) => Number(b === preferred) - Number(a === preferred) ||
    NovaLocal.routeHealth(a.srcId, stats, now) - NovaLocal.routeHealth(b.srcId, stats, now));
}

function recordRoute(token, event) {
  const sample = P.sample;
  if (!sample?.id || token !== P.mountToken || token !== sample.token || sample[event]) return;
  sample[event] = true;
  set("vod_route_stats", NovaLocal.nextRouteStats(get("vod_route_stats", {}), sample.id, event, Date.now() - sample.at));
}

// A buffering event alone is not a failure. Only switch when playback really stayed stuck.
function watchBuffering(v) {
  if (P.isLive || !P.managed || P._net.autoSwitch || v.seeking || v.paused) return;
  const token = P.mountToken, position = v.currentTime;
  P._net.autoSwitch = setTimeout(() => {
    if (token !== P.mountToken) return;
    P._net.autoSwitch = null;
    if (!P._net.visible || document.hidden || v.paused || v.ended || v.seeking || v.readyState >= 3 ||
        Math.abs(v.currentTime - position) > .5 || $("#playerLayer").classList.contains("hidden")) return;
    recordRoute(token, "stall");
    if (get("vod_auto_stall", true) && P.managed?.backupGroups?.length) retryManagedPlayback(token, true);
  }, 12000);
}

async function retryManagedPlayback(mountToken, buffered = false) {
  const ctx = P.managed;
  if (!ctx || P.isLive || ctx.retrying || mountToken !== P.mountToken) return false;
  if (!buffered) recordRoute(mountToken, "error");
  if (ctx.attempts >= 3) {
    if (!buffered) tip("自动换线已达上限，请手动选择线路");
    return false;
  }
  ctx.retrying = true;
  const label = P.eps[P.idx]?.name || "";
  const saved = getProgress(P.vodKey);
  const time = $("#video")?.currentTime || (saved?.idx === P.idx ? saved.time : 0);
  const active = () => P.managed === ctx && !$("#playerLayer").classList.contains("hidden") && mountToken === P.mountToken;
  const wantLang = detectVodLangTag(label) || detectVodLangTag(ctx.allGroups?.[ctx.activeGroupIdx]?.name);
  const compatible = group => {
    if (/预告|片段|解说|花絮|trailer/i.test(group.name || "")) return -1;
    const index = matchEpisodeIndex(group.episodes, label, -1);
    const ep = group.episodes?.[index];
    if (!ep?.url || ep.url === P.eps[P.idx]?.url) return -1;
    const lang = detectVodLangTag(ep.name) || detectVodLangTag(group.name);
    return wantLang && lang !== wantLang ? -1 : index;
  };
  try {
    if (ctx.backupGroups?.length) {
      ctx.backupGroups = rankRoutes(ctx.backupGroups);
      while (ctx.backupGroups.length > 0) {
        const nextGrp = ctx.backupGroups.shift();
        const eps = nextGrp.episodes || [];
        const index = compatible(nextGrp);
        if (nextGrp.srcId && nextGrp.vodId) ctx.tried.add(nextGrp.srcId + ":" + nextGrp.vodId);
        if (index < 0) continue;
        ctx.attempts++;
        if (Array.isArray(ctx.allGroups)) {
          const gi = ctx.allGroups.indexOf(nextGrp);
          if (gi >= 0) ctx.activeGroupIdx = gi;
        }
        P.eps = eps;
        P.idx = index;
        if (P.vodKey) saveProgress(P.vodKey, index, time, true, {forceMeta:true});
        const baseTitle = (P.title || "").split(" · ")[0] || ctx.item?.name || "影片";
        P.title = `${baseTitle} · ${eps[index].name}`;
        if ($("#playerTitle")) $("#playerTitle").textContent = P.title;
        renderEpisodes();
        mountSource(eps[index].url, time);
        toast("已自动切换备用线路：" + (nextGrp.name || "备用源"));
        return true;
      }
    }
    if (buffered) return false; // Keep playing while there is no confirmed alternative.
    if (ctx.directResume) {
      tip("上次的播放线路暂不可用，请点「换源」选择其他线路");
      return false;
    }
    const cards = await NovaLocal.searchVodMulti(ctx.item.name, {
      sources: getVodSources(),
      allowAdult: isAdultAllowed(),
      concurrency: getVodConcurrency(),
      timeoutMs: getVodTimeoutMs(),
    });
    for (const card of cards) {
      if (!active()) return false;
      if (!NovaLocal.sameWork(ctx.item, card)) continue;
      for (const rt of rankRoutes(card.routes || [])) {
        if (ctx.attempts >= 3) break;
        const key = rt.srcId + ":" + rt.id;
        if (ctx.tried.has(key)) continue;
        ctx.tried.add(key);
        ctx.attempts++;
        const detail = await NovaLocal.fetchVodDetail(rt.srcId, rt.id, getVodSources(), []).catch(() => null);
        if (!active()) return false;
        if (!detail?.groups?.length || !NovaLocal.sameWork(ctx.item, detail)) continue;
        const group = detail.groups.find(g => compatible(g) >= 0);
        if (!group) continue;
        const eps = group.episodes;
        const index = matchEpisodeIndex(eps, label, -1);
        if (!ctx.allGroups) ctx.allGroups = [];
        ctx.activeGroupIdx = ctx.allGroups.push(group) - 1;
        P.eps = eps;
        P.idx = index;
        if (P.vodKey) saveProgress(P.vodKey, index, time, true, {forceMeta:true});
        renderEpisodes();
        mountSource(eps[index].url, time);
        toast("已自动切换至「" + detail.srcName + "」并保留播放进度");
        return true;
      }
    }
    if (active()) tip("当前影片暂无其他可用备用线路");
    return false;
  } catch {
    return false;
  } finally {
    ctx.retrying = false;
  }
}

function destroyPlayers() {
  P.mountToken = (P.mountToken || 0) + 1;
  P.sample = null;
  P.clearSeek?.();
  P.clearSeek = null;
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
  const targetIdx = matchEpisodeIndex(eps, curEpName, -1);
  if (targetIdx < 0) return toast("该线路没有匹配分集，请返回详情手动选集");
  const v = $("#video");
  const saved = getProgress(P.vodKey);
  const resumeSec = v && isFinite(v.currentTime) && v.currentTime > 0 ? v.currentTime : (saved?.idx === P.idx ? saved.time : 0);

  ctx.activeGroupIdx = groupIdx;
  ctx.attempts = 0;
  ctx.backupGroups = ctx.allGroups.filter(g => g !== grp);
  ctx.tried = new Set(ctx.allGroups.map(g => g.srcId + ":" + g.vodId));
  if (ctx.generation !== undefined) ctx.generation++;
  P.eps = eps;
  P.idx = targetIdx;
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
async function mountSource(url, seekTime = 0, nativeHls = false) {
  url = NovaLocal.webResourceUrl(url);
  destroyPlayers();
  clearVideoSubtitle();
  stopMusicForVideo();
  const mountToken = P.mountToken;
  if (!P.isLive && P.managed) {
    P.sample = {token: mountToken, at: Date.now(), id: P.managed.allGroups?.[P.managed.activeGroupIdx]?.srcId};
  }
  const v = $("#video");
  const skipCfg = (!P.isLive && P.vodKey) ? getSkipCfg(P.vodKey) : null;
  const introTarget = (skipCfg && skipCfg.enabled && skipCfg.intro > 0 && !seekTime) ? skipCfg.intro : 0;
  const finalSeek = introTarget > seekTime ? introTarget : seekTime;
  const isIntroSkip = introTarget > 0 && finalSeek === introTarget;
  if (finalSeek >= 1 && !P.isLive) {
    let seekDone = false;
    const applySeek = () => {
      if (seekDone || mountToken !== P.mountToken) return;
      if (v.duration && finalSeek < (isIntroSkip ? Math.max(0, v.duration - 10) : v.duration)) {
        seekDone = true;
        v.currentTime = finalSeek;
        toast(isIntroSkip ? "已自动跳过片头 (" + fmt(finalSeek) + ")" : ("已续播至 " + fmt(finalSeek)));
      }
    };
    P.clearSeek = () => {
      v.removeEventListener("loadedmetadata", applySeek);
      v.removeEventListener("canplay", applySeek);
    };
    v.addEventListener("loadedmetadata", applySeek, { once: true });
    v.addEventListener("canplay", applySeek, { once: true });
  }
  const isHls = /\.m3u8(\?|$)/i.test(url) || url.includes("/api/live/m3u8");
  const web = !NovaLocal.hasNativeHttp();
  const canPlayHls = isHls && (v.canPlayType("application/vnd.apple.mpegurl") ||
    (web && v.canPlayType("application/x-mpegURL")));
  const isFlv = /\.flv(\?|$)/i.test(url);
  const isMp4 = /\.(mp4|mkv|webm|ts)(\?|$)/i.test(url);
  $("#qualitySel").innerHTML = "<option>自动</option>";
  syncChoices($("#playerLayer"));
  $("#seek").value = "0";
  paintRange($("#seek"), 0, 0);
  paintVideoTime(0,0);
  tip("");
  showPlayerLoading("正在连接视频流…");
  // 播放脚本尚未就绪时，支持 HLS 的浏览器可在用户点击事件内直接起播。
  if (isHls && !nativeHls && !(web && canPlayHls)) await ensureHlsReady();
  if (mountToken !== P.mountToken) return;
  if (isHls && !nativeHls && window.Hls && Hls.isSupported()) {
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
      if (mountToken !== P.mountToken) return;
      tip("");
      showPlayerLoading("正在缓冲首帧…");
      v.play().catch(() => {});
      const lv = P.hls.levels || [];
      $("#qualitySel").innerHTML = "<option value='-1'>自动</option>" + lv.map((l, i) => `<option value="${i}">${Math.round((l.height || l.bitrate / 1000))}P</option>`).join("");
      syncChoices($("#playerLayer"));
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
      if (mountToken !== P.mountToken || !d.fatal) return;
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !softMediaRecovered && P.hls) {
        softMediaRecovered = true;
        P.hls.recoverMediaError();
        return;
      }
      // 系统播放器可直接加载媒体，无需像 hls.js 那样让脚本读取跨域清单和分片。
      if (web && canPlayHls && d.type === Hls.ErrorTypes.NETWORK_ERROR) {
        return mountSource(url, P.isLive ? 0 : v.currentTime || seekTime, true);
      }
      if (!P.isLive && d.type === Hls.ErrorTypes.NETWORK_ERROR && !softNetRetried && P.hls) {
        softNetRetried = true;
        showPlayerLoading("首帧连接较慢，正在重连…");
        setTimeout(() => {
          if (mountToken !== P.mountToken || !P.hls) return;
          if (web && /^manifestLoad/i.test(d.details)) P.hls.loadSource(url);
          else P.hls.startLoad();
        }, 450);
        return;
      }
      if (!P.isLive && canPlayHls) {
        return mountSource(url, v.currentTime || seekTime, true);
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
  } else if (isFlv && window.flvjs && flvjs.isSupported()) {
    P.flv = flvjs.createPlayer({ type: "flv", url, isLive: true });
    P.flv.attachMediaElement(v); P.flv.load(); P.flv.play().catch(() => {});
    tip("");
  } else if (canPlayHls) {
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
    if (P.managed && (P.managed.retrying || await retryManagedPlayback(mountToken))) return;
    if (mountToken !== P.mountToken || P.managed?.directResume) return;
    const kw = (P.title || "").split(" · ")[0].trim();
    tip(
      `<span>当前线路无法播放</span>` +
      (kw ? `<button id="switchSrcBtn" class="btn primary" style="margin-top:10px;padding:6px 14px;font-size:13px">${ico("search")} 检索其他可用片源</button>` : ""),
      true
    );
    const btn = $("#switchSrcBtn");
    if (btn) btn.onclick = () => { closePlayer(); doSearch(kw); };
  };
  v.onplaying = () => {
    if (mountToken !== P.mountToken) return;
    tip("");
    recordRoute(mountToken, "start");
    if (!P.isLive && P.managed?.libraryItem) updateShelfPlayback(P.managed.libraryItem, false);
  };
  v.onloadedmetadata = () => {
    const savedRate = parseFloat(get("vod_rate", "1") || "1") || 1;
    const sel = $("#rateSel");
    if (sel && sel.value !== String(savedRate)) {
      const opt = [...sel.options].find((o) => parseFloat(o.value) === savedRate);
      if (opt) sel.value = opt.value;
    }
    const rate = parseFloat(sel?.value || String(savedRate) || "1") || 1;
    v.playbackRate = P.isLive ? 1 : rate;
    syncChoices($("#playerLayer"));
  };
  v.onended = () => {
    if (mountToken !== P.mountToken) return;
    if (!P.isLive && P.managed?.libraryItem && P.eps.length === 1 && !historyBlocked.has(P.vodKey)
        && !/预告|片段|解说|花絮|trailer/i.test(P.eps[0].name)) {
      const item = P.managed.libraryItem;
      if ((item.section || NovaLocal.classifyVodSection(item.typeName,item.name)) === "movie" || item.type === "movie")
        updateShelfPlayback(item, true);
    }
    if (!P.isLive && P.eps && P.idx + 1 < P.eps.length) {
      const nextEp = P.eps[P.idx + 1];
      selectEpisodeIndex(P.idx + 1);
      toast(`自动连播：${nextEp.name}`);
    }
  };
}
(function restoreSavedVodRate() {
  const savedRate = parseFloat(get("vod_rate", "1") || "1") || 1;
  const sel = $("#rateSel");
  if (sel) {
    const opt = [...sel.options].find((o) => parseFloat(o.value) === savedRate);
    if (opt) sel.value = opt.value;
  }
})();
$("#rateSel").addEventListener("change", (e) => {
  const v = $("#video");
  const r = parseFloat(e.target.value) || 1;
  set("vod_rate", String(r));
  v.playbackRate = r;
  syncVideoMediaSession();
  toast(`已记忆播放倍速：${r}x`);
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

function openMorePlaybackTools() {
  if (P.isLive) return;
  const items = [["快进 1 分钟","btnFwd60"]];
  if (P.vodKey) {
    const active = $("#btnSkipCfg").classList.contains("active");
    items.push(["片头片尾设置" + (active ? " · 已开启" : ""), "btnSkipCfg"]);
  }
  if (P.eps.length > 1) items.push(["下载本集","btnVodDownload"]);
  pickOptions($("#btnPlayerMore"),"更多播放工具",items.map(([label])=>label),-1,
    i => $("#" + items[i][1]).click());
}

function jumpIcon(seconds) {
  const direction = seconds < 0 ? ' transform="translate(32 0) scale(-1 1)"' : "";
  return `<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
    <path${direction} d="M20 2.8 23.5 7 18.8 10M23 7a11.7 11.7 0 1 0 4.4 7" stroke="currentColor" fill="none" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="16" y="21.3" text-anchor="middle" fill="currentColor" font-size="11" font-weight="650">${Math.abs(seconds)}</text></svg>`;
}

function paintVideoTime(seconds, duration) {
  const now = fmt(seconds), total = fmt(duration);
  $("#timeNow").textContent = now;
  $("#timeEnd").textContent = total;
  $("#seek").setAttribute("aria-valuetext", now + " / " + total);
}

$("#btnRewind15").innerHTML = jumpIcon(-15);
$("#btnRewind15").onclick = () => seekByDelta(-15);
$("#btnFwd30 .portrait-fwd").innerHTML = jumpIcon(30);
if ($("#btnFwd60 .portrait-fwd")) $("#btnFwd60 .portrait-fwd").innerHTML = jumpIcon(60);
if ($("#btnPlayerMore")) $("#btnPlayerMore").onclick = openMorePlaybackTools;

function seekByDelta(deltaSec) {
  const v = $("#video");
  if (!v || P.isLive || !isFinite(v.duration) || v.duration <= 0) return;
  const next = Math.max(0, Math.min(Math.max(0, v.duration - 0.5), (v.currentTime || 0) + deltaSec));
  v.currentTime = next;
  paintVideoTime(next,v.duration);
  if (P.vodKey) saveProgress(P.vodKey, P.idx, next, false);
  renderVideoSubtitle(next);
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

function isPortraitVideo() {
  const v = $("#video");
  return !!(v && v.videoHeight > 0 && v.videoWidth > 0 && v.videoHeight > v.videoWidth);
}

function updateFsRotate() {
  const layer = $("#playerLayer");
  if (!layer) return;
  const nativeFs = !!(window.NovaNative && typeof window.NovaNative.setFullscreen === "function");
  if (!layer.classList.contains("is-fs") || nativeFs || layer.classList.contains("fs-portrait") || isPortraitVideo()) {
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
$("#playerFav").onclick = () => {
  if (P.isLive) toggleLiveFavorite(P.eps[P.idx].url);
  else if ($("#btnLike")) $("#btnLike").click();
  else return toast("请从影片详情收藏");
  syncVodToolButtons();
};
$("#btnPlay").onclick = () => { const v = $("#video"); v.paused ? v.play() : v.pause(); showFsControls(true); };
$("#btnFit")?.addEventListener("click", () => {
  $("#playerLayer")?.classList.toggle("fs-cover");
  syncFitButton();
  showFsControls(true);
});
function syncFsButtons(isFs) {
  const b = $("#btnFs");
  if (b) {
    b.innerHTML = `${ico("fullscreen")}<span>${isFs ? "退出" : "全屏"}</span>`;
    b.setAttribute("aria-label", isFs ? "退出全屏" : "全屏播放");
  }
}
async function setPlayerFullscreen(enter) {
  const layer = $("#playerLayer"), v = $("#video");
  if (!layer) return;
  syncFsButtons(!!enter);
  if (enter) {
    const portrait = isPortraitVideo();
    layer.classList.add("is-fs");
    layer.classList.toggle("fs-portrait", portrait);
    if (portrait) layer.classList.remove("fs-rotate");
    syncFitButton();
    showFsControls(true);
    if (window.NovaNative && typeof window.NovaNative.setFullscreen === "function") {
      if (portrait) {
        if (typeof window.NovaNative.setFullscreenPortrait === "function") {
          try { window.NovaNative.setFullscreenPortrait(true); } catch {}
        }
        return;
      }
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
      if (portrait) {
        await screen.orientation?.lock?.("portrait").catch(() => {});
      } else {
        await screen.orientation?.lock?.("landscape").catch(() => {});
        setTimeout(updateFsRotate, 220);
      }
      return;
    }
    if (v && v.webkitEnterFullscreen) {
      try { v.webkitEnterFullscreen(); return; } catch {}
    }
    if (!portrait) setTimeout(updateFsRotate, 120);
  } else {
    layer.classList.remove("is-fs", "fs-portrait", "fs-ui-hide", "fs-rotate", "fs-cover");
    if (typeof openFsEpDrawer === "function") openFsEpDrawer(false);
    if (_fsUiTimer) { clearTimeout(_fsUiTimer); _fsUiTimer = null; }
    syncFitButton();
    if (window.NovaNative && typeof window.NovaNative.setFullscreenPortrait === "function") {
      try { window.NovaNative.setFullscreenPortrait(false); } catch {}
    }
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
      $("#playerLayer")?.classList.remove("is-fs", "fs-portrait", "fs-ui-hide", "fs-rotate", "fs-cover");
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
$("#btnSubtitle")?.addEventListener("click", openSubtitleModal);

/* ============ 11.5 播放器字幕引擎（支持本地 SRT/VTT/ASS 与在线匹配、时间轴微调） ============ */
const subState = {
  cues: [],
  name: "",
  offsetSec: 0,
  size: "md",
  enabled: false,
};

function parseSubTimestamp(raw) {
  const s = String(raw || "").trim().replace(",", ".");
  const parts = s.split(":");
  if (parts.length === 3) {
    return (Number(parts[0]) || 0) * 3600 + (Number(parts[1]) || 0) * 60 + (Number(parts[2]) || 0);
  }
  if (parts.length === 2) {
    return (Number(parts[0]) || 0) * 60 + (Number(parts[1]) || 0);
  }
  return NaN;
}

function parseSubtitleText(rawText) {
  const text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) return [];
  const cues = [];
  if (/^\s*\[Script Info\]/im.test(text) || /^Dialogue:/m.test(text)) {
    for (const line of text.split("\n")) {
      if (!/^Dialogue:/i.test(line)) continue;
      const cols = line.split(",");
      if (cols.length < 10) continue;
      const start = parseSubTimestamp(cols[1]);
      const end = parseSubTimestamp(cols[2]);
      const body = cols.slice(9).join(",").replace(/\{[^}]*\}/g, "").replace(/\\N|\\n/gi, "\n").trim();
      if (isFinite(start) && isFinite(end) && end > start && body) cues.push({ start, end, text: body });
    }
    return cues.sort((a, b) => a.start - b.start);
  }
  const blocks = text.replace(/^WEBVTT[^\n]*\n+/i, "").split(/\n{2,}/);
  for (const blk of blocks) {
    const lines = blk.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx < 0) continue;
    const [a, b] = lines[timeIdx].split("-->").map((x) => x.trim().split(/\s+/)[0]);
    const start = parseSubTimestamp(a);
    const end = parseSubTimestamp(b);
    const body = lines.slice(timeIdx + 1).join("\n").replace(/<[^>]+>/g, "").trim();
    if (isFinite(start) && isFinite(end) && end > start && body) cues.push({ start, end, text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

function clearVideoSubtitle() {
  subState.cues = [];
  subState.name = "";
  subState.offsetSec = 0;
  subState.enabled = false;
  const ov = $("#playerSubOverlay");
  if (ov) {
    ov.classList.add("hidden");
    ov.textContent = "";
  }
  $("#btnSubtitle")?.classList.remove("active");
}

function renderVideoSubtitle(curSec) {
  const ov = $("#playerSubOverlay");
  if (!ov) return;
  if (!subState.enabled || !subState.cues.length || P.isLive) {
    ov.classList.add("hidden");
    ov.textContent = "";
    return;
  }
  const t = Number(curSec) - subState.offsetSec;
  let matched = "";
  for (const c of subState.cues) {
    if (t >= c.start && t <= c.end) {
      matched = matched ? matched + "\n" + c.text : c.text;
    } else if (c.start > t) {
      break;
    }
  }
  ov.classList.toggle("sub-sm", subState.size === "sm");
  ov.classList.toggle("sub-lg", subState.size === "lg");
  if (matched) {
    ov.textContent = matched;
    ov.classList.remove("hidden");
  } else {
    ov.classList.add("hidden");
    ov.textContent = "";
  }
}

function applySubtitleContent(name, rawText) {
  const cues = parseSubtitleText(rawText);
  if (!cues.length) {
    toast("未识别到有效字幕时间轴（支持 .srt / .vtt / .ass）");
    return false;
  }
  subState.cues = cues;
  subState.name = name || "已加载字幕";
  subState.offsetSec = 0;
  subState.enabled = true;
  $("#btnSubtitle")?.classList.add("active");
  renderVideoSubtitle($("#video")?.currentTime || 0);
  toast(`已挂载字幕：${subState.name}（${cues.length} 条）`);
  return true;
}

function decodeSubtitleBytes(buf) {
  const bytes = new Uint8Array(buf);
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // 若出现大量替换字符且环境支持 GB18030，则自动按中文编码回退
  if ((utf8.match(/\uFFFD/g) || []).length > 4) {
    try {
      return new TextDecoder("gb18030", { fatal: false }).decode(bytes);
    } catch {}
  }
  return utf8;
}

const _subPending = new Map();
window.__nhSubtitleResult = (reqId, res) => {
  const cb = _subPending.get(reqId);
  if (cb) {
    _subPending.delete(reqId);
    cb(res);
  }
};

function nativeFetchSubtitle(url) {
  return new Promise((resolve, reject) => {
    if (!window.NovaNative || typeof window.NovaNative.fetchSubtitle !== "function") {
      return reject(new Error("当前环境不支持内置字幕解压"));
    }
    const reqId = "sub_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
    const timer = setTimeout(() => {
      if (_subPending.delete(reqId)) reject(new Error("字幕拉取超时"));
    }, 15000);
    _subPending.set(reqId, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
    window.NovaNative.fetchSubtitle(reqId, url);
  });
}

async function searchOnlineSubtitles(query) {
  const q = String(query || "").trim();
  if (!q) return [];
  try {
    const searchUrl = `https://assrt.net/sub/?searchword=${encodeURIComponent(q)}`;
    const opts = window.NovaNative
      ? {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "Referer": "https://assrt.net/",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9",
          },
          timeoutMs: 9000,
        }
      : { timeoutMs: 9000 };
    const htmlText = await NovaLocal.fetchText(searchUrl, opts);
    const items = [];
    const seen = new Set();
    const re = /<a([^>]+)href="(\/xml\/sub\/\d+\/\d+\.xml(?:\?[^"]*)?)"([^>]*)>([\s\S]*?)<\/a>/gi;
    const normQ = q.toLowerCase().replace(/[\s·\-_:：,，.。!！?？()（）【】[\]]+/g, "");
    let m;
    while ((m = re.exec(htmlText)) !== null) {
      const attrs = m[1] + " " + m[3];
      const href = m[2];
      // 过滤掉页面底部的无关推荐（class="sug-item" 或 utm_source=rlt_suggestion）
      if (/sug-item/i.test(attrs) || /rlt_suggestion/i.test(href)) continue;
      const title = m[4]
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;|&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\s+/g, " ")
        .trim();
      const cleanHref = href.split("?")[0];
      if (!cleanHref || !title || seen.has(cleanHref)) continue;
      // 若搜索词>=2字，校验标题至少命中搜索词的连续2字或完整词，防止无关结果混入
      const normTitle = title.toLowerCase().replace(/[\s·\-_:：,，.。!！?？()（）【】[\]]+/g, "");
      if (normQ.length >= 2) {
        let hit = normTitle.includes(normQ);
        if (!hit) {
          for (let i = 0; i <= normQ.length - 2; i++) {
            if (normTitle.includes(normQ.slice(i, i + 2))) { hit = true; break; }
          }
        }
        if (!hit) continue;
      }
      seen.add(cleanHref);
      items.push({ title, url: `https://assrt.net${cleanHref}`, lang: "中字", ext: "SRT/ASS" });
      if (items.length >= 15) break;
    }
    return items;
  } catch {
    return [];
  }
}

async function openSubtitleModal() {
  if (P.isLive) return toast("直播暂不支持外挂字幕");
  const cleanQuery = String(P.title || "").split(" · ")[0].trim();
  const task = modal("字幕匹配与设置", `
    <div style="text-align:left">
      <div class="sub-ctrl-bar">
        <span style="font-size:12px;color:var(--text-2);flex:1;min-width:120px">${subState.enabled ? `当前：${esc(subState.name)}（偏移 ${subState.offsetSec >= 0 ? "+" : ""}${subState.offsetSec.toFixed(1)}s）` : "尚未挂载字幕"}</span>
        ${subState.enabled ? `<button type="button" class="cast-mini-btn" id="subMinus">-0.5s</button>
        <button type="button" class="cast-mini-btn" id="subPlus">+0.5s</button>
        <button type="button" class="cast-mini-btn" id="subSizeBtn">字号:${subState.size === "sm" ? "小" : subState.size === "lg" ? "大" : "中"}</button>
        <button type="button" class="cast-mini-btn danger" id="subClearBtn">关闭</button>` : ""}
      </div>
      <div style="display:flex;gap:6px;margin-bottom:10px">
        <input id="subSearchInput" type="text" value="${esc(cleanQuery)}" placeholder="输入片名搜索在线字幕" style="flex:1;min-width:0">
        <button type="button" class="btn primary" id="subSearchBtn" style="padding:8px 12px;font-size:12.5px">搜索</button>
        <label class="btn ghost" style="padding:8px 12px;font-size:12.5px;cursor:pointer">本地导入<input id="subFileInput" type="file" accept=".srt,.vtt,.ass,.ssa,.txt" hidden></label>
      </div>
      <div id="subSearchList" class="sub-list"><div class="hint" style="padding:8px 0">点击「搜索」在线匹配字幕，或直接「本地导入」.srt / .vtt / .ass 文件</div></div>
    </div>`);

  setTimeout(() => {
    const refreshStatus = () => {
      const bar = $("#modalBody .sub-ctrl-bar span");
      if (bar) bar.textContent = subState.enabled ? `当前：${subState.name}（偏移 ${subState.offsetSec >= 0 ? "+" : ""}${subState.offsetSec.toFixed(1)}s）` : "尚未挂载字幕";
    };
    $("#subMinus")?.addEventListener("click", () => { subState.offsetSec = Math.round((subState.offsetSec - 0.5) * 10) / 10; refreshStatus(); renderVideoSubtitle($("#video")?.currentTime || 0); });
    $("#subPlus")?.addEventListener("click", () => { subState.offsetSec = Math.round((subState.offsetSec + 0.5) * 10) / 10; refreshStatus(); renderVideoSubtitle($("#video")?.currentTime || 0); });
    $("#subSizeBtn")?.addEventListener("click", (e) => {
      subState.size = subState.size === "md" ? "lg" : subState.size === "lg" ? "sm" : "md";
      e.target.textContent = "字号:" + (subState.size === "sm" ? "小" : subState.size === "lg" ? "大" : "中");
      renderVideoSubtitle($("#video")?.currentTime || 0);
    });
    $("#subClearBtn")?.addEventListener("click", () => { clearVideoSubtitle(); $("#modalCancel")?.click(); });
    $("#subFileInput")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      if (applySubtitleContent(file.name, decodeSubtitleBytes(buf))) {
        $("#modalCancel")?.click();
      }
    });
    const runSearch = async () => {
      const box = $("#subSearchList");
      const q = $("#subSearchInput")?.value.trim();
      if (!q || !box) return;
      box.innerHTML = `<div class="hint" style="padding:8px 0">正在全网匹配《${esc(q)}》字幕…</div>`;
      const items = await searchOnlineSubtitles(q);
      if (!items.length) {
        box.innerHTML = `<div class="hint" style="padding:8px 0">未匹配到在线字幕（当前接口不可用或暂无结果），建议使用右侧「本地导入」挂载 .srt/.vtt/.ass 字幕。</div>`;
        return;
      }
      box.innerHTML = items.map((it, idx) => `<button type="button" class="sub-row" data-sub-idx="${idx}">
        <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.title)}</span>
        <small>${esc([it.lang, it.ext].filter(Boolean).join(" · ") || "挂载")}</small>
      </button>`).join("");
      box.querySelectorAll("[data-sub-idx]").forEach((btn) => {
        btn.onclick = async () => {
          const it = items[+btn.dataset.subIdx];
          if (!it?.url) return;
          btn.disabled = true;
          try {
            let res;
            if (window.NovaNative && typeof window.NovaNative.fetchSubtitle === "function") {
              res = await nativeFetchSubtitle(it.url);
            } else {
              const rawText = await NovaLocal.fetchText(it.url, { timeoutMs: 8000 });
              res = { ok: true, name: it.title, content: rawText };
            }
            if (res?.ok && res.content && applySubtitleContent(res.name || it.title, res.content)) {
              $("#modalCancel")?.click();
            } else {
              toast(res?.error || "字幕下载解析失败");
            }
          } catch (err) {
            toast(err?.message || "字幕下载失败");
          } finally {
            btn.disabled = false;
          }
        };
      });
    };
    $("#subSearchBtn")?.addEventListener("click", runSearch);
    if (cleanQuery && window.NovaNative && typeof window.NovaNative.fetchSubtitle === "function") {
      runSearch();
    }
  }, 0);
  await task;
}


/* ============ 12. 纯本地投屏（局域网 DLNA + 系统无线投屏 + 外部播放器 + AirPlay） ============ */
const castState = {
  active: false,
  mode: "",
  targetName: "",
  udn: "",
  paused: false,
  positionSec: 0,
  updatedAt: 0,
  pendingSeekSec: 0,
  devices: [],
  scanning: false,
};

function getEstimatedCastSec() {
  if (!castState.active) return 0;
  const base = Math.max(0, Number(castState.positionSec) || 0);
  if (castState.paused || !castState.updatedAt) return base;
  return base + Math.max(0, Math.floor((Date.now() - castState.updatedAt) / 1000));
}

function setCastPosition(sec) {
  castState.positionSec = Math.max(0, Math.floor(Number(sec) || 0));
  castState.updatedAt = Date.now();
}

function getCurrentCastRawUrl() {
  const ep = (P.eps && P.eps[P.idx]) || null;
  if (ep && ep.url && /^https?:\/\//i.test(ep.url)) return ep.url;
  const v = $("#video");
  const src = v?.currentSrc || v?.src || "";
  return /^https?:\/\//i.test(src) ? src : "";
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
    setCastPosition(getEstimatedCastSec());
    const nextAction = castState.paused ? "play" : "pause";
    window.NovaNative?.controlDlna?.(nextAction, "");
    castState.paused = !castState.paused;
    castState.updatedAt = Date.now();
    renderCastBar();
    return;
  }
  if (act === "rew" || act === "fwd") {
    const delta = act === "rew" ? -30 : 30;
    const v = $("#video");
    let baseSec = Math.max(0, getEstimatedCastSec() + delta);
    if (v && isFinite(v.duration) && v.duration > 0) {
      baseSec = Math.min(Math.max(0, Math.floor(v.duration - 1)), baseSec);
    }
    setCastPosition(baseSec);
    if (v && isFinite(v.duration) && v.duration > 0) {
      v.currentTime = baseSec;
      paintVideoTime(baseSec, v.duration);
    }
    if (P.vodKey) saveProgress(P.vodKey, P.idx, baseSec, false);
    window.NovaNative?.controlDlna?.("seek", String(baseSec));
    toast(`已发送跳转指令（${fmt(baseSec)}）`);
  }
}

async function syncCastEpisode() {
  if (!castState.active || !castState.udn) return;
  const rawUrl = getCurrentCastRawUrl();
  if (!rawUrl) return;
  castState.paused = false;
  castState.pendingSeekSec = 0;
  setCastPosition(0);
  renderCastBar();
  const castTitle = P.title || "NovaHub 视频";
  if (typeof window.NovaNative?.castDlnaAt === "function") {
    window.NovaNative.castDlnaAt(castState.udn, rawUrl, castTitle, 0);
  } else {
    window.NovaNative?.castDlna?.(castState.udn, rawUrl, castTitle);
  }
}

async function stopActiveCast(silent = false) {
  castState.active = false;
  castState.mode = "";
  castState.paused = false;
  castState.pendingSeekSec = 0;
  setCastPosition(0);
  renderCastBar();
  try { window.NovaNative?.controlDlna?.("stop", ""); } catch {}
  if (!silent) toast("已退出投屏");
}

async function startDlnaCast(udn, name) {
  const rawUrl = getCurrentCastRawUrl();
  if (!rawUrl) return toast("当前线路无有效视频地址");
  const v = $("#video");
  const resumeSec = (!P.isLive && v && isFinite(v.currentTime) && v.currentTime > 3) ? Math.floor(v.currentTime) : 0;
  try { v?.pause(); } catch {}
  const hasNativeTimedCast = typeof window.NovaNative?.castDlnaAt === "function";
  castState.active = true;
  castState.mode = "dlna";
  castState.udn = udn;
  castState.targetName = name || "DLNA 电视";
  castState.paused = false;
  castState.pendingSeekSec = hasNativeTimedCast ? 0 : resumeSec;
  setCastPosition(resumeSec);
  renderCastBar();
  const castTitle = P.title || "NovaHub 视频";
  if (hasNativeTimedCast) {
    window.NovaNative.castDlnaAt(udn, rawUrl, castTitle, resumeSec);
  } else {
    window.NovaNative?.castDlna?.(udn, rawUrl, castTitle);
  }
  toast(`正在推送至 ${castState.targetName}…`);
}

function closeCastModal() {
  if ($("#modalCancel")?.onclick) {
    $("#modalCancel").onclick();
  } else {
    $("#modal")?.classList.add("hidden");
    if ($("#modalOk")) $("#modalOk").onclick = null;
    if ($("#modalCancel")) $("#modalCancel").onclick = null;
  }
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
  if (res.ok && res.action === "cast" && castState.active && castState.pendingSeekSec > 3) {
    const target = castState.pendingSeekSec;
    castState.pendingSeekSec = 0;
    setTimeout(() => {
      if (castState.active) {
        window.NovaNative?.controlDlna?.("seek", String(target));
      }
    }, 1800);
  }
  if (!res.ok && res.action === "cast") {
    castState.active = false;
    castState.pendingSeekSec = 0;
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
  v.addEventListener("play", () => {
    stopMusicForVideo();
    syncVideoMediaSession();
    showGestureToast("");
    showFsControls(true);
  });
  v.addEventListener("playing", () => { hidePlayerLoading(); tip(""); });
  v.addEventListener("canplay", () => { if (!v.paused && v.readyState >= 3) hidePlayerLoading(); });
  v.addEventListener("waiting", () => {
    if (!$("#playerLayer")?.classList.contains("hidden") && (v.currentSrc || P.hls || P.flv)) {
      showPlayerLoading("视频缓冲中…");
      watchBuffering(v);
    }
  });
  v.addEventListener("stalled", () => {
    if (!$("#playerLayer")?.classList.contains("hidden") && !v.paused && (v.currentSrc || P.hls || P.flv)) {
      showPlayerLoading("网络较慢，正在缓冲…");
      watchBuffering(v);
    }
  });
  v.addEventListener("seeking", () => {
    if (!$("#playerLayer")?.classList.contains("hidden") && (v.currentSrc || P.hls || P.flv)) {
      showPlayerLoading("正在定位缓冲…");
    }
  });
  v.addEventListener("seeked", () => {
    renderVideoSubtitle(v.currentTime);
    if (!P.isLive && P.vodKey && Number.isFinite(v.currentTime) && v.readyState >= 1) {
      saveProgress(P.vodKey, P.idx, v.currentTime, true, {forceMeta:v.currentTime < 1});
    }
    syncVideoMediaSession();
    if (!v.paused && v.readyState >= 3) hidePlayerLoading();
  });
  v.addEventListener("timeupdate", () => {
    renderVideoSubtitle(v.currentTime);
  });
  v.addEventListener("pause", () => {
    hidePlayerLoading();
    syncVideoMediaSession();
    showFsControls(false);
    const cur = isFinite(v.currentTime) ? fmt(v.currentTime) : "00:00";
    const total = isFinite(v.duration) && v.duration > 0 ? fmt(v.duration) : "";
    showGestureToast(!P.isLive && total ? `已暂停 · ${cur} / ${total}` : "已暂停");
    if (P.vodKey && !P.isLive && v.currentTime >= 1) saveProgress(P.vodKey, P.idx, v.currentTime, true);
  });
  v.addEventListener("ended", hidePlayerLoading);
  v.addEventListener("loadedmetadata", syncVideoMediaSession);
})();
$("#seek").addEventListener("input", (e) => {
  const v = $("#video");
  if (!v.duration || P.isLive) return;
  v.currentTime = (e.target.value / 1000) * v.duration;
  paintVideoTime(v.currentTime,v.duration);
  paintRange(e.target, e.target.value / 10, getBufferedPct(v));
});
function flushPlaybackPosition() {
  const video = $("#video");
  if (!P.isLive && P.vodKey && video.currentTime >= 1 && !$("#playerLayer").classList.contains("hidden")) {
    saveProgress(P.vodKey, P.idx, video.currentTime, true);
  }
}
document.addEventListener("visibilitychange", () => { if (document.hidden) flushPlaybackPosition(); });
window.addEventListener("pagehide", flushPlaybackPosition);
let _lastPaused = null;
let _lastProgressTick = 0;
setInterval(() => {
  const v = $("#video");
  if (!v) return;
  if (_lastPaused !== v.paused) {
    _lastPaused = v.paused;
    $("#btnPlay").innerHTML = ico(v.paused ? "play" : "pause");
    $("#btnPlay").setAttribute("aria-label",v.paused ? "播放" : "暂停");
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
  paintVideoTime(v.currentTime,v.duration);
  if (P.vodKey && !v.paused && v.currentTime >= 1 && Date.now() - _lastProgressTick >= 5000) {
    _lastProgressTick = Date.now();
    saveProgress(P.vodKey, P.idx, v.currentTime);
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
      showFsControls(true);
    } else {
      v.pause();
      showFsControls(false);
    }
  };

  const doubleTap = () => togglePlayPause();
  box.addEventListener("contextmenu", (e) => e.preventDefault());
  box.addEventListener("dblclick", (e) => {
    if (e.target.closest("button, #fsEpDrawer")) return;
    if (_ignoreNextDblClick) { _ignoreNextDblClick = false; return; }
    if (_clickTimer) { clearTimeout(_clickTimer); _clickTimer = null; }
    doubleTap(e);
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
      doubleTap(e);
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
const LIVE_CATS = ["全部", "央视纪录", "地方卫视", "新闻资讯", "电影文旅", "少儿自然", "人文科教", "自然探索", "自定义"];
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
  {"name": "西藏藏语", "cat": "地方卫视", "url": "https://live.vtibet.cn/live/ZYWS20261016.stream.m3u8"},
  {"name": "宜昌三峡综合", "cat": "地方卫视", "url": "https://liveplay.ycrmt.cn/sxgd/zhpd.m3u8"},
  {"name": "宜昌旅游生活", "cat": "电影文旅", "url": "https://liveplay.ycrmt.cn/sxgd/lysh.m3u8"},
  {"name": "人间卫视", "cat": "地方卫视", "url": "https://5ddce30eb4b55.streamlock.net/bltvhd/bltv1/playlist.m3u8"},
  {"name": "国际卫视 31.8", "cat": "地方卫视", "url": "https://h5cul1yar48um3t.wcetv.com/hls/wcetv318.m3u8"},
  {"name": "CCTV-4 美洲", "cat": "央视纪录", "url": "https://cdnbarinas.tvzamora.com/cctv/index.m3u8"},
  {"name": "中国现场 · 西语", "cat": "央视纪录", "url": "https://fastlive.cctvplus.com/out/v1/e5288609a5e946c2882c797ef969b826/index.m3u8"},
  {"name": "魅力中国 · 法语", "cat": "央视纪录", "url": "https://fastlive.cctvplus.com/out/v1/a0730029752d4af7b1e5cc03d4e9c361/index.m3u8"},
  {"name": "近看中国", "cat": "央视纪录", "url": "https://fastlive.cctvplus.com/out/v1/8b4721e0e55f41c0b6dc1f62a79f4a2d/index.m3u8"},
  {"name": "广东美洲台", "cat": "地方卫视", "url": "https://h5cul1yar48um3t.wcetv.com/hls/gdtv.m3u8"},
  {"name": "原住民族电视台", "cat": "地方卫视", "url": "https://streamipcfapp.akamaized.net/live/_definst_/live_720/key_b1500.m3u8"},
  {"name": "WXTV", "cat": "新闻资讯", "url": "https://mobile.ccdntech.com/transcoder/_definst_/vod164_Live/live/chunklist_w1177047531.m3u8"},
  {"name": "BBC Earth 美国", "cat": "自然探索", "url": "https://amg00793-amg00793c6-vizio-us-2670.playouts.now.amagi.tv/playlist/amg00793-bbcstudios-bbcearthaall-vizious/playlist.m3u8"},
  {"name": "CGTN 纪录", "cat": "央视纪录", "url": "https://amg00405-rakutentv-cgtndocumentary-rakuten-0ql8j.amagi.tv/master.m3u8"},
  {"name": "History Hit 历史", "cat": "人文科教", "url": "https://lds-timeline-rakuten.amagi.tv/playlist.m3u8"},
  {"name": "INWILD 野生世界", "cat": "自然探索", "url": "https://amg00861-terninternation-inwild-samsunguk-w5wic.amagi.tv/playlist/amg00861-terninternation-inwild-samsunguk/playlist.m3u8"},
  {"name": "NatureTime 澳大利亚", "cat": "自然探索", "url": "https://amg00090-blueantllc-lovenature-au-samsungau-wggcn.amagi.tv/playlist/amg00090-blueantllc-lovenature-au-samsungau/playlist.m3u8"},
  {"name": "Terra Mater 野生自然", "cat": "自然探索", "url": "https://53ff3982.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/UmxheHhUVi1ldV9UZXJyYU1hdGVyV2lsZF9ITFM/playlist.m3u8"},
  {"name": "WildEarth 野外直播", "cat": "自然探索", "url": "https://dqga3jatxofgx.cloudfront.net/WildEarth.m3u8"},
  {"name": "经典艺术展映", "cat": "人文科教", "url": "https://classicarts.akamaized.net/hls/live/1024257/CAS/master.m3u8"},
  {"name": "English Club 英语", "cat": "人文科教", "url": "https://dash2.antik.sk/live/test_ectv_hd_1200/playlist.m3u8"},
  {"name": "PBS KQED", "cat": "人文科教", "url": "https://kqeddt2.lls.pbs.org/kqeddt2-hls.m3u8"},
  {"name": "PBS KVIE", "cat": "人文科教", "url": "https://kviedt2.lls.pbs.org/kviedt2-hls.m3u8"},
  {"name": "PBS WEDQ", "cat": "人文科教", "url": "https://wedqdt4.lls.pbs.org/wedqdt4-hls.m3u8"},
  {"name": "PBS Kids", "cat": "少儿自然", "url": "https://livestream.pbskids.org/out/v1/14507d931bbe48a69287e4850e53443c/est.m3u8"},
  {"name": "Antenna 动画", "cat": "少儿自然", "url": "https://live.antenna-tv.com/multfilmy/index.m3u8"},
];
const CH_VER = "20261214-v320";
const DEAD_LIVE_PATTERNS = ["live.example.com", "ivi.bupt.edu.cn", "ali-m-l.cztv.com/channels/lantian/channel10/1080p.m3u8"];
function mergeLiveChannels(rawList) {
  const customCh = (Array.isArray(rawList) ? rawList : []).filter(
    (c) => c && c.url && !DEAD_LIVE_PATTERNS.some((bad) => String(c.url).includes(bad))
  );
  const seen = new Set(DEFAULT_CHANNELS.map((c) => c.url));
  return DEFAULT_CHANNELS.concat(customCh.filter((c) => /^https?:\/\//i.test(c.url) && !seen.has(c.url) && seen.add(c.url)).map((c) => ({ ...c, cat: c.cat || "自定义" })));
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

function liveFavorite(url) {
  return get("live_favs", []).includes(url);
}
function toggleLiveFavorite(url) {
  const list = get("live_favs", []);
  const added = !list.includes(url);
  set("live_favs", added ? [url, ...list] : list.filter(item => item !== url));
  toast(added ? "频道已收藏" : "已取消频道收藏");
  return added;
}
function recordLive(url) {
  if (url) set("live_recent", [url, ...get("live_recent", []).filter(u => u !== url)].slice(0, 12));
}
let liveFilter = "";
function renderLive() {
  const byUrl = new Map(channels.map(c => [c.url, c]));
  const groups = new Map([
    ["全部",channels], ["收藏",get("live_favs",[]).map(u => byUrl.get(u)).filter(Boolean)],
    ["最近",get("live_recent",[]).map(u => byUrl.get(u)).filter(Boolean)]
  ]);
  for (const cat of LIVE_CATS.slice(1)) {
    const matches = channels.filter(c => (c.cat || "自定义") === cat);
    if (matches.length) groups.set(cat, matches);
  }
  if (!groups.has(curLiveCat)) curLiveCat = "全部";
  $("#view").innerHTML = `
    <div class="live-heading"><h1>电视直播</h1><button class="btn ghost" id="addCh">${ico("plus")} 添加频道</button></div>
    <label class="channel-filter">${ico("search")}<input type="search" autocomplete="off" placeholder="搜索频道、分类或台号" aria-label="搜索频道" id="liveQuery" value="${esc(liveFilter)}"></label>
    <div class="live-cat-bar" id="liveCatBar" aria-label="频道分组"></div>
    <div class="channel-list" id="chGrid"></div>`;
  const bar = $("#liveCatBar"), host = $("#chGrid");
  const paint = () => {
    const q = liveFilter.toLowerCase().trim();
    const shown = groups.get(curLiveCat).filter(c => !q || (c.name + " " + c.cat + " " + String(channels.indexOf(c)+1).padStart(2,"0")).toLowerCase().includes(q));
    bar.innerHTML = Array.from(groups, ([name,list]) => `<button type="button" class="m-chip ${name === curLiveCat ? "active" : ""}" data-lcat="${esc(name)}" aria-pressed="${name === curLiveCat}">${esc(name)} <small>${list.length}</small></button>`).join("");
    bar.querySelectorAll("[data-lcat]").forEach(b => b.onclick = () => {
      curLiveCat = b.dataset.lcat;
      paint();
      bar.querySelector(".active")?.scrollIntoView?.({block:"nearest",inline:"nearest"});
    });
    host.innerHTML = shown.map((c,i) => {
      const fav = liveFavorite(c.url);
      return `<div class="channel-item">
        <button class="channel-tune" data-tune="${i}" type="button">
          <span class="channel-no">${String(channels.indexOf(c)+1).padStart(2,"0")}</span>
          <span class="channel-label"><b>${esc(c.name)}</b><small>${esc(c.cat || "自定义")}</small></span>
          ${ico("play")}
        </button>
        <button class="channel-like" type="button" aria-pressed="${fav}" aria-label="${fav ? "取消收藏" : "收藏"}${esc(c.name)}" data-favorite="${i}">${ico(fav ? "heartFill" : "heart")}</button>
      </div>`;
    }).join("") || `<div class="empty">${q ? "没有匹配的频道，试试其他关键词" : curLiveCat === "收藏" ? "点频道右边的爱心，收藏常看的台" : "看过的频道会出现在这里"}</div>`;
    host.querySelectorAll("[data-tune]").forEach(b => b.onclick = () => {
      const idx = +b.dataset.tune, c = shown[idx];
      play(c.name, c.url, shown.map(x => ({name:x.name,url:x.url})),idx,"",0,true);
    });
    host.querySelectorAll("[data-favorite]").forEach(b => b.onclick = () => {
      toggleLiveFavorite(shown[+b.dataset.favorite].url);
      groups.set("收藏",get("live_favs",[]).map(u => byUrl.get(u)).filter(Boolean));
      paint();
    });
  };
  $("#liveQuery").oninput = e => { liveFilter = e.target.value; paint(); };
  paint();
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
    const preParsedJson = (text.startsWith("{") && text.endsWith("}")) ? NovaImporter.parseLooseJson(text) : null;
    if (isNovaBackupPayload(preParsedJson)) {
      if (!(await confirmRestore(preParsedJson))) return false;
      toast("识别为星隅完整备份文件，已成功恢复全部资料！", 2800);
      if (routes[currentRoute]) routes[currentRoute]();
      return true;
    }

    const parsed = await NovaImporter.parseAny(text, {
      fetchText: (u, o) => NovaLocal.fetchText(u, o),
      autoFollowRepos: 3,
    });

    if (parsed.kind === "empty") {
      const maybeObj = preParsedJson || NovaImporter.parseLooseJson(text);
      if (isNovaBackupPayload(maybeObj)) {
        if (!(await confirmRestore(maybeObj))) return false;
        toast("识别为星隅完整备份文件，已成功恢复全部资料！", 2800);
        if (routes[currentRoute]) routes[currentRoute]();
        return true;
      }
      toast("未识别到支持的备份文件、片源、音乐源、直播源或歌单链接", 2600);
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
  const native = NovaLocal.hasNativeHttp();
  toast(`正在并发测速 ${cur.length} 个影视片源…`, 5000);
  const res = await NovaImporter.probeVodSources(
    cur,
    (u, o) => NovaLocal.fetchText(u, {...o, vod:true}),
    {
      concurrency: 8,
      timeoutMs: 7500,
      autoDisableDead: native,
      onProgress: (done, total) => {
        if (done % 6 === 0 || done === total) {
          toast(`片源测速体检中 (${done}/${total})…`, 1400);
        }
      },
    }
  );
  let nextList = res.list;
  if (removeDead && res.aliveCount > 0) {
    nextList = nextList.filter((s) => s.alive !== false);
  }
  saveVodSources(nextList);
  updateTopbar();
  if (!native) {
    const cleaned = removeDead ? `，已清理 ${cur.length - nextList.length} 个无效源` : "，未自动停用片源";
    toast(`网页可读 ${res.aliveCount} 个，无法确认 ${res.unknownCount} 个${cleaned}`, 3000);
    return;
  }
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
        粘贴 <strong>TVBox 单仓/多仓链接或 JSON</strong>、<strong>采集接口链接</strong>、<strong>M3U/TXT 直播源</strong>、<strong>Meting 音乐源</strong> 或 <strong>网易云/QQ 歌单分享口令</strong>，自动识别格式并为影视源测速。
      </div>
      <textarea id="smartImportInput" class="pl-import-area" style="min-height:108px" placeholder="在此粘贴任意片源链接、JSON 文本、Meting 音乐接口或歌单分享口令…"></textarea>
      <div class="importer-quick-grid">
        <button type="button" class="btn ghost" id="btnPickImportFile">${ico("folder")} 选手机本地文件</button>
        <button type="button" class="btn ghost" id="btnReadClipImport">${ico("bolt")} 读剪贴板直接导</button>
        <button type="button" class="btn ghost" id="btnSyncCuratedSrc">${ico("cloud")} 一键同步精选源</button>
        <button type="button" class="btn ghost" id="btnOpenSrcManage">${ico("database")} 管理源 (${aliveVodCnt}/${vodCnt})</button>
      </div>
      <div class="hint" style="margin-top:10px;font-size:11.5px">
        当前生效：${aliveVodCnt} 个影视源 · ${musicCnt} 路音乐来源 · ${channels.length} 个直播频道
      </div>
    </div>`;

  const p = modal("⚡ 导入资源", html);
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
        : (s.alive === false ? `<span class="src-ms dead">失效</span>` :
          (s.checkedAt && !NovaLocal.hasNativeHttp() ? '<span class="src-ms">网页未确认</span>' : ""));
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
        <button type="button" class="btn ghost" id="btnResetBuiltinSrc" style="padding:6px 11px;font-size:12px">恢复内置${BUILTIN_VOD_SOURCES.length}源</button>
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
      toast("已恢复并合并内置片源");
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
          <div class="hint" style="margin:2px 0 0;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${s.catalog ? "曲目索引 · 播放时匹配其他源" : s.kind === "gdstudio" ? "GD 音乐台 · 备用线路，可能不可用" : s.kind === "audius" ? "独立音乐 · 在线播放" : s.builtin ? "搜索与播放" : "自定义 · " + esc(s.server)}</div>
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

  const p = modal("音乐来源管理", `
    <div style="text-align:left">
      <div class="hint" style="margin-bottom:10px;line-height:1.55">
        搜索词会发送给已启用的来源。「需匹配」仅提供曲目信息。GD 音乐台（music.gdstudio.xyz）为可选备用线路，可在导源中心添加 Meting 接口。
      </div>
      <div class="src-manage-list" id="musicSrcManageBox"></div>
    </div>`);
  if ($("#modalCancel")) $("#modalCancel").style.display = "none";
  if ($("#modalOk")) $("#modalOk").textContent = "完成";
  renderRows();
  await p;
  updateTopbar();
  if (currentRoute === "me") renderMe();
}

/* ============ 14. WebDAV 原生免跨域自动同步 & 本地备份恢复 ============ */
function buildBackupPayloadObj() {
  try { flushPlaybackPosition(); } catch {}
  return {
    version: 3,
    app: "NovaHub-" + WEB_VERSION,
    time: Date.now(),
    data: Object.fromEntries([K.SOURCE, ...SYNC_KEYS].map((k) => [k, get(k, null)])),
  };
}

window.__nhBackupSaved = (res) => {
  if (!res || res.cancelled) return;
  toast(res.message || (res.ok ? "备份文件已保存至手机" : "备份文件保存失败"), 2600);
};

function exportFullBackupFile() {
  const payload = buildBackupPayloadObj();
  const json = JSON.stringify(payload, null, 2);
  const d = payload.data || {};
  const songCnt = (d.music_favs || []).length;
  const histCnt = (d.history || []).length;
  const likeCnt = (d.like || []).length;
  const fname = "novahub-v3-backup-" + new Date().toISOString().slice(0, 10) + ".json";
  if (window.NovaNative && typeof window.NovaNative.saveTextFile === "function") {
    try {
      if (window.NovaNative.saveTextFile(fname, json, "application/json")) {
        toast(`请选择保存位置（含歌单 ${songCnt} 首、观看记录 ${histCnt} 条、收藏 ${likeCnt} 部）`, 2800);
        return true;
      }
    } catch {}
  }
  const blob = new Blob([json], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fname;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`备份已导出（含歌单 ${songCnt} 首、观看记录 ${histCnt} 条、收藏 ${likeCnt} 部）`, 2600);
  return true;
}

function triggerLocalBackupImport(inputEl = null) {
  const fileIn = inputEl || $("#fileIn") || $("#globalSourceFileIn");
  if (!fileIn) return;
  fileIn.value = "";
  fileIn.onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const raw = await f.text();
      const parsed = NovaImporter.parseLooseJson(raw);
      if (!isNovaBackupPayload(parsed)) {
        if (parsed || raw.trim()) {
          await handleUniversalSourceImport(raw, `文件「${f.name}」`);
          return;
        }
        throw new SyntaxError("Invalid JSON");
      }
      if (!(await confirmRestore(parsed))) return;
      toast("本地备份资料已全部恢复！", 2600);
      if (currentRoute && routes[currentRoute] && currentRoute !== "webdav") {
        routes[currentRoute]();
      }
    } catch (err) {
      toast(err instanceof SyntaxError ? "JSON 备份文件解析失败" : err.message, 2800);
    } finally {
      fileIn.value = "";
    }
  };
  fileIn.click();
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
      <div class="hint">仅支持 HTTPS，凭据保存在本机。${esc(get("dav_status", "尚无成功备份记录"))}</div>
    </div>
    <button class="btn primary block" id="davSave">保存连接配置</button>
    <div class="group">
      <div class="row" id="davExport"><span class="r-ico">${ico("upload")}</span><div class="r-main"><div class="r-title">立即上传备份至 WebDAV</div><div class="r-sub">同步片源、歌单、收藏与观看进度到云端</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
      <div class="row" id="davImport"><span class="r-ico">${ico("download")}</span><div class="r-main"><div class="r-title">从 WebDAV 恢复数据</div><div class="r-sub">拉取云端备份并智能合并至本机</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
    </div>
    <div class="section-title">${ico("save")} 手机本地文件备份</div>
    <div class="group">
      <div class="row" id="locExport"><span class="r-ico">${ico("save")}</span><div class="r-main"><div class="r-title">导出 JSON 完整备份文件</div><div class="r-sub">打包全部片源、歌单分组、音乐收藏、观看记录与偏好设置</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
      <div class="row" id="locImport"><span class="r-ico">${ico("folder")}</span><div class="r-main"><div class="r-title">从手机本地 JSON 文件恢复</div><div class="r-sub">选择之前导出的备份文件恢复全部歌单与观看记录</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
      <div class="row" id="locCopyBackup"><span class="r-ico">${ico("bolt")}</span><div class="r-main"><div class="r-title">复制完整备份文本到剪贴板</div><div class="r-sub">无需文件管理器，可直接粘贴到「导入资源」跨手机迁移</div></div><span class="r-arrow">${ico("chevronRight")}</span></div>
    </div>
    <input type="file" id="fileIn" accept=".json,application/json,*/*" style="display:none">`;

  const saveCfg = () => {
    const cfg = {
      url: $("#davUrl").value.trim(),
      user: $("#davUser").value.trim(),
      pwd: $("#davPwd").value,
      auto: !!$("#davAuto")?.checked,
    };
    if (cfg.url) {
      try { NovaLocal.buildWebDavFileUrl(cfg); }
      catch (e) { toast(e.message); return null; }
    }
    if (!set(K.WEBDAV, cfg)) return null;
    return cfg;
  };
  $("#davSave").onclick = () => { if (saveCfg()) toast("WebDAV 配置已保存"); };
  $("#davExport").onclick = async () => {
    const c = saveCfg();
    if (!c) return;
    if (!c.url) return toast("请先填写 WebDAV 服务器地址");
    toast("正在上传备份至 WebDAV…");
    try {
      await uploadBackup(c, false);
      toast("WebDAV 云端备份成功！");
    } catch (e) {
      toast("上传失败：" + e.message, 2800);
    }
  };
  $("#davImport").onclick = async () => {
    const c = saveCfg();
    if (!c) return;
    if (!c.url) return toast("请先填写 WebDAV 服务器地址");
    toast("正在从 WebDAV 拉取备份…");
    try {
      const obj = await NovaLocal.webdavGetBackup({ url: c.url, user: c.user, pass: c.pwd });
      if (!(await confirmRestore(obj))) return;
      toast("WebDAV 数据已成功合并恢复！");
    } catch (e) {
      toast("恢复失败：" + e.message, 2800);
    }
  };
  $("#locExport").onclick = () => exportFullBackupFile();
  $("#locImport").onclick = () => triggerLocalBackupImport($("#fileIn"));
  $("#locCopyBackup").onclick = async () => {
    const json = JSON.stringify(buildBackupPayloadObj());
    try {
      await navigator.clipboard.writeText(json);
      toast("完整备份已复制到剪贴板，可在新设备「导入资源」直接粘贴恢复", 2800);
    } catch {
      await modal("复制完整备份文本", `<textarea class="pl-import-area" style="height:42vh" readonly>${esc(json)}</textarea>`);
    }
  };
}

const BACKUP_PROFILE_KEYS = [
  "like", "history", "vod_library", "progress", "music_favs", "music_fav",
  "music_fav_groups", "music_hist", "music_queue", "skip_cfg", "m_lrc_offsets",
  "m_lrc_custom", "live_favs", "live_recent", "vod_home_layout", "vod_updates",
];
function unwrapBackupObject(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  if (obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) return obj.data;
  if (obj.sync?.data && typeof obj.sync.data === "object" && !Array.isArray(obj.sync.data)) return obj.sync.data;
  return obj;
}
function isNovaBackupPayload(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  if ((obj.data && typeof obj.data === "object" && !Array.isArray(obj.data))
      || (obj.sync?.data && typeof obj.sync.data === "object" && !Array.isArray(obj.sync.data))) {
    const inner = unwrapBackupObject(obj);
    return !!(inner && [K.SOURCE, ...SYNC_KEYS, "music_fav"].some((k) => inner[k] != null));
  }
  return BACKUP_PROFILE_KEYS.some((k) => obj[k] != null);
}

function backupData(obj) {
  const raw = unwrapBackupObject(obj);
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || ![K.SOURCE, ...SYNC_KEYS, "music_fav"].some(k => raw[k] != null))
    throw new Error("请选择 NovaHub 备份文件");
  const d = { ...raw };
  for (const k of ["like","history","vod_library","music_favs","music_fav","music_hist","music_queue","channels","source","nh_music_sources_v3"]) {
    if (d[k] == null) continue;
    if (!Array.isArray(d[k])) throw new Error(`备份列表格式不正确 (${k})`);
    const nonNull = d[k].filter(x => x != null);
    if (nonNull.some(x => typeof x !== "object" || Array.isArray(x))) throw new Error(`备份列表格式不正确 (${k})`);
    d[k] = nonNull;
  }
  if (d.vod_library) {
    d.vod_library = d.vod_library.map((x) => {
      if (x.days != null && (!Array.isArray(x.days) || x.days.some(n => !Number.isInteger(Number(n)) || Number(n) < 0 || Number(n) > 6)))
        throw new Error("影视库数据格式不正确");
      if (x.status != null && !["", "watching", "want", "watched"].includes(String(x.status)))
        throw new Error("影视库数据格式不正确");
      if (x.lists != null && !Array.isArray(x.lists))
        throw new Error("影视库数据格式不正确");
      const id = String(x.id ?? x.doubanId ?? "").trim();
      const srcId = String(x.srcId || (x.doubanId ? "douban" : "")).trim();
      const name = String(x.name || x.vod_name || "").trim();
      if (!id || !srcId || !name) return null;
      return {
        ...x,
        srcId,
        id,
        name,
        status: String(x.status || ""),
        lists: Array.isArray(x.lists)
          ? x.lists.filter(l => typeof l === "string" || typeof l === "number").map(l => String(l).trim()).filter(Boolean)
          : [],
        days: Array.isArray(x.days) ? x.days.map(Number) : [],
      };
    }).filter(Boolean);
  }
  for (const k of ["music_fav_groups","nh_shist_vod","nh_shist_music","live_favs","live_recent"]) {
    if (d[k] == null) continue;
    if (!Array.isArray(d[k])) throw new Error(`备份分组格式不正确 (${k})`);
    d[k] = d[k]
      .filter(x => typeof x === "string" || typeof x === "number")
      .map(x => String(x).trim())
      .filter(Boolean);
  }
  if (d.vod_home_layout != null) {
    d.vod_home_layout = Array.isArray(d.vod_home_layout)
      ? d.vod_home_layout.filter(x => x && typeof x === "object" && !Array.isArray(x) && typeof x.id === "string")
      : null;
  }
  for (const k of ["progress","history_deleted","skip_cfg","m_lrc_offsets","m_lrc_custom","vod_updates"]) {
    if (d[k] == null || d[k] === "") { delete d[k]; continue; }
    if (Array.isArray(d[k])) {
      if (d[k].length === 0) { d[k] = {}; continue; }
      throw new Error(`备份进度格式不正确 (${k})`);
    }
    if (typeof d[k] !== "object") throw new Error(`备份进度格式不正确 (${k})`);
  }
  return d;
}
async function confirmRestore(obj) {
  const d = backupData(obj);
  const songs = d.music_favs || d.music_fav || [];
  const groupSet = new Set([
    ...(d.music_fav_groups || []),
    ...songs.map((s) => s?.group).filter((g) => g && g !== "全部" && g !== "我喜欢的音乐"),
  ]);
  const cleanHist = NovaHistory.merge({}, d);
  const histCnt = cleanHist.history.length;
  const progCnt = Object.keys(cleanHist.progress || {}).length;
  const vodSrcCnt = Array.isArray(d.source) ? d.source.length : 0;
  if (!await modal(
    "恢复完整备份资料",
    `备份包含：歌单曲目 ${songs.length} 首（自定义歌单 ${groupSet.size} 个）、观看记录 ${histCnt} 条（续播进度 ${progCnt} 条）、影视收藏 ${d.like?.length || 0} 部、影视库 ${d.vod_library?.length || 0} 条${vodSrcCnt ? `、影视片源 ${vodSrcCnt} 个` : ""}。将与本机数据智能合并且不丢失现有收藏与歌单，确认恢复吗？`
  )) return false;
  restore(obj, { reviveBackupHistory: true });
  return true;
}
function restore(obj, opts = null) {
  const d = backupData(obj);
  const localHistState = historyState();
  let incomingHistPayload = d;
  const revivedKeys = [];
  if (opts && opts.reviveBackupHistory) {
    const cleanIncoming = NovaHistory.merge({}, d);
    const maxCleared = Math.max(Number(localHistState.history_cleared_at) || 0, Number(d.history_cleared_at) || 0);
    const localDel = localHistState.history_deleted || {};
    const remoteDel = (d.history_deleted && typeof d.history_deleted === "object") ? d.history_deleted : {};
    const stampItem = (k, item) => {
      const delAt = Math.max(Number(localDel[k]) || 0, Number(remoteDel[k]) || 0);
      revivedKeys.push(k);
      return {
        ...item,
        ...(maxCleared > 0 ? { cleared_at: Math.max(Number(item.cleared_at) || 0, maxCleared) } : {}),
        ...(delAt > 0 ? { deleted_at: Math.max(Number(item.deleted_at) || 0, delAt) } : {}),
      };
    };
    const revivedHistory = cleanIncoming.history.map((item) => stampItem(NovaHistory.key(item), item));
    const revivedProgress = Object.fromEntries(
      Object.entries(cleanIncoming.progress || {}).map(([k, prog]) => [k, stampItem(k, prog)])
    );
    incomingHistPayload = { ...d, history: revivedHistory, progress: revivedProgress };
  }
  const state = NovaHistory.merge(localHistState, incomingHistPayload);
  const next = Object.fromEntries(["history","progress","history_deleted","history_cleared_at"].map(k => [k,state[k]]));

  const incomingFavList = d.music_favs ?? d.music_fav ?? null;
  if (Array.isArray(incomingFavList)) {
    const incomingBySong = new Map();
    for (const tr of incomingFavList) {
      const id = songKey(tr);
      if (!id) continue;
      const prev = incomingBySong.get(id);
      if (!prev || ((!prev.group || prev.group === "我喜欢的音乐") && tr.group && tr.group !== "我喜欢的音乐")) {
        incomingBySong.set(id, tr);
      }
    }
    const seenSongs = new Set();
    next.music_favs = [...get("music_favs", []).filter(Boolean), ...incomingFavList].reduce((acc, item) => {
      const id = songKey(item);
      if (!id || seenSongs.has(id)) return acc;
      seenSongs.add(id);
      const inc = incomingBySong.get(id);
      if (!inc || inc === item) {
        acc.push({ ...item, group: item.group || "我喜欢的音乐" });
      } else {
        const localHasCustomGrp = item.group && item.group !== "我喜欢的音乐";
        const incHasCustomGrp = inc.group && inc.group !== "我喜欢的音乐";
        acc.push({
          ...inc,
          ...item,
          pic: item.pic || inc.pic || "",
          album: item.album || inc.album || "",
          artist: item.artist || inc.artist || "",
          group: localHasCustomGrp ? item.group : (incHasCustomGrp ? inc.group : (item.group || inc.group || "我喜欢的音乐")),
        });
      }
      return acc;
    }, []);
  }

  const keys = {
    like: NovaHistory.key, vod_library: shelfId, music_hist: songKey, music_queue: songKey,
    nh_music_sources_v3: s => s.id || s.api,
    channels: c => c.url, music_fav_groups: String, live_favs: String, live_recent: String, nh_shist_music: String, nh_shist_vod: String
  };
  for (const [k, key] of Object.entries(keys)) {
    const incoming = d[k];
    if (!incoming) continue;
    const seen = new Set();
    next[k] = [...get(k, []).filter((x) => x != null), ...incoming].filter(x => {
      const id = key(x);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  if (next.music_hist) next.music_hist = next.music_hist.slice(0, 100);
  if (next.music_queue) next.music_queue = next.music_queue.slice(0, 200);
  if (next.live_recent) next.live_recent = next.live_recent.slice(0, 12);

  if (next.music_favs || next.music_fav_groups) {
    const allFavs = next.music_favs || get("music_favs", []);
    const baseGroups = next.music_fav_groups || get("music_fav_groups", []);
    const derivedGroups = allFavs
      .map((s) => (typeof s?.group === "string" ? s.group.trim() : ""))
      .filter((g) => g && g !== "全部" && g !== "我喜欢的音乐");
    next.music_fav_groups = [...new Set([...baseGroups, ...derivedGroups])];
  }

  if (next.vod_library && Array.isArray(d.vod_library)) {
    const incoming = new Map(d.vod_library.map(x => [shelfId(x),x]));
    next.vod_library = next.vod_library.map(x => {
      const match = incoming.get(shelfId(x));
      if (!match) return x;
      return {
        ...x,
        status: x.status || match.status || "",
        lists: [...new Set([...x.lists, ...match.lists])],
        days: [...new Set([...(x.days || []), ...(match.days || [])])].sort((a, b) => a - b),
      };
    });
  }
  if (next.channels) next.channels = mergeLiveChannels(next.channels);
  for (const k of ["skip_cfg","m_lrc_offsets","m_lrc_custom","vod_updates"]) if (d[k]) next[k] = { ...d[k], ...get(k,{}) };
  if (Array.isArray(d.vod_home_layout) && d.vod_home_layout.length && !get("vod_home_layout", []).length) {
    next.vod_home_layout = homeLayout(d.vod_home_layout);
  }
  for (const k of ["m_br","vod_rate","m_mode","m_rec_group","m_car_theme"]) {
    if (d[k] != null && (typeof d[k] === "string" || typeof d[k] === "number") && get(k,null) == null) next[k] = String(d[k]);
  }
  for (const k of ["nh_vod_concurrency","nh_vod_timeout","nh_movie_genre"]) {
    if (typeof d[k] === "number" && Number.isFinite(d[k]) && get(k,null) == null) next[k] = d[k];
  }
  for (const k of ["vod_auto_stall","nh_douban_collapsed"]) {
    if (typeof d[k] === "boolean" && get(k,null) == null) next[k] = d[k];
  }
  if (d.source?.length) next.source = NovaImporter.dedupeVodSources(getVodSources(),d.source).list;
  const before = Object.keys(next).map(k => [k, localStorage.getItem(k), _mem[k], pendingStorage.has(k)]);
  cancelBackup();
  _isRestoring = true;
  try {
    for (const [k,v] of Object.entries(next)) set(k, v);
  } catch (error) {
    for (const [k,raw,value,pending] of before.reverse()) {
      if (value === undefined) delete _mem[k]; else _mem[k] = value;
      if (pending) pendingStorage.add(k); else pendingStorage.delete(k);
      if (raw !== localStorage.getItem(k)) {
        if (raw === null) localStorage.removeItem(k); else localStorage.setItem(k,raw);
      }
    }
    throw error;
  } finally { _isRestoring = false; }
  for (const rk of revivedKeys) historyBlocked.delete(rk);
  if (next.channels) channels = next.channels;
  if (next.source) { sources = next.source; clearVodClientCaches(); }
  if (next.music_queue) musicQueue = next.music_queue;
  if (next.vod_updates) _homeState.likesUpdateMap = next.vod_updates;
  if (typeof next.nh_douban_collapsed === "boolean") _homeState.doubanCollapsed = next.nh_douban_collapsed;
  if (typeof next.nh_movie_genre === "number") chartGenre = next.nh_movie_genre;
  mBr = String(get("m_br", "999"));
  mPlayMode = String(get("m_mode", "order") || "order");
  curRecGroup = String(get("m_rec_group", "全部") || "全部");
  const savedCarTheme = String(get("m_car_theme", "amber") || "amber");
  if (CAR_THEMES.some((t) => t.id === savedCarTheme)) carLyricTheme = savedCarTheme;
  if (next.music_favs || next.music_hist || next.music_fav_groups) invalidateMusicRecommendations();
  NovaLocal.syncNativeWatchList(get(K.LIKE, []), getVodSources());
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
  const favGroupCnt = Math.max(0, getMusicFavGroups().length - 2);
  const favVodCnt = get(K.LIKE, []).length;
  const watchHistCnt = historyState().history.length;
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
        <div class="importer-hero-title">${ico("bolt")} 导入资源</div>
        <span class="badge">${window.NovaNative ? "纯本地" : "网页"} ${WEB_VERSION}</span>
      </div>
      <div class="importer-hero-desc">
        粘贴订阅链接或选择文件，可导入影视源、直播频道、音源和歌单。
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn primary" id="heroPasteImportBtn" style="flex:1.3">${ico("plus")} 粘贴链接 / 口令导入</button>
        <button class="btn ghost" id="heroFileImportBtn" style="flex:1">${ico("folder")} 选本地文件</button>
      </div>
      <div class="importer-quick-grid">
        <button class="btn ghost" id="heroSyncCuratedBtn">${ico("cloud")} 一键同步精选源</button>
        <button class="btn ghost" id="heroProbeCleanBtn">${ico("bolt")} 测速并排序</button>
      </div>
      <div class="importer-stat-bar">
        <span class="importer-stat-pill">活跃片源 ${activeVod.length} / ${allVod.length}</span>
        <span class="importer-stat-pill">音乐来源 ${activeMusicCnt} 路</span>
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
      ${!window.NovaNative ? `<div class="row" id="toggleWebRelay" role="switch" tabindex="0" aria-checked="${webRelayEnabled()}">
        <span class="r-ico">${ico("cloud")}</span>
        <div class="r-main">
          <div class="r-title">直连失败后使用公共中转</div>
          <div class="r-sub">仅用于内置片源和豆瓣榜单。直连失败后逐个尝试 cors.tools、cors.dev 和 AllOrigins，成功即停。榜单缺图时会用公开片名查一个内置源。中转可看到请求地址、搜索词和影片编号。</div>
        </div>
        <span class="nh-toggle ${webRelayEnabled() ? "on" : ""}" aria-hidden="true"></span>
      </div>` : ""}
      <div class="row" id="toggleAdultRow" role="switch" tabindex="0" aria-checked="${isAdultAllowed() ? "true" : "false"}">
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
          <div class="r-sub">当前：${M_BR_OPTS.find((x) => x.v === mBr)?.label || "无损 FLAC"}（实际音质由音源决定）</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <div class="row" id="rowManageMusicSrc">
        <span class="r-ico">${ico("music")}</span>
        <div class="r-main">
          <div class="r-title">音乐音源池管理</div>
          <div class="r-sub">已启用 ${activeMusicCnt} 路 · 含 ${musicSrcs.filter(s=>s.enabled && s.catalog).length} 路曲目索引</div>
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
      <div class="row" id="quickExportAll">
        <span class="r-ico">${ico("save")}</span>
        <div class="r-main">
          <div class="r-title">一键导出全部资料（完整备份文件）</div>
          <div class="r-sub">打包歌单 ${favSongCnt} 首${favGroupCnt ? `（${favGroupCnt} 个自定义歌单）` : ""}、观看记录 ${watchHistCnt} 条、收藏 ${favVodCnt} 部及全部片源</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <div class="row" id="quickImportAll">
        <span class="r-ico">${ico("folder")}</span>
        <div class="r-main">
          <div class="r-title">一键导入恢复全部资料</div>
          <div class="r-sub">从手机本地 JSON 备份文件合并恢复歌单、观看记录、进度、收藏与片源</div>
        </div>
        <span class="r-arrow">${ico("chevronRight")}</span>
      </div>
      <button type="button" class="row offline-clear" id="clearOffline"><span class="r-ico">${ico("headphones")}</span><span class="r-main"><span class="r-title">管理离线歌曲</span><span class="r-sub" id="offlineCount">查看缓存</span></span></button>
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
          <div class="r-title">WebDAV 自动云同步 & 更多备份方式</div>
          <div class="r-sub">${dav && dav.url ? "已配置 WebDAV：" + dav.url : "支持坚果云 / NAS 自动云同步与剪贴板跨设备备份"}</div>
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
      ${window.NovaNative && typeof window.NovaNative.getLocalServerUrl === "function" ? `
      <div class="row" id="localBackendStatusRow">
        <span class="r-ico">${ico("cloud")}</span>
        <div class="r-main">
          <div class="r-title">APK 内置本机后台服务</div>
          <div class="r-sub" id="localBackendSub">正在检查本机服务状态…</div>
        </div>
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
      NovaHub · 星隅 ${WEB_VERSION} · 本地视听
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
  const relaySwitch = $("#toggleWebRelay");
  if (!window.NovaNative && relaySwitch) {
    relaySwitch.addEventListener("click", () => {
      const enabled = !webRelayEnabled();
      set(WEB_RELAY_KEY, enabled);
      NovaLocal.configureWebRelay(BUILTIN_VOD_SOURCES, enabled);
      relaySwitch.setAttribute("aria-checked", String(enabled));
      relaySwitch.querySelector(".nh-toggle").classList.toggle("on", enabled);
      toast(enabled ? "直连失败时将尝试公共中转" : "已关闭公共中转，仅使用直连");
    });
    relaySwitch.addEventListener("keydown", e => {
      if (e.key !== " " && e.key !== "Enter") return;
      e.preventDefault();
      relaySwitch.click();
    });
  }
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
        <label class="shelf-check"><input type="checkbox" id="autoStall" ${get("vod_auto_stall",true) ? "checked" : ""}>卡顿 12 秒后自动换到同集备用线路</label>
      </div>`);
    if (!ok) return;
    set("vod_auto_stall", !!$("#autoStall").checked);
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

  const offlineBtn = $("#clearOffline");
  if (offlineBtn && typeof caches !== "undefined") {
    caches.open(MUSIC_OFFLINE_CACHE).then(cache => cache.keys()).then(keys => {
      const label = offlineBtn.querySelector("#offlineCount");
      if (label) label.textContent = `已缓存 ${keys.length} 首，点击清理`;
    }).catch(() => {});
    offlineBtn.onclick = async () => {
      if (!await modal("清理离线歌曲", "将删除已缓存的音频，保留歌单和收藏。")) return;
      try { await caches.delete(MUSIC_OFFLINE_CACHE); renderMe(); toast("离线歌曲已清理"); }
      catch { toast("清理失败，请稍后重试"); }
    };
  } else if (offlineBtn) offlineBtn.hidden = true;
  $("#rowClearTempCache")?.addEventListener("click", async () => {
    await NovaLocal.NovaCache.clearTemp();
    _searchCache.clear();
    toast("临时片单与歌词缓存已清空（歌单与收藏毫发无损）");
    renderMe();
  });

  $("#quickExportAll")?.addEventListener("click", () => exportFullBackupFile());
  $("#quickImportAll")?.addEventListener("click", () => triggerLocalBackupImport());
  $("#goWebdav")?.addEventListener("click", () => renderWebdav(false));

  if ($("#checkApkUpdate") && window.NovaNative) {
    try {
      const ver = window.NovaNative.getAppVersion ? window.NovaNative.getAppVersion() : WEB_VERSION;
      $("#apkVerSub").textContent = `当前客户端壳版本：${ver}（通过 GitHub 检查更新）`;
    } catch {}
    $("#checkApkUpdate").onclick = () => {
      try { window.NovaNative.checkUpdate(); } catch { toast("触发更新检查失败"); }
    };
  }
  if ($("#localBackendSub") && window.NovaNative && typeof window.NovaNative.getLocalServerUrl === "function") {
    try {
      const srvUrl = String(window.NovaNative.getLocalServerUrl() || "");
      const hostMatch = srvUrl.match(/^http:\/\/127\.0\.0\.1:\d+/);
      $("#localBackendSub").textContent = hostMatch
        ? `已随客户端启动 (${hostMatch[0]}) · 实时音频频谱代理已启用`
        : "本机服务未就绪，重启客户端后自动拉起";
    } catch {}
  }

  if (window.NovaNative && typeof window.NovaNative.getWebAssetVersion === "function") {
    try {
      const wInfo = JSON.parse(window.NovaNative.getWebAssetVersion() || "{}");
      if (wInfo.version && $("#webAssetVerSub")) {
        const build = wInfo.build ? " · " + wInfo.build : "";
        $("#webAssetVerSub").textContent = `${wInfo.version}${build} · ${wInfo.source === "hotfix" ? "已应用热更新" : "安装包内置界面"}`;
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
    if (await modal("恢复出厂默认", "将清空本机收藏、历史、歌单、离线缓存和所有设置。建议先导出备份，确认清空吗？")) {
      await NovaLocal.NovaCache.clearTemp();
      cancelBackup();
      if (typeof caches !== "undefined") await caches.delete(MUSIC_OFFLINE_CACHE).catch(() => {});
      localStorage.clear();
      for (const k of Object.keys(_mem)) delete _mem[k];
      pendingStorage.clear();
      _homeState.doubanCollapsed = false;
      chartGenre = 11;
      sources = BUILTIN_VOD_SOURCES.slice();
      set(K.SOURCE, sources);
      channels = DEFAULT_CHANNELS.slice();
      saveChannels();
      updateTopbar();
      renderMe();
      toast("已恢复默认设置");
    }
  });
}

/* ============ 16. 双模块悬浮球 & 媒体直链下载 ============ */
const FAB_META = {
  vod: { icon: "film", label: "影视放映" },
  music: { icon: "music", label: "无损音乐" },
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
  if (song.source === "audius" || song.source?.startsWith("gd:") || song.catalog) return toast("该来源不提供下载");
  toast("正在获取音频地址…");
  try {
    const playUrl = ensureHttpsAudio(await resolveSongUrl(song));
    if (song._streamOnly || !playUrl) return toast("暂无可下载的音频直链");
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
      "发现界面热更新 " + (res.build || res.version || ""),
      `<div class="hint" style="font-size:13px;line-height:1.65">${esc(res.notes || "网页更新已下载")}<br>点「确定」刷新界面，无需重装。</div>`
    );
    if (ok) location.reload();
  } else if (res.manual) {
    toast(res.ok ? `当前已是最新界面包 (${res.build || res.version || WEB_VERSION})` : ("热更检查失败：" + (res.error || "请检查网络")));
  }
};

window.__nhOpenWatchTarget = (target) => {
  const s = String(target || "");
  if (!s.startsWith("vod:")) return false;
  const parts = s.split(":");
  const srcId = parts[1] || "";
  const vodId = parts.slice(2).join(":");
  if (!vodId) return false;
  const liked = get(K.LIKE, []).find(x => String(x.id) === vodId &&
    (x.srcId === srcId || NovaLocal.resolveVodSource(x.srcId, getVodSources())?.id === srcId));
  const showTarget = () => openDetail(liked || { srcId, id: vodId, name: "追更剧集" });
  if (appMode !== "vod") switchMode("vod", "home", showTarget);
  else showTarget();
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

const _bootAt = performance.now();
$("#topSearchIco").innerHTML = ico("search");
if ($("#quickImportIco")) $("#quickImportIco").innerHTML = ico("bolt");
$("#btnQuickImport")?.addEventListener("click", openSmartImporterModal);
$("#playerBack").innerHTML = ico("back");
$("#playerFav").innerHTML = `${ico("heart")} 收藏`;
$("#btnPlay").innerHTML = ico("play");
syncFsButtons(false);
updateTopbar();
syncSearchClear();
syncModeFab();
bindHomeSwipeNavigation();
NovaLocal.syncNativeWatchList(get(K.LIKE, []), getVodSources());
go(appMode === "music" ? "m_discover" : "home");
_bootDone = true;
_bootReady = true;
dismissSplash(_bootAt);
