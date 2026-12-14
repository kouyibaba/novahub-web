const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('app.js', 'utf8');
const block = source.slice(source.indexOf('const _watchPrefs ='), source.indexOf('/* ============ 初始化固定控件'));

function harness(native = {}) {
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', style: {}, scrollTop: 0,
      classList: { contains: () => true, toggle() {}, add() {}, remove() {} },
      addEventListener(name, fn) { this['on' + name] = fn; }, querySelectorAll: () => [], click() { this.onclick?.(); } });
    return elements.get(id);
  };
  const messages = [], modals = [], requests = [];
  const ctx = {
    NH: { user: { id: 7 }, token: 'session-a', cfg: {} }, window: { NovaNative: native },
    document: { querySelectorAll: () => [] }, URL, Map, Set, console, setTimeout, clearTimeout,
    get: (_key, fallback) => fallback, set() {}, esc: String, ico: () => '',
    resolveApiMediaUrl: (url) => url, $: (selector) => element(selector),
    toast: (message) => messages.push(message),
    modal: (title, html) => { modals.push({ title, html }); element('#modalBody').innerHTML = html; return new Promise(() => {}); },
    openAuthModal() { ctx.authOpened = true; }, hasActiveAccess: () => true,
    nhApi: async (path, method, body) => { requests.push({ path, method, body }); return { ok: true, unread_count: 0, items: [] }; },
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  return { ctx, messages, modals, requests, element, run: (code) => vm.runInContext(code, ctx) };
}
const item = (revision = 1, id = 12) => ({ id, revision, event_key: `node-a:${id}:${revision}`, item_type: 'vod', item_key: 'show', title: '新剧集', message: `更新${revision}`, read: false, created_at: 100, meta: { srcId: 's', id: 'v' } });
const digest = (event, unread = 2) => ({ source_id: 'node-a', user_id: 7, unread_count: unread, latest_item: event, recent_items: [event], latest_popup: null, banners: [] });

test('legacy reminders use event revision, not unread count, and reset for a different account', () => {
  const shown = [];
  const h = harness({ showLocalNotification: (...args) => shown.push(args) });
  h.ctx.applyNotifDigest(digest(item(), 2));
  h.ctx.applyNotifDigest(digest(item(), 1));
  h.ctx.applyNotifDigest(digest(item(2), 1));
  h.ctx.applyNotifDigest(digest(item(2), 0));
  h.ctx.applyNotifDigest(digest(item(3), 1));
  assert.equal(shown.length, 3, 'same ID revision is new; count-only change is not');
  h.ctx.NH.user = { id: 8 }; h.ctx.NH.token = 'session-b';
  h.ctx.applyNotifDigest({ ...digest(item(3), 1), user_id: 8 });
  assert.equal(shown.length, 4);
});

test('new native bridge receives every event including non-popup updates and no legacy duplicate', () => {
  const published = [], legacy = [];
  const h = harness({ publishNotifications: (json) => published.push(JSON.parse(json)), showLocalNotification: (...args) => legacy.push(args) });
  h.ctx.applyNotifDigest({ ...digest(item()), recent_items: [item(), item(2, 13)] });
  assert.equal(published.length, 1);
  assert.deepEqual(published[0].recent_items.map((x) => x.event_key), ['node-a:12:1', 'node-a:13:2']);
  assert.equal(published[0].user_id, 7);
  assert.equal(legacy.length, 0);
});

test('failed single read preserves unread UI and succeeds on retry with revision and native cancellation', async () => {
  const cleared = [];
  const h = harness({ clearNotifications: (json) => cleared.push(JSON.parse(json)) });
  const event = item(4);
  h.ctx.applyNotifDigest({ ...digest(event), banners: [event] });
  h.ctx.nhApi = async () => { throw new Error('offline'); };
  await h.ctx.markSingleNotifRead(event);
  assert.equal(event.read, false);
  assert.equal(h.run('_notifDigest.banners.length'), 1);
  h.ctx.nhApi = async (path, method, body) => { h.requests.push({ path, method, body }); return { ok: true, unread_count: 1 }; };
  await h.ctx.markSingleNotifRead(event);
  assert.equal(event.read, true);
  assert.equal(h.requests[0].body.revision, 4);
  assert.deepEqual(cleared.at(-1), { ids: [12], revisions: { 12: 4 } });
});

