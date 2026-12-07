/* User state has one authority; only repeatable media reads may use a backup. */
(function (root) {
  'use strict';
  function install(w) {
    const original = w.fetch.bind(w);
    w.__NH_API_BASE__ = '';
    w.__NH_STATE_BASE__ = '';
    w.__NH_API_NODES__ = [];
    w.__NH_ACTIVE_NODE__ = '';
    w.__NH_LAST_LATENCY__ = null;
    if (!w.location.hostname.endsWith('github.io')) {
      w.__NH_REFRESH_ENDPOINT__ = async () => '';
      return;
    }
    let refreshing = null;
    let lastRefresh = 0;
    let lastPrimaryUrl = '';
    let failoverAt = 0;
    const RECOVER_COOLDOWN_MS = 60000;
    function endpointUrl(value) {
      try {
        const u = new URL(String(value || ''));
        if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return '';
        return u.href.replace(/\/+$/, '');
      } catch { return ''; }
    }
    async function bounded(url, init, timeout, consume) {
      const controller = new AbortController();
      const upstream = init && init.signal;
      const abort = () => controller.abort(upstream.reason);
      if (upstream) {
        if (upstream.aborted) abort();
        else upstream.addEventListener('abort', abort, { once: true });
      }
      let timer;
      try {
        return await Promise.race([
          original(url, { ...init, signal: controller.signal }).then(r => consume ? consume(r) : r),
          new Promise((_, reject) => {
            timer = w.setTimeout(() => {
              controller.abort();
              const e = new Error('连接超时，请重试'); e.name = 'TimeoutError'; reject(e);
            }, timeout);
          }),
        ]);
      } finally {
        w.clearTimeout(timer);
        if (upstream) upstream.removeEventListener('abort', abort);
      }
    }
    async function readEndpoint(file, tag) {
      try {
        const data = await bounded('./' + file + '?t=' + Date.now(), { cache: 'no-store' }, 6000,
          r => r.ok ? r.json() : null);
        const url = endpointUrl(data && data.url);
        return url ? { url, tag } : null;
      } catch { return null; }
    }
    function setMediaNode(item) {
      if (!item) return;
      const changed = w.__NH_API_BASE__ !== item.url || w.__NH_ACTIVE_NODE__ !== item.tag;
      w.__NH_API_BASE__ = item.url;
      w.__NH_ACTIVE_NODE__ = item.tag;
      if (item.tag === 'tablet') failoverAt = 0;
      else failoverAt = Date.now();
      if (changed && typeof w.dispatchEvent === 'function') {
        w.dispatchEvent(new w.CustomEvent('nh:node-change', { detail: item.tag }));
      }
    }
    function refresh(force) {
      if (refreshing) return refreshing;
      if (!force && Date.now() - lastRefresh < 15000) return Promise.resolve(w.__NH_API_BASE__);
      refreshing = (async () => {
        const [primary, backup] = await Promise.all([
          readEndpoint('endpoint.json', 'tablet'), readEndpoint('endpoint-43.json', 'server43'),
        ]);
        const primaryChanged = !!(primary && primary.url !== lastPrimaryUrl);
        if (primary) {
          w.__NH_STATE_BASE__ = primary.url;
          lastPrimaryUrl = primary.url;
        }
        const seen = new Set();
        const nodes = [primary, backup].filter(n => n && !seen.has(n.url) && seen.add(n.url));
        if (nodes.length) {
          w.__NH_API_NODES__ = nodes;
          const activeMissing = !nodes.some(n => n.url === w.__NH_API_BASE__);
          const shouldRecoverPrimary = Boolean(
            primary && w.__NH_ACTIVE_NODE__ !== 'tablet' &&
            (force || primaryChanged || Date.now() - failoverAt >= RECOVER_COOLDOWN_MS)
          );
          if (activeMissing || shouldRecoverPrimary) {
            setMediaNode(primary || nodes[0]);
          }
        }
        lastRefresh = Date.now();
        return w.__NH_API_BASE__;
      })().finally(() => { refreshing = null; });
      return refreshing;
    }
    w.__NH_REFRESH_ENDPOINT__ = () => refresh(true);
    const ready = refresh(true);
    function unavailable() {
      return new Response(JSON.stringify({
        error: '账号与消息服务暂时无法连接，请稍后重试', code: 'STATE_SERVICE_UNAVAILABLE',
      }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    }
    function requestPath(input) {
      if (typeof input !== 'string') return null;
      if (/^\/(api|kw|proxy)(\/|\?|$)/.test(input)) return input;
      try {
        const u = new URL(input, w.location.href);
        const origins = [w.location.origin, w.__NH_STATE_BASE__, ...w.__NH_API_NODES__.map(n => n.url)]
          .filter(Boolean).map(s => new URL(s).origin);
        if (origins.includes(u.origin) && /^\/(api|kw|proxy)(\/|$)/.test(u.pathname)) return u.pathname + u.search;
      } catch {}
      return null;
    }
    function mediaRead(path, init) {
      const method = String((init && init.method) || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') return false;
      return /^\/(?:kw(?:\?|$)|proxy(?:\?|$)|api\/(?:vod\/|novel\/|live\/|media\/))/.test(path);
    }
    const retryable = status => [502, 503, 504, 530].includes(status);
    async function send(base, path, init) {
      const start = Date.now();
      try { return await original(base + path, init); }
      finally { w.__NH_LAST_LATENCY__ = Date.now() - start; }
    }
    w.fetch = async function (input, init) {
      await ready;
      if (init && init.signal && init.signal.aborted) throw init.signal.reason;
      const path = requestPath(input);
      if (path === null) return original(input, init);
      const canFailover = mediaRead(path, init);
      const primaryNode = w.__NH_API_NODES__.find(n => n.tag === 'tablet');
      const tryPrimaryRecovery = Boolean(
        canFailover && primaryNode && w.__NH_ACTIVE_NODE__ !== 'tablet' &&
        Date.now() - failoverAt >= RECOVER_COOLDOWN_MS
      );
      let base = canFailover ? (tryPrimaryRecovery ? primaryNode.url : w.__NH_API_BASE__) : w.__NH_STATE_BASE__;
      if (!base) {
        await refresh(false);
        base = canFailover ? w.__NH_API_BASE__ : w.__NH_STATE_BASE__;
      }
      if (!base) return unavailable();
      let response;
      try {
        response = await send(base, path, init);
        if (!retryable(response.status)) {
          if (tryPrimaryRecovery && base === primaryNode.url) setMediaNode(primaryNode);
          return response;
        }
      } catch (err) {
        if (init && init.signal && init.signal.aborted) throw err;
        if (err && err.name === 'AbortError') throw err;
        if (!canFailover) {
          // A failed mutation may already have committed: never replay it.
          refresh(false).catch(() => {});
          return unavailable();
        }
      }
      if (!canFailover) {
        refresh(false).catch(() => {});
        return unavailable();
      }
      for (const item of w.__NH_API_NODES__) {
        if (item.url === base) continue;
        try {
          const next = await send(item.url, path, init);
          if (!retryable(next.status)) {
            if (next.ok) setMediaNode(item);
            return next;
          }
          response = next;
        } catch (err) {
          if ((init && init.signal && init.signal.aborted) || err.name === 'AbortError') throw err;
        }
      }
      refresh(false).catch(() => {});
      return response || new Response(JSON.stringify({ error: '内容服务暂时不可用，请重试' }), {
        status: 503, headers: { 'Content-Type': 'application/json' },
      });
    };
  }
  root.NovaApiRouting = { install };
})(typeof window !== 'undefined' ? window : globalThis);
