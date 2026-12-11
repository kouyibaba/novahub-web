const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('app.js', 'utf8');
const navigation = source.slice(
  source.indexOf('let appMode = get(K.MODE, "vod");'),
  source.indexOf('function renderTabbar()')
);
const swipeHelper = source.slice(
  source.indexOf('const HOME_SWIPE_ORDER = ["vod", "music", "audio"];'),
  source.indexOf('function bindHomeSwipeNavigation()')
);

function setup() {
  const elements = new Map();
  const classes = (...initial) => {
    const values = new Set(initial);
    return {
      contains: (x) => values.has(x),
      add: (...xs) => xs.forEach((x) => values.add(x)),
      remove: (...xs) => xs.forEach((x) => values.delete(x)),
      toggle: (x, on) => (on ? values.add(x) : values.delete(x)),
    };
  };
  for (const id of ['modal', 'fsEpDrawer', 'playerLayer', 'searchHistPop', 'searchInput']) {
    elements.set('#' + id, { classList: classes('hidden'), value: '' });
  }
  const events = {};
  const calls = { back: 0, destroyed: 0, root: 0, previous: 0, cancelled: 0, exitedFullscreen: 0 };
  const history = {
    state: null,
    pushState(value) { this.state = value; },
    back() { calls.back++; },
  };
  const document = {
    body: { classList: classes(), style: {} },
    fullscreenElement: null,
    exitFullscreen() { calls.exitedFullscreen++; return Promise.resolve(); },
  };
  const noop = () => {};
  const context = {
    K: { MODE: 'mode' },
    get: (_k, d) => d,
    $,
    document,
    history,
    setTimeout: () => 1,
    clearTimeout() {},
    window: { addEventListener: (event, fn) => { events[event] = fn; }, scrollTo() {} },
    renderHome: () => calls.root++,
    renderLive: noop,
    renderWebdav: noop,
    renderMe: noop,
    renderMusicDiscover: noop,
    renderMusicPlayer: noop,
    renderMusicFav: noop,
    discoverList: [],
    syncSearchClear: noop,
    syncModeFab: noop,
    openFsEpDrawer: (on) => $('#fsEpDrawer').classList.toggle('hidden', !on),
    destroyPlayers: () => calls.destroyed++,
    setPlayerFullscreen: () => $('#playerLayer').classList.remove('is-fs'),
    hideSearchHistPop: () => $('#searchHistPop').classList.add('hidden'),
    ico: () => '<svg></svg>',
    esc: String,
  };
  function $(id) { return elements.get(id); }
  elements.set('#modalCancel', { click() { calls.cancelled++; $('#modal').classList.add('hidden'); } });
  vm.createContext(context);
  vm.runInContext(navigation + '\n' + swipeHelper, context);
  return {
    context,
    calls,
    history,
    document,
    events,
    $,
    run: (text) => vm.runInContext(text, context),
    show: (id) => $(id).classList.remove('hidden'),
  };
}

test('root delegates exit to Android even when stale browser entries exist', () => {
  const s = setup();
  s.history.state = { depth: 9 };
  assert.equal(s.context.window.__nhHandleBack(), false);
  assert.equal(s.calls.back, 0);
});

test('system back cancels an open modal dialog without navigating', () => {
  const s = setup();
  s.show('#modal');
  s.show('#playerLayer');
  assert.equal(s.context.requestAppBack(), true);
  assert.equal(s.calls.cancelled, 1);
  assert.equal(s.calls.back, 0);
});

test('fullscreen back exits fullscreen before closing video player', () => {
  const s = setup();
  s.show('#playerLayer');
  s.document.fullscreenElement = {};
  s.context.requestAppBack();
  assert.equal(s.calls.exitedFullscreen, 1);
  assert.equal(s.calls.destroyed, 0);
  assert.equal(s.calls.back, 0);
});

test('repeated presses consume only one pending history entry', () => {
  const s = setup();
  s.show('#playerLayer');
  s.history.state = { player: true };
  s.run('_playerPushed = true');
  s.context.requestAppBack();
  s.context.requestAppBack();
  assert.equal(s.calls.back, 1);
  s.events.popstate();
  assert.equal(s.context.requestAppBack(), false);
});

test('player closes and destroys playback without a second history pop', () => {
  const s = setup();
  s.show('#playerLayer');
  s.history.state = { player: true };
  s.run('_playerPushed = true');
  s.context.requestAppBack();
  s.events.popstate();
  assert.equal(s.calls.back, 1);
  assert.equal(s.calls.destroyed, 1);
  assert.equal(s.$('#playerLayer').classList.contains('hidden'), true);
});

test('nested detail back restores its parent and then the selected tab', () => {
  const s = setup();
  s.context.previous = () => s.calls.previous++;
  s.run('pushView(previous); pushView(() => {})');
  s.context.requestAppBack();
  s.events.popstate();
  assert.equal(s.calls.previous, 1);
  assert.equal(s.document.body.classList.contains('detail-view'), true);
  s.history.state = { depth: 1 };
  s.context.requestAppBack();
  s.events.popstate();
  assert.equal(s.calls.root, 1);
  assert.equal(s.document.body.classList.contains('detail-view'), false);
});

test('dual-module back returns from music search -> music home -> vod home -> exit, and swipe switches vod <-> music', () => {
  const s = setup();
  let switchedTo = null;
  let wentTo = null;
  s.run('appMode = "music"; currentRoute = "m_fav"; mIsSearch = false;');
  s.context.go = (r) => { wentTo = r; s.run(`currentRoute = ${JSON.stringify(r)}`); };
  s.context.switchMode = (m, r) => { switchedTo = [m, r]; s.run(`appMode = ${JSON.stringify(m)}; currentRoute = ${JSON.stringify(r)}`); };

  // 音乐子页退回曲库首屏
  assert.equal(s.context.requestAppBack(), true);
  assert.equal(wentTo, 'm_discover');

  // 搜歌后点歌进入 m_player 播放，按返回应先回到搜索结果页并保留 mIsSearch 与 discoverList
  s.run('currentRoute = "m_player"; mIsSearch = true; discoverList = [{ id: "1", name: "晴天" }];');
  assert.equal(s.context.requestAppBack(), true);
  assert.equal(wentTo, 'm_discover');
  assert.equal(s.run('mIsSearch'), true);
  assert.equal(s.run('discoverList.length'), 1);

  // 在搜索结果页再次按返回，才清空搜索状态退回曲库推荐
  assert.equal(s.context.requestAppBack(), true);
  assert.equal(s.run('mIsSearch'), false);
  assert.equal(s.run('discoverList.length'), 0);

  // 音乐首屏退回影视首屏，再按返回触发双按退出
  assert.equal(s.context.requestAppBack(), true);
  assert.deepEqual(switchedTo, ['vod', 'home']);
  assert.equal(s.context.requestAppBack(), false);

  // 左右滑切手势支持 vod <-> music <-> audio 三大模块切换
  assert.equal(s.context.resolveHomeSwipeMode('vod', -120, 10, 220), 'music');
  assert.equal(s.context.resolveHomeSwipeMode('music', 120, 10, 220), 'vod');
  assert.equal(s.context.resolveHomeSwipeMode('music', -120, 10, 220), 'audio');
  assert.equal(s.context.resolveHomeSwipeMode('audio', 120, 10, 220), 'music');
  assert.equal(s.context.resolveHomeSwipeMode('audio', -120, 10, 220), '');
});
