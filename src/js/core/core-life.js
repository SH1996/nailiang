/* ===== scripts/core-life.js ===== */
/* ============================================================
   耐良内核 · 人生账本（LifeLedger）
   从出生到终老，把这一生大概率会碰上的大账摊出来，并和用户当前的问题挂钩：
     - 本地人生大账词库：1667 个账目 × 6 档城市 × 5 档生活标准
       = 50010 笔（含 667 笔网络上、手机上的消费）（金额随城市档位和生活标准换算，每个组合都是一笔真实账）
     - 词条命中用户原话里的关键词 → 提高这笔账的可能性、标「跟这次有关」；
       孩子的账要问题里真有孩子并说出具体事，再婚 / 离婚 / 二胎同理
     - 特殊情形（创业 / 离婚 / 二胎 / 留学 / 大病……）触发时额外抬高，
       没触发就不摆出来
     - 主列表（list）按年龄精挑：先估你现在多大，再算每笔账的年龄窗口
       （阶段 + 名目细化），只留离现在 5 年内或跟这次有关的账，
       按「有关 + 离现在近 + 金额大 + 把握」排；终老、丧葬等隔了几十年的账
       不再挤到 30 岁的人面前（items 仍按「碰上的可能」排，供词库浏览与检索）
   AI 模式只拿本地精选主列表做候选（id 固定），负责挑重点、写一句关系，
   排序仍按本地精选分从高到低，不另编名目和金额。
   ============================================================ */

