const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('admin.html', 'utf8');
const body = html.slice(html.indexOf('async function api('), html.indexOf('\nfunction logout()', html.indexOf('async function api(')));

test('admin request deadline covers a stalled response body and releases the operation', async () => {
  const context = {
    token: 'fixture', AbortController, clearTimeout, logout() {},
    setTimeout(fn) { return setTimeout(fn, 5); },
    fetch: async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }),
  };
  vm.createContext(context); vm.runInContext(body, context);
  const outcome = await Promise.race([
    context.api('/api/admin/messages').then(() => 'success', err => err.message),
    new Promise(resolve => setTimeout(() => resolve('hung'), 80)),
  ]);
  assert.notEqual(outcome, 'hung');
  assert.match(outcome, /超时/);
});

test('admin mutation timeout does not replay or log out the account', async () => {
  let calls = 0, logouts = 0;
  const context = {
    token: 'fixture', AbortController, clearTimeout,
    logout() { logouts++; }, setTimeout(fn) { return setTimeout(fn, 5); },
    fetch: () => { calls++; return new Promise(() => {}); },
  };
  vm.createContext(context); vm.runInContext(body, context);
  const outcome = await Promise.race([
    context.api('/api/admin/messages', 'POST', {}).then(() => 'success', err => err.message),
    new Promise(resolve => setTimeout(() => resolve('hung'), 80)),
  ]);
  assert.match(outcome, /超时/);
  assert.equal(calls, 1); assert.equal(logouts, 0);
});
