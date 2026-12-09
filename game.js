/* ============================================================
   地铁大亨 · Metro Tycoon 2
   随机地图地铁模拟经营游戏
   - 48×32 地图 / 缩放 / 分区域轨道造价 / 山区
   - 离屏地形缓存 + 路线缓存 + 二叉堆寻路 + 加权客流采样
   - JSON 存档导入导出 + 自动保存
   ============================================================ */

// ---------- 常量 ----------
const BASE_MAP_W = TERRAIN.MAP_W, BASE_MAP_H = TERRAIN.MAP_H, TILE = TERRAIN.TILE;
let MAP_W = BASE_MAP_W, MAP_H = BASE_MAP_H;
let CANVAS_W = MAP_W * TILE, CANVAS_H = MAP_H * TILE;
let DISPLAY_W = CANVAS_W, DISPLAY_H = CANVAS_H;
const MOD_KEY = 'metroTycoon_mods';
const SAVE_LIB_KEY = 'metroTycoon_save_library';
// 以下运营常量可由模组 effects.params 覆盖，因此使用 let
let STATION_COST = 2400;
let START_FUNDS = 85000;
let SEED_MAX = 99999999;
let CATCHMENT = 3.2;
let BEACH_CATCHMENT = 4.6;   // 沙滩可由更远的车站服务
let BEACH_TRIP_CHANCE = 0.45; // 沙滩可达时的目的地偏好
let DWELL_TIME = 1.6;
const SAVE_KEY = 'metroTycoon_save_v3';
const SAVE_VERSION = 3;
let DAY_SECONDS = 120;
let MONTH_DAYS = 2;
let YEAR_MONTHS = 12;
// 默认运营参数，同样允许模组覆盖
let DEFAULT_SETTINGS = { speed:1, fare:1, demand:1, opcost:1 };

const TRACK_COST = {
  residential: 200, commercial: 260, industrial: 300,
  park: 380, water: 600, mountain: 520,
  sea: 700, beach: 320
};
const LINE_COLORS = ['#ef4444','#3b82f6','#10b981','#f59e0b','#8b5cf6','#ec4899','#06b6d4','#84cc16','#f97316','#14b8a6'];
const TRAIN_TYPES = {
  light:   { name:'小型轻轨', capacity:40, speed:1.45, cost:6000,  opcost:0.9, icon:'🚃', maint:800 },
  metro:   { name:'标准地铁', capacity:80, speed:1.15, cost:11000, opcost:1.5, icon:'🚇', maint:1500 },
  express: { name:'高速快线', capacity:60, speed:1.95, cost:17000, opcost:2.2, icon:'🚄', maint:2400 },
};
// 每月每格轨道维修费：水域最贵，山区其次，其余较低
const TRACK_MAINT = {
  water:120, mountain:80, park:40, industrial:30, commercial:25, residential:20,
  sea:140, beach:55
};
const ACHIEVEMENTS = [
  { id:'first_line', icon:'🚇', name:'初次通车', desc:'建成一条至少 2 站且配有列车的线路',
    check:()=>S.lines.some(l=>l.stations.length>=2 && S.trains.some(t=>t.lineId===l.id)) },
  { id:'ten_stations', icon:'🚉', name:'十站网络', desc:'全网车站数达到 10 座',
    prog:()=>S.stations.length+'/10', check:()=>S.stations.length>=10 },
  { id:'hundred', icon:'🧳', name:'百人通勤', desc:'累计送达 100 名乘客',
    prog:()=>S.stats.delivered+'/100', check:()=>S.stats.delivered>=100 },
  { id:'loop_master', icon:'🔄', name:'环线大师', desc:'一条闭环线路（≥3 站）投入列车运营',
    check:()=>S.lines.some(l=>l.loop && l.stations.length>=3 && S.trains.some(t=>t.lineId===l.id)) },
  { id:'hub', icon:'🔀', name:'换乘枢纽', desc:'让一座车站同时被 3 条线路服务',
    prog:()=>Math.max(0,...[...S.stationLines.values()].map(v=>v.length))+'/3',
    check:()=>[...S.stationLines.values()].some(v=>v.length>=3) },
  { id:'mountain', icon:'⛰️', name:'山地征服者', desc:'轨道累计穿过山区 20 格',
    prog:()=>(getTrackStats().counts.mountain||0)+'/20', check:()=>getTrackStats().counts.mountain>=20 },
  { id:'river', icon:'🌊', name:'跨河先锋', desc:'轨道累计穿过水域 15 格',
    prog:()=>(getTrackStats().counts.water||0)+'/15', check:()=>getTrackStats().counts.water>=15 },
  { id:'thousand', icon:'🏙️', name:'千人通勤', desc:'累计送达 1000 名乘客（较难）',
    prog:()=>S.stats.delivered+'/1000', check:()=>S.stats.delivered>=1000 },
  { id:'millionaire', icon:'💰', name:'百万富翁', desc:'资金达到 ¥1,000,000（较难）',
    prog:()=>fmt(S.funds)+' / ¥1,000,000', check:()=>S.funds>=1000000 },
  { id:'fleet', icon:'🚄', name:'车队规模', desc:'同时运营 10 列列车（较难）',
    prog:()=>S.trains.length+'/10', check:()=>S.trains.length>=10 },
  { id:'full_load', icon:'👥', name:'满载而归', desc:'任意列车载客达到满载容量',
    check:()=>S.trains.some(t=>t.riders.length>=TRAIN_TYPES[t.type].capacity*t.formation) },
  { id:'survivor', icon:'📅', name:'长治久安', desc:'安全运营满一年且未破产',
    prog:()=>(S.year-1)+'/1 年', check:()=>S.year>=2 && !S.gameover },
];

const TUTORIAL_STEPS = [
  { title:'欢迎来到地铁大亨', body:`
    <p>你的目标：在随机城市里规划地铁网络，把乘客送到目的地，赚取票价并持续扩张。</p>
    <ol>
      <li>新地图生成后是<b>暂停</b>状态，左上角显示「▶ 继续」，点它时间才会流动。</li>
      <li>默认速度是 <b>1×</b>，可在旁边下拉框选择 1× / 2× / 4× / 8×。</li>
      <li>按空格键也可以随时暂停或继续。</li>
    </ol>
    <div class="callout">先把鼠标移到地图上的建筑，看看它属于住宅区、商业区还是工业区——这是决定客流方向的关键。</div>` },
  { title:'第一步：建造车站', body:`
    <ol>
      <li>在左侧选择「🚉 建造车站」工具（快捷键 <b>2</b>）。</li>
      <li>在有建筑的格子上点击建站，每座 <b>¥2,400</b>。</li>
      <li><b>水域、公园、山区</b>不能建站；启用海岛模组后，海域与沙滩也不能建站，但沙滩附近有车站会吸引更多游客。</li>
      <li>一座车站吸引周围 <b>3 格</b> 内的客流，覆盖住宅区与商业区/工业区才能形成通勤。</li>
    </ol>
    <div class="callout">建议先建 3–5 座站，把住宅区和商业区连起来，不要一开始铺满全图。</div>` },
  { title:'第二步：规划线路', body:`
    <ol>
      <li>先点「＋ 新建线路」，给线路起个名字、选个颜色。</li>
      <li>选「➖ 规划线路」工具（快捷键 <b>3</b>），依次点击刚建好的车站，它们就会连成线。</li>
      <li>鼠标悬停在车站上会显示<b>铺设费用</b>：住宅 ¥200/格，水域 ¥600/格、山区 ¥520/格最贵。</li>
      <li>勾选「闭环线路」可做成环线；「撤销上一站」和「删除线路」可纠错。</li>
    </ol>
    <div class="callout">线路至少需要 2 座车站。跨河或穿山虽然贵，但能打通被地形隔开的客流。</div>` },
  { title:'第三步：购买与调整列车', body:`
    <ol>
      <li>切回「🖱 选择」工具（快捷键 <b>1</b>），在线路列表或地图上点选一条线路。</li>
      <li>在右侧「购买列车」里选择<b>车型</b>与<b>编组数量</b>（1–6 节）后购买。</li>
      <li>三种车型：<b>小型轻轨</b>便宜灵活、<b>标准地铁</b>容量大、<b>高速快线</b>速度快但贵。</li>
      <li>点选地图上的列车，可随时改造车型/编组，或出售返还一半费用。</li>
    </ol>
    <div class="callout">编组越多载客越多，但速度略降、购车与每年维护费都会上升。</div>` },
  { title:'第四步：运营与收支', body:`
    <ol>
      <li>乘客会自动寻找最近车站，按换乘算法规划路线，到站上下车并支付票价。</li>
      <li>顶部 HUD 显示资金、候车人数、已送达人数和时间。</li>
      <li>每 <b>2 天</b>为一个月，按月收<b>轨道维修费</b>（水域 ¥120/格最贵、山区 ¥80）。</li>
      <li>每 <b>12 个月</b>为一年，按年收<b>车辆维护费</b>（按车型与编组计算）。</li>
    </ol>
    <div class="callout">资金低于 0 会破产。扩张前先看线路详情面板里列出的月度维修和列车年度维护。</div>` },
  { title:'第五步：自定义与存档', body:`
    <ol>
      <li>点选车站或线路，在详情面板里可以修改<b>名称</b>和<b>线路颜色</b>。</li>
      <li>右上角「🏆 成就」有 12 项挑战，达成后自动解锁并随存档保存。</li>
      <li>左栏「存档管理」可导出/导入 .mtm 存档；自动保存每 15 秒写入浏览器本地。</li>
      <li>底栏显示当前地图种子，同一种子永远生成同一张地图。</li>
    </ol>
    <div class="callout">运营参数（票价、客流、成本）已移到自定义地形工具中，种子生成的地图默认都是 1.0。</div>` },
  { title:'内置工具一：种子预览', body:`
    <p>这是一个独立小工具，用来<b>先看地形再决定开局</b>。</p>
    <ul>
      <li>输入 1–99,999,999 的任意种子，立即显示对应地图（与游戏共用同一生成算法）。</li>
      <li>左侧列出各区域地块数量，悬停可查看每个格子的类型与是否可建站。</li>
      <li>可以随机种子、用 <code>?seed=</code> 链接分享；点「← 返回游戏」会自动关闭工具窗口。</li>
    </ul>
    <button class="btn" data-tut-open="preview">🔍 打开种子预览工具</button>` },
  { title:'内置工具二：自定义地形', body:`
    <p>这是地形编辑器，可以<b>在种子地形上二次加工</b>。</p>
    <ul>
      <li>先载入一个种子作为底图，再用 6 种区域笔刷（1×1 / 3×3 / 5×5）涂抹修改。</li>
      <li>在工具里调整票价、客流、运营成本，随地形一起导出。</li>
      <li>导出的 .mtm 文件可以在游戏「存档管理 → 🗺️ 导入自定义地形」中导入开局。</li>
    </ul>
    <button class="btn" data-tut-open="editor">🛠️ 打开自定义地形工具</button>` },
  { title:'开始你的第一条线路', body:`
    <p>推荐的上手顺序：</p>
    <ol>
      <li>用种子预览挑一张住宅与商业分布靠近的地图。</li>
      <li>建 3–5 座站，连住宅区与商业区。</li>
      <li>买 1 列标准地铁（编组 2–3），点「▶ 继续」开始运营。</li>
      <li>观察候车人数与收入，逐步加站、加车或开第二条线。</li>
    </ol>
    <div class="callout">记住：跨水域和山区的造价与维修都更贵，但往往值得。祝你好运！</div>` },
  { title:'第 10 页：模组中心', body:`
    <p>从左侧菜单最下方的「🧩 模组中心」进入，可以给游戏扩展地图与地形。</p>
    <ol>
      <li>在模组中心下载官方模组，得到 <b>.mtm</b> 文件，再点「选择 .mtm 模组文件」安装。</li>
      <li>在「已安装模组」列表里开关或移除模组；多个模组的效果会叠加。</li>
      <li>「更大的地图」把地图放大到 <b>96×64</b>；「海岛地图」在城区外围生成海域与沙滩，沙滩外围只有海域，沙滩附近有车站会带来更多海滨客流。</li>
      <li>模组是任意 JSON 对象，除地形效果外还能在 <code>effects</code> 中覆盖建站费、造价、列车参数、票价、配色等任意游戏参数；未知字段也不会报错。</li>
      <li>安装、启用、停用或移除模组都会覆盖现有存档，操作前会弹出确认；效果需返回游戏重新进入后生效。</li>
      <li>启用模组后，种子预览与自定义地形工具也会按相同的模组效果显示地图。完整字段说明写在 <code>mods.html</code> 源码注释中。</li>
    </ol>
    <button class="btn" data-tut-open="mods">🧩 打开模组中心</button>` },
];
let tutIndex = 0;
function renderTutorial(){
  const s=TUTORIAL_STEPS[tutIndex];
  $('tut-step').textContent=`第 ${tutIndex+1} / ${TUTORIAL_STEPS.length} 步`;
  $('tut-title').textContent=s.title;
  $('tut-body').innerHTML=s.body;
  $('btn-tutprev').disabled=tutIndex===0;
  $('btn-tutnext').textContent=tutIndex===TUTORIAL_STEPS.length-1?'完成 ✓':'下一步 →';
  $('modal-tutorial').querySelector('.modal-box').scrollTop=0;
}
function openTutorial(){
  tutIndex=0;
  renderTutorial();
  $('modal-help').classList.add('hidden');
  $('modal-tutorial').classList.remove('hidden');
}
const ZONE_COLORS = TERRAIN.ZONE_COLORS;
const ZONE_NAMES = TERRAIN.ZONE_NAMES;
const BUILDABLE = TERRAIN.BUILDABLE;

