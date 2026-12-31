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

test("网页豆瓣海报仅为可见的公开榜单卡片查一个已启用的内置源，严格匹配编号",async()=>{
  const {ctx,write}=musicFixture(), calls=[];
  let visible;
  ctx.IntersectionObserver=class {
    constructor(fn){visible=fn;}
    observe(){}
    disconnect(){}
    unobserve(){}
  };
  const built=ctx.getVodSources().slice(0,2);
  ctx.saveVodSources([webSources(1)[0],{...built[0],enabled:false},built[1]]);
  ctx.NovaLocal.searchVodMulti=async(title,opts)=>{
    calls.push({title,opts});
    return ['456','123'].map(doubanId=>({name:title,doubanId,pic:'https://img.invalid/'+doubanId+'.jpg'}));
  };
  const img={dataset:{title:'热榜电影',type:'movie',doubanId:'123'},isConnected:true,closest:()=>true,replaceWith:noop};
  ctx._dbPosterRetry(img);
  assert.equal(typeof visible,'function');
  visible([{target:img,isIntersecting:false}]);
  await new Promise(setImmediate);
  assert.equal(calls.length,0);
  visible([{target:img,isIntersecting:true}]);
  visible([{target:img,isIntersecting:false}]);
  await new Promise(setImmediate);
  assert.equal(calls.length,0,'排队时滑出屏幕的卡片不再查询');
  visible([{target:img,isIntersecting:true}]);
  await new Promise(setImmediate);
  assert.equal(calls.length,1);
  assert.equal(calls[0].opts.maxSources,1);
  assert.deepEqual(Array.from(calls[0].opts.sources,s=>s.api),[built[1].api]);
  assert.equal(img.src,'https://img.invalid/123.jpg');
  ctx.cancelActiveSearch(true);
  assert.ok(calls[0].opts.signal.aborted);
  visible=null;
  ctx._dbPosterRetry({...img,closest:()=>null});
  write('nh_web_relay',false);
  ctx._dbPosterRetry(img);
  await new Promise(setImmediate);
  assert.equal(visible,null);
  assert.equal(calls.length,1);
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

test("豆瓣直达排除同名不同年、编号冲突、预告与剧集，缺年份时要求多源一致", () => {
  const {ctx} = fixture();
  const match = ctx.NovaLocal.matchChartMovie;
  const target = {name:"风", type:"movie", year:"2020", id:"999"};
  const film = {name:"风",year:"2020",section:"movie",srcId:"a",id:"1"};
  assert.equal(match(target,[film]),film);
  for (const change of [{year:"2014"},{doubanId:"77"},{remark:"预告片"},{section:"tv"},{name:"风2"}])
    assert.equal(match(target,[{...film,...change}],true),null);
  const noYear = {...target,year:""};
  const many = {...film,routes:[{srcId:"a"},{srcId:"b"}]};
  assert.equal(match(noYear,[film],true),null);
  assert.equal(match(noYear,[many]),null);
  assert.equal(match(noYear,[many],true),many);
  assert.equal(match(noYear,[many,{...film,year:"1999"}],true),null);
  assert.equal(match(noYear,[{...film,doubanId:"999"}]).id,"1");
  assert.equal(match({...target,type:"tv"},[film]),null);
});

test("榜单匹配只起播一次，返回和临时离开不自动打开，错误详情不播放", async () => {
  const {ctx,run,read} = fixture();
  const film = {name:"风",year:"2020",type:"movie",id:"12345"};
  const hit = {name:"风",year:"2020",id:"9",srcId:"a",doubanId:"12345",typeName:"剧情片"};
  const detail = {...hit,desc:"简介",groups:[{name:"线路",episodes:[{name:"正片",url:"ok.mp4"}]}]};
  let plays = 0, calls = 0;
  ctx.play = () => { plays++; run("P.vodKey='a:9'"); };
  ctx.renderPagedEpisodes = ctx.renderSearchResults = noop;
  ctx.NovaLocal.searchVodMulti = async (q,opts) => {
    opts.onPartial([hit]);
    assert.ok(opts.signal.aborted);
    return [hit];
  };
  ctx.NovaLocal.fetchVodDetail = async () => {calls++;return detail;};
  await ctx.searchChartMovie(film);
  assert.equal(plays,1);
  assert.equal(calls,1);
  assert.equal(read("history")[0].doubanId,film.id);
  assert.ok(!read("history")[0]._quickTarget);
  await run("viewStack[viewStack.length - 1]()");
  assert.equal(plays,1);
  for (const change of [{year:"2004"},{episodeCount:5},{doubanId:"555"},{groups:[{episodes:[{name:"预告片"}]}]}]) {
    ctx.NovaLocal.fetchVodDetail = async () => ({...detail,...change});
    await ctx.openDetail({...hit,_quickTarget:film});
    assert.equal(plays,1);
  }
  let release;
  ctx.NovaLocal.searchVodMulti = () => new Promise(resolve => {release=resolve;});
  ctx.openDetail = () => assert.fail("不能在其他页面打开");
  // 已观看的影片会直连续播，验证取消检索时使用另一部尚未观看的影片。
  const pending = ctx.searchChartMovie({...film,id:"23456",name:"雨"});
  ctx.cancelActiveSearch(true);
  release([hit]);
  await pending;
  assert.equal(plays,1);
});

test("线路记录限量、自动过期，优先续播再考虑本机表现", () => {
  const {ctx,write,run,read} = fixture();
  const {nextRouteStats,routeHealth} = ctx.NovaLocal;
  let stats = {};
  for (let i = 0; i < 100; i++) stats = nextRouteStats(stats, "test"+i, "start", 500);
  stats = nextRouteStats(stats,"a","error");
  stats = nextRouteStats(stats,"b","start",370);
  assert.equal(Object.keys(stats).length,80);
  assert.equal(routeHealth("a",stats,Date.now()+15*86400000),0);
  write("vod_route_stats",stats);
  const r = [{srcId:"a"},{srcId:"b"},{srcId:"c"}];
  assert.deepEqual(ctx.rankRoutes(r).map(x=>x.srcId),["b","c","a"]);
  assert.equal(ctx.rankRoutes(r, r[0])[0],r[0]);
  run("P.mountToken=5; P.sample={token:5,id:'c',at:Date.now()-300};recordRoute(4,'error');recordRoute(5,'start');recordRoute(5,'start')");
  assert.equal(read("vod_route_stats")["src:c"].starts,1);
  assert.equal(read("vod_route_stats")["src:c"].errors,0);
});

test("连续缓冲才切到同集同语言，暂停、恢复、后台和关闭自动换线均不切换", () => {
  const {ctx,run,element,write,timers} = fixture();
  let played;
  ctx.mountSource = (url,at) => {played=[url,at];};
  ctx.renderEpisodes = ctx.toast = noop;
  const v = element("#video");
  Object.assign(v,{currentTime:58,readyState:2,paused:false});
  run(`P.mountToken=3;P._net.visible=true;P.eps=[{name:"第02集",url:"orig"}];P.idx=0;
    P.managed={attempts:0, activeGroupIdx:0, allGroups:[{name:"国语"}],tried:new Set(),backupGroups:[
      {name:"粤语",episodes:[{name:"第2集",url:"wrong-lang"}]},
      {name:"国语",episodes:[{name:"第3集",url:"wrong-ep"}]},
      {name:"国语",episodes:[{name:"第2集",url:"orig"}]},
      {name:"国语",episodes:[{name:"第2集",url:"correct"}]}
    ]}`);
  const wait = () => {
    ctx.watchBuffering(v);
    const id = run("P._net.autoSwitch");
    const timer = timers.get(id);
    assert.equal(timer.ms,12000);
    return timer.fn;
  };
  const pause=wait(); v.paused=true; pause(); v.paused=false;
  const resume=wait(); v.currentTime+=3; resume();
  const background=wait(); ctx.document.hidden=true; background(); ctx.document.hidden=false;
  write("vod_auto_stall",false); wait()();
  assert.equal(played,undefined);
  write("vod_auto_stall",true); wait()();
  assert.deepEqual(played,["correct",61]);
});

test("想看迁移到真实片源，保留片单，已看不在今晚推荐，恢复备份保留本机标记", () => {
  const {ctx,read,write} = fixture();
  const film = {type:"movie",srcId:"douban",id:"456",doubanId:"456",name:"风",year:"2020",rate:"9.2"};
  ctx.writeShelf(film,{status:"want",lists:["周末"]});
  assert.equal(ctx.shelfRows("want").length,1);
  const real = {...film,id:"abc",srcId:"other"};
  ctx.updateShelfPlayback(real,false);
  assert.equal(read("vod_library").length,1);
  assert.equal(ctx.shelfRows("watching")[0].id,"abc");
  assert.equal(ctx.shelfRows("want").length,0);
  ctx.updateShelfPlayback(real,true);
  write("history",[real,{name:"海",srcId:"a",id:"1",year:"2005"}]);
  assert.equal(ctx.shelfRows("watching").length,1);
  assert.equal(ctx.shelfRows("list:周末").length,1);
  assert.equal(ctx.shelfRows("watched").length,1);
  const items=[film,{name:"海",year:"2015",rate:"9"},{name:"海",year:"2005",rate:"9"},{name:"春",rate:"7.9"}];
  assert.deepEqual(ctx.tonightPool(items,8),[items[1]]);
  const stored = read("vod_library")[0];
  ctx.restore({data:{vod_library:[{...stored,status:"want",lists:["云端"]}]}});
  assert.deepEqual(read("vod_library")[0].lists,["周末","云端"]);
  assert.equal(read("vod_library")[0].status,"watched");
  assert.throws(()=>ctx.backupData({vod_library:[{...stored,days:[8]}]}),/影视库/);
});

test("追剧排期跨月跨年，检查超过十二条收藏并忽略离开后的响应", async () => {
  const likes = Array.from({length:14}, (_,i)=>({srcId:"src",id:String(i+1),name:"剧集"+i,episodeCount:1}));
  const {ctx,read,element,write} = fixture();
  write("like",likes);
  const week = ctx.nextWeek(new Date(2026,11,31));
  assert.equal(week[1].date,1);
  assert.equal(week[2].day,6);
  ctx.writeShelf(likes[0],{days:[new Date().getDay()]});
  const batches=[];
  const update = {hasNew:true,latestCount:2,delta:1,latestRemark:"更新至2集"};
  ctx.NovaLocal.checkVodLikesUpdate = async (batch,src,opts) => {
    batches.push(batch.length);
    const k = ctx.NovaHistory.key(batch[0]);
    opts.onChecked(k);
    return {[k]:update};
  };
  ctx.openCalendar();
  assert.match(element("#plannedShows").innerHTML,/剧集0/);
  await element("#scanLikes").onclick();
  assert.deepEqual(batches,[12,2]);
  assert.match(element("#scanStatus").textContent,/12 部暂时无法确认/);
  assert.match(element("#newEpisodes").innerHTML,/更新至2集/);
  assert.ok(read("vod_updates")["src:1"].foundAt);
  ctx.clearVodUpdate("src:1");
  write("like",likes.map(x=>({...x,episodeCount:2})));
  ctx.rememberVodUpdates({"src:1":update},likes);
  assert.equal(read("vod_updates")["src:1"],undefined);
  let release,signal;
  ctx.NovaLocal.checkVodLikesUpdate = (batch,src,opts) => new Promise(resolve=>{release=resolve;signal=opts.signal;});
  const pending=element("#scanLikes").onclick();
  ctx.cancelActiveSearch(true);
  assert.ok(signal.aborted);
  release({"src:1":update});
  await pending;
  assert.equal(read("vod_updates")["src:1"],undefined);
});

test("自定义首页清洗重复和无效配置，隐藏的栏目不发请求", () => {
  const {ctx,element} = fixture({vod_home_layout:[{id:"Feed",hidden:true},{id:"Douban",hidden:true},{id:"invalid"},{id:"Feed"}]});
  let calls = 0;
  ctx.NovaLocal.fetchDoubanHotList = ctx.NovaLocal.fetchVodHomeFeed = async () => {calls++;return [];};
  const order=[];
  element("#homeModules").appendChild = el => { if (el.id) order.push(el.id); };
  for (const id of ["Feed","Douban","Resume","Likes"]) element("#home"+id).id = id;
  ctx.renderHome();
  assert.deepEqual(order,["Feed","Douban","Resume","Likes"]);
  assert.equal(element("#homeFeed").hidden,true);
  assert.equal(calls,0);
  assert.match(element("#view").innerHTML,/今晚看什么/);
});

test("今晚看什么换片不重复，想看可以直接加入和撤销", async () => {
  const {ctx,element,read} = fixture();
  const items = ["风","海","雨"].map((name,i) => ({id:String(i+1),name,type:"movie",rate:9,year:2020}));
  ctx.NovaLocal.fetchMovieTop10 = async () => ({items,at:Date.now(),from:"bundled"});
  const state={genre:11,min:8,id:""};
  await ctx.openTonight(state);
  assert.match(element("#tonightHint").textContent,/离线榜单/);
  const first=state.id;
  element("#nightWant").click();
  assert.equal(read("vod_library")[0].id,first);
  assert.equal(read("vod_library")[0].status,"want");
  element("#nightWant").click();
  assert.deepEqual(read("vod_library"),[]);
  const ids=new Set([first]);
  element("#nightNext").click();
  ids.add(state.id);
  element("#nightNext").click();
  ids.add(state.id);
  assert.equal(ids.size,3);
  const last=state.id;
  element("#nightNext").click();
  assert.notEqual(state.id,last);
});

test("底部选择器保留设置值、触发原事件，返回键先关面板", () => {
  const {ctx,element} = fixture();
  const select=element("#selVodConc");
  Object.assign(select, {id:"selVodConc",options:[{text:"4 路"},{text:"8 路"}], selectedIndex:0,
    after:b=>{b.isConnected=true;}, dispatchEvent:e=>assert.equal(e.type,"change")});
  ctx.Event = Event;
  const root = {querySelectorAll:()=>[select]};
  ctx.syncChoices(root);
  assert.equal(select.hidden,true);
  const dialog = element("dialog");
  dialog.remove=noop;
  select.choice.click();
  assert.match(dialog.innerHTML,/并发片源路数/);
  assert.equal(ctx.requestAppBack(),true);
  assert.equal(select.selectedIndex,0);
  select.choice.click();
  dialog.onclick({target:{closest:sel=>sel==="[data-choice]"?{dataset:{choice:"1"}}:null}});
  assert.equal(select.selectedIndex,1);
  assert.match(select.choice.innerHTML,/8 路/);
});

function musicFixture(initial = {}) {
  return fixture({...initial,vod_home_layout:[{id:"Douban",hidden:true},{id:"Feed",hidden:true}]});
}

function webSources(count) {
  return Array.from({length:count}, (_,i) => ({
    id:'s'+i, name:'测试源'+i, api:'https://s'+i+'.invalid/vod/', enabled:true
  }));
}
const webJson = data => ({ok:true, status:200, text:async()=>JSON.stringify(data)});

const relayPrefix = 'https://cors.tools/proxy?url=';
const relayUrls = url => [relayPrefix+encodeURIComponent(url),
  'https://proxy.cors.dev/'+url, 'https://api.allorigins.win/raw?url='+encodeURIComponent(url)];
const demoVod = {vod_id:17, vod_name:'示例', type_name:'电影', vod_play_url:'正片$https://media.invalid/demo.mp4'};

test("公共中转在直连失败后依次尝试，超时、错误页自动切换，保留完整查询",async()=>{
  const {ctx,timers}=musicFixture();
  const url=ctx.getVodSources()[0].api+'?ac=detail&wd='+encodeURIComponent('示例 + A&B');
  const calls=[], routes=relayUrls(url);
  const before=new Set(timers.keys());
  ctx.fetch=async(target,init)=>{
    calls.push(target);
    if(target===url) throw TypeError('offline');
    assert.equal(init.credentials,'omit');
    assert.equal(init.referrerPolicy,'no-referrer');
    assert.equal(init.redirect,'error');
    assert.deepEqual(Object.keys(init.headers),[]);
    if(target===routes[0]) return new Promise((_,reject)=>init.signal.addEventListener('abort',
      ()=>reject(Object.assign(Error(),{name:'AbortError'}))));
    if(target===routes[1]) return {ok:true,status:200,text:async()=>'<html>error</html>'};
    return webJson({list:[demoVod]});
  };
  const task=ctx.NovaLocal.httpRequest(url,{vod:true});
  await new Promise(setImmediate);
  assert.deepEqual(calls,[url,routes[0]]);
  const waits=[...timers].filter(([id])=>!before.has(id));
  assert.equal(waits.length,1);
  waits[0][1].fn();
  const result=await task;
  assert.equal(JSON.parse(result.body).list[0].vod_id,17);
  assert.deepEqual(calls,[url,...routes]);
});

test("公共中转跳过非片单和错误的详情，收到有效空搜索结果即停止",async()=>{
  const {ctx}=musicFixture();
  const base=ctx.getVodSources()[0].api+'?ac=detail&';
  for(const [query,invalid,valid] of [
    ['wd=test',{list:[{error:'upstream error'}]},{list:[]}],
    ['ids=17',{list:[{...demoVod,vod_id:18}]},{list:[demoVod]}]
  ]){
    const target=base+query, calls=[];
    ctx.fetch=async url=>{
      calls.push(url);
      if(url===target) return {ok:false,status:502,text:async()=>''};
      return webJson(calls.length===2 ? invalid : valid);
    };
    const result=await ctx.NovaLocal.httpRequest(target,{vod:true});
    assert.deepEqual(calls,[target,...relayUrls(target).slice(0,2)]);
    assert.deepEqual(JSON.parse(result.body),valid);
  }
});

test("公共中转遇到限流先换线路，之后仍先直连，关闭开关后不再转发",async()=>{
  const {ctx,emit}=musicFixture();
  const target=ctx.getVodSources()[0].api+'?ac=detail&pg=1', routes=relayUrls(target);
  const calls=[];
  ctx.fetch=async url=>{
    calls.push(url);
    if(url===target) throw TypeError('offline');
    if(url===routes[0])return {ok:false,status:429,text:async()=>''};
    return webJson({list:[demoVod]});
  };
  for(let i=0;i<2;i++)assert.ok((await ctx.NovaLocal.httpRequest(target,{vod:true})).ok);
  assert.deepEqual(calls,[target,routes[0],routes[1],target,routes[1]]);
  ctx.renderMe();
  ctx.fetch=async url=>{
    calls.push(url);
    if(url===target)throw TypeError('offline');
    await emit('#toggleWebRelay','click');
    return {ok:false,status:503,text:async()=>''};
  };
  await ctx.NovaLocal.httpRequest(target,{vod:true});
  assert.deepEqual(calls.slice(5),[target,routes[1]]);
});

test("公共中转连续连接失败会暂时跳过，稍后恢复，原始直连一直优先",async()=>{
  const {ctx}=musicFixture();
  const target=ctx.getVodSources()[0].api+'?ac=detail&pg=1', routes=relayUrls(target);
  const calls=[];
  let now=Date.now();
  ctx.Date={now:()=>now};
  ctx.fetch=async url=>{
    calls.push(url);
    if(url===target||url===routes[0]) throw TypeError('offline');
    return webJson({list:[demoVod]});
  };
  for(let i=0;i<3;i++)await ctx.NovaLocal.httpRequest(target,{vod:true});
  assert.deepEqual(calls,[target,routes[0],routes[1],target,routes[0],routes[1],target,routes[1]]);
  now+=31000;
  await ctx.NovaLocal.httpRequest(target,{vod:true});
  assert.deepEqual(calls.slice(8),[target,routes[0],routes[1]]);
});

test("公共中转为额外传输留时间，直连超时设置不变，首屏有总上限",async()=>{
  const {ctx,timers}=musicFixture();
  const sources=ctx.getVodSources().slice(0,6), times=[];
  const before=new Set(timers.keys());
  ctx.fetch=async url=>{
    const waits=[...timers].filter(([id])=>!before.has(id)).map(([,t])=>t.ms);
    times.push([waits[0],waits.at(-1)]);
    if(url.startsWith('https://api.allorigins.win/'))return webJson({list:[demoVod]});
    throw TypeError('offline');
  };
  const target=sources[0].api+'?ac=detail&pg=1';
  assert.ok((await ctx.NovaLocal.httpRequest(target,{vod:true,timeoutMs:6500})).ok);
  assert.deepEqual(times.map(t=>t[1]),[6500,9500,9500,3000]);
  times.length=0;
  ctx.fetch=async()=>{
    const pending=[...timers].filter(([id])=>!before.has(id)).map(([,t])=>t.ms);
    if(!times.length)times.push(...pending);
    return webJson({list:[demoVod]});
  };
  await ctx.NovaLocal.fetchVodHomeFeed({sources,forceRefresh:true});
  assert.ok(times.includes(28500));
});

test("公共中转首屏并发时分散到两条线路，慢线路不会阻塞其他结果",async()=>{
  const {ctx,timers}=musicFixture(), sources=ctx.getVodSources().slice(0,6);
  const urls=sources.map(s=>s.api+'?ac=detail&pg=1');
  const calls=[], before=new Set(timers.keys());
  ctx.fetch=async(url,init)=>{
    calls.push(url);
    if(urls.includes(url))throw TypeError('offline');
    if(url.startsWith(relayPrefix)){
      return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('cancelled'))));
    }
    return webJson({list:[demoVod]});
  };
  const task=ctx.NovaLocal.fetchVodHomeFeed({sources,forceRefresh:true});
  await new Promise(setImmediate);
  assert.ok(calls.includes(relayUrls(urls[0])[0]));
  assert.ok(calls.includes(relayUrls(urls[1])[1]));
  assert.ok(!calls.includes(urls[5]));
  const wait=[...timers].find(([id,t])=>!before.has(id)&&t.ms===900);
  assert.ok(wait);
  wait[1].fn();
  const feed=await task;
  assert.equal(feed.items[0]?.name,'示例');
  assert.equal(calls.filter(u=>u.includes('allorigins')).length,0);
});

