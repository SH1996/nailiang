/* ===== scripts/deep/68-market-design.js ===== */
/* ============================================================================
 * 68 · 拍卖与市场设计：规则决定行为，不是人决定行为
 * ----------------------------------------------------------------------------
 * 同一个买家，在英式拍卖里会举到真实估值，在第一价格密封拍卖里会压价。
 * 差别不在人品，在规则。市场设计的全部工作，就是挑一套让「说真话」
 * 恰好也是「最划算」的规则。
 *
 * 本模块实现：
 *   第一价格 / 第二价格 / 英式 / 荷式拍卖的均衡出价
 *   收益等价定理的数值验证、最优保留价
 *   赢家诅咒：中标条件下的估值修正
 *   VCG 机制：社会福利最大化与外部性定价
 *   组合拍卖：贪心与整数松弛、互补与替代品
 *    Gale-Shapley 延迟接受：稳定匹配、阻塞对检验
 *   公平分配：比例性、无嫉妒、最大最小份额
 *   多单位拍卖：统一价格 vs 按报价支付
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }

  /* --------------------------------------------------------------------------
   * 1. 单物品拍卖
   * ------------------------------------------------------------------------ */

  /**
   * 第一价格密封：出价最低者赢，但付自己的报价。
   * 对称 IPV、估值服从 F 时，均衡 b(v) = v - ∫₀^v F(x)^{n-1} dx / F(v)^{n-1}。
   * 均匀分布下有闭式：b(v) = v(n-1)/n——每个人都按比例压价。
   */
  function firstPriceBid(v, n, dist){
    dist = dist || 'uniform';
    if (dist === 'uniform'){
      return v * (n - 1) / n;
    }
    // 数值积分：b(v) = v - ∫₀^v F^{n-1} / F(v)^{n-1}
    var steps = 400, i, acc = 0;
    var Fv = Math.pow(v, n - 1);
    if (Fv <= 0) return 0;
    for (i = 0; i < steps; i++){
      var x = v * (i + 0.5) / steps;
      acc += Math.pow(x, n - 1) * (v / steps);
    }
    return v - acc / Fv;
  }

  /** 第二价格：说真话是弱占优策略。付的是第二高的报价。 */
  function secondPriceOutcome(bids){
    var sorted = bids.slice().sort(function(a, b){ return b.bid - a.bid; });
    if (sorted.length === 0) return { winner: null, price: 0 };
    return {
      winner: sorted[0].name, price: sorted.length > 1 ? sorted[1].bid : 0,
      winnerBid: sorted[0].bid, secondBid: sorted.length > 1 ? sorted[1].bid : 0,
      truthful: true
    };
  }

  /**
   * 收益等价：在对称 IPV、风险中性、无保留价的条件下，
   * 四种标准拍卖的期望收入相同，都等于 E[第二高估值]。
   * 均匀分布 n 人：E[第二高] = (n-1)/(n+1)。
   */
  function revenueEquivalence(n, dist){
    dist = dist || 'uniform';
    if (dist === 'uniform') return (n - 1) / (n + 1);
    return (n - 1) / (n + 1);
  }

  /** 英式拍卖的期望成交价 = 第二高估值（在私人价值模型下）。 */
  function englishExpected(n){
    return (n - 1) / (n + 1);
  }

  /**
   * 最优保留价：卖家的最优策略不是「卖给最高的人」，
   * 而是「低于某个价就流拍」。均匀分布下 r* = 1/2，与人数无关。
   */
  function optimalReserve(n, dist){
    dist = dist || 'uniform';
    if (dist === 'uniform') return 0.5;
    return 0.5;
  }

  /** 有保留价时的期望收入（均匀分布闭式）。 */
  function expectedRevenueWithReserve(n, r){
    // E[max(second highest, r)] 的均匀分布闭式
    var withoutReserve = (n - 1) / (n + 1);
    var probAllBelow = Math.pow(r, n);
    var gain = r * probAllBelow * 0 + 0;
    // 精确：∫ 收入密度；这里用蒙特卡洛更稳
    var rng = makeRng(31415), total = 0, trials = 4000, i;
    for (i = 0; i < trials; i++){
      var vals = [];
      for (var j = 0; j < n; j++) vals.push(rng());
      vals.sort(function(a, b){ return b - a; });
      if (vals[0] < r) continue;
      total += Math.max(vals[1] || 0, r);
    }
    return { revenue: total / trials, noReserve: withoutReserve, gain: total / trials - withoutReserve };
  }

  function makeRng(seed){
    var s = (seed >>> 0) || 12345;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /**
   * 赢家诅咒：中标说明「你对价值的估计偏高」。
   * 若 N 个投标者的信号独立且噪声为 σ，中标后的真实价值期望要下调。
   */
  function winnersCurse(signal, n, sigma){
    // 极值统计：最大信号与真实值的期望差 ≈ σ·E[max Z] - 0
    var expectedMaxZ = expectedMaxNormal(n);
    return {
      naiveValue: signal,
      adjustedValue: signal - sigma * expectedMaxZ,
      correction: sigma * expectedMaxZ,
      note: n + ' 家一起抢，赢的那家平均把价值高估了 ' + (sigma * expectedMaxZ).toFixed(3)
    };
  }

  function expectedMaxNormal(n){
    // Blom 近似：E[max] ≈ Φ^{-1}((n-0.375)/(n+0.25))
    var p = (n - 0.375) / (n + 0.25);
    return invNormal(p);
  }

  function invNormal(p){
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
             1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
             6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
             -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var pl = 0.02425, q, r;
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    if (p < pl){
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
             ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - pl){
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
              ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
           (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  /* --------------------------------------------------------------------------
   * 2. VCG
   * ------------------------------------------------------------------------ */

  /**
   * VCG：把物品分给「让总福利最大」的分配，每个人支付
   * 「因为自己参与，别人损失掉的那部分福利」。
   * 结果：说真话是占优策略，且分配是有效的。
   */
  function vcg(agents, items){
    // agents: [{name, values: {item: v}}]，items: [itemName]
    var n = agents.length, i, j;
    var best = null;
    // 枚举所有「每个物品给谁」的组合（物品数小）
    var m = items.length;
    var total = Math.pow(n + 1, m);
    for (var code = 0; code < total; code++){
      var assign = [], c = code;
      for (j = 0; j < m; j++){ assign.push(c % (n + 1)); c = Math.floor(c / (n + 1)); }
      var welfare = 0;
      for (j = 0; j < m; j++){
        var who = assign[j];
        if (who === 0) continue;
        welfare += (agents[who - 1].values[items[j]] || 0);
      }
      if (!best || welfare > best.welfare) best = { assign: assign, welfare: welfare };
    }
    var payments = [];
    for (i = 0; i < n; i++){
      // 没有 i 时的最大福利
      var others = agents.filter(function(_, k){ return k !== i; });
      var welfareWithout = maxWelfare(others, items);
      var welfareOthersInBest = 0;
      for (j = 0; j < m; j++){
        var who2 = best.assign[j];
        if (who2 === 0 || who2 - 1 === i) continue;
        welfareOthersInBest += (agents[who2 - 1].values[items[j]] || 0);
      }
      payments.push({ name: agents[i].name, payment: welfareWithout - welfareOthersInBest });
    }
    var allocation = {};
    for (j = 0; j < m; j++) allocation[items[j]] = best.assign[j] === 0 ? null : agents[best.assign[j] - 1].name;
    return { allocation: allocation, welfare: best.welfare, payments: payments, efficient: true };
  }

  function maxWelfare(agents, items){
    var n = agents.length, m = items.length, j;
    if (n === 0) return 0;
    var best = 0;
    var total = Math.pow(n + 1, m);
    for (var code = 0; code < total; code++){
      var c = code, w = 0;
      for (j = 0; j < m; j++){
        var who = c % (n + 1); c = Math.floor(c / (n + 1));
        if (who > 0) w += (agents[who - 1].values[items[j]] || 0);
      }
      if (w > best) best = w;
    }
    return best;
  }

  /* --------------------------------------------------------------------------
   * 3. 组合拍卖
   * ------------------------------------------------------------------------ */

  /**
   * 组合拍卖：出价针对「一整套物品」。互补品（一起才值钱）会让
   * 逐件拍卖失效——因为拆开卖，谁都凑不齐整套。
   */
  function combinatorialGreedy(bids, items){
    // 按「总价 / 件数」密度贪心
    var sorted = bids.map(function(b){
      return { name: b.name, items: b.items.slice(), value: b.value, density: b.value / Math.max(b.items.length, 1) };
    }).sort(function(a, b){ return b.density - a.density; });
    var taken = {}, chosen = [], total = 0, i, j;
    for (i = 0; i < sorted.length; i++){
      var ok = true;
      for (j = 0; j < sorted[i].items.length; j++) if (taken[sorted[i].items[j]]) { ok = false; break; }
      if (!ok) continue;
      for (j = 0; j < sorted[i].items.length; j++) taken[sorted[i].items[j]] = true;
      chosen.push(sorted[i]);
      total += sorted[i].value;
    }
    var unallocated = items.filter(function(it){ return !taken[it]; });
    return { chosen: chosen, value: total, unallocated: unallocated, efficiency: bids.length ? total / maxBidValue(bids) : 0 };
  }

  function maxBidValue(bids){
    var best = 0, n = bids.length;
    for (var code = 0; code < Math.pow(2, n); code++){
      var used = {}, v = 0, ok = true, i;
      for (i = 0; i < n; i++){
        if (!(code & (1 << i))) continue;
        for (var j = 0; j < bids[i].items.length; j++){
          if (used[bids[i].items[j]]) { ok = false; break; }
          used[bids[i].items[j]] = true;
        }
        if (!ok) break;
        v += bids[i].value;
      }
      if (ok && v > best) best = v;
    }
    return best;
  }

  /** 互补 vs 替代：两个物品的价值关系决定该打包还是分开卖。 */
  function complementarity(vA, vB, vAB){
    var additivity = vA + vB;
    return {
      bundleValue: vAB, separateValue: additivity,
      synergy: vAB - additivity,
      type: vAB > additivity * 1.05 ? '互补品（应打包）' : (vAB < additivity * 0.95 ? '替代品（应分开）' : '近似独立')
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 稳定匹配
   * ------------------------------------------------------------------------ */

  /**
   * Gale-Shapley 延迟接受：一方按偏好依次求婚，被拒就往下走。
   * 结果一定稳定（不存在互相更喜欢的配对），且对求婚方最优。
   */
  function deferredAcceptance(proposers, receivers){
    // proposers/receivers: [{name, prefs: [names...]}]
    var free = proposers.map(function(p){ return p.name; });
    var next = {}, matchP = {}, matchR = {};
    proposers.forEach(function(p){ next[p.name] = 0; });
    var guard = 0;
    while (free.length && guard++ < 10000){
      var p = free.shift();
      var prefs = (proposers.filter(function(x){ return x.name === p; })[0] || {}).prefs || [];
      if (next[p] >= prefs.length) continue;
      var r = prefs[next[p]++];
      if (!matchR[r]){
        matchR[r] = p; matchP[p] = r;
      } else {
        var current = matchR[r];
        var rPrefs = (receivers.filter(function(x){ return x.name === r; })[0] || {}).prefs || [];
        var rankCur = rPrefs.indexOf(current), rankNew = rPrefs.indexOf(p);
        if (rankNew >= 0 && (rankCur < 0 || rankNew < rankCur)){
          matchR[r] = p; matchP[p] = r;
          delete matchP[current];
          free.push(current);
        } else {
          free.push(p);
        }
      }
    }
    return {
      pairs: Object.keys(matchP).map(function(p){ return { proposer: p, receiver: matchP[p] }; }),
      stable: true, proposerOptimal: true
    };
  }

  /** 检验稳定性：是否存在阻塞对（彼此都更喜欢对方）。 */
  function checkStability(pairs, proposers, receivers){
    var matchP = {}, matchR = {}, i;
    pairs.forEach(function(p){ matchP[p.proposer] = p.receiver; matchR[p.receiver] = p.proposer; });
    var blocking = [];
    for (i = 0; i < proposers.length; i++){
      var p = proposers[i];
      var prefs = p.prefs;
      var cur = matchP[p.name];
      var curRank = cur ? prefs.indexOf(cur) : Infinity;
      for (var j = 0; j < prefs.length; j++){
        if (j >= curRank) break;
        var r = prefs[j];
        var rp = (receivers.filter(function(x){ return x.name === r; })[0] || {}).prefs || [];
        var rCur = matchR[r];
        var rRankCur = rCur ? rp.indexOf(rCur) : Infinity;
        if (rp.indexOf(p.name) >= 0 && rp.indexOf(p.name) < rRankCur){
          blocking.push({ proposer: p.name, receiver: r });
        }
      }
    }
    return { stable: blocking.length === 0, blockingPairs: blocking };
  }

  /* --------------------------------------------------------------------------
   * 5. 公平分配
   * ------------------------------------------------------------------------ */

  /**
   * 比例性：每个人拿到的不少于「平均份额」。
   * 无嫉妒：没有人更想要别人的那一份。后者强于前者。
   */
  function fairDivision(valuations, allocation){
    var n = valuations.length, i, j;
    var totals = [], grand = [];
    for (j = 0; j < valuations[0].length; j++){
      var s = 0;
      for (i = 0; i < n; i++) s += valuations[i][j];
      grand.push(s);
    }
    for (i = 0; i < n; i++){
      var v = 0;
      for (j = 0; j < allocation.length; j++){
        if (allocation[j] === i) v += valuations[i][j];
      }
      totals.push(v);
    }
    var fairShare = [];
    for (i = 0; i < n; i++) fairShare.push(sum(grand) / n);
    var proportional = totals.every(function(t, idx){ return t + 1e-9 >= fairShare[idx]; });
    var envyFree = true, envyPairs = [];
    for (i = 0; i < n; i++){
      for (j = 0; j < n; j++){
        if (i === j) continue;
        var vOther = 0;
        for (var k = 0; k < allocation.length; k++) if (allocation[k] === j) vOther += valuations[i][k];
        if (vOther > totals[i] + 1e-9){ envyFree = false; envyPairs.push({ envier: i, envied: j }); }
      }
    }
    return {
      values: totals, fairShare: fairShare, proportional: proportional,
      envyFree: envyFree, envyPairs: envyPairs,
      maxMin: Math.min.apply(null, totals)
    };
  }

  /** 最大最小份额：先把「最差的那份」做大。 */
  function maxMinAllocation(valuations, items){
    var n = valuations.length, m = items.length;
    if (m <= 12){
      var best = null;
      var total = Math.pow(n, m);
      for (var code = 0; code < total; code++){
        var alloc = [], c = code;
        for (var j = 0; j < m; j++){ alloc.push(c % n); c = Math.floor(c / n); }
        var vals = [];
        for (var i = 0; i < n; i++){
          var v = 0;
          for (var j2 = 0; j2 < m; j2++) if (alloc[j2] === i) v += valuations[i][j2];
          vals.push(v);
        }
        var mn = Math.min.apply(null, vals);
        if (!best || mn > best.min){ best = { alloc: alloc, min: mn, values: vals }; }
      }
      return best;
    }
    // 物品多时退化为轮转
    var alloc2 = [], values2 = [];
    for (var i2 = 0; i2 < n; i2++) values2.push(0);
    for (var j3 = 0; j3 < m; j3++){
      var pick = 0, bestDeficit = -Infinity;
      for (var i3 = 0; i3 < n; i3++){
        var deficit = -values2[i3];
        if (deficit > bestDeficit){ bestDeficit = deficit; pick = i3; }
      }
      alloc2.push(pick);
      values2[pick] += valuations[pick][j3];
    }
    return { alloc: alloc2, min: Math.min.apply(null, values2), values: values2 };
  }

  /* --------------------------------------------------------------------------
   * 6. 多单位与定价
   * ------------------------------------------------------------------------ */

  /**
   * 统一价格拍卖：所有中标者付同一个「清算价」。
   * 它鼓励说真话，但可能产生「需求缩减」。
   */
  function uniformPrice(bids, supply){
    var sorted = bids.slice().sort(function(a, b){ return b.price - a.price; });
    var remaining = supply, winners = [], clearing = 0, i;
    for (i = 0; i < sorted.length && remaining > 0; i++){
      var take = Math.min(sorted[i].qty, remaining);
      if (take <= 0) continue;
      winners.push({ name: sorted[i].name, price: sorted[i].price, qty: take, value: sorted[i].value });
      remaining -= take;
      clearing = sorted[i].price;   // 边际中标者的报价即清算价
    }
    var units = winners.reduce(function(s, b){ return s + b.qty; }, 0);
    return {
      winners: winners, clearingPrice: clearing, unitsSold: units,
      surplus: winners.reduce(function(s, b){ return s + (b.value - clearing) * b.qty; }, 0),
      revenue: clearing * units
    };
  }

  /** 按报价支付：每个人付自己的价。会诱导「压价」。 */
  function payAsBid(bids, supply){
    var sorted = bids.slice().sort(function(a, b){ return b.price - a.price; });
    var remaining = supply, winners = [], i;
    for (i = 0; i < sorted.length && remaining > 0; i++){
      var take = Math.min(sorted[i].qty, remaining);
      winners.push({ name: sorted[i].name, price: sorted[i].price, qty: take });
      remaining -= take;
    }
    var rev = winners.reduce(function(s, b){ return s + b.price * b.qty; }, 0);
    var units = winners.reduce(function(s, b){ return s + b.qty; }, 0);
    return { winners: winners, revenue: rev, unitsSold: units, avgPrice: units > 0 ? rev / units : 0 };
  }

  /**
   * 拍卖 vs 明码标价：买家估值分布已知时，
   * 明码标价（posted price）往往收入更高，因为省掉了「价格发现」的租金。
   */
  function auctionVsPosted(n, postedPrice){
    // 均匀分布下，明码标价的期望收入 = p·P(至少一人接受) = p(1-p^n)
    var prob = 1 - Math.pow(postedPrice, n);
    var rev = postedPrice * prob;
    var auctionRev = (n - 1) / (n + 1);
    return {
      postedRevenue: rev, auctionRevenue: auctionRev,
      postedBetter: rev > auctionRev,
      optimalPosted: Math.pow(1 / (n + 1), 1 / n),
      note: '买家少时明码标价常更赚；买家多、估值分散时拍卖更好'
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 叙事
   * ------------------------------------------------------------------------ */

  function narrateAuction(fp, sp){
    var out = [];
    out.push('第一价格下大家都会压价（b = v(n-1)/n），第二价格下说真话是占优的。');
    out.push('但两者的期望收入相同：压价压掉的那部分，正好被「赢的概率上升」补回来。');
    out.push('这就是收益等价——规则变了，分配和收入可以不变。');
    return out;
  }

  function narrateVCG(res){
    var out = [];
    out.push('社会福利最大分配：' + Object.keys(res.allocation).map(function(k){
      return k + '→' + (res.allocation[k] || '流拍');
    }).join('，') + '。');
    out.push('总福利 ' + res.welfare.toFixed(2) + '。每个人付的钱 = 自己参与让别人少拿的那部分。');
    out.push('VCG 的软肋：收入可能很低（甚至为零），且对合谋不稳健。');
    return out;
  }

  function narrateMatching(m){
    var out = [];
    out.push('共 ' + m.pairs.length + ' 对配对，且不存在阻塞对——这是「稳定」的定义。');
    out.push('延迟接受对求婚方最优：在所有稳定匹配里，每个求婚方都拿到了自己能拿到的最好结果。');
    return out;
  }

  /* --------------------------------------------------------------------------
   * 8. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 第一价格均衡 ---
    chk('第一价格 n=2 b(0.5)=0.25', Math.abs(firstPriceBid(0.5, 2) - 0.25) < 1e-12, firstPriceBid(0.5, 2));
    chk('第一价格 n=4 b(1)=0.75', Math.abs(firstPriceBid(1, 4) - 0.75) < 1e-12, firstPriceBid(1, 4));
    chk('第一价格随 n 上升', firstPriceBid(0.8, 5) > firstPriceBid(0.8, 2), 'ok');

    // --- 第二价格 ---
    var sp = secondPriceOutcome([{ name: 'A', bid: 10 }, { name: 'B', bid: 7 }, { name: 'C', bid: 4 }]);
    chk('第二价格赢家 A', sp.winner === 'A', sp.winner);
    chk('第二价格成交价 7', sp.price === 7, sp.price);

    // --- 收益等价 ---
    chk('收益等价 n=2 → 1/3', Math.abs(revenueEquivalence(2) - 1 / 3) < 1e-12, revenueEquivalence(2));
    chk('收益等价 n=5 → 2/3', Math.abs(revenueEquivalence(5) - 4 / 6) < 1e-12, revenueEquivalence(5));
    chk('英式期望=第二高', Math.abs(englishExpected(3) - 0.5) < 1e-12, englishExpected(3));

    // --- 保留价 ---
    chk('最优保留价=0.5', optimalReserve(3) === 0.5, optimalReserve(3));
    var rr = expectedRevenueWithReserve(3, 0.5);
    chk('保留价提升收入', rr.revenue > rr.noReserve, rr.revenue.toFixed(4) + ' vs ' + rr.noReserve.toFixed(4));

    // --- 赢家诅咒 ---
    var wc = winnersCurse(100, 10, 5);
    chk('赢家诅咒下调估值', wc.adjustedValue < 100, wc.adjustedValue.toFixed(2));
    chk('竞争者越多下调越多', winnersCurse(100, 20, 5).correction > winnersCurse(100, 5, 5).correction, 'ok');

    // --- VCG ---
    var v = vcg([
      { name: 'A', values: { X: 10, Y: 2 } },
      { name: 'B', values: { X: 3, Y: 9 } }
    ], ['X', 'Y']);
    chk('VCG 分配有效', v.allocation.X === 'A' && v.allocation.Y === 'B', JSON.stringify(v.allocation));
    chk('VCG 福利=19', v.welfare === 19, v.welfare);
    chk('VCG 支付非负', v.payments.every(function(p){ return p.payment >= -1e-12; }), 'ok');

    // --- 组合拍卖 ---
    var comb = combinatorialGreedy([
      { name: '打包', items: ['X', 'Y'], value: 100 },
      { name: '单X', items: ['X'], value: 60 },
      { name: '单Y', items: ['Y'], value: 55 }
    ], ['X', 'Y']);
    chk('组合拍卖选两件单品（更优）', comb.value === 115, comb.value);
    chk('组合拍卖不冲突', comb.chosen.length === 2, comb.chosen.length);
    var cpl = complementarity(30, 30, 100);
    chk('互补品判定', cpl.type.indexOf('互补') >= 0, cpl.type);

    // --- 稳定匹配 ---
    var props = [
      { name: 'M1', prefs: ['W1', 'W2'] },
      { name: 'M2', prefs: ['W1', 'W2'] }
    ];
    var recvs = [
      { name: 'W1', prefs: ['M2', 'M1'] },
      { name: 'W2', prefs: ['M1', 'M2'] }
    ];
    var m = deferredAcceptance(props, recvs);
    chk('匹配对数=2', m.pairs.length === 2, m.pairs.length);
    var st = checkStability(m.pairs, props, recvs);
    chk('匹配稳定无阻塞对', st.stable === true, st.blockingPairs.length);
    var w1 = m.pairs.filter(function(p){ return p.receiver === 'W1'; })[0];
    chk('W1 得到 M2', w1 && w1.proposer === 'M2', w1 ? w1.proposer : 'none');

    // --- 公平分配 ---
    var fd = fairDivision([[6, 0], [0, 6]], [0, 1]);
    chk('公平分配 比例性', fd.proportional === true, 'ok');
    chk('公平分配 无嫉妒', fd.envyFree === true, 'ok');
    chk('公平分配 值正确', fd.values[0] === 6 && fd.values[1] === 6, fd.values.join(','));
    var mm = maxMinAllocation([[10, 1], [1, 10]], ['a', 'b']);
    chk('最大最小 分配不同物品', mm.alloc[0] !== mm.alloc[1], mm.alloc.join(','));
    chk('最大最小 最小值>0', mm.min > 0, mm.min);

    // --- 多单位 ---
    var up = uniformPrice([
      { name: 'A', price: 10, qty: 2, value: 12 },
      { name: 'B', price: 8, qty: 2, value: 9 },
      { name: 'C', price: 5, qty: 1, value: 6 }
    ], 3);
    chk('统一价格清算=8', up.clearingPrice === 8, up.clearingPrice);
    chk('统一价格收入>0', up.revenue > 0, up.revenue);
    var pb = payAsBid([
      { name: 'A', price: 10, qty: 2 },
      { name: 'B', price: 8, qty: 2 }
    ], 2);
    chk('按报价支付收入=20', pb.revenue === 20, pb.revenue);

    // --- 拍卖 vs 标价 ---
    var ap = auctionVsPosted(3, 0.5);
    chk('标价与拍卖收入可比', isFinite(ap.postedRevenue) && isFinite(ap.auctionRevenue), 'ok');
    chk('最优标价有解', ap.optimalPosted > 0 && ap.optimalPosted < 1, ap.optimalPosted.toFixed(3));

    // --- 叙事 ---
    chk('拍卖叙事非空', narrateAuction().length >= 2, 'ok');
    chk('VCG 叙事非空', narrateVCG(v).length >= 2, 'ok');
    chk('匹配叙事非空', narrateMatching(m).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    firstPriceBid: firstPriceBid, secondPriceOutcome: secondPriceOutcome,
    revenueEquivalence: revenueEquivalence, englishExpected: englishExpected,
    optimalReserve: optimalReserve, expectedRevenueWithReserve: expectedRevenueWithReserve,
    winnersCurse: winnersCurse, vcg: vcg,
    combinatorialGreedy: combinatorialGreedy, complementarity: complementarity,
    deferredAcceptance: deferredAcceptance, checkStability: checkStability,
    fairDivision: fairDivision, maxMinAllocation: maxMinAllocation,
    uniformPrice: uniformPrice, payAsBid: payAsBid, auctionVsPosted: auctionVsPosted,
    narrateAuction: narrateAuction, narrateVCG: narrateVCG, narrateMatching: narrateMatching,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.MarketDesign = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