// ---------- 状态 ----------
let S;
function freshState() {
  return {
    funds: START_FUNDS,
    tiles: [], stations: [], lines: [], trains: [],
    connected: [], connectedByType: {residential:[],commercial:[],industrial:[],beach:[]},
    prefix: [], totalWeight: 0, spawnAcc: 0,
    stationLines: new Map(),
    settings: { ...DEFAULT_SETTINGS },
    custom: {},
    stats: { income: 0, expense: 0, delivered: 0 },
    time: 0, day: 1, month: 1, year: 1, lastMonthIdx: 0, lastYearIdx: 0, paused: false,
    achievements: [], trackStatsDirty: true, trackStats: null,
    tool: 'select', activeLineId: null, selected: null, hover: null,
    adjDirty: true, adj: new Map(), routeCache: new Map(),
    floaters: [], nextId: 1, gameover: false,
    seed: 1, customTerrain: false, mods: [], zoom: 1, autoSave: true, terrain: null,
  };
}

// ---------- 工具 ----------
const $ = id => document.getElementById(id);
const fmt = n => '¥' + Math.round(n).toLocaleString('zh-CN');
const clamp = (v,a,b) => Math.max(a, Math.min(b,v));
const pick = arr => arr[Math.floor(Math.random()*arr.length)];
function randomSeed(){ return 1 + Math.floor(Math.random()*SEED_MAX); }
function esc(s){
  return String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// ---------- 模组 ----------
function installedMods(){
  try{
    const arr=JSON.parse(localStorage.getItem(MOD_KEY)||'[]');
    return Array.isArray(arr)?arr.filter(x=>x&&x.mod):[];
  }catch(e){ return []; }
}
function activeMods(){ return installedMods().filter(x=>x.enabled).map(x=>x.mod); }
function getModEffects(mods){
  const fx={ scaleW:1, scaleH:1, salt:0, island:false };
  for(const m of (mods||[])){
    const e=m.effects||{};
    if(e.mapScale){ fx.scaleW*=e.mapScale.w||1; fx.scaleH*=e.mapScale.h||1; }
    if(e.seedSalt) fx.salt=(fx.salt^(e.seedSalt>>>0))>>>0;
    if(e.island) fx.island=true;
  }
  return fx;
}
// ---------- 通用模组参数接口 ----------
// 基础值快照：每次开局 / 读档前复位，再按已启用模组顺序叠加。
// 模组可以在 effects 里直接写任意参数，也可以写在 effects.params 里。
const SCALAR_NAMES = ['STATION_COST','START_FUNDS','SEED_MAX','CATCHMENT',
  'BEACH_CATCHMENT','BEACH_TRIP_CHANCE','DWELL_TIME','DAY_SECONDS','MONTH_DAYS','YEAR_MONTHS'];
const BASE_CONFIG = {
  STATION_COST, START_FUNDS, SEED_MAX, CATCHMENT, BEACH_CATCHMENT,
  BEACH_TRIP_CHANCE, DWELL_TIME, DAY_SECONDS, MONTH_DAYS, YEAR_MONTHS,
  DEFAULT_SETTINGS: {...DEFAULT_SETTINGS},
  TRACK_COST: {...TRACK_COST},
  TRACK_MAINT: {...TRACK_MAINT},
  TRAIN_TYPES: JSON.parse(JSON.stringify(TRAIN_TYPES))
};
let MOD_CONFIG = {};
function resetConfig(){
  STATION_COST=BASE_CONFIG.STATION_COST;
  START_FUNDS=BASE_CONFIG.START_FUNDS;
  SEED_MAX=BASE_CONFIG.SEED_MAX;
  CATCHMENT=BASE_CONFIG.CATCHMENT;
  BEACH_CATCHMENT=BASE_CONFIG.BEACH_CATCHMENT;
  BEACH_TRIP_CHANCE=BASE_CONFIG.BEACH_TRIP_CHANCE;
  DWELL_TIME=BASE_CONFIG.DWELL_TIME;
  DAY_SECONDS=BASE_CONFIG.DAY_SECONDS;
  MONTH_DAYS=BASE_CONFIG.MONTH_DAYS;
  YEAR_MONTHS=BASE_CONFIG.YEAR_MONTHS;
  DEFAULT_SETTINGS={...BASE_CONFIG.DEFAULT_SETTINGS};
  for(const k of Object.keys(TRACK_COST)){
    if(k in BASE_CONFIG.TRACK_COST) TRACK_COST[k]=BASE_CONFIG.TRACK_COST[k]; else delete TRACK_COST[k];
  }
  for(const k of Object.keys(TRACK_MAINT)){
    if(k in BASE_CONFIG.TRACK_MAINT) TRACK_MAINT[k]=BASE_CONFIG.TRACK_MAINT[k]; else delete TRACK_MAINT[k];
  }
  for(const k of Object.keys(TRAIN_TYPES)){
    if(k in BASE_CONFIG.TRAIN_TYPES) TRAIN_TYPES[k]={...BASE_CONFIG.TRAIN_TYPES[k]}; else delete TRAIN_TYPES[k];
  }
  if(TERRAIN.resetParams) TERRAIN.resetParams();
}
function assignPath(root, path, value, allowNew=false){
  const parts=String(path).split('.');
  let cur=root;
  for(let i=0;i<parts.length-1;i++){
    const key=parts[i];
    if(!cur[key] || typeof cur[key]!=='object') return false;
    cur=cur[key];
  }
  const last=parts[parts.length-1];
  if(!(last in cur)){
    if(!allowNew) return false;
    // 允许模组新增字段（例如新的车型 TRAIN_TYPES.monorail）
    cur[last] = (value && typeof value==='object') ? JSON.parse(JSON.stringify(value)) : value;
    return true;
  }
  if(typeof cur[last]==='number'){
    const n=Number(value);
    if(!Number.isFinite(n)) return false;
    cur[last]=n;
  } else cur[last]=value;
  return true;
}
function applyParam(key, value){
  const k=String(key);
  if(SCALAR_NAMES.includes(k)){
    const n=Number(value); if(!Number.isFinite(n)) return false;
    switch(k){
      case 'STATION_COST': STATION_COST=n; break;
      case 'START_FUNDS': START_FUNDS=n; break;
      case 'SEED_MAX': SEED_MAX=n; break;
      case 'CATCHMENT': CATCHMENT=n; break;
      case 'BEACH_CATCHMENT': BEACH_CATCHMENT=n; break;
      case 'BEACH_TRIP_CHANCE': BEACH_TRIP_CHANCE=n; break;
      case 'DWELL_TIME': DWELL_TIME=n; break;
      case 'DAY_SECONDS': DAY_SECONDS=n; break;
      case 'MONTH_DAYS': MONTH_DAYS=n; break;
      case 'YEAR_MONTHS': YEAR_MONTHS=n; break;
    }
    return true;
  }
  if(k==='zoneColors'||k==='ZONE_COLORS'){
    if(TERRAIN.applyParams) TERRAIN.applyParams({zoneColors:value});
    return true;
  }
  if((k==='TRACK_COST'||k==='TRACK_MAINT'||k==='TRAIN_TYPES') && value && typeof value==='object'){
    const target=k==='TRACK_COST'?TRACK_COST:k==='TRACK_MAINT'?TRACK_MAINT:TRAIN_TYPES;
    for(const [name,v] of Object.entries(value)) assignPath(target,name,v,true);
    return true;
  }
  if((k==='settings'||k==='DEFAULT_SETTINGS') && value && typeof value==='object'){
    for(const [name,v] of Object.entries(value)) assignPath(DEFAULT_SETTINGS,name,v);
    return true;
  }
  const prefixes=[['TRACK_COST.',TRACK_COST],['TRACK_MAINT.',TRACK_MAINT],
    ['TRAIN_TYPES.',TRAIN_TYPES],['settings.',DEFAULT_SETTINGS],['DEFAULT_SETTINGS.',DEFAULT_SETTINGS]];
  for(const [prefix,root] of prefixes){
    if(k.startsWith(prefix)) return assignPath(root,k.slice(prefix.length),value, prefix==='TRAIN_TYPES.');
  }
  for(const root of [TRACK_COST,TRACK_MAINT,TRAIN_TYPES,DEFAULT_SETTINGS]){
    if(assignPath(root,k,value)) return true;
  }
  return false; // 未知字段仍会被保留在 MOD_CONFIG 中，不会导致模组被拒绝
}
function applyModConfig(mods){
  resetConfig();
  const merged={};
  for(const m of (mods||activeMods())){
    const e=(m && m.effects)||{};
    for(const [k,v] of Object.entries(e)){
      if(k==='mapScale'||k==='seedSalt'||k==='island'||k==='params') continue;
      merged[k]=v;
    }
    if(e.params && typeof e.params==='object'){
      for(const [k,v] of Object.entries(e.params)) merged[k]=v;
    }
  }
  for(const [k,v] of Object.entries(merged)) applyParam(k,v);
  MOD_CONFIG=merged;
  window.MOD_CONFIG=merged;
  return merged;
}
function applyMapGeometry(){
  const fx=getModEffects(activeMods());
  MAP_W=Math.max(8, Math.round(BASE_MAP_W*fx.scaleW));
  MAP_H=Math.max(8, Math.round(BASE_MAP_H*fx.scaleH));
  CANVAS_W=MAP_W*TILE; CANVAS_H=MAP_H*TILE;
  const s=Math.min(1, 1728/CANVAS_W, 1152/CANVAS_H);
  DISPLAY_W=Math.round(CANVAS_W*s); DISPLAY_H=Math.round(CANVAS_H*s);
  const cv=$('map');
  if(cv){ cv.width=DISPLAY_W; cv.height=DISPLAY_H; }
}
function effectiveSeed(seed){
  const mods = (S && S.mods) ? S.mods : activeMods();
  const salt=getModEffects(mods).salt;
  if(!salt) return seed;
  return ((seed ^ salt) % SEED_MAX)+1;
}

const tileIdx = (x,y) => y*MAP_W + x;
const inMap = (x,y) => x>=0 && x<MAP_W && y>=0 && y<MAP_H;
const getStation = id => S.stations.find(s=>s.id===id);
const getLine = id => S.lines.find(l=>l.id===id);
const getTrain = id => S.trains.find(t=>t.id===id);
const nextId = () => S.nextId++;

function toast(msg, isErr=false){
  const el = $('toast');
  el.textContent = msg;
  el.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(()=> el.className='', 2200);
}
function status(msg){ $('statusmsg').textContent = msg; }
function spend(amount){
  S.funds -= amount;
  S.stats.expense += amount;
  if(S.funds < 0 && !S.gameover){
    S.gameover = true; S.paused = true;
    $('gameover').classList.remove('hidden');
  }
}
function earn(amount){ S.funds += amount; S.stats.income += amount; }
function floater(x,y,text,color){ S.floaters.push({x,y,text,color,life:1}); }

// ---------- 地图生成 / 地形缓存 ----------
function generateMap(){
  const fx=getModEffects(S.mods||activeMods());
  S.tiles = TERRAIN.generateTiles(effectiveSeed(S.seed), MAP_W, MAP_H, { island:fx.island });
  buildTerrainCanvas();
}

function buildTerrainCanvas(){
  const cv = document.createElement('canvas');
  const scale = DISPLAY_W/CANVAS_W;
  cv.width = DISPLAY_W;
  cv.height = DISPLAY_H;
  const c = cv.getContext('2d');
  c.scale(scale, scale);
  TERRAIN.drawTerrain(c, S.tiles, MAP_W, MAP_H);
  S.terrain = cv;
}

// ---------- 覆盖区 / 客流权重 ----------
function refreshCoverage(){
  S.connected = [];
  S.connectedByType = {residential:[],commercial:[],industrial:[],beach:[]};
  S.prefix = [];
  S.totalWeight = 0;
  // 沙滩附近的居民出行意愿更高
  const nearBeach = new Uint8Array(MAP_W*MAP_H);
  for(let y=0;y<MAP_H;y++) for(let x=0;x<MAP_W;x++){
    if(S.tiles[tileIdx(x,y)].type!=='beach') continue;
    for(let dy=-3;dy<=3;dy++) for(let dx=-3;dx<=3;dx++){
      const nx=x+dx, ny=y+dy;
      if(inMap(nx,ny)) nearBeach[tileIdx(nx,ny)]=1;
    }
  }
  for(let y=0;y<MAP_H;y++) for(let x=0;x<MAP_W;x++){
    const i=tileIdx(x,y);
    const t = S.tiles[i];
    t.stationId = null;
    // 沙滩本身不能建站，但沙滩附近 4.6 格内有车站即可成为出行目的地
    if(t.type==='beach'){
      let best = BEACH_CATCHMENT, bestId = null;
      for(const st of S.stations){
        const d = Math.hypot(st.x-x, st.y-y);
        if(d <= best){ best = d; bestId = st.id; }
      }
      if(bestId!==null){
        t.stationId = bestId;
        S.connectedByType.beach.push({ x, y, type:'beach', size:6+((x*7+y*11)%5), stationId:bestId });
      }
      continue;
    }
    if(!BUILDABLE(t.type) || t.size===0) continue;
    let best = CATCHMENT, bestId = null;
    for(const st of S.stations){
      const d = Math.hypot(st.x-x, st.y-y);
      if(d <= best){ best = d; bestId = st.id; }
    }
    if(bestId===null) continue;
    t.stationId = bestId;
    const item = { x, y, type:t.type, size:t.size, stationId:bestId };
    S.connected.push(item);
    S.connectedByType[t.type].push(item);
    S.totalWeight += (t.size/5)*(nearBeach[i]?1.25:1);
    S.prefix.push(S.totalWeight);
  }
  S.spawnAcc = Math.min(S.spawnAcc, 10);
}

function pickConnectedTile(){
  if(!S.connected.length || S.totalWeight<=0) return null;
  const r = Math.random()*S.totalWeight;
  let lo=0, hi=S.connected.length-1;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(S.prefix[mid] < r) lo=mid+1; else hi=mid;
  }
  return S.connected[lo];
}

