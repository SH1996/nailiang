/* ===== scripts/ledger.js ===== */
/* ============================================================
   耐良 · 花费账本（token / 思考 token / 估算 RMB）
   - 流式响应的最后一个分片带 usage（已请求 stream_options.include_usage）
   - DeepSeek 按官网峰时价估：命中缓存 $0.006/M、未命中 $0.30/M、输出 $1.20/M
   - 非 DeepSeek 模型只记 token，不估钱（返回 cost=0 且 money=false）
   - 本次（页面会话）记在内存；累计写 localStorage
   ============================================================ */

function Ledger(){
  var KEY = 'nailiang_ledger_v1';
  var PRICE = { hit:0.006, miss:0.30, out:1.20, fx:7.1 };
  var session = blank();

  function blank(){ return { calls:0, in:0, out:0, reason:0, cost:0 }; }
  function load(){
    try {
      var o = JSON.parse(localStorage.getItem(KEY) || 'null');
      var b = blank();
      if (o && typeof o === 'object'){
        b.calls = Number(o.calls) || 0;
        b['in'] = Number(o['in']) || 0;
        b.out = Number(o.out) || 0;
        b.reason = Number(o.reason) || 0;
        b.cost = Number(o.cost) || 0;
      }
      return b;
    } catch (e){ return blank(); }
  }
  function save(o){
    try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e){}
  }
  function fire(){
    try { document.dispatchEvent(new CustomEvent('nl-ledger')); } catch (e){}
  }

  this.record = function(usage, model){
    if (!usage || typeof usage !== 'object') return null;
    var p = Number(usage.prompt_tokens) || 0;
    var c = Number(usage.completion_tokens) || 0;
    var detail = usage.completion_tokens_details || {};
    var reason = Number(detail.reasoning_tokens) || 0;
    var hit = Number(usage.prompt_cache_hit_tokens);
    var miss = Number(usage.prompt_cache_miss_tokens);
    if (!isFinite(hit)) hit = 0;
    if (!isFinite(miss)) miss = Math.max(0, p - hit);
    var deep = /deepseek/i.test(String(model || ''));
    var cost = deep ? ((hit * PRICE.hit + miss * PRICE.miss + c * PRICE.out) / 1000000 * PRICE.fx) : 0;

    session.calls++; session['in'] += p; session.out += c; session.reason += reason; session.cost += cost;
    var d = load();
    d.calls++; d['in'] += p; d.out += c; d.reason += reason; d.cost += cost;
    save(d);
    fire();
    return { tokens:p + c, reasoning:reason, cost:cost, deep:deep };
  };

  this.session = function(){ return session; };
  this.total = function(){ return load(); };

  this.reset = function(){
    try { localStorage.removeItem(KEY); } catch (e){}
    session = blank();
    fire();
  };

  this.money = function(cost){
    cost = Number(cost) || 0;
    if (cost <= 0) return '¥0';
    if (cost < 0.0005) return '<¥0.001';
    if (cost < 0.1) return '¥' + cost.toFixed(3);
    return '¥' + cost.toFixed(2);
  };
  this.tokens = function(n){
    n = Number(n) || 0;
    if (n >= 1000000) return (Math.round(n / 100000) / 10) + 'M';
    if (n >= 10000) return (Math.round(n / 1000) / 10) + '万';
    if (n >= 1000) return (Math.round(n / 100) / 10) + 'k';
    return String(Math.round(n));
  };
  this.line = function(){
    var s = session;
    if (!s.calls) return '本次还没花 token';
    var t = '本次 ' + s.calls + ' 次调用 · 约 ' + this.money(s.cost) + '（输入 ' + this.tokens(s['in']) + ' / 输出 ' + this.tokens(s.out);
    if (s.reason) t += '，其中思考 ' + this.tokens(s.reason);
    return t + '）';
  };
}

var NLLedger = new Ledger();
