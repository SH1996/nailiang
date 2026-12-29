/* ===== scripts/audit.js ===== */
/* ============================================================
   audit.js · 内核体检
   把页面里所有带 selfTest() 的引擎找出来，逐个真跑一遍。
   这里不造假数据：数字全部来自真实执行结果。
   ============================================================ */
(function(root, doc){
  'use strict';

  var sheet = doc.getElementById('auditSheet');
  var overlay = doc.getElementById('auditOverlay');
  if (!sheet) return;

  var bodyEl = doc.getElementById('auditBody');
  var listEl = doc.getElementById('auditList');
  var elEngines = doc.getElementById('auditEngines');
  var elChecks = doc.getElementById('auditChecks');
  var elPassed = doc.getElementById('auditPassed');
  var elBar = doc.getElementById('auditBar');
  var elStatus = doc.getElementById('auditStatus');
  var elElapsed = doc.getElementById('auditElapsed');
  var metaEl = doc.getElementById('kernelMeta');

  /* 中文名：让面板读起来像一份目录，而不是一串驼峰 */
  var CN = {
    MathX:'数学底座', BayesNet:'贝叶斯网络', ProspectTheory:'前景理论', MCDA:'多准则决策',
    MarkovEngine:'马尔可夫链', CausalEngine:'因果推断', MCMCEngine:'蒙特卡洛采样',
    ArgumentAnalyzer:'论证结构', TemporalLogic:'时间推理', DecisionTreeEngine:'决策树',
    GameTheory:'博弈论', SystemDynamics:'系统动力学', SurvivalAnalysis:'生存分析',
    HiddenMarkovModel:'隐马尔可夫', ReinforcementLearning:'强化学习', FuzzyLogic:'模糊逻辑',
    DempsterShafer:'证据理论', GreySystem:'灰色预测', TimeSeries:'时间序列',
    OptimizationSuite:'最优化', GraphAnalysis:'图算法', StatisticsSuite:'统计推断',
    MLBasics:'机器学习基础', InformationTheory:'信息论', QueueingTheory:'排队论',
    InventoryOps:'库存运作', FinanceDecision:'财务决策', PortfolioTheory:'组合理论',
    TextAnalysis:'文本分析', SearchPlanning:'搜索与规划', CausalDiscovery:'因果发现',
    BayesOpt:'贝叶斯优化', Recommender:'推荐系统', TimeSeriesAdvanced:'时序进阶',
    MultiObjective:'多目标优化', RobustDecision:'稳健决策', NetworkDynamics:'网络动力学',
    Negotiation:'谈判', BiasDiagnosis:'偏差诊断', CaseReasoning:'案例推理',
    SensitivityAdvanced:'敏感性进阶', NumericalAnalysis:'数值分析', ProbGraphModels:'概率图模型',
    SequentialDecision:'序贯决策', TemporalCausality:'时序因果', ControlSystems:'控制系统',
    Scheduling:'资源排程', SimulationMC:'蒙特卡洛仿真', OptimizationLP:'线性规划',
    RiskReliability:'风险与可靠性', Communication:'沟通', BehaviorChange:'行为改变',
    StrategyAnalysis:'战略分析', PersonalFinance:'个人财务', LearningScience:'学习科学',
    ValuesTime:'价值与时间', Distributions:'概率分布', HypothesisTests:'假设检验',
    OperationsQuality:'运营质量', GrowthProject:'增长项目', SurvivalRecurrence:'复发与生存',
    Queueing:'排队进阶', CausalAdvanced:'因果进阶', SupplyChain:'供应链',
    Diffusion:'扩散模型', MarketDesign:'市场设计', AdaptiveControl:'自适应控制',
    TemporalNets:'时间网络', Uncertainty:'不确定性', Actuarial:'精算', Options:'期权',
    ComplexSystems:'复杂系统', OrgAttention:'组织注意力', Judgment:'判断校准',
    MarkovProcesses:'随机过程', InfoExperiment:'信息与实验', ArgumentText:'论证与文本',
    TimePlanning:'时间规划', RiskCommunication:'风险沟通', CausalGraph:'因果图'
  };

  /* 加载顺序：体检列表按它排，读起来才像一份栈目录，而不是一串乱序的键。
     这张表刻意手写——Object.keys(window) 的顺序是实现细节，靠不住。 */
  var ORDER = ['MathX','BayesNet','ProspectTheory','MCDA','MarkovEngine','CausalEngine',
    'MCMCEngine','ArgumentAnalyzer','DeepCore','TemporalLogic','DecisionTreeEngine','GameTheory',
    'SystemDynamics','SurvivalAnalysis','HiddenMarkovModel','ReinforcementLearning','FuzzyLogic',
    'DempsterShafer','GreySystem','TimeSeries','OptimizationSuite','GraphAnalysis','MetaCore',
    'StatisticsSuite','MLBasics','InformationTheory','QueueingTheory','InventoryOps',
    'FinanceDecision','PortfolioTheory','TextAnalysis','SearchPlanning','CausalDiscovery',
    'BayesOpt','Recommender','TimeSeriesAdvanced','MultiObjective','RobustDecision',
    'NetworkDynamics','Negotiation','BiasDiagnosis','CaseReasoning','SensitivityAdvanced',
    'NumericalAnalysis','ProbGraphModels','SequentialDecision','TemporalCausality',
    'ControlSystems','Scheduling','SimulationMC','OptimizationLP','RiskReliability',
    'Communication','BehaviorChange','StrategyAnalysis','PersonalFinance','LearningScience',
    'ValuesTime','Distributions','HypothesisTests','OperationsQuality','GrowthProject',
    'SurvivalRecurrence','Queueing','CausalAdvanced','SupplyChain','Diffusion','MarketDesign',
    'AdaptiveControl','TemporalNets','Uncertainty','Actuarial','Options','ComplexSystems',
    'OrgAttention','Judgment','MarkovProcesses','InfoExperiment','ArgumentText','TimePlanning',
    'RiskCommunication','CausalGraph'];

  var ORDER_IDX = (function(){ var m = {}, i; for (i = 0; i < ORDER.length; i++) if (!(ORDER[i] in m)) m[ORDER[i]] = i; return m; })();

  /* 聚合器不算叶子引擎，否则数字会重复计 */
  var AGGREGATORS = { DeepCore:1, MetaCore:1, NLShell:1, NLData:1, NLCore:1 };

  function makeTester(v){
    if (v && typeof v === 'object' && typeof v.selfTest === 'function'){
      return { call: function(){ return v.selfTest(); } };
    }
    /* 早期引擎是构造函数，但 selfTest 是挂在实例上的（this.selfTest = ...），
       不在 prototype 上。直接看原型会漏掉 01~25 这一整批。
       用源码探测而不是真的 new：new 一次 DeepCore 可能触发大量计算。 */
    if (typeof v === 'function'){
      if (v.prototype && typeof v.prototype.selfTest === 'function'){
        return { call: function(){ return new v().selfTest(); } };
      }
      var src = '';
      try { src = Function.prototype.toString.call(v); } catch (e){ src = ''; }
      if (src && src.indexOf('this.selfTest') >= 0){
        return { call: function(){ return new v().selfTest(); } };
      }
    }
    return null;
  }

  function discover(){
    var out = [], keys;
    try { keys = Object.keys(root); } catch (e){ return out; }
    for (var i = 0; i < keys.length; i++){
      var k = keys[i];
      if (AGGREGATORS[k]) continue;
      if (k === 'window' || k === 'self' || k === 'top' || k === 'parent' || k === 'frames') continue;
      var v;
      try { v = root[k]; } catch (e){ continue; }
      if (!v) continue;
      if (typeof v !== 'object' && typeof v !== 'function') continue;
      var t = makeTester(v);
      if (!t) continue;
      out.push({ key: k, label: CN[k] || k, call: t.call, order: (k in ORDER_IDX) ? ORDER_IDX[k] : 999 });
    }
    out.sort(function(a, b){ return a.order - b.order; });
    return out;
  }

  /* 深度内核（deep-kernels.js，单独文件）不再随首屏加载：只有真的点开
     「内核体检」或点「重新检测」时才按需拉取。引擎数量固定为 79 个叶子引擎，
     不用先加载整包再数。 */
  var DEEP_ENGINES = 79;
  if (metaEl) metaEl.textContent = DEEP_ENGINES + ' 个引擎 · 点开逐条检测';

  var deepState = 'idle';             // idle | loading | ready | error
  var deepWaiters = [];

  function deepReady(){
    return typeof root.DeepCore !== 'undefined' && typeof root.MathX !== 'undefined';
  }

  /* 按需加载深度内核；已加载则直接回调。并发调用会排在同一个加载任务后面。 */
  function withDeep(cb){
    if (deepState === 'ready' || deepReady()){ deepState = 'ready'; cb(true); return; }
    deepWaiters.push(cb);
    if (deepState === 'loading') return;
    deepState = 'loading';
    elStatus.textContent = '正在载入深度内核…';
    var s = doc.createElement('script');
    s.src = './deep-kernels.js?v=__BUILD__';
    s.async = true;
    var timer = 0;
    function settle(ok, msg){
      clearTimeout(timer);
      deepState = ok ? 'ready' : 'error';
      if (!ok){ s.onload = null; s.onerror = null; elStatus.textContent = msg; }
      var ws = deepWaiters; deepWaiters = [];
      for (var i = 0; i < ws.length; i++) ws[i](ok);
    }
    s.onload = function(){ settle(deepReady(), '深度内核加载不完整，点「重新检测」重试'); };
    s.onerror = function(){ settle(false, '深度内核加载失败，请检查网络后点「重新检测」'); };
    /* 弱网时 script 既不 load 也不 error：15 秒后明确报错，不让面板一直转圈 */
    timer = setTimeout(function(){ settle(false, '深度内核加载超时，请检查网络后点「重新检测」'); }, 15000);
    doc.body.appendChild(s);
  }

  var running = false;
  var rows = [];

  function resetRows(engines){
    listEl.innerHTML = '';
    rows = [];
    for (var i = 0; i < engines.length; i++){
      var row = doc.createElement('div');
      row.className = 'audit-row';
      var mark = doc.createElement('span');
      mark.className = 'audit-row__mark';
      mark.textContent = '·';
      var name = doc.createElement('span');
      name.className = 'audit-row__name';
      name.textContent = engines[i].label;
      var num = doc.createElement('span');
      num.className = 'audit-row__num';
      num.textContent = '—';
      row.appendChild(mark); row.appendChild(name); row.appendChild(num);
      listEl.appendChild(row);
      rows.push({ row: row, mark: mark, num: num });
    }
  }

  function open(){
    /* 从设置面板进来时先收起设置，避免两层面板叠在一起 */
    var setSheet = doc.getElementById('settingsSheet');
    var setOverlay = doc.getElementById('overlay');
    if (setSheet) setSheet.classList.remove('is-open');
    if (setOverlay) setOverlay.classList.remove('is-open');
    sheet.classList.add('is-open');
    if (overlay) overlay.classList.add('is-open');
    var first = sheet.querySelector('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])');
    if (first && first.focus){ try { first.focus({ preventScroll:true }); } catch (e) {} }
    /* 首次打开才拉深度内核；加载完再跑检测（已经检测过则不重复跑） */
    withDeep(function(ok){
      if (ok && !running && !listEl.childElementCount) run();
    });
  }
  function close(){
    sheet.classList.remove('is-open');
    if (overlay) overlay.classList.remove('is-open');
  }

  function run(){
    if (running) return;
    /* 还没加载深度内核（比如直接点了「重新检测」）：先加载，完成后再跑 */
    if (deepState !== 'ready' && !deepReady()){
      withDeep(function(ok){ if (ok) run(); });
      return;
    }
    var engines = discover();
    if (!engines.length){
      elStatus.textContent = '没有发现可检测的引擎';
      return;
    }
    running = true;
    resetRows(engines);

    var totalChecks = 0, totalPassed = 0, done = 0, bad = 0;
    var t0 = (root.performance && root.performance.now) ? root.performance.now() : Date.now();

    elEngines.textContent = String(engines.length);
    elChecks.textContent = '—';
    elPassed.textContent = '—';
    elBar.style.width = '0%';
    elElapsed.textContent = '—';

    function step(){
      if (done >= engines.length) return finish();

      var e = engines[done];
      var slot = rows[done];
      slot.mark.textContent = '…';
      elStatus.textContent = '正在检测 ' + e.label;

      /* 让状态文字先上屏，再跑同步的数学断言 */
      root.requestAnimationFrame(function(){
        setTimeout(function(){
          var r = null;
          try {
            r = e.call();
          } catch (err){
            r = { passed: 0, total: 0, allPass: false, error: (err && err.message) || String(err) };
          }
          var passed = r && typeof r.passed === 'number' ? r.passed : 0;
          var total = r && typeof r.total === 'number' ? r.total : 0;
          var ok = !!(r && r.allPass) && total > 0;

          totalChecks += total;
          totalPassed += passed;
          if (!ok){
            bad++;
            slot.mark.textContent = '✗';
            slot.mark.className = 'audit-row__mark bad';
            slot.row.title = r && r.error ? ('异常：' + r.error) : ('失败 ' + (total - passed) + ' 条');
          } else {
            slot.mark.textContent = '✓';
            slot.mark.className = 'audit-row__mark ok';
          }
          slot.num.textContent = passed + '/' + total;

          done++;
          var pct = Math.round(done / engines.length * 100);
          elBar.style.width = pct + '%';
          elStatus.textContent = '已检测 ' + done + ' / ' + engines.length + (bad ? (' · 失败 ' + bad) : '');
          elChecks.textContent = String(totalChecks);
          /* 不能用四舍五入：2669/2670 会显示成 100%，
             一个失败都没有的假象比失败本身更糟。 */
          var rate = totalChecks ? (totalPassed === totalChecks ? 100 : Math.floor(totalPassed / totalChecks * 1000) / 10) : 0;
          elPassed.textContent = rate + '%';
          elPassed.className = 'audit-stat__num' + (rate < 100 ? ' is-bad' : '');

          step();
        }, 0);
      });
    }

    function finish(){
      running = false;
      var t1 = (root.performance && root.performance.now) ? root.performance.now() : Date.now();
      var ms = Math.round(t1 - t0);
      elElapsed.textContent = (ms / 1000).toFixed(1) + ' 秒';
      elStatus.textContent = bad === 0
        ? ('全部通过 · ' + totalChecks + ' 条断言')
        : (bad + ' 个引擎未通过');
      elBar.style.width = '100%';
      if (metaEl){
        metaEl.textContent = engines.length + ' 个引擎 · ' + totalChecks + ' 条断言';
      }
      try {
        root.localStorage.setItem('nl_audit_summary', JSON.stringify({
          engines: engines.length, checks: totalChecks, passed: totalPassed, at: Date.now()
        }));
      } catch (e){}
    }

    step();
  }

  doc.addEventListener('click', function(e){
    var el = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    var a = el.getAttribute('data-action');
    if (a === 'audit'){ open(); }
    else if (a === 'auditClose'){ close(); }
    else if (a === 'auditRun'){ run(); }
  }, false);

  /* 下滑关闭：只认从面板顶部开始的小幅拖拽，避免和列表滚动打架 */
  (function(){
    var startY = null, dragging = false, dy = 0;
    var head = sheet.querySelector('.audit-head');
    if (!head) return;
    head.addEventListener('touchstart', function(e){
      if (e.touches.length !== 1) return;
      startY = e.touches[0].clientY;
      dragging = true;
      dy = 0;
    }, { passive: true });
    head.addEventListener('touchmove', function(e){
      if (!dragging) return;
      dy = e.touches[0].clientY - startY;
      if (dy > 0) sheet.style.transform = 'translateY(' + dy + 'px)';
    }, { passive: true });
    head.addEventListener('touchend', function(){
      if (!dragging) return;
      dragging = false;
      sheet.style.transform = '';
      if (dy > 70) close();
      startY = null;
    }, { passive: true });
  })();

  root.NLAudit = { run: run, open: open, close: close, discover: discover, withDeep: withDeep };
})(window, document);