// ---------- 网络缓存 + 二叉堆寻路 ----------
class MinHeap {
  constructor(){ this.a = []; }
  get size(){ return this.a.length; }
  push(item){
    const a=this.a; a.push(item); let i=a.length-1;
    while(i>0){
      const p=(i-1)>>1;
      if(a[p].c <= a[i].c) break;
      const tmp=a[p]; a[p]=a[i]; a[i]=tmp; i=p;
    }
  }
  pop(){
    const a=this.a, top=a[0], last=a.pop();
    if(a.length){
      a[0]=last; let i=0;
      for(;;){
        const l=2*i+1, r=l+1; let s=i;
        if(l<a.length && a[l].c<a[s].c) s=l;
        if(r<a.length && a[r].c<a[s].c) s=r;
        if(s===i) break;
        const tmp=a[s]; a[s]=a[i]; a[i]=tmp; i=s;
      }
    }
    return top;
  }
}

function markNetworkDirty(){ S.adjDirty = true; S.trackStatsDirty = true; }

function rebuildNetworkCache(){
  S.stationLines = new Map();
  const adj = new Map();
  const addEdge = (a,b,lineId,dist)=>{
    if(!adj.has(a)) adj.set(a,[]);
    if(!adj.has(b)) adj.set(b,[]);
    adj.get(a).push({to:b,lineId,dist});
    adj.get(b).push({to:a,lineId,dist});
  };
  for(const line of S.lines){
    for(const id of line.stations){
      if(!getStation(id)) continue;
      if(!S.stationLines.has(id)) S.stationLines.set(id,[]);
      S.stationLines.get(id).push(line);
    }
    const sts = line.stations;
    if(sts.length<2) continue;
    for(let i=0;i<sts.length;i++){
      if(!line.loop && i===sts.length-1) break;
      const a=sts[i], b=sts[(i+1)%sts.length];
      const sa=getStation(a), sb=getStation(b);
      if(a===b || !sa || !sb) continue;
      addEdge(a,b,line.id,Math.hypot(sa.x-sb.x,sa.y-sb.y));
    }
  }
  S.adj = adj;
  S.routeCache.clear();
  S.adjDirty = false;
}

function findRouteDijkstra(adj, start, end){
  const dist = new Map(), prev = new Map(), heap = new MinHeap();
  const key = (s,l)=> s+'|'+l;
  const sk = key(start,null);
  dist.set(sk,0);
  heap.push({c:0,s:start,l:null,k:sk});
  while(heap.size){
    const cur = heap.pop();
    if(cur.c > (dist.get(cur.k) ?? Infinity)) continue;
    if(cur.s === end){
      const steps = [];
      let k = cur.k;
      while(k){
        const parts = k.split('|');
        steps.push({ s:+parts[0], l: parts[1]==='null' ? null : +parts[1] });
        k = prev.get(k);
      }
      steps.reverse();
      const legs = [];
      let i = 1;
      while(i < steps.length){
        const lineId = steps[i].l;
        let j = i;
        while(j+1 < steps.length && steps[j+1].l === lineId) j++;
        const board = steps[i-1].s, alight = steps[j].s;
        const sa = getStation(board), sb = getStation(alight);
        legs.push({ lineId, board, alight, dist: sa&&sb ? Math.hypot(sa.x-sb.x,sa.y-sb.y) : 0 });
        i = j+1;
      }
      return legs.length ? legs : null;
    }
    for(const e of (adj.get(cur.s)||[])){
      const transfer = (cur.l!==null && cur.l!==e.lineId) ? 5 : 0;
      const nc = cur.c + e.dist + transfer;
      const nk = key(e.to, e.lineId);
      if(nc < (dist.get(nk) ?? Infinity)){
        dist.set(nk,nc); prev.set(nk,cur.k);
        heap.push({c:nc,s:e.to,l:e.lineId,k:nk});
      }
    }
  }
  return null;
}

function findRoute(a, b){
  if(S.adjDirty) rebuildNetworkCache();
  if(a==null || b==null || a===b) return null;
  const key = a+'|'+b;
  if(S.routeCache.has(key)) return S.routeCache.get(key);
  const legs = findRouteDijkstra(S.adj, a, b);
  S.routeCache.set(key, legs);
  return legs;
}

// ---------- 乘客 ----------
function spawnPassenger(tile){
  const types = ['residential','commercial','industrial'].filter(t=>t!==tile.type);
  const beach = S.connectedByType.beach || [];
  for(let attempt=0; attempt<3; attempt++){
    // 沙滩附近有车站时，前往沙滩的乘客明显增多
    const destType = (beach.length && Math.random()<BEACH_TRIP_CHANCE) ? 'beach' : pick(types);
    const list = S.connectedByType[destType];
    if(!list || !list.length) continue;
    const dest = pick(list);
    if(!dest || dest.stationId===tile.stationId) continue;
    const legs = findRoute(tile.stationId, dest.stationId);
    if(!legs) continue;
    const st = getStation(tile.stationId);
    if(!st || st.waiting.length>=80) return;
    st.waiting.push({ id:nextId(), legs, legIndex:0, leg:legs[0], destType, born:S.time, originType:tile.type });
    return;
  }
}

function generatePassengers(dt){
  if(S.connected.length<2 || S.totalWeight<=0) return;
  S.spawnAcc += 0.013 * S.settings.demand * S.totalWeight * dt;
  let n = 0;
  while(S.spawnAcc>=1 && n<300){
    S.spawnAcc -= 1; n++;
    const tile = pickConnectedTile();
    if(tile) spawnPassenger(tile);
  }
  if(S.spawnAcc > 10) S.spawnAcc = 10;
}

function totalWaiting(){
  let n=0;
  for(const s of S.stations) n += s.waiting.length;
  for(const tr of S.trains) n += tr.riders.length;
  return n;
}

