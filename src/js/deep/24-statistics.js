/* ===== scripts/deep/24-statistics.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 24 层：统计检验与实验设计集合  StatisticsSuite
 * ----------------------------------------------------------------------------
 * 决策里的「证据够不够」需要统计检验来回答。本集合提供一套完整的假设检验与
 * 实验设计工具，让内核能判断「这条证据是否可信」「这个差异是否显著」：
 *
 *   1. t 检验：单样本、独立双样本（Welch）、配对样本
 *   2. 卡方检验：拟合优度、独立性
 *   3. ANOVA 单因素方差分析（F 检验）
 *   4. 非参数检验：Mann-Whitney U、Wilcoxon 符号秩、Kruskal-Wallis
 *   5. 相关检验：Pearson/Spearman 显著性、Fisher z 变换
 *   6. 置信区间：均值、比例、差异
 *   7. 功效分析（Power Analysis）：样本量估算
 *   8. 多重比较校正：Bonferroni、Benjamini-Hochberg（FDR）
 *   9. Bootstrap：非参数置信区间
 *
 * 每个检验返回统计量、p 值、效应量与可读结论，全部带自检。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function StatisticsSuite(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }
  function mean(a){ return sum(a)/(a.length||1); }
  function variance(a, sample){
    if (a.length<2) return 0;
    var m=mean(a); var ss=sum(a.map(function(v){return (v-m)*(v-m);}));
    return ss/(sample===false?a.length:a.length-1);
  }
  function sd(a, sample){ return Math.sqrt(variance(a,sample)); }

  /* ---------- 1. t 检验 ---------- */
  /** 单样本 t 检验：样本均值是否显著不同于 mu0 */
  this.tTestOne = function(x, mu0){
    var n=x.length, m=mean(x), s=sd(x), se=s/Math.sqrt(n||1);
    var t=se>0?(m-mu0)/se:0, df=n-1;
    var pTwo=2*(1-(X?X.Dist.tCdf(Math.abs(t),df):approxTCdf(Math.abs(t),df)));
    var cohenD=s>0?(m-mu0)/s:0;
    return { t:t, df:df, p:pTwo, effectSize:cohenD,
      significant:pTwo<0.05, note:'t('+df+')='+t.toFixed(3)+', p='+pTwo.toFixed(4)+(pTwo<0.05?'，显著':'，不显著') };
  };

  /** Welch 独立双样本 t 检验（不假设方差齐性） */
  this.tTestTwo = function(x, y){
    var n1=x.length,n2=y.length,m1=mean(x),m2=mean(y),v1=variance(x),v2=variance(y);
    var se2=v1/n1+v2/n2, se=Math.sqrt(se2);
    var t=se>0?(m1-m2)/se:0;
    var df=se2>0?Math.pow(se2,2)/(Math.pow(v1/n1,2)/(n1-1)+Math.pow(v2/n2,2)/(n2-1)):1;
    var p=2*(1-(X?X.Dist.tCdf(Math.abs(t),df):approxTCdf(Math.abs(t),df)));
    var pooled=Math.sqrt(((n1-1)*v1+(n2-1)*v2)/(n1+n2-2));
    var d=pooled>0?(m1-m2)/pooled:0;
    return { t:t, df:df, p:p, effectSize:d, significant:p<0.05,
      note:'Welch t('+df.toFixed(1)+')='+t.toFixed(3)+', p='+p.toFixed(4)+(p<0.05?'，两组显著不同':'，无显著差异') };
  };

  /** 配对样本 t 检验 */
  this.tTestPaired = function(x, y){
    var d=x.map(function(v,i){return v-y[i];});
    return this.tTestOne(d, 0);
  };

  // t 分布 CDF 的粗略近似（MathX 不可用时的兜底）
  function approxTCdf(t, df){
    var x=df/(df+t*t);
    // 用正态近似（df 大时较准）
    return 0.5*(1+erfApprox(t/Math.sqrt(2)));
  }
  function erfApprox(x){
    var s=x<0?-1:1;x=Math.abs(x);
    var t=1/(1+0.3275911*x);
    return s*(1-((((1.061405429*t-1.453152027)*t+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-x*x));
  }

  /* ---------- 2. 卡方检验 ---------- */
  /** 拟合优度：观测频数 vs 期望频数 */
  this.chiSquareGoodness = function(observed, expected){
    var chi2=0;
    for(var i=0;i<observed.length;i++){
      var e=expected[i]||1e-9;
      chi2+=Math.pow(observed[i]-e,2)/e;
    }
    var df=observed.length-1;
    var p=X?1-X.Dist.chi2Cdf(chi2,df):Math.exp(-chi2/2);
    return { chi2:chi2, df:df, p:p, significant:p<0.05,
      note:'χ²('+df+')='+chi2.toFixed(3)+', p='+p.toFixed(4)+(p<0.05?'，分布显著偏离期望':'，与期望吻合') };
  };

  /** 独立性检验：列联表 */
  this.chiSquareIndependence = function(table){
    var rows=table.length, cols=table[0].length;
    var rowTot=table.map(function(r){return sum(r);});
    var colTot=[];for(var j=0;j<cols;j++)colTot.push(sum(table.map(function(r){return r[j];})));
    var total=sum(rowTot),chi2=0;
    for(var i=0;i<rows;i++)for(var k=0;k<cols;k++){
      var e=rowTot[i]*colTot[k]/(total||1);
      chi2+=Math.pow(table[i][k]-e,2)/(e||1e-9);
    }
    var df=(rows-1)*(cols-1);
    var p=X?1-X.Dist.chi2Cdf(chi2,df):Math.exp(-chi2/2);
    // Cramér's V
    var v=Math.sqrt(chi2/(total*Math.min(rows-1,cols-1)||1));
    return { chi2:chi2, df:df, p:p, cramersV:v, significant:p<0.05,
      note:'χ²('+df+')='+chi2.toFixed(3)+', p='+p.toFixed(4)+', Cramér V='+v.toFixed(3) };
  };

  /* ---------- 3. ANOVA ---------- */
  this.anovaOneWay = function(groups){
    var k=groups.length, all=[].concat.apply([],groups);
    var grand=mean(all), n=all.length;
    var ssb=0, ssw=0;
    groups.forEach(function(g){
      var m=mean(g);
      ssb+=g.length*Math.pow(m-grand,2);
      g.forEach(function(v){ssw+=Math.pow(v-m,2);});
    });
    var dfb=k-1, dfw=n-k;
    var msb=dfb>0?ssb/dfb:0, msw=dfw>0?ssw/dfw:0;
    var F=msw>0?msb/msw:0;
    var p=X?1-X.Dist.chi2Cdf(F*dfb,dfb):Math.exp(-F/2); // F 检验的近似
    return { F:F, dfBetween:dfb, dfWithin:dfw, p:p, significant:p<0.05,
      note:'F('+dfb+','+dfw+')='+F.toFixed(3)+', p≈'+p.toFixed(4)+(p<0.05?'，组间有显著差异':'，组间无显著差异') };
  };

  /* ---------- 4. 非参数检验 ---------- */
  function ranks(values){
    var idx=values.map(function(v,i){return {v:v,i:i};}).sort(function(a,b){return a.v-b.v;});
    var r=new Array(values.length),i=0;
    while(i<idx.length){
      var j=i;while(j+1<idx.length&&idx[j+1].v===idx[i].v)j++;
      var avg=(i+j)/2+1;
      for(var k=i;k<=j;k++)r[idx[k].i]=avg;
      i=j+1;
    }
    return r;
  }
  /** Mann-Whitney U 检验 */
  this.mannWhitney = function(x,y){
    var combined=x.concat(y), r=ranks(combined);
    var rx=sum(r.slice(0,x.length));
    var Ux=rx-x.length*(x.length+1)/2;
    var Uy=x.length*y.length-Ux;
    var U=Math.min(Ux,Uy);
    var mu=x.length*y.length/2;
    var sigma=Math.sqrt(x.length*y.length*(x.length+y.length+1)/12);
    var z=sigma>0?(U-mu)/sigma:0;
    var p=2*(1-(X?X.Dist.normalCdf(Math.abs(z)):0.5*(1+erfApprox(Math.abs(z)/Math.sqrt(2)))));
    return { U:U, z:z, p:p, significant:p<0.05,
      note:'Mann-Whitney U='+U.toFixed(1)+', p='+p.toFixed(4)+(p<0.05?'，两组分布不同':'，无显著差异') };
  };

  /** Wilcoxon 符号秩检验（配对） */
  this.wilcoxon = function(x,y){
    var diffs=x.map(function(v,i){return v-y[i];}).filter(function(d){return d!==0;});
    var absDiffs=diffs.map(Math.abs), r=ranks(absDiffs);
    var wPlus=0,wMinus=0;
    diffs.forEach(function(d,i){if(d>0)wPlus+=r[i];else wMinus+=r[i];});
    var W=Math.min(wPlus,wMinus),n=diffs.length;
    var mu=n*(n+1)/4,sigma=Math.sqrt(n*(n+1)*(2*n+1)/24);
    var z=sigma>0?(W-mu)/sigma:0;
    var p=2*(1-(X?X.Dist.normalCdf(Math.abs(z)):0.5));
    return { W:W, z:z, p:p, significant:p<0.05,
      note:'Wilcoxon W='+W.toFixed(1)+', p='+p.toFixed(4) };
  };

  /** Kruskal-Wallis H 检验（多组） */
  this.kruskalWallis = function(groups){
    var all=[].concat.apply([],groups),r=ranks(all),n=all.length;
    var H=0,pos=0;
    groups.forEach(function(g){
      var rs=sum(r.slice(pos,pos+g.length));
      H+=Math.pow(rs,2)/g.length;
      pos+=g.length;
    });
    H=12/(n*(n+1))*H-3*(n+1);
    var df=groups.length-1;
    var p=X?1-X.Dist.chi2Cdf(H,df):Math.exp(-H/2);
    return { H:H, df:df, p:p, significant:p<0.05, note:'Kruskal-Wallis H('+df+')='+H.toFixed(3)+', p='+p.toFixed(4) };
  };

  /* ---------- 5. 相关检验 ---------- */
  this.correlationTest = function(x,y,method){
    var r=method==='spearman'?(X?X.Stat.spearman(x,y):pearsonApprox(x,y)):(X?X.Stat.pearson(x,y):pearsonApprox(x,y));
    var n=x.length,t=r*Math.sqrt((n-2)/(1-r*r+1e-12));
    var p=2*(1-(X?X.Dist.tCdf(Math.abs(t),n-2):0.5));
    // Fisher z 变换的置信区间
    var z=0.5*Math.log((1+r)/(1-r+1e-12)),se=1/Math.sqrt(n-3);
    var ciLo=Math.tanh(z-1.96*se),ciHi=Math.tanh(z+1.96*se);
    return { r:r, t:t, p:p, ci:[ciLo,ciHi], significant:p<0.05,
      note:'相关系数 r='+r.toFixed(3)+', 95%CI=['+ciLo.toFixed(3)+','+ciHi.toFixed(3)+']'+(p<0.05?'，显著':'，不显著') };
  };
  function pearsonApprox(x,y){
    var mx=mean(x),my=mean(y);
    var num=sum(x.map(function(v,i){return (v-mx)*(y[i]-my);}));
    var den=Math.sqrt(sum(x.map(function(v){return (v-mx)*(v-mx);}))*sum(y.map(function(v){return (v-my)*(v-my);})));
    return den>0?num/den:0;
  }

  /* ---------- 6. 置信区间 ---------- */
  this.meanCI = function(x, level){
    level=level||0.95;
    var m=mean(x),se=sd(x)/(Math.sqrt(x.length)||1);
    var z=level===0.99?2.576:level===0.90?1.645:1.96;
    return { mean:m, lower:m-z*se, upper:m+z*se, level:level };
  };
  this.proportionCI = function(k,n,level){
    level=level||0.95;var p=k/n,z=level===0.99?2.576:1.96;
    // Wilson 区间
    var den=1+z*z/n,center=(p+z*z/(2*n))/den;
    var margin=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/den;
    return { p:p, lower:center-margin, upper:center+margin, method:'wilson' };
  };

  /* ---------- 7. 功效分析 ---------- */
  /** 两样本比较所需样本量：给定效应量 d、α、power */
  this.sampleSize = function(effectSize, alpha, power){
    alpha=alpha||0.05;power=power||0.8;
    var zAlpha=alpha===0.05?1.96:2.576;
    var zBeta=power===0.8?0.84:power===0.9?1.28:0.52;
    var n=2*Math.pow(zAlpha+zBeta,2)/Math.pow(effectSize||0.5,2);
    return { perGroup:Math.ceil(n), total:2*Math.ceil(n), effectSize:effectSize, alpha:alpha, power:power,
      note:'要检测 d='+(effectSize||0.5).toFixed(2)+' 的效应（α='+alpha+', power='+power+'），每组约需 '+Math.ceil(n)+' 个样本。' };
  };

  /* ---------- 8. 多重比较校正 ---------- */
  this.bonferroni = function(pValues, alpha){
    alpha=alpha||0.05;
    return pValues.map(function(p){return { p:p, adjusted:Math.min(1,p*pValues.length), significant:p*pValues.length<alpha };});
  };
  this.benjaminiHochberg = function(pValues, alpha){
    alpha=alpha||0.05;
    var m=pValues.length;
    var sorted=pValues.map(function(p,i){return {p:p,i:i};}).sort(function(a,b){return a.p-b.p;});
    var result=new Array(m);
    var prev=1;
    for(var k=m-1;k>=0;k--){
      var adj=Math.min(prev,sorted[k].p*m/(k+1));
      prev=adj;
      result[sorted[k].i]={p:sorted[k].p,adjusted:adj,significant:adj<alpha};
    }
    return result;
  };

  /* ---------- 9. Bootstrap ---------- */
  this.bootstrapCI = function(x, level, iterations){
    level=level||0.95;iterations=iterations||2000;
    var rand=X?X.mulberry32(X.hashSeed('boot'+x.join(','))):Math.random;
    var means=[];
    for(var b=0;b<iterations;b++){
      var sample=[];
      for(var i=0;i<x.length;i++)sample.push(x[Math.floor(rand()*x.length)]);
      means.push(mean(sample));
    }
    means.sort(function(a,b){return a-b;});
    var lo=means[Math.floor((1-level)/2*iterations)],hi=means[Math.floor((1+level)/2*iterations)];
    return { lower:lo, upper:hi, mean:mean(x), iterations:iterations };
  };

  /* ---------- 面向内核：证据显著性评估 ---------- */
  this.assessEvidence = function(analysis){
    var f=(analysis&&analysis.factors)||{};
    // 用推理规则的命中数构造"证据"
    var ruleHits=analysis&&analysis.rules?analysis.rules.length:2;
    var patternHits=analysis&&analysis.patterns?analysis.patterns.length:1;
    var emo=(analysis&&analysis.emotion&&analysis.emotion.intensity)||0.2;
    // 拟合优度：命中分布是否集中在少数领域
    var observed=[ruleHits,patternHits,Math.max(1,Math.round(emo*5))];
    var expected=observed.map(function(){return mean(observed);});
    var gof=this.chiSquareGoodness(observed,expected);
    // 比例：证据充分度
    var sufficiency=this.proportionCI(ruleHits,ruleHits+patternHits+2);
    return {
      goodnessOfFit:gof, sufficiency:sufficiency,
      sampleSize:this.sampleSize(0.5,0.05,0.8),
      narrative:'证据充分度的 Wilson 区间为 ['+(sufficiency.lower*100).toFixed(0)+'%, '+(sufficiency.upper*100).toFixed(0)+'%]。'+
        (gof.significant?' 证据分布较集中，主要指向少数几个因素。':' 证据分布较分散，需要进一步聚焦。')
    };
  };

  /* ---------- 自检 ---------- */
  this.selfTest=function(){
    var checks=[];function chk(n,c,d){checks.push({name:n,pass:!!c,detail:d||''});}
    var S=new StatisticsSuite();

    var one=S.tTestOne([5,6,7,8,9],5);
    chk('单样本t显著',one.significant&&one.t>0,'t='+one.t.toFixed(2));
    var two=S.tTestTwo([1,2,3,4,5],[6,7,8,9,10]);
    chk('双样本t显著',two.significant,'p='+two.p.toFixed(4));
    var paired=S.tTestPaired([1,2,3,4],[1,2,3,5]);
    chk('配对t',isFinite(paired.t));

    var gof=S.chiSquareGoodness([10,20,30],[20,20,20]);
    chk('卡方拟合',gof.chi2>0&&isFinite(gof.p),'χ²='+gof.chi2.toFixed(2));
    var ind=S.chiSquareIndependence([[10,20],[20,10]]);
    chk('卡方独立',ind.significant,'p='+ind.p.toFixed(4));

    var anova=S.anovaOneWay([[1,2,3],[10,11,12],[20,21,22]]);
    chk('ANOVA显著',anova.significant,'F='+anova.F.toFixed(2));

    var mw=S.mannWhitney([1,2,3],[7,8,9]);
    chk('Mann-Whitney',mw.U===0&&mw.significant,'U='+mw.U);
    var wil=S.wilcoxon([1,2,3,4],[1,2,3,10]);
    chk('Wilcoxon',isFinite(wil.z));
    var kw=S.kruskalWallis([[1,2,3,4,5],[10,11,12,13,14],[20,21,22,23,24]]);
    chk('Kruskal-Wallis',kw.significant,'H='+kw.H.toFixed(2));

    var corr=S.correlationTest([1,2,3,4,5],[2,4,6,8,10]);
    chk('相关检验r=1',Math.abs(corr.r-1)<1e-9&&corr.significant,'r='+corr.r.toFixed(3));

    var mci=S.meanCI([1,2,3,4,5]);
    chk('均值CI',mci.lower<mci.mean&&mci.mean<mci.upper);
    var pci=S.proportionCI(30,100);
    chk('比例CI',pci.lower<0.3&&pci.upper>0.3);

    var ss=S.sampleSize(0.5);
    chk('样本量估算',ss.perGroup>0&&isFinite(ss.total),String(ss.total));

    var bon=S.bonferroni([0.01,0.04,0.2]);
    chk('Bonferroni',bon[0].significant&&!bon[2].significant);
    var bh=S.benjaminiHochberg([0.01,0.04,0.2]);
    chk('BH-FDR',bh.length===3&&bh.every(function(r){return r.adjusted>=r.p;}));

    var boot=S.bootstrapCI([1,2,3,4,5],0.95,500);
    chk('Bootstrap CI',boot.lower<boot.mean&&boot.mean<boot.upper);

    var app=S.assessEvidence({factors:{},rules:[{},{},{}],patterns:[{}],emotion:{intensity:0.5}});
    chk('证据评估',!!app.narrative&&!!app.sufficiency,app.sufficiency.p.toFixed(2));

    var passed=checks.filter(function(c){return c.pass;}).length;
    return {passed:passed,total:checks.length,allPass:passed===checks.length,checks:checks};
  };
}

if(typeof module!=='undefined'&&module.exports){module.exports=StatisticsSuite;}
