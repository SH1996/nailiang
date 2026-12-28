/* ===== scripts/deep/56-personal-finance.js ===== */
/* ============================================================================
 * 56 · 个人财务：把「钱够不够」算成一条时间线
 * ----------------------------------------------------------------------------
 * 财务决策的难点不是算术，而是把不同时间点的钱放到同一把尺子上：
 * 现在的 1 万、十年后的 1 万、和「本来可以拿去投资」的 1 万，不是一回事。
 * 这一层处理复利、通胀、税、负债、保险与退休缺口。
 *
 * 本模块实现：
 *   复利/连续复利、实际收益率（Fisher）、通胀侵蚀
 *   贷款摊还表、等额本息/等额本金、提前还款节省
 *   信用卡最低还款陷阱
 *   债务雪球 vs 债务雪崩
 *   紧急基金目标与覆盖率
 *   FIRE 数字、储蓄率与达成年限、4% 法则
 *   退休缺口与蒙特卡洛成功率
 *   中国个人所得税（年度综合所得七级超额累进）
 *   保险需求（DIME 法）与保障缺口
 *   购房承受力（房价收入比、月供收入比）
 *   净资产预测与资产配置
 *   大额消费的机会成本（未来值）
 *   50/30/20 预算法与支出结构
 *   财务健康评分
 * ========================================================================== */