// ---------- 列车 ----------
function getNextIndex(tr, line){
  const n = line.stations.length;
  if(line.loop) return (tr.idx + tr.dir + n) % n;
  let ni = tr.idx + tr.dir;
  if(ni>=n){ tr.dir=-1; ni=tr.idx-1; }
  if(ni<0){ tr.dir=1; ni=tr.idx+1; }
  return ni;
}
function isAhead(tr, line, alightId){
  const ai = line.stations.indexOf(alightId);
  if(ai<0) return false;
  if(line.loop) return ai!==tr.idx;
  return tr.dir>0 ? ai>tr.idx : ai<tr.idx;
}
function onArrive(tr, line, stationId){
  const st = getStation(stationId);
  if(!st) return;
  for(let i=tr.riders.length-1;i>=0;i--){
    const p = tr.riders[i];
    if(p.leg.alight !== stationId) continue;
    tr.riders.splice(i,1);
    if(p.legIndex >= p.legs.length-1){
      const d = p.legs.reduce((a,l)=>a+l.dist,0);
      const fare = Math.max(2, Math.round((5+d*2.1)*S.settings.fare));
      earn(fare);
      S.stats.delivered++;
      floater(st.px, st.py-14, '+'+fare, '#4ade80');
    } else {
      p.legIndex++;
      p.leg = p.legs[p.legIndex];
      st.waiting.push(p);
    }
  }
  const spec = TRAIN_TYPES[tr.type];
  const cap = spec.capacity * tr.formation;
  for(const p of st.waiting.slice()){
    if(tr.riders.length>=cap) break;
    if(p.leg.lineId!==line.id) continue;
    if(!isAhead(tr,line,p.leg.alight)) continue;
    const idx = st.waiting.indexOf(p);
    if(idx>=0) st.waiting.splice(idx,1);
    tr.riders.push(p);
  }
}
function updateTrainPos(tr, line){
  if(!line || line.stations.length<2) return;
  const from = getStation(line.stations[tr.idx]);
  const to = getStation(line.stations[getNextIndex(tr,line)]);
  if(!from||!to) return;
  tr.x = from.px + (to.px-from.px)*tr.t;
  tr.y = from.py + (to.py-from.py)*tr.t;
  tr.dx = Math.sign(to.x-from.x) || 1;
  tr.dy = Math.sign(to.y-from.y);
}
function moveTrains(dt){
  for(const tr of S.trains){
    const line = getLine(tr.lineId);
    if(!line || line.stations.length<2) continue;
    if(tr.idx >= line.stations.length) tr.idx = 0;
    if(tr.dwell>0){ tr.dwell=Math.max(0,tr.dwell-dt); updateTrainPos(tr,line); continue; }
    const from = getStation(line.stations[tr.idx]);
    const ni = getNextIndex(tr,line);
    const to = getStation(line.stations[ni]);
    if(!from||!to) continue;
    const dist = Math.hypot(to.x-from.x,to.y-from.y) || 0.5;
    const spec = TRAIN_TYPES[tr.type];
    const speed = spec.speed * (1-(tr.formation-1)*0.04);
    tr.t += speed*dt/dist;
    if(tr.t>=1){
      tr.t=0; tr.idx=ni;
      getNextIndex(tr,line); // 终点站先掉头，再判断上车方向
      onArrive(tr,line,line.stations[ni]);
      tr.dwell=DWELL_TIME;
    }
    updateTrainPos(tr,line);
  }
}
function update(dt){
  S.time += dt;
  const totalDays = Math.floor(S.time/DAY_SECONDS);
  S.day = (totalDays%MONTH_DAYS)+1;
  const monthIdx = Math.floor(totalDays/MONTH_DAYS);
  const yearIdx = Math.floor(monthIdx/YEAR_MONTHS);
  generatePassengers(dt);
  moveTrains(dt);
  let op = 0;
  for(const tr of S.trains) op += TRAIN_TYPES[tr.type].opcost*tr.formation*S.settings.opcost*dt*0.68;
  if(op>0) spend(op);
  if(monthIdx > S.lastMonthIdx){
    S.lastMonthIdx = monthIdx;
    S.month = (monthIdx%YEAR_MONTHS)+1;
    const fee = getTrackStats().monthly;
    if(fee>0){ spend(fee); toast('月度轨道维修费 −'+fmt(fee)); }
  }
  if(yearIdx > S.lastYearIdx){
    S.lastYearIdx = yearIdx;
    S.year = yearIdx+1;
    const fee = trainMaintYearly();
    if(fee>0){ spend(fee); toast('年度车辆维护费 −'+fmt(fee)); }
  }
  for(let i=S.floaters.length-1;i>=0;i--){
    S.floaters[i].life -= dt*0.7;
    if(S.floaters[i].life<=0) S.floaters.splice(i,1);
  }
}

function checkAchievements(){
  if(!S.achievements) S.achievements=[];
  const unlocked=[];
  for(const a of ACHIEVEMENTS){
    if(S.achievements.includes(a.id)) continue;
    let done=false;
    try{ done=!!a.check(); }catch(e){ done=false; }
    if(done){ S.achievements.push(a.id); unlocked.push(a.name); }
  }
  if(unlocked.length){
    toast('🏆 解锁成就：'+unlocked.join('、'));
    status('成就已解锁：'+unlocked.join('、'));
    renderAchievements();
  }
}

// ---------- 建造 / 造价 ----------
function trackSegmentCost(a, b){
  const dx=b.x-a.x, dy=b.y-a.y;
  const n = Math.max(Math.abs(dx), Math.abs(dy), 1);
  let cost = 0;
  for(let i=0;i<=n;i++){
    const x = clamp(Math.round(a.x+dx*i/n),0,MAP_W-1);
    const y = clamp(Math.round(a.y+dy*i/n),0,MAP_H-1);
    const t = S.tiles[tileIdx(x,y)];
    cost += TRACK_COST[t.type] || 200;
  }
  return Math.round(cost);
}

function getTrackStats(){
  if(!S.trackStatsDirty && S.trackStats) return S.trackStats;
  const counts = {water:0,mountain:0,park:0,industrial:0,commercial:0,residential:0,sea:0,beach:0};
  let total = 0;
  const addSegment = (a,b)=>{
    if(!a||!b) return;
    const dx=b.x-a.x, dy=b.y-a.y;
    const n = Math.max(Math.abs(dx),Math.abs(dy),1);
    for(let i=0;i<=n;i++){
      const x=clamp(Math.round(a.x+dx*i/n),0,MAP_W-1);
      const y=clamp(Math.round(a.y+dy*i/n),0,MAP_H-1);
      const t=S.tiles[tileIdx(x,y)];
      if(counts[t.type]!==undefined){ counts[t.type]++; total++; }
    }
  };
  for(const line of S.lines){
    const sts=line.stations;
    if(sts.length<2) continue;
    for(let i=0;i<sts.length;i++){
      if(!line.loop && i===sts.length-1) break;
      addSegment(getStation(sts[i]),getStation(sts[(i+1)%sts.length]));
    }
  }
  let monthly=0;
  for(const k in counts) monthly += counts[k]*TRACK_MAINT[k];
  S.trackStats={counts,total,monthly};
  S.trackStatsDirty=false;
  return S.trackStats;
}
function trainMaintYearly(){
  return S.trains.reduce((a,t)=>a+TRAIN_TYPES[t.type].maint*t.formation,0);
}

function buildStation(x,y){
  if(!inMap(x,y)) return;
  const t = S.tiles[tileIdx(x,y)];
  if(!BUILDABLE(t.type)){
    const msg={ mountain:'山区地质不稳，无法建站', water:'水域无法建站',
                sea:'海域无法建站', beach:'沙滩无法建站，请在附近陆地建站', park:'公园无法建站' };
    toast(msg[t.type] || '此处无法建造车站', true);
    return;
  }
  if(S.stations.some(s=>s.x===x && s.y===y)){ toast('这里已经有车站了', true); return; }
  if(S.funds < STATION_COST){ toast('资金不足，无法建站', true); return; }
  spend(STATION_COST);
  const st = { id:nextId(), x, y, px:x*TILE+TILE/2, py:y*TILE+TILE/2,
               name:'车站 '+String(S.stations.length).padStart(2,'0'), waiting:[] };
  S.stations.push(st);
  refreshCoverage();
  markNetworkDirty();
  status('已建造 '+st.name+'（−'+fmt(STATION_COST)+'）');
  renderAll();
}

function addStationToLine(stationId){
  if(!S.activeLineId) createLine();
  const line = getLine(S.activeLineId);
  if(!line) return;
  if(line.stations.length && line.stations[line.stations.length-1]===stationId){
    toast('该站已是线路终点'); return;
  }
  if(line.stations.includes(stationId)){
    if(line.loop && line.stations.length>=3 && line.stations[0]===stationId){ toast('线路已成环'); return; }
    toast('该站已在线路中'); return;
  }
  const st = getStation(stationId);
  let cost = 0;
  if(line.stations.length){
    const prev = getStation(line.stations[line.stations.length-1]);
    if(prev) cost += trackSegmentCost(prev, st);
  }
  if(line.loop && line.stations.length>=2){
    const first = getStation(line.stations[0]);
    if(first) cost += trackSegmentCost(first, st);
  }
  if(S.funds < cost){ toast('资金不足，需要 '+fmt(cost), true); return; }
  spend(cost);
  line.stations.push(stationId);
  markNetworkDirty();
  status(line.name+' 新增 '+st.name+(cost?'（−'+fmt(cost)+'）':''));
  renderAll();
}

function createLine(){
  const used = S.lines.map(l=>l.color);
  const color = LINE_COLORS.find(c=>!used.includes(c)) || pick(LINE_COLORS);
  const line = { id:nextId(), color, name:'线路 '+String.fromCharCode(65+S.lines.length), stations:[], loop:false };
  S.lines.push(line);
  S.activeLineId = line.id;
  S.selected = {kind:'line', id:line.id};
  markNetworkDirty();
  renderAll();
  return line;
}

function deleteLine(){
  if(S.activeLineId==null) return;
  const line = getLine(S.activeLineId);
  if(!line) return;
  S.lines = S.lines.filter(l=>l.id!==line.id);
  let refund = 0;
  for(const tr of S.trains.filter(t=>t.lineId===line.id)){
    refund += Math.round(TRAIN_TYPES[tr.type].cost*0.5);
    const st = getStation(line.stations[tr.idx]);
    if(st) for(const p of tr.riders) st.waiting.push(p);
  }
  S.trains = S.trains.filter(t=>t.lineId!==line.id);
  S.funds += refund;
  S.activeLineId = S.lines.length ? S.lines[S.lines.length-1].id : null;
  S.selected = S.activeLineId ? {kind:'line', id:S.activeLineId} : null;
  markNetworkDirty();
  toast('已删除 '+line.name+(refund?'，返还 '+fmt(refund):''));
  renderAll();
}

function demolishAt(x,y){
  const tr = S.trains.find(t=>Math.hypot(t.x-(x*TILE+TILE/2), t.y-(y*TILE+TILE/2))<TILE*0.5);
  if(tr){
    const refund = Math.round(TRAIN_TYPES[tr.type].cost*0.5);
    const line = getLine(tr.lineId);
    const st = line && getStation(line.stations[tr.idx]);
    if(st) for(const p of tr.riders) st.waiting.push(p);
    S.trains = S.trains.filter(t=>t.id!==tr.id);
    S.funds += refund; S.selected=null;
    toast('已出售列车（返还 '+fmt(refund)+'）'); renderAll(); return;
  }
  const st = S.stations.find(s=>s.x===x && s.y===y);
  if(!st){ toast('这里没有可拆除的设施', true); return; }
  const refund = Math.round(STATION_COST*0.3);
  S.stations = S.stations.filter(s=>s.id!==st.id);
  const broken = [];
  for(const line of S.lines){
    line.stations = line.stations.filter(id=>id!==st.id);
    if(line.stations.length<2) broken.push(line.id);
  }
  for(const id of broken){
    const r2 = S.trains.filter(t=>t.lineId===id).reduce((a,t)=>a+Math.round(TRAIN_TYPES[t.type].cost*0.5),0);
    S.trains = S.trains.filter(t=>t.lineId!==id);
    S.funds += r2;
  }
  S.funds += refund;
  if(S.activeLineId && !getLine(S.activeLineId)) S.activeLineId = S.lines.length?S.lines[0].id:null;
  S.selected = null;
  markNetworkDirty(); refreshCoverage();
  toast('已拆除车站（返还 '+fmt(refund)+'）'); renderAll();
}

