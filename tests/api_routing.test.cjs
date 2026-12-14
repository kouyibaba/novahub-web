const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function bootstrap(page, responder, hostname = 'kouyibaba.github.io', quickDeadline = false) {
  const calls = [];
  const timers = new Set();
  const ctx = {
    URL, Headers, Response, AbortController, console,
    location: { hostname, href: `https://${hostname}/novahub-web/${page}`, origin: `https://${hostname}` },
    performance: { now: () => Date.now() },
    CustomEvent: class { constructor(type, props) { this.type = type; this.detail = props?.detail; } },
    dispatchEvent() {}, document: { getElementById() { return null; } },
    setTimeout(fn, ms) { const t = setTimeout(fn, quickDeadline && ms === 6000 ? 10 : ms); if (!quickDeadline || ms !== 6000) t.unref(); timers.add(t); return t; },
    clearTimeout(t) { clearTimeout(t); timers.delete(t); },
    async fetch(input, init) { calls.push({ url: String(input), method: init?.method || 'GET' }); return responder(String(input), init); },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  if (fs.existsSync('api_routing.js')) vm.runInContext(fs.readFileSync('api_routing.js', 'utf8'), ctx);
  const scripts = [...fs.readFileSync(page, 'utf8').matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  vm.runInContext(scripts.find(s => s[1].trim())[1], ctx);
  return { ctx, calls, cleanup() { for (const t of timers) clearTimeout(t); } };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function endpoints(url, init) {
  if (url.startsWith('./endpoint.json')) return json({ url: 'https://primary.example' });
  if (url.startsWith('./endpoint-43.json')) return json({ url: 'https://backup.example' });
  if (url.includes('/api/config')) return json({});
  return null;
}

for (const page of ['admin.html']) {
  test(`${page}: public announcements and account policy never come from the backup database`, async () => {
    const app = bootstrap(page, (url, init) => {
      if (url === 'https://primary.example/api/config') return json({}, 503);
      if (url === 'https://backup.example/api/config') return json({ public_announcements: [{ id: 'withdrawn' }] });
      return endpoints(url, init) || json({});
    });
    try {
      assert.equal((await app.ctx.fetch('/api/config')).status, 503);
      assert.equal(app.calls.filter(x => x.url === 'https://backup.example/api/config').length, 0);
    } finally { app.cleanup(); }
  });

  test(`${page}: a failed state mutation is never replayed on the independent backup database`, async () => {
    const app = bootstrap(page, (url, init) => endpoints(url, init) || json({ error: 'down' }, url.startsWith('https://primary.') ? 503 : 200));
    try {
      const response = await app.ctx.fetch('/api/notifications/read', { method: 'POST', body: '{"id":2}' });
      assert.equal(response.status, 503);
      assert.deepEqual(app.calls.filter(x => x.url.endsWith('/api/notifications/read')).map(x => x.url), ['https://primary.example/api/notifications/read']);
    } finally { app.cleanup(); }
  });

  test(`${page}: media failover does not move account reads to the backup`, async () => {
    const app = bootstrap(page, (url, init) => {
      const ep = endpoints(url, init); if (ep) return ep;
      if (url === 'https://primary.example/api/vod/search?q=test') return json({}, 503);
      return json({});
    });
    try {
      assert.equal((await app.ctx.fetch('/api/vod/search?q=test')).status, 200);
      await app.ctx.fetch('/api/auth/me');
      assert.equal(app.calls.filter(x => x.url.endsWith('/api/auth/me'))[0].url, 'https://primary.example/api/auth/me');
      assert.ok(app.calls.some(x => x.url === 'https://backup.example/api/vod/search?q=test'));
    } finally { app.cleanup(); }
  });

  test(`${page}: caller cancellation must not trigger media failover`, async () => {
    const app = bootstrap(page, (url, init) => {
      const ep = endpoints(url, init); if (ep) return ep;
      if (init?.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
      return json({});
    });
    try {
      const aborter = new AbortController(); aborter.abort();
      await assert.rejects(app.ctx.fetch('/api/vod/search?q=cancel', { signal: aborter.signal }), { name: 'AbortError' });
      assert.equal(app.calls.filter(x => x.url === 'https://backup.example/api/vod/search?q=cancel').length, 0);
    } finally { app.cleanup(); }
  });

  test(`${page}: an unavailable primary descriptor does not authorize backup state writes`, async () => {
    const app = bootstrap(page, (url, init) => {
      if (url.startsWith('./endpoint.json')) return json({}, 503);
      return endpoints(url, init) || json({});
    });
    try {
      const response = await app.ctx.fetch('/api/admin/messages', { method: 'POST', body: '{}' });
      assert.equal(response.status, 503);
      assert.equal(app.calls.filter(x => x.url.includes('/api/admin/messages')).length, 0);
    } finally { app.cleanup(); }
  });

  test(`${page}: a stalled endpoint body cannot block the notification center forever`, async () => {
    const app = bootstrap(page, (url, init) => {
      if (url.startsWith('./endpoint.json')) return { ok: true, json: () => new Promise(() => {}) };
      return endpoints(url, init) || json({});
    }, 'kouyibaba.github.io', true);
    try {
      const result = await Promise.race([
        app.ctx.fetch('/api/notifications'),
        new Promise(resolve => { const timer = setTimeout(() => resolve(null), 150); timer.unref(); }),
      ]);
      assert.ok(result, 'descriptor deadline must cover both response headers and JSON body');
      assert.equal(result.status, 503);
    } finally { app.cleanup(); }
  });

  test(`${page}: explicit URLs for a known backup cannot bypass the account authority`, async () => {
    const app = bootstrap(page, (url, init) => endpoints(url, init) || json({}));
    try {
      await app.ctx.fetch('https://backup.example/api/notifications?limit=50');
      assert.equal(app.calls.filter(x => x.url.includes('/api/notifications'))[0].url,
        'https://primary.example/api/notifications?limit=50');
    } finally { app.cleanup(); }
  });
}

test('direct backend hosting preserves same-origin requests', async () => {
  const app = bootstrap('index.html', () => json({}), 'localhost');
  try {
    await app.ctx.fetch('/api/auth/me');
    assert.deepEqual(app.calls.map(x => x.url), ['/api/auth/me']);
  } finally { app.cleanup(); }
});

test('V3 index keeps media browsing local; admin retains server routing', () => {
  assert.doesNotMatch(fs.readFileSync('index.html','utf8'), /api_routing\.js|endpoint\.json/);
  assert.match(fs.readFileSync('admin.html','utf8'), /api_routing\.js/);
});
