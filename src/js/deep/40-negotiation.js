/* ===== scripts/deep/40-negotiation.js ===== */
/* ============================================================================
 * 40 · 谈判、议价与拍卖
 * ----------------------------------------------------------------------------
 * 「怎么开口」「对方会怎么还价」「该接受还是走开」——
 * 谈判不是比谁嗓门大，而是比谁更清楚自己的底线和对方的时间成本。
 *
 * 本模块实现：
 *   BATNA 与保留价（走开点）
 *   ZOPA 协议区间（可能成交的范围）
 *   Rubinstein 交替出价均衡（贴现因子决定分配）
 *   议价力指数（BATNA 对比 + 耐心对比）
 *   最后通牒博弈的接受阈值
 *   四种拍卖：英式、荷式、首价密封、Vickrey（次价密封）
 *   收益等价定理的数值验证
 *   赢家诅咒估计
 *   多议题谈判的互让（logrolling）收益
 *   谈判僵局概率估计
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  /* ------------------------------------------------------------------------
   * 一、BATNA 与 ZOPA
   * ---------------------------------------------------------------------- */
  function zopa(buyerMax, sellerMin){
    // buyerMax: 买方最高愿付；sellerMin: 卖方最低可接受
    var overlap = buyerMax - sellerMin;
    return {
      exists: overlap >= 0,
      width: Math.max(0, overlap),
      low: sellerMin,
      high: buyerMax,
      midpoint: (buyerMax + sellerMin) / 2,
      // 剩余越大，越容易达成，但也要看谁更急
      surplus: Math.max(0, overlap),
      note: overlap > 0 ? '存在可成交区间，剩余 ' + overlap.toFixed(2) : '区间不重叠，除非有一方改变底线'
    };
  }

  /** 议价力：BATNA 越高、越有耐心，议价力越强 */
  function bargainingPower(myBatna, theirBatna, myPatience, theirPatience){
    // 用对数比例避免量纲问题
    var batnaEdge = Math.log((myBatna + 1) / (theirBatna + 1));
    var patienceEdge = Math.log((myPatience + 0.01) / (theirPatience + 0.01));
    var index = 0.6 * batnaEdge + 0.4 * patienceEdge;
    // 映射到 [0,1]，0.5 为均势
    var normalized = 1 / (1 + Math.exp(-index));
    return {
      index: index,
      normalized: normalized,
      advantage: normalized > 0.5 ? 'you' : normalized < 0.5 ? 'them' : 'balanced',
      note: normalized > 0.65 ? '你更占优：底线更高或更不急' :
            normalized < 0.35 ? '对方更占优：你的退路更少或更急' : '大致均势，胜负看临场'
    };
  }

  /** 保留价：低于这个数不如走开（等于 BATNA 加上一点心理成本） */
  function reservationPrice(batna, switchingCost, emotionalCost){
    return {
      reservation: batna - (switchingCost || 0) - (emotionalCost || 0),
      note: '低于此价，接受不如执行你的替代方案'
    };
  }

  /* ------------------------------------------------------------------------
   * 二、Rubinstein 交替出价
   * 无限期交替出价，贴现因子 δ1（我方）、δ2（对方），
   * 先出价方的均衡份额 = (1-δ2)/(1-δ1δ2)
   * ---------------------------------------------------------------------- */
  function rubinstein(deltaMe, deltaThem, meFirst){
    if (deltaMe >= 1 || deltaThem >= 1) return { note: '贴现因子需小于 1' };
    var firstShare, secondShare;
    if (meFirst){
      firstShare = (1 - deltaThem) / (1 - deltaMe * deltaThem);
      secondShare = 1 - firstShare;
    } else {
      var themShare = (1 - deltaMe) / (1 - deltaMe * deltaThem);
      firstShare = 1 - themShare;
      secondShare = themShare;
    }
    return {
      myShare: firstShare,
      theirShare: secondShare,
      meFirst: meFirst,
      // 越有耐心（δ 越接近 1）分得越多
      note: meFirst
        ? '你先出价，均衡份额 ' + (firstShare * 100).toFixed(1) + '%'
        : '对方先出价，你得 ' + (firstShare * 100).toFixed(1) + '%'
    };
  }

  /** 有限期最后通牒：只剩一轮时，接受还是拒绝 */
  function ultimatumResponse(offer, batna, fairnessThreshold){
    fairnessThreshold = fairnessThreshold || 0.3;
    var acceptRational = offer >= batna;
    var acceptFair = offer >= batna + (1 - batna) * fairnessThreshold;
    return {
      offer: offer, batna: batna,
      acceptRationally: acceptRational,
      acceptIfFair: acceptFair,
      // 人们常为了「公平」拒绝理性上该接受的报价
      fairnessGap: acceptRational && !acceptFair,
      note: acceptRational && !acceptFair
        ? '理性上该接受，但低于公平感阈值，可能被情绪拒绝'
        : acceptRational ? '该接受' : '不该接受'
    };
  }

  /* ------------------------------------------------------------------------
   * 三、拍卖
   * ---------------------------------------------------------------------- */

  /** 英式（公开加价）：估价最高者胜，付接近次高估价 */
  function englishAuction(valuations){
    var sorted = valuations.slice().sort(function(a, b){ return b.v - a.v; });
    if (sorted.length < 2) return { winner: sorted[0] ? sorted[0].id : null, price: 0 };
    return {
      winner: sorted[0].id,
      price: sorted[1].v,   // 次高价者退出时的价格
      winnerValue: sorted[0].v,
      surplus: sorted[0].v - sorted[1].v,
      note: '赢家只比次高价多付一点，剩余最多'
    };
  }

  /** 首价密封：出价 = 估价 × (n-1)/n（风险中性均衡） */
  function firstPriceSealed(myValue, nBidders){
    var optimalBid = myValue * (nBidders - 1) / nBidders;
    return {
      optimalBid: optimalBid,
      expectedSurplus: myValue - optimalBid,
      note: '出价越低剩余越大，但中标概率越小——(n-1)/n 是风险中性下的均衡'
    };
  }

  /** Vickrey（次价密封）：诚实出价是占优策略 */
  function vickreyAuction(bids){
    var sorted = bids.slice().sort(function(a, b){ return b.amount - a.amount; });
    if (sorted.length < 2) return { winner: sorted[0] ? sorted[0].id : null, price: 0 };
    return {
      winner: sorted[0].id,
      price: sorted[1].amount,
      winnerBid: sorted[0].amount,
      surplus: sorted[0].value !== undefined ? sorted[0].value - sorted[1].amount : null,
      note: '次价结算：说真话最划算，不用猜别人'
    };
  }

  /** 荷式（降价）：等价于首价密封 */
  function dutchAuction(myValue, nBidders){
    var fp = firstPriceSealed(myValue, nBidders);
    return {
      expectedPrice: fp.optimalBid,
      strategy: '在价格降到你的均衡出价时喊停',
      note: '荷式与首价密封在策略上等价'
    };
  }

  /** 收益等价定理：在风险中性、独立私有价值下，四种拍卖期望收益相同 */
  function revenueEquivalence(valuations, nBidders){
    // 简化验证：取一个估价样本，比较各机制的期望卖方收益
    var sorted = valuations.slice().sort(function(a, b){ return b - a; });
    var english = sorted[1] || 0;
    var vickrey = sorted[1] || 0;
    // 首价：每个人都按 (n-1)/n 出价
    var firstPrice = sorted[0] * (nBidders - 1) / nBidders;
    return {
      english: english,
      vickrey: vickrey,
      firstPrice: firstPrice,
      equivalent: Math.abs(english - firstPrice) < sorted[0] * 0.15,
      note: '理论上期望收益相等；差异来自风险态度与信息结构'
    };
  }

  /** 赢家诅咒：共同价值拍卖中，中标往往意味着你高估了 */
  function winnersCurse(myEstimate, estimateError, nBidders){
    // 中标概率越高，越可能只在高估时中标
    var adjusted = myEstimate * (1 - estimateError * Math.log(nBidders) / nBidders);
    return {
      naiveValue: myEstimate,
      adjustedValue: adjusted,
      curseMagnitude: myEstimate - adjusted,
      note: '竞争者越多，"中标"越是坏消息——说明别人估得都比你低'
    };
  }

  /* ------------------------------------------------------------------------
   * 四、多议题谈判（互让）
   * 双方对议题的优先级不同，可以「我给你更在意的，你给我更在意的」
   * ---------------------------------------------------------------------- */
  function logrolling(myPriorities, theirPriorities, issues){
    // issues: [{ name, myValue, theirValue }]
    var gains = issues.map(function(it, i){
      return {
        name: it.name,
        myPriority: myPriorities[i],
        theirPriority: theirPriorities[i],
        // 我高对方低的议题：我该争取
        giveToThem: theirPriorities[i] > myPriorities[i],
        // 交换收益：双方在自己不在意的地方让步
        tradeGain: Math.abs(myPriorities[i] - theirPriorities[i]) * (it.myValue + it.theirValue) / 2
      };
    });
    var totalGain = gains.reduce(function(s, g){ return s + g.tradeGain; }, 0);
    var iConcede = gains.filter(function(g){ return g.giveToThem; }).map(function(g){ return g.name; });
    var iWin = gains.filter(function(g){ return !g.giveToThem; }).map(function(g){ return g.name; });
    return {
      issues: gains, totalTradeGain: totalGain,
      concedeOn: iConcede, pushOn: iWin,
      note: iConcede.length > 0 && iWin.length > 0
        ? '可以拿「' + iConcede.join('、') + '」换「' + iWin.join('、') + '」，双方都更满意'
        : '优先级太接近，缺少互让空间'
    };
  }

  /* ------------------------------------------------------------------------
   * 五、僵局概率
   * ---------------------------------------------------------------------- */
  function deadlockProbability(myReservation, theirReservation, noise){
    noise = noise || 0;
    if (myReservation < theirReservation) {
      // 区间重叠
      var margin = theirReservation - myReservation;
      var p = noise > 0 ? Math.exp(-margin / noise) : 0;
      return { probability: p, note: '区间有重叠，僵局概率低' };
    }
    var gap = myReservation - theirReservation;
    var p2 = noise > 0 ? 1 - Math.exp(-gap / noise) : 1;
    return { probability: Math.min(1, p2), note: '区间不重叠，除非一方让步，否则僵局' };
  }

  var API = {
    zopa: zopa, bargainingPower: bargainingPower, reservationPrice: reservationPrice,
    rubinstein: rubinstein, ultimatumResponse: ultimatumResponse,
    englishAuction: englishAuction, firstPriceSealed: firstPriceSealed,
    vickreyAuction: vickreyAuction, dutchAuction: dutchAuction,
    revenueEquivalence: revenueEquivalence, winnersCurse: winnersCurse,
    logrolling: logrolling, deadlockProbability: deadlockProbability,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // ZOPA
      var z = zopa(100, 70);
      chk('ZOPA 存在', z.exists);
      chk('ZOPA 宽度=30', near(z.width, 30, 1e-9));
      chk('ZOPA 中点=85', near(z.midpoint, 85, 1e-9));
      var z2 = zopa(60, 80);
      chk('无 ZOPA', !z2.exists && z2.width === 0);

      // 议价力
      var bp = bargainingPower(80, 40, 0.9, 0.5);
      chk('高 BATNA 有优势', bp.advantage === 'you', bp.advantage);
      chk('议价力归一化在[0,1]', bp.normalized >= 0 && bp.normalized <= 1);
      var bp2 = bargainingPower(40, 80, 0.5, 0.9);
      chk('低 BATNA 处劣势', bp2.advantage === 'them', bp2.advantage);
      var bp3 = bargainingPower(50, 50, 0.5, 0.5);
      chk('均势', Math.abs(bp3.normalized - 0.5) < 0.01, bp3.normalized.toFixed(3));

      // 保留价
      var rp = reservationPrice(80, 5, 3);
      chk('保留价=72', near(rp.reservation, 72, 1e-9));

      // Rubinstein
      var rb = rubinstein(0.9, 0.8, true);
      chk('先出价方份额>50%', rb.myShare > 0.5, rb.myShare.toFixed(3));
      chk('份额和为1', near(rb.myShare + rb.theirShare, 1, 1e-9));
      // 双方贴现因子相同时，先手优势
      var rb2 = rubinstein(0.9, 0.9, true);
      chk('同贴现先手份额=1/(1+δ)', near(rb2.myShare, 1 / 1.9, 1e-6), rb2.myShare.toFixed(4));
      // 后出价时份额更低
      var rb3 = rubinstein(0.9, 0.8, false);
      chk('后出价份额更低', rb3.myShare < rb.myShare, rb3.myShare.toFixed(3));

      // 最后通牒
      var ur = ultimatumResponse(0.35, 0.2, 0.3);
      chk('理性接受', ur.acceptRationally);
      chk('公平性不足', ur.fairnessGap);
      var ur2 = ultimatumResponse(0.1, 0.2, 0.3);
      chk('低于 BATNA 不接受', !ur2.acceptRationally);

      // 英式拍卖
      var ea = englishAuction([{ id: 'A', v: 100 }, { id: 'B', v: 80 }, { id: 'C', v: 60 }]);
      chk('英式赢家=A', ea.winner === 'A');
      chk('英式价格=次高价80', near(ea.price, 80, 1e-9));
      chk('英式剩余=20', near(ea.surplus, 20, 1e-9));

      // 首价密封
      var fp = firstPriceSealed(100, 5);
      chk('首价最优出价=80', near(fp.optimalBid, 80, 1e-9));
      chk('首价剩余=20', near(fp.expectedSurplus, 20, 1e-9));

      // Vickrey
      var va = vickreyAuction([
        { id: 'A', amount: 90, value: 100 },
        { id: 'B', amount: 70, value: 70 }
      ]);
      chk('Vickrey 赢家=A', va.winner === 'A');
      chk('Vickrey 付次高价=70', near(va.price, 70, 1e-9));
      chk('Vickrey 剩余=30', near(va.surplus, 30, 1e-9));

      // 荷式
      var da = dutchAuction(100, 5);
      chk('荷式=首价策略', near(da.expectedPrice, 80, 1e-9));

      // 收益等价
      var re = revenueEquivalence([100, 80, 60], 3);
      chk('收益等价近似成立', re.equivalent, 'English=' + re.english + ' FirstPrice=' + re.firstPrice.toFixed(1));

      // 赢家诅咒
      var wc = winnersCurse(100, 0.1, 5);
      chk('赢家诅咒下调估值', wc.adjustedValue < wc.naiveValue, wc.adjustedValue.toFixed(2));
      chk('诅咒幅度>0', wc.curseMagnitude > 0);

      // 多议题互让
      var lr = logrolling([0.9, 0.2, 0.7], [0.2, 0.9, 0.3], [
        { name: '薪资', myValue: 100, theirValue: 60 },
        { name: '弹性工时', myValue: 40, theirValue: 80 },
        { name: '职级', myValue: 60, theirValue: 50 }
      ]);
      chk('互让有收益', lr.totalTradeGain > 0);
      chk('该争取薪资或职级', lr.pushOn.length > 0, lr.pushOn.join(','));
      chk('该让步弹性工时', lr.concedeOn.indexOf('弹性工时') >= 0, lr.concedeOn.join(','));

      // 僵局概率：参数为（我方可接受的最低, 对方可接受的最高）
      // 70 ≤ 90 说明区间重叠，僵局概率低
      var dp = deadlockProbability(70, 90, 10);
      chk('重叠时僵局概率低', dp.probability < 0.5, dp.probability.toFixed(3));
      // 100 > 80 说明区间不重叠，僵局概率高
      var dp2 = deadlockProbability(100, 80, 10);
      chk('不重叠时僵局概率高', dp2.probability > 0.5, dp2.probability.toFixed(3));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Negotiation = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
