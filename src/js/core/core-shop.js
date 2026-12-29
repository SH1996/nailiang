/* ===== scripts/core-shop.js ===== */
/* ============================================================
   耐良内核 · 小店保本算账（ShopCalc）
   摆摊 / 开小店的第一道题不是「赚不赚」，是「每天卖多少份才不亏」。
   输入：月固定支出、客单价、单份成本、预计日均单量、启动投入
   输出：单份毛利 / 毛利率 / 保本日单量 / 保本日流水 / 月利润 / 回本月数
   ============================================================ */

function ShopCalc(){

  function num(v){
    var x = parseFloat(String(v == null ? '' : v).replace(/[^\d.\-]/g, ''));
    if (!isFinite(x) || x < 0) return 0;
    return Math.min(x, 1e9);
  }

  this.defaults = function(){
    return { fixed:3000, price:8, cost:3.5, vol:100, invest:10000, days:30 };
  };

  this.compute = function(input){
    var d = this.defaults();
    var i = {};
    Object.keys(d).forEach(function(k){
      var raw = input ? input[k] : null;
      i[k] = (raw !== undefined && raw !== null && raw !== '') ? num(raw) : d[k];
    });
    var days = i.days > 0 ? i.days : 30;
    var margin = i.price - i.cost;

    if (!(i.price > 0)) return { ok:false, reason:'先填客单价' };
    if (margin <= 0) return { ok:false, reason:'单份成本不低于售价——卖得越多亏得越多，先调价或换品', price:i.price, cost:i.cost };

    var beDay = Math.ceil((i.fixed / days) / margin);
    var beMonth = Math.ceil(i.fixed / margin);
    var beRevenue = Math.round(beDay * i.price);
    var monthProfit = Math.round(i.vol * days * margin - i.fixed);
    var marginRate = Math.round(margin / i.price * 100);
    var payback = (i.invest > 0 && monthProfit > 0) ? Math.ceil(i.invest / monthProfit) : null;
    var gap = i.vol - beDay;

    return {
      ok: true,
      fixed: i.fixed, price: i.price, cost: i.cost, margin: Math.round(margin * 100) / 100,
      marginRate: marginRate, beDay: beDay, beMonth: beMonth, beRevenue: beRevenue,
      monthProfit: monthProfit, payback: payback, vol: i.vol, gap: gap,
      days: days, invest: i.invest,
      safeRatio: beDay > 0 ? Math.round(i.vol / beDay * 100) : null
    };
  };
}