function LifeLedger(){

  var STAGES = [
    { id:'born',   name:'出生' },
    { id:'school', name:'上学' },
    { id:'work',   name:'刚工作' },
    { id:'family', name:'成家' },
    { id:'kids',   name:'养娃' },
    { id:'mid',    name:'中年' },
    { id:'old',    name:'养老' },
    { id:'end',    name:'终老' }
  ];
  var STAGE_NAME = {};
  STAGES.forEach(function(s){ STAGE_NAME[s.id] = s.name; });

  /* 城市档位：金额系数 + 碰上的可能修正 */
  var CITIES = [
    { id:'t1', name:'一线', cost:1.85, pAdj:-2, desc:'北上广深' },
    { id:'t2', name:'新一线', cost:1.45, pAdj:-1, desc:'杭州成都武汉等' },
    { id:'t3', name:'二线', cost:1.00, pAdj:0, desc:'省会与强地级市' },
    { id:'t4', name:'三线', cost:0.78, pAdj:1, desc:'普通地级市' },
    { id:'t5', name:'县城', cost:0.58, pAdj:2, desc:'县城与小镇' },
    { id:'t6', name:'农村', cost:0.42, pAdj:3, desc:'乡镇与农村' }
  ];
  var CITY_BY_ID = {};
  CITIES.forEach(function(c){ CITY_BY_ID[c.id] = c; });
  var CITY_WORDS = [
    ['t1', '一线 北上广深 北京 上海 广州 深圳 首都 魔都 帝都 大城市'],
    ['t2', '新一线 杭州 成都 武汉 南京 苏州 西安 重庆 天津 青岛 长沙 郑州 东莞 宁波 合肥 佛山'],
    ['t3', '二线 省会'],
    ['t4', '三线 地级市'],
    ['t5', '县城 小城 县里 小镇 老家'],
    ['t6', '农村 乡下 村里 种地 务农']
  ];

  /* 生活标准：金额系数；同一笔账在不同标准下是不同的版本 */
  var STDS = [
    { id:'s1', name:'省着过', cost:0.60, desc:'能省则省' },
    { id:'s2', name:'普通',   cost:1.00, desc:'按大多数人来' },
    { id:'s3', name:'体面',   cost:1.50, desc:'不想太将就' },
    { id:'s4', name:'讲究',   cost:2.20, desc:'品质优先' },
    { id:'s5', name:'豪华',   cost:3.50, desc:'不差钱' }
  ];
  var STD_BY_ID = {};
  STDS.forEach(function(s){ STD_BY_ID[s.id] = s; });

  /* 花钱等级：按换算后的常见档位上限粗分四档 */
  var LV_NAME = ['', '轻', '中', '重', '巨'];
  var LV_DESC = ['', '小几万', '十万上下', '几十万', '百万级'];

  /* [id, 名目, 阶段, 常见低(万), 常见高(万), 一生的把握%, 命中词(空格分), 本地一句话, 命中后加几个点, 是否特殊情况] */
  /* 词库数据单独放在 life.js（与 dict.js 一样按需加载），这里只留推演逻辑：
     首屏不必为 5 万笔账等解析；数据到了由 NLData.LIFE_RAW 注入并 rebuild() */
  var RAW = (typeof window !== 'undefined' && window.NLData && window.NLData.LIFE_RAW) || [];

  /* ---------- 手动补充的大账（本机保存，自动并入总账） ----------
     用户自己加 / 改的生活大项：名目、金额区间（万）、阶段、把握、备注。
     不改词库原始数据，只作为「自定义账目」并进 items / 主列表 / 总额 / 分级。 */
  var CUSTOM_KEY = 'nailiang_life_custom_v1';
  var CUSTOM = [];
  function cStore(){
    try { if (typeof localStorage !== 'undefined' && localStorage) return localStorage; } catch (e) {}
    return null;
  }
  function loadCustom(){
    CUSTOM = [];
    try {
      var raw = cStore() ? cStore().getItem(CUSTOM_KEY) : '';
      var arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) arr.forEach(function(o){ var c = normCustom(o); if (c && c.id) CUSTOM.push(c); });
    } catch (e){ CUSTOM = []; }
  }
  function saveCustomStore(){
    try { if (cStore()) cStore().setItem(CUSTOM_KEY, JSON.stringify(CUSTOM)); } catch (e) {}
  }
  function normCustom(o){
    if (!o || typeof o !== 'object') return null;
    var t = clean(o.t, 24);
    if (!t) return null;
    var lo = Number(o.lo), hi = Number(o.hi);
    if (!isFinite(lo) || lo < 0) lo = 0;
    if (!isFinite(hi) || hi < lo) hi = lo;
    if (lo > 100000) lo = 100000;
    if (hi > 100000) hi = 100000;
    var p = clampP(Number(o.p) || 50);
    var stage = STAGE_NAME[o.stage] ? o.stage : (o.stage ? 'mid' : 'mid');
    return {
      id: String(o.id || ''), t: t, lo: roundMoney(lo), hi: roundMoney(hi),
      stage: stage, p: p, note: clean(o.note, 60), custom: true
    };
  }
  function newCustomId(){
    return 'my_' + Date.now().toString(36) + Math.floor(Math.random() * 900 + 100).toString(36);
  }
  function matchCustom(c, q){
    if (!q) return false;
    var t = String(c.t || '').toLowerCase();
    if (!t) return false;
    if (q.indexOf(t) >= 0) return true;
    for (var i = 0; i + 2 <= t.length; i++){
      if (q.indexOf(t.slice(i, i + 2)) >= 0) return true;
    }
    return false;
  }
  function customVariant(c, q, city, std){
    var hit = matchCustom(c, q);
    var p = clampP(c.p + (hit ? 5 : 0));
    var lv = tierOf(c.hi);
    return {
      id: c.id, t: c.t, stage: c.stage, stageName: STAGE_NAME[c.stage] || '中年',
      p: p, pBase: c.p, lv: lv, lvName: LV_NAME[lv], lo: c.lo, hi: c.hi,
      costText: costText(c.lo, c.hi), note: c.note, rel: hit, special: false,
      custom: true, span: AGE_SPAN[c.stage] || [30, 45],
      city: city.id, cityName: city.name, std: std.id, stdName: std.name
    };
  }

  /* ---------- 时间轴：每个阶段大致对应多少岁 ----------
     用来判断一笔账「离现在有多远」。主列表只留离现在近的账，
     终老、出生这些隔了几十年的账不再挤到前面。 */
  var AGE_SPAN = {
    born:[0,6], school:[6,22], work:[18,26], family:[25,36],
    kids:[28,45], mid:[38,58], old:[55,82], end:[70,95]
  };
  var AGE_WORDS = [
    [/孩子.{0,3}(结婚|婚房|婚礼|成家)/, 55],
    [/孩子.{0,3}(上大学|大学|留学|考研)/, 48],
    [/孩子.{0,3}(上高中|高中|高考)/, 44],
    [/刚毕业|应届|校招|实习|第一份工作|刚工作|大学毕业/, 23],
    [/刚结婚|新婚|领证|订婚|结婚|婚礼|彩礼|嫁妆/, 28],
    [/备孕|怀孕|产检|孕检|月子|待产|生孩子|生娃/, 30],
    [/孩子.{0,2}上幼儿园|孩子.{0,2}幼儿园|带娃/, 33],
    [/孩子.{0,2}上小学|孩子.{0,2}小学|学区房/, 36],
    [/孩子.{0,2}上初中|孩子.{0,2}初中/, 41],
    [/孩子.{0,2}上高中|孩子.{0,2}高中/, 44],
    [/孩子.{0,2}上大学|孩子.{0,2}大学|孩子.{0,2}留学/, 48],
    [/退休|退休金/, 62],
    [/奔三|三十出头/, 31],
    [/奔四|四十出头/, 41],
    [/奔五|五十出头/, 51],
    [/奔六|六十出头/, 61]
  ];
  /* 问题里没提年龄、也没对上账时，按主题猜这个人大概处在哪一段 */
  var TOPIC_STAGE = [
    ['kids',   /生孩子|生娃|怀孕|备孕|月子|育儿|带娃|奶粉|孩子|儿子|女儿|幼儿园|小学|学区房|补习|二胎|托育/],
    ['family', /结婚|婚礼|彩礼|嫁妆|订婚|领证|相亲|对象|恋爱|买房|房贷|装修|买车|搬家/],
    ['work',   /辞职|离职|裸辞|跳槽|换工作|工作|上班|工资|加班|副业|失业|裁员|实习|毕业|应届|校招|打工|老板|同事/],
    ['mid',    /中年|转行|创业|开店|合伙|生意|投资|理财|保险|体检|父母|老人/],
    ['old',    /养老|退休|退休金|晚年|养生|广场舞/],
    ['end',    /去世|丧事|葬礼|后事|墓地|临终/],
    ['school', /高考|考研|留学|上大学|学费|读书|专业|志愿/],
    ['born',   /产检|孕期|试管婴儿|新生儿/]
  ];

  function stageMid(id){
    var s = AGE_SPAN[id] || [30, 45];
    return Math.round((s[0] + s[1]) / 2);
  }
  function ageInfoOf(question){
    var q = String(question || '');
    var re = /(\d{2})\s*岁/g, m, other = null, own = null;
    var kin = /(?:妈|爸|母|父|老婆|老公|爱人|对象|岳|婆|公|爷|奶|外婆|外公|孩子|儿子|女儿|娃|宝宝|哥|姐|弟|妹|他|她|朋友|同事|同学|领导|老师)/;
    while ((m = re.exec(q))){
      var n = Number(m[1]);
      if (n < 1 || n > 100) continue;
      var pre = q.slice(Math.max(0, m.index - 4), m.index);
      if (kin.test(pre)){ if (other == null) other = n; continue; }
      if (n >= 14 && n <= 88 && own == null) own = n;
    }
    if (own != null) return { age: own, src: '你说自己 ' + own + ' 岁' };
    if (other != null){
      var g = Math.max(22, Math.min(62, other - 28));
      return { age: g, src: '按家人 ' + other + ' 岁推算你约 ' + g + ' 岁' };
    }
    for (var i = 0; i < AGE_WORDS.length; i++){
      var hit = q.match(AGE_WORDS[i][0]);
      if (hit) return { age: AGE_WORDS[i][1], src: '按「' + hit[0] + '」推算' };
    }
    return { age: null, src: '' };
  }
  function topicStageOf(q){
    for (var i = 0; i < TOPIC_STAGE.length; i++){
      if (TOPIC_STAGE[i][1].test(q)) return TOPIC_STAGE[i][0];
    }
    return '';
  }
  /* 一笔账离现在的年龄差：0 = 眼下这几年；dir 表示在前方还是已经过了 */
  function timeOf(span, age){
    var sp = span || [30, 45];
    if (age < sp[0]) return { dist: sp[0] - age, dir: 'ahead' };
    if (age > sp[1]) return { dist: age - sp[1], dir: 'past' };
    return { dist: 0, dir: 'now' };
  }
  function whenText(dist, dir){
    if (dist === 0) return '眼下这几年';
    if (dir === 'ahead') return dist <= 1 ? '一两年内' : '约 ' + dist + ' 年后';
    return dist <= 2 ? '刚过去' : dist + ' 年前';
  }
  /* 精选分：跟这次有关 + 离现在近 + 金额大 + 本来概率高
     （只用来排主列表，不改变词库里「碰上的可能」） */
  function pickScore(x, dist){
    return (x.rel ? 0.55 : 0) +
      0.50 / (1 + dist / 8) +
      0.40 * Math.min(1, Math.log(1 + x.hi) / Math.log(121)) +
      0.08 * x.p / 100;
  }

  function fmtNum(n){
    if (n >= 10) return String(Math.round(n));
    var s = (Math.round(n * 10) / 10).toFixed(1);
    return s.replace(/\.0$/, '');
  }
  function costText(lo, hi){ return fmtNum(lo) + '–' + fmtNum(hi) + ' 万'; }
  function tierOf(hi){ return hi <= 3 ? 1 : hi <= 15 ? 2 : hi <= 80 ? 3 : 4; }
  function roundMoney(v){
    if (v >= 100) return Math.round(v / 5) * 5;
    if (v >= 10) return Math.round(v);
    return Math.round(v * 10) / 10;
  }
  function roundTotal(n){
    if (n >= 1000) return Math.round(n / 50) * 50;
    if (n >= 100) return Math.round(n / 10) * 10;
    if (n >= 10) return Math.round(n);
    return Math.round(n * 10) / 10;
  }
  function clean(v, max){
    var s = String(v == null ? '' : v).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    if (max && s.length > max) s = s.slice(0, max - 1) + '…';
    return s;
  }
  function clampP(p){ return Math.max(1, Math.min(99, Math.round(p))); }

  /* 词库解析：数据可能在 life.js 里稍后才到（到了由 hydrate 再调一次 rebuild） */
  var BASES = [], BASE_BY_ID = {}, LIBSIZE = 0;
  function rebuild(){
    BASES = RAW.map(function(r){
      var kw = String(r[6] || '').split(/\s+/).filter(function(x){ return !!x; });
      var b = {
        id: r[0], t: r[1], stage: r[2], stageName: STAGE_NAME[r[2]] || '',
        lo: r[3], hi: r[4], p: r[5], kw: kw, note: r[7] || '',
        add: r[8] || 0, special: !!r[9]
      };
      b.span = spanOf(b);
      return b;
    });
    BASE_BY_ID = {};
    BASES.forEach(function(b){ BASE_BY_ID[b.id] = b; });
    /* 词库规模 = 账目数 × 城市档 × 生活标准档 */
    LIBSIZE = BASES.length * CITIES.length * STDS.length;
  }
  loadCustom();
  rebuild();

  /* 按当前档位把一个基础账目换算成一笔具体的账 */
  function variantOf(b, city, std, hit){
    var lo = roundMoney(b.lo * city.cost * std.cost);
    var hi = roundMoney(b.hi * city.cost * std.cost);
    if (hi < lo) hi = lo;
    var pBase = clampP(b.p + city.pAdj);
    var rel = !!(hit && b.add > 0);
    var p = rel ? clampP(pBase + b.add) : pBase;
    var lv = tierOf(hi);
    return {
      id: b.id, t: b.t, stage: b.stage, stageName: b.stageName,
      p: p, pBase: pBase, lv: lv, lvName: LV_NAME[lv], lo: lo, hi: hi,
      costText: costText(lo, hi), note: b.note, rel: rel, special: b.special,
      span: b.span,
      city: city.id, cityName: city.name, std: std.id, stdName: std.name
    };
  }

  /* 每笔账按名目细化的年龄窗口：同一阶段里，「孩子婚房」是 50 岁后的事，
     「孩子奶粉」是 30 岁前后的事，不能都按一个阶段年龄段算 */
  function spanOf(b){
    var t = b.t;
    /* 学区房、择校是家长视角的账，不是自己上学时的账 */
    if (/学区房|择校/.test(t)) return [30, 48];
    if (b.stage === 'kids'){
      if (/婚房|婚礼|彩礼|嫁妆|结婚/.test(t)) return [52, 62];
      if (/大学|留学|读研|深造|游学|交换/.test(t)) return [45, 54];
      if (/创业|买车|工作|租房|待业|生娃|帮衬|孙/.test(t)) return [48, 60];
      if (/二胎/.test(t)) return [30, 42];
      if (/奶粉|婴幼儿|童装|童鞋|儿童床|幼儿园|早教|托育|育儿嫂|疫苗|看病|住院|生日会|玩具|重疾|涂氟|窝沟|近视防控|感统|脊柱|青春期|网课|文具|书包|接送|夏令营|研学|考级|乐器|旅行|教育金|延时|心理咨询|近视手术|学习桌/.test(t)) return [30, 45];
      return [32, 47];
    }
    if (b.stage === 'school'){
      if (/读研|考研|研究生/.test(t)) return [22, 27];
      if (/留学|交换生|海外游学/.test(t)) return [18, 26];
      if (/大学|成人本科|在职|MBA|社团/.test(t)) return [18, 23];
      return [6, 18];
    }
    if (b.stage === 'work' && /投资|股票|基金|理财|担保|借钱|暴雷|虚拟货币|合约/.test(t)) return [26, 45];
    if (b.stage === 'family'){
      if (/离婚|再婚|二婚|重组/.test(t)) return [32, 48];
      if (/第二套|二套|换房|改善/.test(t)) return [38, 52];
      if (/老家盖房|老家翻修/.test(t)) return [36, 55];
    }
    if (b.stage === 'born'){
      if (/二胎|试管|冻卵|领养|双胞胎|单亲|高龄/.test(t)) return [28, 40];
    }
    return AGE_SPAN[b.stage] || [30, 45];
  }

  /* 命中词里只算主语、不算内容的词；带这些主语的账目要再对上一个具体事才算命中 */
  var SUBJ_WORDS = /^(孩子|子女|儿子|女儿|娃|宝宝|孙|孙子|孙女)$/;
  /* 名目带这些主体时，问题里也得点到；光是一个泛词撞上不算 */
  var KID_WORDS = /孩子|子女|儿子|女儿|娃|宝宝|孙|小孩|闺女|二胎|备孕|怀孕|月子|生育|生娃/;
  var SUBJ_GATES = [
    [/再婚|二婚|重组/, /再婚|二婚|重组/],
    [/离婚|抚养费/, /离婚|抚养/],
    [/二胎/, /二胎|第二胎/],
    [/试管|冻卵|领养|双胞胎|单亲/, /试管|冻卵|领养|双胞胎|单亲/]
  ];
  function matchBase(b, q){
    var hit = false, content = false;
    for (var i = 0; i < b.kw.length; i++){
      var w = b.kw[i].toLowerCase();
      if (w && q.indexOf(w) >= 0){
        hit = true;
        if (!SUBJ_WORDS.test(w)) content = true;
      }
    }
    if (!hit) return false;
    /* 只撞上「孩子 / 子女」这类主语词、没说具体哪件事，不算命中 */
    if (!content) return false;
    /* 孩子的账，问题里得真有孩子在说 */
    var kidItem = b.stage === 'kids' || /孩子|子女|孙/.test(b.t);
    if (kidItem && !KID_WORDS.test(q)) return false;
    for (var g = 0; g < SUBJ_GATES.length; g++){
      if (SUBJ_GATES[g][0].test(b.t) && !SUBJ_GATES[g][1].test(q)) return false;
    }
    return true;
  }

  /* 从问题里推断城市档位与生活标准；没提就按「二线 · 普通」 */
  function inferProfile(question){
    var q = String(question || '').toLowerCase();
    var cityId = '', cityPos = 1e9, stdId = '';
    for (var i = 0; i < CITY_WORDS.length; i++){
      var ws = CITY_WORDS[i][1].split(' ');
      for (var j = 0; j < ws.length; j++){
        var at = q.indexOf(ws[j].toLowerCase());
        if (at >= 0 && at < cityPos){ cityPos = at; cityId = CITY_WORDS[i][0]; }
      }
    }
    var stds = [
      ['s1', '省钱 省着 紧巴巴 预算少 没钱 拮据 凑合 便宜'],
      ['s5', '豪华 奢侈 顶级 不差钱 高端 豪宅'],
      ['s4', '讲究 品质 精致 高端 中高端'],
      ['s3', '体面 像样 好一点 不将就 宽裕']
    ];
    for (var k = 0; k < stds.length && !stdId; k++){
      var sw = stds[k][1].split(' ');
      for (var m = 0; m < sw.length; m++){
        if (q.indexOf(sw[m].toLowerCase()) >= 0){ stdId = stds[k][0]; break; }
      }
    }
    return {
      city: CITY_BY_ID[cityId] || CITY_BY_ID['t3'],
      std: STD_BY_ID[stdId] || STD_BY_ID['s2'],
      inferred: true
    };
  }

  var PREF = null;   /* 用户手动选过的档位：之后的问题都按它算 */
  this.setProfile = function(p){
    if (p && CITY_BY_ID[p.city] && STD_BY_ID[p.std]) PREF = { city: p.city, std: p.std };
    else PREF = null;
  };
  function resolveProfile(question, profile){
    if (profile && (profile.city || profile.std)){
      var c = (profile.city && CITY_BY_ID[profile.city]) || CITY_BY_ID['t3'];
      var s = (profile.std && STD_BY_ID[profile.std]) || STD_BY_ID['s2'];
      return { city: c, std: s, inferred: false };
    }
    if (PREF) return { city: CITY_BY_ID[PREF.city], std: STD_BY_ID[PREF.std], inferred: false };
    return inferProfile(question);
  }

  /* ---------- 按用户原话算一次：命中词抬高可能，排序按「碰上的可能」从高到低 ----------
     主列表（list）另按「离现在近 + 金额大 + 跟这次有关」精挑：
     先定这个人大概多大（自己说的 > 家人岁数推算 > 对上的账所在阶段 > 问题主题 > 30 岁），
     只留离现在 5 年内的账，把终老、上学、出生这些隔了几十年的账请出主列表。 */
  this.build = function(question, analysis, profile){
    var q = String(question || '').toLowerCase();
    var pf = resolveProfile(question, profile);
    var city = pf.city, std = pf.std;
    var items = BASES.map(function(b){
      return variantOf(b, city, std, matchBase(b, q));
    });
    CUSTOM.forEach(function(c){ items.push(customVariant(c, q, city, std)); });
    items.sort(function(a, b){
      return b.p - a.p || b.hi - a.hi || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });

    var rels = items.filter(function(x){ return x.rel; });

    /* 定锚点年龄：年龄差决定一笔账「离得近不近」 */
    var ai = ageInfoOf(question);
    var anchor = ai.age, anchorSrc = ai.src;
    if (anchor == null && rels.length){
      var cnt = {};
      rels.forEach(function(x){ cnt[x.stage] = (cnt[x.stage] || 0) + 1; });
      var bestStage = '', bestN = 0;
      for (var st in cnt){ if (cnt[st] > bestN){ bestN = cnt[st]; bestStage = st; } }
      if (bestStage){
        anchor = stageMid(bestStage);
        anchorSrc = '按这次对上的账落在「' + STAGE_NAME[bestStage] + '」阶段推算';
      }
    }
    if (anchor == null){
      var ts = topicStageOf(question);
      if (ts){ anchor = stageMid(ts); anchorSrc = '按问题提到的主题推算'; }
    }
    if (anchor == null){ anchor = 30; anchorSrc = '没提年龄，按 30 岁左右先估'; }

    items.forEach(function(x){
      var t = timeOf(x.span, anchor);
      x.dist = t.dist;
      x.dir = t.dir;
      /* 跟这次有关的账多半就发生在眼前；阶段标得偏了也只说「跟这次同期」，不写「N 年前」误导 */
      x.when = (x.rel && t.dist > 0) ? '跟这次同期' : whenText(t.dist, t.dir);
      x.score = pickScore(x, t.dist) + (x.custom ? 0.7 : 0);
    });

    var rankedRels = rels.slice();
    rankedRels.sort(function(a, b){
      return b.score - a.score || b.hi - a.hi || b.p - a.p;
    });

    /* 主列表候选池 = 跟这次有关、且不在几十年外的  ∪ 离现在 5 年内、不是特殊情形的账
       （离婚 / 创业失败 / 大病 / 留学这些特殊情况，只有问题对上了才摆出来）
       按精选分取前 14，最近的、金额最大的排最上面 */
    var NEAR = 5, PICK = 14, REL_FAR = 15;
    var pool = items.filter(function(x){
      if (x.custom) return true;
      if (x.rel) return x.dist <= REL_FAR;
      return !x.special && x.dist <= NEAR;
    });
    /* 问题本身就是问很远的那件事（如给老人看墓地）：相关账全放回来 */
    if (!pool.some(function(x){ return x.rel; })){
      rels.forEach(function(x){ if (pool.indexOf(x) < 0) pool.push(x); });
    }
    pool.sort(function(a, b){
      return b.score - a.score || b.hi - a.hi || b.p - a.p || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
    var list = pool.slice(0, PICK);

    var tierCount = [0, 0, 0, 0];
    var sumLo = 0, sumHi = 0;
    items.forEach(function(x){
      tierCount[x.lv - 1]++;
      sumLo += x.pBase * x.lo / 100;
      sumHi += x.pBase * x.hi / 100;
    });

    var totalLo = roundTotal(sumLo);
    var totalHi = roundTotal(sumHi);
    var lead;
    if (rels.length){
      var names = rankedRels.slice(0, 4).map(function(x){ return x.t; });
      var relLine = rels.length <= 8
        ? '和这次决定直接相关的有 ' + rels.length + ' 笔：' + names.join('、') + (rels.length > 4 ? ' 等' : '') + '。'
        : '和这次决定挂上钩的大账有 ' + rels.length + ' 笔，最靠前的几笔是：' + names.join('、') + ' 等。';
      lead = '按本地人生账本粗估，这一生要过手的大账约 ' + totalLo + '–' + totalHi + ' 万。' + relLine;
    } else {
      var topNames = list.slice(0, 3).map(function(x){ return x.t; });
      lead = '按本地人生账本粗估，这一生要过手的大账约 ' + totalLo + '–' + totalHi + ' 万。' +
        '离你现在最近、金额又大的账是' + topNames.join('、') + '；按你问的这件事，暂时没对上特别的大账。';
    }

    return {
      lead: lead,
      items: items,
      list: list,
      rels: rankedRels.slice(0, 8).map(function(x){ return x.id; }),
      nRel: rels.length,
      age: anchor,
      ageSrc: anchorSrc,
      tierCount: tierCount,
      totalLo: totalLo,
      totalHi: totalHi,
      count: LIBSIZE,
      baseCount: BASES.length,
      customCount: CUSTOM.length,
      custom: CUSTOM.map(function(c){ return { id:c.id, t:c.t, lo:c.lo, hi:c.hi, stage:c.stage, p:c.p, note:c.note }; }),
      profile: {
        city: city.id, cityName: city.name, std: std.id, stdName: std.name,
        cityDesc: city.desc, stdDesc: std.desc, inferred: pf.inferred
      },
      ai: false,
      picks: null
    };
  };

  /* ---------- AI 回来后的合并：只收词库里有的 id；排序仍按「离现在近 + 金额大 + 相关」 ---------- */
  this.mergeAi = function(life, raw){
    if (!life) return null;
    var out = {
      lead: life.lead,
      items: life.items,
      list: life.list,
      rels: life.rels,
      nRel: life.nRel,
      age: life.age,
      ageSrc: life.ageSrc,
      tierCount: life.tierCount,
      totalLo: life.totalLo,
      totalHi: life.totalHi,
      count: life.count,
      baseCount: life.baseCount,
      customCount: life.customCount || 0,
      custom: life.custom || [],
      profile: life.profile,
      ai: false,
      picks: null,
      aiRaw: null
    };
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.picks)) return out;
    var byId = {};
    out.items.forEach(function(x){ byId[x.id] = x; });
    var whyById = {}, pickIds = [];
    raw.picks.forEach(function(p){
      if (!p || typeof p !== 'object') return;
      var id = String(p.id || '').trim();
      if (!id || whyById[id] || !byId[id] || pickIds.length >= 8) return;
      var bx = byId[id];
      /* 离现在几十年的远方账（又不是跟这次有关的），AI 点名也不往主列表里拉 */
      if (!bx.rel && typeof bx.dist === 'number' && bx.dist > 15) return;
      pickIds.push(id);
      whyById[id] = clean(p.why, 48);
    });
    /* 少于 3 笔说明这次 AI 没认真给，视作没给，回退本地 */
    if (pickIds.length < 3) return out;

    var lead = clean(raw.lead, 90);
    if (lead) out.lead = lead;
    out.ai = true;
    out.picks = pickIds;
    out.aiRaw = { lead: lead, picks: raw.picks.map(function(p){
      return { id: p.id, why: p.why };
    }) };

    /* 展示集合 = 本地精挑的 ∪ AI 点名的，按精选分从高到低
       （AI 只能在本地候选里挑，所以不会再冒出隔了几十年的远方账） */
    var shown = {}, list = [];
    function add(x){
      if (!x || shown[x.id]) return;
      shown[x.id] = 1;
      var it = {};
      Object.keys(x).forEach(function(k){ it[k] = x[k]; });
      if (whyById[x.id]) it.why = whyById[x.id];
      list.push(it);
    }
    (out.list || []).forEach(add);
    pickIds.forEach(function(id){ add(byId[id]); });
    if (list.length < 10){
      out.items.slice(0, 10).forEach(function(x){ if (x.dist <= 8) add(x); });
    }
    list.sort(function(a, b){
      return (b.score || 0) - (a.score || 0) || b.hi - a.hi || b.p - a.p;
    });
    out.list = list.slice(0, 20);
    return out;
  };

  /* ---------- 全词库检索：在 1 万多笔组合里按名目 / 阶段 / 说明找 ---------- */
  /* opts: { city:'' , std:'', stage:'', limit:240, hitOnly:false } */
  this.search = function(keyword, opts){
    opts = opts || {};
    var q = String(keyword || '').toLowerCase().trim();
    var words = q.split(/\s+/).filter(function(x){ return !!x; });
    var cityList = (opts.city && CITY_BY_ID[opts.city]) ? [CITY_BY_ID[opts.city]] : CITIES;
    var stdList = (opts.std && STD_BY_ID[opts.std]) ? [STD_BY_ID[opts.std]] : STDS;
    var limit = opts.limit || 240;
    var total = 0, out = [];
    for (var i = 0; i < BASES.length; i++){
      var b = BASES[i];
      if (opts.stage && b.stage !== opts.stage) continue;
      var hay = (b.t + ' ' + b.note + ' ' + b.stageName + ' ' + b.kw.join(' ')).toLowerCase();
      var ok = true;
      for (var w = 0; w < words.length; w++){
        if (hay.indexOf(words[w]) < 0){ ok = false; break; }
      }
      if (!ok) continue;
      for (var c = 0; c < cityList.length; c++){
        for (var s = 0; s < stdList.length; s++){
          total++;
          if (out.length < limit){
            out.push(variantOf(b, cityList[c], stdList[s], false));
          }
        }
      }
    }
    if (!opts.city && !opts.std){
      CUSTOM.forEach(function(c){
        if (opts.stage && c.stage !== opts.stage) return;
        var hay = (c.t + ' ' + c.note + ' ' + (STAGE_NAME[c.stage] || '')).toLowerCase();
        for (var w2 = 0; w2 < words.length; w2++){ if (hay.indexOf(words[w2]) < 0) return; }
        total++;
        if (out.length < limit) out.push(customVariant(c, '', CITY_BY_ID['t3'], STD_BY_ID['s2']));
      });
    }
    out.sort(function(a, b){ return b.p - a.p || b.hi - a.hi; });
    return { total: total, items: out, limit: limit, keyword: q };
  };

  /* ---------- 展开全量：按当前档位的把握排序，每个账目紧跟它的 30 个档位版本 ---------- */
  this.expand = function(stage, profile){
    var pf = resolveProfile('', profile);
    var bases = BASES.filter(function(b){ return !stage || b.stage === stage; });
    var order = bases.map(function(b){
      return { b: b, p: clampP(b.p + pf.city.pAdj) };
    });
    order.sort(function(x, y){
      return y.p - x.p || y.b.hi - x.b.hi || (x.b.id < y.b.id ? -1 : x.b.id > y.b.id ? 1 : 0);
    });
    var items = [];
    order.forEach(function(o){
      for (var c = 0; c < CITIES.length; c++){
        for (var t = 0; t < STDS.length; t++){
          items.push(variantOf(o.b, CITIES[c], STDS[t], false));
        }
      }
    });
    var pf2 = resolveProfile('', profile);
    CUSTOM.forEach(function(c){
      if (stage && c.stage !== stage) return;
      items.push(customVariant(c, '', pf2.city, pf2.std));
    });
    return { total: items.length, items: items, expanded: true };
  };

  /* 词库的总量与各阶段分布 */
  this.meta = function(){
    var stages = STAGES.map(function(s){
      var n = BASES.filter(function(b){ return b.stage === s.id; }).length;
      return { id: s.id, name: s.name, count: n, variants: n * CITIES.length * STDS.length };
    });
    return {
      size: LIBSIZE,
      baseCount: BASES.length,
      cityCount: CITIES.length,
      stdCount: STDS.length,
      stages: stages,
      cities: CITIES.slice(),
      stds: STDS.slice()
    };
  };

  /* 给 AI 第 3 步的候选清单（id 固定，AI 只能从中挑）
     候选来自主列表「离现在近 + 金额大 + 跟这次有关」的精选，再补几笔词库里概率高的 */
  this.aiShortlist = function(life){
    if (!life || !life.items) return '';
    var seen = {};
    var picked = [];
    function take(x){
      if (!x || seen[x.id] || picked.length >= 20) return;
      seen[x.id] = 1;
      picked.push(x);
    }
    (life.list || []).forEach(take);
    life.items.slice(0, 6).forEach(take);
    var lines = [];
    lines.push('【本地人生账本词库 · 这一生会碰上的大账（只能从下面挑 id，不许编新名目或金额）】');
    if (life.profile) lines.push('当前按「' + life.profile.cityName + ' · ' + life.profile.stdName + '」换算金额；词库共 ' + life.count + ' 笔。');
    if (life.age) lines.push('已按约 ' + life.age + ' 岁的视角挑账：离现在近、金额大、跟这次有关的排在前面。');
    picked.forEach(function(x){
      lines.push('- ' + x.id + '｜' + x.t + '｜碰上可能 ' + x.p + '%｜等级' + x.lvName + '｜' + x.costText +
        '｜' + x.stageName + (x.when ? '｜' + x.when : '') + (x.rel ? '｜跟这次有关' : ''));
    });
    lines.push('请从上面挑 6~8 笔：至少 2 笔「跟这次有关」的，加上离现在近、金额大的几笔；按离现在近 + 金额大 + 跟这次有关排。');
    return lines.join('\n');
  };

  /* ---------- 手动补充账目 API ---------- */
  this.customList = function(){
    return CUSTOM.map(function(c){
      return { id:c.id, t:c.t, lo:c.lo, hi:c.hi, stage:c.stage, stageName:STAGE_NAME[c.stage] || '', p:c.p, note:c.note };
    });
  };
  this.saveCustom = function(o){
    var c = normCustom(o);
    if (!c) return { ok:false, error:'先写一个名目' };
    if (!c.id){
      c.id = newCustomId();
      if (CUSTOM.length >= 50) return { ok:false, error:'最多先记 50 笔' };
      CUSTOM.push(c);
    } else {
      var idx = -1;
      for (var i = 0; i < CUSTOM.length; i++) if (CUSTOM[i].id === c.id){ idx = i; break; }
      if (idx < 0) return { ok:false, error:'这笔账已经不在了' };
      CUSTOM[idx] = c;
    }
    saveCustomStore();
    return { ok:true, item:{ id:c.id, t:c.t, lo:c.lo, hi:c.hi, stage:c.stage, stageName:STAGE_NAME[c.stage] || '', p:c.p, note:c.note } };
  };
  this.removeCustom = function(id){
    var before = CUSTOM.length;
    CUSTOM = CUSTOM.filter(function(c){ return c.id !== id; });
    if (CUSTOM.length !== before) saveCustomStore();
    return CUSTOM.length !== before;
  };
  this.clearCustom = function(){
    CUSTOM = [];
    try { if (cStore()) cStore().removeItem(CUSTOM_KEY); } catch (e) {}
  };

  /* 词库数据到达（life.js 加载完成）后注入并重建索引；重复调用安全 */
  this.hydrate = function(raw){
    if (raw && raw.length){ RAW = raw; rebuild(); }
    return LIBSIZE;
  };
  this.loaded = function(){ return LIBSIZE > 0; };

  this.size = function(){ return LIBSIZE; };
  this.baseCount = function(){ return BASES.length; };
  this.stages = function(){ return STAGES.slice(); };
  this.tierNames = function(){ return LV_NAME.slice(); };
  this.tierDesc = function(){ return LV_DESC.slice(); };
}

var NLLife = new LifeLedger();
