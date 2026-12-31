/* ===== ui/01-core.js · 核心状态、实例、词典与 DOM ===== */
  var STORE_KEY = 'nailiang_settings_v1';
  var SIG_KEY = 'nailiang_signals_v1';
  var HISTORY_KEY = 'nailiang_recent_v1';
  var DEFAULT_BASE = 'https://api.deepseek.com/v1';
  var DEFAULT_MODEL = 'deepseek-flash';

  /* 省钱档：全局选「最大」时，除第 1 步定结论外，支撑步骤（走一遍 / 补底细 / 报告 / 追问 /
     复核 / 第二遍互证）默认按「高」思考——它们只吐结构化结果或短文，high 够用，思考 token 却少一半。
     想要全部打满，打开设置里的「挑毛病 / 专家会诊也用最大思考强度」（cfg.deepMax）；选 high / off 时按所选走。 */
  function supportEffort(cfg){
    var e = (cfg && cfg.effort) || 'max';
    if (e === 'max' && !(cfg && cfg.deepMax)) return 'high';
    return e;
  }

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
  /* ---------- 人生大账词库：同样单独文件、空闲预取 ----------
     1,667 个账目约 230KB（gzip 约 70KB），首屏不内联；点「开始推演」时若还没到，就在过渡页等它一下，
     数据到了注入 NLLife 并重建索引。加载失败也不拦推演，只是这次没有人生账本。 */
  var lifeState = 'idle';          // idle | loading | ready | error
  var lifeWaiters = [];
  function lifeReady(){ return typeof NLLife !== 'undefined' && NLLife.size() > 0; }
  function ensureLife(cb){
    if (lifeReady()){ lifeState = 'ready'; cb(true); return; }
    lifeWaiters.push(cb);
    if (lifeState === 'loading') return;
    lifeState = 'loading';
    var s = document.createElement('script');
    s.src = './life.js?v=__BUILD__';
    s.async = true;
    s.onload = function(){
      var ok = false;
      try {
        if (window.NLData && NLData.LIFE_RAW && typeof NLLife !== 'undefined') ok = NLLife.hydrate(NLData.LIFE_RAW) > 0;
      } catch (e){}
      lifeState = ok ? 'ready' : 'error';
      var ws = lifeWaiters; lifeWaiters = [];
      for (var i = 0; i < ws.length; i++) ws[i](ok);
    };
    s.onerror = function(){
      lifeState = 'error';
      var ws = lifeWaiters; lifeWaiters = [];
      for (var i = 0; i < ws.length; i++) ws[i](false);
    };
    document.body.appendChild(s);
  }
  function prefetchLife(){
    if (lifeState !== 'idle') return;
    var run = function(){ ensureLife(function(){}); };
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
