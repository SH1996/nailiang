/* ===== scripts/ui.js ===== */
/* ============================================================
   耐良 · 交互层
   document 级事件委托 / class 切换 / 双模式 / 流式渲染
   多视图 / AI 镜头 / 追问 / 可视化 / 敏感性重算
   ============================================================ */

(function(){
  'use strict';

  var STORE_KEY = 'nailiang_settings_v1';
  var SIG_KEY = 'nailiang_signals_v1';
  var HISTORY_KEY = 'nailiang_recent_v1';
  var DEFAULT_BASE = 'https://api.deepseek.com/v1';
  var DEFAULT_MODEL = 'deepseek-flash';

  /* 首页示例按四个分类组织，每类三条具体问题；越具体越能推演出有用的结果 */
  var EXAMPLE_GROUPS = [
    [ /* 职业与事业 */
      '我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。',
      '外地有个高薪 offer，比现在多 40%，但要搬离生活的城市、离开家人，该不该接？',
      '在现在的岗位干了五年，没晋升也不开心，想转行又怕一切归零，该不该换赛道？'
    ],
    [ /* 关系与情感 */
      '这段关系要不要继续？我们总是为同一件事吵架，我已经很累了，但我又怕后悔。',
      '我怀疑伴侣隐瞒了一件对我很重要的事，要不要摊牌问清楚？怕问了反而把关系推到尽头。',
      '异地恋一年，见面很少，对方也没给出明确的未来计划，要不要继续等下去？'
    ],
    [ /* 钱与大事 */
      '现在是不是买房的好时机？首付差 20 万，担心房价继续跌，家里人也催。',
      '手上有 20 万闲钱，是投进股票基金，还是留着当现金缓冲？我风险承受力一般。',
      '房贷还有 20 年，手里攒了一笔钱，要不要提前还贷？还是拿去做别的更划算？'
    ],
    [ /* 人生选择 */
      '是继续读研还是直接工作？家里条件一般，读研要两年，我很纠结哪个对长远更好。',
      '有个朋友拉我一起创业，我有点心动但也没把握，要不要入伙？我现在的工作还算稳定。',
      '在大城市打拼还是回老家发展？大城市机会多但压力大，回去安稳但圈子小。'
    ]
  ];

  /* ---------- 热点话题（联网生成 + 横向滚动） ---------- */
  var HOT_KEY = 'nailiang_hot_topics_v1';
  var HOT_TTL = 30 * 60 * 1000;   // 30 分钟自动刷新一次
  var hotTimer = 0;
  var hotLoading = false;
  /* 兜底话题：无 Key / 联网失败时用，保证滚动条永远有内容 */
  var HOT_FALLBACK = [
    { tag:'职业', q:'我该不该现在辞职，去做那个自由职业的机会？手上有 8 万存款，但没有稳定客户。' },
    { tag:'择业', q:'外地有个高薪 offer，比现在多 40%，但要搬离生活的城市、离开家人，该不该接？' },
    { tag:'转行', q:'在现在的岗位干了五年，没晋升也不开心，想转行又怕一切归零，该不该换赛道？' },
    { tag:'关系', q:'这段关系要不要继续？我们总是为同一件事吵架，我已经很累了，但我又怕后悔。' },
    { tag:'摊牌', q:'我怀疑伴侣隐瞒了一件对我很重要的事，要不要摊牌问清楚？怕问了反而把关系推到尽头。' },
    { tag:'异地', q:'异地恋一年，见面很少，对方也没给出明确的未来计划，要不要继续等下去？' },
    { tag:'买房', q:'现在是不是买房的好时机？首付差 20 万，担心房价继续跌，家里人也催。' },
    { tag:'投资', q:'手上有 20 万闲钱，是投进股票基金，还是留着当现金缓冲？我风险承受力一般。' },
    { tag:'还贷', q:'房贷还有 20 年，手里攒了一笔钱，要不要提前还贷？还是拿去做别的更划算？' },
    { tag:'读研', q:'是继续读研还是直接工作？家里条件一般，读研要两年，我很纠结哪个对长远更好。' },
    { tag:'创业', q:'有个朋友拉我一起创业，我有点心动但也没把握，要不要入伙？我现在的工作还算稳定。' },
    { tag:'去留', q:'在大城市打拼还是回老家发展？大城市机会多但压力大，回去安稳但圈子小。' }
  ];

  /* ---------- 实例与 DOM ---------- */
  var core = new NLCore();
  var md = new Markdown();

  /* ---------- 词典：单独文件，空闲时预取 ----------
     6 万条真实词库约 1MB（gzip 后近 400KB），比整个主程序还大，不适合随首屏内联。
     页面加载完空闲时开始预取；点「开始推演」时若还没到，就在过渡页等它一下。 */
  var dictState = 'idle';          // idle | loading | ready | error
  var dictWaiters = [];
  function dictReady(){ return !!(window.NLData && NLData.DICT_RAW); }
  function ensureDict(cb){
    if (dictReady()){ dictState = 'ready'; cb(true); return; }
    dictWaiters.push(cb);
    if (dictState === 'loading') return;
    dictState = 'loading';
    var s = document.createElement('script');
    s.src = './dict.js?v=__BUILD__';
    s.async = true;
    s.onload = function(){
      dictState = dictReady() ? 'ready' : 'error';
      var ok = dictState === 'ready';
      if (ok && $('dictSizeLabel')) $('dictSizeLabel').textContent = (core.dictSize() / 10000).toFixed(1) + ' 万+';
      var ws = dictWaiters; dictWaiters = [];
      for (var i = 0; i < ws.length; i++) ws[i](ok);
    };
    s.onerror = function(){
      dictState = 'error';
      var ws = dictWaiters; dictWaiters = [];
      for (var i = 0; i < ws.length; i++) ws[i](false);
    };
    document.body.appendChild(s);
  }
  function prefetchDict(){
    if (dictState !== 'idle') return;
    var run = function(){ ensureDict(function(){}); };
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 1200);
  }
  var viz = new Viz();
  var lenses = new LensManager();
  var aiFull = new AiFull();
  var journal = new Journal();
  var deep = new Deep();
  var ledger = window.NLLedger;
  var ticket = new Ticket();

  function $(id){ return document.getElementById(id); }
  var views = { home:$('view-home'), transition:$('view-transition'), result:$('view-result'), chess:$('view-chess') };
  var resultContent = $('resultContent'), placeholder = $('placeholder');
  var verdictCard = $('verdictCard');
  var reportTitle = $('reportTitle'), reportSub = $('reportSub');
  var statusDot = $('statusDot'), statusText = $('statusText');
  var stopBtn = $('stopBtn'), copyBtn = $('copyBtn'), topProgress = $('topProgress');
  var exportBtn = $('exportBtn');
  var fabNav = $('fabNav'), fabPill = $('fabPill'), fabNum = $('fabNum');
  var fabName = $('fabName'), fabMenu = $('fabMenu'), fabList = $('fabList'), fabCatcher = $('fabCatcher');
  var overlay = $('overlay'), sheet = $('settingsSheet');
  var cfgBase = $('cfgBaseUrl'), cfgKey = $('cfgApiKey'), cfgModel = $('cfgModel');
  var cfgPrefetch = $('cfgPrefetch');
  var hotTrack = $('hotTrack'), hotViewport = $('hotViewport'), hotStatus = $('hotStatus'), hotRefresh = $('hotRefresh');
  var zhToken = $('cfgGithubToken'), zhRepo = $('cfgGithubRepo');
  var transText = $('transText'), modeBadge = $('modeBadge');
  var modeHint = $('modeHint');  // 首页提示已移除，可能为 null
  var cfgModeSwitch = $('cfgModeSwitch');
  var settingsMode = 'local';   // 设置里持久化的默认方式（默认本地内核，开箱即用）；结果页的临时切换不改它
  var lensBar = $('lensBar'), lensGrid = $('lensGrid'), lensHint = $('lensHint'), lensPrefetch = $('lensPrefetch');
  var lensStatus = $('lensStatus'), kernelDivider = $('kernelDivider');
  var followupZone = $('followupZone');
  var followupInput = $('followupInput'), followupThread = $('followupThread');
  var followupSuggest = $('followupSuggest');
  var paneReport = $('pane-report');
  var paneDeep = $('pane-deep'), secDeep = $('secDeep');
  var reasonBox = $('reasonBox'), drillBox = $('drillBox');
  var cfgEffort = $('cfgEffort');
  var cfgDeepMax = $('cfgDeepMax');

  /* ---------- 状态 ---------- */
  var mode = 'local';
  var lens = 'full';
  var fullText = '';
  var running = false;
  var follow = true;
  var currentExtras = [];     // 首页「补充三样」收集到的条目
  var journalDays = 30;       // 钉住决定时选的回访天数
  var renderScheduled = false;
  var pendingStart = false;
  var lastResult = null;
  var lastScenario = null;
  var lastSens = null;
  var currentQuestion = '';
  var transitionTimers = [];
  var radarFocus = 0;
  var chainFocus = 0;
  var sensLevels = { info:0, urgency:0, buffer:0, aversion:0 };
  var sensLive = null;
  var signalChecked = {};
  var chatHistory = [];       // [{role, content}] 追问上下文（跟随当前视角）
  var signalKeyForQuestion = '';

  /* DeepSeek 深挖状态：慢想 / 深挖（专家·草稿·假设·约束）/ 拆理由 / 排练 */
  var deepSlow = { state:'idle', reason:'', data:null, err:null };
  var deepDig = { state:'idle', data:null, err:null, vals:{} };
  var deepAssumed = {};
  var deepSlowBridge = null, deepDigBridge = null, reasonBridge = null, drillBridge = null;
  var reasonSt = { open:false, state:'idle', text:'', data:null, err:null };
  var drill = { open:false, state:'idle', role:'', openers:[], tip:'', history:[], round:0, review:null, err:null, draft:'', retry:'' };
  var journalBetId = '';
  var speaking = false;

  /* 四个视角的独立状态：text 是流式累积的正文，chat 是各自独立的追问上下文 */
  var lensStore = {};
  var lensQueue = [];
  var lensWorkers = 0;
  var LENS_WORKERS = 2;
  var primaryBridge = null;   // 当前主请求，供「停止」中断

  /* ---------- 配置 ---------- */
  /* DeepSeek 官方接口的模型名统一用 deepseek-flash（始终指向最新 V4.x Flash）；
     用户把「V4 Flash 1217」「deepseek-v4-flash」这类写法填进来时，落到官方接口就归一 */
  function normalizeModel(m, baseUrl){
    m = String(m == null ? '' : m).trim();
    if (!m) return DEFAULT_MODEL;
    if (/deepseek\.com/i.test(String(baseUrl || ''))){
      if (/^deepseek[\s._-]*v?4(\.\d+)?[\s._-]*flash([\s._-]*\d{2,4})?$/i.test(m)) return 'deepseek-flash';
      if (/^deepseek[\s._-]*flash([\s._-]*\d{2,4})?$/i.test(m)) return 'deepseek-flash';
    }
    return m;
  }
  function loadConfig(){
    var cfg = { baseUrl:DEFAULT_BASE, apiKey:'', model:DEFAULT_MODEL, effort:'max', deepMax:false, theme:'ink', prefetch:false, mode:'local', ghToken:'', ghRepo:'SH1996/nailiang-history' };
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw){
        var o = JSON.parse(raw);
        if (o && typeof o === 'object'){
          if (typeof o.baseUrl === 'string' && o.baseUrl.trim()) cfg.baseUrl = o.baseUrl.trim();
          if (typeof o.apiKey === 'string') cfg.apiKey = o.apiKey.trim();
          if (typeof o.model === 'string' && o.model.trim()) cfg.model = o.model.trim();
          if (typeof o.effort === 'string' && /^(max|high|off)$/.test(o.effort)) cfg.effort = o.effort;
          if (o.deepMax === true) cfg.deepMax = true;
          if (typeof o.theme === 'string') cfg.theme = o.theme;
          if (typeof o.prefetch === 'boolean') cfg.prefetch = o.prefetch;
          if (o.mode === 'local' || o.mode === 'ai') cfg.mode = o.mode;
          if (typeof o.ghToken === 'string') cfg.ghToken = o.ghToken.trim();
          if (typeof o.ghRepo === 'string' && o.ghRepo.trim()) cfg.ghRepo = o.ghRepo.trim();
        }
      }
    } catch (e) {}
    /* 2026-07 起 deepseek-chat / deepseek-reasoner 已停用：旧的默认值自动迁到最新模型名 */
    if (cfg.model === 'deepseek-chat' || cfg.model === 'deepseek-reasoner') cfg.model = 'deepseek-flash';
    cfg.model = normalizeModel(cfg.model, cfg.baseUrl);
    return cfg;
  }

  function persistConfig(){
    try {
      var modelNorm = normalizeModel(cfgModel.value.trim(), cfgBase.value.trim() || DEFAULT_BASE);
      if (cfgModel) cfgModel.value = modelNorm;
      localStorage.setItem(STORE_KEY, JSON.stringify({
        baseUrl: cfgBase.value.trim() || DEFAULT_BASE,
        apiKey: cfgKey.value.trim(),
        model: modelNorm,
        effort: (cfgEffort && cfgEffort.value) ? cfgEffort.value : 'max',
        deepMax: !!(cfgDeepMax && cfgDeepMax.checked),
        theme: loadConfig().theme,
        prefetch: !!(cfgPrefetch && cfgPrefetch.checked),
        mode: settingsMode,
        ghToken: zhToken ? zhToken.value.trim() : '',
        ghRepo: (zhRepo && zhRepo.value.trim()) ? zhRepo.value.trim() : 'SH1996/nailiang-history'
      }));
      return true;
    } catch (e) { return false; }
  }

  function fillConfigForm(){
    var c = loadConfig();
    settingsMode = (c.mode === 'local' || c.mode === 'ai') ? c.mode : 'local';
    cfgBase.value = c.baseUrl;
    cfgKey.value = c.apiKey;
    cfgModel.value = c.model;
    if (cfgEffort) cfgEffort.value = c.effort || 'max';
    if (cfgDeepMax) cfgDeepMax.checked = c.deepMax === true;
    if (zhToken) zhToken.value = c.ghToken;
    if (zhRepo) zhRepo.value = c.ghRepo;
    if (cfgPrefetch) cfgPrefetch.checked = c.prefetch === true;
    syncModeButtons(settingsMode);
    applyTheme(c.theme, false);
    renderLedger();
  }

  /* 同步所有模式按钮的选中态；modeSwitch 已在首页删除，只剩设置面板与结果页两处 */
  function syncModeButtons(m){
    document.querySelectorAll('[data-action="mode"]').forEach(function(btn){
      btn.setAttribute('aria-selected', btn.getAttribute('data-mode') === m ? 'true' : 'false');
    });
  }

  function applyTheme(theme, save){
    var valid = ['ink','jade','ember','paper'];
    if (valid.indexOf(theme) === -1) theme = 'ink';
    if (theme === 'ink') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    var dots = document.querySelectorAll('[data-action="theme"]');
    for (var i = 0; i < dots.length; i++){
      dots[i].setAttribute('aria-checked', dots[i].getAttribute('data-theme-value') === theme ? 'true' : 'false');
    }
    if (save){
      var c = loadConfig(); c.theme = theme;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(c)); } catch (e) {}
    }
  }

  /* ---------- 热点话题 ---------- */
  function loadHot(){
    try {
      var raw = localStorage.getItem(HOT_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && Array.isArray(o.items) && o.items.length && typeof o.ts === 'number') return o;
    } catch (e) {}
    return null;
  }
  function saveHot(items){
    try { localStorage.setItem(HOT_KEY, JSON.stringify({ ts:Date.now(), items:items })); } catch (e) {}
  }
  function renderHot(items){
    if (!hotTrack) return;
    if (!items || !items.length) items = HOT_FALLBACK;
    var one = items.map(function(it){
      var tag = String(it.tag || '热点').slice(0, 12);
      var q = String(it.q || '').slice(0, 160);
      return '<button type="button" class="hot-chip" data-action="hotPick" title="' + esc(q) + '">' +
             '<span class="hot-chip__tag">' + esc(tag) + '</span>' +
             '<span class="hot-chip__q">' + esc(q) + '</span></button>';
    }).join('');
    /* 两份相同内容，配合 translateY(-50%) 实现竖向无缝循环；按条数放慢速度看得清 */
    var group = '<div class="hot-group">' + one + '</div>';
    hotTrack.innerHTML = group + group;
    hotTrack.style.setProperty('--hot-dur', Math.max(56, items.length * 3.5 * 2) + 's');
    hotTrack.style.animation = 'none';
    void hotTrack.offsetWidth;
    hotTrack.style.animation = '';
  }
  function setHotStatus(text, live){
    if (!hotStatus) return;
    hotStatus.textContent = text;
    hotStatus.classList.toggle('is-live', !!live);
  }
  /* 联网生成当下热点争议话题；失败返回 null，由调用方降级到兜底 */
  function fetchHotTopics(cfg){
    return new Promise(function(resolve){
      var url = String(cfg.baseUrl || DEFAULT_BASE).replace(/\/+$/, '') + '/chat/completions';
      var sys = [
        '你是新闻热点选题编辑。请列出当下（最近几天）8 到 12 个真实的社会热点争议话题，每个都要有新闻看点和两难之处，适合拿来做个人决策推演。',
        '话题要涉及普通人的真实选择（工作、关系、钱、健康、家庭、生活方式等），聚焦争议点，不要编造不存在的新闻。',
        '只输出一个 JSON 数组，不要任何解释文字，格式：',
        '[{"tag":"四到六字分类标签","q":"一句完整的具体问题，20到55字，带背景和两难，能直接拿去推演"}]'
      ].join('\n');
      var payload = {
        model: cfg.model || DEFAULT_MODEL,
        messages: [{ role:'system', content:sys }, { role:'user', content:'请给出今天的 10 个热点争议话题，严格按 JSON 数组输出。' }],
        tools: [{ type:'deepseek_web_search', name:'deepseek_web_search' }],
        stream: false
      };
      var timer = setTimeout(function(){ resolve(null); }, 25000);
      fetch(url, {
        method:'POST',
        headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + cfg.apiKey },
        body: JSON.stringify(payload)
      }).then(function(res){
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }).then(function(data){
        clearTimeout(timer);
        var content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (typeof content !== 'string') return resolve(null);
        var m = content.match(/\[[\s\S]*\]/);
        if (!m) return resolve(null);
        var arr = JSON.parse(m[0]);
        if (!Array.isArray(arr)) return resolve(null);
        var out = [];
        arr.forEach(function(x){
          if (x && typeof x.q === 'string' && x.q.trim()){
            out.push({ tag: String(x.tag || '热点').trim(), q: x.q.trim() });
          }
        });
        resolve(out.length >= 3 ? out.slice(0, 14) : null);
      }).catch(function(){ clearTimeout(timer); resolve(null); });
    });
  }
  function refreshHot(force){
    if (hotLoading) return;
    var cached = loadHot();
    var fresh = cached && (Date.now() - cached.ts < HOT_TTL);
    if (fresh && !force){
      renderHot(cached.items);
      setHotStatus('热点话题 · 每 30 分钟自动更新', false);
      return;
    }
    var cfg = loadConfig();
    if (!cfg.apiKey){
      renderHot(cached ? cached.items : HOT_FALLBACK);
      setHotStatus('填入 API Key 可联网更新为今日热点；当前为精选话题', false);
      return;
    }
    hotLoading = true;
    if (hotRefresh) hotRefresh.classList.add('is-busy');
    setHotStatus('正在联网获取今日热点…', true);
    fetchHotTopics(cfg).then(function(items){
      hotLoading = false;
      if (hotRefresh) hotRefresh.classList.remove('is-busy');
      if (items && items.length){
        saveHot(items);
        renderHot(items);
        setHotStatus('今日热点 · 已联网更新 · 每 30 分钟刷新', true);
      } else {
        renderHot(cached ? cached.items : HOT_FALLBACK);
        setHotStatus('联网更新失败，显示已缓存话题；点「换一批」重试', false);
      }
    });
  }
  function scheduleHot(){
    clearInterval(hotTimer);
    hotTimer = setInterval(function(){ refreshHot(true); }, HOT_TTL);
  }

  /* ---------- 云端历史（GitHub Contents API） ---------- */
  var CLOUD_FILE = 'history.json';
  var cloudRecords = [];        // 当前面板展示的记录
  var cloudOpened = false;

  function b64encode(str){
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function b64decode(b64){
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function cloudApi(cfg, path){
    return 'https://api.github.com/repos/' + cfg.ghRepo + '/contents/' + path;
  }
  /* 读取头：公开仓库匿名可读，绝不能带「Bearer 」空令牌（会带来 401）；
     只有在确实配置了 Token 时才带上，用于兼容私有仓库与更高频率限额。 */
  function cloudReadHeaders(cfg){
    var h = {
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (cfg && cfg.ghToken) h['Authorization'] = 'Bearer ' + cfg.ghToken;
    return h;
  }
  /* 写入头：写操作必须带 Token（GitHub 硬要求） */
  function cloudHeaders(cfg){
    return {
      'Authorization': 'Bearer ' + cfg.ghToken,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }
  /* 读取 history.json：返回 {records, sha}；不存在返回空数组。
     公开仓库无需 Token 即可读取——这是「换设备也能看存档」的基础。 */
  function cloudRead(cfg){
    return fetch(cloudApi(cfg, CLOUD_FILE) + '?ref=main&t=' + Date.now(), {
      headers: cloudReadHeaders(cfg)
    }).then(function(res){
      if (res.status === 404) return { records:[], sha:null };
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json().then(function(d){
        var arr = [];
        try { arr = JSON.parse(b64decode(d.content || '')); } catch (e) { arr = []; }
        return { records: Array.isArray(arr) ? arr : [], sha: d.sha };
      });
    });
  }
  /* 写入 history.json：有 sha 则更新，无 sha 则创建 */
  function cloudWrite(cfg, records, sha){
    var body = {
      message: '耐良：更新云端推演历史',
      content: b64encode(JSON.stringify(records)),
      branch: 'main'
    };
    if (sha) body.sha = sha;
    return fetch(cloudApi(cfg, CLOUD_FILE), {
      method:'PUT', headers:cloudHeaders(cfg), body:JSON.stringify(body)
    }).then(function(res){
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return true;
    });
  }
  /* 推演完成后追加一条记录（自动、静默，失败不影响主流程） */
  function cloudAppend(q, verdictText, m){
    var cfg = loadConfig();
    if (!cfg.ghToken) return;
    var rec = {
      id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7),
      q: String(q || '').slice(0, 300),
      mode: m === 'ai' ? 'AI 深度分析' : '本地内核',
      verdict: String(verdictText || '').slice(0, 1200),
      ts: Date.now()
    };
    cloudRead(cfg).then(function(r){
      var arr = r.records || [];
      arr.unshift(rec);
      if (arr.length > 100) arr = arr.slice(0, 100);
      return cloudWrite(cfg, arr, r.sha);
    }).catch(function(){ /* 静默失败：云端是增量功能 */ });
  }
  function cloudTime(ts){
    try {
      var d = new Date(ts);
      return d.getFullYear() + '-' + ('0'+(d.getMonth()+1)).slice(-2) + '-' + ('0'+d.getDate()).slice(-2) +
             ' ' + ('0'+d.getHours()).slice(-2) + ':' + ('0'+d.getMinutes()).slice(-2);
    } catch (e) { return ''; }
  }
  /* 决策日志（钉住的决定）与个人校准 */
  function journalArchiveHTML(){
    var list = journal.list();
    if (!list.length) return '';
    var cal = journal.calibration();
    var duel = journal.duel();
    var h = '<div class="cloud-empty">— 决策日志' + (cal ? ' · ' + esc(cal.text) : ' · 还没钉过决定，在结论卡点「钉住这个决定」') + ' —</div>';
    if (duel){
      h += '<div class="duel">' +
        '<div class="duel__title">人机对赌记分牌</div>' +
        '<div class="duel__score"><b>你 ' + duel.myWins + '</b> : <b>AI ' + duel.aiWins + '</b>' +
        (duel.ties ? '<span> · 平 ' + duel.ties + '</span>' : '') + '</div>' +
        '<div class="duel__line">Brier 误差（越低越准）：你 ' + duel.myBrier.toFixed(2) + ' · AI ' + duel.aiBrier.toFixed(2) + '（共 ' + duel.n + ' 局）</div>' +
        '<div class="duel__line">' + esc(duel.text) + '</div></div>';
    }
    list.forEach(function(it){
      var state = it.outcome === 'good' ? '成了' : it.outcome === 'bad' ? '没成'
                : it.outcome === 'pending' ? '还在等'
                : (Number(it.due) <= Date.now() ? '待回访' : '等回访');
      h += '<div class="cloud-item">' +
        '<div class="cloud-item__top"><span class="cloud-item__meta">' + esc(state) + ' · 钉于 ' + esc(cloudTime(it.ts)) +
        ' · 回访 ' + esc(cloudTime(it.due)) + '</span>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-action="journalDel" data-id="' + esc(it.id) + '">删除</button></div>' +
        '<div class="cloud-item__q">' + esc(it.q) + '</div>' +
        '<div class="cloud-item__v">' + esc(it.plan || it.verdict || '') + (it.note ? '（' + esc(it.note) + '）' : '') + '</div>' +
        (it.myP ? '<div class="cloud-item__v">对赌：你押 ' + esc(it.myPick || '') + ' ' + it.myP + '% · AI 押 ' +
          (it.bestP !== null && it.bestP !== undefined ? it.bestP + '%' : '—') +
          (it.outcome === 'good' ? ' · 成了' : it.outcome === 'bad' ? ' · 没成' : '') + '</div>' : '') +
      '</div>';
    });
    return h;
  }

  /* 本机存档（最近推演）：不管有没有配 Token，档案里都该有东西可看 */
  function localArchiveHTML(){
    var recent = loadRecent();
    if (!recent.length) return '';
    return recent.map(function(r){
      return '<div class="cloud-item">' +
        '<div class="cloud-item__top"><span class="cloud-item__meta">本机 · ' + esc(r.mode === 'ai' ? 'AI' : '本地') + ' · ' + esc(cloudTime(r.ts)) + '</span></div>' +
        '<div class="cloud-item__q">' + esc(r.q || '') + '</div>' +
        '<div class="cloud-item__v">' + esc(r.verdict || '（无摘要）') + '</div>' +
      '</div>';
    }).join('');
  }
  function renderCloud(){
    var list = $('cloudList');
    if (!list) return;
    var cfg = loadConfig();
    var canWrite = !!(cfg && cfg.ghToken);
    var local = localArchiveHTML();
    var jbox = $('journalArchive');
    if (jbox) jbox.innerHTML = journalArchiveHTML();
    /* 顶部状态条：明确告诉用户云端是否已连通、能否自动写入 */
    var head = '<div class="cloud-empty">☁ 云端存档' +
      (canWrite ? ' · 自动同步已开启（换设备可见）' : ' · 可读取（自动存档需在设置填 Token）') + '</div>';
    if (!cloudRecords.length){
      list.innerHTML = head + (local
        ? '<div class="cloud-empty">云端暂无记录，下面是你本机的存档：</div>' + local
        : '<div class="cloud-empty">完成一次推演后，存档会出现在这里。</div>');
      return;
    }
    list.innerHTML = head + cloudRecords.map(function(r, i){
      return '<div class="cloud-item" data-i="' + i + '">' +
        '<div class="cloud-item__top"><span class="cloud-item__meta">' + esc(r.mode || '') + ' · ' + esc(cloudTime(r.ts)) + '</span></div>' +
        '<div class="cloud-item__q">' + esc(r.q || '') + '</div>' +
        '<div class="cloud-item__v" id="cloudv' + i + '">' + esc(r.verdict || '（无摘要）') + '</div>' +
        '<div class="cloud-item__acts">' +
          '<button type="button" class="btn btn--ghost btn--sm" data-action="cloudFull" data-i="' + i + '">完整查看</button>' +
          '<button type="button" class="btn btn--ghost btn--sm" data-action="cloudDel" data-i="' + i + '">删除</button>' +
        '</div></div>';
    }).join('') + (local ? '<div class="cloud-empty">— 以下为本机存档 —</div>' + local : '');
  }
  function cloudLoad(){
    var list = $('cloudList');
    if (!list) return;
    var cfg = loadConfig();
    /* 档案是公开仓库：无需 Token 就能读，换设备也能看。
       先尝试读云端；无论成功失败都把本机存档一并兜底展示，档案永不空白。 */
    list.innerHTML = '<div class="cloud-loading">正在读取云端存档…</div>';
    cloudRead(cfg).then(function(r){
      cloudRecords = r.records || [];
      renderCloud();
    }).catch(function(err){
      cloudRecords = [];
      renderCloud();
    });
  }
  function openCloud(){
    $('cloudOverlay').classList.add('is-open');
    $('cloudSheet').classList.add('is-open');
    cloudOpened = true;
    cloudLoad();
  }
  function closeCloud(){
    $('cloudOverlay').classList.remove('is-open');
    $('cloudSheet').classList.remove('is-open');
    cloudOpened = false;
  }

  /* ---------- 信号勾选持久化（按问题隔离） ---------- */
  function loadSignals(){
    try {
      var raw = localStorage.getItem(SIG_KEY);
      if (raw) return JSON.parse(raw) || {};
    } catch (e) {}
    return {};
  }
  function saveSignals(){
    // signalChecked 只保存当前问题的勾选状态；整体按问题 key 存回
    var all = loadSignals();
    all[signalKeyForQuestion] = signalChecked;
    try { localStorage.setItem(SIG_KEY, JSON.stringify(all)); } catch (e) {}
  }

  /* ---------- 最近推演的问题（跨会话保留，最多 5 条） ---------- */
  /* 历史快照：每条 { q, t, mode, verdict, ts }。
     旧版本存的是纯字符串数组，loadRecent 负责升级成对象，保证向后兼容。
     verdict 是结论摘要的纯文本，轻得很——绝不把 3MB 内核塞进 localStorage。 */

  /* 墓碑：删除过的问题 q 永久记一笔，任何写入路径都不许把它加回来。
     手机上曾出现「删掉后重新打开又复活」——根因是有写回路径把记录塞回，
     这里在「写入口」和「渲染口」双重拦截，彻底根治。 */
  var TOMB_KEY = 'nailiang_tombstone_v1';
  var TOMB_MAX = 300;
  function loadTomb(){
    try {
      var raw = localStorage.getItem(TOMB_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function addTomb(q){
    q = String(q || '').trim();
    if (!q) return;
    var arr = loadTomb();
    if (arr.indexOf(q) >= 0) return;
    arr.unshift(q);
    if (arr.length > TOMB_MAX) arr = arr.slice(0, TOMB_MAX);
    try { localStorage.setItem(TOMB_KEY, JSON.stringify(arr)); } catch (e) {}
  }
  function isTombed(q, tomb){
    q = String(q || '').trim();
    if (!q) return false;
    var arr = tomb || loadTomb();
    return arr.indexOf(q) >= 0;
  }
  function loadRecent(){
    var tomb = loadTomb();
    try {
      var raw = localStorage.getItem(HISTORY_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return [];
      return arr.slice(0, 5).map(function(x){
        if (typeof x === 'string') return { q:x, t:0, mode:'local', verdict:'', ts:0 };
        if (!x || typeof x !== 'object') return null;
        return { q:String(x.q || ''), t:Number(x.t || 0) || 0, mode:(x.mode === 'ai' ? 'ai' : 'local'), verdict:String(x.verdict || ''), ts:Number(x.ts || 0) || 0 };
      }).filter(function(x){ return x && x.q && !isTombed(x.q, tomb); });
    } catch (e) { return []; }
  }
  function writeRecent(arr){
    var tomb = loadTomb();
    var safe = (arr || []).filter(function(x){ return x && x.q && !isTombed(x.q, tomb); });
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(safe.slice(0, 5))); } catch (e) {}
  }
  function rememberQuestion(q, m){
    q = String(q || '').trim();
    if (!q || isTombed(q)) return;
    var arr = loadRecent().filter(function(x){ return x.q !== q; });
    arr.unshift({ q:q, t:0, mode:(m === 'ai' ? 'ai' : 'local'), verdict:'', ts:Date.now() });
    writeRecent(arr);
  }
  /* 结果就绪后回填这条快照的结论文本与模式 */
  function updateRecentVerdict(q, verdictText, m){
    q = String(q || '').trim();
    if (!q || !verdictText || isTombed(q)) return;
    var arr = loadRecent();
    for (var i = 0; i < arr.length; i++){
      if (arr[i].q === q){ arr[i].verdict = verdictText; arr[i].mode = (m === 'ai' ? 'ai' : 'local'); arr[i].ts = Date.now(); break; }
    }
    writeRecent(arr);
  }
  /* 从结果对象构造一段可回看的结论摘要纯文本（不依赖 DOM） */
  function snapshotVerdictText(result){
    if (!result || result.error || !result.prob || !result.paths) return '';
    var p = result.prob, paths = result.paths;
    var best = paths[p.bestIdx] || paths[0];
    if (!best) return '';
    var lines = [];
    var aiV = (result.__ai && result.__ai.verdict) || null;
    if (aiV && aiV.headline) lines.push(aiV.headline);
    lines.push('最可能：' + best.id + ' · ' + (best.t || '') + '（' + best.p + '%）');
    var ranked = paths.map(function(x, i){ return { id:x.id, p:x.p, i:i }; })
      .sort(function(a, b){ return b.p - a.p; });
    lines.push('四条路：' + ranked.map(function(r){ return r.id + ' ' + r.p + '%'; }).join(' · '));
    var gap = ranked[1] ? Math.round((ranked[0].p - ranked[1].p) * 10) / 10 : 0;
    lines.push('领先幅度：' + (gap <= 5 ? '前两名接近并列' : ('第一名领先 ' + gap + ' 点')));
    var risk = result.risks && result.risks[p.bestIdx];
    if (risk && risk.level) lines.push('主要代价：' + risk.level);
    lines.push('（这些百分比是排序估计，看相对高低，别看小数点。）');
    return lines.join('\n');
  }
  function renderRecent(){
    var box = $('recentZone');
    if (!box) return;
    var arr = loadRecent();
    if (!arr.length){ box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    var h = '<div class="section-label">最近推演</div><div class="recent-list">';
    arr.forEach(function(s, i){
      var short = s.q.length > 24 ? s.q.slice(0, 24) + '…' : s.q;
      h += '<div class="recent-row" data-index="' + i + '">' +
           '<button type="button" class="recent-row__main" data-action="recent" data-index="' + i +
           '" title="' + esc(s.q) + '">' + esc(short) + '</button>' +
           '<button type="button" class="recent-row__del" data-action="recentDel" data-index="' + i +
           '" aria-label="删除这条记录">删除</button>' +
           '</div>';
    });
    h += '</div>';
    box.innerHTML = h;
  }
  /* 最近推演左滑删除（Pointer Events，触屏与桌面鼠标通用） */
  var recentSwipeSuppress = 0;
  function closeOtherRecentRows(box, keep){
    var rows = box.querySelectorAll('.recent-row.is-open');
    for (var i = 0; i < rows.length; i++){ if (rows[i] !== keep) rows[i].classList.remove('is-open'); }
  }
  function initRecentSwipe(){
    var box = $('recentZone');
    if (!box) return;
    var DEL_W = 78, drag = null;
    box.addEventListener('pointerdown', function(e){
      var row = e.target.closest ? e.target.closest('.recent-row') : null;
      if (!row) return;
      if (e.target.closest('.recent-row__del')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      var main = row.querySelector('.recent-row__main');
      if (!main) return;
      drag = {
        row: row, main: main, id: e.pointerId,
        sx: e.clientX, sy: e.clientY,
        base: row.classList.contains('is-open') ? -DEL_W : 0,
        active: false, decided: false
      };
    });
    box.addEventListener('pointermove', function(e){
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.decided){
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        if (Math.abs(dy) >= Math.abs(dx)){ drag = null; return; } /* 纵向滚动交给页面 */
        drag.decided = true; drag.active = true;
        try { drag.row.setPointerCapture(e.pointerId); } catch (err) {}
        closeOtherRecentRows(box, drag.row);
      }
      var x = Math.max(-DEL_W, Math.min(0, drag.base + dx));
      drag.main.style.transition = 'none';
      drag.main.style.transform = 'translateX(' + x + 'px)';
      if (e.cancelable) e.preventDefault();
    });
    function finish(e){
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null;
      if (!d.active) return;
      var finalX = d.base + (e.clientX - d.sx);
      d.main.style.transition = '';
      d.main.style.transform = '';
      d.row.classList.toggle('is-open', finalX < -DEL_W / 2);
      recentSwipeSuppress = Date.now();
    }
    box.addEventListener('pointerup', finish);
    box.addEventListener('pointercancel', finish);
  }
  /* 首页就地展示上次结论快照：点开即看，不重新推演、不烧 token */
  function showSnapshot(s){
    var zone = $('snapshotZone');
    if (!zone) return;
    if (!s || !s.verdict){ zone.hidden = true; zone.innerHTML = ''; return; }
    var when = s.ts ? new Date(s.ts).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '上次';
    var h = '<div class="snapshot-card">';
    h += '<div class="snapshot-card__head"><span class="snapshot-card__label">上次的结论 · ' + esc(s.mode === 'ai' ? 'AI 深度分析' : '本地内核') + '</span>' +
         '<span class="snapshot-card__meta">' + esc(when) + '</span></div>';
    h += '<div class="snapshot-card__q">' + esc(s.q) + '</div>';
    h += '<div class="snapshot-card__body">' + esc(s.verdict) + '</div>';
    h += '<div class="snapshot-card__act"><button type="button" class="btn btn--sm" data-action="dismissSnapshot">收起</button>' +
         '<button type="button" class="btn btn--primary btn--sm" data-action="replayLocal">用本地内核重推</button></div>';
    h += '</div>';
    zone.innerHTML = h;
    zone.hidden = false;
  }
  function hideSnapshot(){
    var zone = $('snapshotZone');
    if (zone){ zone.hidden = true; zone.innerHTML = ''; }
  }

  /* ---------- 视图 ---------- */
  function showView(name){
    if (typeof closeNav === 'function') closeNav();
    Object.keys(views).forEach(function(k){ views[k].classList.remove('active'); });
    views[name].classList.add('active');
    if (name === 'home'){ renderDue(); renderRecent(); }
  }

  /* ---------- 设置面板 ---------- */
  function openSettings(){
    fillConfigForm();
    overlay.classList.add('is-open');
    sheet.classList.add('is-open');
  }
  function closeSettings(){
    overlay.classList.remove('is-open');
    sheet.classList.remove('is-open');
    if (pendingStart){
      pendingStart = false;
      var q = promptInput.value.trim();
      if (q && loadConfig().apiKey) startAnalysis(q);
    }
    if (views.chess && views.chess.classList.contains('active')) renderChess();
  }

  /* ---------- 清除本机数据：二次确认，避免误触 ---------- */
  var clearArmed = false, clearTimer = 0;
  function clearAllData(){
    var btn = $('clearDataBtn');
    if (!clearArmed){
      clearArmed = true;
      if (btn){
        btn.classList.add('is-armed');
        var t = btn.querySelector('.settings-extra__tx strong');
        if (t) t.textContent = '再点一次，确认清除';
      }
      clearTimeout(clearTimer);
      clearTimer = setTimeout(disarmClear, 3500);
      return;
    }
    disarmClear();
    [STORE_KEY, SIG_KEY, HISTORY_KEY, TOMB_KEY, journal.key, 'nailiang_ledger_v1'].forEach(function(k){
      try { localStorage.removeItem(k); } catch (e) {}
    });
    if (ledger && ledger.reset) ledger.reset();
    /* 配置恢复默认并同步表单（fillConfigForm 内部会重新 loadConfig） */
    fillConfigForm();
    setMode(settingsMode, false);   // 模式也恢复到默认值（本地内核）
    signalChecked = {};
    hideSnapshot();
    renderDue();
    renderRecent();
    if (btn){
      var t2 = btn.querySelector('.settings-extra__tx strong');
      if (t2) t2.textContent = '清除本机数据';
      var small = btn.querySelector('.settings-extra__tx small');
      if (small) small.textContent = '已清除 · 历史、勾选与设置已重置';
    }
  }
  function disarmClear(){
    clearArmed = false;
    var btn = $('clearDataBtn');
    if (btn){
      btn.classList.remove('is-armed');
      var t = btn.querySelector('.settings-extra__tx strong');
      if (t) t.textContent = '清除本机数据';
    }
  }

  /* ---------- 状态栏 ---------- */
  function setStatus(text, kind){
    statusText.textContent = text;
    statusDot.className = 'status-dot' + (kind ? ' status-dot--' + kind : '');
  }

  /* ---------- 自动滚动与节流渲染 ---------- */
  var navScrollTick = false;
  function syncNavOnScroll(){
    navScrollTick = false;
    if (!fabNav || fabNav.hidden || (fabNav && fabNav.classList.contains('is-open'))) return;
    var list = jumpList();
    var top = resultContent.getBoundingClientRect().top + 24;
    var cur = list[0] ? list[0].id : '';
    for (var i = 0; i < list.length; i++){
      var el = $(list[i].id);
      if (el && el.getBoundingClientRect().top <= top) cur = list[i].id;
    }
    if (cur && cur !== navActiveId) markJumpActive(cur);
  }
  resultContent.addEventListener('scroll', function(){
    var dist = resultContent.scrollHeight - resultContent.scrollTop - resultContent.clientHeight;
    follow = dist < 72;
    if (!navScrollTick){ navScrollTick = true; requestAnimationFrame(syncNavOnScroll); }
  }, { passive:true });

  function scheduleRender(){
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(function(){
      renderScheduled = false;
      var st = lensStore[lens];
      if (mode === 'ai' && st) paneReport.innerHTML = md.render(st.text || '');
      else paneReport.innerHTML = md.render(fullText);
    });
  }

  /* ---------- 错误展示 ---------- */
  function showError(info){
    var h = '<div class="err-card"><div class="err-card__title">' + esc(info.title) + '</div>';
    if (info.lines && info.lines.length){
      h += '<ul>' + info.lines.map(function(x){ return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
    }
    h += '<div class="err-card__actions">' +
         '<button type="button" class="btn btn--sm btn--outline" data-action="settings">去设置</button>' +
         '<button type="button" class="btn btn--sm" data-action="back">返回首页</button>' +
         '</div></div>';
    paneReport.innerHTML = h;
    placeholder.style.display = 'none';
    copyBtn.hidden = true;
    if (exportBtn) exportBtn.hidden = copyBtn.hidden;
    scrollToSection('secReport');
  }

  function esc(s){
    return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  /* ---------- 冷静过渡动画 ---------- */
  function playTransition(done){
    var words = ['先别急。','把情绪放一放。','看清棋盘上的每一条路。','然后，落子。'];
    var idx = 0;
    transitionTimers.forEach(clearTimeout);
    transitionTimers = [];
    transText.classList.remove('is-visible');
    function step(){
      transText.classList.remove('is-visible');
      transitionTimers.push(setTimeout(function(){
        transText.textContent = words[idx];
        transText.classList.add('is-visible');
        idx++;
        if (idx < words.length) transitionTimers.push(setTimeout(step, 700));
        else transitionTimers.push(setTimeout(done, 600));
      }, 170));
    }
    step();
  }
  function clearTransition(){ transitionTimers.forEach(clearTimeout); transitionTimers = []; }

  /* ---------- 开始推演 ---------- */
  function startAnalysis(question){
    /* 空输入曾经静默失败：按钮像坏了一样。先明确提示，再聚焦输入框。 */
    if (!question || !String(question).trim()){
      var pe = $('promptError');
      if (pe){ pe.hidden = false; pe.classList.remove('is-shake'); void pe.offsetWidth; pe.classList.add('is-shake'); }
      if ($('promptInput')) $('promptInput').focus();
      return;
    }
    var peOk = $('promptError'); if (peOk) peOk.hidden = true;

    currentQuestion = question;
    currentExtras = collectExtras();
    resetChess();
    var ctaReset = $('chessCta'); if (ctaReset) ctaReset.hidden = true;
    rememberQuestion(question, mode);
    hideSnapshot();
    var cfg = loadConfig();

    if (mode === 'ai' && !cfg.apiKey){
      pendingStart = true;
      openSettings();
      return;
    }

    fullText = '';
    lastResult = null;
    lastScenario = null;
    lastSens = null;
    sensLive = null;
    chatHistory = [];
    radarFocus = 0;
    chainFocus = 0;
    sensLevels = { info:0, urgency:0, buffer:0, aversion:0 };
    resetLensStore();
    placeholder.style.display = 'block';
    placeholder.textContent = '正在摆盘…';
    verdictCard.hidden = true;
    verdictCard.innerHTML = '';
    copyBtn.hidden = true;
    if (exportBtn) exportBtn.hidden = copyBtn.hidden;
    follow = true;
    topProgress.classList.remove('u-hidden');
    setAiZones(false);
    followupThread.innerHTML = '';
    paneReport.innerHTML = '';
    setReportShell(null, null);
    resultContent.scrollTop = 0;
    setOnlyVerdict(false);
    (function(){
      var shopSec = $('secShop'); if (shopSec) shopSec.hidden = true;
      var shopPane = $('pane-shop'); if (shopPane) shopPane.innerHTML = '';
    })();

    showView('transition');
    setStatus('冷静推演中…');

    /* 词典可能还在路上：等它就绪后再播过渡动画（通常空闲预取已经完成，零等待） */
    ensureDict(function(ok){
      if (!ok){
        topProgress.classList.add('u-hidden');
        setStatus('词典未就绪', 'error');
        showView('result');
        showError({ title:'词典没有加载成功', lines:['本地推演需要 dict.js，请检查网络后重试。'] });
        return;
      }
      playTransition(function(){
        showView('result');
        placeholder.style.display = 'none';
        var fullQ = composeQuestion(question, currentExtras);
        if (mode === 'local') runLocal(fullQ);
        else runAI(fullQ, cfg);
      });
    });
  }

  function resetLensStore(){
    Object.keys(lensStore).forEach(function(k){
      var st = lensStore[k];
      if (st && st.bridge){ try { st.bridge.abort(); } catch (e) {} }
    });
    lensStore = {};
    lensQueue = [];
    lensWorkers = 0;
    primaryBridge = null;
    resetAiFull();
    resetDeep();
  }

  /* ---------- 一次结果可渲染 ---------- */
  function afterResultReady(){
    renderAllViz();
    renderVerdict();
    /* 回填最近推演的快照结论；本地与 AI 两条路径都会走到这里 */
    var sv = snapshotVerdictText(lastResult);
    if (sv && currentQuestion) updateRecentVerdict(currentQuestion, sv, mode);
    renderJumpBar();
    /* 自动写入云端历史（仅当用户在设置里配了 Token） */
    var full = buildShareText();
    cloudAppend(currentQuestion, full || sv, mode);
    updateChessCta();
  }

  function renderVerdict(){
    if (!lastResult) return;
    verdictCard.innerHTML = viz.verdict(lastResult);
    verdictCard.hidden = false;
    var pinned = journal.list().filter(function(x){ return x.q === currentQuestion && !x.outcome; })[0];
    if (pinned){
      var pin = verdictCard.querySelector('[data-action="journalOpen"]');
      if (pin){
        var left = Math.max(0, Math.round((pinned.due - Date.now()) / 86400000));
        pin.textContent = '已钉住 · 约 ' + left + ' 天后回访';
        pin.classList.add('is-pinned');
      }
    }
    if (mode !== 'ai'){
      verdictCard.querySelectorAll('[data-ai-only]').forEach(function(el){ el.hidden = true; });
    }
    if (!window.speechSynthesis){
      var sp = verdictCard.querySelector('[data-action="speak"]');
      if (sp) sp.hidden = true;
    }
  }

  /* 只看结论：把 8 节正文收起，只留结论卡；再点一次展开。
     收起时章节导航胶囊也一起藏掉，免得跳到一个已经不在的小节。 */
  function setOnlyVerdict(on){
    on = !!on;
    resultContent.classList.toggle('only-verdict', on);
    document.body.classList.toggle('only-verdict-mode', on);
    var btns = resultContent.querySelectorAll('[data-action="onlyVerdict"]');
    for (var i = 0; i < btns.length; i++){
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      btns[i].textContent = on ? '展开完整推演' : '收起长报告 · 只看结论';
    }
    if (on) resultContent.scrollTop = 0;
  }
  function toggleOnlyVerdict(){
    setOnlyVerdict(!resultContent.classList.contains('only-verdict'));
  }

  /* ---------- 报告外壳：视角名只在选中的 chip 上出现一次 ---------- */
  function setReportShell(meta, st){
    if (!reportTitle) return;
    if (mode === 'ai'){
      /* 标题固定叫「报告」，不再把视角名重复成小节标题；
         视角说明与生成进度分别由 lensHint / lensStatus 承担。 */
      reportTitle.textContent = '报告';
      reportSub.textContent = '';
    } else {
      reportTitle.textContent = '完整推演';
      reportSub.textContent = '四条路都摊开，重点看最可能的那条怎么走。';
    }
  }

  function renderReportForLens(){
    var st = lensStore[lens];
    var meta = lenses.get(lens);
    if (mode !== 'ai'){ setReportShell(null, null); return; }
    if (!st){ setReportShell(meta, null); return; }
    setReportShell(meta, st);
    if (st.state === 'streaming' && !st.text){
      paneReport.innerHTML = '<div class="skel"><span></span><span></span><span></span><span></span></div>';
      copyBtn.hidden = true;
      if (exportBtn) exportBtn.hidden = copyBtn.hidden;
      return;
    }
    paneReport.innerHTML = md.render(st.text || '');
    copyBtn.hidden = !(st.text || '').trim();
    if (exportBtn) exportBtn.hidden = copyBtn.hidden;
  }

  /* ---------- 视角状态机：每个视角各自缓存、各自上下文 ---------- */
  function lensState(id){
    if (!lensStore[id]){
      lensStore[id] = { state:'idle', text:'', chat:null, bridge:null, err:null, fuHTML:'' };
    }
    return lensStore[id];
  }

  function startLens(id, isPrimary, onFinish){
    var st = lensState(id);
    if (st.state === 'streaming' || st.state === 'done'){ if (onFinish) onFinish(); return; }
    var cfg = loadConfig();
    if (!cfg.apiKey){ if (onFinish) onFinish(); return; }

    var meta = lenses.get(id) || lenses.get('full');
    var ctx = (lastResult && !lastResult.error) ? core.aiContext(lastResult) : '';
    var system = lenses.systemFor(id, ctx);
    var bridge = new AIBridge();

    st.state = 'streaming';
    st.text = '';
    st.err = null;
    st.bridge = bridge;
    st.chat = [{ role:'system', content:system }];
    if (isPrimary) primaryBridge = bridge;

    renderLensGrid();
    if (id === lens){ renderReportForLens(); }

    bridge.stream({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      effort: cfg.effort,
      question: currentQuestion,
      systemPrompt: system,
      onStatus: function(t){ if (isPrimary && running) setStatus(t); },
      onReasoning: function(t){
        if (!isPrimary || !running) return;
        st.rlen = (st.rlen || 0) + t.length;
        var now = Date.now();
        if (now - (st.tick || 0) > 150){
          st.tick = now;
          setThinkChip((isDeepCfg(cfg) ? 'DeepSeek 思考中 · ' : 'AI 思考中 · ') + (st.rlen / 1000).toFixed(1) + 'k 字');
        }
      },
      onDelta: function(t){
        st.text += t;
        if (id === lens) scheduleRender();
      },
      onDone: function(){
        st.state = 'done';
        st.bridge = null;
        if (isPrimary && !(aiState && !aiState.settled)) setThinkChip('');
        if (!st.chat) st.chat = [];
        st.chat.push({ role:'assistant', content:st.text });
        if (isPrimary){
          running = false;
          stopBtn.hidden = true;
          topProgress.classList.add('u-hidden');
          primaryBridge = null;
          if (st.text.trim()) setStatus('推演完成 · ' + (meta ? meta.label : 'AI'), 'done');
          else setStatus('已结束，但没有内容', 'stopped');
        }
        if (id === lens) renderReportForLens();
        renderLensGrid();
        if (isPrimary) prefetchRest();
        if (isPrimary && aiState && !aiState.settled) stopBtn.hidden = false;
        if (onFinish) onFinish();
      },
      onError: function(info){
        st.bridge = null;
        if (info.type === 'abort'){
          running = false;
          stopBtn.hidden = true;
          topProgress.classList.add('u-hidden');
          primaryBridge = null;
          if (isPrimary) setThinkChip('');
          st.state = st.text.trim() ? 'done' : 'idle';
          if (st.text.trim() && !st.chat.some(function(m){ return m.role === 'assistant' && m.content === st.text; })){
            st.chat.push({ role:'assistant', content:st.text });
          }
          if (id === lens) renderReportForLens();
          renderLensGrid();
          if (onFinish) onFinish();
          return;
        }
        st.state = 'error';
        st.err = info;
        if (isPrimary) setThinkChip('');
        if (id === lens){
          paneReport.innerHTML = '<div class="report-err">这个视角没生成成功：' + esc(info.title) +
            '<br><span>点一下上面的「' + esc(meta ? meta.label : '') + '」可以重试；也可以先看别的视角。</span></div>';
          copyBtn.hidden = true;
          if (exportBtn) exportBtn.hidden = copyBtn.hidden;
        }
        if (isPrimary){
          running = false;
          stopBtn.hidden = true;
          topProgress.classList.add('u-hidden');
          primaryBridge = null;
          setStatus('出错了', 'error');
          showError(info);
        }
        renderLensGrid();
        if (onFinish) onFinish();
      }
    });
  }

  /* 主视角好了之后，把其余三个排进后台队列（并发 2） */
  function prefetchRest(){
    var cfg = loadConfig();
    if (cfg.prefetch === true){
      lenses.list().forEach(function(l){
        if (l.id === 'full') return;
        var st = lensStore[l.id];
        if (!st || st.state === 'idle' || st.state === 'error') enqueueLens(l.id);
      });
    }
    pumpQueue();
  }

  function enqueueLens(id, front){
    var st = lensStore[id];
    if (st && (st.state === 'streaming' || st.state === 'done')) return;
    var i = lensQueue.indexOf(id);
    if (i !== -1) lensQueue.splice(i, 1);
    if (front) lensQueue.unshift(id); else lensQueue.push(id);
  }

  function pumpQueue(){
    while (lensWorkers < LENS_WORKERS && lensQueue.length){
      var id = lensQueue.shift();
      var st = lensStore[id];
      if (st && (st.state === 'streaming' || st.state === 'done')) continue;
      lensWorkers++;
      startLens(id, false, function(){
        lensWorkers--;
        pumpQueue();
      });
    }
    updatePrefetchBtn();
  }

  function updatePrefetchBtn(){
    if (!lensPrefetch) return;
    var pending = 0, live = 0, done = 0, total = 0;
    lenses.list().forEach(function(l){
      total++;
      var st = lensStore[l.id];
      if (st && st.state === 'done'){ done++; return; }
      if (st && st.state === 'streaming'){ live++; return; }
      if (l.id !== lens) pending++;
    });
    if (lensStatus){
      lensStatus.hidden = mode !== 'ai';
      lensStatus.textContent = '已生成 ' + done + ' / ' + total;
    }
    var show = mode === 'ai' && !!lastResult && (pending > 0 || live > 0);
    lensPrefetch.hidden = !show;
    if (live) lensPrefetch.textContent = '生成中 ' + live + ' 份';
    else if (pending > 0) lensPrefetch.textContent = '补齐其余 ' + pending + ' 个';
  }

  /* ---------- AI 全量生成（AI 模式下 10 个环节全部由 AI 写） ----------
     两组请求并行：A 组出 结论/概率/情景/推演/风险/清单，B 组出 敏感性/内核/分诊/追问；
     本地内核只提供结构骨架与失败兜底。两组都返回（或失败）后一次性上屏。 */
  var aiBase = null;
  var aiState = null;
  var aiTriage = null;
  var aiFollowups = null;
  var aiFollowupsAi = false;
  var aiSectionFallback = {};
  var aiAny = false;

  function aiFullHash(q){
    var h = 2166136261; q = String(q || '');
    for (var i = 0; i < q.length; i++){ h ^= q.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function aiFullCacheGet(q){
    try { return JSON.parse(sessionStorage.getItem('nailiang_aifull_v2:__BUILD__:' + aiFullHash(q)) || 'null'); } catch (e){ return null; }
  }
  function aiFullCacheSet(q, data){
    try { sessionStorage.setItem('nailiang_aifull_v2:__BUILD__:' + aiFullHash(q), JSON.stringify(data)); } catch (e){}
  }
  function resetAiFull(){
    if (aiState && aiState.bridges){
      aiState.bridges.forEach(function(b){ try { b.abort(); } catch (e) {} });
    }
    aiState = null;
    aiBase = null;
    aiTriage = null;
    aiFollowups = null;
    aiFollowupsAi = false;
    aiSectionFallback = {};
    aiAny = false;
  }

  /* AI 模式等待期间不展示本地内容：结论卡与各节先摆占位 */
  function renderAiPending(){
    aiTriage = null;
    aiFollowups = null;
    aiFollowupsAi = false;
    aiSectionFallback = {};
    aiAny = false;
    verdictCard.hidden = false;
    verdictCard.innerHTML = '<div class="verdict verdict--pending">' +
      '<div class="verdict__eyebrow">这次推演的结论</div>' +
      '<div class="ai-pending" aria-hidden="true"><span></span><span></span><span></span><span></span></div>' +
      '<p class="verdict__honest">AI 正在从结论开始逐节生成这次推演…</p></div>';
    ['prob','scenario','chain','radar','signals','sens','insight'].forEach(function(k){
      var el = $('pane-' + k);
      if (el) el.innerHTML = '<div class="viz-empty ai-pending-box"><div class="viz-empty__icon">◌</div>AI 正在生成这一节…</div>';
    });
    Object.keys(TRIAGE_SEC).forEach(function(key){
      var sec = $(TRIAGE_SEC[key]);
      if (!sec) return;
      var bar = triageBarOf(sec);
      if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
      sec.classList.remove('is-quiet', 'is-open');
    });
    if (followupSuggest){ followupSuggest.hidden = true; followupSuggest.innerHTML = ''; }
  }

  function isDeepCfg(cfg){
    return !!(cfg && (/deepseek/i.test(String(cfg.model || '')) || /deepseek\.com/i.test(String(cfg.baseUrl || ''))));
  }
  function setThinkChip(text){
    var el = $('thinkChip');
    if (!el) return;
    if (!text){ el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = text;
  }

  function startAiFull(question, cfg){
    var parts = aiFull.prompts(question, aiBase);
    var st = { q: question, pending: 2, bridges: [], A: null, B: null, settled: false, rlen: 0, tick: 0, deep: isDeepCfg(cfg) };
    aiState = st;
    stopBtn.hidden = false;
    setStatus(st.deep ? 'DeepSeek 深度思考中（reasoning_effort: ' + (cfg.effort || 'max') + '）…' : 'AI 正在生成 10 个环节…');
    setThinkChip(st.deep ? ('DeepSeek 思考中 · ' + (cfg.effort || 'max')) : 'AI 正在生成…');
    function settle(){
      st.pending--;
      if (st.pending > 0 || st.settled) return;
      st.settled = true;
      if (aiState !== st) return;
      finishAiFull();
    }
    function runPart(key, system, user){
      var bridge = new AIBridge();
      st.bridges.push(bridge);
      var acc = '';
      bridge.stream({
        baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
        systemPrompt: system, question: user,
        onReasoning: function(t){
          if (aiState !== st) return;
          st.rlen += t.length;
          var now = Date.now();
          if (now - st.tick > 150){
            st.tick = now;
            setThinkChip((st.deep ? 'DeepSeek 思考中 · ' : 'AI 思考中 · ') + (st.rlen / 1000).toFixed(1) + 'k 字');
          }
        },
        onDelta: function(t){ if (aiState === st) acc += t; },
        onDone: function(){
          if (aiState !== st) return;
          st[key] = aiFull.parse(acc);
          settle();
        },
        onError: function(){
          if (aiState !== st) return;
          st[key] = null;
          settle();
        }
      });
    }
    runPart('A', parts.systemA, parts.userA);
    runPart('B', parts.systemB, parts.userB);
  }

  function finishAiFull(){
    var st = aiState;
    if (!st || !aiBase) return;
    var merged = aiFull.merge(st.A, st.B, aiBase);
    applyAiMerge(merged);
    if (!merged.anyAi){
      setStatus('AI 没有返回可用结果 · 已回退本地内核', 'error');
    } else {
      var lst = lensStore[lens];
      if (lst && lst.state === 'streaming'){
        setStatus('AI 各节已生成，报告还在写…');
      } else {
        setStatus(merged.fallbacks.length ? 'AI 已生成（部分回退本地）' : 'AI 已生成全部环节 · 可继续追问', 'done');
      }
      aiFullCacheSet(st.q, { A: st.A, B: st.B });
    }
    var lst = lensStore[lens];
    if (!(lst && lst.state === 'streaming')) setThinkChip('');
  }

  function applyAiMerge(m){
    lastResult = m.result;
    lastScenario = m.scenario;
    lastSens = m.sens;
    sensLive = null;
    aiTriage = m.triage || null;
    aiFollowups = m.followups || null;
    aiFollowupsAi = !!m.followupsAi;
    aiSectionFallback = {};
    (m.fallbacks || []).forEach(function(k){ aiSectionFallback[k] = true; });
    aiAny = !!m.anyAi;
    /* 第二意见：本地模型独立算过一遍，把两组数字的差摆出来 */
    if (m.result && aiBase && aiBase.result && aiBase.result.prob){
      var lp = aiBase.result.prob, lpaths = aiBase.result.paths || [];
      m.result.__localEcho = {
        localIds: lpaths.map(function(x){ return x.id; }),
        localPosteriors: (lp.posteriors || []).slice(),
        localBestIdx: lp.bestIdx
      };
    }
    afterResultReady();
    renderFollowupSuggest();
  }

  function renderFollowupSuggest(){
    if (!followupSuggest) return;
    var list = (mode === 'ai' && aiFollowups) ? aiFollowups : null;
    if (!list || !list.length){
      followupSuggest.hidden = true;
      followupSuggest.innerHTML = '';
      return;
    }
    followupSuggest.hidden = false;
    var h = '<span class="followup__suggest-label">' +
      (aiFollowupsAi ? 'AI 帮你拟的追问' : '本地给的追问方向') + '</span>';
    list.forEach(function(q){
      h += '<button type="button" class="followup-chip" data-action="followupChip" data-q="' + esc(q) + '">' + esc(q) + '</button>';
    });
    followupSuggest.innerHTML = h;
  }

  /* ---------- 补充三问：金额/期限、最怕什么、谁受影响 ---------- */
  function collectExtras(){
    var items = [];
    var em = $('extraMoney'), ef = $('extraFear');
    if (em && em.value.trim()) items.push('金额或期限：' + em.value.trim());
    if (ef && ef.value.trim()) items.push('最怕：' + ef.value.trim());
    var picked = [];
    var chips = document.querySelectorAll('#extraWho .extra-chip[aria-pressed="true"]');
    for (var i = 0; i < chips.length; i++) picked.push(chips[i].getAttribute('data-who'));
    if (picked.length) items.push('受影响的人：' + picked.join('、'));
    return items;
  }
  function composeQuestion(q, extras){
    if (!extras || !extras.length) return q;
    return q + '\n（我的补充：' + extras.join('；') + '）';
  }
  function resetExtras(){
    var em = $('extraMoney'), ef = $('extraFear');
    if (em) em.value = '';
    if (ef) ef.value = '';
    document.querySelectorAll('#extraWho .extra-chip').forEach(function(b){ b.setAttribute('aria-pressed', 'false'); });
    var box = $('extraBox'); if (box) box.open = false;
  }

  /* ---------- 到期回访卡（首页） ---------- */
  function renderDue(){
    var zone = $('dueZone');
    if (!zone) return;
    var due = journal.due();
    if (!due.length){ zone.hidden = true; zone.innerHTML = ''; return; }
    var h = '';
    due.forEach(function(it){
      var when = new Date(it.ts).toLocaleDateString('zh-CN', { month:'2-digit', day:'2-digit' });
      h += '<div class="due-card">' +
        '<div class="due-card__eyebrow">到期回访 · ' + esc(when) + ' 钉住的</div>' +
        '<p class="due-card__q">' + esc(it.q) + '</p>' +
        '<p class="due-card__v">当时的结论：' + esc(it.verdict || '—') + '</p>' +
        (it.plan ? '<p class="due-card__plan">你当时打算：' + esc(it.plan) + '</p>' : '') +
        (it.myP ? '<p class="due-card__bet">你当时押 ' + esc(it.myPick || it.bestId || '') + ' · ' + it.myP + '% 会成' +
          (it.bestP !== null && it.bestP !== undefined ? ' ｜ AI 押 ' + it.bestP + '%' : '') + '</p>' : '') +
        '<div class="due-card__ask">现在怎么样了？</div>' +
        '<div class="due-card__btns">' +
          '<button type="button" class="due-btn due-btn--good" data-action="dueMark" data-id="' + esc(it.id) + '" data-outcome="good">成了</button>' +
          '<button type="button" class="due-btn due-btn--bad" data-action="dueMark" data-id="' + esc(it.id) + '" data-outcome="bad">没成</button>' +
          '<button type="button" class="due-btn" data-action="dueSnooze" data-id="' + esc(it.id) + '">还在等</button>' +
        '</div>' +
        '<input class="input due-card__note" type="text" maxlength="60" placeholder="补一句：差在哪 / 成了靠什么（可选）" data-due-note="' + esc(it.id) + '">' +
        '</div>';
    });
    zone.innerHTML = h;
    zone.hidden = false;
  }

  /* ---------- 钉住这个决定（结果页 → 面板） ---------- */
  function markJournalDays(){
    document.querySelectorAll('#journalDue [data-action="journalDue"]').forEach(function(b){
      b.setAttribute('aria-selected', (parseInt(b.getAttribute('data-days'), 10) === journalDays) ? 'true' : 'false');
    });
  }
  function openJournal(){
    if (!lastResult) return;
    var p = lastResult.prob, best = lastResult.paths[p.bestIdx] || lastResult.paths[0];
    var planEl = $('journalPlan');
    if (planEl) planEl.value = best ? (best.id + ' · ' + best.t) : '';
    journalDays = 30;
    markJournalDays();
    renderJournalBet();
    var err = $('journalErr'); if (err) err.hidden = true;
    $('journalOverlay').classList.add('is-open');
    $('journalSheet').classList.add('is-open');
  }
  /* 押注：你押哪条路、几成把握（默认跟 AI 的最可能路与概率，可改） */
  function clampBet(p){
    p = Number(p);
    if (!isFinite(p)) p = 60;
    return Math.max(10, Math.min(95, Math.round(p / 5) * 5));
  }
  function renderJournalBet(){
    var box = $('journalBetPaths');
    if (!box || !lastResult) return;
    var paths = lastResult.paths || [], best = paths[lastResult.prob.bestIdx] || paths[0];
    if (!journalBetId || !paths.some(function(x){ return x.id === journalBetId; })) journalBetId = best ? best.id : '';
    box.innerHTML = paths.map(function(x){
      return '<button type="button" class="bet-path' + (x.id === journalBetId ? ' is-on' : '') +
        '" data-action="journalBetPick" data-id="' + esc(x.id) + '" aria-pressed="' + (x.id === journalBetId ? 'true' : 'false') + '">' +
        esc(x.id) + '</button>';
    }).join('');
    var ai = $('journalBetAi'), pv = $('journalBetP'), val = $('journalBetVal');
    if (ai) ai.textContent = best ? ('AI 押 ' + best.id + ' · ' + best.p + '%') : 'AI 没给估计';
    if (pv) pv.value = String(clampBet(best ? best.p : 60));
    if (val) val.textContent = (pv ? pv.value : '60') + '%';
  }
  function closeJournal(){
    var o = $('journalOverlay'), sh = $('journalSheet');
    if (o) o.classList.remove('is-open');
    if (sh) sh.classList.remove('is-open');
    if (views.home.classList.contains('active')) renderDue();
  }
  function saveJournal(){
    if (!lastResult) return;
    var plan = ($('journalPlan').value || '').trim();
    if (!plan){ var e = $('journalErr'); if (e) e.hidden = false; return; }
    var p = lastResult.prob, best = lastResult.paths[p.bestIdx] || lastResult.paths[0];
    var a = lastResult.analysis || {};
    journal.add({
      q: currentQuestion,
      due: Date.now() + journalDays * 86400000,
      plan: plan,
      verdict: best ? (best.id + ' · ' + best.t + '（' + best.p + '%）') : '',
      bestId: best ? best.id : '',
      bestP: best ? best.p : null,
      myPick: journalBetId || (best ? best.id : ''),
      myP: (function(){ var el = $('journalBetP'); return el ? parseInt(el.value, 10) : null; })(),
      domain: a.domain || '',
      domainName: a.domainName || '',
      mode: mode
    });
    closeJournal();
    var pin = verdictCard.querySelector('[data-action="journalOpen"]');
    if (pin){
      pin.textContent = '已钉住 · ' + journalDays + ' 天后回访';
      pin.classList.add('is-pinned');
    }
    var old = verdictCard.querySelector('.verdict__pinned');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var tip = document.createElement('div');
    tip.className = 'verdict__pinned';
    tip.textContent = '已钉住：' + (journalDays >= 180 ? '半年后' : (journalDays + ' 天后')) + '首页会问你一句，点一下就能记结果。';
    var bar = verdictCard.querySelector('.verdict__actbar');
    if (bar && bar.parentNode) bar.insertAdjacentElement('afterend', tip);
  }

  /* ---------- 小店保本算账 ---------- */
  function readShopInputs(){
    function v(id){ var el = $(id); return el ? el.value : ''; }
    return { fixed:v('shopFixed'), price:v('shopPrice'), cost:v('shopCost'), vol:v('shopVol'), invest:v('shopInvest') };
  }
  function renderShop(){
    var sec = $('secShop');
    if (!sec) return;
    var isShop = !!(lastResult && lastResult.analysis && lastResult.analysis.domain === 'shop');
    sec.hidden = !isShop;
    if (isShop) $('pane-shop').innerHTML = viz.shopBoard();
  }

  /* ---------- 本地内核推演 ---------- */
  function runLocal(question){
    running = true;
    stopBtn.hidden = false;
    setStatus('本地内核推演中…');

    requestAnimationFrame(function(){
      var result = core.run(question);
      if (!result || result.error){
        running = false;
        topProgress.classList.add('u-hidden');
        setStatus('内核错误', 'error');
        showError({ title:'本地内核未就绪', lines:[result ? result.error : '未知错误'] });
        return;
      }
      if (currentExtras.length) result.__extra = { items: currentExtras.slice() };
      lastResult = result;
      fullText = result.markdown;
      lastScenario = core.scenario(result);
      lastSens = core.sensitivity(result);
      paneReport.innerHTML = md.render(fullText);
      copyBtn.hidden = false;
      if (exportBtn) exportBtn.hidden = copyBtn.hidden;
      running = false;
      stopBtn.hidden = true;
      topProgress.classList.add('u-hidden');
      setStatus('推演完成 · 本地内核', 'done');
      setAiZones(false);
      afterResultReady();
      /* 本地内核是一次性输出，不是流式。滚到文末会让人从半句话开始读
         （「品、一次沟通、一次试单)」这种开头的观感极差）。
         follow 一并置 false，避免后续任何一次 render 把位置又推回底部。 */
      follow = false;
      resultContent.scrollTop = 0;
    });
  }

  /* ---------- AI 深度推演 ---------- */
  function runAI(question, cfg){
    running = true;
    stopBtn.hidden = false;
    setStatus('AI 正在接入…');

    /* AI 模式：10 个环节全部由 AI 生成。本地内核只算一遍做结构骨架与兜底，
       不拿本地文案当展示内容；等 AI 两组 JSON 回来一次性上屏。 */
    var local = core.run(question);
    if (!local || local.error){
      running = false;
      stopBtn.hidden = true;
      topProgress.classList.add('u-hidden');
      setStatus('内核错误', 'error');
      showError({ title:'本地内核未就绪', lines:[local ? local.error : '未知错误'] });
      return;
    }
    if (currentExtras.length) local.__extra = { items: currentExtras.slice() };
    aiBase = { result: local, scenario: core.scenario(local), sens: core.sensitivity(local) };
    renderAiPending();

    var cached = aiFullCacheGet(question);
    if (cached && (cached.A || cached.B)){
      var m = aiFull.merge(cached.A, cached.B, aiBase);
      applyAiMerge(m);
      setThinkChip('');
      setStatus('AI 已生成全部环节（沿用本次会话的缓存）', 'done');
    } else {
      /* 报告镜头需要一份上下文（本地骨架即可），等 AI 全量回来再整体替换 */
      lastResult = local;
      startAiFull(question, cfg);
    }

    lens = 'full';
    setAiZones(true);
    lensState('full');
    renderLensGrid();
    startLens('full', true);
  }

  /* ---------- 追问（跟着当前视角的上下文走） ---------- */
  var fuBusy = false;
  function sendFollowup(){
    if (running || fuBusy) return;
    var q = (followupInput.value || '').trim();
    if (!q) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }

    var st = lensState(lens);
    if (!st.chat) st.chat = [];
    chatHistory = st.chat;

    var u = document.createElement('div');
    u.className = 'fu-msg fu-msg--user';
    u.textContent = q;
    followupThread.appendChild(u);
    followupInput.value = '';
    followupInput.style.height = '';
    followupThread.scrollTop = followupThread.scrollHeight;

    var ctx = (lastResult && !lastResult.error) ? core.aiContext(lastResult) : '';
    var system = lenses.followupSystem(ctx);
    if (!chatHistory.length || chatHistory[0].role !== 'system'){
      chatHistory.unshift({ role:'system', content:system });
    } else {
      chatHistory[0] = { role:'system', content:system };
    }
    chatHistory.push({ role:'user', content:q });

    fuBusy = true;
    followupSend.disabled = true;
    setStatus('AI 正在回应…');
    var acc = '';
    var aiMsg = document.createElement('div');
    aiMsg.className = 'fu-msg fu-msg--ai md';
    followupThread.appendChild(aiMsg);
    var scheduled = false;
    var bridge = new AIBridge();

    bridge.stream({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      effort: cfg.effort,
      messages: chatHistory.slice(),
      systemPrompt: system,
      onStatus: function(t){ setStatus(t); },
      onDelta: function(text){
        acc += text;
        if (!scheduled){
          scheduled = true;
          requestAnimationFrame(function(){
            scheduled = false;
            aiMsg.innerHTML = md.render(acc);
            followupThread.scrollTop = followupThread.scrollHeight;
          });
        }
      },
      onDone: function(){
        fuBusy = false;
        followupSend.disabled = false;
        chatHistory.push({ role:'assistant', content:acc });
        st.fuHTML = followupThread.innerHTML;
        setStatus('追问完成', 'done');
        aiMsg.innerHTML = md.render(acc);
      },
      onError: function(info){
        fuBusy = false;
        followupSend.disabled = false;
        if (info.type === 'abort'){
          setStatus('已停止', 'stopped');
          if (acc) chatHistory.push({ role:'assistant', content:acc });
        } else {
          setStatus('出错了', 'error');
          aiMsg.textContent = '回应失败：' + info.title;
        }
      }
    });
  }

  /* ---------- 镜头切换：有缓存直接秒开，没有就插队生成 ---------- */
  function setLens(next){
    if (!next) return;
    if (fuBusy){ setStatus('等这次追问回应完再换视角', 'stopped'); return; }
    if (lens === next.id && lensState(lens).state !== 'error') return;

    var prev = lensStore[lens];
    if (prev) prev.fuHTML = followupThread.innerHTML;

    lens = next.id;
    var st = lensState(lens);
    chatHistory = st.chat || [];
    followupThread.innerHTML = st.fuHTML || '';
    renderLensGrid();
    renderReportForLens();
    scrollToSection('secReport');

    if (mode !== 'ai' || !lastResult) return;
    if (st.state === 'done'){ setStatus('已切到 · ' + next.label, 'done'); return; }
    if (st.state === 'streaming'){ setStatus('这个视角还在生成，先看已有部分', 'running'); return; }
    st.state = 'idle';
    enqueueLens(lens, true);
    pumpQueue();
    setStatus('正在生成 · ' + next.label);
  }

  function setAiZones(show){
    lensBar.hidden = !show;
    if (lensStatus) lensStatus.hidden = !show;
    if (kernelDivider) kernelDivider.hidden = !show;
    followupZone.hidden = !show;
    if (followupSuggest && !show){ followupSuggest.hidden = true; followupSuggest.innerHTML = ''; }
    var jf = $('jumpFollowup'); if (jf) jf.hidden = !show;
    if (secDeep) secDeep.hidden = !show;
    if (!show){
      if (reasonBox) reasonBox.hidden = true;
      if (drillBox) drillBox.hidden = true;
    } else {
      renderDeep();
    }
  }

  function renderLensGrid(){
    var list = lenses.list();
    var h = '';
    list.forEach(function(l){
      var on = l.id === lens;
      var st = lensStore[l.id];
      var dot = '';
      if (mode === 'ai' && st){
        if (st.state === 'streaming') dot = '<span class="lens-card__dot lens-card__dot--live" aria-label="生成中"></span>';
        else if (st.state === 'error') dot = '<span class="lens-card__dot lens-card__dot--err" aria-label="失败"></span>';
      }
      h += '<button type="button" class="lens-card' + (on ? ' is-active' : '') +
           '" role="tab" aria-selected="' + (on ? 'true' : 'false') + '"' +
           ' data-action="lens" data-lens="' + l.id + '">' +
           '<span class="lens-card__icon" aria-hidden="true">' + l.icon + '</span>' +
           '<span class="lens-card__name">' + l.label + '</span>' + dot + '</button>';
    });
    lensGrid.innerHTML = h;
    var cur = lenses.get(lens);
    if (lensHint) lensHint.textContent = cur ? cur.desc : '';
    updatePrefetchBtn();
  }

  /* ---------- 章节定位 ---------- */
  function scrollToSection(id){
    var el = $(id);
    if (!el) return;
    var top = el.getBoundingClientRect().top - resultContent.getBoundingClientRect().top + resultContent.scrollTop - 10;
    resultContent.scrollTop = Math.max(0, top);
    follow = false;
    markJumpActive(id);
  }

  /* ---------- 分节跳转栏 ---------- */
  var JUMP_SECTIONS = [
    { id:'verdictCard', label:'结论' },
    { id:'secReport', label:'报告' },
    { id:'secProb', label:'概率' },
    { id:'secScenario', label:'情景' },
    { id:'secShop', label:'算账' },
    { id:'secChain', label:'推演' },
    { id:'secRadar', label:'风险' },
    { id:'secSignals', label:'清单' },
    { id:'secSens', label:'敏感性' },
    { id:'secInsight', label:'内核' }
  ];
  /* 当前可跳转章节（AI 模式末尾多一个「追问」） */
  function jumpList(){
    var list = JUMP_SECTIONS.filter(function(sec){
      var el = $(sec.id);
      return !(el && el.hidden);
    });
    if (mode === 'ai') list.push({ id:'followupZone', label:'追问' });
    return list;
  }
  var navActiveId = 'verdictCard';
  function renderJumpBar(){
    if (!fabNav) return;
    var list = jumpList();
    var h = '';
    list.forEach(function(s, i){
      h += '<button type="button" class="fab-item" data-action="navPick" data-target="' + s.id + '">' +
           '<span class="fab-item__n">' + ('0' + (i + 1)).slice(-2) + '</span>' +
           '<span class="fab-item__t">' + s.label + '</span></button>';
    });
    if (fabList) fabList.innerHTML = h;
    fabNav.hidden = false;
    markJumpActive(navActiveId);
  }
  function markJumpActive(id){
    navActiveId = id;
    var list = jumpList();
    var idx = 0;
    for (var i = 0; i < list.length; i++){ if (list[i].id === id){ idx = i; break; } }
    if (fabNum) fabNum.textContent = ('0' + (idx + 1)).slice(-2);
    if (fabName) fabName.textContent = (list[idx] && list[idx].label) || '';
    if (fabList){
      var items = fabList.querySelectorAll('.fab-item');
      for (var k = 0; k < items.length; k++) items[k].classList.toggle('is-active', items[k].getAttribute('data-target') === id);
    }
  }
  function openNav(){
    if (!fabNav) return;
    renderJumpBar();
    fabNav.classList.add('is-open');
    fabMenu && fabMenu.classList.add('is-open');
    fabCatcher && fabCatcher.classList.add('is-open');
  }
  function closeNav(){
    fabNav && fabNav.classList.remove('is-open');
    fabMenu && fabMenu.classList.remove('is-open');
    fabCatcher && fabCatcher.classList.remove('is-open');
  }
  /* 在胶囊上上下滑动 → 上一章 / 下一章 */
  (function bindFabSwipe(){
    if (!fabPill) return;
    var sy = null, moved = false;
    fabPill.addEventListener('touchstart', function(e){
      if (e.touches.length !== 1) return;
      sy = e.touches[0].clientY; moved = false;
    }, { passive:true });
    fabPill.addEventListener('touchmove', function(e){
      if (sy === null || !e.touches.length) return;
      if (Math.abs(e.touches[0].clientY - sy) > 5) moved = true;
    }, { passive:true });
    fabPill.addEventListener('touchend', function(e){
      if (sy === null) return;
      var dy = (e.changedTouches && e.changedTouches.length) ? (e.changedTouches[0].clientY - sy) : 0;
      sy = null;
      if (!moved || Math.abs(dy) < 14) return;  /* 没滑动 = 点击，交给 navToggle */
      var list = jumpList();
      var idx = 0;
      for (var i = 0; i < list.length; i++){ if (list[i].id === navActiveId){ idx = i; break; } }
      var ni = idx + (dy < 0 ? 1 : -1);
      if (ni >= 0 && ni < list.length) scrollToSection(list[ni].id);
    }, { passive:true });
  })();

  /* 小节标题也按问法微调：二选一不叫「四条路」，找原因不叫「要不要做」 */
  function adaptSectionCopy(res){
    var a = res && res.analysis, syn = (a && a.syntax) || {};
    var kind = syn.kind || 'binary';
    function setCopy(secId, title, sub){
      var sec = $(secId);
      if (!sec) return;
      var t = sec.querySelector('.rsec__title');
      var s = sec.querySelector('.rsec__sub');
      if (t && title) t.textContent = title;
      if (s && sub) s.textContent = sub;
    }
    var defProb = ['四条路，各自多少概率', '灰条是这类事的一般经验，亮条是结合你描述后的估计——差值就是你的信息带来的修正。'];
    var defScen = ['如果走最可能的那条，会落进哪种局面', '乐观、中性、悲观三份剧本，外加判断自己走到哪一步的信号。'];
    var defChain = ['先落哪一子，之后局面怎么变', '四步往后推：你出手 → 环境回应 → 局面显形 → 那时再决定。换一条路，推演也跟着换。'];
    var defSig = ['今天做什么，接下来盯什么', '能立刻做的三件事，加几条能否决判断的信号。勾选会记在这台设备上。'];
    if (kind === 'choice'){
      setCopy('secProb', '两条路各有多少胜算', '你选的两边，加上「先不选」和「第三条路」，各自多少可能。灰条是一般经验，亮条是结合你描述后的估计。');
      setCopy('secScenario', '如果选了更可能的那一边，会落进哪种局面', defScen[1]);
      setCopy('secChain', '选了之后，局面会怎么一步步变', '四步往后推：你出手 → 环境回应 → 局面显形 → 那时再决定。换一边，推演也跟着换。');
      setCopy('secSignals', defSig[0], defSig[1]);
    } else if (kind === 'howmuch'){
      setCopy('secProb', '投入的几档，各自多少可能', '先小笔试、分两笔、一次投到位、先不投——灰条是一般经验，亮条是结合你描述后的估计。');
      setCopy('secScenario', '如果按最可能的那档投，会落进哪种局面', defScen[1]);
      setCopy('secChain', '先投哪一档，之后局面怎么变', defChain[1]);
      setCopy('secSignals', defSig[0], defSig[1]);
    } else if (kind === 'diagnose'){
      setCopy('secProb', '四类做法，哪类更可能有用', '先记漏点、单变量试、照着做、改规则——灰条是一般经验，亮条是结合你描述后的估计。');
      setCopy('secScenario', '如果先走更可能的那条，会落进哪种局面', defScen[1]);
      setCopy('secChain', '先动哪一步，之后会怎样', defChain[1]);
      setCopy('secSignals', '接下来做什么，盯什么', defSig[1]);
    } else if (kind === 'howtalk'){
      setCopy('secProb', '几种谈法，各自多少可能', '先算替代方案、先开条件、用条件换条件、谈不拢就走——灰条是一般经验，亮条是结合你描述后的估计。');
      setCopy('secScenario', '如果先按更可能的谈法开口，会落进哪种局面', defScen[1]);
      setCopy('secChain', '先开哪句口，之后局面怎么变', '四步往后推：你出手 → 对方回应 → 局面显形 → 那时再决定。换一种说法，推演也跟着换。');
      setCopy('secSignals', defSig[0], defSig[1]);
    } else if (kind === 'when'){
      setCopy('secProb', '现在动还是再等等，各自多少可能', '稳住、小步试、按计划执行、再收集信息——灰条是一般经验，亮条是结合你描述后的估计。');
      setCopy('secScenario', '如果按更可能的那种时机走，会落进哪种局面', defScen[1]);
      setCopy('secChain', '现在先做哪一步，之后局面怎么变', defChain[1]);
      setCopy('secSignals', defSig[0], defSig[1]);
    } else {
      setCopy('secProb', defProb[0], defProb[1]);
      setCopy('secScenario', defScen[0], defScen[1]);
      setCopy('secChain', defChain[0], defChain[1]);
      setCopy('secSignals', defSig[0], defSig[1]);
    }
  }

  function renderAllViz(){
    if (!lastResult) return;
    adaptSectionCopy(lastResult);
    // 概率视图
    $('pane-prob').innerHTML = viz.probChart(lastResult);
    // 风险雷达
    renderRadar();
    // 推演时间线
    $('pane-chain').innerHTML = viz.chainTimeline(lastResult, chainFocus);
    // 情景
    $('pane-scenario').innerHTML = lastScenario ? viz.scenarioBoard(lastScenario, lastResult) : vizEmpty('情景分析未就绪');
    // 信号看板
    renderSignals();
    // 敏感性
    renderSens();
    // 小店保本算账：只有摆摊/开店类问题才出现
    renderShop();
    // 内核透视
    $('pane-insight').innerHTML = viz.insightCards(lastResult);
    // 维度分诊：哪些节这次值得先看
    applyTriage();
    // DeepSeek 深挖（仅 AI 模式）
    renderDeep();
  }

  /* ---------- 维度分诊：按需出场 ----------
     每节头部加一条「本次重点 / 这次没触发」；没被触发的节默认收起内容，
     点「展开看看」再展开。id 与数据都不变，只是先不摆出来。 */
  var TRIAGE_SEC = {
    report:'secReport', prob:'secProb', scenario:'secScenario', chain:'secChain',
    radar:'secRadar', signals:'secSignals', sens:'secSens', insight:'secInsight'
  };

  function triageBarOf(sec){
    var kids = sec.children;
    for (var i = 0; i < kids.length; i++){
      if (kids[i].classList && kids[i].classList.contains('triage')) return kids[i];
    }
    return null;
  }

  function applyTriage(){
    if (!lastResult) return;
    var t = null;
    var aiMap = (mode === 'ai' && aiTriage && aiTriage.map) ? aiTriage.map : null;
    if (aiMap){
      t = { map: aiMap };
    } else {
      try { t = core.triage(lastResult, lastScenario, lastSens); } catch (e) { t = null; }
    }
    if (!t || !t.map) return;
    Object.keys(TRIAGE_SEC).forEach(function(key){
      var sec = $(TRIAGE_SEC[key]);
      if (!sec) return;
      var item = t.map[key];
      if (!item) return;
      var head = sec.querySelector('.rsec__head');
      var bar = triageBarOf(sec);
      if (!bar){
        bar = document.createElement('div');
        if (head && head.parentNode === sec) head.insertAdjacentElement('afterend', bar);
        else sec.insertBefore(bar, sec.firstChild);
      }
      var srcLabel = '本地', srcCls = '';
      if (mode === 'ai'){
        var fb = aiSectionFallback[key];
        if (key === 'report'){
          /* 报告这一节只由 AI 镜头流式生成，不参与本地兜底 */
          srcLabel = 'AI 生成';
          srcCls = ' triage--ai';
        } else if (fb){
          srcLabel = '本地兜底';
          srcCls = ' triage--fallback';
        } else if (aiMap){
          srcLabel = 'AI 生成';
          srcCls = ' triage--ai';
        } else if (aiAny){
          /* 各节正文是 AI 的，但分诊说明没拿到，退回本地分诊 */
          srcLabel = 'AI 正文 · 本地点评';
          srcCls = ' triage--ai';
        } else {
          srcLabel = '本地兜底';
          srcCls = ' triage--fallback';
        }
      }
      bar.className = 'triage triage--' + (item.quiet ? 'quiet' : 'focus') + srcCls;
      bar.setAttribute('data-triage', key);
      bar.innerHTML = '<span class="triage__tag">' + (item.quiet ? '这次没触发' : '本次重点') + '</span>' +
        '<span class="triage__reason">' + esc(item.reason) + '</span>' +
        '<span class="triage__src" data-src>' + srcLabel + '</span>' +
        (item.quiet ? '<button type="button" class="triage__fold" data-action="triageToggle" data-sec="' + sec.id +
          '" aria-expanded="false">展开看看</button>' : '');
      sec.classList.toggle('is-quiet', !!item.quiet);
      sec.classList.remove('is-open');
    });
  }

  function renderRadar(){
    $('pane-radar').innerHTML = viz.riskRadar(lastResult, radarFocus);
  }

  function renderSignals(){
    // 按问题隔离勾选状态
    var key = String(currentQuestion).slice(0, 40);
    if (signalKeyForQuestion !== key){
      signalKeyForQuestion = key;
      var all = loadSignals();
      signalChecked = all[key] || {};
    }
    $('pane-signals').innerHTML = viz.signalBoard(lastResult, signalChecked);
  }

  function renderSens(){
    if (sensLive === null){
      // 现状：直接用基线结果
      sensLive = { paths:lastResult.paths, posteriors:lastResult.prob.posteriors.slice(), bestIdx:lastResult.prob.bestIdx };
    }
    $('pane-sens').innerHTML = viz.sensitivityPanel(lastSens, sensLevels, sensLive, lastResult);
  }

  function vizEmpty(msg){
    return '<div class="viz-empty"><div class="viz-empty__icon">◌</div>' + esc(msg) + '</div>';
  }

  function recomputeSens(){
    if (!lastResult) return;
    var r = (mode === 'ai' && lastSens && lastSens.__ai)
      ? aiFull.interpSens(lastSens, sensLevels, lastResult.paths)
      : core.recomputeKnobs(sensLevels);
    if (r && r.posteriors){
      sensLive = { paths:r.paths, posteriors:r.posteriors, bestIdx:r.bestIdx };
      // 只更新实时条，不整块重绘（避免滑块失焦）
      var live = $('pane-sens').querySelector('.sens-live');
      if (live){
        var tmp = document.createElement('div');
        tmp.innerHTML = viz.sensitivityPanel(lastSens, sensLevels, sensLive, lastResult);
        var newLive = tmp.querySelector('.sens-live');
        if (newLive) live.replaceWith(newLive);
      }
    }
  }

  /* ============================================================
     DeepSeek 深挖（界面层）
     慢想 / 深挖（专家会诊·算草稿·假设清单·约束翻转）/ 拆理由 / 排练
     ============================================================ */
  function resetDeep(){
    [deepSlowBridge, deepDigBridge, reasonBridge, drillBridge].forEach(function(b){
      if (b){ try { b.abort(); } catch (e) {} }
    });
    deepSlowBridge = null; deepDigBridge = null; reasonBridge = null; drillBridge = null;
    deepSlow = { state:'idle', reason:'', data:null, err:null };
    deepDig = { state:'idle', data:null, err:null, vals:{} };
    deepAssumed = {};
    reasonSt = { open:false, state:'idle', text:'', data:null, err:null };
    drill = { open:false, state:'idle', role:'', openers:[], tip:'', history:[], round:0, review:null, err:null, draft:'', retry:'' };
    if (paneDeep) paneDeep.innerHTML = '';
    if (reasonBox){ reasonBox.hidden = true; reasonBox.innerHTML = ''; }
    if (drillBox){ drillBox.hidden = true; drillBox.innerHTML = ''; }
    setThinkChip('');
  }

  function renderDeep(){
    if (!paneDeep || mode !== 'ai' || !lastResult) return;
    if (aiState && !aiState.settled){
      paneDeep.innerHTML = '<div class="deep-card"><div class="deep-wait">等主推演落地后，就能让 DeepSeek 再往深想…</div></div>';
      return;
    }
    paneDeep.innerHTML = deep.slowHTML(deepSlow, lastResult) +
      deep.digHTML(deepDig, deepAssumed, lastResult) +
      '<div class="deep-ledger" id="deepLedger">' + esc(ledger.line()) + '</div>';
  }

  /* 花费账本：设置面板 + 深挖区脚的同一行字 */
  function renderLedger(){
    var box = $('ledgerBox');
    if (box){
      var t = ledger.total();
      box.innerHTML = '<div class="ledger-box__top"><span>花费账本</span>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-action="ledgerReset">清零</button></div>' +
        '<div class="ledger-box__line">' + esc(ledger.line()) + '</div>' +
        '<div class="ledger-box__line">累计 ' + (t.calls || 0) + ' 次调用 · 约 ' + ledger.money(t.cost) +
        ' · 输入 ' + ledger.tokens(t['in']) + ' / 输出 ' + ledger.tokens(t.out) + ' tokens' +
        (t.reason ? '（其中思考 ' + ledger.tokens(t.reason) + '）' : '') + '</div>' +
        '<div class="ledger-box__hint">按 DeepSeek 峰时价估算（缓存命中 $0.006 / 未命中 $0.30 / 输出 $1.20 每百万 token，汇率 7.1），不是官方账单。</div>';
    }
    var dl = $('deepLedger');
    if (dl) dl.textContent = ledger.line();
  }
  document.addEventListener('nl-ledger', renderLedger);

  /* ---------- 慢想：初判 → 自我反驳 → 修正 ---------- */
  function deepSlowRun(forceEffort){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (deepSlowBridge){ try { deepSlowBridge.abort(); } catch (e) {} deepSlowBridge = null; }
    deepSlow = { state:'run', reason:'', data:null, err:null };
    renderDeep();
    /* 慢想只吐一小段结构化 JSON：全局是 max 时默认降到 high，避免思考把输出额度吃光；
       在设置里打开「慢想 / 深挖也打满 max」才跟 max 走 */
    var baseEffort = (cfg.effort === 'max' && !cfg.deepMax) ? 'high' : cfg.effort;
    var useEffort = forceEffort || baseEffort;
    var canDrop = useEffort === 'max';
    var pr = deep.slowPrompt(currentQuestion, lastResult);
    var bridge = new AIBridge(); deepSlowBridge = bridge;
    var acc = '', rlen = 0, lastPaint = 0;
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: useEffort,
      systemPrompt: pr.system, question: pr.user,
      onReasoning: function(t){
        rlen += t.length;
        deepSlow.reason += t;
        var now = Date.now();
        if (now - lastPaint > 120){
          lastPaint = now;
          var bodyEl = document.querySelector('#deepSlow .thinklog__body');
          var cntEl = document.querySelector('#deepSlow .thinklog__count');
          if (bodyEl){ bodyEl.textContent = deepSlow.reason; bodyEl.scrollTop = bodyEl.scrollHeight; }
          if (cntEl) cntEl.textContent = String(rlen);
        }
      },
      onDelta: function(t){ acc += t; },
      onDone: function(usage, meta){
        deepSlowBridge = null;
        var data = deep.cleanSlow(deep.parse(acc), lastResult);
        if (!data){
          var fin = (meta && meta.finish) || '';
          var err;
          if (fin === 'length'){
            err = { title:'慢想想到一半，输出额度用完了', alt: canDrop, lines:[
              '不是网络也不是页面超时：思考太长，把这一次的输出额度用光了，正式结论没来得及写完。',
              canDrop ? '点下面「用「高」思考重试」；也可以到设置把慢想/深挖的思考档位调低。' : '可以再点一次「重试」；若反复出现，到设置把思考强度调到「关闭」。'
            ] };
          } else if (!acc.trim()){
            err = { title:'慢想只想了，没写出结论', alt: canDrop, lines:[
              '只收到思考过程，没有正式内容——多半是思考把输出额度占满了。',
              canDrop ? '点「用「高」思考重试」；也可以到设置把慢想/深挖的思考档位调低。' : '可以再点一次「重试」。'
            ] };
          } else {
            err = { title:'慢想返回的格式没看懂', alt: canDrop, lines:[
              '收到了正文，但不是完整可用的 JSON（可能被截断或夹了额外说明）。',
              '可以再点一次「重试」。'
            ] };
          }
          deepSlow = { state:'error', reason: deepSlow.reason, data:null, err:err };
          renderDeep(); return;
        }
        deepSlow = { state:'done', reason: deepSlow.reason, data:data, err:null };
        renderDeep();
      },
      onError: function(info){
        deepSlowBridge = null;
        if (info.type === 'abort'){ deepSlow = { state:'idle', reason:'', data:null, err:null }; renderDeep(); return; }
        deepSlow = { state:'error', reason: deepSlow.reason, data:null, err:info };
        renderDeep();
      }
    });
  }

  /* ---------- 深挖：专家会诊 + 算草稿 + 假设清单 + 约束翻转 ---------- */
  function deepDigRun(forceEffort){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (deepDigBridge){ try { deepDigBridge.abort(); } catch (e) {} deepDigBridge = null; }
    deepDig = { state:'run', data:null, err:null, vals:{} };
    deepAssumed = {};
    renderDeep();
    var baseEffort = (cfg.effort === 'max' && !cfg.deepMax) ? 'high' : cfg.effort;
    var useEffort = forceEffort || baseEffort;
    var canDrop = useEffort === 'max';
    var pr = deep.digPrompt(currentQuestion, lastResult);
    var bridge = new AIBridge(); deepDigBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: useEffort,
      systemPrompt: pr.system, question: pr.user,
      onDelta: function(t){ acc += t; },
      onDone: function(usage, meta){
        deepDigBridge = null;
        var data = deep.cleanDig(deep.parse(acc), lastResult);
        if (!data){
          var fin = (meta && meta.finish) || '';
          var err;
          if (fin === 'length'){
            err = { title:'深挖想到一半，输出额度用完了', alt: canDrop, lines:[
              '不是网络也不是页面超时：思考太长，四样结果（专家/草稿/假设/翻转）没来得及写完。',
              canDrop ? '点下面「用「高」思考重试」；也可以到设置把慢想/深挖的思考档位调低。' : '可以再点一次「重试」；若反复出现，到设置把思考强度调到「关闭」。'
            ] };
          } else if (!acc.trim()){
            err = { title:'深挖只想了，没写出结果', alt: canDrop, lines:[
              '只收到思考过程，没有正式内容——多半是思考把输出额度占满了。',
              canDrop ? '点「用「高」思考重试」；也可以到设置把慢想/深挖的思考档位调低。' : '可以再点一次「重试」。'
            ] };
          } else {
            err = { title:'深挖返回的格式没看懂', alt: canDrop, lines:[
              '收到了正文，但不是完整可用的 JSON（可能被截断或夹了额外说明）。',
              '可以再点一次「重试」。'
            ] };
          }
          deepDig = { state:'error', data:null, err:err, vals:{} };
          renderDeep(); return;
        }
        deepDig = { state:'done', data:data, err:null, vals:{} };
        renderDeep();
      },
      onError: function(info){
        deepDigBridge = null;
        if (info.type === 'abort'){ deepDig = { state:'idle', data:null, err:null, vals:{} }; renderDeep(); return; }
        deepDig = { state:'error', data:null, err:info, vals:{} };
        renderDeep();
      }
    });
  }

  /* ---------- 拆我的理由 ---------- */
  function renderReasonBox(){
    if (!reasonBox) return;
    reasonBox.hidden = !(mode === 'ai' && reasonSt.open);
    if (!reasonBox.hidden) reasonBox.innerHTML = deep.reasonHTML(reasonSt);
  }
  function reasonOpenFn(){
    if (mode !== 'ai') return;
    reasonSt.open = true;
    renderReasonBox();
    var el = $('reasonInput');
    if (el){ el.focus(); try { el.scrollIntoView({ block:'nearest' }); } catch (e) {} }
  }
  function reasonRun(){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    var inp = $('reasonInput');
    var txt = inp ? String(inp.value || '').trim() : String(reasonSt.text || '').trim();
    if (!txt){
      reasonSt.state = 'error'; reasonSt.text = txt;
      reasonSt.err = { title:'先写下你的理由', lines:['比如：我想干，因为不想再看老板脸色。'] };
      renderReasonBox(); return;
    }
    if (reasonBridge){ try { reasonBridge.abort(); } catch (e) {} reasonBridge = null; }
    reasonSt = { open:true, state:'run', text:txt, data:null, err:null };
    renderReasonBox();
    var pr = deep.reasonPrompt(currentQuestion, lastResult, txt);
    var bridge = new AIBridge(); reasonBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
      systemPrompt: pr.system, question: pr.user,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        reasonBridge = null;
        var data = deep.cleanReason(deep.parse(acc));
        if (!data){
          reasonSt.state = 'error'; reasonSt.err = { title:'没审出可用结果', lines:['可以再点一次「审一审」。'] };
          renderReasonBox(); return;
        }
        reasonSt.state = 'done'; reasonSt.data = data; renderReasonBox();
      },
      onError: function(info){
        reasonBridge = null;
        if (info.type === 'abort'){ reasonSt.state = 'idle'; renderReasonBox(); return; }
        reasonSt.state = 'error'; reasonSt.err = info; renderReasonBox();
      }
    });
  }

  /* ---------- 排练：怎么谈（三轮对练 + 复盘） ---------- */
  function renderDrill(){
    if (!drillBox) return;
    drillBox.hidden = !(mode === 'ai' && drill.open);
    if (!drillBox.hidden) drillBox.innerHTML = deep.drillHTML(drill);
  }
  function drillOpenFn(){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (drillBridge){ try { drillBridge.abort(); } catch (e) {} drillBridge = null; }
    drill = { open:true, state:'loading', role:'', openers:[], tip:'', history:[], round:0, review:null, err:null, draft:'', retry:'open' };
    renderDrill();
    var pr = deep.drillOpenersPrompt(currentQuestion, lastResult);
    var bridge = new AIBridge(); drillBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
      systemPrompt: pr.system, question: pr.user,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        drillBridge = null;
        var o = deep.cleanOpeners(deep.parse(acc));
        if (!o){
          drill.state = 'error'; drill.retry = 'open';
          drill.err = { title:'排练开场没返回可用结果', lines:['可以再点一次「重试」。'] };
          renderDrill(); return;
        }
        drill.state = 'pick'; drill.role = o.role; drill.openers = o.openers; drill.tip = o.tip;
        renderDrill();
      },
      onError: function(info){
        drillBridge = null;
        if (info.type === 'abort'){ drill.state = 'idle'; renderDrill(); return; }
        drill.state = 'error'; drill.retry = 'open'; drill.err = info; renderDrill();
      }
    });
  }
  function drillPickFn(i){
    if (drill.state !== 'pick') return;
    var line = drill.openers[i];
    if (!line) return;
    drill.history = [{ role:'assistant', content: line }];
    drill.state = 'chat'; drill.round = 0; drill.draft = '';
    renderDrill();
    var inp = $('drillInput'); if (inp) inp.focus();
  }
  function drillSendFn(){
    if (drill.state !== 'chat') return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    var inp = $('drillInput');
    var txt = String(inp ? inp.value : (drill.draft || '')).trim();
    if (!txt){ return; }
    drill.history.push({ role:'user', content: txt });
    drill.round = (drill.round || 0) + 1;
    drill.draft = '';
    if (drill.round >= 3){ drillReviewFn(); return; }
    drill.state = 'sending';
    renderDrill();
    var sys = deep.drillRoleSystem(drill.role, currentQuestion);
    var msgs = [{ role:'system', content: sys }];
    drill.history.forEach(function(m){ msgs.push({ role: m.role, content: m.content }); });
    var bridge = new AIBridge(); drillBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
      messages: msgs, systemPrompt: sys,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        drillBridge = null;
        var reply = String(acc || '').replace(/\s+/g, ' ').trim();
        if (!reply) reply = '……';
        drill.history.push({ role:'assistant', content: reply.slice(0, 120) });
        drill.state = 'chat';
        renderDrill();
      },
      onError: function(info){
        drillBridge = null;
        if (info.type === 'abort'){ drill.history.pop(); drill.round = Math.max(0, drill.round - 1); drill.draft = txt; drill.state = 'chat'; renderDrill(); return; }
        /* 失败了：把这条退回去，用户改一改再发，避免重复计轮 */
        drill.history.pop(); drill.round = Math.max(0, drill.round - 1);
        drill.draft = txt; drill.state = 'chat';
        drill.err = info;
        renderDrill();
        var inp2 = $('drillInput'); if (inp2) inp2.focus();
      }
    });
  }
  function drillReviewFn(){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (drillBridge){ try { drillBridge.abort(); } catch (e) {} drillBridge = null; }
    drill.state = 'reviewrun'; drill.err = null; drill.retry = 'review';
    renderDrill();
    var sys = deep.drillReviewPrompt();
    var msgs = [{ role:'system', content: sys }];
    drill.history.forEach(function(m){ msgs.push({ role: m.role, content: m.content }); });
    msgs.push({ role:'user', content:'（先停一下，按教练身份复盘刚才这场对话，严格输出复盘 JSON。）' });
    var bridge = new AIBridge(); drillBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
      messages: msgs, systemPrompt: sys,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        drillBridge = null;
        var rv = deep.cleanReview(deep.parse(acc));
        if (!rv){
          drill.state = 'error'; drill.retry = 'review';
          drill.err = { title:'复盘没返回可用结果', lines:['可以再点一次「重试」。'] };
          renderDrill(); return;
        }
        drill.state = 'review'; drill.review = rv;
        renderDrill();
      },
      onError: function(info){
        drillBridge = null;
        if (info.type === 'abort'){ drill.state = 'chat'; renderDrill(); return; }
        drill.state = 'error'; drill.retry = 'review'; drill.err = info;
        renderDrill();
      }
    });
  }
  function drillCloseFn(){
    if (drillBridge){ try { drillBridge.abort(); } catch (e) {} drillBridge = null; }
    drill = { open:false, state:'idle', role:'', openers:[], tip:'', history:[], round:0, review:null, err:null, draft:'', retry:'' };
    renderDrill();
  }

  /* ---------- 决策小票 ---------- */
  function openTicket(){
    if (!lastResult) return;
    var rec = journal.list().filter(function(x){ return x.q === currentQuestion; })[0];
    try {
      var url = ticket.draw(lastResult, {
        question: currentQuestion,
        myPick: rec && rec.myP ? rec.myPick : '',
        myP: rec && rec.myP ? rec.myP : null
      });
      var img = $('ticketImg'), dl = $('ticketDownload');
      if (img) img.src = url;
      if (dl) dl.href = url;
      var ov = $('ticketOverlay'), sh = $('ticketSheet');
      if (ov) ov.classList.add('is-open');
      if (sh) sh.classList.add('is-open');
    } catch (e){ setStatus('小票生成失败', 'error'); }
  }
  function closeTicket(){
    var ov = $('ticketOverlay'), sh = $('ticketSheet');
    if (ov) ov.classList.remove('is-open');
    if (sh) sh.classList.remove('is-open');
  }

  /* ---------- 朗读结论（30 秒口播） ---------- */
  function speakVerdict(){
    if (!window.speechSynthesis || !lastResult) return;
    var synth = window.speechSynthesis;
    if (speaking){ try { synth.cancel(); } catch (e) {} speaking = false; return; }
    var p = lastResult.prob, paths = lastResult.paths || [], best = paths[p.bestIdx] || paths[0];
    if (!best) return;
    var aiV = (lastResult.__ai && lastResult.__ai.verdict) || {};
    var txt = (aiV.headline ? aiV.headline + '。' : '') +
      '最可能是 ' + best.id + '，' + best.p + '%。' + (best.t || '') + '。' +
      (aiV.note || aiV.honest || '这些数字是估计，补一条新信息就会变。');
    try {
      var u = new SpeechSynthesisUtterance(txt);
      u.lang = 'zh-CN'; u.rate = 1.02;
      u.onend = function(){ speaking = false; };
      u.onerror = function(){ speaking = false; };
      speaking = true;
      synth.cancel();
      synth.speak(u);
    } catch (e){ speaking = false; }
  }

  /* ---------- 按住说话（Web Speech API，支持才显示） ---------- */
  function initVoice(){
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var row = $('voiceRow'), btn = $('voiceBtn'), hint = $('voiceHint');
    if (!SR || !row || !btn || !promptInput) return;
    row.hidden = false;
    var rec = null, on = false, base = '';
    function setHint(t){ if (hint) hint.textContent = t; }
    function resetBtn(){ btn.classList.remove('is-live'); btn.innerHTML = '<span class="voice-btn__dot" aria-hidden="true"></span>按住说话'; }
    function stop(){
      if (rec){ try { rec.stop(); } catch (e) {} }
      on = false; resetBtn();
    }
    function start(e){
      if (e && e.preventDefault) e.preventDefault();
      if (on) return;
      on = true; base = promptInput.value || '';
      try {
        try { if (e && e.pointerId !== undefined) btn.setPointerCapture(e.pointerId); } catch (err) {}
        rec = new SR();
        rec.lang = 'zh-CN'; rec.continuous = true; rec.interimResults = true;
        rec.onresult = function(ev){
          var txt = '';
          for (var i = ev.resultIndex; i < ev.results.length; i++){
            var r = ev.results[i];
            if (r && r[0]) txt += r[0].transcript || '';
          }
          promptInput.value = (base + (base ? ' ' : '') + txt).slice(0, 600);
          var pe = $('promptError'); if (pe) pe.hidden = true;
        };
        rec.onerror = function(ev){
          setHint(ev && ev.error === 'not-allowed' ? '没拿到麦克风权限，到浏览器里允许一下' : '没听清，再按一次试试');
        };
        rec.onend = function(){
          if (on) setHint('说完了，点「开始推演」');
          on = false; resetBtn();
        };
        rec.start();
        btn.classList.add('is-live');
        btn.innerHTML = '<span class="voice-btn__dot" aria-hidden="true"></span>松开结束';
        setHint('正在听…松开结束');
      } catch (err){
        on = false; resetBtn();
        setHint('这个浏览器暂时用不了语音输入，直接打字吧');
      }
    }
    btn.addEventListener('pointerdown', start);
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointercancel', stop);
    btn.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  }

  /* ---------- 模式切换 ----------
     模式只在设置面板里选择（默认 AI），结果页不再放切换框。
     persist=true 表示把当前方式写入默认偏好并保存。 */
  function setMode(next, persist){
    mode = next === 'ai' ? 'ai' : 'local';
    syncModeButtons(mode);
    modeBadge.textContent = mode === 'ai' ? 'AI 深度分析' : '本地内核';
    if (persist){
      settingsMode = mode;
      persistConfig();
    }
  }

  /* ---------- 复制 ---------- */
  /* 以前只复制 fullText（AI 流式文本），本地内核模式下它是空的，
     点了等于什么都没发生。现在按「AI 原文 → 渲染后正文」取，并给出反馈。 */
  var copyTimer = 0;
  function flashCopy(btn, msg){
    if (!btn) return;
    if (!btn.getAttribute('data-label')) btn.setAttribute('data-label', btn.textContent);
    clearTimeout(copyTimer);
    btn.textContent = msg;
    btn.classList.add('is-copied');
    copyTimer = setTimeout(function(){
      btn.textContent = btn.getAttribute('data-label') || '复制';
      btn.classList.remove('is-copied');
    }, 1600);
  }

  /* 生成"完整结论"纯文本：固定 = 问题 + 结论摘要 + 完整报告。
     和当前停在哪个视图无关，复制/导出都用这一份，行为可预期。 */
  function buildShareText(){
    var parts = [];
    if (currentQuestion) parts.push('我的问题：' + currentQuestion);
    var sv = snapshotVerdictText(lastResult);
    if (sv) parts.push('结论摘要\n' + sv);
    var body = (paneReport && paneReport.innerText ? paneReport.innerText : (fullText || '')) || '';
    body = body.replace(/\u00a0/g, ' ').replace(/^\s+|\s+$/g, '');
    if (body) parts.push('完整推演\n' + body);
    return parts.join('\n\n').replace(/^\s+|\s+$/g, '');
  }

  function copyResult(){
    /* 复制完整结论（所见即所得的纯文本，不带 ## 和 | 这些符号）。 */
    var text = buildShareText();
    if (!text){ flashCopy(copyBtn, '没有内容'); return; }

    /* 先走同步的 execCommand：微信内置浏览器、iOS Safari 都认这条，
       而且不依赖手势链，比异步 clipboard API 稳。 */
    function legacy(){
      var ok = false;
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;outline:none;opacity:0;font-size:16px;';
      document.body.appendChild(ta);
      var sel = document.getSelection ? document.getSelection() : null;
      var prev = (sel && sel.rangeCount) ? sel.getRangeAt(0) : null;
      ta.select();
      try { ta.setSelectionRange(0, 999999); } catch (e) {}
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (sel && prev){ try { sel.removeAllRanges(); sel.addRange(prev); } catch (e) {} }
      return ok;
    }

    if (legacy()){ flashCopy(copyBtn, '已复制'); return; }
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){
        flashCopy(copyBtn, '已复制');
      }, function(){
        flashCopy(copyBtn, '复制失败');
      });
    } else {
      flashCopy(copyBtn, '复制失败');
    }
  }

  /* 导出：把"完整结论"写成 .md 文件下载。用 Blob + a.download，
     不联网、不引外部库，保持单文件零外链的约束。 */
  function exportResult(){
    var text = buildShareText();
    if (!text){ flashCopy(exportBtn, '没有内容'); return; }
    var madeBy = (mode === 'ai') ? '由耐良 AI 深度分析生成' : '由耐良本地内核生成';
    var md = '# 耐良 · 一次决策推演\n\n' + text + '\n\n---\n\n' + madeBy + ' · 百分比为排序估计，仅供参考\n';
    var stamp = new Date().toISOString().slice(0, 10);
    var fname = '耐良推演-' + stamp + '.md';
    try {
      var blob = new Blob([md], { type:'text/markdown;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = fname;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ try { URL.revokeObjectURL(url); } catch (e) {} }, 1500);
      flashCopy(exportBtn, '已导出');
    } catch (e) {
      flashCopy(exportBtn, '导出失败');
    }
  }

  var promptInput = $('promptInput');
  var followupSend = $('followupSend');

  /* ---------- 事件委托：document 级，绝不逐个绑按钮 ---------- */
  document.addEventListener('click', function(e){
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');

    switch (action){
      case 'hotPick':
        var picked = el.getAttribute('title');
        if (picked){ promptInput.value = picked; promptInput.focus(); }
        break;

      case 'hotRefresh':
        refreshHot(true);
        break;

      case 'recent':
        if (Date.now() - recentSwipeSuppress < 350) break;
        var rowEl = el.closest ? el.closest('.recent-row') : null;
        if (rowEl && rowEl.classList.contains('is-open')){
          rowEl.classList.remove('is-open');
          break;
        }
        var ri = parseInt(el.getAttribute('data-index'), 10);
        var recent = loadRecent();
        if (recent[ri]){
          promptInput.value = recent[ri].q;
          showSnapshot(recent[ri]);
          promptInput.focus();
        }
        break;

      case 'recentDel':
        var di = parseInt(el.getAttribute('data-index'), 10);
        var dlist = loadRecent();
        if (di >= 0 && di < dlist.length){
          var removedQ = dlist[di].q;
          addTomb(removedQ);                 /* 先立墓碑：任何写回路径都别想再加回来 */
          dlist = dlist.filter(function(x){ return x.q !== removedQ; });  /* 按 q 删，防止索引错位删错 */
          writeRecent(dlist);
          var szEl = $('snapshotZone');
          var sqEl = szEl && !szEl.hidden ? szEl.querySelector('.snapshot-card__q') : null;
          if (sqEl && sqEl.textContent === removedQ) hideSnapshot();
          renderRecent();
        }
        break;

      case 'dismissSnapshot': hideSnapshot(); break;

      case 'replayLocal':
        var replayQ = promptInput.value.trim();
        if (replayQ){ setMode('local'); startAnalysis(replayQ); }
        break;

      case 'navToggle':
        if (fabNav && fabNav.classList.contains('is-open')) closeNav(); else openNav();
        break;
      case 'navClose':
        closeNav();
        break;
      case 'navPick':
        closeNav();
        scrollToSection(el.getAttribute('data-target'));
        break;

      case 'mode':
        /* 只有设置面板里有模式按钮，切换即写入默认偏好 */
        setMode(el.getAttribute('data-mode'), true);
        break;

      case 'start':
        startAnalysis(promptInput.value.trim());
        break;

      case 'settings': openSettings(); break;
      case 'closeSettings': closeSettings(); break;

      case 'openCloud':
        /* 打开前先保存设置里当前的 Token/仓库，确保读到最新输入 */
        persistConfig();
        closeSettings();
        openCloud();
        break;
      case 'closeCloud': closeCloud(); break;
      case 'cloudReload': cloudLoad(); break;
      case 'cloudFull':
        var fi = parseInt(el.getAttribute('data-i'), 10);
        if (cloudRecords[fi]){
          var fv = $('cloudv' + fi);
          if (fv){ fv.classList.toggle('is-full'); el.textContent = fv.classList.contains('is-full') ? '收起' : '完整查看'; }
        }
        break;
      case 'cloudDel':
        var di = parseInt(el.getAttribute('data-i'), 10);
        if (el.classList.contains('is-armed')){
          var cfgD = loadConfig();
          var next = cloudRecords.filter(function(_, i){ return i !== di; });
          el.textContent = '删除中…';
          cloudRead(cfgD).then(function(r){
            /* 以服务端最新内容为准重新过滤，避免覆盖并发记录 */
            var fresh = (r.records && r.records.length) ? r.records : cloudRecords;
            var target = cloudRecords[di];
            var out = fresh.filter(function(x){ return !(target && x.id === target.id); });
            return cloudWrite(cfgD, out, r.sha);
          }).then(function(){
            cloudRecords = next;
            renderCloud();
          }).catch(function(){ renderCloud(); });
        } else {
          document.querySelectorAll('[data-action="cloudDel"]').forEach(function(b){ b.classList.remove('is-armed'); b.textContent = '删除'; });
          el.classList.add('is-armed');
          el.textContent = '再点一次确认';
        }
        break;
      case 'saveSettings': persistConfig(); closeSettings(); break;
      case 'theme': applyTheme(el.getAttribute('data-theme-value'), true); break;

      case 'lens':
        var l = lenses.get(el.getAttribute('data-lens'));
        setLens(l);
        break;

      case 'chainFocus':
        chainFocus = parseInt(el.getAttribute('data-index'), 10) || 0;
        if (lastResult) $('pane-chain').innerHTML = viz.chainTimeline(lastResult, chainFocus);
        break;

      case 'prefetchAll':
        lenses.list().forEach(function(l){ if (l.id !== 'full') enqueueLens(l.id); });
        pumpQueue();
        setStatus('正在补齐其余视角');
        break;

      case 'radarFocus':
        radarFocus = parseInt(el.getAttribute('data-index'), 10) || 0;
        renderRadar();
        break;

      case 'signalCheck':
        // 由 change 事件处理，这里不重复
        break;

      case 'sensSlide':
        // range 点击也可能触发，读取当前值即可（真正的连续更新在 input 事件里）
        var knob2 = el.getAttribute('data-knob');
        sensLevels[knob2] = parseInt(el.value, 10) || 0;
        recomputeSens();
        break;

      case 'sensReset':
        sensLevels = { info:0, urgency:0, buffer:0, aversion:0 };
        sensLive = { paths:lastResult.paths, posteriors:lastResult.prob.posteriors.slice(), bestIdx:lastResult.prob.bestIdx };
        renderSens();
        break;

      case 'followupSend':
        sendFollowup();
        break;

      case 'followupChip':
        followupInput.value = el.getAttribute('data-q') || '';
        sendFollowup();
        break;

      case 'stop':
        if (!running && !(aiState && !aiState.settled)) return;
        clearTransition();
        if (primaryBridge){ try { primaryBridge.abort(); } catch (e) {} }
        if (aiState && !aiState.settled && aiBase){
          var stAbort = aiState;
          aiState = null;
          stAbort.bridges.forEach(function(b){ try { b.abort(); } catch (e) {} });
          applyAiMerge(aiFull.merge(null, null, aiBase));
        }
        running = false;
        topProgress.classList.add('u-hidden');
        stopBtn.hidden = true;
        setThinkChip('');
        setStatus('已停止', 'stopped');
        var stStop = lensStore[lens];
        if (stStop && stStop.text.trim()) copyBtn.hidden = false;
        if (exportBtn) exportBtn.hidden = copyBtn.hidden;
        break;

      case 'back':
        if (running){ clearTransition(); if (primaryBridge){ try { primaryBridge.abort(); } catch (e) {} } running = false; }
        resetLensStore();
        pendingStart = false;
        topProgress.classList.add('u-hidden');
        stopBtn.hidden = true;
        showView('home');
        break;

      case 'newQuestion':
        if (running){ clearTransition(); if (primaryBridge){ try { primaryBridge.abort(); } catch (e) {} } running = false; }
        resetLensStore();
        pendingStart = false;
        fullText = '';
        lastResult = null;
        lastScenario = null;
        lastSens = null;
        paneReport.innerHTML = '';
        verdictCard.hidden = true;
        verdictCard.innerHTML = '';
        setOnlyVerdict(false);
        setAiZones(false);
        promptInput.value = '';
        resetExtras();
        topProgress.classList.add('u-hidden');
        stopBtn.hidden = true;
        copyBtn.hidden = true;
        if (exportBtn) exportBtn.hidden = copyBtn.hidden;
        showView('home');
        setTimeout(function(){ promptInput.focus(); }, 120);
        break;

      case 'jumpFollowup':
        scrollToSection('followupZone');
        if (followupInput) setTimeout(function(){ try { followupInput.focus({ preventScroll:true }); } catch (e) {} }, 120);
        break;

      case 'copy': copyResult(); break;
      case 'export': exportResult(); break;
      case 'onlyVerdict': toggleOnlyVerdict(); break;

      /* ---------- DeepSeek 深挖 ---------- */
      case 'deepGo':
        renderDeep();
        scrollToSection('secDeep');
        break;
      case 'deepSlow': deepSlowRun(); break;
      case 'deepDig': deepDigRun(); break;
      case 'deepSlowLow': deepSlowRun('high'); break;
      case 'deepDigLow': deepDigRun('high'); break;
      case 'assumeCheck':
        var aiIdx = parseInt(el.getAttribute('data-i'), 10) || 0;
        deepAssumed[aiIdx] = !deepAssumed[aiIdx];
        renderDeep();
        break;
      case 'ticketOpen': openTicket(); break;
      case 'closeTicket': closeTicket(); break;
      case 'speak': speakVerdict(); break;
      case 'reasonOpen': reasonOpenFn(); break;
      case 'reasonClose': reasonSt.open = false; renderReasonBox(); break;
      case 'reasonRun': reasonRun(); break;
      case 'drillOpen': drillOpenFn(); break;
      case 'drillPick': drillPickFn(parseInt(el.getAttribute('data-i'), 10) || 0); break;
      case 'drillSend': drillSendFn(); break;
      case 'drillReview': drillReviewFn(); break;
      case 'drillClose': drillCloseFn(); break;
      case 'drillRetry':
        if (drill.retry === 'review') drillReviewFn(); else drillOpenFn();
        break;
      case 'journalBetPick':
        journalBetId = el.getAttribute('data-id') || '';
        document.querySelectorAll('#journalBetPaths .bet-path').forEach(function(b){
          var onB = b.getAttribute('data-id') === journalBetId;
          b.classList.toggle('is-on', onB);
          b.setAttribute('aria-pressed', onB ? 'true' : 'false');
        });
        break;
      case 'ledgerReset':
        ledger.reset();
        renderLedger();
        break;

      case 'extraWho':
        var wPressed = el.getAttribute('aria-pressed') === 'true';
        if (el.getAttribute('data-who') === '只有我自己'){
          if (!wPressed){
            document.querySelectorAll('#extraWho .extra-chip').forEach(function(b){
              if (b !== el) b.setAttribute('aria-pressed', 'false');
            });
          }
        } else if (!wPressed){
          var soloChip = document.querySelector('#extraWho .extra-chip[data-who="只有我自己"]');
          if (soloChip) soloChip.setAttribute('aria-pressed', 'false');
        }
        el.setAttribute('aria-pressed', wPressed ? 'false' : 'true');
        break;

      case 'journalOpen': openJournal(); break;
      case 'closeJournal': closeJournal(); break;
      case 'journalSave': saveJournal(); break;
      case 'journalDue':
        journalDays = parseInt(el.getAttribute('data-days'), 10) || 30;
        markJournalDays();
        break;

      case 'dueMark':
        var dueId = el.getAttribute('data-id');
        var noteInput = document.querySelector('[data-due-note="' + dueId + '"]');
        journal.mark(dueId, el.getAttribute('data-outcome'), noteInput ? noteInput.value.trim() : '');
        renderDue();
        break;
      case 'dueSnooze':
        journal.snooze(el.getAttribute('data-id'), 14);
        renderDue();
        break;
      case 'journalDel':
        journal.remove(el.getAttribute('data-id'));
        renderDue();
        renderCloud();
        break;

      case 'triageToggle':
        var tsec = $(el.getAttribute('data-sec'));
        if (tsec){
          var topen = tsec.classList.toggle('is-open');
          el.textContent = topen ? '收起' : '展开看看';
          el.setAttribute('aria-expanded', topen ? 'true' : 'false');
        }
        break;

      /* ---------- 对弈模式 ---------- */
      case 'openChess': openChess(); break;
      case 'chessBack': chessBack(); break;
      case 'chessStart': chessStart(); break;
      case 'chessRestart': chessRestart(); break;
      case 'chessPick': chessPick(el.getAttribute('data-style')); break;
      case 'chessSend': chessSend(); break;
      case 'chessRetry': chessRetry(); break;
      case 'chessReview': chessReview(); break;
      case 'chessFinalBack': chessFinalBack(); break;
      case 'chessVerdictRetry': chessVerdictRetry(); break;
      case 'chessAnchorToggle':
        var caEl = $('chessAnchor');
        if (caEl){
          var opened = caEl.classList.toggle('is-open');
          var tg = $('chessAnchorToggle');
          if (tg) tg.textContent = opened ? '收起' : '展开';
        }
        break;

      case 'clearData': clearAllData(); break;
    }
  });

  /* 信号勾选：change 事件委托 */
  document.addEventListener('change', function(e){
    var el = e.target;
    if (el && el.classList && el.classList.contains('sig-item__cb')){
      var key = el.getAttribute('data-key');
      signalChecked[key] = el.checked;
      saveSignals();
      var label = el.closest('.sig-item');
      if (label) label.classList.toggle('is-checked', el.checked);
    }
  });

  document.addEventListener('input', function(e){
    if (e.target === promptInput){
      var pe = $('promptError'); if (pe && !pe.hidden) pe.hidden = true;
    }
    if (e.target === followupInput){
      followupInput.style.height = 'auto';
      followupInput.style.height = Math.min(e.target.scrollHeight, 120) + 'px';
    }
    if (e.target && e.target.id === 'chessInput'){
      chessAutoGrow(e.target);
    }
    if (e.target && e.target.id && e.target.id.indexOf('shop') === 0){
      var sOut = $('shopOut');
      if (sOut) sOut.innerHTML = viz.shopResult(readShopInputs());
    }
    if (e.target && e.target.classList && e.target.classList.contains('math-in')){
      var mk = e.target.getAttribute('data-key');
      if (mk && deepDig && deepDig.data && deepDig.data.math){
        deepDig.vals[mk] = e.target.value;
        var mo = $('mathOut');
        if (mo) mo.innerHTML = deep.mathOutHTML(deepDig.data.math, deepDig.vals);
      }
    }
    if (e.target && e.target.id === 'drillInput'){
      drill.draft = e.target.value;
      e.target.style.height = 'auto';
      e.target.style.height = Math.min(e.target.scrollHeight || 40, 110) + 'px';
    }
    if (e.target && e.target.id === 'journalBetP'){
      var bv = $('journalBetVal'); if (bv) bv.textContent = e.target.value + '%';
    }
    if (e.target && e.target.id === 'reasonInput'){
      reasonSt.text = e.target.value;
    }
    if (e.target && e.target.getAttribute && e.target.getAttribute('data-action') === 'sensSlide'){
      sensLevels[e.target.getAttribute('data-knob')] = parseInt(e.target.value, 10) || 0;
      recomputeSens();
    }
  });

  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape'){
      var tSheet = $('ticketSheet');
      var jSheet = $('journalSheet');
      var cSheet = $('cloudSheet');
      var aSheet = $('auditSheet');
      if (fabNav && fabNav.classList.contains('is-open')) closeNav();
      else if (tSheet && tSheet.classList.contains('is-open')) closeTicket();
      else if (jSheet && jSheet.classList.contains('is-open')) closeJournal();
      else if (cSheet && cSheet.classList.contains('is-open')) closeCloud();
      else if (aSheet && aSheet.classList.contains('is-open')){
        var aOv = document.querySelector('#auditOverlay');
        aSheet.classList.remove('is-open');
        if (aOv) aOv.classList.remove('is-open');
      }
      else if (sheet.classList.contains('is-open')) closeSettings();
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target === fabPill){
      e.preventDefault();
      openNav();
    }
    if (e.key === 'Enter' && e.target === followupInput && !e.shiftKey){
      e.preventDefault();
      sendFollowup();
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'chessInput' && !e.shiftKey){
      e.preventDefault();
      chessSend();
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'drillInput' && !e.shiftKey){
      e.preventDefault();
      drillSendFn();
    }
  });

  /* ============================================================
     对弈模式（象棋）：把同一个锚点问题当成一盘棋走一遍
     黑方 AI 只发问；白方用户按真实情况回答；
     每回合按 AI 判定给走通概率加/减，80% 破局、20% 将死、8 回合残局判定。
     ============================================================ */
  var CHESS_MAX = 8;
  var CHESS_WIN = 80;
  var CHESS_LOSE = 20;
  var chessFlashTimer = 0;

  function chessState(){
    return {
      question:'', picked:'', style:'', started:false, busy:false, over:false,
      result:'', reason:'', prob:50, round:0,
      moves:[], messages:[], history:[50], peak:50, low:50,
      lastDelta:null, lastIsOpening:false, err:null,
      bridge:null, reqId:0,
      verdict:null, verdictBusy:false, verdictBridge:null, verdictReq:0, review:false
    };
  }
  var chess = chessState();

  /* 三种「陪练」：不是难度，而是三种贴近生活的问法 */
  var CHESS_STYLES = [
    { id:'friend', mark:'友', name:'老友夜聊', tag:'温和',
      desc:'像认识你多年的老朋友，慢慢问你的生活、打算和难处。',
      fit:'想被听懂、把话说清楚' },
    { id:'ledger', mark:'账', name:'账房先生', tag:'务实',
      desc:'不聊情绪，只问数字、时间和退路，一笔一笔帮你算清。',
      fit:'想看清账、验证可行性' },
    { id:'sharp', mark:'锋', name:'冷面考官', tag:'尖锐',
      desc:'不听口号，专挑你回答里的空子，答虚一句就追问到底。',
      fit:'想被狠狠挑刺、逼出真话' }
  ];
  function chessStyle(id){
    for (var i = 0; i < CHESS_STYLES.length; i++){
      if (CHESS_STYLES[i].id === id) return CHESS_STYLES[i];
    }
    return null;
  }

  function chessAbortStreams(){
    if (chess && chess.bridge){ try { chess.bridge.abort(); } catch (e) {} }
    if (chess && chess.verdictBridge){ try { chess.verdictBridge.abort(); } catch (e) {} }
    clearTimeout(chessFlashTimer);
  }

  function chessResetAll(){
    chessAbortStreams();
    chess = chessState();
    var inp = $('chessInput'); if (inp){ inp.value = ''; inp.style.height = ''; inp.disabled = false; }
    var an = $('chessAnchor'); if (an) an.classList.remove('is-open');
    var tg = $('chessAnchorToggle'); if (tg) tg.textContent = '展开';
    var ev = $('chessEval'); if (ev) ev.classList.remove('is-up', 'is-down');
  }
  function resetChess(){ chessResetAll(); }

  function chessSystemPrompt(q, styleId){
    var style = chessStyle(styleId) || CHESS_STYLES[0];
    var styleLine;
    if (style.id === 'friend'){
      styleLine = '【本盘角色 · 老友夜聊】你像用户认识多年的老朋友，语气放松、带点关心，问题从生活细节聊起：最近在忙什么、家里人怎么想、你自己到底在犹豫哪一点。可以顺着他的话接一句，但别附和、别安慰、别说教；该追问的照追问。';
    } else if (style.id === 'ledger'){
      styleLine = '【本盘角色 · 账房先生】你像替人算账的账房先生，不聊情绪、不讲道理，只问能算清的东西：多少钱、几个月、每周几小时、截止到哪天、退路要花多少。问题短、干、直指数字和期限，不客套。';
    } else {
      styleLine = '【本盘角色 · 冷面考官】你像冷面考官，不听口号，专挑回答里的空处、前后矛盾和没验证过的想当然。语气冷、短、直接，问题永远指向最要命的那个缺口；不嘲讽、不辱骂。';
    }
    return [
      '你是「耐良」棋盘上的执黑棋手，陪用户把一个人生或决策问题当成一盘棋真正走一遍。你不出主意、不安慰、不替用户设想处境；你只负责发问，并看用户答得怎么样。',
      '',
      '【锚点问题】' + String(q || '').replace(/\s+/g, ' '),
      '',
      styleLine,
      '角色只改变你的问法和口气，不改变真实的评判尺度：不放水、不虚构、不假设用户没说过的事实。',
      '',
      '【对弈方式】',
      '1. 你是黑方，执黑发问；用户是白方，用自己真实生活里的情况来回答。每次只问一个问题，以一个问号结尾。',
      '2. 只问关于用户真实情况的问题：他实际做了什么、手上有多少、时间怎么排、和谁谈过、退路是什么、哪些还没验证。严禁虚构场景、假设性难题或替用户编造处境——不要写「如果三个月后客户拖款怎么办」「假如房东涨租」这种假设题，也绝不假设用户没说过的事实。',
      '3. 每个问题都要由锚点问题和用户已经给出的回答自然引出：先接住他刚说的，再问那个还没交代清楚、又直接决定这条路走不走得通的实事。已经问过、已经答过的不要重复问，可以往深一层，或换一块还没交代的地方问。',
      '4. 严格评判用户上一答，并据此给概率：具体、可验证、显示已经准备好或有退路的，判正分；空话、口号、回避、答非所问的，判负分；如实但暴露出明显缺口（没存款、没谈过、没试过）的，按缺口大小判负或小幅变化，不指责也不给安慰分。不要因为回答简短就扣分，要看他讲的是不是实情、具体到什么程度。',
      '5. delta 是这一答让「走通概率」变化的百分点，整数，范围 -16 到 +16：漂亮拆解 +10~+16；具体扎实、有准备 +4~+9；勉强及格 +1~+3；如实但露出缺口 -1~-8；空泛喊口号 -1~-5；回避或答非所问 -6~-10；明显不切实际或会把事情搞砸 -11~-16。不要每手都给极端分。',
      '6. 走通概率由系统记分，初始 50%：到 80% 破局成功，跌到 20% 将死失败，最多 8 个回合。你的评分要让概率变化与理由相称，不放水也不无理由碾压。',
      '7. 语气遵循【本盘角色】，但都克制、简短，不嘲讽、不鸡汤、不说教。',
      '',
      '【输出格式】只输出一个 JSON 对象，不要 Markdown 代码块，不要任何解释或前后缀。所有字段用简体中文：',
      '{"move":"这一问的招式名，2~6 个汉字，如 问底牌/探退路/问现金流/验真伪","read":"对用户上一答的点评，1~2 句：答得实不实、缺了什么；开局时为空字符串","label":"对用户上一答的定性，4 个字以内，如 扎实/空话/答到点上/回避；开局时为 开局","delta":0,"question":"你这一步要向用户提的一个问题，1~2 句、只问一件事、以问号结尾；只能问他的真实情况，不得虚构场景","why":"为什么现在必须问清这一个问题，1 句"}',
      '（字段名必须是 question；delta 填整数，开局时 delta 必须为 0。）'
    ].join('\n');
  }

  function chessParseJSON(raw){
    if (!raw) return null;
    var s = String(raw).trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try {
      var o = JSON.parse(s);
      if (o && typeof o === 'object' && !Array.isArray(o)) return o;
    } catch (e) {}
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a !== -1 && b > a){
      try {
        var o2 = JSON.parse(s.slice(a, b + 1));
        if (o2 && typeof o2 === 'object' && !Array.isArray(o2)) return o2;
      } catch (e2) {}
    }
    return null;
  }

  function chessText(v, max){
    if (v === undefined || v === null) return '';
    if (typeof v === 'object'){ try { v = JSON.stringify(v); } catch (e) { v = ''; } }
    var t = String(v).replace(/\r/g, '').trim();
    if (max && t.length > max) t = t.slice(0, max - 1) + '…';
    return t;
  }

  function chessFallbackMove(raw, isOpening){
    var txt = chessText(raw, 800);
    return {
      move:'未命名之招',
      read: isOpening ? '' : '这一答没能读出明确评判，概率暂不变。',
      label: isOpening ? '开局' : '未判定',
      delta: 0,
      challenge: txt || 'AI 这一手没有留下可读的问题，可以点「重试这一问」。',
      why:'',
      parsed:false
    };
  }

  function chessNormalize(obj, raw, isOpening){
    if (!obj) return chessFallbackMove(raw, isOpening);
    var delta = parseInt(obj.delta, 10);
    if (isNaN(delta)) delta = 0;
    if (isOpening) delta = 0;
    delta = Math.max(-16, Math.min(16, delta));
    var m = {
      move: chessText(obj.move, 14) || (isOpening ? '第一手' : '落子'),
      read: isOpening ? '' : chessText(obj.read, 420),
      label: isOpening ? '开局' : (chessText(obj.label, 12) || '已应'),
      delta: delta,
      challenge: chessText(obj.question || obj.challenge || obj.threat, 600),
      why: chessText(obj.why, 320),
      parsed:true
    };
    if (!m.challenge) return chessFallbackMove(raw, isOpening);
    return m;
  }

  function chessCheckEnd(){
    if (chess.prob >= CHESS_WIN){
      chess.over = true; chess.result = 'win'; chess.reason = '破局'; return;
    }
    if (chess.prob <= CHESS_LOSE){
      chess.over = true; chess.result = 'lose'; chess.reason = '将死'; return;
    }
    if (chess.round >= CHESS_MAX){
      chess.over = true;
      chess.reason = '残局判定';
      chess.result = chess.prob >= 60 ? 'win' : (chess.prob >= 40 ? 'draw' : 'lose');
    }
  }

  function chessAsk(isOpening){
    var cfg = loadConfig();
    chess.lastIsOpening = !!isOpening;
    if (!cfg.apiKey){
      chess.busy = false;
      chess.err = { title:'还没配置 AI，落不了子', lines:['到「设置」里填上 API Key 和模型，再回来接着下。'] };
      renderChess();
      return;
    }
    chess.busy = true;
    chess.err = null;
    var myReq = ++chess.reqId;
    renderChess();

    var acc = '';
    var bridge = new AIBridge();
    chess.bridge = bridge;
    bridge.stream({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      messages: chess.messages.slice(),
      onDelta: function(t){ acc += t; },
      onDone: function(){
        if (myReq !== chess.reqId) return;
        chess.bridge = null;
        chess.busy = false;
        chessOnReply(acc, isOpening);
      },
      onError: function(info){
        if (myReq !== chess.reqId) return;
        chess.bridge = null;
        chess.busy = false;
        if (info && info.type === 'abort') return;
        chess.err = info || { title:'AI 没有回应', lines:['稍等片刻，再重试这一问。'] };
        renderChess();
      }
    });
  }

  function chessAskVerdict(){
    if (!chess.over || chess.verdictBusy) return;
    if (chess.verdict && chess.verdict.state === 'loading') return;
    var cfg = loadConfig();
    if (!cfg.apiKey){
      chess.verdict = { state:'error', msg:'没有可用的 AI 配置，无法生成终局说明。' };
      renderChess();
      return;
    }
    chess.verdictBusy = true;
    chess.verdict = { state:'loading' };
    var myReq = ++chess.verdictReq;
    var msgs = chess.messages.slice();
    msgs.push({ role:'user', content: chessVerdictPrompt() });
    var acc = '';
    renderChess();

    var bridge = new AIBridge();
    chess.verdictBridge = bridge;
    bridge.stream({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      messages: msgs,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        if (myReq !== chess.verdictReq) return;
        chess.verdictBusy = false;
        chess.verdictBridge = null;
        var obj = chessParseJSON(String(acc || '').trim());
        if (obj && (obj.summary || obj.title || obj.advice)){
          chess.verdict = {
            state:'done',
            title: chessText(obj.title, 48),
            summary: chessText(obj.summary, 460),
            advice: chessText(obj.advice, 180)
          };
        } else {
          chess.verdict = { state:'error', msg:'终局说明没有生成出来，但棋局结果已定。' };
        }
        renderChess();
      },
      onError: function(info){
        if (myReq !== chess.verdictReq) return;
        chess.verdictBusy = false;
        chess.verdictBridge = null;
        if (info && info.type === 'abort') return;
        chess.verdict = { state:'error', msg:'终局说明没连上，但棋局结果已定。' };
        renderChess();
      }
    });
  }

  function chessVerdictPrompt(){
    var style = chessStyle(chess.style);
    var resWord = chess.result === 'win' ? '破局（用户赢）' : (chess.result === 'lose' ? '未走通（用户输）' : '悬而未决（平）');
    return [
      '这盘棋已经终局。系统判定：' + resWord + '；最终走通概率 ' + chess.prob + '%，共走了 ' + chess.round + ' 回合，最高 ' + chess.peak + '%，最低 ' + chess.low + '%。',
      '请你以本盘角色「' + (style ? style.name : '棋手') + '」的口吻，做最后的终局说明：这盘棋为什么是这个结果，关键在哪几答，用户哪几处答得实、哪几处答得虚。只基于用户在这盘棋里真实说过的内容，不编造、不假设。',
      '再给一条离开棋盘后最该马上去做或核实的动作，必须具体可执行。',
      '只输出一个 JSON 对象，不要 Markdown 代码块，不要前后缀：',
      '{"title":"一句话结论，8~18 字，点明这盘为什么走通或没走通","summary":"2~4 句整盘复盘，说清关键转折和答得虚实","advice":"离开棋盘后最该去做或核实的一件事，1 句"}'
    ].join('\n');
  }

  function chessOnReply(raw, isOpening){
    var rawTrim = String(raw || '').trim();
    var obj = chessParseJSON(rawTrim);
    var m = chessNormalize(obj, rawTrim, isOpening);

    chess.messages.push({ role:'assistant', content: rawTrim || '{}' });
    m.who = 'ai';
    m.n = chess.moves.length + 1;
    if (isOpening){ m.delta = 0; m.label = '开局'; m.read = ''; }

    if (!isOpening){
      var old = chess.prob;
      var np = Math.max(3, Math.min(97, old + m.delta));
      m.delta = np - old;
      chess.prob = np;
      chess.round += 1;
      chess.history.push(np);
      chess.peak = Math.max(chess.peak, np);
      chess.low = Math.min(chess.low, np);
      chess.lastDelta = m.delta;
    }

    chess.moves.push(m);
    chessCheckEnd();
    renderChess();
    if (!isOpening) chessFlashDelta(m.delta);
    if (chess.over && !chess.verdict && !chess.verdictBusy) chessAskVerdict();
    else requestAnimationFrame(chessScrollBottom);
  }

  function chessFlashDelta(delta){
    var ev = $('chessEval');
    if (!ev) return;
    ev.classList.remove('is-up', 'is-down');
    if (delta > 0) ev.classList.add('is-up');
    else if (delta < 0) ev.classList.add('is-down');
    clearTimeout(chessFlashTimer);
    chessFlashTimer = setTimeout(function(){
      var cur = $('chessEval'); if (cur) cur.classList.remove('is-up', 'is-down');
    }, 1700);
  }

  function chessAutoGrow(el){
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 112) + 'px';
  }

  function chessScrollBottom(){
    var feed = $('chessFeed');
    if (feed) feed.scrollTop = feed.scrollHeight;
  }

  function openChess(){
    if (!currentQuestion) return;
    if (chess.question && chess.question !== currentQuestion){
      chessResetAll();
    }
    if (!chess.question) chess.question = currentQuestion;
    showView('chess');
    if (typeof closeNav === 'function') closeNav();
    if (fabNav) fabNav.hidden = true;
    renderChess();
  }

  function chessBack(){
    showView('result');
    if (fabNav) fabNav.hidden = false;
    updateChessCta();
  }

  function chessPick(id){
    if (chess.started) return;
    if (!chessStyle(id)) return;
    chess.picked = id;
    renderChess();
  }

  function chessStart(){
    if (chess.busy) return;
    if (chess.started && !chess.over) return;
    var style = chessStyle(chess.picked || chess.style);
    if (!style){ renderChess(); return; }
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }

    chessAbortStreams();
    var q = chess.question || currentQuestion || '';
    chess = chessState();
    chess.question = q;
    chess.style = style.id;
    chess.picked = style.id;
    chess.started = true;
    chess.prob = 50;
    chess.round = 0;
    chess.peak = 50;
    chess.low = 50;
    chess.history = [50];
    chess.moves = [];
    chess.messages = [
      { role:'system', content: chessSystemPrompt(chess.question, style.id) },
      { role:'user', content:'我执白，已经把这个问题摆上棋盘。请先问我第一个问题：为了判断这条路能不能走通，我现在最该先交代清楚的一件事是什么？只问这一个问题，只输出 JSON。' }
    ];
    chess.err = null;
    chessAsk(true);
  }

  /* 「重开」：回到选对手的那一页，可以换一种问法再来 */
  function chessRestart(){
    var q = chess.question || currentQuestion || '';
    var keepPick = chess.style || chess.picked || '';
    chessAbortStreams();
    chess = chessState();
    chess.question = q;
    chess.picked = keepPick;
    var inp = $('chessInput'); if (inp){ inp.value = ''; inp.style.height = ''; inp.disabled = false; }
    var an = $('chessAnchor'); if (an) an.classList.remove('is-open');
    var tg = $('chessAnchorToggle'); if (tg) tg.textContent = '展开';
    var ev = $('chessEval'); if (ev) ev.classList.remove('is-up', 'is-down');
    renderChess();
  }

  function chessReview(){
    if (!chess.over) return;
    chess.review = true;
    renderChess();
  }
  function chessFinalBack(){
    chess.review = false;
    renderChess();
  }
  function chessVerdictRetry(){
    if (!chess.over || chess.verdictBusy) return;
    chess.verdict = null;
    chessAskVerdict();
  }

  function chessRetry(){
    if (chess.busy) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (!chess.messages.length){ chessStart(); return; }
    chessAsk(chess.lastIsOpening);
  }

  function chessSend(){
    if (chess.busy || chess.over || !chess.started) return;
    if (!chess.moves.length) return;
    var inp = $('chessInput');
    if (!inp) return;
    var text = inp.value.trim();
    if (!text){
      inp.classList.remove('is-shake');
      void inp.offsetWidth;
      inp.classList.add('is-shake');
      try { inp.focus(); } catch (e) {}
      return;
    }
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }

    var ply = chess.moves.length + 1;
    chess.moves.push({ who:'me', n:ply, text:text });
    chess.messages.push({
      role:'user',
      content:'[第 ' + (chess.round + 1) + ' 回合 · 当前走通概率 ' + chess.prob + '%]\n我的回答：' + text
    });
    inp.value = '';
    inp.style.height = '';
    chess.err = null;
    chessAsk(false);
  }

  function chessChooseHTML(){
    var hasKey = !!loadConfig().apiKey;
    var picked = chessStyle(chess.picked);
    var h = '<div class="chess-choose">';
    h += '<div class="chess-choose__eyebrow">开局之前 · 选一个对手</div>';
    h += '<h2 class="chess-choose__title">这盘棋，想让谁来问你？</h2>';
    h += '<p class="chess-choose__desc">同一个问题，三种问法。选一个你听得进去的，点确定再开局。</p>';
    h += '<div class="chess-pick-list" role="radiogroup" aria-label="选择对弈风格">';
    CHESS_STYLES.forEach(function(st){
      var on = !!(picked && picked.id === st.id);
      h += '<button type="button" class="chess-pick' + (on ? ' is-on' : '') + '" data-action="chessPick" data-style="' + st.id + '" role="radio" aria-checked="' + (on ? 'true' : 'false') + '">';
      h += '<span class="chess-pick__mark" aria-hidden="true">' + st.mark + '</span>';
      h += '<span class="chess-pick__body">';
      h += '<span class="chess-pick__top"><b>' + esc(st.name) + '</b><em>' + esc(st.tag) + '</em></span>';
      h += '<span class="chess-pick__desc">' + esc(st.desc) + '</span>';
      h += '<span class="chess-pick__fit">适合：' + esc(st.fit) + '</span>';
      h += '</span>';
      h += '<span class="chess-pick__radio" aria-hidden="true"></span>';
      h += '</button>';
    });
    h += '</div>';
    h += '<div class="chess-choose__foot">';
    if (picked){
      var goTxt = hasKey ? '确定，开始对弈' : '确定，去填 API Key';
      h += '<button type="button" class="btn btn--primary chess-choose__go" data-action="chessStart">' + goTxt + '</button>';
    } else {
      h += '<button type="button" class="btn btn--primary chess-choose__go" disabled>先选一种对手</button>';
    }
    h += '</div>';
    h += '<p class="chess-choose__note">规则：AI 一次只问一个关于你真实情况的问题，你据实回答；每答一题走通概率涨或跌，到 80% 破局，跌到 20% 将死，8 回合走完按残局判定。</p>';
    h += '</div>';
    return h;
  }

  function chessReviewBarHTML(){
    return '<div class="chess-review-bar"><span>正在回看这盘棋谱 · 终局说明已收起</span><button type="button" data-action="chessFinalBack">回到终局页</button></div>';
  }

  function chessErrHTML(err){
    var h = '<div class="chess-err">';
    h += '<div class="chess-err__tag">落子失败</div>';
    h += '<h3 class="chess-err__title">' + esc((err && err.title) || 'AI 没有回应') + '</h3>';
    var lines = (err && err.lines) || [];
    if (lines.length){
      h += '<ul class="chess-err__lines">';
      lines.forEach(function(x){ h += '<li>' + esc(x) + '</li>'; });
      h += '</ul>';
    }
    h += '<div class="chess-err__acts">';
    h += '<button type="button" class="btn btn--primary btn--sm" data-action="chessRetry">重试这一问</button>';
    h += '<button type="button" class="btn btn--ghost btn--sm" data-action="settings">去设置</button>';
    h += '</div></div>';
    return h;
  }

  function chessMoveHTML(m){
    if (m.who === 'me'){
      return '<div class="cmove cmove--me">' +
        '<div class="cmove__meta"><span class="cmove__who">白 · 你</span>' +
        '<span class="cmove__no">第 ' + m.n + ' 手</span></div>' +
        '<p class="cmove__say">' + esc(m.text) + '</p></div>';
    }
    var h = '<div class="cmove cmove--ai">';
    h += '<div class="cmove__meta"><span class="cmove__who">黑 · AI</span>' +
         '<span class="cmove__move">' + esc(m.move) + '</span>' +
         '<span class="cmove__no">第 ' + m.n + ' 手</span></div>';
    if (m.n > 1 && (m.read || m.label)){
      var cls = m.delta > 0 ? 'is-up' : (m.delta < 0 ? 'is-down' : 'is-zero');
      h += '<div class="cmove__review"><div class="cmove__review-head">' +
           '<span>你的回答 · <b>' + esc(m.label || '已答') + '</b></span>' +
           '<span class="cmove__delta ' + cls + '">' + (m.delta > 0 ? '+' : '') + m.delta + '</span></div>';
      if (m.read) h += '<p>' + esc(m.read) + '</p>';
      h += '</div>';
    }
    h += '<p class="cmove__threat">' + esc(m.challenge) + '</p>';
    if (m.why) h += '<p class="cmove__why"><span class="cmove__why-tag">为什么问这个</span>' + esc(m.why) + '</p>';
    h += '</div>';
    return h;
  }

  function chessTypingHTML(){
    var txt = chess.moves.length ? 'AI 正在看你的回答…' : 'AI 正在想第一个问题…';
    return '<div class="cmove cmove--typing"><span class="chess-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>' + txt + '</span></div>';
  }

  function chessFinalMeta(){
    var res = chess.result || 'draw';
    var tag, seal, title, desc;
    if (res === 'win'){
      seal = '胜';
      if (chess.reason === '残局判定'){
        tag = '终局 · 残局判定 · 胜';
        title = '八回合走完，局面归你';
        desc = '走通概率停在 ' + chess.prob + '%，八回合走完，局面仍在你这边。';
      } else {
        tag = '终局 · 破局 · 胜';
        title = '这条路，你走通了';
        desc = '走通概率到了 ' + chess.prob + '%。不是被说服的，是你自己一答一答走通的。';
      }
    } else if (res === 'lose'){
      seal = '负';
      if (chess.reason === '将死'){
        tag = '终局 · 将死 · 负';
        title = '这一路，被将住了';
        desc = '走通概率跌到 ' + chess.prob + '%。这不代表问题无解，只代表现在这些回答还撑不住这条路。';
      } else {
        tag = '终局 · 残局判定 · 负';
        title = '八回合走完，还没走通';
        desc = '走通概率停在 ' + chess.prob + '%。哪些地方还悬着，这盘已经替你看出来了。';
      }
    } else {
      seal = '和';
      tag = '终局 · 悬而未决';
      title = '棋走到这里，还没分出胜负';
      desc = '走通概率停在 ' + chess.prob + '%。有些问题一盘棋下不完——回现实里，去验证那几个还没答案的信号。';
    }
    return { res:res, tag:tag, seal:seal, title:title, desc:desc };
  }

  function chessFinalHTML(){
    var meta = chessFinalMeta();
    var style = chessStyle(chess.style);
    var v = chess.verdict || { state:'loading' };
    var title = (v.state === 'done' && v.title) ? v.title : meta.title;
    var h = '<div class="chess-final chess-final--' + meta.res + '">';
    h += '<div class="chess-final__card">';
    h += '<div class="chess-final__hero">';
    h += '<div class="chess-final__seal" aria-hidden="true">' + meta.seal + '</div>';
    h += '<div class="chess-final__tag">' + esc(meta.tag) + '</div>';
    h += '<h2 class="chess-final__title">' + esc(title) + '</h2>';
    h += '<p class="chess-final__sub">AI 执黑 · 你执白' + (style ? (' · 对手：' + esc(style.name)) : '') + '</p>';
    if (v.state === 'loading'){
      h += '<div class="chess-final__loading"><span class="chess-dots" aria-hidden="true"><i></i><i></i><i></i></span> AI 正在复盘整盘棋…</div>';
    } else if (v.state === 'error'){
      h += '<p class="chess-final__summary is-fallback">' + esc(meta.desc) + '</p>';
      h += '<button type="button" class="chess-final__retry" data-action="chessVerdictRetry">重试生成终局说明</button>';
    } else {
      if (v.summary) h += '<p class="chess-final__summary">' + esc(v.summary) + '</p>';
      else h += '<p class="chess-final__summary is-fallback">' + esc(meta.desc) + '</p>';
      if (v.advice){
        h += '<div class="chess-final__advice"><span>离开棋盘，先做这一件</span><p>' + esc(v.advice) + '</p></div>';
      }
    }
    h += '</div>';
    h += '<div class="chess-final__stats">';
    h += '<div class="chess-final__stat"><b>' + chess.prob + '%</b><span>最终概率</span></div>';
    h += '<div class="chess-final__stat"><b>' + chess.round + '</b><span>回合</span></div>';
    h += '<div class="chess-final__stat"><b>' + chess.peak + '%</b><span>最高</span></div>';
    h += '<div class="chess-final__stat"><b>' + chess.low + '%</b><span>最低</span></div>';
    h += '</div>';
    h += '<div class="chess-final__acts">';
    h += '<button type="button" class="btn btn--primary" data-action="chessRestart">换个对手，再来一盘</button>';
    h += '<div class="chess-final__acts-row">';
    h += '<button type="button" class="btn" data-action="chessReview">回看棋谱</button>';
    h += '<button type="button" class="btn" data-action="chessBack">回到报告</button>';
    h += '</div></div>';
    h += '</div>';
    h += '<p class="chess-final__note">输赢由 AI 逐答判定，走通概率是对弈推演值，不构成现实决策依据。</p>';
    h += '</div>';
    return h;
  }

  function renderChessEval(){
    var probEl = $('chessProb'), fill = $('chessProbFill'), roundEl = $('chessRound');
    var deltaEl = $('chessDelta');
    if (probEl) probEl.innerHTML = String(chess.prob) + '<small>%</small>';
    if (fill) fill.style.width = Math.max(2, chess.prob) + '%';
    if (deltaEl){
      if (chess.lastDelta === null || chess.lastDelta === undefined){
        deltaEl.hidden = true;
        deltaEl.textContent = '';
        deltaEl.className = 'chess-eval__delta';
      } else {
        var d = chess.lastDelta;
        deltaEl.hidden = false;
        deltaEl.textContent = (d > 0 ? '+' : '') + d;
        deltaEl.className = 'chess-eval__delta ' + (d > 0 ? 'is-up' : (d < 0 ? 'is-down' : 'is-zero'));
      }
    }
    if (roundEl){
      var label;
      if (!chess.started) label = '未开局';
      else if (chess.over) label = chess.round ? ('终局 · 共 ' + chess.round + ' 回合') : '终局';
      else if (chess.busy) label = chess.moves.length ? ('第 ' + (chess.round + 1) + ' 回合') : '开局';
      else if (chess.round === 0) label = '开局';
      else label = '第 ' + chess.round + ' / ' + CHESS_MAX + ' 回合';
      roundEl.textContent = label;
    }
  }

  function renderChessFeed(){
    var feed = $('chessFeed');
    if (!feed) return;
    var h = '';
    if (!chess.started && !chess.err && !chess.busy){
      h += chessChooseHTML();
    } else {
      if (chess.over && chess.review) h += chessReviewBarHTML();
      if (chess.err) h += chessErrHTML(chess.err);
      chess.moves.forEach(function(m){ h += chessMoveHTML(m); });
      if (chess.busy) h += chessTypingHTML();
    }
    feed.innerHTML = h;
  }

  function renderChessDock(){
    var dock = $('chessDock');
    if (!dock) return;
    var show = chess.started && chess.moves.length > 0 && !chess.over && !chess.err;
    if (chess.busy && chess.moves.length > 0) show = true;
    dock.hidden = !show;
    if (!show) return;
    var inp = $('chessInput'), btn = $('chessSend'), hint = $('chessHint');
    if (hint) hint.textContent = chess.busy ? 'AI 正在看你的回答…' : '按真实情况答，越具体越认账：数字、时间点、已经做过的事、退路。';
    if (inp){
      inp.disabled = !!chess.busy;
      inp.placeholder = chess.busy ? 'AI 正在读你的回答…' : '按你的真实情况回答这个问题…';
    }
    if (btn){
      btn.disabled = !!chess.busy;
      btn.textContent = chess.busy ? '判分中' : '回答';
    }
  }

  function renderChess(){
    var qEl = $('chessAnchorQ');
    if (qEl) qEl.textContent = chess.question || currentQuestion || '（还没有问题）';
    var tg = $('chessAnchorToggle');
    var qLen = (chess.question || currentQuestion || '').length;
    if (tg) tg.hidden = qLen <= 46;
    var tagEl = document.querySelector('.chess-anchor__tag');
    if (tagEl){
      var tagStyle = chessStyle(chess.style || chess.picked);
      tagEl.textContent = tagStyle ? ('对弈 · ' + tagStyle.name) : '对弈 · 锚点问题';
    }
    renderChessEval();
    var finalEl = $('chessFinal');
    var showFinal = !!(chess.started && chess.over && !chess.review);
    if (finalEl){
      finalEl.hidden = !showFinal;
      if (showFinal) finalEl.innerHTML = chessFinalHTML();
    }
    var restartBtn = $('chessRestartBtn');
    if (restartBtn) restartBtn.hidden = !chess.started;
    var feedEl = $('chessFeed');
    if (feedEl) feedEl.hidden = showFinal;
    renderChessFeed();
    renderChessDock();
    if (chess.started && !showFinal && !chess.review){
      requestAnimationFrame(chessScrollBottom);
    } else {
      if (feedEl) feedEl.scrollTop = 0;
      if (finalEl && showFinal) finalEl.scrollTop = 0;
    }
  }

  function updateChessCta(){
    var cta = $('chessCta');
    if (!cta) return;
    if (!lastResult){ cta.hidden = true; return; }
    cta.hidden = false;
    var st = cta.querySelector('.chess-cta__tx strong');
    var sm = cta.querySelector('.chess-cta__tx small');
    var playing = chess && chess.question === currentQuestion && chess.started;
    if (st && sm){
      if (playing){
        st.textContent = chess.over ? '再看这盘棋 · 已终局' : '继续这盘棋';
        sm.textContent = '已走 ' + chess.round + ' 回合 · 走通概率 ' + chess.prob + '%';
      } else {
        st.textContent = '把这盘推演，下一遍';
        sm.textContent = 'AI 执黑发问，你执白据实作答，看走通概率涨跌';
      }
    }
  }

  /* ---------- 初始化 ---------- */
  fillConfigForm();
  setMode(settingsMode, false);   // 默认方式来自设置，出厂默认本地内核
  setReportShell(null, null);
  initVoice();
  renderLedger();
  renderDue();
  renderRecent();
  initRecentSwipe();
  refreshHot(false);   // 加载缓存或联网获取热点话题
  scheduleHot();       // 每 30 分钟自动刷新
  $('dictSizeLabel').textContent = ((core.dictSize() || NLData.DICT_COUNT || 0) / 10000).toFixed(1) + ' 万+';
  prefetchDict();      // 空闲时把词典拉下来，首次推演不用等
})();
