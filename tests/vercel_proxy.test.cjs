"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

function makeRes() {
  const headers = new Map();
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(k, v) {
      headers.set(String(k).toLowerCase(), String(v));
    },
    end(chunk) {
      this.body = chunk === undefined ? "" : chunk;
    },
  };
}

test("Vercel /proxy 来源白名单、防 SSRF 与白名单请求头校验", async () => {
  const { default: proxy } = await import(pathToFileURL(path.resolve(__dirname, "../api/proxy.mjs")).href);
  const origFetch = globalThis.fetch;
  try {
    // 1. 陌生 Origin 返回 403
    const r403 = makeRes();
    await proxy({ method: "GET", url: "/proxy?url=https://movie.douban.com/", headers: { origin: "https://evil.example" } }, r403);
    assert.equal(r403.statusCode, 403);

    // 2. 内网地址返回 400
    for (const bad of ["http://127.0.0.1/a", "http://192.168.1.1/a", "http://10.0.0.1/a", "http://localhost:8080/", "ftp://example.com/"]) {
      const r400 = makeRes();
      await proxy({ method: "GET", url: "/proxy?url=" + encodeURIComponent(bad), headers: { origin: "https://kouyibaba.github.io" } }, r400);
      assert.equal(r400.statusCode, 400, "应拦截 " + bad);
    }

    // 3. 豆瓣海报自动带 Referer 并返回缓存头与 CORS 头
    let seenHeaders = null;
    globalThis.fetch = async (url, init) => {
      seenHeaders = init.headers;
      return {
        status: 200,
        url,
        headers: new Headers({ "content-type": "image/jpeg" }),
        arrayBuffer: async () => Uint8Array.from([0xff, 0xd8, 0xff]).buffer,
      };
    };
    const rImg = makeRes();
    await proxy(
      {
        method: "GET",
        url: "/proxy?url=" + encodeURIComponent("https://img9.doubanio.com/view/photo/s_ratio_poster/public/p1.jpg"),
        headers: { origin: "https://kouyibaba.github.io" },
      },
      rImg
    );
    assert.equal(rImg.statusCode, 200);
    assert.equal(seenHeaders.Referer, "https://movie.douban.com/");
    assert.equal(rImg.headers.get("access-control-allow-origin"), "*");
    assert.match(rImg.headers.get("cache-control"), /max-age=86400/);
    assert.equal(Buffer.isBuffer(rImg.body), true);

    // 4. OPTIONS 预检返回 204
    const rOpt = makeRes();
    await proxy({ method: "OPTIONS", url: "/proxy", headers: {} }, rOpt);
    assert.equal(rOpt.statusCode, 204);
  } finally {
    globalThis.fetch = origFetch;
  }
});
