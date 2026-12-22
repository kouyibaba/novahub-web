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