function buyTrain(lineId, type, formation){
  const line = getLine(lineId);
  if(!line || line.stations.length<2){ toast('线路至少需要 2 个车站', true); return; }
  const spec = TRAIN_TYPES[type];
  const cost = Math.round(spec.cost*(1+(formation-1)*0.22));
  if(S.funds < cost){ toast('资金不足，需要 '+fmt(cost), true); return; }
  spend(cost);
  const tr = { id:nextId(), lineId, type, formation, idx:0, dir:1, t:0, dwell:0,
               riders:[], x:0, y:0, dx:1, dy:0 };
  S.trains.push(tr);
  updateTrainPos(tr, line);
  S.selected = {kind:'train', id:tr.id};
  toast('已购入 '+spec.name+' ×'+formation+' 编组');
  renderAll();
}
function modifyTrain(trainId, type, formation){
  const tr = getTrain(trainId);
  if(!tr) return;
  const oldCost = Math.round(TRAIN_TYPES[tr.type].cost*(1+(tr.formation-1)*0.22));
  const newCost = Math.round(TRAIN_TYPES[type].cost*(1+(formation-1)*0.22));
  const diff = newCost-oldCost;
  if(diff>0 && S.funds<diff){ toast('资金不足，需要 '+fmt(diff), true); return; }
  S.funds -= diff;
  if(diff>0) S.stats.expense += diff;
  tr.type=type; tr.formation=formation;
  toast('列车配置已更新'); renderAll();
}
function sellTrain(trainId){
  const tr = getTrain(trainId);
  if(!tr) return;
  const refund = Math.round(TRAIN_TYPES[tr.type].cost*(1+(tr.formation-1)*0.22)*0.5);
  const line = getLine(tr.lineId);
  const st = line && getStation(line.stations[tr.idx]);
  if(st) for(const p of tr.riders) st.waiting.push(p);
  S.trains = S.trains.filter(t=>t.id!==trainId);
  S.funds += refund; S.selected=null;
  toast('已出售列车（返还 '+fmt(refund)+'）'); renderAll();
}
function demolishStation(){
  if(!S.selected || S.selected.kind!=='station') return;
  const st = getStation(S.selected.id);
  if(st) demolishAt(st.x, st.y);
}

// ---------- 缩放 ----------
const canvas = $('map');
const ctx = canvas.getContext('2d');
function applyZoom(){
  S.zoom = clamp(S.zoom, 0.35, 2);
  canvas.style.width = (CANVAS_W*S.zoom)+'px';
  canvas.style.height = (CANVAS_H*S.zoom)+'px';
  // 画布背板跟随实际显示尺寸（含设备像素比），让文字按 1:1 像素绘制，
  // 不再因 CSS 拉伸/压缩而失真。上限只拦极端尺寸，常规缩放一一对应。
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio||1));
  let bw = Math.max(1, Math.round(CANVAS_W*S.zoom*dpr));
  let bh = Math.max(1, Math.round(CANVAS_H*S.zoom*dpr));
  const cap = Math.min(1, 8192/bw, 5462/bh);
  bw = Math.max(1, Math.round(bw*cap));
  bh = Math.max(1, Math.round(bh*cap));
  if(canvas.width!==bw || canvas.height!==bh){
    canvas.width = bw; canvas.height = bh;
  }
  DISPLAY_W = bw; DISPLAY_H = bh;
  // 背板尺寸变化较大时同步重建地形缓存，避免地形被拉伸发虚
  if(S && S.tiles && S.tiles.length && S.terrain){
    const tw = S.terrain.width;
    if(tw < bw*0.75 || tw > bw*1.5) buildTerrainCanvas();
  }
  $('rng-zoom').value = Math.round(S.zoom*100);
  $('zoom-val').textContent = Math.round(S.zoom*100)+'%';
}
function setZoom(z){ S.zoom=z; applyZoom(); }
function fitZoom(){
  const el = $('map-scroll');
  if(!el.clientWidth || !el.clientHeight) return;
  const z = Math.min(el.clientWidth/CANVAS_W, el.clientHeight/CANVAS_H);
  setZoom(clamp(z,0.35,2));
}

// ---------- 绘制 ----------
function draw(){
  ctx.setTransform(DISPLAY_W/CANVAS_W,0,0,DISPLAY_H/CANVAS_H,0,0);
  ctx.clearRect(0,0,CANVAS_W,CANVAS_H);
  // 数字按屏幕像素恒定大小绘制：画布 CSS 宽度 = CANVAS_W * zoom，
  // 因此逻辑字号 F 对应的屏幕像素就是 F * zoom，取 F = 目标字号 / zoom。
  // 目标字号取 9px：比默认小一档，但保持清晰，不会被缩放糊成小点。
  const uiK = clamp(1/Math.max(0.15,S.zoom), 0.5, 4);
  const uiFont = px => 'bold '+Math.max(4,Math.round(px*uiK))+'px system-ui, sans-serif';
  const strokeNum = (text,x,y)=>{
    ctx.lineJoin='round'; ctx.lineWidth=Math.max(1,1.4*uiK);
    ctx.strokeStyle='rgba(2,6,23,.85)'; ctx.strokeText(text,x,y);
  };
  if(S.terrain) ctx.drawImage(S.terrain,0,0,CANVAS_W,CANVAS_H);
  // 线路
  for(const line of S.lines){
    if(line.stations.length<2) continue;
    ctx.strokeStyle=line.color; ctx.lineWidth=5; ctx.lineCap='round'; ctx.lineJoin='round';
    ctx.globalAlpha=0.95;
    ctx.beginPath();
    const first=getStation(line.stations[0]);
    if(!first) continue;
    ctx.moveTo(first.px,first.py);
    for(let i=1;i<line.stations.length;i++){
      const st=getStation(line.stations[i]);
      if(st) ctx.lineTo(st.px,st.py);
    }
    if(line.loop) ctx.lineTo(first.px,first.py);
    ctx.stroke();
    ctx.globalAlpha=1;
    ctx.strokeStyle='rgba(255,255,255,.28)'; ctx.lineWidth=1.5; ctx.stroke();
  }
  // 规划预览
  if(S.tool==='line' && S.activeLineId && S.hover){
    const line=getLine(S.activeLineId);
    if(line && line.stations.length){
      const last=getStation(line.stations[line.stations.length-1]);
      if(last){
        ctx.strokeStyle=line.color; ctx.lineWidth=3; ctx.setLineDash([6,5]);
        ctx.globalAlpha=.75;
        ctx.beginPath(); ctx.moveTo(last.px,last.py);
        ctx.lineTo(S.hover.x*TILE+TILE/2,S.hover.y*TILE+TILE/2); ctx.stroke();
        ctx.setLineDash([]); ctx.globalAlpha=1;
      }
    }
  }
  // 选中站覆盖范围
  if(S.selected && S.selected.kind==='station'){
    const st=getStation(S.selected.id);
    if(st){
      ctx.fillStyle='rgba(56,189,248,.09)';
      ctx.strokeStyle='rgba(56,189,248,.5)'; ctx.lineWidth=1;
      ctx.beginPath(); ctx.arc(st.px,st.py,CATCHMENT*TILE,0,7); ctx.fill(); ctx.stroke();
    }
  }
  // 车站
  for(const st of S.stations){
    const serving = S.stationLines.get(st.id) || [];
    ctx.beginPath(); ctx.arc(st.px,st.py,9,0,7);
    ctx.fillStyle = serving.length ? serving[0].color : '#94a3b8';
    ctx.fill(); ctx.lineWidth=2.5; ctx.strokeStyle='#f8fafc'; ctx.stroke();
    if(serving.length>1){
      ctx.beginPath(); ctx.arc(st.px,st.py,5,0,7);
      ctx.fillStyle=serving[1].color; ctx.fill();
    }
    if(st.waiting.length){
      const num=String(st.waiting.length);
      const bx=st.px+8*uiK, by=st.py-8*uiK;
      const br=Math.max(9,Math.min(11,7+num.length*1.2))*uiK;
      ctx.fillStyle='#fbbf24'; ctx.beginPath(); ctx.arc(bx,by,br,0,7); ctx.fill();
      ctx.strokeStyle='#0f172a'; ctx.lineWidth=Math.max(1,1.2*uiK); ctx.stroke();
      ctx.fillStyle='#0f172a'; ctx.font=uiFont(9);
      ctx.textAlign='center'; ctx.textBaseline='middle';
      strokeNum(num,bx,by); ctx.fillText(num,bx,by);
    }
    if(S.selected && S.selected.kind==='station' && S.selected.id===st.id){
      ctx.strokeStyle='#fff'; ctx.lineWidth=1.5; ctx.setLineDash([3,3]);
      ctx.beginPath(); ctx.arc(st.px,st.py,13,0,7); ctx.stroke(); ctx.setLineDash([]);
    }
  }
  // 列车
  for(const tr of S.trains){
    const line=getLine(tr.lineId);
    if(!line) continue;
    ctx.save();
    ctx.translate(tr.x,tr.y);
    ctx.rotate(Math.atan2(tr.dy,tr.dx));
    const len=Math.min(30,8+tr.formation*4);
    ctx.fillStyle=line.color; ctx.strokeStyle='#f8fafc'; ctx.lineWidth=1;
    ctx.beginPath(); ctx.roundRect(-len/2,-6,len,12,3); ctx.fill(); ctx.stroke();
    ctx.strokeStyle='rgba(255,255,255,.55)'; ctx.lineWidth=1;
    for(let i=1;i<tr.formation;i++){
      const xx=-len/2+i*(len/tr.formation);
      ctx.beginPath(); ctx.moveTo(xx,-5); ctx.lineTo(xx,5); ctx.stroke();
    }
    ctx.fillStyle='#fff'; ctx.globalAlpha=.7;
    ctx.beginPath(); ctx.arc(len/2-3,0,2,0,7); ctx.fill(); ctx.globalAlpha=1;
    ctx.restore();
    if(tr.riders.length){
      const num=String(tr.riders.length);
      const bx=tr.x, by=tr.y-11*uiK;
      const br=Math.max(9,Math.min(11,7+num.length*1.2))*uiK;
      ctx.fillStyle='rgba(15,23,42,.9)'; ctx.beginPath(); ctx.arc(bx,by,br,0,7); ctx.fill();
      ctx.strokeStyle='#4ade80'; ctx.lineWidth=Math.max(1,1*uiK); ctx.stroke();
      ctx.fillStyle='#86efac'; ctx.font=uiFont(9);
      ctx.textAlign='center'; ctx.textBaseline='middle';
      strokeNum(num,bx,by); ctx.fillText(num,bx,by);
    }
    if(S.selected && S.selected.kind==='train' && S.selected.id===tr.id){
      ctx.strokeStyle='#fff'; ctx.lineWidth=1.5; ctx.setLineDash([3,3]);
      ctx.beginPath(); ctx.arc(tr.x,tr.y,17,0,7); ctx.stroke(); ctx.setLineDash([]);
    }
  }
  if(S.hover){
    const {x,y}=S.hover;
    ctx.strokeStyle = S.tool==='bulldoze' ? '#f87171' : '#38bdf8';
    ctx.lineWidth=2;
    ctx.strokeRect(x*TILE+1,y*TILE+1,TILE-2,TILE-2);
  }
  for(const f of S.floaters){
    ctx.globalAlpha=clamp(f.life,0,1);
    ctx.fillStyle=f.color; ctx.font=uiFont(12); ctx.textAlign='center'; ctx.textBaseline='middle';
    const fy=f.y-(1-f.life)*16*uiK;
    strokeNum(f.text,f.x,fy); ctx.fillText(f.text,f.x,fy);
    ctx.globalAlpha=1;
  }
}

// ---------- UI ----------
function renderAchievements(){
  const box=$('ach-list');
  if(!box) return;
  if(!S.achievements) S.achievements=[];
  box.innerHTML=ACHIEVEMENTS.map(a=>{
    const done=S.achievements.includes(a.id);
    let prog='';
    try{ if(!done && a.prog) prog=a.prog(); }catch(e){}
    return `<div class="ach-item ${done?'done':''}">
      <span class="ach-icon">${a.icon}</span>
      <div class="ach-body">
        <div class="ach-name">${a.name}${done?' ✓':''}</div>
        <div class="ach-desc">${a.desc}</div>
        <div class="ach-prog">${done?'已解锁':(prog||'未解锁')}</div>
      </div>
    </div>`;
  }).join('');
  $('ach-summary').textContent=`已解锁 ${S.achievements.length} / ${ACHIEVEMENTS.length} 项成就`;
}