test("公共中转第一条可用即停止，覆盖首页、搜索、详情和分类",async()=>{
  const {ctx}=musicFixture();
  const api=ctx.NovaLocal, sources=ctx.getVodSources().slice(0,1), calls=[];
  ctx.fetch=async(url,init)=>{
    calls.push({url,init});
    if(!url.startsWith(relayPrefix)) throw TypeError('Failed to fetch');
    return webJson({list:[demoVod],class:[{type_id:1,type_name:'电影'}]});
  };
  assert.equal((await api.fetchVodHomeFeed({sources})).items[0]?.name,'示例');
  assert.equal((await api.searchVodMulti('示例 + A&B',{sources}))[0]?.id,'17');
  const detail=await api.fetchVodDetail(sources[0].id,'17',sources);
  assert.equal(detail.groups[0].episodes[0].url,'https://media.invalid/demo.mp4');
  assert.equal((await api.fetchVodSourceCategories(sources[0]))[0].name,'电影');
  assert.equal(calls.length,8);
  for(let i=0;i<calls.length;i+=2){
    const direct=calls[i], relay=calls[i+1];
    assert.ok(direct.url.startsWith(sources[0].api));
    assert.equal(relay.url,relayPrefix+encodeURIComponent(direct.url));
    assert.equal(relay.init.credentials,'omit');
    assert.equal(relay.init.referrerPolicy,'no-referrer');
    assert.deepEqual(Object.keys(relay.init.headers),[]);
    assert.equal(relay.init.redirect,'error');
    assert.equal(relay.init.body,undefined);
  }
  assert.equal(new URL(calls[2].url).searchParams.get('wd'),'示例 + A&B');
});

test("公共中转不抢跑，成功、空片单、拒绝访问、限流及取消均不触发",async()=>{
  const {ctx}=musicFixture();
  const url=ctx.getVodSources()[0].api+'?ac=detail&pg=1';
  let calls=0;
  for(const status of [200,401,403,404,410,429]){
    ctx.fetch=async()=>{calls++;return {ok:status===200,status,text:async()=>'{"list":[]}'};};
    const got=await ctx.NovaLocal.httpRequest(url,{vod:true});
    assert.equal(got.status,status);
  }
  assert.equal(calls,6);
  const ac=new AbortController();
  let release;
  ctx.fetch=async()=>{calls++;return new Promise((_,reject)=>{release=reject;});};
  const task=ctx.NovaLocal.httpRequest(url,{vod:true,signal:ac.signal});
  await new Promise(setImmediate);
  assert.equal(calls,7);
  ac.abort();
  release(new TypeError('aborted'));
  assert.equal((await task).ok,false);
  assert.equal(calls,7);
});

test("公共中转支持超时后恢复和用户取消，代理端失败不会误判片源已下线",async()=>{
  const {ctx,timers}=musicFixture();
  const url=ctx.getVodSources()[0].api+'?ac=detail&pg=1';
  const seen=[];
  ctx.fetch=(target,init)=>{
    seen.push(target);
    if(target.startsWith(relayPrefix)) return Promise.resolve(webJson({list:[demoVod]}));
    return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Object.assign(Error(),{name:'AbortError'}))));
  };
  const result=ctx.NovaLocal.httpRequest(url,{vod:true,timeoutMs:4500});
  [...timers.values()].find(t=>t.ms===4500).fn();
  assert.equal((await result).ok,true);
  assert.equal(seen.length,2);
  const ac=new AbortController();
  let relaySignal;
  ctx.fetch=async(target,init)=>{
    if(!target.startsWith(relayPrefix))throw TypeError('offline');
    relaySignal=init.signal;
    return new Promise((_,reject)=>relaySignal.addEventListener('abort',()=>reject(Error('cancelled'))));
  };
  const cancelled=ctx.NovaLocal.httpRequest(url,{vod:true,signal:ac.signal});
  await new Promise(setImmediate);
  ac.abort();
  assert.ok(relaySignal?.aborted);
  assert.equal((await cancelled).ok,false);
  for(const response of [{ok:false,status:404,text:async()=>''},{ok:true,status:200,text:async()=>'<html>Unavailable</html>'}]){
    let attempts=0;
    ctx.fetch=async target=>{
      attempts++;
      if(target===url)throw TypeError('offline');
      return response;
    };
    const failed=await ctx.NovaLocal.httpRequest(url,{vod:true});
    assert.equal(failed.status,0);
    assert.equal(failed.ok,false);
    assert.equal(failed.relayFailed,true);
    assert.equal(attempts,1+relayUrls(url).length);
  }
});

test("公共中转保留豆瓣热门和分类榜，失败才重试且不转交请求头",async()=>{
  const {ctx}=musicFixture(), seen=[];
  ctx.fetch=async(target,init)=>{
    seen.push({target,init});
    if(!target.startsWith(relayPrefix))return {ok:false,status:503,text:async()=>''};
    const dest=new URL(new URL(target).searchParams.get('url'));
    if(dest.pathname==='/j/search_subjects')return webJson({subjects:[{id:'1',title:'热门示例',rate:'9'}]});
    return webJson(Array.from({length:10},(_,i)=>({title:'分类示例'+i,score:'8',id:i+1})));
  };
  const hot=await ctx.NovaLocal.fetchDoubanHotList('movie_hot',{forceRefresh:true});
  assert.equal(hot[0]?.name,'热门示例');
  const top=await ctx.NovaLocal.fetchMovieTop10(11,{forceRefresh:true});
  assert.equal(top.from,'online');
  assert.equal(seen.length,4);
  for(const i of [1,3]){
    assert.equal(seen[i].target,relayPrefix+encodeURIComponent(seen[i-1].target));
    assert.deepEqual(Object.keys(seen[i].init.headers),[]);
  }
});

