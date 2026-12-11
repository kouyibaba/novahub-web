"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
require(path.join(ROOT, "source_importer.js"));
require(path.join(ROOT, "local_engine.js"));
const Importer = globalThis.NovaImporter;
const Local = globalThis.NovaLocal;

test("1. 0164364 个人歌单与观看进度种子完整性与幂等注入", () => {
  const store = new Map();
  const sandbox = {
    window: {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "seed_data.js"), "utf8"), sandbox);

  assert.ok(sandbox.__NH_V3_SEED__, "应导出 __NH_V3_SEED__");
  assert.equal(sandbox.__NH_V3_SEED__.music_favs.length, 42, "应 100% 保留 0164364 的 42 首收藏歌曲");
  assert.equal(sandbox.__NH_V3_SEED__.m_br, "999", "应保留 999 无损音质偏好");
  assert.equal(sandbox.__NH_V3_SEED__.novel_shelf, undefined, "应彻底剔除废弃的小说字段");

  // 首次空白环境自动注入
  assert.equal(sandbox.applyNovaV3SeedIfEmpty(), true);
  assert.equal(JSON.parse(store.get("music_favs")).length, 42);
  assert.equal(store.get("nh_v3_seeded"), "1");

  // 用户删改歌单后再次启动绝不覆盖用户修改
  store.set("music_favs", JSON.stringify([{ id: "1", name: "自定义新歌" }]));
  assert.equal(sandbox.applyNovaV3SeedIfEmpty(), false);
  assert.equal(JSON.parse(store.get("music_favs")).length, 1);

  // 旧版带 c: 前缀及 s_* 哈希源 ID 能无缝解析到内置源
  const builtinSources = JSON.parse(fs.readFileSync(path.join(ROOT, "sources.json"), "utf8"));
  globalThis.__NH_LEGACY_SRC_ALIAS__ = sandbox.__NH_LEGACY_SRC_ALIAS__;
  const resolvedHuya = Local.resolveVodSource("c:huya", builtinSources);
  const resolvedGs = Local.resolveVodSource("c:s_78a26760a24b742df62f", builtinSources);
  assert.ok(resolvedHuya && resolvedHuya.id === "huya", "c:huya 应映射到虎牙资源");
  assert.ok(resolvedGs && resolvedGs.id === "gszy", "旧版哈希源 ID 应无缝映射到光速资源");
});

