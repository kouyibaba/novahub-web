const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const appSource = fs.readFileSync('app.js', 'utf8');
const htmlSource = fs.readFileSync('index.html', 'utf8');
const adminSource = fs.readFileSync('admin.html', 'utf8');

test('app.js removes misleading library updating notice and fixes bare skeleton grid', () => {
  assert.equal(appSource.includes('片库正在更新'), false);
  const bareIdx = appSource.indexOf('function renderSkeletonHtml(');
  const endIdx = appSource.indexOf('function applyStagger(', bareIdx);
  const bareSlice = appSource.slice(bareIdx, endIdx);
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(bareSlice, ctx);
  const bareHtml = ctx.renderSkeletonHtml('grid', 12, true);
  assert.equal(bareHtml.startsWith('<div class="sk-card">'), true);
  assert.equal(bareHtml.includes('sk-grid'), false);
  assert.equal((bareHtml.match(/class="sk-card"/g) || []).length, 12);
});

test('mergeLiveChannels filters known dead channels and keeps defaults + custom channels', () => {
  const start = appSource.indexOf('const DEFAULT_CHANNELS = [');
  const end = appSource.indexOf('const saveChannels =', start);
  const snippet = appSource.slice(start, end);
  const store = {};
  const ctx = {
    get: (k, d) => (k in store ? store[k] : d),
    set: (k, v) => { store[k] = v; },
  };
  vm.createContext(ctx);
  vm.runInContext(snippet, ctx);
  const merged = ctx.mergeLiveChannels([
    { name: 'Dead', url: 'https://live.example.com/1.m3u8' },
    { name: 'DeadCZTV', url: 'https://ali-m-l.cztv.com/channels/lantian/channel10/1080p.m3u8' },
    { name: 'CustomOK', url: 'https://my-custom.example/live.m3u8' },
  ]);
  assert.equal(merged.some((x) => x.url.includes('live.example.com')), false);
  assert.equal(merged.some((x) => x.url.includes('cztv.com')), false);
  assert.equal(merged.some((x) => x.name === 'CustomOK'), true);
  assert.ok(merged.length >= 24);
});

test('player UI includes +30s, +1m, next episode, fullscreen episode drawer, skip intro/outro, and download controls', () => {
  for (const id of ['btnFwd30', 'btnFwd60', 'btnNextEp', 'btnFsEp', 'btnSkipCfg', 'btnVodDownload', 'fsEpDrawer', 'playerGestureToast']) {
    assert.ok(htmlSource.includes(`id="${id}"`), `index.html missing #${id}`);
  }
  assert.ok(appSource.includes('longpress_fwd'));
  assert.ok(appSource.includes('longpress_rew'));
  assert.ok(appSource.includes('downloadMusicTrack'));
  assert.ok(appSource.includes('downloadVodEpisode'));
  assert.ok(appSource.includes('function getSkipCfg('));
  assert.ok(appSource.includes('function openSkipCfgModal('));
  assert.ok(appSource.includes("window.__nhOpenWatchTarget"));
  assert.ok(appSource.includes("toggleLiveFavorite("));
  assert.ok(htmlSource.includes('id="btnCast"'));
  assert.ok(htmlSource.includes('id="castBar"'));
  assert.ok(htmlSource.includes('x-webkit-airplay="allow"'));
  assert.ok(appSource.includes('function openCastModal('));
  assert.ok(appSource.includes("syncCastEpisode("));
  assert.ok(appSource.includes("cancelActiveSearch("));
  assert.ok(appSource.includes("const doubleTap = () => togglePlayPause();"));
  assert.ok(!appSource.includes("seekByDelta(x < 0.33"));
  assert.ok(appSource.includes("function bindHomeSwipeNavigation("));
});

test('tv.html big-screen cast receiver parses cleanly', () => {
  const tvHtml = fs.readFileSync('tv.html', 'utf8');
  assert.ok(tvHtml.includes('/api/cast/room'));
  assert.ok(tvHtml.includes('/api/cast/poll'));
  const scripts = [...tvHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 2);
  for (const s of scripts) {
    assert.doesNotThrow(() => new vm.Script(s[1]));
  }
});