test('malformed or stale-revision read success does not consume an unread item', async () => {
  const h = harness();
  for (const response of [{}, { ok: true }, { ok: true, unread_count: 1, applied: false }]) {
    const event = item(2);
    h.ctx.nhApi = async () => response;
    await h.ctx.markSingleNotifRead(event);
    assert.equal(event.read, false);
  }
});

test('center opens before network completes, pages beyond fifty, and keeps detail return context', async () => {
  const h = harness();
  let resolve;
  h.ctx.nhApi = (path) => path.includes('/prefs') ? Promise.resolve({ items: [] }) : new Promise((r) => { resolve = r; });
  h.ctx.openNotificationCenter();
  assert.equal(h.modals.length, 1, 'loading modal must be immediate');
  assert.match(h.modals[0].html, /加载/);
  resolve({ source_id: 'node-a', user_id: 7, items: [item()], unread_count: 2, has_more: true, next_cursor: 'page-two' });
  await new Promise(setImmediate);
  h.ctx.nhApi = async (path) => { h.requests.push({ path }); return { source_id: 'node-a', user_id: 7, items: [item(1, 51)], unread_count: 2, has_more: false, next_cursor: null }; };
  await h.ctx.loadNotificationPage(true);
  assert.match(h.requests[0].path, /cursor=page-two/);
  assert.equal(h.run('_notifCenter.items.length'), 2);
  h.element('#notifModalList').scrollTop = 123;
  h.ctx.showNotificationDetail(h.run('_notifCenter.items[1]'));
  h.ctx.returnToNotificationList();
  assert.equal(h.run('_notifCenter.items.length'), 2);
  assert.equal(h.element('#notifModalList').scrollTop, 123);
});

test('native target is acknowledged while logged out and retained for login', async () => {
  const h = harness();
  h.ctx.NH.user = null; h.ctx.NH.token = '';
  assert.equal(h.ctx.window.__nhOpenNotifications(51), true);
  assert.equal(h.ctx.window.__nhNotificationsReady, true);
  assert.equal(h.run('_pendingNotificationId'), 51);
  h.ctx.NH.user = { id: 7 }; h.ctx.NH.token = 'session-b';
  h.ctx.nhApi = async () => ({ items: [item(1, 51)], unread_count: 1, source_id: 'node-a', user_id: 7 });
  await h.ctx.refreshNotifications(true);
  await new Promise(setImmediate);
  assert.equal(h.run('_notifCenter.detail.id'), 51);
});

test('API rejects a never-settling fetch by deadline and rejects malformed success JSON', async () => {
  const api = source.slice(source.indexOf('async function nhApi('), source.indexOf('/* ============ 在线状态'));
  const ctx = { NH: { token: '' }, fetch: () => new Promise(() => {}), AbortController, setTimeout, clearTimeout };
  vm.createContext(ctx); vm.runInContext(api, ctx);
  await assert.rejects(ctx.nhApi('/api/notifications', 'GET', null, 10), /超时|timeout/i);
  ctx.fetch = async () => ({ ok: true, json: async () => { throw new Error('bad json'); } });
  await assert.rejects(ctx.nhApi('/api/notifications', 'GET', null, 50), /JSON|数据|json/i);
});

test('opening the page preserves native delivered alerts and logout clears messages and pending modal', async () => {
  const cleared = [];
  const h = harness({ clearNotifications: (json) => cleared.push(JSON.parse(json)) });
  h.ctx.applyNotifDigest(digest(item()));
  assert.equal(cleared.length, 0, 'first page digest must not cancel background-delivered notifications');
  h.ctx.openNotificationCenter();
  h.ctx.NH.user = null; h.ctx.NH.token = '';
  await h.ctx.refreshNotifications();
  assert.deepEqual(cleared.at(-1), { all: true });
  assert.equal(h.run('_notifCenter.open'), false);
  assert.equal(h.run('_notifData.items.length'), 0);
});