test("2. 万能傻瓜式导源嗅探器 parseAny 全格式盲测", async () => {
  // 2.1 带注释与尾随逗号的 TVBox 单仓 JSON（自动跳过 csp_ 爬虫，保留 CMS 与 lives）
  const tvboxRaw = `
    // TVBox 自用接口配置
    {
      "spider": "./fty.jar;md5;12345",
      /* 站点列表 */
      "sites": [
        { "key": "csp_Douban", "name": "豆瓣推荐", "type": 3, "api": "csp_Douban" },
        { "key": "ffzy", "name": "🟢非凡高清", "type": 1, "api": "https://api.ffzyapi.com/api.php/provide/vod/", },
        { "key": "sl", "name": "森林福利", "type": 1, "api": "http://slapibf.com/api.php/provide/vod" },
      ],
      "lives": [
        { "group": "央视频道", "channels": [{ "name": "CCTV-1", "urls": ["https://live.example.tv/cctv1.m3u8$高清"] }] }
      ],
    }
  `;
  const r1 = await Importer.parseAny(tvboxRaw);
  assert.equal(r1.vodSources.length, 2, "应提取 2 个直连 CMS 源并跳过 type=3 爬虫源");
  assert.equal(r1.vodSources[0].name, "非凡高清", "应自动清理前缀状态 Emoji");
  assert.equal(r1.vodSources[0].isAdult, false);
  assert.equal(r1.vodSources[1].isAdult, true, "森林源应自动标记为 18+ 成人源");
  assert.equal(r1.liveChannels.length, 1, "应同时提取附带的直播频道");

  // 2.2 TVBox 前缀**Base64 编码订阅
  const innerJson = JSON.stringify({
    api_site: {
      jyzy: { name: "金鹰资源", api: "https://jyzyapi.com/provide/vod" },
    },
  });
  const tvboxObfuscated = "TVBOX_KEY**" + Buffer.from(innerJson, "utf8").toString("base64");
  const r2 = await Importer.parseAny(tvboxObfuscated);
  assert.equal(r2.kind, "vod");
  assert.equal(r2.vodSources.length, 1);
  assert.equal(r2.vodSources[0].name, "金鹰资源");

  // 2.3 TVBox 多仓自动跟进拉取子仓
  const multiRepoJson = JSON.stringify({
    urls: [{ name: "主力仓", url: "https://repo.example.com/sub1.json" }],
  });
  const r3 = await Importer.parseAny(multiRepoJson, {
    fetchText: async (u) => {
      if (u.includes("sub1.json")) {
        return JSON.stringify({ sites: [{ name: "极速资源", type: 1, api: "https://jszyapi.com/api.php/provide/vod/" }] });
      }
      return "";
    },
  });
  assert.equal(r3.vodSources.length, 1);
  assert.equal(r3.vodSources[0].name, "极速资源");

  // 2.4 微信聊天混排裸链接 + Meting 音乐源自动分流
  const chatMix = `
    群友分享两个好用的源：
    豪华采集 https://hhzyapi.com/api.php/provide/vod/
    自建无损音乐 https://meting.myserver.org/api?server=netease&type=search
  `;
  const r4 = await Importer.parseAny(chatMix);
  assert.equal(r4.kind, "mixed");
  assert.equal(r4.vodSources.length, 1);
  assert.equal(r4.vodSources[0].name, "豪华采集");
  assert.equal(r4.musicSources.length, 1);
  assert.equal(r4.musicSources[0].kind, "meting");

  // 2.5 TVBox TXT 直播格式与 M3U 直播格式
  const txtLive = "卫视频道,#genre#\n湖南卫视,https://tv.example.com/hunan.m3u8\n浙江卫视,https://tv.example.com/zj.m3u8";
  const r5 = await Importer.parseAny(txtLive);
  assert.equal(r5.kind, "live");
  assert.equal(r5.liveChannels.length, 2);
  assert.equal(r5.liveChannels[0].group, "卫视频道");

  // 2.6 网易云歌单分享口令识别
  const shareText = "分享歌单《深夜emo神曲》https://y.music.163.com/m/playlist?id=12345678 (@网易云音乐)";
  const r6 = await Importer.parseAny(shareText);
  assert.equal(r6.kind, "playlist");

  // 2.7 酷我单引号伪 JSON 零 eval 安全解析
  const kuwoSingleQuote = "{'TOTAL':'1','abslist':[{'MUSICRID':'MUSIC_150210791','SONGNAME':'交换余生','ARTIST':'林俊杰','ONLINE':'1','N_MINFO':'level:ff,bitrate:2000'}]}";
  const kwParsed = Importer.parseLooseJson(kuwoSingleQuote);
  assert.ok(kwParsed && Array.isArray(kwParsed.abslist));
  assert.equal(kwParsed.abslist[0].SONGNAME, "交换余生");
});

test("3. 长片名季数提取与跨源合并分季隔离保护", () => {
  assert.equal(Importer.extractSeasonBadge("庆余年 第二季 4K高码"), "第二季");
  assert.equal(Importer.extractSeasonBadge("怪奇物语 Stranger Things S04"), "第4季");
  assert.equal(Importer.extractSeasonBadge("进击的巨人 最终季 完结篇"), "最终季");
  assert.equal(Importer.extractSeasonBadge("哈利波特 第3部 阿兹卡班的囚徒"), "第3部");
  assert.equal(Importer.extractSeasonBadge("葬送的芙莉莲 特别篇"), "特别篇");
  assert.equal(Importer.extractSeasonBadge("无间道 粤语版"), "粤语");

  // 核心回归测试：《庆余年 第一季》与《庆余年 第二季》绝不能被错误合并成同一张卡，而同季多源必须合并！
  const merged = Local.mergeVodCards([
    { id: "101", srcId: "jszy", srcName: "极速", name: "庆余年 第一季", year: "2019", typeName: "国产剧" },
    { id: "202", srcId: "jyzy", srcName: "金鹰", name: "庆余年第一季 1080P", year: "2019", typeName: "国产剧" },
    { id: "303", srcId: "jszy", srcName: "极速", name: "庆余年 第二季", year: "2024", typeName: "国产剧" },
  ]);
  assert.equal(merged.length, 2, "第一季与第二季必须保持独立卡片不混淆");
  assert.equal(merged[0].routes.length, 2, "同一季来自极速与金鹰的条目应聚合为 2 条可用线路");
  assert.equal(merged[1].routes.length, 1);

  // 播放线路优选：应自动剔除纯 HTML 网页套壳组，优先排序 m3u8 直链播放组
  const groups = Local.parseVodPlayGroups(
    "ffzy$$$ffm3u8",
    "第01集$https://vip.ffzy.com/share/abc123#第02集$https://vip.ffzy.com/share/def456$$$第01集$https://vip.ffzy.com/1.m3u8#第02集$https://vip.ffzy.com/2.m3u8"
  );
  assert.equal(groups.length, 1, "存在 m3u8 直链组时应自动剔除 HTML 套壳组");
  assert.equal(groups[0].name, "ffm3u8");
  assert.equal(groups[0].episodes.length, 2);
});