test('admin.html inline script parses cleanly and exposes online presence UI', () => {
  const matches = [...adminSource.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(matches.length >= 2);
  for (const m of matches) {
    assert.doesNotThrow(() => new vm.Script(m[1]));
  }
  assert.ok(adminSource.includes('id="onlineTbody"'));
  assert.ok(adminSource.includes('/api/admin/online'));
  assert.ok(adminSource.includes('id="accessGateEnabled"'));
  assert.ok(adminSource.includes('id="btnSaveGate"'));
});

test('legacy.html strictly uses ES5 JS and Android 5.1 compatible CSS', () => {
  const legacy = fs.readFileSync('legacy.html', 'utf8');
  const styleMatch = legacy.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(styleMatch);
  const css = styleMatch[1];
  assert.doesNotMatch(css, /\bvar\(--|display\s*:\s*grid\b|aspect-ratio\s*:|\bgap\s*:|100dvh/);
  const scriptMatches = [...legacy.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scriptMatches.length, 1);
  const js = scriptMatches[0][1];
  new vm.Script(js);
  const codeWithoutStrings = js.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  assert.doesNotMatch(codeWithoutStrings, /\b(?:const|let|class|async|await)\b|=>|`|\?\?|\?\./);

  // 确保 legacy.html 首屏不阻塞于外链 CDN，且包含车机与原生桥修复
  assert.doesNotMatch(legacy, /<script\s+src=/i);
  assert.ok(legacy.includes('ensureHlsReady'));
  assert.ok(legacy.includes('.player-wrap.web-fs'));
  assert.ok(legacy.includes('playState.triedWebFallback = false'));
  assert.ok(legacy.includes('NovaCarBridge'));
  assert.ok(legacy.includes('btnMFav'));
  assert.ok(legacy.includes('sniffWebVideo'));
  assert.match(css, /\.hidden\s*\{\s*display:\s*none\s*!important\s*;/);
  assert.match(css, /#webFrame\s*\{\s*display:\s*block/);
  assert.doesNotMatch(legacy.match(/<iframe id="webFrame"[^>]*>/)[0], /display\s*:/);
});

// 运行页面实际脚本和事件处理器，只替换启动联网、设备接口、时钟与 DOM。
function carPage({ native = true, local = {}, prefs = {} } = {}) {
  const elements = {};
  const timers = [];
  const sniff = [];
  const played = [];
  const requests = [];
  const el = (id) => elements[id] ||= {
    value: '', className: '', paused: true, currentTime: 0, writes: 0,
    set innerHTML(value) { this.markup = value; this.writes++; },
    get innerHTML() { return this.markup; },
    removeAttribute(name) { delete this[name]; },
    load() {}, pause() { this.paused = true; }, play() { this.paused = false; },
  };
  const ctx = {
    document: { getElementById: el }, navigator: {}, scrollTo() {},
    location: { hostname: '127.0.0.1', protocol: 'http:' },
    setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; },
    clearTimeout(id) { timers[id - 1].cancelled = true; },
    localStorage: {
      getItem: k => local[k] ?? null,
      setItem(k, v) { local[k] = v; },
      removeItem(k) { delete local[k]; },
    },
  };
  if (native) ctx.NovaCarBridge = {
    getStorage: k => prefs[k] ?? '',
    setStorage(k, v) { prefs[k] = v; return true; },
    removeStorage(k) { delete prefs[k]; return true; },
    sniffWebVideo(id, url, referer) { sniff.push({ id, url, referer }); },
    playVideo(payload) { played.push(JSON.parse(payload)); },
    httpGet(id, url) { requests.push({ id, url }); },
  };
  ctx.window = ctx;
  const js = fs.readFileSync('legacy.html', 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(js.replace('loadSources(loadHome);',
    'window.openVod = openVodDetail; window.playEp = playEpisode;'), ctx);
  return { ctx, el, timers, sniff, played, requests, prefs, local };
}

const histKey = 'nh_legacy_hist';
const favKey = 'nh_legacy_music_favs';
const recentKey = 'nh_legacy_music_recent';
const carVod = {
  vod_name: '测试剧', vod_id: 42, _srcId: 'test',
  vod_play_url: '第一集$https://site.example/a#第二集$https://site.example/b',
};

test('car5 migrates legacy storage once, prefers native data and clears both copies', () => {
  const page = carPage({ local: { [histKey]: JSON.stringify([{ ...carVod, _time: 68 }]) } });
  page.el('btnHistory').onclick();
  assert.match(page.prefs[histKey] || '', /"_time":68/);
  page.local[histKey] = '[]';
  page.el('btnHistory').onclick();
  assert.match(page.el('vodGrid').innerHTML, /01:08/);
  page.el('btnClearHist').onclick();
  assert.equal(page.prefs[histKey], undefined);
  assert.equal(page.local[histKey], undefined);
  const web = carPage({ native: false, local: { [histKey]: JSON.stringify([carVod]) } });
  web.el('btnHistory').onclick();
  assert.match(web.el('vodGrid').innerHTML, /测试剧/);
  web.el('btnClearHist').onclick();
  assert.equal(web.local[histKey], undefined);
});

test('car5 favorites follow the playing song through chart changes, removal and re-add', () => {
  const { el, ctx, requests, prefs } = carPage();
  const chart = (tracks) => {
    el('musicChartSel').value = '3778678';
    el('musicChartSel').onchange();
    ctx.__nhCarHttpDone(requests.at(-1).id, true, 200, JSON.stringify({ playlist: { tracks } }));
  };
  const track = { id: 8, name: '正在听' };
  const other = { id: 9, name: '另一首' };
  chart([other, track]);
  el('musicList').onclick({ target: { getAttribute: k => k === 'data-midx' ? '1' : null } });
  chart([track, other]);
  assert.match(el('musicList').innerHTML, /m-row active" data-midx="0"/);
  chart([other]);
  el('btnMFav').onclick();
  assert.equal(JSON.parse(prefs[favKey])[0].id, '8');
  assert.equal(JSON.parse(prefs[recentKey])[0].id, '8');
  el('musicChartSel').value = '__fav__';
  el('musicChartSel').onchange();
  assert.match(el('btnMFav').textContent, /已收藏/);
  el('btnMFav').onclick();
  assert.equal(prefs[favKey], '[]');
  assert.match(el('btnMFav').textContent, /☆/);
  el('btnMFav').onclick();
  assert.match(el('musicList').innerHTML, /m-row active" data-midx="0"/);
  el('musicChartSel').value = '__recent__';
  el('musicChartSel').onchange();
  assert.match(el('musicList').innerHTML, /m-row active" data-midx="0"/);
});

test('car5 ignores stale sniff results, timeouts and callbacks after leaving playback', () => {
  const { ctx, el, sniff, played, timers } = carPage();
  ctx.openVod(carVod);
  const oldTimer = timers.at(-1);
  ctx.playEp(1, 0);
  ctx.__nhCarSniffDone(sniff[0].id, 'https://cdn.example/old.mp4');
  oldTimer.fn();
  assert.equal(played.length, 0);
  assert.notEqual(el('webFrame').src, 'https://site.example/a');
  ctx.__nhCarSniffDone(sniff[1].id, 'https://cdn.example/new.m3u8', 'https://iframe.example/player');
  assert.equal(played.length, 1);
  assert.equal(played[0].eps[1].referer, 'https://iframe.example/player');
  assert.equal(played[0].eps[0].pageUrl, 'https://site.example/a');
  assert.equal(played[0].eps[0].isWebRoute, true);
  ctx.playEp(0, 0);
  el('btnClosePlayer').onclick();
  ctx.__nhCarSniffDone(sniff[2].id, 'https://cdn.example/late.mp4');
  assert.equal(played.length, 1);
});

test('car5 hardware back cancels a pending web route and ignores late native progress', () => {
  const { ctx, el, sniff, played, timers, prefs } = carPage();
  ctx.openVod({ ...carVod, referer: 'https://catalog.example/source' });
  assert.equal(sniff[0].referer, 'https://catalog.example/source');
  ctx.__nhCarSniffCancelled(sniff[0].id);
  timers.at(-1).fn();
  ctx.__nhCarSniffDone(sniff[0].id, 'https://cdn.example/late.mp4');
  assert.equal(played.length, 0);
  assert.equal(el('playerSection').className, 'hidden');
  ctx.openVod(carVod);
  ctx.__nhCarSniffDone(sniff[1].id, 'https://cdn.example/next', 'https://embed.example/', sniff[1].id);
  assert.equal(played[0].sniffId, sniff[1].id);
  ctx.__nhCarPlayerProgress(0, 88, played[0].playSeq);
  ctx.__nhCarPlayerClosed(played[0].playSeq);
  ctx.__nhCarPlayerProgress(0, 2, played[0].playSeq);
  assert.equal(JSON.parse(prefs[histKey])[0]._time, 88);
});

test('car5 keeps the previous episode position when another episode has since played', () => {
  const { ctx, played, prefs } = carPage();
  ctx.openVod({ ...carVod, _api: 'https://catalog.example/api', vod_play_url:
    '甲$https://cdn.example/1.mp4#乙$https://cdn.example/2.mp4' });
  ctx.__nhCarPlayerProgress(0, 84);
  ctx.__nhCarPlayerSwitchEp(1);
  ctx.__nhCarPlayerProgress(1, 41);
  ctx.playEp(0, 0);
  assert.equal(played.at(-1).seekSec, 84);
  assert.equal(played.at(-1).eps[1].seekSec, 41);
  assert.doesNotMatch(prefs[histKey], /vod_play_url/);
  assert.equal(JSON.parse(prefs[histKey])[0]._time, 41);
});

test('car5 rejects progress from the previous native episode in the same web session', () => {
  const { ctx, played, prefs, el } = carPage();
  ctx.openVod({ ...carVod, vod_play_url: '甲$https://cdn.example/a.mp4#乙$https://cdn.example/b.mp4' });
  const seq = played[0].playSeq;
  ctx.__nhCarPlayerSwitchEp(0, seq, '', 17);
  ctx.__nhCarPlayerProgress(0, 63, seq, 17);
  ctx.__nhCarPlayerSwitchEp(1, seq, '', 18);
  ctx.__nhCarPlayerProgress(1, 12, seq, 18);
  ctx.__nhCarPlayerProgress(0, 66, seq, 17);
  ctx.__nhCarPlayerSwitchEp(0, seq, '', 17);
  assert.match(el('playTitle').textContent, /乙/);
  assert.equal(JSON.parse(prefs[histKey])[0]._time, 12);
});

test('car5 retains resume seconds until real progress and avoids rebuilding an unchanged episode list', () => {
  const saved = JSON.stringify([{ ...carVod, _epIdx: 1, _groupIdx: 0, _time: 96 }]);
  const { ctx, sniff, played, prefs, el } = carPage({ prefs: { [histKey]: saved } });
  ctx.openVod(carVod);
  assert.equal(sniff[0].url, 'https://site.example/b');
  assert.equal(prefs[histKey], saved);
  ctx.__nhCarSniffDone(sniff[0].id, 'https://cdn.example/live?format=m3u8');
  assert.equal(played[0].seekSec, 96);
  ctx.__nhCarPlayerSwitchEp(1);
  ctx.__nhCarPlayerProgress(1, 0);
  assert.equal(prefs[histKey], saved);
  const before = el('epList').writes;
  ctx.__nhCarPlayerProgress(1, 99);
  ctx.__nhCarPlayerProgress(1, 102);
  assert.equal(el('epList').writes, before);
  assert.equal(JSON.parse(prefs[histKey])[0]._time, 102);
  ctx.__nhCarPlayerSwitchEp(0);
  assert.equal(JSON.parse(prefs[histKey])[0]._time, 102);
  ctx.playEp(1, 0);
  ctx.__nhCarPlayerProgress(0, 42, played[0].playSeq);
  assert.equal(JSON.parse(prefs[histKey])[0]._time, 102);
});

test('car5 sends extensionless HLS hints directly and preserves mixed episode routes', () => {
  for (const hint of ['?format=m3u8', '?type=m3u8', '/hls/stream']) {
    const { ctx, played, sniff } = carPage();
    ctx.openVod({ ...carVod, vod_play_url: '首集$https://cdn.example/video' + hint + '#次集$https://site.example/b' });
    assert.equal(sniff.length, 0);
    assert.equal(played[0].eps[0].isWebRoute, false);
    assert.equal(played[0].eps[1].isWebRoute, true);
    assert.ok(played[0].playSeq > 0);
  }
});

test('car5 ignores late HLS events after switching back to a plain video', () => {
  const { ctx, el } = carPage({ native: false });
  const events = {};
  let settings;
  ctx.MediaSource = {};
  ctx.Hls = class {
    static Events = { MANIFEST_PARSED: 'parsed', ERROR: 'error' };
    static isSupported() { return true; }
    constructor(options) { settings = options; }
    loadSource() {} attachMedia() {} destroy() {}
    on(name, cb) { events[name] = cb; }
  };
  ctx.openVod({ ...carVod, vod_play_url: '一$https://cdn.example/a.m3u8#二$https://cdn.example/b.mp4' });
  ctx.playEp(1, 0);
  events.parsed();
  events.error(null, { fatal: true });
  assert.equal(el('video').src, 'https://cdn.example/b.mp4');
  assert.equal(settings.maxBufferLength, 15);
  assert.equal(settings.maxMaxBufferLength, 20);
  assert.equal(settings.backBufferLength, 0);
  assert.equal(settings.enableWorker, false);
});

test('car5 standalone project configuration and assets match Android 5.1 requirements', () => {
  const gradle = fs.readFileSync('android-car5/app/build.gradle', 'utf8');
  assert.ok(gradle.includes('applicationId "com.novahub.car5"'));
  assert.ok(gradle.includes('minSdk 21'));
  assert.ok(gradle.includes('conscrypt-android'));
  assert.ok(gradle.includes('media3-exoplayer'));
  assert.ok(gradle.includes('nextlib-media3ext'));
  const mainAct = fs.readFileSync('android-car5/app/src/main/java/com/novahub/car5/MainActivity.java', 'utf8');
  assert.ok(mainAct.includes('LOAD_NO_CACHE'));
  const helper = fs.readFileSync('android-car5/app/src/main/java/com/novahub/car5/CarCompatHelper.java', 'utf8');
  assert.ok(helper.includes('DefaultLoadControl'));
  const props = fs.readFileSync('android-car5/gradle.properties', 'utf8');
  assert.ok(props.includes('android.useAndroidX=true'));
  assert.ok(fs.existsSync('android-car5/app/src/main/res/mipmap-hdpi/ic_launcher.png'));
  assert.ok(fs.existsSync('android-car5/app/src/main/res/layout/car_player_view.xml'));
  assert.equal(
    fs.readFileSync('legacy.html', 'utf8'),
    fs.readFileSync('android-car5/app/src/main/assets/web/legacy.html', 'utf8')
  );
  assert.equal(
    fs.readFileSync('sources.json', 'utf8'),
    fs.readFileSync('android-car5/app/src/main/assets/web/sources.json', 'utf8')
  );
});

test('car5 search triggers both vod and music searches via button click, form submit and Enter', () => {
  const { el, ctx, requests } = carPage();
  el('searchInput').value = '战狼';
  el('btnSearch').onclick();
  assert.equal(requests.length, 6);
  assert.match(requests[0].url, /ac=detail&wd=%E6%88%98%E7%8B%BC/);
  ctx.__nhCarHttpDone(requests[0].id, true, 200, JSON.stringify({
    list: [{ vod_id: 1, vod_name: '战狼', vod_play_url: '正片$https://cdn.example/wl.m3u8' }],
  }));
  assert.match(el('vodGrid').innerHTML, /战狼/);

  el('btnModeMusic').onclick();
  const beforeMusicSearch = requests.length;
  el('searchInput').value = '周杰伦';
  let prevented = false;
  assert.equal(el('searchForm').onsubmit({ preventDefault() { prevented = true; } }), false);
  assert.equal(prevented, true);
  const musicReqs = requests.slice(beforeMusicSearch);
  assert.equal(musicReqs.length, 2);
  assert.match(musicReqs[0].url, /search\.kuwo\.cn/);
  assert.match(musicReqs[1].url, /music\.163\.com\/api\/cloudsearch/);
  ctx.__nhCarHttpDone(musicReqs[0].id, true, 200, "{'abslist':[{'MUSICRID':'MUSIC_101','SONGNAME':'稻香','ARTIST':'周杰伦'}]}");
  assert.match(el('musicList').innerHTML, /稻香/);

  let keyPrevented = false;
  el('searchInput').value = '晴天';
  assert.equal(el('searchInput').onkeydown({ keyCode: 13, preventDefault() { keyPrevented = true; } }), false);
  assert.equal(keyPrevented, true);
  assert.equal(requests.length, beforeMusicSearch + 4);
});
