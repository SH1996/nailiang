/* ===== ui/02-config.js · 配置、主题与热点话题 ===== */
  function $(id){ return document.getElementById(id); }
  var views = { home:$('view-home'), transition:$('view-transition'), result:$('view-result') };
  var resultContent = $('resultContent'), placeholder = $('placeholder');
  var verdictCard = $('verdictCard');
  var reportTitle = $('reportTitle'), reportSub = $('reportSub');
  var statusDot = $('statusDot'), statusText = $('statusText');
  var stopBtn = $('stopBtn'), copyBtn = $('copyBtn'), topProgress = $('topProgress');
  var exportBtn = $('exportBtn');
  var fabNav = null, fabPill = null, fabNum = null, fabName = null, fabMenu = null, fabList = null, fabCatcher = null;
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
  var cfgVerify = $('cfgVerify');
  var cfgCounter = $('cfgCounter');

  /* ---------- 状态 ---------- */
  var mode = 'local';
  var lens = 'full';
  var fullText = '';
  var running = false;
  var follow = true;
  var currentExtras = [];     // 首页「补充三样」收集到的条目
  /* 全局总结里的「试算与补充」：自定义变量 / 补充说明 */
  var tuneNotes = '';
  var tuneVars = [];          // [{ name, value }]
  var tuneApplied = false;    // 这次结果是否按这些补充重推过
  var lifeCustomOpen = false; // 人生账本手动补充表单是否展开
  var lifeCustomEdit = '';    // 正在编辑的自定义账目 id
  var lifeCustomErr = '';
  /* 反例区块的联网搜索状态 */
  var loopSearch = { state:'idle', query:'', queries:[], plan:null, phase:'', items:[], error:'', q:'' };
  var scenTab = null;          // 三情景当前展开的那一格（null = 跟着中性情景走）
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
  var sensLevels = {};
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
    var cfg = { baseUrl:DEFAULT_BASE, apiKey:'', model:DEFAULT_MODEL, effort:'max', deepMax:false, verify:true, counter:true, theme:'ink', prefetch:false, mode:'local', ghToken:'', ghRepo:'SH1996/nailiang-history' };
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
          if (o.verify === false) cfg.verify = false;
          if (o.counter === false) cfg.counter = false;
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
        verify: !(cfgVerify && cfgVerify.checked === false),
        counter: !(cfgCounter && cfgCounter.checked === false),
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
    if (cfgVerify) cfgVerify.checked = c.verify !== false;
    if (cfgCounter) cfgCounter.checked = c.counter !== false;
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
  /* 联网生成当下热点争议话题；失败返回 null，由调用方降级到兜底。
     25 秒超时会真正 abort 请求，不留悬挂连接；DeepSeek 专有 tools 字段只发给 DeepSeek 接口。 */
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
        stream: false
      };
      if (/deepseek/i.test(String(cfg.model || '')) || /deepseek\.com/i.test(String(cfg.baseUrl || ''))){
        payload.tools = [{ type:'deepseek_web_search', name:'deepseek_web_search' }];
        /* 挑热点只是列一张清单，不需要思考：关掉思考省一笔，也快得多 */
        payload.thinking = { type:'disabled' };
        payload.temperature = 0.4;
      }
      var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = 0, done = false;
      function finish(v){
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(v || null);
      }
      timer = setTimeout(function(){
        if (ctl) { try { ctl.abort(); } catch (e) {} }
        finish(null);
      }, 25000);
      fetch(url, {
        method:'POST',
        headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + cfg.apiKey },
        body: JSON.stringify(payload),
        signal: ctl ? ctl.signal : undefined
      }).then(function(res){
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }).then(function(data){
        if (data && data.usage && window.NLLedger){ try { NLLedger.record(data.usage, cfg.model); } catch (e) {} }
        var content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (typeof content !== 'string') return finish(null);
        var m = content.match(/\[[\s\S]*\]/);
        if (!m) return finish(null);
        var arr = JSON.parse(m[0]);
        if (!Array.isArray(arr)) return finish(null);
        var out = [];
        arr.forEach(function(x){
          if (x && typeof x.q === 'string' && x.q.trim()){
            out.push({ tag: String(x.tag || '热点').trim().slice(0, 12), q: x.q.trim().slice(0, 160) });
          }
        });
        finish(out.length >= 3 ? out.slice(0, 14) : null);
      }).catch(function(){ finish(null); });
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