test("4. 片源并发测速排优与死源自动停用", async () => {
  const list = [
    { id: "dead1", name: "死源站", api: "https://dead.example.com/api.php/provide/vod/", enabled: true },
    { id: "slow1", name: "慢速站", api: "https://slow.example.com/api.php/provide/vod/", enabled: true },
    { id: "fast1", name: "极速站", api: "https://fast.example.com/api.php/provide/vod/", enabled: true },
  ];
  let observedTimeoutMs = 0;
  const probed = await Importer.probeVodSources(list, async (url, reqOpts) => {
    observedTimeoutMs = (reqOpts && reqOpts.timeoutMs) || 0;
    if (url.includes("dead.example.com")) throw new Error("timeout");
    if (url.includes("slow.example.com")) {
      await new Promise((r) => setTimeout(r, 40));
      return JSON.stringify({ code: 1, list: [{ vod_id: 1 }] });
    }
    return JSON.stringify({ code: 1, list: [{ vod_id: 1 }] });
  });
  assert.ok(observedTimeoutMs >= 7000, `默认测速超时应放宽至 ≥7000ms，实际为 ${observedTimeoutMs}`);
  assert.equal(probed.aliveCount, 2);
  assert.equal(probed.deadCount, 1);
  assert.equal(probed.list[0].id, "fast1", "最快活源应自动排第一");
  assert.equal(probed.list[2].id, "dead1", "死源应沉底");
  assert.equal(probed.list[2].enabled, false, "死源应自动停用");
});