test('unread paging sends server filter and a failed page retains cursor for retry', async () => {
  const h = harness();
  h.ctx.openNotificationCenter();
  await new Promise(setImmediate);
  h.run('_notifCenter.filter = "unread"; _notifCenter.cursor = "next/51"; _notifCenter.hasMore = true');
  h.ctx.nhApi = async (path) => { h.requests.push({ path }); throw new Error('network down'); };
  assert.equal(await h.ctx.loadNotificationPage(true), false);
  assert.match(h.requests.at(-1).path, /unread=1&cursor=next%2F51/);
  assert.equal(h.run('_notifCenter.cursor'), 'next/51');
  assert.match(h.element('#modalBody').innerHTML, /重试/);
  h.ctx.nhApi = async () => ({ items: [item(3)], unread_count: 1, has_more: false });
  assert.equal(await h.ctx.loadNotificationPage(true), true);
  assert.equal(h.run('_notifCenter.items[0].revision'), 3);
});

test('late response from a previous account cannot populate current message UI', async () => {
  const h = harness();
  let release;
  h.ctx.nhApi = () => new Promise((resolve) => { release = resolve; });
  const refresh = h.ctx.refreshNotifications();
  h.ctx.NH.token = 'other-account'; h.ctx.NH.user = { id: 8 };
  release({ ...digest(item()), items: [item()] });
  await refresh;
  assert.equal(h.run('_notifData.items.length'), 0);
  h.ctx.applyNotifDigest(digest(item()));
  assert.equal(h.run('_notifData.items.length'), 0);
});

test('permission status reports app-level disablement and offers native settings without breaking web', () => {
  const h = harness({ getNotificationStatus: () => JSON.stringify({ app_enabled: false }), openNotificationSettings() {} });
  assert.match(h.ctx.notificationPermissionHtml(), /未开启|已关闭/);
  assert.match(h.ctx.notificationPermissionHtml(), /notifSettingsBtn/);
  h.ctx.window.NovaNative = null;
  assert.match(h.ctx.notificationPermissionHtml(), /网页版/);
});

test('bulk read does not mutate UI after failure and cancels system alerts after confirmed success', async () => {
  const cleared = [];
  const h = harness({ clearNotifications: (json) => cleared.push(JSON.parse(json)) });
  h.ctx.applyNotifDigest(digest(item()));
  h.run('_notifCenter.items = [{ id: 12, revision: 1, read: false }]');
  h.ctx.nhApi = async () => { throw new Error('offline'); };
  assert.equal(await h.ctx.markAllNotificationsRead(), false);
  assert.equal(h.run('_notifCenter.items[0].read'), false);
  h.ctx.nhApi = async (path, method, body) => { h.requests.push({ path, method, body }); return { ok: true, unread_count: 0, read_items: [{ id: 12, revision: 1 }] }; };
  assert.equal(await h.ctx.markAllNotificationsRead(), true);
  assert.equal(h.requests[0].body.action, 'all');
  assert.equal(h.run('_notifCenter.items[0].read'), true);
  assert.deepEqual(cleared.at(-1), { ids: [12], revisions: { 12: 1 } });
});

test('foreground heartbeat is single-flight but login of another account does not wait for an old request', async () => {
  const start = source.indexOf('let _lastCloudPullAt =');
  const end = source.indexOf('function sanitizeDownloadName(', start);
  const pending = [], received = [], schedules = [];
  const ctx = { NH: { user: { id: 7 }, token: 'a' }, getDeviceId: () => 'device', getDeviceInfo: () => 'web', isAppClient: () => false,
    document: { visibilityState: 'visible' }, setInterval: (fn, ms) => schedules.push({ fn, ms }),
    _notifSourceId: '', notificationResponseIsCurrent: (token) => ctx.NH.token === token,
    applyNotifDigest: (data) => received.push(data),
    nhApi: (path, method, body) => new Promise((resolve) => pending.push({ path, method, body, resolve })) };
  vm.createContext(ctx); vm.runInContext(source.slice(start, end), ctx);
  const first = ctx.sendPresenceHeartbeat(); const same = ctx.sendPresenceHeartbeat();
  assert.equal(pending.length, 1);
  assert.equal(schedules[0].ms, 15000);
  ctx.NH.token = 'b'; ctx.NH.user = { id: 8 };
  const second = ctx.sendPresenceHeartbeat();
  assert.equal(pending.length, 2);
  pending[0].resolve({ notif_digest: { user_id: 7 } }); pending[1].resolve({ notif_digest: { user_id: 8 } });
  await Promise.all([first, same, second]);
  assert.deepEqual(received, [{ user_id: 8 }]);
});