test("公共中转不接收私人订阅、凭据、签名、未知站点、内网、WebDAV、非 GET 和 App 请求",async()=>{
  const {ctx}=musicFixture();
  const url=ctx.getVodSources()[0].api+'?ac=detail&pg=1';
  const calls=[];
  ctx.fetch=async target=>{calls.push(target);throw TypeError('Failed to fetch');};
  const cases=[
    [url,{privateRequest:true}], [url,{method:'PUT',body:'data'}], [url,{method:'POST'}],
    [url,{headers:{authorization:'Basic fixture'}}],[url,{headers:{'X-Api-Key':'test'}}],[url,{headers:{Cookie:'x=1'}}],
    [url+'&token=private',{}],[url+'&key=private',{}],[url+'#hidden',{}],[url.replace('https://','https://user:secret@'),{}],
    ['https://private.invalid/api.php/provide/vod/?ac=detail&pg=1',{}],
    ['https://192.168.0.2/api.php/provide/vod/?ac=list&pg=1',{}],
    ['https://movie.douban.com/j/search_subjects?token=test',{douban:true}],
    ['https://subscriptions.invalid/list?key=private',{}]
  ];
  for(const [target,opts] of cases)await ctx.NovaLocal.httpRequest(target,{vod:true,...opts});
  await ctx.NovaLocal.httpRequest(url,{});
  assert.equal(calls.length,cases.length+1);
  ctx.NovaNative={getAppVersion:()=>3};
  await ctx.NovaLocal.httpRequest(url,{vod:true});
  assert.equal(calls.length,cases.length+2);
  let native=0;
  ctx.NovaNative.httpRequest=id=>{native++;ctx.__nhNativeHttpDone(id,{ok:false,status:0,error:'offline'});};
  await ctx.NovaLocal.httpRequest(url,{vod:true});
  assert.equal(native,1);
  assert.equal(calls.filter(x=>relayUrls(url).includes(x)).length,0);
});

test("公共中转网页默认开启且可在设置关闭，App 不显示此开关",async()=>{
  const {ctx,element,emit,read}=musicFixture();
  ctx.renderMe();
  for(const name of ['cors.tools','cors.dev','AllOrigins'])assert.ok(element('#view').innerHTML.includes(name));
  await emit('#toggleWebRelay','click');
  assert.equal(read('nh_web_relay'),false);
  const seen=[];
  ctx.fetch=async url=>{seen.push(url);throw TypeError('offline');};
  await ctx.NovaLocal.searchVodMulti('示例',{sources:ctx.getVodSources().slice(0,1)});
  assert.equal(seen.length,1);
  ctx.NovaNative={httpRequest:noop};
  ctx.renderMe();
  assert.doesNotMatch(element('#view').innerHTML,/toggleWebRelay|AllOrigins|cors\.tools|cors\.dev/);
});

test("安卓直连不带来源页，详情列表拒绝后同站读取简表，搜索词与源参数不丢", async () => {
  const {ctx}=musicFixture();
  const sources=webSources(1);
  sources[0].api+='?key=a%2Fb%2Bc';
  const calls=[];
  ctx.fetch=async(url,opts)=>{
    const u=new URL(url);
    calls.push({u,opts});
    if(u.searchParams.get('ac')==='detail'){
      if(u.searchParams.has('wd')) return {ok:true,status:200,text:async()=>'<html>Unsupported</html>'};
      return {ok:false,status:400,text:async()=>''};
    }
    return webJson({data:{list:[{vod_id:3,vod_name:'示例'}]}});
  };
  const home=await ctx.NovaLocal.fetchVodHomeFeed({sources});
  const search=await ctx.NovaLocal.searchVodMulti('示例 + A&B',{sources});
  assert.equal(home.items[0]?.name,'示例');
  assert.equal(search[0]?.srcId,'s0');
  assert.deepEqual(calls.map(x=>x.u.searchParams.get('ac')),['detail','list','detail','list']);
  assert.equal(calls[3].u.searchParams.get('wd'),'示例 + A&B');
  assert.equal(calls[1].u.searchParams.get('pg'),'1');
  for(const {u,opts} of calls){
    assert.equal(u.host,'s0.invalid');
    assert.equal(u.searchParams.get('key'),'a/b+c');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.equal(opts.credentials,'omit');
  }
  await ctx.NovaLocal.httpRequest('https://dav.invalid/',{privateRequest:true,headers:{Authorization:'Basic test'}});
  assert.equal(calls[4].opts.credentials,undefined);
  assert.equal(calls[4].opts.referrerPolicy,undefined);
});

test("安卓直连导入带查询参数的接口不会在参数值后补斜线",async()=>{
  const {ctx}=musicFixture();
  const url="https://example.invalid/api.php/provide/vod/?key=a%2Fb%2Bc";
  const imported=await ctx.NovaImporter.parseAny(JSON.stringify({api_site:{s:{name:'参数源',api:url}}}));
  const {list}=ctx.NovaImporter.dedupeVodSources([],imported.vodSources);
  assert.equal(list[0].api,url);
  assert.equal(ctx.NovaLocal.webVodPageUrl(list[0],{}),url+'&ac=detail&pg=1');
});

test("安卓直连前面有慢源不占住整批，后面可用源能在截止前返回",async()=>{
  const {ctx,timers}=musicFixture();
  const sources=webSources(18), started=[];
  let live=0, peak=0;
  ctx.fetch=async(url,opts)=>{
    const host=new URL(url).hostname;
    started.push(host);
    peak=Math.max(peak,++live);
    try {
      if(host==='s0.invalid'||host==='s5.invalid'){
        await new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(new Error('取消'))));
      }
      if(host==='s12.invalid')return webJson({list:[{vod_id:1,vod_name:'后面的片源'}]});
      throw TypeError('Failed to fetch');
    } finally {live--;}
  };
  const oldTimers=new Set(timers.keys());
  const task=ctx.NovaLocal.fetchVodHomeFeed({sources});
  await new Promise(setImmediate);
  for(let i=0;i<3;i++){
    for(const [id,timer] of [...timers]) if(!oldTimers.has(id) && timer.ms<500)timer.fn();
    await new Promise(setImmediate);
  }
  const progressed=started.includes('s12.invalid');
  for(const timer of [...timers.values()]) if(timer.ms>=6000)timer.fn();
  const result=await task;
  assert.ok(progressed,'还有空闲请求时不应等待整批超时');
  assert.equal(result.items[0]?.name,'后面的片源');
  assert.equal(result.usedSources.length,5);
  assert.ok(result.usedSources.some(x=>x.id==='s12'));
  assert.ok(peak<=5);
  assert.equal(live,0);
});

test("安卓直连只记录本次实际请求的失败类别，不记录网址或关键词，不重复请求已被阻断的源",async()=>{
  const {ctx,element}=musicFixture();
  ctx.saveVodSources(webSources(4));
  const calls=[];
  ctx.fetch=async(url,init)=>{
    const host=new URL(url).host;
    calls.push(host);
    if(host==='s0.invalid')throw new TypeError('Failed to fetch '+url);
    if(host==='s1.invalid')return {ok:false,status:403,text:async()=>''};
    if(host==='s2.invalid')return {ok:true,status:200,text:async()=>'<html>not JSON</html>'};
    const err=Error('timeout');err.name='AbortError';throw err;
  };
  await ctx.doSearch('查询内容');
  const html=element('#view').innerHTML.split('class="empty"').pop();
  assert.match(html,/连接失败 1/);
  assert.match(html,/超时 1/);
  assert.match(html,/HTTP 403 × 1/);
  assert.match(html,/格式不符 1/);
  assert.doesNotMatch(html,/invalid|查询内容/);
  assert.equal(calls.filter(x=>x==='s0.invalid').length,1);
  assert.equal(calls.filter(x=>x==='s1.invalid').length,1);
});

test("安卓直连遇到跨域限制时能打开同一片源的搜索页，手动片单可选集且不写入备份",async()=>{
  const {ctx,element,emit,read}=musicFixture();
  const sources=webSources(3);
  sources[0].enabled=false;
  sources[2].isAdult=true;
  ctx.saveVodSources(sources);
  ctx.fetch=async()=>{throw TypeError('Failed to fetch');};
  await ctx.doSearch("示例 + 1");
  assert.match(element('#view').innerHTML,/手动读片单/);
  const importing=emit('#manualVodBtn','click');
  const html=element('#modalBody').innerHTML;
  assert.doesNotMatch(html,/测试源0|测试源2/);
  assert.match(html,/noopener noreferrer/);
  const target=new URL(element('#manualVodLink').href);
  assert.equal(target.host,'s1.invalid');
  assert.equal(target.searchParams.get('wd'),'示例 + 1');
  assert.equal(target.searchParams.get('ac'),'detail');
  element('#manualVodText').value=JSON.stringify({list:[
    {vod_id:99,vod_name:'示例 + 1',vod_play_url:'第一集$https://media.invalid/1.m3u8#第二集$https://media.invalid/2.m3u8'},
    {vod_id:98,vod_name:'过滤项',type_name:'成人',vod_play_url:'正片$https://media.invalid/3.mp4'},
    {vod_id:97,vod_name:'无效地址',vod_play_url:'正片$javascript:alert(1)'}
  ]});
  element('#modalOk').click();
  await importing;
  assert.match(element('#sGrid').innerHTML,/示例 \+ 1/);
  assert.doesNotMatch(element('#sGrid').innerHTML,/过滤项|无效地址/);
  let reads=0;
  ctx.fetch=async()=>{reads++; throw TypeError('Failed to fetch');};
  const detail=await ctx.NovaLocal.fetchVodDetail('s1','99',sources);
  assert.equal(detail.groups[0].episodes[1].url,'https://media.invalid/2.m3u8');
  assert.equal(reads,0);
  assert.doesNotMatch(JSON.stringify([read('source'),read('history'),read('like')]),/media\.invalid/);
  const results=await ctx.NovaLocal.searchVodMulti('示例',{sources});
  assert.equal(results.length,1);
  assert.equal((await ctx.NovaLocal.searchVodMulti('另一部',{sources})).length,0);
  await ctx.NovaLocal.NovaCache.clearTemp();
  await assert.rejects(ctx.NovaLocal.fetchVodDetail('s1','99',sources));
});

test("安卓直连手动读取只收带分集的 JSON，按源隔离，首页不混入关闭的源",async()=>{
  const {ctx}=musicFixture();
  const api=ctx.NovaLocal, sources=webSources(2);
  const raw=JSON.stringify({list:[{vod_id:3,vod_name:'临时示例',vod_play_url:'正片$https://media.invalid/a.mp4'}]});
  assert.equal(api.webVodPageUrl(sources[0],{page:2,typeId:'36'}),'https://s0.invalid/vod/?ac=detail&t=36&pg=2');
  assert.equal(api.webVodPageUrl({api:'javascript:alert(1)'}),'');
  assert.throws(()=>api.importVodPage(sources[0],'<html>bad</html>'),/JSON/);
  assert.throws(()=>api.importVodPage(sources[0],'{"list":[]}'),/片单/);
  assert.throws(()=>api.importVodPage({...sources[0],enabled:false},raw));
  assert.equal(api.importVodPage(sources[0],raw).length,1);
  const page=await api.fetchVodHomeFeed({sources});
  assert.equal(page.items[0]?.name,'临时示例');
  assert.ok(page.manual);
  assert.equal((await api.fetchVodHomeFeed({sources,sourceId:'s1'})).items.length,0);
  await assert.rejects(api.fetchVodDetail('s1',3,sources));
  sources[0].enabled=false;
  assert.equal((await api.fetchVodHomeFeed({sources})).items.length,0);
  await assert.rejects(api.fetchVodDetail('s0',3,sources));
});