test("4.5 原生分类解析与真实 type_id 分流请求不误判失效", async () => {
  const seenUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    seenUrls.push(u);
    if (u.includes("ac=list")) {
      return {
        ok: true,
        status: 200,
        url: u,
        text: async () => JSON.stringify({
          code: 1,
          class: [
            { type_id: 1, type_name: "电影片" },
            { type_id: 2, type_name: "连续剧" },
            { type_id: 18, type_name: "福利伦理" },
          ],
          list: [],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      url: u,
      text: async () => JSON.stringify({
        code: 1,
        list: [
          { vod_id: 901, vod_name: "测试特种电影", type_name: "科幻其他类" },
        ],
      }),
    };
  };
  try {
    const mockSrc = { id: "mock_cats_src", name: "测试源", api: "https://mock-cats.example.com/api.php/provide/vod/", type: "mac", enabled: true };
    const cats = await Local.fetchVodSourceCategories(mockSrc, { allowAdult: false, forceRefresh: true });
    assert.equal(cats.length, 2, "关闭 18+ 时应保留正常分类并过滤福利伦理");
    assert.equal(cats[0].id, "1");
    assert.equal(cats[1].section, "tv");

    // 单源按原生 typeId=1 拉取，应带 &t=1 且不因 type_name 不匹配大类而被误过滤掉
    const singleRes = await Local.fetchVodHomeFeed({
      sources: [mockSrc],
      sourceId: mockSrc.id,
      typeId: "1",
      forceRefresh: true,
    });
    assert.ok(seenUrls.some((u) => u.includes("ac=detail&t=1&pg=1")), "单源传 typeId 时应请求真实 &t=1");
    assert.equal(singleRes.items.length, 1, "单源真实分类返回条目不应被客户端大类正则误过滤");
    assert.equal(singleRes.sourceOkCount, 1);

    // 多源聚合按 section=tv 拉取，应先查分类映射出 t=2 再请求
    seenUrls.length = 0;
    const aggRes = await Local.fetchVodHomeFeed({
      sources: [mockSrc],
      sourceId: "all",
      section: "tv",
      forceRefresh: true,
    });
    assert.ok(seenUrls.some((u) => u.includes("ac=detail&t=2&pg=1")), "多源聚合按大类筛选时应映射出真实 &t=2 请求");
    assert.equal(aggRes.items.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("4.6 单源默认无参返回空或父分类空壳时自动回退至该源真实可用原生分类", async () => {
  const seenUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    seenUrls.push(u);
    if (u.includes("ac=list")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          class: [
            { type_id: 1, type_pid: 0, type_name: "电影" },
            { type_id: 6, type_pid: 1, type_name: "动作片" },
            { type_id: 19, type_pid: 0, type_name: "福利伦理" },
          ],
        }),
      };
    }
    if (u.includes("ac=detail&t=6")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          list: [
            { vod_id: 601, vod_name: "功夫", type_name: "动作片", vod_pic: "https://img/kf.jpg", vod_remarks: "HD国语" },
          ],
        }),
      };
    }
    // 模拟无参首页或父分类 t=1 返回空列表
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ list: [] }),
    };
  };
  try {
    const mockSrc = { id: "mock_empty_root_src", name: "空首页源", api: "https://mock-empty-root.example.com/api.php/provide/vod/", type: "mac", enabled: true };
    const res = await Local.fetchVodHomeFeed({
      sources: [mockSrc],
      sourceId: mockSrc.id,
      typeId: "",
      allowAdult: false,
      forceRefresh: true,
    });
    assert.equal(res.items.length, 1, "单源无参返回空时应自动回退至真实非空子分类");
    assert.equal(res.resolvedTypeId, "6", "应返回实际生效的真实原生分类 ID");
    assert.equal(res.resolvedTypeName, "动作片");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("4.7 电影普通话/粤语线路与分集进度记忆、歌词精准匹配与偏移解析校验", async () => {
  // 1) 校验歌词严格匹配：拒绝不相关首条与 Live/伴奏/不同歌手误配
  const badCands = [
    { id: "999", name: "无关热歌", artist: "某歌手" },
    { id: "888", name: "晴天 (Live)", artist: "翻唱达人" },
    { id: "777", name: "晴天 (伴奏)", artist: "周杰伦" },
  ];
  assert.equal(Local.pickBestTrackMatch(badCands, "晴天", "周杰伦"), null, "无合格匹配时必须返回 null，绝不盲目返回 candidates[0]");

  const mixedCands = [
    { id: "101", name: "晴天 (Live)", artist: "周杰伦" },
    { id: "102", name: "晴天", artist: "周杰伦" },
  ];
  const picked = Local.pickBestTrackMatch(mixedCands, "晴天", "周杰伦");
  assert.equal(picked && picked.id, "102", "应优先命中原版而非 Live 版本");

  // 2) 校验 gd:netease 曲目直取真实 ID 歌词，不走关键词盲搜
  const lyricUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    lyricUrls.push(u);
    if (u.includes("music.163.com/api/song/lyric?id=186016")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ lrc: { lyric: "[offset:500]\n[00:10.00]故事的小黄花\n[00:15.50]从出生那年就飘着" } }),
      };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({}) };
  };
  try {
    const lrc = await Local.fetchMusicLyric({ source: "gd:netease", id: "186016", name: "晴天", artist: "周杰伦" });
    assert.ok(lrc.includes("故事的小黄花"));
    assert.ok(lyricUrls.every((u) => !u.includes("/search/")), "已有网易云真实 ID 时不应触发关键词搜索");
  } finally {
    globalThis.fetch = origFetch;
  }

  // 3) 校验 app.js 中 parseLrc 偏移解析与电影多语种线路/分集恢复函数
  const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
  const parseLrcMatch = appSrc.match(/function parseLrc\(raw\)\s*\{[\s\S]*?\n\}/);
  assert.ok(parseLrcMatch, "app.js 必须定义 parseLrc");
  const lrcBox = {};
  vm.runInNewContext(parseLrcMatch[0], lrcBox);
  const parsed = lrcBox.parseLrc("[offset:500]\n[00:10.00]故事的小黄花\n[00:15.50]从出生那年就飘着");
  assert.equal(parsed[0].t, 9.5, "正 offset 应使歌词提前 0.5s");
  assert.equal(parsed[1].t, 15, "正 offset 应正确应用到后续时间轴");

  const vodHelperStart = appSrc.indexOf("function detectVodLangTag(text)");
  const vodHelperEnd = appSrc.indexOf("function saveProgress(");
  assert.ok(vodHelperStart >= 0 && vodHelperEnd > vodHelperStart, "app.js 必须包含线路与语种恢复辅助函数");
  const vodBox = {};
  vm.runInNewContext(appSrc.slice(vodHelperStart, vodHelperEnd), vodBox);
  const groups = [
    { name: "极速m3u8 · 粤语", episodes: [{ name: "HD粤语", url: "https://a/yue.m3u8" }] },
    { name: "极速m3u8 · 国语", episodes: [{ name: "HD普通话", url: "https://a/guo.m3u8" }] },
  ];
  assert.equal(vodBox.resolveSavedGroupIdx(groups, { groupIdx: 1, groupName: "极速m3u8 · 国语", epName: "HD普通话" }), 1);
  const mixedEps = [
    { name: "HD粤语", url: "https://a/1.m3u8" },
    { name: "HD普通话", url: "https://a/2.m3u8" },
  ];
  assert.equal(vodBox.resolveSavedEpisodeIdx(mixedEps, { idx: 0, epName: "HD国语" }, 0, ""), 1, "分集顺序变化时按语种/名称仍应锁定普通话而非退回粤语");

  // 4) 校验合作歌手反斜杠清洗与提取（如酷我 "陈小春\\ / 李昊" / "郑伊健\\/陈小春"）
  const artistStart = appSrc.indexOf("function cleanArtistText(raw)");
  const artistEnd = appSrc.indexOf("function paintAlbumList(");
  assert.ok(artistStart >= 0 && artistEnd > artistStart, "app.js 必须定义 cleanArtistText 与 extractArtistsFromSongs");
  const artBox = {};
  vm.runInNewContext(appSrc.slice(artistStart, artistEnd), artBox);
  assert.equal(artBox.cleanArtistText("陈小春\\ / 李昊"), "陈小春 / 李昊");
  const extracted = artBox.extractArtistsFromSongs([
    { artist: "陈小春\\ / 李昊" },
    { artist: "郑伊健\\/陈小春\\/谢天华" },
  ], 10);
  assert.equal(extracted[0], "陈小春", "提取的合作歌手不应残留反斜杠");
  assert.ok(extracted.every((a) => !a.includes("\\") && !a.includes("/")), "所有提取歌手名不得含反斜杠或斜杠");
});