function useRealModal(h) {
  h.ctx.syncOverlayHost = () => {};
  vm.runInContext(source.slice(source.indexOf('function modal('), source.indexOf('const CORS_PROXIES')), h.ctx);
}

test('system back from notification detail restores the same center, then closes on the next back', async () => {
  const h = harness(); useRealModal(h);
  h.ctx.openNotificationCenter();
  await new Promise(setImmediate);
  h.ctx.showNotificationDetail(item());
  h.element('#modalCancel').click();
  await new Promise(setImmediate);
  assert.equal(h.run('_notifCenter.detail'), null);
  assert.equal(h.run('_notifCenter.open'), true);
  h.element('#modalCancel').click();
  await new Promise(setImmediate);
  assert.equal(h.run('_notifCenter.open'), false);
});

test('direct-target detail returns to a complete center list and cancelling a failed target prevents automatic reopening', async () => {
  const h = harness(); useRealModal(h);
  h.ctx.nhApi = async (path) => { h.requests.push({ path }); return { items: path.includes('id=51') ? [item(1, 51)] : [item(), item(1, 51)], unread_count: 2 }; };
  h.ctx.window.__nhOpenNotifications(51);
  await new Promise(setImmediate);
  h.ctx.returnToNotificationList();
  await new Promise(setImmediate);
  assert.equal(h.run('_notifCenter.items.length'), 2);
  h.element('#modalOk').click();
  await new Promise(setImmediate);
  h.ctx.nhApi = async () => { throw new Error('unavailable'); };
  h.ctx.window.__nhOpenNotifications(99);
  await new Promise(setImmediate);
  h.element('#modalOk').click();
  await new Promise(setImmediate);
  assert.equal(h.run('_pendingNotificationId'), 0);
});

test('source identity changes reset previous cursor without silently closing the center', async () => {
  const h = harness();
  h.ctx.applyNotifDigest(digest(item()));
  h.ctx.openNotificationCenter();
  await new Promise(setImmediate);
  h.run('_notifCenter.cursor = "old-db-cursor"');
  h.ctx.applyNotifDigest({ ...digest(item()), source_id: 'replacement-db' });
  assert.equal(h.run('_notifCenter.cursor'), null);
  assert.equal(h.run('_notifCenter.open'), true);
});

test('late read and refresh responses from a replaced database cannot clear current source notifications', async () => {
  const cleared = [];
  const h = harness({ clearNotifications: (json) => cleared.push(JSON.parse(json)) });
  h.ctx.applyNotifDigest(digest(item()));
  const pending = [];
  h.ctx.nhApi = () => new Promise((resolve) => pending.push(resolve));
  const oldItem = item();
  const read = h.ctx.markSingleNotifRead(oldItem);
  const refresh = h.ctx.refreshNotifications();
  h.ctx.applyNotifDigest({ ...digest(item(2)), source_id: 'replacement-db' });
  const clearedBefore = cleared.length;
  pending[0]({ ok: true, unread_count: 0 });
  pending[1]({ ...digest(item()), items: [item()] });
  await Promise.all([read, refresh]);
  assert.equal(oldItem.read, false);
  assert.equal(cleared.length, clearedBefore);
  assert.equal(h.run('_notifSourceId'), 'replacement-db');
});