function renderHUD(){
  $('hud-funds').textContent=fmt(S.funds);
  $('hud-funds').style.color = S.funds<10000 ? 'var(--red)' : 'var(--gold)';
  $('hud-waiting').textContent=totalWaiting();
  $('hud-delivered').textContent=S.stats.delivered;
  const mins=Math.floor((S.time%120)/120*16*60);
  $('hud-time').textContent=`第 ${S.year} 年 ${S.month} 月 ${S.day} 天 ${String(8+Math.floor(mins/60)).padStart(2,'0')}:${String(mins%60).padStart(2,'0')}`;
  $('hud-income').textContent=Math.round(S.stats.income).toLocaleString('zh-CN');
  $('hud-expense').textContent=Math.round(S.stats.expense).toLocaleString('zh-CN');
  $('hud-lines').textContent=S.lines.length;
  $('hud-stations').textContent=S.stations.length;
  $('hud-trains').textContent=S.trains.length;
  $('hud-seed').textContent=S.seed;
}
function renderLineList(){
  const box=$('line-list');
  if(!S.lines.length) box.innerHTML='<div class="dim" style="font-size:11px">暂无线路，点击下方新建</div>';
  else box.innerHTML=S.lines.map(l=>{
    const trains=S.trains.filter(t=>t.lineId===l.id).length;
    return `<div class="line-row ${l.id===S.activeLineId?'active':''}" data-line="${l.id}">
      <span class="line-dot" style="background:${l.color}"></span>
      <span>${esc(l.name)}</span><span class="meta">${l.stations.length}站 · ${trains}车</span></div>`;
  }).join('');
  $('chk-loop').checked = S.activeLineId ? (getLine(S.activeLineId)?.loop||false) : false;
  $('btn-delline').disabled = !S.activeLineId;
  $('btn-undostation').disabled = !S.activeLineId || !getLine(S.activeLineId)?.stations.length;
}
function renderInspector(){
  const box=$('inspector-content');
  if(!S.selected){
    box.innerHTML=`<div class="empty-tip">
      <div class="big">🚇</div><p>欢迎来到地铁大亨！</p>
      <p class="dim">建站 → 连线 → 买车，开始你的地铁帝国。</p>
      <p class="dim" style="margin-top:16px">地图 ${MAP_W}×${MAP_H}${S.mods.length?'（已启用 '+S.mods.length+' 个模组）':''}，用下方缩放条调整视野；水域、公园、山区、海域、沙滩不能设站。</p>
    </div>`;
    return;
  }
  const sel=S.selected;
  if(sel.kind==='station'){
    const st=getStation(sel.id);
    if(!st){ S.selected=null; return renderInspector(); }
    const serving=S.stationLines.get(st.id)||[];
    box.innerHTML=`<div class="card">
      <h4>🚉 车站资料</h4>
      <div class="field">
        <label>车站名称</label>
        <div class="edit-row">
          <input type="text" id="edit-station-name" maxlength="20" value="${esc(st.name)}">
          <button class="mini-btn" data-act="rename-station" style="margin-top:0">保存</button>
        </div>
      </div>
      <div class="kv" style="margin-top:10px"><span>位置</span><b>(${st.x}, ${st.y})</b></div>
      <div class="kv"><span>候车乘客</span><b>${st.waiting.length} 人</b></div>
      <div class="kv"><span>地质</span><b>${ZONE_NAMES[S.tiles[tileIdx(st.x,st.y)].type]}</b></div>
      <div class="kv"><span>服务线路</span><b>${serving.map(l=>esc(l.name)).join('、')||'无'}</b></div>
      <button class="mini-btn danger" data-act="demolish-station">拆除车站（返还 ${fmt(Math.round(STATION_COST*0.3))}）</button>
    </div>`;
  } else if(sel.kind==='line'){
    const line=getLine(sel.id);
    if(!line){ S.selected=null; return renderInspector(); }
    const trains=S.trains.filter(t=>t.lineId===line.id);
    const typeOpts=Object.entries(TRAIN_TYPES).map(([k,v])=>`<option value="${k}">${v.name} · 容量${v.capacity}/节 · ${fmt(v.cost)}</option>`).join('');
    box.innerHTML=`
      <div class="card" style="border-left:4px solid ${line.color}">
        <h4><span class="line-dot" style="background:${line.color}"></span> ${esc(line.name)}</h4>
        <div class="kv"><span>车站数</span><b>${line.stations.length}</b></div>
        <div class="kv"><span>类型</span><b>${line.loop?'环线':'往返线'}</b></div>
        <div class="kv"><span>列车数</span><b>${trains.length}</b></div>
      </div>
      <div class="card">
        <h4>✏️ 线路资料</h4>
        <div class="field">
          <label>线路名称</label>
          <div class="edit-row">
            <input type="text" id="edit-line-name" maxlength="20" value="${esc(line.name)}">
            <button class="mini-btn" data-act="rename-line" style="margin-top:0">保存</button>
          </div>
        </div>
        <div class="field">
          <label>线路颜色</label>
          <div class="color-swatches">
            ${LINE_COLORS.map(c=>`<button class="swatch ${c===line.color?'sel':''}" data-act="set-line-color" data-color="${c}" style="background:${c}" title="${c}"></button>`).join('')}
          </div>
          <input type="color" id="edit-line-color" value="${line.color}">
          <button class="mini-btn" data-act="save-line-color" style="width:100%">应用自定义颜色</button>
        </div>
      </div>
      <div class="card">
        <h4>🧾 轨道维修（全网）</h4>
        ${Object.keys(TRACK_MAINT).map(k=>`<div class="kv"><span>${ZONE_NAMES[k]} ×${getTrackStats().counts[k]}</span><b>¥${getTrackStats().counts[k]*TRACK_MAINT[k]}</b></div>`).join('')}
        <div class="kv" style="margin-top:5px"><span>每月合计</span><b>${fmt(getTrackStats().monthly)}</b></div>
      </div>
      <div class="card">
        <h4>🛒 购买列车</h4>
        <div class="field"><label>车型</label><select id="buy-type">${typeOpts}</select></div>
        <div class="field">
          <div class="row"><span>编组数量</span><b id="buy-form-label">3 节</b></div>
          <input type="range" id="buy-form" min="1" max="6" value="3">
        </div>
        <div class="kv" style="margin-top:8px"><span>购车费用</span><b id="buy-cost">${fmt(Math.round(TRAIN_TYPES.metro.cost*1.44))}</b></div>
        <button class="mini-btn" data-act="buy-train" style="width:100%">确认购买</button>
      </div>
      <div class="card">
        <h4>🚇 在线列车</h4>
        ${trains.length?trains.map(t=>`<div class="line-row" data-act="select-train" data-id="${t.id}" style="margin-bottom:5px">
          ${TRAIN_TYPES[t.type].icon} ${TRAIN_TYPES[t.type].name} ×${t.formation}<span class="meta">${t.riders.length}人</span></div>`).join(''):'<div class="dim" style="font-size:11px">暂无列车</div>'}
      </div>`;
    const typeSel=$('buy-type'), formRng=$('buy-form');
    const upd=()=>{
      const tp=typeSel.value, f=+formRng.value;
      $('buy-form-label').textContent=f+' 节';
      $('buy-cost').textContent=fmt(Math.round(TRAIN_TYPES[tp].cost*(1+(f-1)*0.22)));
    };
    typeSel.onchange=upd; formRng.oninput=upd;
  } else if(sel.kind==='train'){
    const tr=getTrain(sel.id);
    if(!tr){ S.selected=null; return renderInspector(); }
    const spec=TRAIN_TYPES[tr.type], line=getLine(tr.lineId), cap=spec.capacity*tr.formation;
    const typeOpts=Object.entries(TRAIN_TYPES).map(([k,v])=>`<option value="${k}" ${k===tr.type?'selected':''}>${v.name} · ${v.capacity}/节</option>`).join('');
    box.innerHTML=`
      <div class="card train-card">
        <h4>${spec.icon} ${spec.name} <span class="dim" style="font-size:11px">#${tr.id}</span></h4>
        <div class="kv"><span>所属线路</span><b style="color:${line?line.color:'#fff'}">${line?esc(line.name):'—'}</b></div>
        <div class="kv"><span>乘客</span><b>${tr.riders.length} / ${cap}</b></div>
        <div class="kv"><span>速度</span><b>${spec.speed.toFixed(2)} 格/秒</b></div>
        <div class="kv"><span>单节载客</span><b>${spec.capacity} 人</b></div>
        <div class="kv"><span>年度维护费</span><b>${fmt(spec.maint*tr.formation)}</b></div>
      </div>
      <div class="card">
        <h4>⚙️ 参数调整</h4>
        <div class="field"><label>车型</label><select id="mod-type">${typeOpts}</select></div>
        <div class="field">
          <div class="row"><span>编组数量</span><b id="mod-form-label">${tr.formation} 节</b></div>
          <input type="range" id="mod-form" min="1" max="6" value="${tr.formation}">
        </div>
        <div class="kv" style="margin-top:8px"><span>差额</span><b id="mod-diff">—</b></div>
        <button class="mini-btn" data-act="modify-train" style="width:100%">应用配置</button>
      </div>
      <button class="mini-btn danger" data-act="sell-train" style="width:100%">出售列车（返还约 ${fmt(Math.round(spec.cost*(1+(tr.formation-1)*0.22)*0.5))}）</button>`;
    const typeSel=$('mod-type'), formRng=$('mod-form');
    const upd=()=>{
      const tp=typeSel.value, f=+formRng.value;
      $('mod-form-label').textContent=f+' 节';
      const oldCost=Math.round(spec.cost*(1+(tr.formation-1)*0.22));
      const newCost=Math.round(TRAIN_TYPES[tp].cost*(1+(f-1)*0.22));
      const d=newCost-oldCost;
      $('mod-diff').textContent = d>0?'−'+fmt(d):d<0?'+'+fmt(-d):'¥0';
      $('mod-diff').style.color = d>0?'var(--red)':'var(--green)';
    };
    typeSel.onchange=upd; formRng.oninput=upd;
  }
}
function renderAll(){ renderHUD(); renderLineList(); renderInspector(); }