(function(root){
  'use strict';

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function round2(x){ return Math.round(x * 100) / 100; }

  function makeRng(seed){
    var s = (seed >>> 0) || 20260101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  function normal(rng, mu, sigma){
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /* --------------------------------------------------------------------------
   * 1. 时间价值
   * ------------------------------------------------------------------------ */

  /** 复利终值 FV = PV(1+r)^n。 */
  function futureValue(pv, rate, years){
    return pv * Math.pow(1 + rate, years);
  }

  /** 现值 PV = FV/(1+r)^n。 */
  function presentValue(fv, rate, years){
    return fv / Math.pow(1 + rate, years);
  }

  /** 年金终值：每期投入 pmt，共 n 期。 */
  function annuityFV(pmt, rate, periods){
    if (Math.abs(rate) < 1e-12) return pmt * periods;
    return pmt * (Math.pow(1 + rate, periods) - 1) / rate;
  }

  /** 年金现值：未来每期拿 pmt，共 n 期，今天值多少。 */
  function annuityPV(pmt, rate, periods){
    if (Math.abs(rate) < 1e-12) return pmt * periods;
    return pmt * (1 - Math.pow(1 + rate, -periods)) / rate;
  }

  /** 实际收益率（Fisher）：(1+名义)/(1+通胀)-1。 */
  function realReturn(nominal, inflation){
    return (1 + nominal) / (1 + inflation) - 1;
  }

  /** 通胀侵蚀：今天的购买力，n 年后相当于多少。 */
  function inflationErosion(amount, inflation, years){
    return { nominalNeeded: amount * Math.pow(1 + inflation, years),
      purchasingPower: amount / Math.pow(1 + inflation, years) };
  }

  /** 72 法则：本金翻倍所需年数 ≈ 72 / 百分比收益率。 */
  function ruleOf72(ratePct){
    return 72 / Math.max(ratePct, 0.01);
  }

  /** 达到目标金额所需年数（一次性投入）。 */
  function yearsToTarget(pv, target, rate){
    if (pv <= 0 || target <= 0) return Infinity;
    if (rate <= 0) return target > pv ? Infinity : 0;
    return Math.log(target / pv) / Math.log(1 + rate);
  }

  /* --------------------------------------------------------------------------
   * 2. 贷款
   * ------------------------------------------------------------------------ */

  /**
   * 等额本息：每月还款额固定。
   * M = P·i(1+i)^n / ((1+i)^n - 1)
   */
  function mortgagePayment(principal, annualRate, years){
    var i = annualRate / 12, n = years * 12;
    if (i === 0) return principal / n;
    var f = Math.pow(1 + i, n);
    return principal * i * f / (f - 1);
  }

  /** 摊还表：每期本金、利息、余额。 */
  function amortization(principal, annualRate, years){
    var i = annualRate / 12, n = years * 12;
    var pmt = mortgagePayment(principal, annualRate, years);
    var balance = principal, rows = [], totalInterest = 0;
    for (var k = 1; k <= n; k++){
      var interest = balance * i;
      var principalPart = pmt - interest;
      if (principalPart > balance) principalPart = balance;
      balance -= principalPart;
      totalInterest += interest;
      rows.push({ period: k, payment: interest + principalPart, interest: interest,
        principal: principalPart, balance: Math.max(balance, 0) });
      if (balance <= 1e-9) break;
    }
    return { payment: pmt, rows: rows, totalInterest: totalInterest,
      totalPaid: principal + totalInterest, months: rows.length };
  }

  /** 等额本金：每月本金固定，利息递减。 */
  function equalPrincipal(principal, annualRate, years){
    var i = annualRate / 12, n = years * 12;
    var principalPart = principal / n, balance = principal, rows = [], totalInterest = 0;
    for (var k = 1; k <= n; k++){
      var interest = balance * i;
      totalInterest += interest;
      rows.push({ period: k, payment: principalPart + interest, interest: interest,
        principal: principalPart, balance: Math.max(balance - principalPart, 0) });
      balance -= principalPart;
    }
    return { firstPayment: rows[0].payment, lastPayment: rows[n - 1].payment,
      rows: rows, totalInterest: totalInterest, totalPaid: principal + totalInterest };
  }

  /** 提前还款：一次性还 extra 后，能省多少利息、缩短多少月。 */
  function prepaymentSaving(principal, annualRate, years, extra, atMonth){
    var base = amortization(principal, annualRate, years);
    var i = annualRate / 12;
    var balance = principal, k = 0;
    while (k < atMonth && k < base.rows.length){ balance = base.rows[k].balance; k++; }
    var pmt = base.payment;
    // 用剩余期限重新摊还（保持月供不变），看能提前多少月
    var remainPayments = 0, interestAfter = 0, bal = Math.max(balance - extra, 0);
    while (bal > 1e-9 && remainPayments < 1200){
      var interest = bal * i;
      var principalPart = pmt - interest;
      if (principalPart <= 0) break;
      if (principalPart > bal) principalPart = bal;
      bal -= principalPart;
      interestAfter += interest;
      remainPayments++;
    }
    var remainingMonthsBase = base.rows.length - atMonth;
    var interestBase = 0;
    for (var j = atMonth; j < base.rows.length; j++) interestBase += base.rows[j].interest;
    return { savedInterest: interestBase - interestAfter,
      monthsSaved: remainingMonthsBase - remainPayments,
      newPayoffMonths: remainPayments, extra: extra };
  }

  /* --------------------------------------------------------------------------
   * 3. 债务
   * ------------------------------------------------------------------------ */

  /**
   * 信用卡最低还款：只还 5% 或最低额，利息会滚成雪球。
   * 这里模拟「只还最低」与「固定还款」的差距。
   */
  function minimumPaymentTrap(balance, apr, minRate, fixedPayment, maxMonths){
    minRate = minRate == null ? 0.05 : minRate;
    maxMonths = maxMonths || 600;
    var i = apr / 12;
    function simulate(useMin){
      var bal = balance, months = 0, interestTotal = 0;
      while (bal > 0.01 && months < maxMonths){
        var interest = bal * i;
        var pay = useMin ? Math.max(bal * minRate, 50) : Math.min(fixedPayment, bal + interest);
        if (pay <= interest){ return { stuck: true, months: maxMonths, interestTotal: Infinity }; }
        bal = bal + interest - pay;
        interestTotal += interest;
        months++;
      }
      return { stuck: false, months: months, interestTotal: interestTotal };
    }
    var minPlan = simulate(true), fixedPlan = simulate(false);
    return { minimum: minPlan, fixed: fixedPlan,
      extraInterest: isFinite(minPlan.interestTotal) ? minPlan.interestTotal - fixedPlan.interestTotal : Infinity,
      advice: minPlan.months > 60 ? '只还最低会拖很多年，利息可能超过本金；先换成固定高还款' : '还款节奏尚可' };
  }

  /**
   * 债务雪球（先还最小的）vs 雪崩（先还利率最高的）。
   * 雪崩省利息更多；雪球胜在早期有「还清一笔」的心理反馈。
   */
  function debtPayoff(debts, extraPerMonth, method){
    var list = debts.map(function(d){ return { name: d.name, balance: d.balance, rate: d.rate, min: d.min }; });
    var months = 0, totalInterest = 0, order = [], guard = 0;
    while (list.length && guard++ < 1200){
      // 排序：雪崩按利率降序，雪球按余额升序
      list.sort(function(a, b){
        return method === 'snowball' ? a.balance - b.balance : b.rate - a.rate;
      });
      var pool = extraPerMonth;
      // 先付最低
      for (var i = 0; i < list.length; i++){
        var d = list[i];
        var interest = d.balance * d.rate / 12;
        totalInterest += interest;
        var pay = Math.min(d.min, d.balance + interest);
        d.balance = d.balance + interest - pay;
      }
      // 余钱砸向第一优先
      if (list.length){
        var target = list[0];
        var payExtra = Math.min(pool, target.balance);
        target.balance -= payExtra;
      }
      // 清理已还清
      var next = [];
      for (var j = 0; j < list.length; j++){
        if (list[j].balance <= 0.01){ order.push({ name: list[j].name, month: months + 1 }); }
        else next.push(list[j]);
      }
      list = next;
      months++;
    }
    return { months: months, totalInterest: totalInterest, payoffOrder: order,
      method: method, done: list.length === 0 };
  }

  /* --------------------------------------------------------------------------
   * 4. 安全垫与 FIRE
   * ------------------------------------------------------------------------ */

  /** 紧急基金：3-6 个月必要支出，稳定性越差越靠上限。 */
  function emergencyFund(monthlyEssentials, jobStability, dependents){
    var months = 3 + (1 - clamp(jobStability, 0, 1)) * 3 + Math.min(dependents || 0, 3) * 0.5;
    months = clamp(months, 3, 9);
    var target = monthlyEssentials * months;
    return { months: months, target: target,
      advice: months >= 6 ? '收入波动大或有家庭负担，按 6 个月以上准备' : '3-6 个月即可，多出来的钱可以拿去投资' };
  }

  /** FIRE 数字：年支出 / 安全提取率（常用 4%）。 */
  function fireNumber(annualExpense, withdrawalRate){
    withdrawalRate = withdrawalRate || 0.04;
    return { number: annualExpense / withdrawalRate,
      multiplier: 1 / withdrawalRate,
      lean: annualExpense * 0.7 / withdrawalRate,
      fat: annualExpense * 1.5 / withdrawalRate };
  }

  /**
   * 储蓄率与达成年限：假设收入增长与投资回报不变，
   * 年限 ≈ ln(1 + 储蓄率/(1-储蓄率) · ... ) 的近似——这里用逐年模拟更直观。
   */
  function yearsToFI(annualIncome, annualExpense, currentAssets, returnRate, incomeGrowth){
    returnRate = returnRate == null ? 0.07 : returnRate;
    incomeGrowth = incomeGrowth == null ? 0.03 : incomeGrowth;
    var target = annualExpense / 0.04;
    var initialSavingsRate = annualIncome > 0 ? (annualIncome - annualExpense) / annualIncome : 0;
    var assets = currentAssets, income = annualIncome, years = 0;
    while (assets < target && years < 80){
      var savings = Math.max(income - annualExpense, 0);
      assets = assets * (1 + returnRate) + savings;
      income *= (1 + incomeGrowth);
      annualExpense *= 1.025;
      years++;
    }
    return { years: years, target: target, reached: assets >= target,
      finalAssets: assets, savingsRate: initialSavingsRate };
  }

  /**
   * 退休蒙特卡洛：每年提取，收益随机。
   * 4% 法则在历史数据上大致成立，但在高估值/低收益环境下成功率会下降。
   */
  function retirementMonteCarlo(portfolio, annualWithdrawal, years, meanReturn, vol, n, seed){
    n = n || 2000;
    meanReturn = meanReturn == null ? 0.07 : meanReturn;
    vol = vol == null ? 0.12 : vol;
    var rng = makeRng(seed || 777), success = 0, finals = [];
    for (var k = 0; k < n; k++){
      var bal = portfolio;
      for (var t = 0; t < years; t++){
        var r = normal(rng, meanReturn, vol);
        bal = bal * (1 + r) - annualWithdrawal;
        if (bal <= 0){ bal = 0; break; }
      }
      if (bal > 0) success++;
      finals.push(bal);
    }
    finals.sort(function(a, b){ return a - b; });
    return { successRate: success / n, medianFinal: finals[Math.floor(n / 2)],
      p10: finals[Math.floor(n * 0.1)], p90: finals[Math.floor(n * 0.9)],
      withdrawalRate: portfolio > 0 ? annualWithdrawal / portfolio : Infinity };
  }

  /** 退休缺口：按当前储蓄率，退休时够不够。 */
  function retirementGap(currentAge, retireAge, currentSavings, monthlySaving, annualExpense, returnRate){
    returnRate = returnRate == null ? 0.07 : returnRate;
    var years = Math.max(retireAge - currentAge, 0);
    var fv = currentSavings * Math.pow(1 + returnRate, years) +
      annuityFV(monthlySaving * 12 / 12, returnRate / 12, years * 12);
    var needed = annualExpense * 25;
    return { projected: fv, needed: needed, gap: fv - needed,
      onTrack: fv >= needed, yearsToRetire: years,
      requiredMonthly: needed > 0 ? Math.max(0, (needed - currentSavings * Math.pow(1 + returnRate, years)) /
        (annuityFV(1, returnRate / 12, years * 12))) : 0 };
  }

  /* --------------------------------------------------------------------------
   * 5. 税
   * ------------------------------------------------------------------------ */

  /**
   * 中国个人所得税（居民个人综合所得，年度）：
   * 应纳税所得额 = 年收入 - 6 万 - 专项扣除 - 专项附加扣除 - 其他扣除
   * 七级超额累进，速算扣除数如下。
   */
  var CN_BRACKETS = [
    { upTo: 36000, rate: 0.03, deduct: 0 },
    { upTo: 144000, rate: 0.10, deduct: 2520 },
    { upTo: 300000, rate: 0.20, deduct: 16920 },
    { upTo: 420000, rate: 0.25, deduct: 31920 },
    { upTo: 660000, rate: 0.30, deduct: 52920 },
    { upTo: 960000, rate: 0.35, deduct: 85920 },
    { upTo: Infinity, rate: 0.45, deduct: 181920 }
  ];

  function incomeTaxCN(annualIncome, deductions){
    var taxable = Math.max(0, annualIncome - 60000 - (deductions || 0));
    var tax = 0, bracket = null, i;
    for (i = 0; i < CN_BRACKETS.length; i++){
      if (taxable <= CN_BRACKETS[i].upTo){ bracket = CN_BRACKETS[i]; break; }
    }
    tax = Math.max(0, taxable * bracket.rate - bracket.deduct);
    var marginal = bracket.rate;
    return { taxable: taxable, tax: tax, marginalRate: marginal,
      effectiveRate: annualIncome > 0 ? tax / annualIncome : 0,
      afterTax: annualIncome - tax, bracket: bracket };
  }

  /** 年终奖单独计税（按月换算）与并入综合所得的对比。 */
  function bonusTaxCompare(bonus, otherIncome, deductions){
    var merged = incomeTaxCN(otherIncome + bonus, deductions);
    // 单独计税：bonus/12 查月度税率表（简化为同一组比例，速算扣除按月）
    var monthly = bonus / 12, tax = 0;
    var monthlyBrackets = [
      { upTo: 3000, rate: 0.03, deduct: 0 },
      { upTo: 12000, rate: 0.10, deduct: 210 },
      { upTo: 25000, rate: 0.20, deduct: 1410 },
      { upTo: 35000, rate: 0.25, deduct: 2660 },
      { upTo: 55000, rate: 0.30, deduct: 4410 },
      { upTo: 80000, rate: 0.35, deduct: 7160 },
      { upTo: Infinity, rate: 0.45, deduct: 15160 }
    ];
    var mb = monthlyBrackets[monthlyBrackets.length - 1];
    for (var i = 0; i < monthlyBrackets.length; i++) if (monthly <= monthlyBrackets[i].upTo){ mb = monthlyBrackets[i]; break; }
    tax = Math.max(0, bonus * mb.rate - mb.deduct);
    var separateTotal = incomeTaxCN(otherIncome, deductions).tax + tax;
    return { separate: separateTotal, merged: merged.tax,
      better: separateTotal <= merged.tax ? 'separate' : 'merged',
      saving: Math.abs(separateTotal - merged.tax) };
  }

  /* --------------------------------------------------------------------------
   * 6. 保险与购房
   * ------------------------------------------------------------------------ */

  /**
   * DIME 法寿险需求：Debt（债务）+ Income（收入替代）+ Mortgage（房贷）+ Education（教育）。
   * 再减去现有资产与已有保额，就是缺口。
   */
  function lifeInsuranceNeed(debts, annualIncome, yearsReplace, mortgage, education, existingAssets, existingCover){
    var debtPart = debts || 0;
    var incomePart = annualIncome * yearsReplace;
    var mortgagePart = mortgage || 0;
    var educationPart = education || 0;
    var need = debtPart + incomePart + mortgagePart + educationPart;
    var gap = Math.max(0, need - (existingAssets || 0) - (existingCover || 0));
    return { need: need, gap: gap, parts: { debt: debtPart, income: incomePart,
      mortgage: mortgagePart, education: educationPart },
      advice: gap > 0 ? '保障缺口 ' + Math.round(gap) + '，优先补定期寿险' : '现有保障基本覆盖' };
  }

  /** 购房承受力：房价收入比与月供收入比。 */
  function housingAffordability(price, downPayment, annualIncome, rate, years, monthlyIncome){
    var loan = Math.max(0, price - downPayment);
    var monthly = mortgagePayment(loan, rate, years);
    var income = monthlyIncome || annualIncome / 12;
    var dti = income > 0 ? monthly / income : Infinity;
    var priceToIncome = annualIncome > 0 ? price / annualIncome : Infinity;
    return { loan: loan, monthlyPayment: monthly, dti: dti,
      priceToIncome: priceToIncome,
      verdict: dti > 0.5 ? '月供压力过大' : (dti > 0.35 ? '偏紧' : '可承受'),
      advice: dti > 0.5 ? '月供超过收入一半，任何意外都会击穿现金流' :
        (priceToIncome > 30 ? '房价收入比偏高，考虑更小的房子或更长租期' : '在常见安全线内') };
  }

  /* --------------------------------------------------------------------------
   * 7. 净资产与配置
   * ------------------------------------------------------------------------ */

  /** 净资产预测：资产按收益率增长，负债按利率增长，每年加储蓄。 */
  function netWorthProjection(assets, debts, annualSaving, assetReturn, debtRate, years){
    var out = [], a = assets, d = debts;
    for (var t = 0; t <= years; t++){
      out.push({ year: t, assets: a, debts: d, netWorth: a - d });
      a = a * (1 + assetReturn) + annualSaving;
      d = d * (1 + debtRate);
    }
    return { series: out, finalNetWorth: out[out.length - 1].netWorth,
      crossoverYear: out.filter(function(x){ return x.netWorth >= 0; })[0] };
  }

  /**
   * 资产配置：按「风险承受能力」给股债比例。
   * 粗略规则：股票比例 ≈ 110 - 年龄，但还要考虑收入稳定性与投资期限。
   */
  function assetAllocation(age, riskTolerance, horizonYears, incomeStability){
    var base = clamp(110 - age, 20, 90);
    var adj = (clamp(riskTolerance, 0, 10) - 5) * 3 +
      (clamp(horizonYears, 0, 40) - 15) * 0.5 +
      (clamp(incomeStability, 0, 1) - 0.5) * 10;
    var equity = clamp(base + adj, 10, 95);
    return { equity: equity, bond: 100 - equity,
      cash: clamp(10 - (equity - 50) * 0.1, 5, 20),
      advice: equity >= 70 ? '偏进取，确认你能承受 30% 以上的回撤' :
        (equity <= 30 ? '偏保守，长期可能跑不过通胀' : '中性配置，适合多数人') };
  }

  /** 大额消费的机会成本：这笔钱如果投资，n 年后是多少。 */
  function opportunityCost(amount, rate, years){
    var fv = futureValue(amount, rate, years);
    return { amount: amount, futureValue: fv, cost: fv - amount,
      advice: '不是说不能花，而是知道它真正的价格：' + round2(fv) };
  }

  /** 50/30/20：必要支出/想要/储蓄。给支出结构打分。 */
  function budgetRule(income, needs, wants, savings){
    var total = needs + wants + savings;
    var pn = income > 0 ? needs / income : 0;
    var pw = income > 0 ? wants / income : 0;
    var ps = income > 0 ? savings / income : 0;
    var score = 0;
    score += pn <= 0.5 ? 0.4 : Math.max(0, 0.4 - (pn - 0.5) * 2);
    score += pw <= 0.3 ? 0.3 : Math.max(0, 0.3 - (pw - 0.3) * 2);
    score += ps >= 0.2 ? 0.3 : Math.max(0, ps / 0.2 * 0.3);
    return { needs: pn, wants: pw, savings: ps, score: clamp(score, 0, 1),
      balanced: Math.abs(total - income) < income * 0.02,
      advice: ps < 0.1 ? '储蓄率太低，先自动转出一笔再花' : (pn > 0.6 ? '必要支出占比过高，收入结构需要调整' : '结构基本健康') };
  }

  /* --------------------------------------------------------------------------
   * 8. 财务健康
   * ------------------------------------------------------------------------ */

  /**
   * 财务健康评分：应急金、负债率、储蓄率、保障、投资分散。
   * 五项各 20 分，短板决定整体——一项为 0，其他再好也脆弱。
   */
  function financialHealth(input){
    var scores = {};
    scores.emergency = clamp((input.emergencyMonths || 0) / 6, 0, 1) * 20;
    scores.debt = clamp(1 - (input.dti || 0) / 0.5, 0, 1) * 20;
    scores.savings = clamp((input.savingsRate || 0) / 0.2, 0, 1) * 20;
    scores.insurance = clamp((input.insuranceCoverage || 0), 0, 1) * 20;
    scores.diversification = clamp((input.diversification || 0), 0, 1) * 20;
    var total = 0, keys = Object.keys(scores);
    for (var i = 0; i < keys.length; i++) total += scores[keys[i]];
    var weakest = keys.slice().sort(function(a, b){ return scores[a] - scores[b]; })[0];
    return { scores: scores, total: total,
      level: total >= 80 ? '稳健' : (total >= 55 ? '基本健康' : '脆弱'),
      weakest: weakest,
      advice: '先补「' + weakest + '」，它决定了你在冲击下会不会崩' };
  }

  /* --------------------------------------------------------------------------
   * 9. 叙事
   * ------------------------------------------------------------------------ */

  function narrateMortgage(m){
    var lines = [];
    lines.push('月供 ' + round2(m.payment) + '，总利息 ' + round2(m.totalInterest) +
      '，利息占本金 ' + (m.totalInterest / (m.totalPaid - m.totalInterest) * 100).toFixed(0) + '%。');
    lines.push('前 5 年还的钱里，大部分是利息；提前还款越早，省得越多。');
    return lines;
  }

  function narrateFI(f){
    var lines = [];
    lines.push('按当前储蓄节奏，大约 ' + f.years + ' 年达到目标 ' + Math.round(f.target) + '。');
    lines.push('储蓄率 ' + (f.savingsRate * 100).toFixed(0) + '%，这是比收益率更可控的变量。');
    return lines;
  }

  function narrateRetirement(r){
    var lines = [];
    lines.push('按 ' + (r.withdrawalRate * 100).toFixed(1) + '% 提取率，' + '历史模拟成功率约 ' +
      (r.successRate * 100).toFixed(0) + '%。');
    if (r.successRate < 0.8) lines.push('低于八成，说明要么降低支出，要么多工作几年，要么接受更高波动。');
    else lines.push('成功率达标，但仍要预留「收益低于预期」的缓冲。');
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 10. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 复利 ---
    chk('复利 100→162.89', Math.abs(futureValue(100, 0.05, 10) - 162.889) < 0.01, futureValue(100, 0.05, 10).toFixed(2));
    chk('现值还原', Math.abs(presentValue(futureValue(100, 0.05, 10), 0.05, 10) - 100) < 1e-9, 'ok');
    chk('年金终值', Math.abs(annuityFV(100, 0.05, 10) - 1257.79) < 0.1, annuityFV(100, 0.05, 10).toFixed(2));
    chk('实际收益率 Fisher', Math.abs(realReturn(0.08, 0.03) - (1.08 / 1.03 - 1)) < 1e-12, realReturn(0.08, 0.03).toFixed(4));
    chk('通胀侵蚀购买力', inflationErosion(10000, 0.03, 10).purchasingPower < 10000, inflationErosion(10000, 0.03, 10).purchasingPower.toFixed(0));
    chk('72 法则', Math.abs(ruleOf72(8) - 9) < 1e-9, ruleOf72(8));

    // --- 房贷 ---
    var mp = mortgagePayment(1000000, 0.049, 30);
    chk('等额本息月供≈5307', Math.abs(mp - 5307.27) < 1, mp.toFixed(2));
    var am = amortization(1000000, 0.049, 30);
    chk('摊还表 360 期', am.rows.length === 360, am.rows.length);
    chk('最后一期余额≈0', am.rows[am.rows.length - 1].balance < 1, am.rows[am.rows.length - 1].balance.toFixed(2));
    chk('总利息为正且合理', am.totalInterest > 800000 && am.totalInterest < 1000000, Math.round(am.totalInterest));
    var ep = equalPrincipal(1000000, 0.049, 30);
    chk('等额本金首月更高', ep.firstPayment > mp, ep.firstPayment.toFixed(0));
    chk('等额本金总利息更少', ep.totalInterest < am.totalInterest, Math.round(ep.totalInterest));

    var pre = prepaymentSaving(1000000, 0.049, 30, 200000, 60);
    chk('提前还款省利息', pre.savedInterest > 0, Math.round(pre.savedInterest));
    chk('提前还款缩短期限', pre.monthsSaved > 0, pre.monthsSaved);

    // --- 债务 ---
    var trap = minimumPaymentTrap(50000, 0.18, 0.05, 3000);
    chk('最低还款拖更久', trap.minimum.months > trap.fixed.months, trap.minimum.months + '>' + trap.fixed.months);
    chk('最低还款利息更多', trap.minimum.interestTotal > trap.fixed.interestTotal, 'ok');

    var debts = [
      { name: '信用卡', balance: 20000, rate: 0.18, min: 600 },
      { name: '消费贷', balance: 50000, rate: 0.08, min: 1200 },
      { name: '朋友借款', balance: 5000, rate: 0, min: 500 }
    ];
    var snow = debtPayoff(debts, 2000, 'snowball');
    var ava = debtPayoff(debts, 2000, 'avalanche');
    chk('雪球先还清小额', snow.payoffOrder[0].name === '朋友借款', snow.payoffOrder[0].name);
    chk('雪崩先还清高息', ava.payoffOrder[0].name === '信用卡', ava.payoffOrder[0].name);
    chk('雪崩总利息更少', ava.totalInterest <= snow.totalInterest + 1e-6,
      ava.totalInterest.toFixed(0) + '<=' + snow.totalInterest.toFixed(0));
    chk('两种方法都能还清', snow.done && ava.done, 'ok');

    // --- 安全垫/FIRE ---
    var ef = emergencyFund(8000, 0.3, 1);
    chk('紧急基金 3-9 个月', ef.months >= 3 && ef.months <= 9, ef.months.toFixed(1));
    chk('紧急基金金额合理', ef.target > 24000, ef.target);

    var fire = fireNumber(120000, 0.04);
    chk('FIRE 数字=300万', fire.number === 3000000, fire.number);
    chk('FIRE 倍数=25', fire.multiplier === 25, fire.multiplier);

    var yfi = yearsToFI(300000, 150000, 200000, 0.07, 0.03);
    chk('FIRE 年限合理', yfi.years > 5 && yfi.years < 40, yfi.years);
    chk('储蓄率=0.5', Math.abs(yfi.savingsRate - 0.5) < 1e-9, yfi.savingsRate);

    var ret = retirementMonteCarlo(2000000, 80000, 30, 0.07, 0.12, 1500, 99);
    chk('退休成功率在0-1', ret.successRate >= 0 && ret.successRate <= 1, ret.successRate.toFixed(2));
    chk('4% 提取率合理', Math.abs(ret.withdrawalRate - 0.04) < 1e-9, ret.withdrawalRate);

    var gap = retirementGap(30, 60, 200000, 5000, 120000, 0.07);
    chk('退休缺口有正有负', isFinite(gap.gap), Math.round(gap.gap));
    chk('所需月储蓄非负', gap.requiredMonthly >= 0, Math.round(gap.requiredMonthly));

    // --- 税 ---
    var tax = incomeTaxCN(200000, 24000);
    chk('应纳税所得额=116000', tax.taxable === 116000, tax.taxable);
    chk('税额=9080', Math.abs(tax.tax - (116000 * 0.1 - 2520)) < 1e-6, tax.tax);
    chk('边际税率10%', tax.marginalRate === 0.10, tax.marginalRate);
    chk('实际税率低于边际', tax.effectiveRate < tax.marginalRate, tax.effectiveRate.toFixed(3));

    var bt = bonusTaxCompare(60000, 150000, 24000);
    chk('年终奖对比给出方案', bt.better === 'separate' || bt.better === 'merged', bt.better);

    // --- 保险/购房 ---
    var ins = lifeInsuranceNeed(500000, 200000, 10, 1000000, 300000, 400000, 200000);
    chk('寿险需求=380万', ins.need === 3800000, ins.need);
    chk('保障缺口为正', ins.gap > 0, Math.round(ins.gap));

    var ha = housingAffordability(3000000, 900000, 300000, 0.049, 30);
    chk('月供收入比可计算', ha.dti > 0, ha.dti.toFixed(2));
    chk('购房给出结论', typeof ha.verdict === 'string', ha.verdict);

    // --- 净资产/配置 ---
    var nw = netWorthProjection(500000, 300000, 100000, 0.07, 0.05, 10);
    chk('净资产序列长度', nw.series.length === 11, nw.series.length);
    chk('净资产增长', nw.finalNetWorth > 500000 - 300000, Math.round(nw.finalNetWorth));

    var aa = assetAllocation(30, 7, 25, 0.8);
    chk('股票+债券=100', Math.abs(aa.equity + aa.bond - 100) < 1e-9, aa.equity + '/' + aa.bond);
    chk('年轻人偏进取', aa.equity > 60, aa.equity);

    var oc = opportunityCost(20000, 0.07, 20);
    chk('机会成本未来值更高', oc.futureValue > oc.amount, oc.futureValue.toFixed(0));

    var bud = budgetRule(20000, 9000, 5000, 6000);
    chk('预算结构合计=1', Math.abs(bud.needs + bud.wants + bud.savings - 1) < 1e-9, 'ok');
    chk('预算评分在0-1', bud.score > 0 && bud.score <= 1, bud.score.toFixed(2));

    var fh = financialHealth({ emergencyMonths: 6, dti: 0.2, savingsRate: 0.25, insuranceCoverage: 0.8, diversification: 0.7 });
    chk('财务健康总分', fh.total > 70, fh.total.toFixed(1));
    chk('财务健康等级', fh.level === '稳健' || fh.level === '基本健康', fh.level);

    // --- 叙事 ---
    chk('房贷叙事非空', narrateMortgage(am).length >= 2, 'ok');
    chk('FIRE 叙事非空', narrateFI(yfi).length >= 2, 'ok');
    chk('退休叙事非空', narrateRetirement(ret).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    futureValue: futureValue, presentValue: presentValue, annuityFV: annuityFV, annuityPV: annuityPV,
    realReturn: realReturn, inflationErosion: inflationErosion, ruleOf72: ruleOf72, yearsToTarget: yearsToTarget,
    mortgagePayment: mortgagePayment, amortization: amortization, equalPrincipal: equalPrincipal,
    prepaymentSaving: prepaymentSaving,
    minimumPaymentTrap: minimumPaymentTrap, debtPayoff: debtPayoff,
    emergencyFund: emergencyFund, fireNumber: fireNumber, yearsToFI: yearsToFI,
    retirementMonteCarlo: retirementMonteCarlo, retirementGap: retirementGap,
    incomeTaxCN: incomeTaxCN, bonusTaxCompare: bonusTaxCompare, CN_BRACKETS: CN_BRACKETS,
    lifeInsuranceNeed: lifeInsuranceNeed, housingAffordability: housingAffordability,
    netWorthProjection: netWorthProjection, assetAllocation: assetAllocation,
    opportunityCost: opportunityCost, budgetRule: budgetRule, financialHealth: financialHealth,
    narrateMortgage: narrateMortgage, narrateFI: narrateFI, narrateRetirement: narrateRetirement,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.PersonalFinance = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