test('bulk-read snapshot and native revision guards preserve updates arriving during the read request', async () => {
  const cleared = [];
  const h = harness({ clearNotifications: (json) => cleared.push(JSON.parse(json)) });
  h.ctx.applyNotifDigest(digest(item()));
  h.ctx.first = item(); h.run('_notifCenter.items = [first]');
  let finish;
  h.ctx.nhApi = () => new Promise((resolve) => { finish = resolve; });
  const read = h.ctx.markAllNotificationsRead();
  h.ctx.updated = item(2); h.run('_notifCenter.items = [updated]');
  finish({ ok: true, unread_count: 0, read_items: [{ id: 12, revision: 1 }] });
  await read;
  assert.equal(h.ctx.updated.read, false);
  assert.deepEqual(cleared.at(-1), { ids: [12], revisions: { 12: 1 } });
  h.ctx.applyNotifDigest(digest(item(), 0));
  assert.equal(cleared.some((payload) => payload.all), false, 'a count-only digest must not withdraw a newer native event');
});

test('invalid native permission status degrades to unknown and older backend empty digest still identifies the native account', () => {
  const published = [];
  const h = harness({ getNotificationStatus: () => 'null', publishNotifications: (json) => published.push(JSON.parse(json)) });
  assert.match(h.ctx.notificationPermissionHtml(), /无法|不支持|未知/);
  h.ctx.applyNotifDigest({ unread_count: 0, recent_items: [] });
  assert.equal(published.length, 1);
  assert.equal(published[0].source_id, 'legacy-primary');
  assert.equal(published[0].user_id, 7);
});

test('late heartbeat from a replaced source cannot reset or cancel the current source', async () => {
  const cleared = [], published = [];
  const h = harness({ clearNotifications: (json) => cleared.push(JSON.parse(json)), publishNotifications: (json) => published.push(JSON.parse(json)) });
  h.ctx.applyNotifDigest(digest(item()));
  Object.assign(h.ctx, { getDeviceId: () => 'device', getDeviceInfo: () => 'web', isAppClient: () => false, setInterval() {} });
  vm.runInContext(source.slice(source.indexOf('let _lastCloudPullAt ='), source.indexOf('function sanitizeDownloadName(')), h.ctx);
  let finish;
  h.ctx.nhApi = () => new Promise((resolve) => { finish = resolve; });
  const heartbeat = h.ctx.sendPresenceHeartbeat();
  h.ctx.applyNotifDigest({ ...digest({ ...item(), event_key: 'replacement-db:12:1' }), source_id: 'replacement-db' });
  const clearsBefore = cleared.length, publishedBefore = published.length;
  finish({ notif_digest: digest(item()) });
  await heartbeat;
  assert.equal(h.run('_notifSourceId'), 'replacement-db');
  assert.equal(cleared.length, clearsBefore);
  assert.equal(published.length, publishedBefore);
});

test('late read counts preserve a newer event already observed by the heartbeat', async () => {
  for (const all of [false, true]) {
    const h = harness();
    const first = item();
    h.ctx.applyNotifDigest(digest(first, 1));
    h.ctx.first = first; h.run('_notifCenter.items = [first]');
    let finish;
    h.ctx.nhApi = () => new Promise((resolve) => { finish = resolve; });
    const read = all ? h.ctx.markAllNotificationsRead() : h.ctx.markSingleNotifRead(first);
    const newer = item(1, 13);
    h.ctx.applyNotifDigest(digest(newer, 1));
    finish({ ok: true, applied: true, unread_count: 0, read_items: [{ id: 12, revision: 1 }] });
    await read;
    assert.equal(first.read, true);
    assert.equal(newer.read, false);
    assert.equal(h.run('_notifData.unread_count'), 1, all ? 'bulk read' : 'single read');
    assert.equal(h.element('#notifBadge').textContent, '1');
  }
});