// ---------- 存档 ----------
function serializeState(){
  return {
    version: SAVE_VERSION,
    funds: S.funds,
    tiles: S.tiles.map(t=>({type:t.type,size:t.size})),
    stations: S.stations.map(s=>({id:s.id,x:s.x,y:s.y,name:s.name,waiting:s.waiting})),
    lines: S.lines.map(l=>({id:l.id,color:l.color,name:l.name,stations:l.stations.slice(),loop:l.loop})),
    trains: S.trains.map(t=>({id:t.id,lineId:t.lineId,type:t.type,formation:t.formation,idx:t.idx,dir:t.dir,t:t.t,dwell:t.dwell,riders:t.riders,x:t.x,y:t.y,dx:t.dx,dy:t.dy})),
    settings: {...S.settings}, stats: {...S.stats},
    time: S.time, day: S.day, month: S.month, year: S.year,
    lastMonthIdx: S.lastMonthIdx, lastYearIdx: S.lastYearIdx,
    achievements: S.achievements.slice(), paused: S.paused,
    nextId: S.nextId, zoom: S.zoom,
    spawnAcc: S.spawnAcc, autoSave: S.autoSave, seed: S.seed, customTerrain: S.customTerrain,
    mods: S.mods.slice(), custom: S.custom||{}, mapW: MAP_W, mapH: MAP_H
  };
}
function loadState(data){
  if(!data || data.version!==SAVE_VERSION) throw new Error('存档版本不兼容');
  applyModConfig();
  applyMapGeometry();
  if(!Array.isArray(data.tiles) || data.tiles.length!==MAP_W*MAP_H) throw new Error('地图数据无效（模组可能已改变）');
  const f = freshState();
  f.custom = {...MOD_CONFIG};
  f.mods = activeMods();
  f.funds = Number(data.funds)||0;
  f.tiles = data.tiles.map(t=>({type:t.type,size:t.size,acc:0,stationId:null}));
  f.stations = (data.stations||[]).map(s=>({...s,px:s.x*TILE+TILE/2,py:s.y*TILE+TILE/2,waiting:s.waiting||[]}));
  f.lines = (data.lines||[]).map(l=>({...l,stations:l.stations.slice()}));
  f.trains = (data.trains||[]).map(t=>({...t,riders:t.riders||[]}));
  f.settings = {...f.settings,...data.settings};
  f.stats = {...f.stats,...data.stats};
  f.time = Number(data.time)||0;
  const totalDays = Math.floor(f.time/DAY_SECONDS);
  f.day = (totalDays%MONTH_DAYS)+1;
  f.lastMonthIdx = Number.isInteger(data.lastMonthIdx)?data.lastMonthIdx:Math.floor(totalDays/MONTH_DAYS);
  f.lastYearIdx = Number.isInteger(data.lastYearIdx)?data.lastYearIdx:Math.floor(f.lastMonthIdx/YEAR_MONTHS);
  f.month = (f.lastMonthIdx%YEAR_MONTHS)+1;
  f.year = f.lastYearIdx+1;
  f.achievements = Array.isArray(data.achievements)?data.achievements.slice():[];
  f.paused = !!data.paused;
  f.nextId = Number(data.nextId)||1;
  f.zoom = Number(data.zoom)||1;
  f.spawnAcc = Number(data.spawnAcc)||0;
  f.seed = (Number.isInteger(data.seed) && data.seed>=1 && data.seed<=SEED_MAX) ? data.seed : randomSeed();
  f.autoSave = data.autoSave!==false;
  f.customTerrain = !!data.customTerrain;
  f.activeLineId = f.lines.length?f.lines[0].id:null;
  f.selected = null;
  S = f;
  buildTerrainCanvas();
  refreshCoverage();
  markNetworkDirty();
  applyZoom();
  syncSettingsUI();
  $('gameover').classList.add('hidden');
  syncPauseButton();
  renderAll();
}
function syncPauseButton(){
  $('btn-pause').textContent = S.paused ? '▶ 继续' : '⏸ 暂停';
}
function syncSettingsUI(){
  $('sel-speed').value=String(S.settings.speed);
  $('chk-autosave').checked=S.autoSave;
  $('inp-seed').value=S.seed;
  $('seed-status').textContent = S.customTerrain
    ? '自定义地形（基于种子 '+S.seed+'）'
    : '当前地图种子：'+S.seed;
}
function autosave(manual=false){
  if(!S.autoSave && !manual) return;
  try{
    localStorage.setItem(SAVE_KEY, JSON.stringify(serializeState()));
    const d=new Date();
    $('save-status').textContent='自动保存：'+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+':'+String(d.getSeconds()).padStart(2,'0');
  }catch(e){
    $('save-status').textContent='自动保存失败：存储空间不足';
  }
}
function exportSave(){
  try{
    const blob=new Blob([JSON.stringify(serializeState(),null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    const d=new Date();
    const stamp=d.getFullYear()+String(d.getMonth()+1).padStart(2,'0')+String(d.getDate()).padStart(2,'0')+'_'+String(d.getHours()).padStart(2,'0')+String(d.getMinutes()).padStart(2,'0');
    a.href=url; a.download='地铁大亨_'+stamp+'.mtm';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast('存档已导出');
  }catch(e){ toast('导出失败：'+e.message,true); }
}
function checkMtm(file){
  if(!file || !/\.mtm$/i.test(file.name||'')){ toast('只能导入 .mtm 文件',true); return false; }
  return true;
}

// ---------- 存档库（保存在浏览器本地） ----------
function librarySaves(){
  try{
    const a=JSON.parse(localStorage.getItem(SAVE_LIB_KEY)||'[]');
    return Array.isArray(a)?a.filter(x=>x&&x.id&&x.data):[];
  }catch(e){ return []; }
}
function storeLibrary(a){ localStorage.setItem(SAVE_LIB_KEY,JSON.stringify(a)); }
function libSize(n){
  return n>=1048576 ? (n/1048576).toFixed(1)+' MB' : Math.max(1,Math.round(n/1024))+' KB';
}
function renderSaveLibrary(){
  const list=librarySaves();
  const bytes=list.reduce((a,x)=>a+(x.size||JSON.stringify(x.data).length),0);
  $('lib-status').textContent=list.length
    ? '已存储 '+list.length+' 个存档 · 约 '+libSize(bytes)+' · 仅保存在此浏览器'
    : '尚未存储存档';
  $('lib-list').innerHTML=list.length ? list.map(x=>`
    <div class="lib-row">
      <div class="info">
        <span class="name">${esc(x.name||'未命名存档')}</span>
        <span class="meta">${new Date(x.date||Date.now()).toLocaleString('zh-CN',{hour12:false})} · ${libSize(x.size||0)} · 第 ${x.data.year||1} 年 ${x.data.month||1} 月 · ${fmt(x.data.funds||0)}</span>
      </div>
      <button class="btn small" data-lib-act="download" data-lib-id="${esc(x.id)}">下载</button>
      <button class="btn small" data-lib-act="import" data-lib-id="${esc(x.id)}">导入</button>
      <button class="btn small danger" data-lib-act="delete" data-lib-id="${esc(x.id)}">删除</button>
    </div>`).join('')
    : '<div class="dim" style="font-size:11px">存档库为空，点击上方按钮上传 .mtm 存档。</div>';
}
function uploadToLibrary(file){
  if(!checkMtm(file)) return;
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const d=JSON.parse(reader.result);
      if(!d || d.version!==SAVE_VERSION || !Array.isArray(d.tiles)) throw new Error('不是有效的存档文件');
      const list=librarySaves();
      list.unshift({
        id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),
        name:(file.name||'存档').replace(/\.mtm$/i,''),
        date:Date.now(), size:JSON.stringify(d).length, data:d
      });
      try{ storeLibrary(list); }catch(e){ toast('浏览器存储空间不足，无法保存',true); return; }
      renderSaveLibrary();
      toast('已存入存档库：'+(file.name||'存档'));
    }catch(e){ toast('存档无效：'+e.message,true); }
  };
  reader.onerror=()=>toast('读取文件失败',true);
  reader.readAsText(file);
}
function downloadLibrarySave(id){
  const x=librarySaves().find(v=>v.id===id); if(!x) return;
  try{
    const name=(x.name||'存档').replace(/\.mtm$/i,'')+'.mtm';
    const blob=new Blob([JSON.stringify(x.data,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url; a.download=name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast('已下载 '+name);
  }catch(e){ toast('下载失败：'+e.message,true); }
}
function importLibrarySave(id){
  const x=librarySaves().find(v=>v.id===id); if(!x) return;
  if(!confirm('导入「'+(x.name||'存档')+'」并覆盖当前进度？')) return;
  try{
    loadState(x.data);
    autosave();
    $('modal-savelib').classList.add('hidden');
    toast('已导入存档：'+(x.name||'存档'));
  }catch(e){ toast('存档无效：'+e.message,true); }
}
function deleteLibrarySave(id){
  const x=librarySaves().find(v=>v.id===id); if(!x) return;
  if(!confirm('从存档库删除「'+(x.name||'存档')+'」？此操作不可恢复。')) return;
  try{ storeLibrary(librarySaves().filter(v=>v.id!==id)); }
  catch(e){ toast('删除失败：'+e.message,true); return; }
  renderSaveLibrary(); toast('已从存档库删除');
}
function importSave(file){
  if(!checkMtm(file)) return;
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      loadState(JSON.parse(reader.result));
      toast('存档导入成功');
      autosave();
    }catch(e){ toast('存档无效：'+e.message,true); }
  };
  reader.onerror=()=>toast('读取文件失败',true);
  reader.readAsText(file);
}
function importCustomTerrain(file){
  if(!checkMtm(file)) return;
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const d=JSON.parse(reader.result);
      if(d.format!=='metroTycoon_custom_terrain'||d.version!==1) throw new Error('不是有效的自定义地形文件');
      if(!Array.isArray(d.tiles)||d.tiles.length!==MAP_W*MAP_H) throw new Error('地形数据损坏');
      if(!confirm('导入自定义地形并重置当前进度？当前车站、线路和列车将全部清空。')) return;
      const baseSeed = (Number.isInteger(d.seed)&&d.seed>=1&&d.seed<=SEED_MAX)?d.seed:randomSeed();
      const z = S.zoom;
      newGame(baseSeed);
      S.zoom = z; applyZoom();
      S.tiles = d.tiles.map(t=>({type:t.type,size:t.size,acc:0,stationId:null}));
      S.customTerrain = true;
      const st = d.settings||{};
      S.settings.fare   = clamp(+st.fare||1, 0.5, 3);
      S.settings.demand = clamp(+st.demand||1, 0.2, 3);
      S.settings.opcost = clamp(+st.opcost||1, 0.5, 2);
      buildTerrainCanvas();
      refreshCoverage();
      markNetworkDirty();
      syncSettingsUI();
      renderAll();
      autosave();
      status('已导入自定义地形，运营参数：票价 '+S.settings.fare.toFixed(1)+'× / 客流 '+S.settings.demand.toFixed(1)+'× / 成本 '+S.settings.opcost.toFixed(1)+'×');
      toast('自定义地形已导入并开局');
    }catch(e){ toast('导入失败：'+e.message,true); }
  };
  reader.onerror=()=>toast('读取文件失败',true);
  reader.readAsText(file);
}

// ---------- 输入 ----------
function canvasPos(e){
  const r=canvas.getBoundingClientRect();
  return {
    x: Math.floor((e.clientX-r.left)*(CANVAS_W/r.width)/TILE),
    y: Math.floor((e.clientY-r.top)*(CANVAS_H/r.height)/TILE)
  };
}
canvas.addEventListener('mousemove', e=>{
  const p=canvasPos(e);
  S.hover = inMap(p.x,p.y)?p:null;
  const tip=$('hover-tip');
  if(S.hover){
    const t=S.tiles[tileIdx(p.x,p.y)];
    const st=S.stations.find(s=>s.x===p.x && s.y===p.y);
    let txt=`(${p.x}, ${p.y}) ${ZONE_NAMES[t.type]} · 轨道 ¥${TRACK_COST[t.type]}/格`;
    if(t.size) txt+=` · 规模 ${t.size}`;
    if(st) txt+=` · ${st.name} · 候车 ${st.waiting.length}`;
    if(S.tool==='line' && S.activeLineId && st){
      const line=getLine(S.activeLineId);
      if(line && line.stations.length){
        const last=getStation(line.stations[line.stations.length-1]);
        if(last) txt+=` · 铺设约 ${fmt(trackSegmentCost(last,st))}`;
      }
    }
    tip.textContent=txt; tip.style.display='block';
    const wrap=$('map-wrap').getBoundingClientRect();
    tip.style.left=(e.clientX-wrap.left+14)+'px';
    tip.style.top=(e.clientY-wrap.top+14)+'px';
  } else tip.style.display='none';
});
canvas.addEventListener('mouseleave', ()=>{ S.hover=null; $('hover-tip').style.display='none'; });
canvas.addEventListener('click', e=>{
  if(S.gameover) return;
  const p=canvasPos(e);
  if(!inMap(p.x,p.y)) return;
  const st=S.stations.find(s=>s.x===p.x && s.y===p.y);
  if(S.tool==='station'){ buildStation(p.x,p.y); return; }
  if(S.tool==='bulldoze'){ demolishAt(p.x,p.y); return; }
  if(S.tool==='line'){
    if(st) addStationToLine(st.id); else toast('请点击一个车站',true);
    return;
  }
  const tr=S.trains.find(t=>Math.hypot(t.x-(p.x*TILE+TILE/2),t.y-(p.y*TILE+TILE/2))<TILE*0.6);
  if(tr){ S.selected={kind:'train',id:tr.id}; renderAll(); return; }
  if(st){ S.selected={kind:'station',id:st.id}; renderAll(); return; }
  S.selected=null; renderAll();
});
canvas.addEventListener('contextmenu', e=>{ e.preventDefault(); S.tool='select'; syncToolButtons(); status('已切换到选择工具'); });

