/* ===== scripts/deep/18-dempster.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 18 层：Dempster-Shafer 证据理论  DempsterShafer
 * ----------------------------------------------------------------------------
 * 贝叶斯要求给每个假设精确先验，但决策时常常「连先验都不知道」。
 * D-S 证据理论用「信任函数 Bel」与「似然函数 Pl」表达不确定性区间：
 *   Bel(A) ≤ P(A) ≤ Pl(A)，Pl(A) = 1 - Bel(¬A)
 *   Bel 与 Pl 之间的宽度就是「无知」（ignorance），而非强行分配的概率。
 *
 *   1. 基本概率分配 BPA / mass 函数
 *   2. Dempster 组合规则：多条证据正交合成（含冲突系数 K）
 *   3. 信任函数 Bel、似然函数 Pl、信任区间
 *   4. 证据冲突检测（K 越大，证据越矛盾）
 *   5. 概率转换（pignistic 变换）：需要单点概率时用
 *   6. Yager / Murphy 组合规则（Dempster 在强冲突下的替代）
 *
 * 用在决策上：不同信息源（情绪、事实、经验）对"该不该做"给出证据，
 * D-S 组合它们并诚实保留「无知区间」，而不是假装确定。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function DempsterShafer(){
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }

  // 用位掩码表示焦元集合：{ 'A':0.4, 'AB':0.3, 'Θ':0.3 }
  // 这里用字符串键（排序后的集合名），并提供集合运算工具
  function SetOps(){}
  SetOps.key = function(arr){
    return arr.slice().sort().join('');
  };
  SetOps.union = function(a, b){
    var s = {};
    a.forEach(function(x){ s[x] = 1; }); b.forEach(function(x){ s[x] = 1; });
    return Object.keys(s);
  };
  SetOps.intersect = function(a, b){
    return a.filter(function(x){ return b.indexOf(x) >= 0; });
  };
  SetOps.isSubset = function(a, b){
    return a.every(function(x){ return b.indexOf(x) >= 0; });
  };
  SetOps.elements = function(key, universe){
    if (key === 'Θ' || key === 'theta' || key === '') return universe.slice();
    return key.split('').filter(function(c){ return universe.indexOf(c) >= 0; });
  };
  this.SetOps = SetOps;

  /** 规范化 BPA：确保 mass 和为 1 */
  this.normalize = function(m){
    var s = sum(Object.keys(m).map(function(k){ return m[k]; })) || 1;
    var out = {};
    Object.keys(m).forEach(function(k){ out[k] = m[k] / s; });
    return out;
  };

  /**
   * Dempster 组合规则：m12(A) = Σ_{B∩C=A} m1(B)m2(C) / (1-K)
   * K = Σ_{B∩C=∅} m1(B)m2(C) 是冲突系数。
   */
  this.combine = function(m1, m2, universe){
    var raw = {}, conflict = 0;
    Object.keys(m1).forEach(function(k1){
      Object.keys(m2).forEach(function(k2){
        var s1 = SetOps.elements(k1, universe), s2 = SetOps.elements(k2, universe);
        var inter = SetOps.intersect(s1, s2);
        var product = m1[k1] * m2[k2];
        if (inter.length === 0) conflict += product;
        else {
          var key = SetOps.key(inter);
          raw[key] = (raw[key] || 0) + product;
        }
      });
    });
    var norm = 1 - conflict;
    var out = {};
    if (norm < 1e-12){
      // 完全冲突：Dempster 失效，退化为均匀无知
      out['Θ'] = 1;
      return { mass: out, conflict: conflict, degenerate: true };
    }
    Object.keys(raw).forEach(function(k){ out[k] = raw[k] / norm; });
    return { mass: this.normalize(out), conflict: conflict, degenerate: false };
  };

  /** 信任函数 Bel(A) = Σ_{B⊆A} m(B) */
  this.belief = function(m, A, universe){
    var s = SetOps.elements(SetOps.key(A), universe);
    var bel = 0;
    Object.keys(m).forEach(function(k){
      var b = SetOps.elements(k, universe);
      if (SetOps.isSubset(b, s)) bel += m[k];
    });
    return bel;
  };

  /** 似然函数 Pl(A) = 1 - Bel(¬A) = Σ_{B∩A≠∅} m(B) */
  this.plausibility = function(m, A, universe){
    var s = SetOps.elements(SetOps.key(A), universe);
    var pl = 0;
    Object.keys(m).forEach(function(k){
      var b = SetOps.elements(k, universe);
      if (SetOps.intersect(b, s).length > 0) pl += m[k];
    });
    return pl;
  };

  /** 信任区间 [Bel, Pl] */
  this.interval = function(m, A, universe){
    var bel = this.belief(m, A, universe), pl = this.plausibility(m, A, universe);
    return { belief: bel, plausibility: pl, ignorance: pl - bel,
      note: 'P(A) 落在 [' + (bel*100).toFixed(0) + '%, ' + (pl*100).toFixed(0) + '%]，宽度 ' + ((pl-bel)*100).toFixed(0) + '% 是「无知」部分。' };
  };

  /** Pignistic 变换：把 mass 均分给焦元元素，得到单点概率 */
  this.pignistic = function(m, universe){
    var p = {};
    universe.forEach(function(x){ p[x] = 0; });
    Object.keys(m).forEach(function(k){
      var elems = SetOps.elements(k, universe);
      if (!elems.length) return;
      elems.forEach(function(e){ p[e] += m[k] / elems.length; });
    });
    return p;
  };

  /** Murphy 平均组合：强冲突下先平均 mass 再迭代组合（比 Dempster 稳健） */
  this.murphyCombine = function(masses, universe){
    var self = this;
    if (!masses.length) return {};
    // 先平均
    var avg = {};
    var keys = {};
    masses.forEach(function(m){ Object.keys(m).forEach(function(k){ keys[k] = 1; }); });
    Object.keys(keys).forEach(function(k){
      avg[k] = sum(masses.map(function(m){ return m[k] || 0; })) / masses.length;
    });
    // 平均 mass 迭代组合 (n-1) 次
    avg = this.normalize(avg);
    var combined = avg;
    for (var i = 1; i < masses.length; i++){
      combined = this.combine(combined, avg, universe).mass;
    }
    return combined;
  };

  /* ---------- 面向内核：多源证据合成 ---------- */
  this.fuseEvidence = function(analysis){
    var universe = ['推进', '观望', '放弃'];
    var f = (analysis && analysis.factors) || {};
    var emo = (analysis && analysis.emotion) || {};
    // 来源1：事实证据
    var mFact = { '推进': 0.45, '观望': 0.3, 'Θ': 0.25 };
    if ((f.infoWeight || 0) > 0){ mFact = { '观望': 0.5, '推进': 0.2, 'Θ': 0.3 }; }
    // 来源2：情绪证据
    var mEmo = emo.tone === 'negative'
      ? { '观望': 0.4, '放弃': 0.3, 'Θ': 0.3 }
      : { '推进': 0.45, '观望': 0.25, 'Θ': 0.3 };
    // 来源3：缓冲证据
    var mBuf = (f.buffer || 0) >= 0
      ? { '推进': 0.4, '观望': 0.3, 'Θ': 0.3 }
      : { '观望': 0.5, '放弃': 0.25, 'Θ': 0.25 };

    var c1 = this.combine(mFact, mEmo, universe);
    var c2 = this.combine(c1.mass, mBuf, universe);
    var probs = this.pignistic(c2.mass, universe);
    var intv = this.interval(c2.mass, ['推进'], universe);
    return {
      sources: [mFact, mEmo, mBuf],
      combinedMass: c2.mass,
      conflict: c2.conflict,
      pignistic: probs,
      interval: intv,
      narrative: 'D-S 证据理论合成了事实/情绪/缓冲三路证据（冲突系数 K=' + c2.conflict.toFixed(3) + '）。' +
        intv.note + ' 每条路都诚实保留了「不知道」的部分。' +
        (c2.conflict > 0.5 ? ' 注意：证据间冲突较高，说明不同信号指向矛盾，需要更多观察。' : '')
    };
  };

  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var D = new DempsterShafer();
    var U = ['A','B','C'];

    // 基本组合
    var m1 = { 'A':0.6, 'B':0.4 };
    var m2 = { 'A':0.5, 'B':0.5 };
    var c = D.combine(m1, m2, U);
    // A: 0.6*0.5/(1-K), K = 0.6*0.5+0.4*0.5=0.5; A=0.3/0.5=0.6, B=0.2/0.5=0.4
    chk('D-S 组合', Math.abs(c.mass['A'] - 0.6) < 1e-9 && Math.abs(c.mass['B'] - 0.4) < 1e-9, JSON.stringify(c.mass));
    chk('冲突系数', Math.abs(c.conflict - 0.5) < 1e-9, String(c.conflict));

    // 信任/似然区间
    var m = { 'A':0.4, 'AB':0.3, 'Θ':0.3 };
    var bel = D.belief(m, ['A'], ['A','B']);
    var pl = D.plausibility(m, ['A'], ['A','B']);
    chk('Bel(A)', Math.abs(bel - 0.4) < 1e-9, String(bel)); // 只有 {A}⊆{A}
    // Pl(A)=1：因为 {A}、{AB}、{Θ} 都与 A 相交（Θ 表示无知，与任何集合相交）
    chk('Pl(A)', Math.abs(pl - 1) < 1e-9, String(pl));
    chk('Bel≤Pl', bel <= pl);
    // D-S 核心性质：Bel(A)+Bel(¬A) ≤ 1（与贝叶斯 =1 不同，差值即无知）
    var belNotA = D.belief(m, ['B'], ['A','B']);
    chk('Bel(A)+Bel(¬A)≤1', bel + belNotA <= 1 + 1e-9 && bel + belNotA < 1, (bel+belNotA).toFixed(3));

    // Pignistic
    var p = D.pignistic(m, ['A','B']);
    // A: 0.4 + 0.3/2 + 0.3/2 = 0.7; B: 0.3/2+0.3/2=0.3
    chk('Pignistic 归一', Math.abs(p['A'] + p['B'] - 1) < 1e-9 && Math.abs(p['A'] - 0.7) < 1e-9, JSON.stringify(p));

    // 强冲突退化
    var cc = D.combine({ A:0.99 }, { B:0.99 }, U);
    chk('强冲突检测', cc.conflict > 0.9, String(cc.conflict));

    // Murphy
    var mur = D.murphyCombine([m1, m2, { A:0.7, B:0.3 }], U);
    chk('Murphy 组合', mur['A'] > mur['B'], JSON.stringify(mur));

    // 内核应用
    var app = D.fuseEvidence({ factors:{ infoWeight:1, buffer:-1 }, emotion:{ tone:'negative', intensity:0.7 } });
    chk('证据融合有结果', !!app.pignistic && !!app.narrative, JSON.stringify(app.pignistic));
    chk('证据区间', app.interval.belief <= app.interval.plausibility);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = DempsterShafer; }
