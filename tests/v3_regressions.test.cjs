'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const noop = () => {};

function fixture(initial = {}) {
  const values = new Map(), nodes = new Map(), timers = new Map(), handlers = new Map();
  let timerId = 0;
  const read = key => JSON.parse(values.get(key) ?? 'null');
  const write = (key, value) => values.set(key, JSON.stringify(value));
  for (const [k,v] of Object.entries(initial)) write(k,v);
  function element(id) {
    if (nodes.has(id)) return nodes.get(id);
    const el = {
      value: '', options: [], dataset: {}, style: { setProperty: noop },
      classList: { add: noop, toggle: noop, remove: noop, contains: () => false },
      querySelectorAll: () => [], querySelector: element,
      addEventListener(type, fn, options) {
        const key = id + ' ' + type;
        if (!handlers.has(key)) handlers.set(key, new Map());
        handlers.get(key).set(fn, !!options?.once);
      },
      removeEventListener(type, fn) { handlers.get(id + ' ' + type)?.delete(fn); },
      appendChild: noop, focus: noop, blur: noop, closest: () => null,
      getAttribute: () => '', setAttribute: noop, removeAttribute: noop,
      click() { this.onclick?.(); }, load: noop, pause: noop, play: async () => {},
      getBoundingClientRect: () => ({ top: 0, height: 0, left: 0, width: 0 })
    };
    nodes.set(id, el);
    return el;
  }
  async function emit(id, type, event = {}) {
    const listeners = handlers.get(id + ' ' + type);
    if (!listeners?.size) throw new Error('找不到监听器 ' + id + ' ' + type);
    for (const [fn, once] of [...listeners]) {
      if (once) listeners.delete(fn);
      await fn(event);
    }
  }
  const ctx = {
    URL, URLSearchParams, TextEncoder, TextDecoder, AbortController, performance,
    history: { pushState: noop, replaceState: noop }, navigator: {},
    fetch: async () => { throw Error('本地模拟断网'); },
    document: {
      body: element('body'), documentElement: element('root'), querySelector: element,
      getElementById: id => element('#' + id), querySelectorAll: () => [],
      createElement: element, addEventListener: noop, removeEventListener: noop
    },
    location: { protocol: 'https:', hash: '', pathname: '/' },
    Audio: function () { return element('audio'); },
    localStorage: {
      getItem: key => values.get(key) ?? null, setItem: (key, v) => values.set(key, v),
      removeItem: key => values.delete(key), clear: () => values.clear()
    },
    addEventListener: noop, scrollTo: noop, requestAnimationFrame: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    setTimeout(fn, ms) { timers.set(++timerId, {fn, ms}); return timerId; },
    clearTimeout: id => timers.delete(id),
    setInterval(fn, ms) { if (ms === 500) ctx.tick = fn; return 0; },
    clearInterval: noop
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const run = code => vm.runInContext(code, ctx, { filename: 'review.js' });
  // 不注入个人数据。页面启动和网络都在隔离的模拟环境中执行。
  for (const file of ['history_state.js', 'seed_data.js', 'source_importer.js', 'local_engine.js', 'app.js']) {
    vm.runInContext(source(file), ctx, { filename: file });
  }
  if (!run('_bootReady')) throw Error('模拟页面未完成启动');
  return { ctx, run, read, write, element, emit, timers };
}

const test = require("node:test");
const assert = require("node:assert/strict");
function report(name, hit, detail) {
  assert.equal(hit, false, name + " " + JSON.stringify(detail));
}

test("备份恢复与容量不足", async () => {
    const { ctx, read, write, run } = fixture();
    write('like', [{ srcId: 'a', id: '1' }]);
    write('music_favs', [{ id: 'local' }]);
    write('music_fav_groups', ['localgroup']);
    write('history', [{ id: '1', srcId: 'a', at: 50 }]);
    ctx.restore({ version: 3, data: {
      like: [], music_favs: [{ id: 'remote' }], music_fav_groups: ['remotegroup'],
      channels: [{ url: 'https://fixture.invalid/new' }], history: [{ id: '2', srcId: 'a', at: 20 }]
    }});
    const lost = !read('like').length && !read('music_favs').some(s => s.id === 'local');
    report('恢复时本机收藏消失', lost, { likes: read('like').length, songs: read('music_favs'), history: read('history').length });
    const saved = read('channels').some(c => c.url.endsWith('/new'));
    const active = run("channels.some(c => c.url.endsWith('/new'))");
    report('恢复的频道没有立即生效', saved && !active, { saved, active });
    write('quota-test', 'old');
    ctx.localStorage.setItem = () => { throw Error('模拟存储已满'); };
    run("set('quota-test','new')");
    const actual = run("get('quota-test')");
    report('存储写失败后仍读到旧值', actual === 'old', { actual });
});

test("进度去重、禁用备份时取消排队上传", async () => {
    const { ctx, run, write, element, timers } = fixture();
    write('webdav', { url: 'https://fixture.invalid/old/', auto: true });
    const original = ctx.localStorage.setItem;
    let writes = 0;
    ctx.localStorage.setItem = (k, v) => { if (k === 'progress') ++writes; original(k, v); };
    run("P.vodKey='a:1'; P.idx=0; P.eps=[{name:'第1集'}]; P.isLive=false;");
    Object.assign(element('#video'), { paused: true, duration: 500, currentTime: 10.3 });
    ctx.getBufferedPct = () => 0;
    ctx.paintRange = noop;
    for (let i = 0; i < 20; ++i) ctx.tick();
    report('暂停时反复写进度', writes > 1, { ticks: 20, writes });
    const id = run('_webdavTimer');
    run("set(K.WEBDAV,{url:'https://fixture.invalid/new/',auto:false})");
    let oldTarget = false;
    ctx.NovaLocal.webdavPutBackup = async cfg => { oldTarget = cfg.url.endsWith('/old/'); };
    await timers.get(id)?.fn();
    report('关闭自动备份后旧任务仍调用上传', oldTarget, { oldTarget });
});

test("跨源收藏及通知使用来源编号", async () => {
    const { ctx, write, read, run, element } = fixture();
    write('like', [{srcId:'a', id:'1', name:'A'}, {srcId:'b', id:'1', name:'B'}]);
    let chosen;
    const original = ctx.openDetail;
    ctx.openDetail = v => { chosen = v; };
    ctx.__nhOpenWatchTarget('vod:b:1');
    const target = ctx.NovaHistory.key(chosen);
    report('追剧通知打开了同编号的另一部片', target !== 'b:1', { expected: 'b:1', actual: target });
    ctx.openDetail = original;
    ctx.NovaLocal.fetchVodDetail = async (src, id) => {
      if (src === 'a') throw Error('模拟主源离线');
      return { id, srcId: src, name: 'demo', year: '2025', desc: 'sample', srcName: 'B',
        groups: [{ name: 'B', episodes: [{ name: '第2集', url: 'offline.mp4' }] }] };
    };
    ctx.play = (title, url, eps, idx, key) => { run('P.vodKey=' + JSON.stringify(key)); };
    ctx.renderPagedEpisodes = noop;
    write('history', []); write('like', []); write('progress', {});
    await ctx.openDetail({ name: 'demo', srcId: 'a', id: '1', routes: [{srcId:'a',id:'1'},{srcId:'b',id:'2'}] }, true);
    element('#btnPlay0').onclick();
    element('#btnLike').onclick();
    element('#btnLike').onclick();
    const history = read('history').map(ctx.NovaHistory.key);
    const progress = Object.keys(read('progress'));
    const likes = read('like').map(ctx.NovaHistory.key);
    report('备用源历史与进度标识不一致', history[0] !== progress[0], { history, progress });
    report('收藏再取消产生重复收藏', likes.length > 1, { likes });
});

test("同名作品与换线严格匹配", async () => {
    const { ctx, element, run } = fixture();
    const cards = ctx.NovaLocal.mergeVodCards([
      {name:'同名剧',year:'2011',id:'2',srcId:'a'}, {name:'同名剧',year:'2026',id:'3',srcId:'b'}
    ]);
    report('两部同名不同年份的影片被合并', cards.length === 1, { cards: cards.length });
    Object.assign(element('#video'), { currentTime: 37 });
    ctx.renderEpisodes = ctx.toast = noop;
    let played;
    ctx.mountSource = (url, time) => { played = { url, time }; };
    run("P.mountToken=9; P.eps=[{name:'第2集'}]; P.idx=0; P.managed={item:{name:'A',year:'2026'},attempts:0,backupGroups:[{name:'b',episodes:[{name:'预告片',url:'trailer'}]}],tried:new Set()};");
    await ctx.retryManagedPlayback(9);
    report('正片自动换到预告片', played?.url === 'trailer', played);
    played = null;
    run("P.eps=[{name:'第2集'}]; P.idx=0; P.managed.backupGroups=[]; P.managed.attempts=0;");
    ctx.NovaLocal.searchVodMulti = async () => [{name:'B',year:'2011',routes:[{srcId:'different',id:'99'}]}];
    ctx.NovaLocal.fetchVodDetail = async () => ({name:'B', year:'2011', groups:[{episodes:[{name:'第2集',url:'different_show'}]}]});
    await ctx.retryManagedPlayback(9);
    report('再次搜索换到别的作品', played?.url === 'different_show', played);
    const index = ctx.matchEpisodeIndex([{name:'第1集国语'},{name:'第2集国语'}], '国语第2集', 1);
    report('同语种的第2集匹配到第1集', index === 0, { index });
});

test("过期的续播回调不改变当前视频", async () => {
    const { ctx, element, emit } = fixture();
    const player = element('#video');
    Object.assign(player, { duration: NaN, currentTime: 0 });
    ctx.stopMusicForVideo = ctx.syncVideoMediaSession = ctx.paintRange = noop;
    ctx.showPlayerLoading = ctx.hidePlayerLoading = ctx.toast = noop;
    await ctx.mountSource('one.mp4', 87);
    await ctx.mountSource('two.mp4', 0);
    player.duration = 500;
    await emit('#video', 'loadedmetadata');
    report('快速切片后继承旧片的续播时间', player.currentTime === 87, { seconds: player.currentTime });
});

test("取消在途搜索、禁用隐式代理、歌单导入不接收点击事件", async () => {
    const { ctx, emit } = fixture();
    const controller = new AbortController();
    let signal, release;
    ctx.fetch = async (url, init) => new Promise(resolve => { signal = init.signal; release = resolve; });
    const task = ctx.NovaLocal.searchVodMulti('demo', { signal: controller.signal, forceRefresh: true,
      sources: [{id:'a',api:'https://a.invalid/api.php/provide/vod/',name:'A',enabled:true}] });
    controller.abort();
    if (!release) throw Error('模拟搜索没有开始');
    report('取消搜索未中止在途请求', signal?.aborted === false, { aborted: signal?.aborted });
    release({ ok: true, status: 200, text: async () => '{"list":[]}' });
    await task;
    const hosts = [];
    ctx.fetch = async url => { hosts.push(new URL(url).hostname); throw Error('模拟断网'); };
    await ctx.NovaLocal.httpRequest('https://example.invalid/playlist?user=fixture', { method: 'GET' });
    report('浏览器失败后尝试将原地址发给公共代理', hosts.length > 1, { simulatedHosts: hosts });
    ctx.renderMusicFav();
    let html;
    ctx.modal = (title, body) => { html = body; return false; };
    await emit('#importPlaylistBtn', 'click', { [Symbol.toStringTag]: 'PointerEvent' });
    const prefill = html?.match(/<textarea.*?>([^<]*)/)?.[1];
    report('导入歌单文本框出现点击事件文字', prefill === '[object PointerEvent]', { prefill });
});

test("对同一集成功换线时保留进度，播放失败不改历史标识", async () => {
  const {ctx, run, element} = fixture();
  element("#video").currentTime = 37;
  run("P.mountToken=2; P.vodKey='a:1'; P.eps=[{name:'第02集'}]; P.idx=0; P.managed={item:{name:'A',year:'2026'},attempts:0,backupGroups:[{name:'b',episodes:[{name:'第1集',url:'wrong'},{name:'第2集',url:'correct'}]}],tried:new Set()};");
  let mounted;
  ctx.renderEpisodes = ctx.toast = noop;
  ctx.mountSource = (url, time) => { mounted = [url, time]; };
  assert.equal(await ctx.retryManagedPlayback(2), true);
  assert.deepEqual(mounted, ['correct', 37]);
  assert.equal(run("P.vodKey"), "a:1");
});

test("新增目录对新用户可用，收藏能增删，播放器没有默认个人历史", () => {
  const {ctx,run,read} = fixture();
  assert.equal(run("getVodSources().length"),39);
  assert.equal(run("new Set(channels.map(c=>c.url)).size"),49);
  assert.equal(read("history"), null);
  assert.equal(read("music_favs"), null);
  ctx.renderLive();
  const url = run("channels[0].url");
  ctx.toggleLiveFavorite(url);
  assert.deepEqual(read("live_favs"),[url]);
  ctx.toggleLiveFavorite(url);
  assert.deepEqual(read("live_favs"),[]);
});

test("WebDAV refuses unencrypted URLs and aborts native requests", async () => {
  const {ctx} = fixture();
  assert.throws(() => ctx.NovaLocal.buildWebDavFileUrl({url:'http://example.invalid/dav/'}));
  const controller = new AbortController();
  let started, cancelled;
  ctx.NovaNative = {httpRequest(id){started=id;}, cancelHttpRequest(id){cancelled=id;}};
  const task = ctx.NovaLocal.httpRequest('https://example.invalid/test',{signal:controller.signal});
  controller.abort();
  assert.ok(started);
  assert.equal(cancelled,started);
  assert.equal((await task).ok,false);
});

test("音乐页收到追剧通知，转场完成后仍停在正确详情", async () => {
  const {ctx, run} = fixture();
  let transition;
  run("appMode='music';currentRoute='m_discover';_bootDone=true;routes.home=()=>{}");
  ctx.document.startViewTransition = apply => {
    transition = apply;
    return {finished:Promise.resolve()};
  };
  ctx.openDetail = v => ctx.pushView(() => v);
  assert.ok(ctx.__nhOpenWatchTarget('vod:a:1'));
  transition?.();
  assert.equal(run('currentRoute'), 'home');
  assert.equal(run('viewStack.length'), 1);
});

test("续播首选上次的备用源，收藏和历史不保留自动播放指令", async () => {
  const {ctx,run,read,write,element} = fixture();
  const sources = [{id:'a',name:'主源'},{id:'b',name:'备用'}];
  const routes = [{srcId:'a',id:'1'},{srcId:'b',id:'2'}];
  write('progress', {'a:1': {idx:0,groupIdx:1,groupName:'备用 · 原画',epName:'第2集',time:72}});
  ctx.getVodSources = () => sources;
  ctx.NovaLocal.fetchVodDetail = async (src, id) => ({
    srcId:src, id, name:'demo', desc:'sample',
    groups:[{name:(src==='b'?'备用':'主源')+' · 原画',episodes:[{name:'第2集',url:src+'.mp4'}]}]
  });
  let played;
  ctx.renderPagedEpisodes = noop;
  ctx.play = (title,url,eps,idx,key,sec) => { played=[url,key,sec]; run("P.vodKey='a:1'"); };
  await ctx.openDetail({srcId:'a',id:'1',name:'demo',routes,_fromHistory:true});
  assert.deepEqual(played,['b.mp4','a:1',72]);
  element('#btnLike').onclick();
  assert.ok(!read('history')[0]._fromHistory);
  assert.ok(!read('like')[0]._fromHistory);
});

test("更新后缺少原集时不自动改播第一集，也不覆盖旧进度", async () => {
  const {ctx,write,read} = fixture();
  write('progress', {'a:1':{idx:1,epName:'第2集',time:122}});
  ctx.NovaLocal.fetchVodDetail = async () => ({srcId:'a',id:'1',name:'demo',desc:'sample',
    groups:[{name:'A',episodes:[{name:'第1集',url:'first.mp4'}]}]});
  ctx.renderPagedEpisodes = noop;
  let plays = 0;
  ctx.play = () => plays++;
  await ctx.openDetail({srcId:'a',id:'1',name:'demo',_fromHistory:true});
  assert.equal(plays, 0);
  assert.equal(read('progress')['a:1'].time,122);
});

test("从旧版升级保留自定义源、停用状态和频道，重启不重复添加", () => {
  const list = JSON.parse(source("sources.json"));
  const custom = {id:'user',api:'https://fixture.invalid/api.php/provide/vod/',name:'自定义'};
  const stored = {nh_v3_src_merged:true,source:[custom,{...list[0],enabled:false}],
                  channels:[{name:'自定义台',url:'https://fixture.invalid/play.m3u8'}]};
  const {read,run} = fixture(stored);
  assert.equal(read('source').length,16);
  assert.equal(read('source')[0].id,'user');
  assert.equal(read('source')[1].enabled,false);
  assert.equal(run('channels.length'),50);
  assert.equal(read('channels').at(-1).name,'自定义台');
  const reboot = fixture({source:read('source').slice(0,-1),nh_sources_320:true,
                          channels:read('channels'),ch_ver:read('ch_ver')});
  assert.equal(reboot.run('getVodSources().length'),15);
  assert.equal(reboot.run('channels.length'),50);
});

test("影视和音乐拥有独立的底栏、模块开关与片源入口", () => {
  const {ctx, read, run, element} = fixture();
  const nav = () => Array.from(element("#tabbar").innerHTML.matchAll(/data-route="([^"]+)"/g), m => m[1]);
  const buttons = ['vod','music'].map(m => ({...element(m),dataset:{m}}));
  element('#nhModePills').querySelectorAll = () => buttons;
  ctx.renderTabbar();
  assert.deepEqual(nav(), ['home','charts','live','me']);
  assert.equal(element('#nhModePills').dataset.mode,'vod');
  let manager;
  ctx.openVodSourceManagerModal = () => {manager='vod';};
  ctx.openMusicSourceManagerModal = () => {manager='music';};
  buttons[1].onclick();
  assert.equal(read("mode"),'music');
  assert.deepEqual(nav(), ['m_discover','m_player','m_fav','me']);
  assert.equal(element('#nhModePills').dataset.mode,'music');
  element('#nhNodeBadge').click();
  assert.equal(manager,'music');
  run("go('m_player')");
  assert.match(element('#tabbar').innerHTML,/data-route="m_player" aria-current="page"/);
  buttons[0].onclick();
  assert.deepEqual(nav(), ['home','charts','live','me']);
  element('#nhNodeBadge').click();
  assert.equal(manager,'vod');
});

test("电影榜按数值评分和评价人数排序，去重，单独缓存各类型，刷新失败保留旧榜", async () => {
  const {ctx} = fixture();
  const data = Array.from({length:12}, (_,i) => ({id:String(i+1), title:'片'+i, rank:1,
    score:i<2?'9.9':String(9-i/10), vote_count:i+1,release_date:'2021-07-11'}));
  data.push({...data[0]}, {id:'20',title:'未评分',score:''}, {id:'21',title:'错误',score:'30'});
  let calls=0;
  ctx.fetch = async url => {
    if (!url.includes("/j/chart/top_list?")) throw Error("模拟其他接口断网");
    calls++;
    assert.match(url,/\/j\/chart\/top_list\?type=(17|5)&interval_id=100:90&action=&start=0&limit=100/);
    return {ok:true,status:200,text:async()=>JSON.stringify(data.slice().reverse())};
  };
  const chart = await ctx.NovaLocal.fetchMovieTop10(17);
  assert.equal(chart.from,'online');
  assert.equal(chart.items.length,10);
  assert.equal(new Set(chart.items.map(i => i.id)).size,10);
  assert.deepEqual(Array.from(chart.items.slice(0,2),i=>i.name),['片1','片0']);
  assert.equal(chart.items[0].year,'2021');
  assert.equal((await ctx.NovaLocal.fetchMovieTop10(17)).from,'cache');
  await ctx.NovaLocal.fetchMovieTop10(5);
  assert.equal(calls,2);
  ctx.__NH_MOVIE_CHARTS__[17].at = 1;
  ctx.fetch = async()=>({ok:true,status:200,text:async()=>'[]'});
  const stale = await ctx.NovaLocal.fetchMovieTop10(17,{forceRefresh:true});
  assert.equal(stale.from,'stale');
  assert.equal(stale.items[0].name,'片1');
  await assert.rejects(ctx.NovaLocal.fetchMovieTop10(999));
});

test("27 类随包榜单都有日期、10 部不同电影，缺图时忽略默认图，断网时显示保存时间", async () => {
  const {ctx,run,element} = fixture();
  assert.equal(ctx.NovaLocal.MOVIE_GENRES.length,27);
  for (const [id] of ctx.NovaLocal.MOVIE_GENRES) {
    const result=await ctx.NovaLocal.fetchMovieTop10(id);
    assert.equal(result.from,'bundled');
    assert.ok(result.at>0);
    assert.equal(new Set(result.items.map(i=>i.id)).size,10);
    result.items.forEach((item,i)=>{
      const raw = ctx.__NH_MOVIE_CHARTS__[id].items.find(row => String(row.id) === item.id);
      if (raw.cover_url.includes("movie_default")) assert.equal(item.pic,"");
      else assert.ok(item.pic, item.name);
      if (i) assert.ok(+item.rate<=+result.items[i-1].rate);
    });
  }
  await run('renderMovieCharts()');
  assert.match(element('#chartTime').textContent,/保存的榜单/);
  assert.equal(element('#chartList').innerHTML.match(/class="chart-movie"/g).length,10);
});

test("快速切换榜单时忽略旧结果，点击电影按片名搜片", async () => {
  const {ctx,element,read} = fixture();
  const calls=[];
  ctx.NovaLocal.fetchMovieTop10=(id,opts)=>new Promise(resolve=>calls.push({id,opts,resolve}));
  const row={dataset:{rank:"0"}};
  element("#chartList").querySelectorAll=sel=>sel===".chart-movie"?[row]:[];
  const first=ctx.renderMovieCharts();
  const pick = element("#chartGenre");
  assert.doesNotMatch(element("#view").innerHTML, /<select/);
  pick.click();
  const second = element("#chartGenres").onclick({target:{closest:()=>({dataset:{genre:"17"}})}});
  assert.ok(calls[0].opts.signal.aborted);
  const response=name=>({items:[{name,rate:"9.0",region:"",year:""}],at:Date.now(),from:"online"});
  calls[1].resolve(response("科幻电影"));
  await second;
  calls[0].resolve(response("旧电影"));
  await first;
  assert.equal(read("nh_movie_genre"),17);
  assert.match(element('#chartList').innerHTML,/科幻电影/);
  assert.doesNotMatch(element('#chartList').innerHTML,/旧电影/);
  let searched;
  ctx.doSearch=q=>{searched=q;};
  row.onclick();
  assert.equal(searched,"科幻电影");
});

test("豆瓣海报支持另一尺寸和片库同片同年回退，不使用陌生网址", () => {
  const {ctx,run} = fixture();
  const url='https://img9.doubanio.com/view/photo/s_ratio_poster/public/p513344864.jpg';
  assert.equal(ctx.NovaLocal.doubanPoster(url.replace('https:', 'http:')), url);
  assert.equal(ctx.NovaLocal.doubanPoster(url.replace('.com/', '.com.example.com/')), '');
  const img={src:url,dataset:{title:'目标电影',year:'2010',type:'movie'},isConnected:true};
  ctx._dbPosterRetry(img);
  assert.match(img.src,/m_ratio_poster/);
  run("_homeState.items=[{name:'目标电影',year:'2021',pic:'https://fixture.invalid/wrong'},{name:'目标电影',year:'2010',pic:'https://fixture.invalid/right'}]");
  ctx._dbPosterRetry(img);
  assert.equal(img.src,'https://fixture.invalid/right');
  const empty = {dataset: img.dataset, isConnected:true};
  ctx._dbPosterRetry(empty);
  assert.equal(empty.src,'https://fixture.invalid/right');
  run("_homeState.items=[{name:'盗梦空间（国语版）',year:'2010',pic:'https://fixture.invalid/dub'}]");
  const dubbed = {dataset:{title:'盗梦空间',type:'movie',year:'2010'}, isConnected:true, replaceWith:noop};
  ctx._dbPosterRetry(dubbed);
  assert.equal(dubbed.src,'https://fixture.invalid/dub');
});

test("分类面板高亮当前类型，可通过遮罩和安卓返回键取消，不重复加载相同类型", async () => {
  const {ctx,element,read} = fixture({nh_movie_genre:31});
  const sheet = element("#chartGenres");
  sheet.showModal = () => {sheet.open=true;};
  sheet.close = () => {sheet.open=false;};
  let loads = 0;
  ctx.NovaLocal.fetchMovieTop10 = async () => { loads++; return {items:[],at:Date.now(),from:"online"}; };
  await ctx.renderMovieCharts();
  const html = element("#view").innerHTML;
  assert.match(html,/id="chartGenres"/);
  assert.equal((html.match(/class="genre-choice"/g)||[]).length,27);
  assert.match(html,/class="genre-choice" data-genre="31" aria-pressed="true">黑色电影/);
  assert.doesNotMatch(html,/<select/);
  const btn = element("#chartGenre");
  btn.click();
  assert.equal(sheet.open,true);
  assert.equal(ctx.__nhHandleBack(),true);
  assert.equal(sheet.open,false);
  btn.click();
  sheet.onclick({target:sheet});
  assert.equal(sheet.open,false);
  btn.click();
  const heading = element("#genreHeading");
  heading.onpointerdown({isPrimary:true,target:{closest:()=>null},clientY:17});
  heading.onpointerup({clientY:81});
  assert.equal(sheet.open,false);
  btn.click();
  sheet.onclick({target:{closest:()=>({dataset:{genre:"31"}})}});
  assert.equal(sheet.open,false);
  assert.equal(read("nh_movie_genre"),31);
  assert.equal(loads,1);
});

test("豆瓣收起隐藏整个区域，记住选择，首次展开才加载，反复展开复用已加载内容", async () => {
  const {ctx,element,read,run} = fixture({nh_douban_collapsed:true});
  const toggle=element("#toggleDoubanBtn"), wrap=element("#doubanWrap");
  let calls=0;
  ctx.NovaLocal.fetchDoubanHotList = async () => { calls++; return [{name:"测试片",rate:"9.6"}]; };
  run("renderHome()");
  assert.equal(wrap.hidden,true);
  assert.equal(calls,0);
  await toggle.onclick();
  assert.equal(wrap.hidden,false);
  assert.equal(calls,1);
  assert.match(element("#doubanGrid").innerHTML,/测试片/);
  await toggle.onclick();
  assert.equal(wrap.hidden,true);
  assert.equal(read("nh_douban_collapsed"),true);
  await toggle.onclick();
  assert.equal(wrap.hidden,false);
  assert.equal(calls,1);
  assert.equal(read("nh_douban_collapsed"),false);
  assert.match(source("style.css"),/#doubanWrap\[hidden\]\s*\{[^}]*display:\s*none/);
});

test("请求未返回时收起豆瓣，慢响应不会撑开首页或覆盖新结果", async () => {
  const {ctx,element,run} = fixture({nh_douban_collapsed:true});
  const pending=[];
  ctx.NovaLocal.fetchDoubanHotList = (_,opts)=>new Promise(resolve=>pending.push({resolve,opts}));
  run("renderHome()");
  const toggle=element("#toggleDoubanBtn");
  const old=toggle.onclick();
  toggle.onclick();
  assert.ok(pending[0].opts.signal.aborted);
  const fresh=toggle.onclick();
  pending[1].resolve([{name:"新榜单"}]);
  await fresh;
  pending[0].resolve([{name:"旧榜单"}]);
  await old;
  assert.match(element("#doubanGrid").innerHTML,/新榜单/);
  assert.doesNotMatch(element("#doubanGrid").innerHTML,/旧榜单/);
});