document.querySelectorAll('.tool').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('.tool').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    S.tool=btn.dataset.tool;
    status('当前工具：'+btn.textContent.trim());
  });
});
function syncToolButtons(){
  document.querySelectorAll('.tool').forEach(b=>b.classList.toggle('active',b.dataset.tool===S.tool));
}
$('line-list').addEventListener('click', e=>{
  const row=e.target.closest('[data-line]');
  if(!row) return;
  S.activeLineId=+row.dataset.line;
  S.selected={kind:'line',id:S.activeLineId};
  renderAll();
});
$('btn-addline').onclick=()=>{ createLine(); toast('已创建新线路'); };
$('btn-delline').onclick=deleteLine;
$('btn-undostation').onclick=()=>{
  const line=getLine(S.activeLineId);
  if(!line||!line.stations.length) return;
  line.stations.pop(); markNetworkDirty();
  toast('已移除最后一站'); renderAll();
};
$('chk-loop').onchange=e=>{
  const line=getLine(S.activeLineId);
  if(line){ line.loop=e.target.checked; markNetworkDirty(); renderAll(); }
};
$('sel-speed').onchange=e=>{ S.settings.speed=+e.target.value; };
$('btn-pause').onclick=()=>{
  S.paused=!S.paused;
  syncPauseButton();
  status(S.paused?'模拟已暂停':'模拟继续');
};
$('btn-newmap').onclick=()=>{
  if(!confirm('生成新地图？当前进度将丢失。')) return;
  const s=randomSeed();
  newGame(s); toast('已生成新地图，种子 '+s);
};
$('btn-restart').onclick=()=>{ newGame(S.seed); toast('已重新开始'); };
$('btn-seed-gen').onclick=()=>{
  const v=Number($('inp-seed').value);
  if(!Number.isInteger(v)||v<1||v>SEED_MAX){ toast('种子必须是 1 – 99,999,999 的整数',true); return; }
  if(!confirm('生成种子 '+v+' 的地图？当前进度将丢失。')) return;
  newGame(v);
  toast('已生成种子 '+v+' 的地图');
};
$('btn-seed-random').onclick=()=>{
  const v=randomSeed();
  if(!confirm('生成随机种子 '+v+' 的地图？当前进度将丢失。')) return;
  newGame(v);
  toast('随机种子：'+v);
};
$('btn-help').onclick=()=>$('modal-help').classList.remove('hidden');
$('btn-closehelp').onclick=()=>$('modal-help').classList.add('hidden');
$('btn-helpok').onclick=()=>$('modal-help').classList.add('hidden');
$('btn-achievements').onclick=()=>{
  renderAchievements();
  $('modal-achievements').classList.remove('hidden');
};
$('btn-closeach').onclick=()=>$('modal-achievements').classList.add('hidden');
$('btn-achok').onclick=()=>$('modal-achievements').classList.add('hidden');
['modal-help','modal-achievements','modal-tutorial','modal-savelib'].forEach(id=>{
  const m=$(id);
  m.addEventListener('click', e=>{ if(e.target===m) m.classList.add('hidden'); });
});
$('btn-open-preview').onclick=()=>{
  window.open('seed-preview.html?seed='+S.seed, '_blank', 'noopener');
};
$('btn-open-editor').onclick=()=>{
  window.open('terrain-editor.html?seed='+S.seed, '_blank', 'noopener');
};
$('btn-open-tutorial').onclick=openTutorial;
$('btn-mod-tut').onclick=()=>{ openTutorial(); tutIndex=TUTORIAL_STEPS.length-1; renderTutorial(); };
$('btn-mods').onclick=()=>window.open('mods.html','_blank','noopener');
$('btn-tutclose').onclick=()=>$('modal-tutorial').classList.add('hidden');
$('btn-tutprev').onclick=()=>{ if(tutIndex>0){ tutIndex--; renderTutorial(); } };
$('btn-tutnext').onclick=()=>{
  if(tutIndex<TUTORIAL_STEPS.length-1){ tutIndex++; renderTutorial(); }
  else $('modal-tutorial').classList.add('hidden');
};
$('tut-body').addEventListener('click', e=>{
  const b=e.target.closest('[data-tut-open]');
  if(!b) return;
  const which=b.dataset.tutOpen;
  const file=which==='preview' ? 'seed-preview.html' : which==='mods' ? 'mods.html' : 'terrain-editor.html';
  window.open(file==='mods.html' ? file : file+'?seed='+S.seed, '_blank', 'noopener');
});

$('btn-zoomin').onclick=()=>setZoom(S.zoom*1.25);
$('btn-zoomout').onclick=()=>setZoom(S.zoom/1.25);
$('rng-zoom').oninput=e=>setZoom(+e.target.value/100);
$('btn-zoomfit').onclick=fitZoom;

$('btn-export').onclick=exportSave;
$('btn-savelib').onclick=()=>{ renderSaveLibrary(); $('modal-savelib').classList.remove('hidden'); };
$('btn-savelib-close').onclick=()=>$('modal-savelib').classList.add('hidden');
$('btn-savelib-ok').onclick=()=>$('modal-savelib').classList.add('hidden');
$('btn-lib-upload').onclick=()=>$('file-lib').click();
$('file-lib').onchange=e=>{
  const file=e.target.files[0]; e.target.value='';
  if(file) uploadToLibrary(file);
};
$('lib-list').addEventListener('click',e=>{
  const b=e.target.closest('[data-lib-act]'); if(!b) return;
  const id=b.dataset.libId;
  if(b.dataset.libAct==='download') downloadLibrarySave(id);
  if(b.dataset.libAct==='import') importLibrarySave(id);
  if(b.dataset.libAct==='delete') deleteLibrarySave(id);
});
$('btn-import').onclick=()=>$('file-import').click();
$('file-import').onchange=e=>{
  const file=e.target.files[0];
  if(file) importSave(file);
  e.target.value='';
};
$('btn-import-terrain').onclick=()=>$('file-terrain').click();
$('file-terrain').onchange=e=>{
  const file=e.target.files[0];
  if(file) importCustomTerrain(file);
  e.target.value='';
};
$('chk-autosave').onchange=e=>{
  S.autoSave=e.target.checked;
  toast(S.autoSave?'自动保存已开启':'自动保存已关闭');
  if(S.autoSave) autosave();
};
window.addEventListener('beforeunload', ()=>autosave());

$('inspector-content').addEventListener('click', e=>{
  const el=e.target.closest('[data-act]');
  if(!el) return;
  const act=el.dataset.act;
  if(act==='buy-train') buyTrain(S.activeLineId,$('buy-type').value,+$('buy-form').value);
  else if(act==='modify-train') modifyTrain(S.selected.id,$('mod-type').value,+$('mod-form').value);
  else if(act==='sell-train') sellTrain(S.selected.id);
  else if(act==='demolish-station') demolishStation();
  else if(act==='select-train'){ S.selected={kind:'train',id:+el.dataset.id}; renderAll(); }
  else if(act==='rename-station'){
    const st = S.selected && S.selected.kind==='station' ? getStation(S.selected.id) : null;
    if(!st) return;
    const v = $('edit-station-name').value.trim().slice(0,20);
    if(!v){ toast('名称不能为空',true); return; }
    st.name = v; toast('车站已重命名'); renderAll();
  }
  else if(act==='rename-line'){
    const line = S.selected && S.selected.kind==='line' ? getLine(S.selected.id) : null;
    if(!line) return;
    const v = $('edit-line-name').value.trim().slice(0,20);
    if(!v){ toast('名称不能为空',true); return; }
    line.name = v; toast('线路已重命名'); renderAll();
  }
  else if(act==='set-line-color' || act==='save-line-color'){
    const line = S.selected && S.selected.kind==='line' ? getLine(S.selected.id) : null;
    if(!line) return;
    const v = act==='set-line-color' ? el.dataset.color : $('edit-line-color').value;
    if(!/^#[0-9a-fA-F]{6}$/.test(v)){ toast('颜色格式无效',true); return; }
    line.color = v; toast('线路颜色已更新'); renderAll();
  }
});
document.addEventListener('keydown', e=>{
  if(e.target.tagName==='INPUT'||e.target.tagName==='SELECT') return;
  if(e.code==='Space'){ e.preventDefault(); $('btn-pause').click(); }
  if(e.key==='1') document.querySelector('[data-tool=select]').click();
  if(e.key==='2') document.querySelector('[data-tool=station]').click();
  if(e.key==='3') document.querySelector('[data-tool=line]').click();
  if(e.key==='4') document.querySelector('[data-tool=bulldoze]').click();
  if(e.key==='Escape'){ S.selected=null; S.tool='select'; syncToolButtons(); renderAll(); }
});

// ---------- 主循环 ----------
let lastTime=performance.now();
function loop(now){
  const dt=Math.min((now-lastTime)/1000,0.08);
  lastTime=now;
  if(!S.paused && !S.gameover) update(dt*S.settings.speed);
  draw();
  loop._acc=(loop._acc||0)+dt;
  if(loop._acc>0.15){ loop._acc=0; renderHUD(); checkAchievements(); }
  requestAnimationFrame(loop);
}

function newGame(seed){
  applyModConfig();
  S=freshState();
  S.custom = {...MOD_CONFIG};
  S.mods = activeMods();
  applyMapGeometry();
  S.seed = (Number.isInteger(seed) && seed>=1 && seed<=SEED_MAX) ? seed : randomSeed();
  generateMap();
  refreshCoverage();
  markNetworkDirty();
  S.zoom = 0.5;
  S.paused = true;
  applyZoom();
  syncSettingsUI();
  syncPauseButton();
  $('gameover').classList.add('hidden');
  renderAll();
  autosave();
  status('新地图 '+MAP_W+'×'+MAP_H+' 已就绪并暂停'+(S.mods.length?'（已启用 '+S.mods.length+' 个模组）':'')+' · 点击「▶ 继续」开始运营');
}

function init(){
  S=freshState();
  let restored=false;
  try{
    const raw=localStorage.getItem(SAVE_KEY);
    if(raw){ loadState(JSON.parse(raw)); restored=true; }
  }catch(e){ /* 存档损坏则开新图 */ }
  if(!restored) newGame();
  $('gameover').classList.add('hidden');
  syncPauseButton();
  syncToolButtons();
  requestAnimationFrame(()=>{
    if(restored) applyZoom(); else setZoom(0.5);
  });
  if(restored) toast('已自动恢复上次存档');
}

setInterval(()=>autosave(), 15000);
init();
requestAnimationFrame(loop);
