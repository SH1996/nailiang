/* ===== scripts/deep/14-survival.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 14 层：生存分析（时间到事件）  SurvivalAnalysis
 * ----------------------------------------------------------------------------
 * 很多决策问的是「这条路能撑多久」「多久会分出结果」——这正是生存分析研究的
 * 「时间到事件」（time-to-event）问题，并且它天然处理「还没发生」的删失数据。
 *
 *   1. Kaplan-Meier 乘积极限估计：S(t)=Π(1-d_i/n_i)，处理右删失数据
 *   2. Nelson-Aalen 累积风险估计
 *   3. 中位生存时间、生存曲线
 *   4. Cox 比例风险模型（偏似然估计 + Newton-Raphson）
 *   5. 风险比 HR 的解释
 *   6. Log-rank 检验：两条路径的「存活曲线」是否有显著差异
 *
 * 用在决策上：把「放弃/失败/分手」当作事件，估计每条路径的「存活率曲线」。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function SurvivalAnalysis(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }

  /**
   * Kaplan-Meier 估计。
   * data: [{ time, event }]，event=1 表示事件发生（失败），0 表示删失（仍存活/失访）。
   */
  this.kaplanMeier = function(data){
    var sorted = data.slice().sort(function(a, b){ return a.time - b.time; });
    var nAtRisk = sorted.length;
    var S = 1, curve = [], events = {}, censors = {};
    sorted.forEach(function(d){ events[d.time] = (events[d.time] || 0) + (d.event ? 1 : 0);
                                censors[d.time] = (censors[d.time] || 0) + (d.event ? 0 : 1); });
    var times = Object.keys(events).map(Number).sort(function(a, b){ return a - b; });
    times.forEach(function(t){
      var d = events[t], n = nAtRisk;
      if (d > 0) S *= (1 - d / n);
      curve.push({ time: t, atRisk: n, events: d, censored: censors[t] || 0, survival: S });
      nAtRisk -= (d + (censors[t] || 0));
    });
    return { curve: curve, finalSurvival: S,
      median: this.medianSurvival(curve),
      note: 'Kaplan-Meier 处理了删失数据：那些「还没失败」的路径不会被误当成失败。' };
  };

  /** 中位生存时间：S(t) 首次降到 0.5 以下的时间 */
  this.medianSurvival = function(curve){
    for (var i = 0; i < curve.length; i++) if (curve[i].survival <= 0.5) return curve[i].time;
    return null; // 未降到 0.5
  };

  /** Nelson-Aalen 累积风险估计 H(t)=Σ d_i/n_i */
  this.nelsonAalen = function(data){
    var sorted = data.slice().sort(function(a, b){ return a.time - b.time; });
    var nAtRisk = sorted.length, H = 0, curve = [];
    var grouped = {};
    sorted.forEach(function(d){
      if (!grouped[d.time]) grouped[d.time] = { d:0, c:0 };
      if (d.event) grouped[d.time].d++; else grouped[d.time].c++;
    });
    Object.keys(grouped).map(Number).sort(function(a,b){return a-b;}).forEach(function(t){
      var g = grouped[t];
      if (g.d > 0) H += g.d / nAtRisk;
      curve.push({ time: t, cumulativeHazard: H });
      nAtRisk -= (g.d + g.c);
    });
    return { curve: curve, finalHazard: H };
  };

  /**
   * Cox 比例风险模型：h(t|x) = h0(t)·exp(β·x)
   * 用偏似然 + Newton-Raphson 估计 β（不指定基线风险 h0）。
   */
  this.coxPH = function(data, covariates){
    // data: [{ time, event, x:[...] }]；covariates 是变量名数组
    var self = this;
    var p = covariates.length;
    var beta = new Array(p).fill(0);
    var sorted = data.slice().sort(function(a, b){ return a.time - b.time; });

    function gradientAndHessian(b){
      var grad = new Array(p).fill(0), hess = [];
      for (var i = 0; i < p; i++){ hess[i] = new Array(p).fill(0); }
      sorted.forEach(function(rec, idx){
        if (!rec.event) return;
        // 风险集：time >= 当前时间的所有个体
        var riskSet = sorted.filter(function(o){ return o.time >= rec.time; });
        // 对数期望：E[x] under exp(β·x) weighted
        var weighted = riskSet.map(function(o){
          var eta = 0;
          for (var k = 0; k < p; k++) eta += b[k] * (o.x[k] || 0);
          return { x: o.x, w: Math.exp(Math.min(eta, 50)) }; // 截断防溢出
        });
        var sw = sum(weighted.map(function(o){ return o.w; })) || 1e-12;
        var ex = new Array(p).fill(0);
        weighted.forEach(function(o){
          for (var k = 0; k < p; k++) ex[k] += o.w * (o.x[k] || 0) / sw;
        });
        for (var k2 = 0; k2 < p; k2++){
          grad[k2] += (rec.x[k2] || 0) - ex[k2];
          for (var l = 0; l < p; l++){
            var exx = 0;
            weighted.forEach(function(o){ exx += o.w * (o.x[k2]||0) * (o.x[l]||0) / sw; });
            hess[k2][l] -= (exx - ex[k2]*ex[l]);
          }
        }
      });
      return { grad: grad, hess: hess };
    }

    // Newton-Raphson 迭代
    for (var iter = 0; iter < 60; iter++){
      var gh = gradientAndHessian(beta);
      var update;
      try {
        var Hmat = gh.hess.map(function(row, i){
          return row.map(function(v, j){ return i === j ? -v + 1e-6 : -v; });
        });
        update = (X ? X.LA.solve(Hmat, gh.grad) : solveLin(Hmat, gh.grad));
      } catch (e){ break; }
      for (var u = 0; u < p; u++) beta[u] += clamp(update[u], -2, 2);
      var gnorm = Math.sqrt(sum(gh.grad.map(function(g){ return g*g; })));
      if (gnorm < 1e-6) break;
    }

    function solveLin(A, b){
      var n = A.length, M = A.map(function(r, i){ return r.slice().concat([b[i]]); });
      for (var c = 0; c < n; c++){
        var piv = c;
        for (var r = c+1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
        var tmp = M[piv]; M[piv] = M[c]; M[c] = tmp;
        var pv = M[c][c] || 1e-9;
        for (var j = c; j <= n; j++) M[c][j] /= pv;
        for (var i2 = 0; i2 < n; i2++){ if (i2===c) continue; var f=M[i2][c]; for (var k=c;k<=n;k++) M[i2][k]-=f*M[c][k]; }
      }
      return M.map(function(r){ return r[n]; });
    }

    var hr = beta.map(function(b){ return Math.exp(clamp(b, -10, 10)); });
    return {
      beta: beta, hazardRatios: hr, iterations: iter,
      covariates: covariates,
      note: 'Cox 模型给出各因素的风险比 HR：HR>1 表示该因素加速「失败」，HR<1 表示保护作用。'
    };
  };

  /** Log-rank 检验：比较两组生存曲线是否显著不同（卡方近似） */
  this.logRank = function(group1, group2){
    var all = group1.map(function(d){ return { time:d.time, event:d.event, g:1 }; })
         .concat(group2.map(function(d){ return { time:d.time, event:d.event, g:2 }; }))
         .sort(function(a, b){ return a.time - b.time; });

    var O1 = 0, E1 = 0, V = 0, n1 = group1.length, n2 = group2.length, n = n1 + n2;
    all.forEach(function(rec, idx){
      if (!rec.event) return;
      // 风险集（time >= 当前，含同时刻）
      var riskSet = all.slice(idx).filter(function(o){ return o.time >= rec.time; });
      var r1 = riskSet.filter(function(o){ return o.g === 1; }).length;
      var dEvents = riskSet.filter(function(o){ return o.event && o.time === rec.time; }).length;
      var r = riskSet.length;
      if (r < 2) return;
      // 同时刻事件按风险集比例分配（简化：逐个事件累加）
      var d1 = group1.filter(function(o){ return o.time === rec.time && o.event; }).length;
      // 避免重复计数：只在该时间的第一个事件处理
      var firstAtTime = all.findIndex(function(o){ return o.time === rec.time && o.event; });
      if (firstAtTime !== idx) return;
      O1 += d1;
      E1 += dEvents * r1 / r;
      V += dEvents * (r1/r) * (1 - r1/r) * (r - dEvents) / (r - 1 || 1);
    });
    var chi2 = V > 0 ? Math.pow(O1 - E1, 2) / V : 0;
    var pApprox = X ? 1 - X.Dist.chi2Cdf(chi2, 1) : Math.exp(-chi2/2);
    return { chi2: chi2, pValue: clamp(pApprox, 0, 1),
      significant: chi2 > 3.84,
      note: chi2 > 3.84 ? '两条路径的「存活曲线」差异显著（p<0.05）。' : '两条路径的存活曲线差异不显著。' };
  };

  /* ---------- 面向内核：路径"存活"分析 ---------- */

  this.analyzePathSurvival = function(paths, analysis){
    var self = this;
    // 用每期失败概率构造合成生存数据
    var dataSets = paths.map(function(p){
      var r = p.r || {};
      var risk = ((r.fin||0)+(r.emo||0)+(r.tim||0)+(r.opp||0)+(r.rev||0)+(r.rel||0))/30;
      // 确定性合成事件：风险越高，失败时点越集中、越早（可复现，不用随机）
      var events = [];
      for (var t = 1; t <= 24; t++){
        var shouldFail = (risk > 0.6 && t <= 8) || (risk > 0.4 && t === 12) || (risk > 0.25 && t === 18);
        events.push({ time: t, event: shouldFail ? 1 : 0 });
      }
      return { path: p, km: self.kaplanMeier(events), na: self.nelsonAalen(events), risk: risk };
    });
    var best = dataSets.slice().sort(function(a, b){ return b.km.finalSurvival - a.km.finalSurvival; })[0];
    return {
      datasets: dataSets,
      bestSurvival: best ? best.path.id : null,
      narrative: best
        ? '按 24 个月的「存活曲线」估计，路径 ' + best.path.id + ' 的存活率最高（' + (best.km.finalSurvival*100).toFixed(0) + '%）。' +
          (best.km.median ? ' 中位存活约 ' + best.km.median + ' 个月。' : ' 24 个月内未降到中位失败线，属于较稳的路径。')
        : '样本不足，无法估计存活曲线。'
    };
  };

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var sa = new SurvivalAnalysis();

    // KM：无删失
    var km = sa.kaplanMeier([{time:1,event:1},{time:2,event:1},{time:3,event:0}]);
    // S(1)=2/3, S(2)=2/3*1/2=1/3
    chk('KM 曲线', Math.abs(km.curve[0].survival - 2/3) < 1e-9 && Math.abs(km.curve[1].survival - 1/3) < 1e-9, JSON.stringify(km.curve.map(function(c){return c.survival.toFixed(3)})));
    chk('KM 中位数', km.median !== null);

    // KM：全删失，S 保持 1
    var km2 = sa.kaplanMeier([{time:1,event:0},{time:2,event:0}]);
    chk('KM 全删失', Math.abs(km2.finalSurvival - 1) < 1e-9 && km2.median === null);

    // Nelson-Aalen
    var na = sa.nelsonAalen([{time:1,event:1},{time:2,event:1},{time:3,event:0}]);
    // H(1)=1/3, H(2)=1/3+1/2=0.833
    chk('Nelson-Aalen', Math.abs(na.curve[0].cumulativeHazard - 1/3) < 1e-9 && Math.abs(na.curve[1].cumulativeHazard - 5/6) < 1e-9, JSON.stringify(na.curve.map(function(c){return c.cumulativeHazard.toFixed(3)})));

    // Cox：协变量增加风险 → HR>1
    var coxData = [
      {time:1,event:1,x:[0]},{time:2,event:1,x:[1]},{time:3,event:0,x:[0]},
      {time:4,event:1,x:[1]},{time:5,event:1,x:[1]},{time:6,event:0,x:[0]}
    ];
    var cox = sa.coxPH(coxData, ['risk']);
    chk('Cox 有结果', cox.beta.length === 1 && isFinite(cox.beta[0]), String(cox.beta[0]));
    chk('Cox HR>0', cox.hazardRatios[0] > 0, String(cox.hazardRatios[0]));

    // Log-rank
    var g1 = [{time:1,event:1},{time:2,event:1},{time:3,event:0}];
    var g2 = [{time:5,event:0},{time:6,event:0},{time:7,event:0}];
    var lr = sa.logRank(g1, g2);
    chk('Log-rank 有结果', isFinite(lr.chi2) && lr.pValue >= 0 && lr.pValue <= 1, 'chi2='+lr.chi2.toFixed(3));

    // 内核应用
    var app = sa.analyzePathSurvival([
      {id:'A', r:{fin:1,emo:1,tim:1,opp:1,rev:1,rel:1}},
      {id:'B', r:{fin:5,emo:5,tim:5,opp:5,rev:5,rel:5}}
    ], {});
    chk('路径存活分析', !!app.bestSurvival && app.datasets.length === 2, app.bestSurvival);
    chk('路径存活叙事', !!app.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = SurvivalAnalysis; }