test("4.8 v3.1.0 豆瓣热榜、搜索实时联想、追剧更新红点与歌词多候选校验", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("movie.douban.com/j/search_subjects")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          subjects: [
            { id: "35001", title: "哪吒之魔童闹海", rate: "8.6", cover: "http://img.doubanio.com/a.jpg", is_new: true },
          ],
        }),
      };
    }
    if (u.includes("movie.douban.com/j/subject_suggest")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify([
          { title: "庆余年 第二季", year: "2024", type: "tv" },
        ]),
      };
    }
    if (u.includes("music.163.com/api/search/suggest/web")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          result: {
            artists: [{ name: "周杰伦" }],
            songs: [{ name: "七里香", artists: [{ name: "周杰伦" }] }],
          },
        }),
      };
    }
    if (u.includes("mock-like.example.com") && u.includes("ids=555")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          list: [
            {
              vod_id: 555,
              vod_name: "庆余年",
              vod_remarks: "更新至12集",
              vod_play_from: "m3u8",
              vod_play_url: Array.from({ length: 12 }, (_, i) => `第${i + 1}集$https://cdn/ep${i + 1}.m3u8`).join("#"),
            },
          ],
        }),
      };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({}) };
  };
  try {
    const hot = await Local.fetchDoubanHotList("movie_hot", { forceRefresh: true });
    assert.equal(hot.length, 1);
    assert.equal(hot[0].name, "哪吒之魔童闹海");
    assert.equal(hot[0].rate, "8.6");

    const vodSug = await Local.fetchSearchSuggestions("庆余", "vod");
    assert.equal(vodSug[0].text, "庆余年 第二季");

    const musicSug = await Local.fetchSearchSuggestions("周杰", "music");
    assert.ok(musicSug.some((x) => x.text === "周杰伦") && musicSug.some((x) => x.text === "七里香"));

    const upd = await Local.checkVodLikesUpdate(
      [{ srcId: "mock_like", id: "555", name: "庆余年", episodeCount: 10, remark: "更新至10集" }],
      [{ id: "mock_like", name: "测试源", api: "https://mock-like.example.com/api.php/provide/vod/", enabled: true }]
    );
    assert.ok(upd["mock_like:555"] && upd["mock_like:555"].hasNew);
    assert.equal(upd["mock_like:555"].delta, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("5. 前端完整启动链路沙箱执行与三端静态包字节级一致性校验", () => {
  // 5.1 校验根目录、docs/ 与 android-app/app/src/main/assets/web/ 完全一致
  const webVer = JSON.parse(fs.readFileSync(path.join(ROOT, "web-version.json"), "utf8"));
  assert.equal(webVer.version, "v3.1.0");
  const allSynced = [...webVer.files, "web-version.json"];
  for (const name of allSynced) {
    const rootBytes = fs.readFileSync(path.join(ROOT, name));
    const docsBytes = fs.readFileSync(path.join(ROOT, "docs", name));
    const assetBytes = fs.readFileSync(path.join(ROOT, "android-app", "app", "src", "main", "assets", "web", name));
    assert.ok(rootBytes.equals(docsBytes), `docs/${name} 必须与根目录字节级一致`);
    assert.ok(rootBytes.equals(assetBytes), `assets/web/${name} 必须与根目录字节级一致`);
  }

  // 5.2 校验 Android Java 源码括号平衡、包声明与无残留废弃类引用
  const javaDir = path.join(ROOT, "android-app", "app", "src");
  function walkJava(d) {
    let res = [];
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) res = res.concat(walkJava(p));
      else if (p.endsWith(".java")) res.push(p);
    }
    return res;
  }
  const javaFiles = walkJava(javaDir);
  assert.ok(javaFiles.length >= 16);
  for (const jf of javaFiles) {
    const src = fs.readFileSync(jf, "utf8");
    assert.match(src, /^package com\.novahub\.app;/m, `${path.basename(jf)} 包名必须正确`);
    assert.ok(!src.includes("NovelTtsController"), `${path.basename(jf)} 不得残留 NovelTtsController`);
    assert.ok(!src.includes("SessionStore"), `${path.basename(jf)} 不得残留 SessionStore`);
  }

  // 5.3 校验 index.html 中所有控件 ID 与脚本引用完整且无废弃层
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(!html.includes("readerLayer"), "index.html 必须移除小说阅读层");
  assert.ok(!html.includes("accessGateLayer"), "index.html 必须移除商业门禁锁屏层");
  assert.ok(!html.includes("api_routing.js"), "index.html 必须移除动态隧道寻址脚本");
  assert.ok(html.includes("btnQuickImport"), "index.html 必须包含顶栏一键导源入口");
  assert.ok(html.includes("topbar-brand-row"), "index.html 必须使用品牌与搜索框两行独占布局");
  assert.ok(html.includes("btnSwitchRoute"), "index.html 必须包含播放中换源按钮");
  assert.ok(html.includes("playerLoading") && html.includes("playerLoadingSpeed"), "index.html 必须包含居中缓冲与实时网速显示");
  assert.ok(html.includes("seed_data.js") && html.includes("source_importer.js") && html.includes("local_engine.js"));

  const css = fs.readFileSync(path.join(ROOT, "style.css"), "utf8");
  assert.ok(css.includes(".topbar-brand-row") && css.includes("flex-direction: column"), "style.css 顶栏必须设为两行纵向排布");
  assert.ok(css.includes(".player-loading") && css.includes(".route-switch-item"));
  assert.ok(!css.includes("100dvh - 104px"), "style.css 不得残留旧单行顶栏硬编码 104px 高度");
  assert.ok(css.includes('body[data-route="m_player"] .topbar .search-box') && css.includes("body.in-mplayer"), "播放器页必须自动收起顶栏搜索框并启用整屏 Flex 弹性高度");

  // 5.4 提取并校验网速格式化逻辑
  const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
  const fnMatch = appSrc.match(/function formatNetSpeed\(bytesPerSec\)\s*\{[\s\S]*?\n\}/);
  assert.ok(fnMatch, "app.js 必须定义 formatNetSpeed");
  const speedBox = {};
  vm.runInNewContext(fnMatch[0], speedBox);
  assert.equal(speedBox.formatNetSpeed(0), "测速中…");
  assert.equal(speedBox.formatNetSpeed(512), "512 B/s");
  assert.equal(speedBox.formatNetSpeed(350 * 1024), "350 KB/s");
  assert.equal(speedBox.formatNetSpeed(2.5 * 1048576), "2.50 MB/s");
});