test('each fetched page publishes unread events beyond the twenty-item digest with identity', () => {
  const published = [];
  const h = harness({ publishNotifications: (json) => published.push(JSON.parse(json)) });
  const events = Array.from({ length: 55 }, (_,n) => item(1, 55 - n));
  const d = { ...digest(events[0], 55), recent_items: events.slice(0, 20) };
  h.ctx.acceptNotificationResponse({ source_id: 'node-a', user_id: 7, unread_count: 55, items: events.slice(0, 50), digest: d, has_more: true, next_cursor: 'next' });
  h.ctx.acceptNotificationResponse({ source_id: 'node-a', user_id: 7, unread_count: 55, items: [...events.slice(50), { ...item(1, 99), read: true }], digest: d });
  const delivered = new Set(published.flatMap((payload) => (payload.items || payload.recent_items || []).map((event) => event.id)));
  assert.equal(delivered.size, 55);
  assert.equal(delivered.has(1), true);
  assert.equal(delivered.has(99), false);
  assert.equal(published.every((payload) => payload.source_id === 'node-a' && payload.user_id === 7), true);
});

test('read badge counts one message when a newer revision of another known message arrives', async () => {
  const h = harness(), first = item(), second = item(1, 13);
  h.ctx.applyNotifDigest(digest(first, 2));
  h.ctx.first = first; h.ctx.second = second; h.run('_notifCenter.items = [first, second]');
  let finish;
  h.ctx.nhApi = () => new Promise((resolve) => { finish = resolve; });
  const read = h.ctx.markSingleNotifRead(first);
  h.ctx.applyNotifDigest(digest(item(2, 13), 1));
  finish({ ok: true, applied: true, unread_count: 1, read_items: [{ id: 12, revision: 1 }] });
  await read;
  assert.equal(h.run('_notifData.unread_count'), 1);
});

for (const all of [false, true]) {
  test(`${all ? 'bulk' : 'single'} confirmed read consumes older cached revisions and preserves newer ones`, async () => {
    for (const newUpdate of [false, true]) {
      const h = harness(), old = item(1), confirmed = item(2), newer = item(3);
      h.ctx.applyNotifDigest(digest(confirmed, 1));
      h.ctx.old = old; h.run('_notifCenter.items = [old]');
      let finish;
      h.ctx.nhApi = () => new Promise((resolve) => { finish = resolve; });
      const read = all ? h.ctx.markAllNotificationsRead() : h.ctx.markSingleNotifRead(confirmed);
      if (newUpdate) h.ctx.applyNotifDigest(digest(newer, 1));
      h.run('_notifDigest.banners = [old]; _notifDigest.latest_popup = old');
      finish({ ok: true, applied: true, unread_count: 0, read_items: [{ id: 12, revision: 2 }] });
      await read;
      assert.equal(old.read, true, 'old list entry must no longer remain unread');
      if (!all || !newUpdate) assert.equal(confirmed.read, true);
      assert.equal(newer.read, false, 'a revision newer than the read acknowledgement stays unread');
      assert.equal(h.run('_notifData.unread_count'), newUpdate ? 1 : 0);
      assert.equal(h.run('_notifDigest.banners.length'), 0);
      assert.equal(h.run('_notifDigest.latest_popup'), null);
    }
  });
}

test('bulk read clears exhausted unread pagination but keeps it when unread messages remain', async () => {
  for (const scenario of [{ serverUnread: 0, newUpdate: false }, { serverUnread: 0, newUpdate: true }, { serverUnread: 1, newUpdate: false }]) {
    const h = harness(), first = item();
    h.ctx.applyNotifDigest(digest(first, 1));
    h.ctx.first = first;
    h.run('_notifCenter.items = [first]; _notifCenter.filter = "unread"; _notifCenter.cursor = "next-page"; _notifCenter.hasMore = true');
    let finish;
    h.ctx.nhApi = () => new Promise((resolve) => { finish = resolve; });
    const read = h.ctx.markAllNotificationsRead();
    if (scenario.newUpdate) h.ctx.applyNotifDigest(digest(item(1, 13), 1));
    finish({ ok: true, applied: true, unread_count: scenario.serverUnread, read_items: [{ id: 12, revision: 1 }] });
    await read;
    const exhausted = scenario.serverUnread === 0 && !scenario.newUpdate;
    assert.equal(h.run('_notifCenter.hasMore'), !exhausted);
    assert.equal(h.run('_notifCenter.cursor'), exhausted ? null : 'next-page');
  }
});