test("手机网页在不支持正则后行断言的环境中也能导源，词边界不变", () => {
  const {ctx} = musicFixture();
  const files = JSON.parse(source("web-version.json")).files.filter(f=>f.endsWith(".js"));
  for (const file of files) {
    assert.ok(!/\(\?<([!=])/.test(source(file)), file + " 含旧浏览器无法解析的后行断言");
  }
  for (const name of ["AV", "测试-sm!", "新AV站"]) assert.ok(ctx.NovaImporter.isAdultCategory(name));
  for (const name of ["Avatar", "Small", "Travel"]) assert.ok(!ctx.NovaImporter.isAdultCategory(name));
  assert.ok(ctx.NovaImporter.isAdultItem({name:"片名 FC2-12"}));
  assert.ok(!ctx.NovaImporter.isAdultItem({name:"abcFC2-12"}));
});

test("手机网页升级 HTTP 公开请求并保持直连，原生桥和 WebDAV 请求不受影响", async () => {
  const {ctx} = musicFixture();
  const req = [], native = [];
  ctx.fetch = async (url, init) => { req.push({url,init}); return webJson({ok:1}); };
  const raw = 'http://s.invalid/vod/?wd=A%2FB&pg=4';
  const headers = {'User-Agent':'app','Referer':'https://other.invalid/'};
  await ctx.NovaLocal.fetchJson(raw,{headers});
  assert.deepEqual(req.map(x=>x.url),['https://s.invalid/vod/?wd=A%2FB&pg=4']);
  assert.deepEqual(Object.keys(req[0].init.headers),[]);
  await ctx.NovaLocal.httpRequest('https://dav.invalid/private',{privateRequest:true,headers:{Authorization:'Basic test'}});
  assert.equal(req[1].url,'https://dav.invalid/private');
  assert.equal(req[1].init.redirect,'error');
  assert.equal(req[1].init.headers.Authorization,'Basic test');
  ctx.location.protocol='http:';
  await ctx.NovaLocal.httpRequest(raw);
  assert.equal(req[2].url,raw);
  ctx.location.protocol='https:';
  ctx.NovaNative = {httpRequest(id,url,method,h){
    native.push([url,JSON.parse(h)]);
    ctx.__nhNativeHttpDone(id,{ok:true,status:200,body:'{}'});
  }};
  await ctx.NovaLocal.fetchJson(raw,{headers});
  assert.deepEqual(native,[[raw,headers]]);
  assert.equal(req.length,3);
});

test("手机网页禁用 IndexedDB 时从内存缓存读取片库", async () => {
  let calls=0;
  const ctx={get indexedDB(){throw new Error("SecurityError");}};
  const fetch=async()=>{calls++;return webJson({list:[{vod_id:5,vod_name:'缓存示例'}]});};
  const env=vm.createContext({window:ctx,URL,fetch,setTimeout,clearTimeout,AbortController});
  for(const file of ["source_importer.js","local_engine.js"])vm.runInContext(source(file),env);
  const sources=webSources(1);
  await ctx.NovaLocal.fetchVodHomeFeed({sources});
  const again=await ctx.NovaLocal.fetchVodHomeFeed({sources});
  assert.equal(again.items[0]?.name,'缓存示例');
  assert.equal(calls,1);
});

test("手机网页缓存打开一直无响应时不阻塞片源，迟到的连接会关闭",async()=>{
  const {ctx,timers}=musicFixture();
  const open={};
  let closed=false;
  ctx.indexedDB={open:()=>open};
  ctx.fetch=async()=>webJson({list:[{vod_id:7,vod_name:'本地模拟'}]});
  const before=new Set(timers.keys());
  const pending=ctx.NovaLocal.fetchVodHomeFeed({sources:webSources(1)});
  const deadline=[...timers].find(([id])=>!before.has(id))?.[1];
  assert.ok(deadline && deadline.ms<=2000);
  deadline.fn();
  assert.equal((await pending).items[0].name,'本地模拟');
  open.result={close(){closed=true;}};
  open.onsuccess();
  assert.ok(closed);
});

test("手机网页首页首批不可读就换一批，翻页仍读命中批次，单源不串台", async () => {
  const {ctx} = musicFixture();
  const sources=webSources(16);
  sources[5].enabled=false;
  sources[6].isAdult=true;
  const seen=[];
  ctx.fetch=async url=>{
    const u=new URL(url);
    seen.push(u.host);
    if(u.host!=='s8.invalid') throw new TypeError('Failed to fetch');
    return webJson({list:Array.from({length:15},(_,i)=>({vod_id:i+1,vod_name:'示例'+u.searchParams.get('pg')+'-'+i}))});
  };
  const page=await ctx.NovaLocal.fetchVodHomeFeed({sources});
  assert.equal(page.items[0]?.name,'示例1-0');
  assert.equal(page.sourceOkCount,1);
  assert.equal(page.hasMore,true);
  assert.deepEqual(seen,['s0.invalid','s1.invalid','s2.invalid','s3.invalid','s4.invalid',
    's7.invalid','s8.invalid','s9.invalid','s10.invalid','s11.invalid']);
  seen.length=0;
  const second=await ctx.NovaLocal.fetchVodHomeFeed({sources,page:2});
  assert.equal(second.items[0]?.name,'示例2-0');
  assert.deepEqual(seen,['s7.invalid','s8.invalid','s9.invalid','s10.invalid','s11.invalid']);
  seen.length=0;
  const pinned=await ctx.NovaLocal.fetchVodHomeFeed({sources,sourceId:'s0'});
  assert.equal(pinned.items.length,0);
  assert.deepEqual(seen,['s0.invalid']);
});

test("手机网页刷新后换了一批可用片源，下一页不混用之前的缓存",async()=>{
  const {ctx}=musicFixture();
  const sources=webSources(6);
  let host='s0.invalid';
  ctx.fetch=async url=>{
    if(new URL(url).host!==host) throw TypeError('Failed to fetch');
    return webJson({list:[{vod_id:1,vod_name:'示例'}]});
  };
  await ctx.NovaLocal.fetchVodHomeFeed({sources});
  const old=await ctx.NovaLocal.fetchVodHomeFeed({sources,page:2});
  assert.equal(old.items[0].srcId,'s0');
  host='s5.invalid';
  const first=await ctx.NovaLocal.fetchVodHomeFeed({sources,forceRefresh:true});
  const next=await ctx.NovaLocal.fetchVodHomeFeed({sources,page:2,usedSources:first.usedSources});
  assert.equal(next.items[0].srcId,'s5');
});

test("手机网页一旦已有结果或已取消，不再请求其他批次，App 保留原范围", async () => {
  const {ctx}=musicFixture();
  const sources=webSources(12), ac=new AbortController();
  const requests=[];
  ctx.fetch=async url=>{requests.push(url);return webJson({list:[{vod_id:1,vod_name:"片名"}]});};
  await ctx.NovaLocal.fetchVodHomeFeed({sources});
  assert.equal(requests.length,5);
  requests.length=0;
  ctx.fetch=async url=>{requests.push(url);ac.abort();throw Error('已取消');};
  await ctx.NovaLocal.fetchVodHomeFeed({sources,signal:ac.signal,forceRefresh:true});
  assert.equal(requests.length,1);
  requests.length=0;
  ctx.NovaNative={httpRequest(id,url){
    requests.push(url);
    ctx.__nhNativeHttpDone(id,{ok:false,status:0});
  }};
  await ctx.NovaLocal.fetchVodHomeFeed({sources,forceRefresh:true});
  assert.equal(requests.length,5);
});

test("手机网页测速被浏览器拒绝不自动停用或清空片源，保留用户手动关闭状态",async()=>{
  const {ctx,read}=musicFixture();
  const sources=webSources(3);
  sources[2].enabled=false;
  ctx.saveVodSources(sources);
  ctx.fetch=async()=>{throw new TypeError('Failed to fetch');};
  await ctx.runQuickSourceProbeAndClean(false);
  const flags=()=>Object.fromEntries(read('source').map(x=>[x.id,x.enabled]));
  assert.deepEqual(flags(),{s0:true,s1:true,s2:false});
  ctx.fetch=async url=>{
    if(url.includes('s0.invalid'))return webJson({list:[{}]});
    throw new TypeError('Failed to fetch');
  };
  await ctx.runQuickSourceProbeAndClean(true);
  assert.deepEqual(flags(),{s0:true,s1:true,s2:false});
});

test("手机网页清理片源跳过临时拦截页和超时，仍能清除明确的 404",async()=>{
  const {ctx,read}=musicFixture();
  ctx.saveVodSources(webSources(4));
  ctx.fetch=async url=>{
    if(url.includes('s0.invalid'))return webJson({list:[{}]});
    if(url.includes('s1.invalid'))return {ok:true,status:200,text:async()=>'<html>Wait</html>'};
    return {ok:false,status:url.includes('s2.invalid')?404:504,text:async()=>''};
  };
  await ctx.runQuickSourceProbeAndClean(true);
  assert.deepEqual(read('source').map(s=>s.id).sort(),['s0','s1','s3']);
});

test("手机网页旧版测速后零可用源，点恢复才重新启用失败项",async()=>{
  const list=webSources(3).map(s=>({...s,enabled:false}));
  Object.assign(list[0],{alive:false,checkedAt:9999});
  Object.assign(list[2],{alive:false,checkedAt:9999,isAdult:true});
  const {ctx,element,emit,read}=fixture({source:list,nh_sources_320:true,nh_douban_collapsed:true});
  const seen=[];
  ctx.fetch=async url=>{seen.push(new URL(url).host);return webJson({list:[{vod_id:7,vod_name:"恢复示例"}]});};
  await new Promise(setImmediate);
  assert.match(element('#homeGrid').innerHTML,/没有启用/);
  assert.deepEqual(read('source').map(s=>s.enabled),[false,false,false]);
  await emit('#homeReenableBtn','click');
  await new Promise(setImmediate);
  assert.deepEqual(read('source').map(s=>s.enabled),[true,false,false]);
  assert.deepEqual(seen,['s0.invalid']);
  assert.match(element('#homeGrid').innerHTML,/恢复示例/);
});

test("手机网页离开首页时中止在途加载，不再读下一批",async()=>{
  const {ctx,write}=musicFixture();
  ctx.saveVodSources(webSources(11));
  write('vod_home_layout',[{id:"Douban",hidden:true}]);
  const calls=[];
  ctx.fetch=(url,init)=>new Promise((_,reject)=>{
    calls.push({signal:init.signal,reject});
    init.signal.addEventListener('abort',()=>reject(Error("取消")));
  });
  ctx.renderHome();
  await new Promise(setImmediate);
  assert.equal(calls.length,5);
  ctx.cancelActiveSearch(true);
  await new Promise(setImmediate);
  assert.ok(calls.every(c=>c.signal.aborted));
  assert.equal(calls.length,5);
});

test("手机网页搜索区分所有源无法读取和真实零结果",async()=>{
  const {ctx,element}=musicFixture();
  ctx.saveVodSources(webSources(2));
  ctx.fetch=async()=>{throw TypeError("Failed to fetch");};
  await ctx.doSearch("示例");
  assert.match(element("#view").innerHTML,/网页.*片源/);
  assert.doesNotMatch(element("#view").innerHTML,/未检索到/);
  ctx.fetch=async()=>webJson({list:[]});
  await ctx.doSearch("示例");
  assert.match(element("#view").innerHTML,/未检索到/);
});

test("手机网页已支持 HLS 时无需等待外部脚本，在点击事件内直接播放",async()=>{
  const {ctx,element}=musicFixture();
  const video=element('#video');
  video.canPlayType=type=>type.toLowerCase()==='application/x-mpegurl'?'probably':'';
  let played=false;
  video.play=async()=>{played=true;};
  const task=ctx.mountSource('https://media.invalid/native.m3u8');
  assert.ok(played);
  assert.equal(video.src,'https://media.invalid/native.m3u8');
  await task;
});

test("手机网页 HLS 网络错误可直接交给系统播放器，点播保留进度，直播也能回退",async()=>{
  const {ctx,run,element,emit}=musicFixture();
  const video=element('#video');
  video.canPlayType=type=>type==='application/vnd.apple.mpegurl'?'maybe':'';
  const events={};
  ctx.Hls=class {
    static isSupported(){return true;}
    on(name,fn){events[name]=fn;}
    loadSource(url){this.url=url;}
    attachMedia(){}
    destroy(){}
  };
  ctx.Hls.Events={ERROR:'error',MANIFEST_PARSED:'parsed',FRAG_LOADED:'loaded',FRAG_LOAD_PROGRESS:'progress'};
  ctx.Hls.ErrorTypes={NETWORK_ERROR:'network',MEDIA_ERROR:'media'};
  await ctx.mountSource('http://media.invalid/one.m3u8?x=1',36);
  assert.equal(run('P.hls.url'),'https://media.invalid/one.m3u8?x=1');
  const fail=events.error;
  await fail(null,{fatal:true,type:'network'});
  assert.equal(video.src,'https://media.invalid/one.m3u8?x=1');
  video.duration=200;
  await emit('#video','loadedmetadata');
  assert.equal(video.currentTime,36);
  run('P.isLive=true');
  await ctx.mountSource('https://media.invalid/live.m3u8');
  await fail(null,{fatal:true,type:'network'});
  assert.equal(run('P.hls.url'),'https://media.invalid/live.m3u8');
  await events.error(null,{fatal:true,type:'network'});
  assert.equal(video.src,'https://media.invalid/live.m3u8');
  assert.equal(run('P.hls'),null);
});

test("手机网页没有原生 HLS 时，清单加载失败只重读一次，失败后退出等待",async()=>{
  const {ctx,element,timers}=musicFixture();
  element('#video').canPlayType=()=>'';
  const events={}, seen=[];
  ctx.Hls=class {
    static isSupported(){return true;}
    on(name,fn){events[name]=fn;}
    loadSource(url){seen.push(url);}
    attachMedia(){}
    startLoad(){seen.push("resume");}
    destroy(){}
  };
  ctx.Hls.Events={ERROR:'error',MANIFEST_PARSED:'parsed',FRAG_LOADED:'loaded',FRAG_LOAD_PROGRESS:'progress'};
  ctx.Hls.ErrorTypes={NETWORK_ERROR:'network',MEDIA_ERROR:'media'};
  const url='https://media.invalid/main.m3u8';
  const failure={fatal:true,type:'network',details:'manifestLoadError'};
  await ctx.mountSource(url);
  events.error(null,failure);
  const retry=[...timers.values()].find(t=>t.ms===450);
  retry?.fn();
  assert.deepEqual(seen,[url,url]);
  events.error(null,failure);
  assert.match(element('#playerTip').textContent,/异常|无法/);
  assert.deepEqual(seen,[url,url]);
});

test("手机网页预加载升级子清单和分片协议，重复调用不重复读取同一集",async()=>{
  const {ctx}=musicFixture();
  const requests=[];
  ctx.fetch=async url=>{
    requests.push(url);
    const manifest=url.includes('master')?'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=300000\nhttp://s.invalid/sub.m3u8':
      '#EXTM3U\n#EXTINF:3,\nhttp://s.invalid/1.ts';
    return {ok:true,text:async()=>manifest,arrayBuffer:async()=>new ArrayBuffer(10)};
  };
  for(let i=0;i<2;i++)await ctx.prefetchNextEpisode('http://s.invalid/master.m3u8');
  assert.deepEqual(requests,['https://s.invalid/master.m3u8','https://s.invalid/sub.m3u8','https://s.invalid/1.ts']);
});

test("手机网页 HLS 分片按 HTTPS 加载，App 不改原始请求对象",()=>{
  const {ctx}=musicFixture();
  const seen=[];
  ctx.Hls={DefaultConfig:{loader:class {load(info){seen.push(info.url);}}}};
  const Loader=ctx.makePrefetchHlsLoader();
  const input=Object.freeze({url:'http://segments.invalid/a.ts?token=a%2Bb'});
  new Loader().load(input);
  ctx.NovaNative={httpRequest:noop};
  new Loader().load(input);
  assert.deepEqual(seen,['https://segments.invalid/a.ts?token=a%2Bb',input.url]);
});

test("手机网页热门电影读不到时标注离线榜单，电视剧不冒用电影榜",async()=>{
  const {ctx,element,run}=fixture({nh_douban_collapsed:true,vod_home_layout:[{id:"Feed",hidden:true}]});
  const toggle=element("#toggleDoubanBtn");
  const calls=[];
  ctx.fetch=async url=>{calls.push(url);throw TypeError('Failed to fetch');};
  await toggle.onclick();
  assert.match(element("#doubanStatus").textContent,/保存.*电影榜/);
  assert.equal(element("#doubanGrid").innerHTML.match(/class="db-card"/g)?.length,10);
  assert.equal(new URL(calls[0]).host,'movie.douban.com');
  assert.deepEqual(calls.slice(1),relayUrls(calls[0]));
  calls.length=0;
  toggle.onclick();
  run('_homeState.doubanTab="tv_cn"');
  await toggle.onclick();
  assert.equal(new URL(calls[0]).host,'movie.douban.com');
  assert.deepEqual(calls.slice(1),relayUrls(calls[0]));
  assert.doesNotMatch(element("#doubanGrid").innerHTML,/class="db-card"/);
  assert.ok(element("#doubanStatus").hidden);
});

test("手机网页音乐榜加载失败时结束等待，可重试并播放榜单提供的直链",async()=>{
  const {ctx,run,element}=musicFixture();
  run('appMode="music";currentRoute="m_discover"');
  ctx.fetch=async()=>{throw TypeError("Failed to fetch");};
  await ctx.loadChart();
  assert.match(element("#mListWrap").innerHTML,/重试/);
  ctx.fetch=async url=>{
    if(url.includes("meting/"))return webJson([{id:7,title:"示例",artist:"示例歌手",url:"http://audio.invalid/track.mp3"}]);
    throw TypeError("Failed to fetch");
  };
  await ctx.loadChart();
  const song=run("discoverList[0]");
  assert.equal(await ctx.resolveSongUrl(song),'https://audio.invalid/track.mp3');
  ctx.fetch=async()=>webJson({data:[{id:7,freeTrialInfo:{},url:'https://audio.invalid/partial'}]});
  assert.equal(await ctx.resolveSongUrl(song),'');
});

test("多源搜歌覆盖九路，已找到结果仍查其他源，单路失败不会清空列表",async()=>{
  const {ctx} = musicFixture();
  const local = ctx.NovaLocal;
  const enabled = local.getMusicSources().filter(s=>s.enabled);
  assert.equal(enabled.length,9);
  assert.equal(enabled.filter(s=>s.catalog).length,6);
  const requests=[];
  ctx.fetch=async url=>{
    const u=new URL(url);
    requests.push(u);
    const data={
      "music.163.com":{result:{songs:Array.from({length:30},(_,i)=>({id:i+1,name:"曲"+i,ar:[{name:"歌手"}],al:{name:"专辑"}}))}},
      "search.kuwo.cn":{abslist:[{MUSICRID:"MUSIC_111",SONGNAME:"目标 (Live)",ARTIST:"歌手"}]},
      "songsearch.kugou.com":{status:1,data:{lists:[{FileHash:"abc",SongName:"<em>目标</em>",SingerName:"歌手"}]}},
      "c.y.qq.com":{data:{song:{itemlist:[{mid:"qq1",name:"目标",singer:"歌手"}]}}},
      "api.audius.co":{data:[{id:"xyz",title:"独立",user:{name:"音乐人"},is_streamable:true},
          {id:"no",title:"付费",is_streamable:true,is_stream_gated:true}]},
      "itunes.apple.com":{results:[{trackId:102,trackName:"目标",artistName:"歌手",previewUrl:"never"}]},
      "api.deezer.com":{data:[{id:19,title:"目标 (伴奏)",artist:{name:"歌手"},preview:"never"}]},
      "lrclib.net":[{id:7,trackName:"目标",artistName:"歌手",plainLyrics:"not stored"}]
    }[u.hostname];
    if (!data) throw Error("unavailable");
    return {ok:true,status:200,text:async()=>JSON.stringify(data)};
  };
  let status;
  const a=await local.searchMusicTracks("歌手 目标",{limit:300,onProgress:s=>status=s});
  assert.equal(requests.length,9);
  assert.equal(status.hits,8);
  assert.equal(status.failed,1);
  assert.equal(status.more,true);
  assert.equal(a[0].name,"目标");
  assert.equal(a[0].alternates.length,3);
  assert.equal(ctx.musicResultsForSource(a,"qq_catalog")[0].id,"qq1");
  assert.ok(a.some(x=>x.name.includes("伴奏")));
  assert.ok(a.some(x=>x.name.includes("Live")));
  assert.ok(!JSON.stringify(a).match(/never|付费|not stored/));
  requests.length=0;
  await local.searchMusicTracks("歌手 目标",{limit:300,page:2});
  assert.ok(!requests.some(u=>["c.y.qq.com","lrclib.net"].includes(u.hostname)));
  assert.equal(requests.find(u=>u.hostname==="search.kuwo.cn").searchParams.get("pn"),"1");
  assert.equal(requests.find(u=>u.hostname==="music.163.com").searchParams.get("offset"),"30");
  assert.equal(requests.find(u=>u.hostname==="songsearch.kugou.com").searchParams.get("page"),"2");
});

test("音乐旧设置保留，禁用来源不查询，多个自定义平台共用地址也能导入",async()=>{
  const {ctx,read}=musicFixture({nh_music_sources_v3:[{id:"kuwo_direct",enabled:false},{id:"meting_injahow",builtin:true,api:"https://example.invalid/"}]});
  const local=ctx.NovaLocal;
  assert.ok(!local.getMusicSources().find(s=>s.id==="kuwo_direct").enabled);
  assert.ok(!local.getMusicSources().some(s=>s.id==="meting_injahow"));
  const meting=[];
  for (const server of ["kugou","tencent","kugou"]) {
    const parsed=await ctx.NovaImporter.parseAny("https://meting.example.invalid/api?server="+server+"&type=search&id=abc");
    assert.equal(parsed.musicSources[0].server,server);
    meting.push(parsed.musicSources[0]);
  }
  const add=local.addCustomMusicSources(meting);
  assert.equal(add.addedCount,2);
  assert.equal(new Set(add.list.map(s=>s.id)).size,add.list.length);
  local.saveMusicSources(add.list.map(s=>({...s,enabled:!s.builtin})));
  const calls=[];
  ctx.fetch=async url=>{
    const server=new URL(url).searchParams.get("server");
    calls.push(server);
    return {ok:true,text:async()=>JSON.stringify([{title:server,author:"作者",url:"https://example.invalid/file"}])};
  };
  const rows=await local.searchMusicTracks("test");
  assert.deepEqual(calls.sort(),["kugou","tencent"]);
  assert.equal(rows.length,2);
  assert.equal(read("nh_music_sources_v3").filter(s=>s.enabled).length,2);
});

test("歌名歌手相同保留备用源，现场版、伴奏、不同歌手不能替代原唱",async()=>{
  const {ctx}=musicFixture();
  const local=ctx.NovaLocal;
  const catalog={source:"qq",sourceId:"qq_catalog",catalog:true,name:"晴天",artist:"周杰伦",id:"abc"};
  const exact={source:"netease",sourceId:"netease_direct",id:"567",name:"晴天",artist:"周杰伦"};
  const merged=local.mergeMusicTracks([[catalog],[exact]],"晴天",40);
  assert.equal(merged.length,1);
  assert.equal(merged[0].source,"netease");
  const wanted=ctx.musicResultsForSource(merged,"qq_catalog")[0];
  const calls=[];
  ctx.fetch=async url=>{
    calls.push(url);
    return {ok:true,text:async()=>JSON.stringify({data:[{id:567,url:"https://example.invalid/song",br:320000}]})};
  };
  const resolved=await local.resolveMusicTrackUrl(wanted,"320");
  assert.equal(resolved.url,"https://example.invalid/song");
  assert.equal(resolved.fallbackTrack.id,"567");
  assert.equal(calls.length,1);
  ctx.fetch=async url=>{ if(url.includes("enhance/player")) calls.push(url);throw Error("offline"); };
  for (const change of [{name:"晴天 (Live)"},{name:"晴天（伴奏）"},{artist:"其他人"}]) {
    const r=await local.resolveMusicTrackUrl({...catalog,alternates:[{...exact,...change}]});
    assert.equal(r.url,"");
  }
  assert.equal(calls.length,1);
  const r=await local.resolveMusicTrackUrl({id:"x23",name:"独立",source:"audius"});
  assert.ok(r.streamOnly);
  assert.match(r.url,/\/x23\/stream\?/);
});

test("取消音乐查询会中止在途请求，不再启动剩余来源",async()=>{
  const {ctx}=musicFixture();
  const ac=new AbortController();
  let started=0,aborted=0,updates=0;
  ctx.fetch=(url,{signal})=>new Promise((resolve,reject)=>{
    started++;
    signal.addEventListener("abort",()=>{aborted++;reject(Error("cancel"));});
  });
  const pending=ctx.NovaLocal.searchMusicTracks("歌手",{signal:ac.signal,onProgress:()=>updates++});
  assert.equal(started,5);
  ac.abort();
  assert.equal((await pending).length,0);
  assert.equal(aborted,5);
  assert.equal(updates,0);
  assert.equal(started,5);
});

test("搜歌保留超过45条，分页追加去重，迟到的榜单不覆盖搜索",async()=>{
  const {ctx,run}=musicFixture();
  let release;
  ctx.NovaLocal.fetchJson=()=>new Promise(resolve=>{release=resolve;});
  ctx.go=ctx.renderMusicDiscover=noop;
  run("appMode='music'; currentRoute='m_discover'");
  const chart=ctx.loadChart();
  ctx.NovaLocal.searchMusicTracks=async (q,o)=>{
    const rows=Array.from({length:50},(_,i)=>({id:String(i+(o.page===1?1:41)),source:"kuwo",sourceId:"kuwo_direct",name:"云"+(i+(o.page===1?1:41)),artist:"A"}));
    o.onProgress({total:1,done:1,hits:1,more:true,failed:0},rows);
    return rows;
  };
  await ctx.searchMusic("云");
  assert.equal(run("discoverList.length"),50);
  await ctx.searchMusic("云",2);
  assert.equal(run("discoverList.length"),90);
  release({playlist:{tracks:[{id:"x",name:"榜单"}]}});
  await chart;
  assert.equal(run("discoverList.length"),90);
  assert.equal(run("mSearchQuery"),"云");
});

test("仅有曲目信息且找不到音频时不打断正在播放的歌",async()=>{
  const {ctx,run,read}=musicFixture();
  run("curSong={name:'当前歌曲',id:'1'}");
  ctx.NovaLocal.resolveMusicTrackUrl=async()=>({url:""});
  await ctx.playSongFromList([{name:"新歌",source:"qq",catalog:true,id:"2"}],0,true);
  assert.equal(run("curSong.name"),"当前歌曲");
  assert.equal(read("music_hist"),null);
});

test("竖屏工具栏只保留一个全屏键，快退、快进30s/60s和字幕按钮可用", async () => {
  const {ctx,run,element,emit} = fixture();
  const markup = source("index.html").split('id="playerLayer"')[1].split('id="modal"')[0];
  assert.equal((markup.match(/id="btnFs"/g) || []).length,1);
  assert.doesNotMatch(markup,/btnBoxFs|player-box-fs/);
  assert.ok(markup.indexOf('id="btnFs"') > markup.indexOf('class="player-ctrl"'));
  assert.match(markup, /id="btnFwd30"/);
  assert.match(markup, /id="btnFwd60"/);
  assert.match(markup, /id="btnSubtitle"/);
  ctx.syncFsButtons(true);
  assert.match(element("#btnFs").innerHTML,/退出/);
  ctx.syncFsButtons(false);
  assert.match(element("#btnFs").innerHTML,/全屏/);
  Object.assign(element("#video"),{currentTime:10,duration:300});
  element("#btnRewind15").click();
  assert.equal(element("#video").currentTime,0);
  await emit("#btnFwd30","click");
  assert.equal(element("#timeNow").textContent,"00:30");
  assert.equal(element("#timeEnd").textContent,"05:00");
  await emit("#btnFwd60","click");
  assert.equal(element("#timeNow").textContent,"01:30");
  const makeClassList = () => {
    const s = new Set();
    return { add: (...a) => a.forEach((x) => s.add(x)), remove: (...a) => a.forEach((x) => s.delete(x)), toggle: (x, f) => (f === undefined ? (s.has(x) ? s.delete(x) : s.add(x)) : (f ? s.add(x) : s.delete(x))), contains: (x) => s.has(x) };
  };
  element("#btnSubtitle").classList = makeClassList();
  element("#btnFwd60").classList = makeClassList();
  run("P.isLive=true; syncVodToolButtons()");
  assert.equal(element("#btnSubtitle").classList.contains("hidden"), true);
  assert.equal(element("#btnFwd60").classList.contains("hidden"), true);
});

test("字幕引擎支持 SRT/VTT/ASS 解析、时间轴渲染与偏移微调，且支持在线字幕列表解析", async () => {
  const {ctx,run,element} = fixture();
  const makeClassList = () => {
    const s = new Set();
    return { add: (...a) => a.forEach((x) => s.add(x)), remove: (...a) => a.forEach((x) => s.delete(x)), toggle: (x, f) => (f === undefined ? (s.has(x) ? s.delete(x) : s.add(x)) : (f ? s.add(x) : s.delete(x))), contains: (x) => s.has(x) };
  };
  element("#playerSubOverlay").classList = makeClassList();
  const srt = "1\n00:00:01,000 --> 00:00:04,000\n你好世界\n\n2\n00:00:05,000 --> 00:00:08,000\n第二行";
  const ok = ctx.applySubtitleContent("demo.srt", srt);
  assert.equal(ok, true);
  ctx.renderVideoSubtitle(2.5);
  assert.equal(element("#playerSubOverlay").textContent, "你好世界");
  assert.equal(element("#playerSubOverlay").classList.contains("hidden"), false);
  run("subState.offsetSec = 2.0");
  ctx.renderVideoSubtitle(2.5);
  assert.equal(element("#playerSubOverlay").classList.contains("hidden"), true);
  assert.equal(element("#playerSubOverlay").textContent, "");
  ctx.renderVideoSubtitle(4.5);
  assert.equal(element("#playerSubOverlay").textContent, "你好世界");
  ctx.clearVideoSubtitle();
  assert.equal(element("#playerSubOverlay").classList.contains("hidden"), true);

  ctx.NovaLocal.fetchText = async () => '<a href="/xml/sub/713/713711.xml">沙丘2 <b>Dune</b> (2024)</a><a class="sug-item" href="/xml/sub/255/255929.xml?utm_source=rlt_suggestion">无关动画字幕</a>';
  const subs = await ctx.searchOnlineSubtitles("沙丘2");
  assert.equal(subs.length, 1);
  assert.equal(subs[0].title, "沙丘2 Dune (2024)");
  assert.equal(subs[0].url, "https://assrt.net/xml/sub/713/713711.xml");
  const emptySubs = await ctx.searchOnlineSubtitles("山村老尸");
  assert.equal(emptySubs.length, 0);
});

test("今晚看什么支持根据观影历史推断偏好类型与限制级分类", async () => {
  const {ctx,element} = fixture();
  const prefs = ctx.NovaLocal.inferHistoryGenres(
    [{ name: "流浪地球2", typeName: "科幻片" }, { name: "星际穿越", typeName: "科幻" }, { name: "悬疑剧", typeName: "悬疑" }],
    []
  );
  assert.equal(prefs[0].name, "科幻");
  let requestedMode = null;
  ctx.NovaLocal.fetchTonightMovies = async (genre, opts) => {
    requestedMode = genre;
    return { items: [{ id: "99", name: "新片推荐", rate: "8.4", year: "2025", type: "movie" }], at: Date.now(), from: "online", reason: "根据你常看的「科幻」推荐" };
  };
  await ctx.openTonight({ genre: "guess", min: 7.5, mode: "recent", id: "" });
  assert.equal(requestedMode, "guess");
  assert.match(element("#tonightCard").innerHTML, /新片推荐/);
});

test("竖屏长剧分组定位当前集、简介转义、单片和直播各自显示对应内容", () => {
  const {ctx,run,element} = fixture();
  run(`P.eps=Array.from({length:56},(_,i)=>({name:"第"+(i+1)+"集"})); P.idx=27;
    P.managed={item:{name:"电影 <标题>",year:2026},info:{desc:"<img src=x>",actor:"张三"},
      activeGroupIdx:0,allGroups:[{name:"源 · 超清"}],libraryItem:{}};
    P._epState={page:0,reversed:true};renderEpisodes()`);
  assert.equal(element("#playerLayer").dataset.kind,"series");
  assert.equal(element("#playerBelow").dataset.panel,"episodes");
  element("#locatePlaying").click();
  assert.equal(run("P._epState.page"),1);
  assert.match(element("#epList").innerHTML,/aria-current="true"[^>]*>第28集/);
  element("#showInfo").click();
  assert.equal(element("#playerBelow").dataset.panel,"info");
  const html = element("#playerInfo").innerHTML;
  assert.match(html,/&lt;标题&gt;/);
  assert.match(html,/张三/);
  assert.match(html,/源 · 超清/);
  assert.doesNotMatch(html,/<img src=x>/);
  element("#showEpisodes").click();
  assert.equal(element("#playerBelow").dataset.panel,"episodes");
  run("P.eps=P.eps.slice(0,1); P.idx=0; renderEpisodes()");
  assert.equal(element("#playerLayer").dataset.kind,"movie");
  assert.equal(element("#playerBelow").dataset.panel,"info");
  assert.equal(element("#showEpisodes").hidden,true);
  run("P.isLive=true; P.managed=null; renderEpisodes()");
  assert.equal(element("#playerLayer").dataset.kind,"live");
  assert.equal(element("#showInfo").hidden,true);
  assert.equal(element("#showEpisodes").textContent,"频道 1");
  assert.equal(element("#playerBelow").dataset.panel,"episodes");
});

test("换到聚合列表之外的源，重新打开仍按源和影片编号直连，不保存临时地址或重新搜片", async () => {
  const {ctx,run,element,read} = fixture();
  const card = {id:"1",srcId:"a",name:"春",year:"2024",doubanId:"123"};
  const calls=[], plays=[];
  let searches=0;
  ctx.NovaLocal.searchVodMulti = async () => {searches++;return [];};
  ctx.NovaLocal.fetchVodDetail = async (srcId,id,sources,others) => {
    calls.push([srcId,id,others.length]);
    const eps = [{name:"第1集",url:"one.mp4"},{name:"第2集",url:"new.mp4"}];
    const groups=[{name:"源 · 国语",srcId,vodId:id,episodes:eps}];
    if (srcId==="z") groups.unshift({name:"改名 · 粤语",srcId,vodId:id,episodes:eps.slice().reverse()});
    return {...card,srcId,id,desc:"简介",groups};
  };
  ctx.mountSource = (url,time) => plays.push([url,time]);
  await ctx.openDetail(card);
  element("#btnPlay0").click();
  ctx.selectEpisodeIndex(1);
  assert.equal(read("progress")["a:1"].epName,"第2集");
  run(`P.managed.allGroups.push({name:"新源 · 粤语",srcId:"z",vodId:"99",
    episodes:[{name:"第1集",url:"one.mp4"},{name:"第2集",url:"old.mp4?temporary=abcdef"}]})`);
  element("#video").currentTime=90;
  ctx.switchToPlayerGroup(1);
  const v = element("#video");
  Object.assign(v,{currentTime:123.9,duration:3600});
  ctx.flushPlaybackPosition();
  v.readyState=3;
  const count=plays.length;
  ctx.selectEpisodeIndex(1);
  assert.equal(plays.length,count);
  const saved=read("progress")["a:1"];
  assert.deepEqual(saved.route,{srcId:"z",id:"99"});
  assert.equal(saved.time,123);
  assert.doesNotMatch(JSON.stringify([read("history"),saved]),/temporary|old\.mp4/);
  v.currentTime=150;
  ctx.closePlayer(true);
  assert.match(element("#btnPlay0").innerHTML,/第2集 · 02:30/);
  element("#btnPlay0").click();
  assert.deepEqual(plays.at(-1),["old.mp4?temporary=abcdef",150]);
  await ctx.openDetail({...read("history")[0], _fromHistory:true});
  assert.deepEqual(plays.at(-1),["new.mp4",150]);
  assert.equal(run("P.idx"),0);
  assert.equal(read("progress")["a:1"].groupName,"改名 · 粤语");
  await ctx.searchChartMovie({id:"123",name:"春",year:"2024",type:"movie"});
  assert.deepEqual(calls.slice(1),[["z","99",0],["z","99",0]]);
  assert.equal(searches,0);
  assert.equal(read("history").length,1);
  assert.equal(run("P.vodKey"),"a:1");
});

test("原片源失效、同编号换片或语种消失时保留断点，不静默搜索或播放错误版本", async () => {
  const card={srcId:"a",id:"1",name:"冬",year:"2020",routes:[{srcId:"b",id:"7"}]};
  const p={idx:0,epName:"第2集",groupName:"源 · 粤语",time:99,route:{srcId:"z",id:"5"}};
  const {ctx,read,run,element}=fixture({history:[card],progress:{"a:1":p}});
  let mode="fail",searches=0,details=0,plays=0;
  ctx.NovaLocal.searchVodMulti=async () => {searches++;return [];};
  ctx.mountSource=()=>{plays++;};
  ctx.NovaLocal.fetchVodDetail=async (srcId,id)=>{
    details++;
    if(mode==="fail") throw new Error("暂不可用");
    const group={srcId,vodId:id,name:mode==="lang"?"源 · 国语":"源 · 粤语",episodes:[{name:"第2集",url:"one.mp4"}]};
    return {...card,srcId,id,year:mode==="wrong"?"2025":"2020",desc:"简介",groups:[group]};
  };
  for(mode of ["fail","wrong","lang"]) {
    await ctx.openDetail({...card,_fromHistory:true});
    if(mode==="fail") assert.match(element("#view").innerHTML,/重试原片源/);
    assert.deepEqual(read("progress")["a:1"],p);
  }
  assert.equal(details,3);
  assert.equal(plays,0);
  mode="ok";
  await ctx.openDetail({...card,_fromHistory:true});
  assert.equal(plays,1);
  assert.equal(await ctx.retryManagedPlayback(run("P.mountToken")),false);
  assert.equal(searches,0);
  assert.equal(read("progress")["a:1"].time,99);
});

test("已保存的片头内断点优先，拖动、自动换线同步进度，清除后不复活", async () => {
  const {ctx,run,read,element,emit}=fixture({skip_cfg:{"a:1":{enabled:true,intro:80,outro:0}}});
  run(`P.vodKey="a:1"; P.idx=0; P.eps=[{name:"正片",url:"one.mp4"}];
    const alt={srcId:"b",vodId:"8",name:"备选",episodes:[{name:"正片",url:"two.mp4"}]};
    P.managed={activeGroupIdx:0,allGroups:[{srcId:"a",vodId:"1",name:"原画"},alt],
      backupGroups:[alt],tried:new Set(),attempts:0}`);
  const video=element("#video");
  Object.assign(video,{duration:600,currentTime:0,readyState:2});
  await ctx.mountSource("one.mp4",32);
  await emit("#video","loadedmetadata");
  assert.equal(video.currentTime,32);
  video.currentTime=62;
  await emit("#video","seeked");
  assert.equal(read("progress")["a:1"].time,62);
  assert.equal(await ctx.retryManagedPlayback(run("P.mountToken")),true);
  assert.deepEqual(read("progress")["a:1"].route,{srcId:"b",id:"8"});
  assert.equal(read("progress")["a:1"].time,62);
  run('historyBlocked.add("a:1"); applyHistoryState(NovaHistory.remove(historyState(),"a:1",Date.now()))');
  video.currentTime=78;
  ctx.flushPlaybackPosition();
  assert.deepEqual(read("progress"),{});
});

test("从影片返回仍保留原搜索结果和分类，只有主动提交才重新搜索", async () => {
  const {ctx,run}=fixture();
  let searches=0, rendered=0;
  ctx.renderSearchResults = () => rendered++;
  ctx.NovaLocal.searchVodMulti=async () => {searches++;return [];};
  run('_searchCache.set("雨",{ts:1,results:[{name:"雨"}],activeCat:"电影"})');
  await ctx.doSearch("雨",true);
  assert.equal(searches,0);
  assert.equal(rendered,1);
  assert.equal(run('_searchCache.get("雨").activeCat'),"电影");
  await ctx.doSearch("雨",false);
  assert.equal(searches,1);
});

test("竖屏视频放大保持竖屏，横屏视频放大保持横屏", async () => {
  const {ctx,element}=musicFixture();
  const classes = new Set();
  const layer = element("#playerLayer");
  layer.classList = {
    add: (...a) => a.forEach(x => classes.add(x)),
    remove: (...a) => a.forEach(x => classes.delete(x)),
    toggle: (x, force) => {
      const on = force === undefined ? !classes.has(x) : !!force;
      if (on) classes.add(x); else classes.delete(x);
      return on;
    },
    contains: x => classes.has(x),
  };
  let locked = "";
  layer.requestFullscreen = async () => {};
  ctx.screen = { orientation: { lock: async dir => { locked = dir; }, unlock: () => {} } };
  ctx.innerHeight = 844;
  ctx.innerWidth = 390;

  // 1. 竖屏视频在浏览器全屏：锁 portrait，不加 fs-rotate
  const v = element("#video");
  v.videoWidth = 720;
  v.videoHeight = 1280;
  await ctx.setPlayerFullscreen(true);
  assert.equal(locked, "portrait");
  assert.equal(classes.has("is-fs"), true);
  assert.equal(classes.has("fs-portrait"), true);
  assert.equal(classes.has("fs-rotate"), false);
  ctx.updateFsRotate();
  assert.equal(classes.has("fs-rotate"), false);
  await ctx.setPlayerFullscreen(false);

  // 2. 横屏视频在浏览器全屏：锁 landscape
  locked = "";
  v.videoWidth = 1920;
  v.videoHeight = 1080;
  await ctx.setPlayerFullscreen(true);
  assert.equal(locked, "landscape");
  assert.equal(classes.has("fs-portrait"), false);
  await ctx.setPlayerFullscreen(false);

  // 3. 旧版 APK（仅含 setFullscreen，无 setFullscreenPortrait）播放竖屏视频不触发强制横屏
  let nativeLandCalls = 0;
  ctx.NovaNative = { setFullscreen: enter => { if (enter) nativeLandCalls++; } };
  v.videoWidth = 720;
  v.videoHeight = 1280;
  await ctx.setPlayerFullscreen(true);
  assert.equal(nativeLandCalls, 0);
  assert.equal(classes.has("is-fs"), true);
  assert.equal(classes.has("fs-portrait"), true);
});

test("搜歌不再污染曲库默认首屏，切模块与点击曲库Tab自动回到推荐或榜单", async () => {
  const { ctx, run, read } = musicFixture({
    music_queue: [{ id: "old_search", name: "上次搜索残留曲", artist: "某人", source: "kuwo" }],
    music_favs: [{ id: "1001", name: "晴天", artist: "周杰伦", source: "netease", group: "我喜欢的音乐" }],
  });
  // 冷启动不把上次 music_queue 的搜索残留塞进 discoverList，有歌单时默认落在为你推荐
  assert.equal(run("discoverList.length"), 0);
  assert.equal(run("curChart"), "__recommend__");

  ctx.NovaLocal.searchMusicTracks = async (_q, o) => {
    const rows = [{ id: "s1", name: "搜到的歌", artist: "测试歌手", source: "kuwo", sourceId: "kuwo_direct" }];
    o?.onProgress?.({ total: 1, done: 1, hits: 1, more: false, failed: 0 }, rows);
    return rows;
  };
  ctx.renderMusicDiscover = noop;
  run("appMode='music'; currentRoute='m_discover'");
  await ctx.searchMusic("搜到的歌");
  assert.equal(run("mIsSearch"), true);
  assert.equal(run("discoverList.length"), 1);
  // 搜歌不覆盖持久化播放队列 music_queue
  assert.equal(read("music_queue")[0].id, "old_search");

  // 切出音乐模块到影视再切回，自动清空搜索态并恢复推荐首页
  ctx.renderHome = noop;
  ctx.switchMode("vod", "home");
  assert.equal(run("mIsSearch"), false);
  assert.equal(run("discoverList.length"), 0);
  assert.equal(run("curChart"), "__recommend__");
});

test("歌单推荐结合相似单曲与常听歌手，过滤已收藏与伴奏，支持缓存与分组切换", async () => {
  const { ctx, run, read } = musicFixture({
    music_favs: [
      { id: "186016", name: "晴天", artist: "周杰伦", source: "netease", sourceId: "netease_direct", group: "华语精选" },
      { id: "25657491", name: "江南", artist: "林俊杰", source: "netease", sourceId: "netease_direct", group: "深夜" },
    ],
    music_fav_groups: ["华语精选", "深夜"],
  });
  let simiCalls = 0;
  let searchQueries = [];
  ctx.NovaLocal.fetchJson = async (url) => {
    if (url.includes("simiSong")) {
      simiCalls++;
      return {
        songs: [
          { id: "9001", name: "七里香", artists: [{ name: "周杰伦" }], album: { name: "七里香", picUrl: "http://p.invalid/1.jpg" } },
          { id: "186016", name: "晴天", artists: [{ name: "周杰伦" }], album: { name: "叶惠美" } }, // 已收藏应被优先过滤
          { id: "9002", name: "晴天 (伴奏)", artists: [{ name: "周杰伦" }], album: { name: "伴奏" } }, // 杂音应被过滤
        ],
      };
    }
    return {};
  };
  ctx.NovaLocal.searchMusicTracks = async (q) => {
    searchQueries.push(q);
    return [
      { id: "k1", name: "修炼爱情", artist: "林俊杰", source: "kuwo", sourceId: "kuwo_direct" },
      { id: "k2", name: "曹操", artist: "林俊杰", source: "kuwo", sourceId: "kuwo_direct" },
    ];
  };
  ctx.renderMusicDiscover = noop;

  await ctx.loadPlaylistRecommendations({ group: "华语精选" });
  assert.ok(simiCalls >= 1);
  assert.ok(searchQueries.includes("周杰伦"));
  const list = run("discoverList");
  assert.ok(list.some((x) => x.name === "七里香"));
  assert.ok(list.some((x) => x.name === "修炼爱情"));
  assert.ok(!list.some((x) => x.name === "晴天 (伴奏)"));
  assert.match(run("mRecMeta.reason"), /华语精选/);
  assert.ok(read("m_rec_cache_v1")?.tracks?.length >= 2);

  // 命中缓存不再重复请求接口
  const prevSimi = simiCalls;
  const prevSearchCnt = searchQueries.length;
  await ctx.loadPlaylistRecommendations({ group: "华语精选" });
  assert.equal(simiCalls, prevSimi);
  assert.equal(searchQueries.length, prevSearchCnt);

  // 强制换一批应跳过缓存重新拉取
  await ctx.loadPlaylistRecommendations({ group: "华语精选", force: true });
  assert.ok(simiCalls > prevSimi);
});

test("一键导入导出全量资料：原生保存桥、清空历史后完整找回观看记录及进度、歌单分组补齐与导源识别", async () => {
  const { ctx, run, read, write, element } = fixture({
    like: [{ srcId: "jyzy", id: "101", name: "庆余年" }],
    history: [{ srcId: "jyzy", id: "101", name: "庆余年", at: 1700000100 }],
    progress: { "jyzy:101": { idx: 2, time: 685, epName: "第3集", at: 1700000100, src: "app" } },
    music_favs: [
      { id: "186016", name: "晴天", artist: "周杰伦", source: "netease", group: "车载精选" },
      { id: "25657491", name: "江南", artist: "林俊杰", source: "netease", group: "深夜慢歌" },
    ],
    music_fav_groups: ["车载精选"],
    music_hist: [{ id: "186016", name: "晴天", artist: "周杰伦", source: "netease" }],
    music_queue: [{ id: "25657491", name: "江南", artist: "林俊杰", source: "netease" }],
    m_mode: "loop",
    live_favs: ["https://live.invalid/cctv1.m3u8"],
  });

  // 1. Android 原生桥一键导出完整 JSON 备份
  let savedFile = null;
  ctx.NovaNative = {
    saveTextFile(filename, content, mimeType) {
      savedFile = { filename, content, mimeType };
      return true;
    },
  };
  assert.equal(ctx.exportFullBackupFile(), true);
  assert.ok(savedFile && savedFile.filename.endsWith(".json"));
  assert.equal(savedFile.mimeType, "application/json");
  const exported = JSON.parse(savedFile.content);
  assert.equal(exported.data.music_favs.length, 2);
  assert.equal(exported.data.history.length, 1);
  assert.equal(exported.data.progress["jyzy:101"].time, 685);
  assert.equal(exported.data.m_mode, "loop");
  assert.equal(exported.data.music_queue.length, 1);

  // 2. 模拟用户在手机上清空过观看历史、删除过单条记录，再通过一键导入恢复该备份
  const target = fixture({
    music_favs: [
      { id: "186016", name: "晴天", artist: "周杰伦", source: "netease", group: "我喜欢的音乐" },
    ],
  });
  target.run('historyBlocked.add("jyzy:101"); applyHistoryState(NovaHistory.clear(historyState(), 1800000000))');
  target.run('applyHistoryState(NovaHistory.remove(historyState(), "jyzy:101", 1800000500))');
  assert.equal(target.read("history").length, 0);

  // 自动点击恢复确认弹窗确定按钮
  target.ctx.modal = async () => true;
  const imported = await target.ctx.handleUniversalSourceImport(savedFile.content, "备份文件");
  assert.equal(imported, true);

  // 验证观看记录与续播进度突破旧清空墓碑 100% 恢复，且后续继续播放可正常写新进度
  assert.equal(target.read("history").length, 1);
  assert.equal(target.read("history")[0].name, "庆余年");
  assert.equal(target.read("progress")["jyzy:101"].time, 685);
  assert.equal(target.run('historyBlocked.has("jyzy:101")'), false);
  target.ctx.saveProgress("jyzy:101", 2, 720, true);
  assert.equal(target.read("progress")["jyzy:101"].time, 720);

  // 验证歌单分组升级保留自定义分组，且自动从曲目中补齐缺失的「深夜慢歌」分组标签
  const restoredFavs = target.read("music_favs");
  assert.equal(restoredFavs.length, 2);
  assert.equal(restoredFavs.find((s) => s.id === "186016").group, "车载精选");
  assert.deepEqual(target.read("music_fav_groups"), ["车载精选", "深夜慢歌"]);
  assert.equal(target.run("musicQueue.length"), 1);
  assert.equal(target.run("mPlayMode"), "loop");
});

test("DLNA 投屏优先走原生 castDlnaAt 续播桥，避免起播抢发 seek", async () => {
  const { ctx, run, element } = fixture();
  const calls = [];
  ctx.NovaNative = {
    hasCastBridge: () => true,
    castDlnaAt: (udn, url, title, sec) => calls.push(["castDlnaAt", udn, url, title, sec]),
    castDlna: (udn, url, title) => calls.push(["castDlna", udn, url, title]),
    controlDlna: (act, val) => calls.push(["controlDlna", act, val]),
  };
  run('P.title = "庆余年 · 第1集"; P.isLive = false; P.idx = 0; P.eps = [{ name: "第1集", url: "https://cdn.example.com/vod/index.m3u8" }];');
  Object.assign(element("#video"), { currentTime: 128.7 });

  await ctx.startDlnaCast("uuid:tv-1", "客厅小米电视");
  assert.deepEqual(calls, [
    ["castDlnaAt", "uuid:tv-1", "https://cdn.example.com/vod/index.m3u8", "庆余年 · 第1集", 128],
  ]);
  assert.equal(run("castState.pendingSeekSec"), 0);
  ctx.__nhDlnaResult({ ok: true, action: "cast", message: "已推送至 客厅小米电视" });
  assert.equal(calls.filter((c) => c[0] === "controlDlna").length, 0);
});

test("包含自定义首页布局对象数组、缺省字段影视库、数字分组与空项脏数据的全字段备份可无报错导出导入", async () => {
  const { ctx } = fixture({
    like: [{ srcId: "jyzy", id: "101", name: "庆余年" }],
    history: [{ srcId: "jyzy", id: "101", name: "庆余年", at: 1700000100 }],
    vod_library: [
      { srcId: "douban", id: "26752088", doubanId: "26752088", name: "我不是药神", status: "watched", lists: [], days: [] },
      { srcId: "jyzy", id: "101", name: "庆余年", status: "watching", lists: ["必看"], days: [5] },
    ],
    vod_home_layout: [
      { id: "Likes", hidden: false },
      { id: "Resume", hidden: false },
      { id: "Douban", hidden: true },
      { id: "Feed", hidden: false },
    ],
    vod_updates: { "jyzy:101": { hasNew: true, delta: 1 } },
    music_favs: [{ id: "186016", name: "晴天", artist: "周杰伦", source: "netease", group: "8090" }],
    music_fav_groups: ["8090", "车载"],
    music_hist: [{ id: "186016", name: "晴天", artist: "周杰伦", source: "netease" }],
    music_queue: [{ id: "186016", name: "晴天", artist: "周杰伦", source: "netease" }],
    nh_shist_vod: ["庆余年"],
    nh_shist_music: ["周杰伦"],
    live_favs: ["https://live.invalid/cctv1.m3u8"],
    live_recent: ["https://live.invalid/cctv1.m3u8"],
    progress: { "jyzy:101": { idx: 0, time: 120, at: 1700000100, src: "app" } },
    skip_cfg: { "jyzy:101": { intro: 90, outro: 120, enabled: true } },
    m_lrc_offsets: { "gd:netease:186016": 0.5 },
    m_lrc_custom: {},
    m_br: "999",
    vod_rate: "1.5",
    m_mode: "random",
    m_rec_group: "8090",
    vod_auto_stall: true,
    nh_vod_concurrency: 12,
    nh_vod_timeout: 3500,
    nh_douban_collapsed: true,
    nh_movie_genre: 17,
  });

  const payload = ctx.buildBackupPayloadObj();
  // 模拟混入旧版空项、缺省字段与数字分组的备份数据
  payload.data.like.unshift(null);
  payload.data.music_favs.unshift(null);
  payload.data.music_fav_groups = [8090, null, "车载"];
  payload.data.vod_library.push({ doubanId: 1292052, name: "肖申克的救赎", status: "want" });
  payload.data.skip_cfg = [];

  const dest = fixture();
  dest.ctx.modal = async () => true;
  assert.equal(await dest.ctx.confirmRestore(payload), true);
  assert.equal(dest.read("vod_home_layout")[0].id, "Likes");
  assert.equal(dest.read("vod_home_layout")[2].hidden, true);
  assert.equal(dest.read("vod_library").length, 3);
  assert.deepEqual(dest.read("music_fav_groups"), ["8090", "车载"]);
  assert.equal(dest.read("music_favs").length, 1);
  assert.equal(dest.read("history").length, 1);

  // 同时兼容旧版 V2 /api/user/sync 嵌套 { sync: { data: ... } } 结构
  const v2Dest = fixture();
  v2Dest.ctx.modal = async () => true;
  assert.equal(await v2Dest.ctx.confirmRestore({ sync: { data: { music_favs: [{ id: "1", name: "稻香" }] } } }), true);
  assert.equal(v2Dest.read("music_favs").length, 1);
});

test("车载歌词模式支持纯上下两行放大、音调变色呼吸灯、上下滑调进度、左右滑切歌与返回退出", async () => {
  const { ctx, run, read, element, emit } = fixture({ mode: "music" });
  const queue = [
    { id: "1", name: "晴天", artist: "周杰伦", source: "netease" },
    { id: "2", name: "江南", artist: "林俊杰", source: "netease" },
    { id: "3", name: "七里香", artist: "周杰伦", source: "netease" },
  ];
  let switchedCalls = [];
  ctx.playSongFromList = async (list, idx, openView) => {
    switchedCalls.push([idx, openView]);
    run(`curSongIdx = ${idx}; curSong = musicQueue[${idx}];`);
    ctx.syncCarLyricSong();
  };
  run(`
    musicQueue = ${JSON.stringify(queue)};
    curSongIdx = 1;
    curSong = musicQueue[1];
    curLyrics = [
      { t: 0, text: "风到这里就是粘" },
      { t: 4, text: "雨到了这里缠成线" },
      { t: 9, text: "圈圈圆圆圈圈" },
      { t: 15, text: "深深看你的脸" }
    ];
    activeLrcIdx = 1;
    audioEl.duration = 200;
    audioEl.currentTime = 4;
  `);

  const layer = element("#carLyricLayer");
  let layerAttr = "amber";
  layer.setAttribute = (k, v) => { if (k === "data-car-theme") layerAttr = v; };
  let layerHidden = true;
  layer.classList.add = (c) => { if (c === "hidden") layerHidden = true; };
  layer.classList.remove = (c) => { if (c === "hidden") layerHidden = false; };
  layer.classList.contains = (c) => (c === "hidden" ? layerHidden : false);

  assert.equal(ctx.openCarLyricMode(), true);
  assert.equal(run("carLyricActive"), true);
  assert.equal(layerHidden, false);
  assert.equal(element("#carSongTitle").textContent, "江南");
  // 验证仅渲染上下两行大字（上行当前句 + 下行下一句预告）
  assert.match(element("#carDualCurr").innerHTML, /雨到了这里缠成线/);
  assert.match(element("#carDualNext").innerHTML, /圈圈圆圆圈圈/);

  // 验证呼吸灯色相随音调高低明显变化（低音 vs 高音）
  const lowHue = ctx.pitchToBreathHue(0.1, "amber");
  const highHue = ctx.pitchToBreathHue(0.92, "amber");
  assert.ok(Math.abs(highHue - lowHue) > 80, "音调高低应驱动呼吸灯色相显著变化");

  // 切换三套车载风格：amber -> hud -> fluid -> amber，且自动写入 m_car_theme
  assert.equal(ctx.cycleCarLyricTheme(), "hud");
  assert.equal(layerAttr, "hud");
  assert.equal(read("m_car_theme"), "hud");
  assert.equal(ctx.cycleCarLyricTheme(), "fluid");
  assert.equal(layerAttr, "fluid");
  assert.equal(ctx.cycleCarLyricTheme(), "amber");
  assert.equal(layerAttr, "amber");

  // 车载舞台上滑调整歌词进度（从第 1 句向前滑 2 句到第 3 句 t=15s）
  await emit("#carLrcStage", "touchstart", { touches: [{ clientX: 180, clientY: 420 }] });
  await emit("#carLrcStage", "touchmove", { touches: [{ clientX: 182, clientY: 325 }], cancelable: true, preventDefault: noop });
  await emit("#carLrcStage", "touchend", { changedTouches: [{ clientX: 182, clientY: 325 }] });
  assert.equal(run("audioEl.currentTime"), 15);
  assert.equal(run("activeLrcIdx"), 3);

  // 车载舞台左滑切下一首 (idx=2)，右滑切上一首 (idx=1)
  await emit("#carLrcStage", "touchstart", { touches: [{ clientX: 240, clientY: 300 }] });
  await emit("#carLrcStage", "touchend", { changedTouches: [{ clientX: 120, clientY: 305 }] });
  assert.equal(switchedCalls.at(-1)[0], 2);
  assert.equal(element("#carSongTitle").textContent, "七里香");

  await emit("#carLrcStage", "touchstart", { touches: [{ clientX: 100, clientY: 300 }] });
  await emit("#carLrcStage", "touchend", { changedTouches: [{ clientX: 220, clientY: 304 }] });
  assert.equal(switchedCalls.at(-1)[0], 1);

  // Android / 系统返回键优先退出车载歌词层（确保 #modal 为隐藏状态），不跳走当前路由
  element("#modal").classList.contains = (c) => c === "hidden";
  assert.equal(ctx.requestAppBack(), true);
  assert.equal(run("carLyricActive"), false);
  assert.equal(layerHidden, true);
});

test("普通播放器拖动歌词时暂停自动滚回，显示目标时间并可点击准星按钮精准跳转", async () => {
  const { ctx, run, element, emit } = fixture({ mode: "music" });
  run(`
    curSong = { id: "1", name: "晴天", artist: "周杰伦", source: "netease" };
    curLyrics = [
      { t: 0, text: "第一句" },
      { t: 12, text: "第二句" },
      { t: 28, text: "第三句" }
    ];
    activeLrcIdx = 0;
    audioEl.duration = 240;
    audioEl.currentTime = 2;
  `);

  const box = element("#lrcBox");
  const lines = [
    { dataset: { i: "0" }, offsetTop: 60, clientHeight: 30, classList: { toggle: noop, remove: noop } },
    { dataset: { i: "1" }, offsetTop: 120, clientHeight: 30, classList: { toggle: noop, remove: noop } },
    { dataset: { i: "2" }, offsetTop: 180, clientHeight: 30, classList: { toggle: noop, remove: noop } },
  ];
  box.clientHeight = 160;
  box.scrollTop = 0;
  box.querySelectorAll = (sel) => (sel.includes("lrc-line") ? lines : []);
  box.querySelector = (sel) => {
    const m = sel.match(/data-i="(\d+)"/);
    return m ? lines[+m[1]] : null;
  };

  ctx.bindLrcBoxSeekHandlers();
  // 用户手指按下并拖动歌词到第 3 句（offsetTop=180 => centerY=195 => scrollTop=115）
  await emit("#lrcBox", "touchstart", {});
  box.scrollTop = 115;
  await emit("#lrcBox", "scroll", {});
  await emit("#lrcBox", "touchend", {});

  assert.equal(run("_lrcUserSeeking"), true);
  assert.equal(run("_lrcSeekTargetIdx"), 2);
  assert.equal(element("#lrcSeekTime").textContent, "00:28");

  // 歌曲继续播放触发 highlightLyric(1) 时，绝对不允许把用户拖到的 scrollTop=115 拉回去
  ctx.highlightLyric(1);
  assert.equal(box.scrollTop, 115);

  // 点击准星跳转按钮，立刻跳至第 3 句时间 28s 并退出拖动状态
  await emit("#lrcSeekGo", "click", { stopPropagation: noop });
  assert.equal(run("audioEl.currentTime"), 28);
  assert.equal(run("activeLrcIdx"), 2);
  assert.equal(run("_lrcUserSeeking"), false);
});

test("底部悬浮播放器 Dock (#miniBar) 左滑切下一首、右滑切上一首，短滑自动回弹不误触", async () => {
  const { ctx, run, element, emit, timers } = fixture({ mode: "music" });
  const queue = [
    { id: "1", name: "晴天", artist: "周杰伦", source: "netease" },
    { id: "2", name: "江南", artist: "林俊杰", source: "netease" },
    { id: "3", name: "夜曲", artist: "周杰伦", source: "netease" },
  ];
  const played = [];
  ctx.playSongFromList = async (list, idx, openView) => {
    played.push([idx, openView]);
    run(`curSongIdx = ${idx}; curSong = musicQueue[${idx}];`);
  };
  run(`
    appMode = "music";
    currentRoute = "m_discover";
    musicQueue = ${JSON.stringify(queue)};
    curSongIdx = 1;
    curSong = musicQueue[1];
  `);
  ctx.updateMiniBar();
  const bar = element("#miniBar");
  assert.match(bar.innerHTML, /上一首 · 晴天/);
  assert.match(bar.innerHTML, /夜曲 · 下一首/);

  // 1. 短距离滑动 (< 52px) 不触发切歌
  await emit("#miniBar", "touchstart", { touches: [{ clientX: 180, clientY: 600 }], target: bar });
  await emit("#miniBar", "touchmove", { touches: [{ clientX: 150, clientY: 601 }], cancelable: true, preventDefault: noop });
  await emit("#miniBar", "touchend", {});
  assert.equal(played.length, 0);

  // 2. 左滑超过阈值 (-76px) 触发下一首 (idx = 2)
  await emit("#miniBar", "touchstart", { touches: [{ clientX: 220, clientY: 600 }], target: bar });
  await emit("#miniBar", "touchmove", { touches: [{ clientX: 140, clientY: 602 }], cancelable: true, preventDefault: noop });
  await emit("#miniBar", "touchend", {});
  for (const [, t] of [...timers]) { if (t.ms === 155) t.fn(); }
  assert.deepEqual(played[0], [2, false]);

  // 3. 右滑超过阈值 (+82px) 触发上一首 (从 2 回到 1)
  run("_miniSwipeAnimating = false;");
  timers.clear();
  await emit("#miniBar", "touchstart", { touches: [{ clientX: 100, clientY: 600 }], target: bar });
  await emit("#miniBar", "touchmove", { touches: [{ clientX: 185, clientY: 603 }], cancelable: true, preventDefault: noop });
  await emit("#miniBar", "touchend", {});
  for (const [, t] of [...timers]) { if (t.ms === 155) t.fn(); }
  assert.deepEqual(played.at(-1), [1, false]);
});

test("今晚看什么限制级未开启时可正常跳转到设置页，且不限评分不过滤无分片源", async () => {
  const { ctx, run, element } = fixture();
  const children = [];
  const hint = element("#tonightHint");
  hint.appendChild = (node) => children.push(node);
  ctx.NovaLocal.fetchTonightMovies = async () => ({
    items: [{ id: "101", name: "限制级测试片", rate: "", year: "2024", type: "movie" }],
    at: Date.now(),
    from: "online",
    reason: "高分尺度向",
  });
  await ctx.openTonight({ genre: "adult", min: 0, mode: "recent", id: "" });
  const goBtn = children.find((n) => n.id === "tonightEnableAdult");
  assert.ok(goBtn, "未开启 18+ 时应渲染去开启按钮");
  goBtn.click();
  assert.equal(run("currentRoute"), "me");
  assert.deepEqual(ctx.tonightPool([{ id: "a", name: "无评分", rate: "" }], 0).length, 1);

  // 已开启 18+ 且存在成人片源时，必须调用 fetchVodHomeFeed 而非不存在的 fetchVodHome
  ctx.setAdultAllowed(true);
  ctx.saveVodSources([{ id: "av1", name: "成人专线", api: "https://adult.example/api.php/provide/vod/", adult: true, enabled: true }]);
  let feedCalledWithAdult = false;
  ctx.NovaLocal.fetchVodHomeFeed = async (opts) => {
    feedCalledWithAdult = !!opts.allowAdult && opts.sources?.[0]?.id === "av1";
    return { items: [{ id: "9001", srcId: "av1", srcName: "成人专线", name: "成人站内影片", pic: "", year: "2026" }] };
  };
  await ctx.openTonight({ genre: "adult", min: 7.5, mode: "recent", id: "" });
  assert.equal(feedCalledWithAdult, true);
  assert.doesNotMatch(element("#tonightHint").textContent, /当前分类暂时不可用/);
  assert.match(element("#tonightCard").innerHTML, /成人站内影片/);
});

test("车载模式支持全主题歌词进度覆盖、逐字YRC解析、双行顺序染色与歌词节奏驱动律动", async () => {
  const { ctx, run, element } = fixture({ mode: "music" });
  const yrc = "[5000,3000](5000,1000,0)风(6000,1000,0)起(7000,1000,0)了\n[12000,4000](12000,2000,0)第一行\n第二行";
  const parsed = ctx.parseLrc(yrc);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].text, "风起了");
  assert.equal(parsed[0].words.length, 3);

  // 同时验证普通双行 LRC 顺序分段覆盖与前奏 0% 逻辑
  run(`
    curSong = { id: "10", name: "测试曲", artist: "歌手", source: "netease" };
    curLyrics = [
      { t: 4, text: "第一句中文\\nFirst Line" },
      { t: 20, text: "间奏后第二句" }
    ];
    activeLrcIdx = -1;
    audioEl.paused = false;
    audioEl.duration = 120;
    audioEl.currentTime = 1.5;
  `);

  // 1. 前奏阶段：覆盖百分比必须为 0%，且处于低能量舒缓状态
  const intro = ctx.computeCarLyricState(1.5);
  assert.equal(intro.liveIdx, -1);
  assert.equal(intro.linePct, 0);
  assert.equal(intro.inSinging, false);
  const introSample = ctx.sampleCarPitchAndEnergy(1500, intro);

  // 2. 句首起唱时刻：触发句首重拍，能量高于前奏/长间奏休止期
  const downbeat = ctx.computeCarLyricState(4.02);
  assert.equal(downbeat.liveIdx, 0);
  assert.equal(downbeat.inSinging, true);
  assert.ok(downbeat.linePulse > 0.85, "句首起唱应触发强节奏脉冲");
  const singSample = ctx.sampleCarPitchAndEnergy(4020, downbeat);
  assert.ok(singSample.energy > introSample.energy + 0.15, "演唱中律动能量应明显高于前奏期");

  // 3. 双行歌词分段顺序覆盖：第一行尚未唱完时第二行为 0%，唱完第一行后第二行才开始递增
  const segHalf = ctx.splitCarLineSegPcts("甲乙丙丁\nABCD", 25);
  assert.ok(segHalf[0] > 0 && segHalf[0] < 100);
  assert.equal(segHalf[1], 0);
  const segSecond = ctx.splitCarLineSegPcts("甲乙丙丁\nABCD", 75);
  assert.equal(segSecond[0], 100);
  assert.ok(segSecond[1] > 0 && segSecond[1] < 100);

  // 4. 默认鎏金 (amber) 主题打开车载模式并执行一帧 rAF，#carDualCurr 应写入 --car-kara-pct
  const props = new Map();
  element("#carDualCurr").style = { setProperty: (k, v) => props.set(k, v) };
  let rafCb = null;
  ctx.requestAnimationFrame = (fn) => { rafCb = fn; return 1; };
  run("audioEl.currentTime = 5.5;");
  assert.equal(ctx.openCarLyricMode("amber"), true);
  assert.equal(typeof rafCb, "function");
  rafCb(5500);
  assert.ok(props.has("--car-kara-pct"), "默认 amber 主题也必须更新歌词覆盖进度");
  assert.notEqual(props.get("--car-kara-pct"), "0%");

  // 5. APK 内置同源 HTTPS 拦截代理存在时，setAudioSource 自动切换同源地址且不触发 Mixed Content
  const audio = element("audio");
  ctx.NovaNative = { getLocalMediaUrl: () => "https://kouyibaba.github.io/novahub-web/__nh_local__/tok/m/m101/track.mp3" };
  const proxiedUrl = ctx.setAudioSource("https://cdn.example.com/song.mp3");
  assert.ok(proxiedUrl.startsWith("https://kouyibaba.github.io/novahub-web/__nh_local__/"));
  assert.equal(audio.crossOrigin, null);
  assert.equal(ctx.isAudioAnalyserEligible(proxiedUrl), true);

  // 兼容旧版 v3.2.8 返回的 http://127.0.0.1 在 HTTPS 页面下自动回退直连，避免 Mixed Content 拦截播放
  ctx.NovaNative = { getLocalMediaUrl: () => "http://127.0.0.1:45678/local/tok/m/m101/track.mp3" };
  const legacyUrl = ctx.setAudioSource("https://cdn.example.com/song.mp3");
  assert.equal(legacyUrl, "https://cdn.example.com/song.mp3");
  assert.equal(audio.crossOrigin, null);
  assert.equal(ctx.isAudioAnalyserEligible(legacyUrl), false);

  // 纯网页无本机后台时保持直连外链，不强行设置 crossOrigin
  ctx.NovaNative = null;
  const directUrl = ctx.setAudioSource("https://cdn.example.com/song.mp3");
  assert.equal(directUrl, "https://cdn.example.com/song.mp3");
  assert.equal(audio.crossOrigin, null);
  assert.equal(ctx.isAudioAnalyserEligible(directUrl), false);
});
