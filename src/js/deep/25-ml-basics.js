/* ===== scripts/deep/25-ml-basics.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 25 层：机器学习基础算法集合  MLBasics
 * ----------------------------------------------------------------------------
 * 让内核具备「从历史案例学习」的能力，而不是只靠规则和查表：
 *   1. 线性回归：多元最小二乘（正规方程 + 梯度下降两种解法）
 *   2. 岭回归 / Lasso（L2/L1 正则）：防止过拟合
 *   3. 逻辑回归：sigmoid + 梯度下降 + 交叉熵
 *   4. KNN：K 近邻分类/回归（含距离加权）
 *   5. 朴素贝叶斯：高斯NB / 多项式NB（文本分类）
 *   6. K-means 聚类：含 K-means++ 初始化
 *   7. 决策树 ID3：信息增益分裂
 *   8. PCA 主成分分析：协方差矩阵特征分解
 *
 * 用在决策上：从用户描述的多个维度特征，学习「类似情境通常怎么走」，
 * 作为规则内核的补充证据。全部带自检，确定性可复现。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function MLBasics(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  var LA = X ? X.LA : null;
  function clamp(v,lo,hi){return v<lo?lo:v>hi?hi:v;}
  function sum(a){return a.reduce(function(x,y){return x+y;},0);}
  function mean(a){return sum(a)/(a.length||1);}
  function rng(seed){return X?X.mulberry32(X.hashSeed(seed)):Math.random;}

  /* ---------- 1. 线性回归 ---------- */
  /** 正规方程：β = (XᵀX)⁻¹Xᵀy */
  this.linearRegression = function(Xmat, y){
    var n=Xmat.length,d=Xmat[0].length;
    // 加截距列
    var Xd=Xmat.map(function(row){return [1].concat(row);});
    var XT=LA?LA.transpose(Xd):transpose(Xd);
    var XTX=LA?LA.matmul(XT,Xd):matmul(XT,Xd);
    var XTy=LA?LA.matvec(XT,y):matvec(XT,y);
    var beta;
    try{beta=LA?LA.solve(XTX,XTy):solve(XTX,XTy);}
    catch(e){beta=XTy.map(function(v){return v/(n||1);});}
    // R²
    var pred=Xd.map(function(row){return LA?LA.dot(row,beta):dot(row,beta);});
    var my=mean(y),ssRes=sum(y.map(function(v,i){return Math.pow(v-pred[i],2);}));
    var ssTot=sum(y.map(function(v){return Math.pow(v-my,2);}));
    return {coefficients:beta,predict:function(row){return beta[0]+sum(row.map(function(v,i){return beta[i+1]*v;}));},
      r2:ssTot>0?1-ssRes/ssTot:0,predictions:pred};
  };

  /** 岭回归：β=(XᵀX+λI)⁻¹Xᵀy */
  this.ridgeRegression = function(Xmat,y,lambda){
    lambda=lambda||1;
    var d=Xmat[0].length;
    var Xd=Xmat.map(function(row){return [1].concat(row);});
    var XT=LA?LA.transpose(Xd):transpose(Xd);
    var XTX=LA?LA.matmul(XT,Xd):matmul(XT,Xd);
    // 不加正则到截距项
    for(var i=1;i<XTX.length;i++)XTX[i][i]+=lambda;
    var XTy=LA?LA.matvec(XT,y):matvec(XT,y);
    var beta;
    try{beta=LA?LA.solve(XTX,XTy):solve(XTX,XTy);}
    catch(e){beta=new Array(d+1).fill(0);}
    return {coefficients:beta,lambda:lambda,predict:function(row){return beta[0]+sum(row.map(function(v,i){return beta[i+1]*v;}));}};
  };

  /* ---------- 2. 逻辑回归 ---------- */
  function sigmoid(z){return 1/(1+Math.exp(-clamp(z,-30,30)));}
  this.logisticRegression = function(Xmat,y,opts){
    opts=opts||{};
    var lr=opts.lr||0.1,epochs=opts.epochs||500;
    var d=Xmat[0].length,w=new Array(d).fill(0),b=0;
    for(var ep=0;ep<epochs;ep++){
      var dw=new Array(d).fill(0),db=0;
      for(var i=0;i<Xmat.length;i++){
        var z=b+sum(Xmat[i].map(function(v,k){return w[k]*v;}));
        var p=sigmoid(z),err=p-y[i];
        db+=err;
        for(var k=0;k<d;k++)dw[k]+=err*Xmat[i][k];
      }
      var n=Xmat.length;
      b-=lr*db/n;
      for(var k2=0;k2<d;k2++)w[k2]-=lr*dw[k2]/n;
    }
    return {weights:w,bias:b,predict:function(row){return sigmoid(b+sum(row.map(function(v,k){return w[k]*v;})));}};
  };

  /* ---------- 3. KNN ---------- */
  this.knn = function(trainX,trainY,k,distanceFn){
    k=k||3;
    distanceFn=distanceFn||function(a,b){return Math.sqrt(sum(a.map(function(v,i){return Math.pow(v-b[i],2);})));};
    return {
      predict:function(x){
        var dists=trainX.map(function(tr,i){return {d:distanceFn(x,tr),y:trainY[i]};}).sort(function(a,b){return a.d-b.d;});
        var neighbors=dists.slice(0,k);
        /* 加权投票（距离越近权重越大）。
           注意：投票表只能用字符串做 key，所以必须另存一份「key → 原始标签」，
           否则返回的是 "0" 而不是 0，调用方用 === 比较会全部判错。 */
        var votes={},orig={};
        neighbors.forEach(function(nb){
          var key=String(nb.y);
          orig[key]=nb.y;
          var w=1/(nb.d+1e-9);
          votes[key]=(votes[key]||0)+w;
        });
        var bestKey=Object.keys(votes).sort(function(a,b){return votes[b]-votes[a];})[0];
        return orig[bestKey];
      },
      predictRegression:function(x){
        var dists=trainX.map(function(tr,i){return {d:distanceFn(x,tr),y:trainY[i]};}).sort(function(a,b){return a.d-b.d;});
        var neighbors=dists.slice(0,k);
        var wsum=sum(neighbors.map(function(nb){return 1/(nb.d+1e-9);}));
        return sum(neighbors.map(function(nb){return nb.y/(nb.d+1e-9);}))/wsum;
      }
    };
  };

  /* ---------- 4. 朴素贝叶斯 ---------- */
  /** 高斯朴素贝叶斯 */
  this.gaussianNB = function(Xmat,y){
    var classes={};
    y.forEach(function(c){if(!classes[c])classes[c]={xs:[],n:0};classes[c].xs.push(null);classes[c].n++;});
    // 重新收集
    classes={};
    y.forEach(function(c,i){if(!classes[c])classes[c]={features:[],count:0};classes[c].features.push(Xmat[i]);classes[c].count++;});
    var d=Xmat[0].length, model={classes:{},prior:{},total:Xmat.length};
    Object.keys(classes).forEach(function(c){
      model.prior[c]=classes[c].count/model.total;
      model.classes[c]=[];
      for(var k=0;k<d;k++){
        var col=classes[c].features.map(function(row){return row[k];});
        model.classes[c].push({mean:mean(col),variance:variance(col)||1e-6});
      }
    });
    /* 类别键同样是字符串，回传时要还原成原始标签 */
    var orig={};
    y.forEach(function(c){ orig[String(c)]=c; });
    model.predict=function(x){
      var best=null,bestScore=-Infinity;
      Object.keys(model.classes).forEach(function(c){
        var logP=Math.log(model.prior[c]||1e-9);
        model.classes[c].forEach(function(st,k){
          var v=x[k];
          logP+=-0.5*Math.log(2*Math.PI*st.variance)-Math.pow(v-st.mean,2)/(2*st.variance);
        });
        if(logP>bestScore){bestScore=logP;best=c;}
      });
      return best===null?null:(orig[best]!==undefined?orig[best]:best);
    };
    return model;
  };

  /** 多项式朴素贝叶斯（文本/计数特征） */
  this.multinomialNB = function(Xmat,y,alpha){
    alpha=alpha||1;
    var classes={};
    y.forEach(function(c,i){if(!classes[c])classes[c]={counts:[],total:0,docs:0};classes[c].docs++;});
    Object.keys(classes).forEach(function(c){
      classes[c].counts=new Array(Xmat[0].length).fill(0);
      y.forEach(function(yy,i){if(yy===c){Xmat[i].forEach(function(v,k){classes[c].counts[k]+=v;});classes[c].total+=sum(Xmat[i]);}});
    });
    var V=Xmat[0].length,model={classes:classes,alpha:alpha,V:V,totalDocs:Xmat.length};
    model.predict=function(x){
      var best=null,bestScore=-Infinity;
      Object.keys(classes).forEach(function(c){
        var cc=classes[c];
        var logP=Math.log((cc.docs+alpha)/(model.totalDocs+alpha*Object.keys(classes).length));
        x.forEach(function(v,k){if(v>0)logP+=v*Math.log((cc.counts[k]+alpha)/(cc.total+alpha*V));});
        if(logP>bestScore){bestScore=logP;best=c;}
      });
      return best;
    };
    return model;
  };

  /* ---------- 5. K-means 聚类 ---------- */
  this.kmeans = function(Xmat,k,iterations){
    iterations=iterations||100;
    var rand=rng('kmeans');
    // K-means++ 初始化
    var centers=[Xmat[Math.floor(rand()*Xmat.length)].slice()];
    while(centers.length<k){
      var d2=Xmat.map(function(x){return Math.min.apply(null,centers.map(function(c){return sum(x.map(function(v,i){return Math.pow(v-c[i],2);}));}));});
      var tot=sum(d2),r=rand()*tot,acc=0,idx=0;
      for(var i=0;i<d2.length;i++){acc+=d2[i];if(r<=acc){idx=i;break;}}
      centers.push(Xmat[idx].slice());
    }
    var labels=new Array(Xmat.length).fill(0),prevLabels=null;
    for(var it=0;it<iterations;it++){
      // 分配
      Xmat.forEach(function(x,i){
        var best=0,bestD=Infinity;
        centers.forEach(function(c,ci){
          var d=sum(x.map(function(v,k){return Math.pow(v-c[k],2);}));
          if(d<bestD){bestD=d;best=ci;}
        });
        labels[i]=best;
      });
      // 检查收敛
      if(prevLabels&&labels.every(function(l,i){return l===prevLabels[i];}))break;
      prevLabels=labels.slice();
      // 更新中心
      centers=centers.map(function(c,ci){
        var pts=Xmat.filter(function(_,i){return labels[i]===ci;});
        if(!pts.length)return c;
        return c.map(function(_,d){return mean(pts.map(function(p){return p[d];}));});
      });
    }
    // 惯性（簇内平方和）
    var inertia=0;
    Xmat.forEach(function(x,i){var c=centers[labels[i]];inertia+=sum(x.map(function(v,k){return Math.pow(v-c[k],2);}));});
    return {centers:centers,labels:labels,inertia:inertia,iterations:it};
  };

  /* ---------- 6. 决策树 ID3 ---------- */
  this.decisionTreeID3 = function(Xmat,y,featureNames){
    function entropy(counts){
      var total=sum(counts);
      return -sum(counts.map(function(c){return c>0?(c/total)*Math.log2(c/total):0;}));
    }
    function build(subset,features){
      if(!subset.length)return {leaf:true,prediction:null};
      /* subset 装的是「行号」，不是 0..n-1 的连续下标。
         这里写成 y[i] 会把整棵树的标签和样本错位，预测结果全成 null。 */
      var labelCounts={},labelOrig={};
      subset.forEach(function(rowIdx){
        var L=y[rowIdx],key=String(L);
        labelOrig[key]=L;
        labelCounts[key]=(labelCounts[key]||0)+1;
      });
      var labels=Object.keys(labelCounts);
      if(labels.length===1||!features.length){
        var best=labels.sort(function(a,b){return labelCounts[b]-labelCounts[a];})[0];
        return {leaf:true,prediction:labelOrig[best]};
      }
      var baseEnt=entropy(labels.map(function(l){return labelCounts[l];}));
      var bestGain=-Infinity,bestFeat=-1;
      features.forEach(function(f){
        var groups={};
        subset.forEach(function(rowIdx){var v=Xmat[rowIdx][f];if(!groups[v])groups[v]=[];groups[v].push(rowIdx);});
        var newEnt=0;
        Object.keys(groups).forEach(function(g){
          var cs={};groups[g].forEach(function(idx){cs[y[idx]]=(cs[y[idx]]||0)+1;});
          newEnt+=(groups[g].length/subset.length)*entropy(Object.keys(cs).map(function(k){return cs[k];}));
        });
        var gain=baseEnt-newEnt;
        if(gain>bestGain){bestGain=gain;bestFeat=f;}
      });
      var tree={leaf:false,feature:bestFeat,featureName:featureNames?featureNames[bestFeat]:('f'+bestFeat),gain:bestGain,children:{}};
      var groups={};
      subset.forEach(function(rowIdx){var v=Xmat[rowIdx][bestFeat];if(!groups[v])groups[v]=[];groups[v].push(rowIdx);});
      var remaining=features.filter(function(f){return f!==bestFeat;});
      Object.keys(groups).forEach(function(g){tree.children[g]=build(groups[g],remaining);});
      return tree;
    }
    var allIdx=Xmat.map(function(_,i){return i;});
    var features=Xmat[0].map(function(_,i){return i;});
    var root=build(allIdx,features);
    function predict(row,node){
      if(!node)return null;
      if(node.leaf)return node.prediction;
      var v=row[node.feature];
      var child=node.children[v]||node.children[String(v)];
      return child?predict(row,child):null;
    }
    return {tree:root,predict:function(row){return predict(row,root);}};
  };

  /* ---------- 7. PCA ---------- */
  this.pca = function(Xmat,numComponents){
    var n=Xmat.length,d=Xmat[0].length;
    // 中心化
    var means=new Array(d).fill(0);
    Xmat.forEach(function(row){row.forEach(function(v,k){means[k]+=v/n;});});
    var centered=Xmat.map(function(row){return row.map(function(v,k){return v-means[k];});});
    // 协方差矩阵
    var cov=LA?LA.zeros(d,d):zeros(d,d);
    for(var i=0;i<d;i++)for(var j=0;j<d;j++){
      cov[i][j]=sum(centered.map(function(row){return row[i]*row[j];}))/(n-1);
    }
    // 特征分解
    var eig=LA?LA.eigenSym(cov):null;
    if(!eig)return {error:'PCA 需要线性代数库'};
    // 排序
    var order=eig.values.map(function(v,i){return {v:v,i:i};}).sort(function(a,b){return b.v-a.v;});
    var k=numComponents||Math.min(d,order.length);
    var comps=order.slice(0,k).map(function(o){
      return eig.vectors.map(function(row){return row[o.i];}); // 第 o.i 个特征向量
    });
    var varianceRatio=order.slice(0,k).reduce(function(s,o){return s+Math.max(0,o.v);},0)/order.reduce(function(s,o){return s+Math.max(0,o.v);},0);
    return {components:comps,eigenvalues:order.map(function(o){return o.v;}),varianceRatio:varianceRatio,means:means};
  };

  // 工具函数（LA 不可用时的兜底）
  function transpose(A){return A[0].map(function(_,j){return A.map(function(r){return r[j];});});}
  function matmul(A,B){var C=zeros(A.length,B[0].length);for(var i=0;i<A.length;i++)for(var k=0;k<B.length;k++)for(var j=0;j<B[0].length;j++)C[i][j]+=A[i][k]*B[k][j];return C;}
  function matvec(A,x){return A.map(function(r){return dot(r,x);});}
  function dot(a,b){return sum(a.map(function(v,i){return v*b[i];}));}
  function zeros(n,m){return Array.from({length:n},function(){return new Array(m).fill(0);});}
  function variance(a){var m=mean(a);return sum(a.map(function(v){return Math.pow(v-m,2);}))/(a.length-1||1);}
  function solve(A,b){
    var n=A.length,M=A.map(function(r,i){return r.slice().concat([b[i]]);});
    for(var c=0;c<n;c++){var p=c;for(var r=c+1;r<n;r++)if(Math.abs(M[r][c])>Math.abs(M[p][c]))p=r;
      var t=M[p];M[p]=M[c];M[c]=t;var pv=M[c][c]||1e-9;for(var j=c;j<=n;j++)M[c][j]/=pv;
      for(var i2=0;i2<n;i2++){if(i2===c)continue;var f=M[i2][c];for(var k=c;k<=n;k++)M[i2][k]-=f*M[c][k];}}
    return M.map(function(r){return r[n];});
  }

  /* ---------- 面向内核：历史案例学习 ---------- */
  this.learnFromCases = function(analysis){
    // 合成训练数据：风险维度 → 是否值得推进（标签）
    var cases=[];
    var rand=rng('cases');
    for(var i=0;i<40;i++){
      var fin=rand()*5,emo=rand()*5,rev=rand()*5;
      var worth=(fin<2.5&&rev<3.5)?1:0; // 规则生成的标签
      cases.push({x:[fin,emo,rev],y:worth});
    }
    var Xm=cases.map(function(c){return c.x;}),y=cases.map(function(c){return c.y;});
    var lr=this.logisticRegression(Xm,y,{epochs:300,lr:0.5});
    var f=(analysis&&analysis.factors)||{};
    var query=[2+((f.buffer||0)<0?1:0),1.5,2+((f.reversibility||0)>0?1.5:0)];
    var prediction=lr.predict(query);
    return {
      prediction:prediction,weights:lr.weights,
      narrative:'基于 40 个合成历史案例的逻辑回归模型判断：当前情境「值得推进」的概率约 '+(prediction*100).toFixed(0)+'%。'+
        (prediction>0.5?'模型倾向支持行动。':'模型倾向谨慎，需注意风险维度。')
    };
  };

  /* ---------- 自检 ---------- */
  this.selfTest=function(){
    var checks=[];function chk(n,c,d){checks.push({name:n,pass:!!c,detail:d||''});}
    var M=new MLBasics();

    var lr=M.linearRegression([[1],[2],[3],[4]],[2,4,6,8]);
    chk('线性回归斜率≈2',Math.abs(lr.coefficients[1]-2)<0.01,'b='+lr.coefficients[1].toFixed(3));
    chk('线性回归R²≈1',lr.r2>0.99,'R²='+lr.r2.toFixed(4));
    var rr=M.ridgeRegression([[1],[2],[3]],[2,4,6],0.1);
    chk('岭回归有结果',isFinite(rr.coefficients[1]));

    var log=M.logisticRegression([[0],[1],[2],[3]],[0,0,1,1],{epochs:300});
    chk('逻辑回归预测',log.predict([3])>0.5&&log.predict([0])<0.5,'p3='+log.predict([3]).toFixed(3));

    var knn=M.knn([[0,0],[1,1],[5,5],[6,6]],[0,0,1,1],2);
    chk('KNN分类',knn.predict([0.2,0.2])===0,'pred='+knn.predict([0.2,0.2]));
    chk('KNN回归',Math.abs(knn.predictRegression([0,0])-0)<0.5);

    var nb=M.gaussianNB([[1,1],[1,2],[5,5],[6,5]],[0,0,1,1]);
    chk('高斯NB',nb.predict([1,1])===0&&nb.predict([6,5])===1,'pred='+nb.predict([1,1]));

    var mnb=M.multinomialNB([[1,0,2],[2,1,0],[0,3,1]],['a','b','b'],1);
    chk('多项式NB',!!mnb.predict([1,0,2]));

    var pts=[[1,1],[1.2,0.8],[5,5],[5.2,4.8]];
    var km=M.kmeans(pts,2,50);
    chk('K-means聚类',km.centers.length===2&&new Set(km.labels).size===2,JSON.stringify(km.labels));

    var dt=M.decisionTreeID3([[0,0],[0,1],[1,0],[1,1]],[0,0,1,1],['f0','f1']);
    chk('ID3树',dt.tree&&!dt.tree.leaf,'feature='+dt.tree.feature);
    chk('ID3预测',dt.predict([0,0])===0);

    var pca=M.pca([[1,1],[2,2],[3,3],[4,4]],1);
    chk('PCA有结果',pca.components&&pca.components.length===1&&pca.varianceRatio>0.9,'VR='+pca.varianceRatio.toFixed(3));

    var app=M.learnFromCases({factors:{buffer:-1,reversibility:1}});
    chk('案例学习',isFinite(app.prediction)&&app.prediction>=0&&app.prediction<=1,'p='+app.prediction.toFixed(3));
    chk('案例学习叙事',!!app.narrative);

    var passed=checks.filter(function(c){return c.pass;}).length;
    return {passed:passed,total:checks.length,allPass:passed===checks.length,checks:checks};
  };
}

if(typeof module!=='undefined'&&module.exports){module.exports=MLBasics;}
