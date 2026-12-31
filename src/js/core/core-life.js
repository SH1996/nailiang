/* ===== scripts/core-life.js ===== */
/* ============================================================
   耐良内核 · 人生账本（LifeLedger）
   从出生到终老，把这一生大概率会碰上的大账按「碰上的可能」
   从高到低排出来，并和用户当前的问题挂钩：
     - 本地人生大账词库（84 笔，8 个人生阶段 / 4 个花钱等级）
     - 词条命中用户原话里的关键词 → 提高这笔账的可能性、标「跟这次有关」
     - 特殊情形（创业 / 离婚 / 二胎 / 留学 / 大病……）触发时额外抬高
   AI 模式只拿本地词库做候选（id 固定），负责挑重点、写一句关系，
   排序始终按词库里算出的「碰上的可能」从高到低，不另编名目和金额。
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

  /* 花钱等级：按常见档位的上限粗分四档 */
  var LV_NAME = ['', '轻', '中', '重', '巨'];
  var LV_DESC = ['', '小几万', '十万上下', '几十万', '百万级'];

  /* [id, 名目, 阶段, 常见低(万), 常见高(万), 一生的把握%, 命中词(空格分), 本地一句话, 命中后加几个点, 是否特殊情况] */
  var RAW = [
    /* ---------- 出生与幼年 ---------- */
    ['prenatal','产检与备孕','born',0.4,1.5,80,'备孕 产检 怀孕 叶酸 孕检 生娃 生孩子 生育','从备孕到生的检查、营养和叶酸',0,0],
    ['birth','生孩子住院分娩','born',0.5,3,90,'生孩子 生娃 分娩 顺产 剖腹产 怀孕 生育 产房','住院、手术、药费，医保能报一部分',0,0],
    ['fertility','备孕困难与试管','born',3,20,12,'试管 不孕 备孕 怀不上 生育 生孩子','一次几万，可能要做好几轮',32,1],
    ['baby_gear','婴儿用品与推车','born',0.5,2,84,'生孩子 宝宝 婴儿 推车 婴儿床 育儿','推车、婴儿床、尿不湿，头三年花得碎',0,0],
    ['milk','奶粉与尿布','born',1,5,80,'奶粉 尿布 宝宝 育儿 生孩子 母乳','头三年每月一笔，细水长流',0,0],
    ['vaccine','自费疫苗','born',0.3,1,78,'疫苗 宝宝 育儿 孩子 打针','五联、轮状这些自费针，一针几百',0,0],
    ['postpartum','月嫂或月子中心','born',1.5,8,32,'月子 月嫂 月子中心 生孩子 产后','有人搭把手，但价格差很大',0,0],

    /* ---------- 上学 ---------- */
    ['k12_misc','小学到高中杂费','school',2,8,95,'上学 读书 学费 孩子 学校 小学 中学 高中','校服、午餐、资料、春游，月月有',0,0],
    ['hobby','兴趣班','school',3,15,76,'兴趣班 才艺 钢琴 画画 游泳 舞蹈 孩子 培训','钢琴、画画、游泳，报班容易一直续',0,0],
    ['tutor','课外补习','school',3,20,68,'补习 补课 辅导 培训班 成绩 孩子 家教','一对一按小时算，初三高三最贵',0,0],
    ['school_fee','择校或学区溢价','school',5,60,28,'学区房 择校 学区 上学 学校 孩子 学位','为了个好学位，常常是最大一笔隐形账',22,1],
    ['books','校服文具教辅','school',0.3,2,90,'上学 读书 孩子 文具 校服 教辅 学校','一学期一换，累积起来不少',0,0],
    ['college','大学学费与生活费','school',6,25,66,'大学 本科 学费 读书 上学 高考 生活费','四年学费加生活费，公办也要这个数',0,0],
    ['grad','读研学费与生活费','school',6,20,22,'读研 考研 硕士 研究生 进修 学历','两三年不挣钱，少掉的工资也是账',22,0],
    ['abroad','留学学费与生活费','school',40,150,8,'留学 出国 国外 学费 硕士 本科 交换','学费加生活费和机票，一年几十万起',35,1],
    ['phone','手机与电脑','school',0.5,3,92,'手机 电脑 数码 平板 换手机 笔记本','三五年一换，一次几千',0,0],
    ['glasses','近视配镜或手术','school',0.3,2,60,'近视 眼镜 配镜 视力 激光 手术','镜片年年换，想做手术更贵',0,0],
    ['braces','牙齿矫正','school',2,8,42,'牙齿 正畸 牙套 矫正 看牙','一戴两三年，分期也要上万',0,0],

    /* ---------- 刚工作 ---------- */
    ['rent_deposit','租房押金与搬家','work',0.5,3,80,'租房 房租 押金 搬家 合租 换房 租','押一付三加搬家，换一次掉一层皮',0,0],
    ['ebike','通勤车与电动车','work',0.2,1,55,'通勤 电动车 自行车 上班 地铁 公交','买一辆骑几年，换电池还要钱',0,0],
    ['license','考驾照','work',0.4,0.8,58,'驾照 学车 开车 买车','报名到拿证，补考另算',0,0],
    ['first_car','第一辆车','work',6,20,55,'买车 车 新车 二手车 车贷 代步','落地就折价，落地价才是最贵的',18,0],
    ['emergency','应急备用金','work',2,15,70,'辞职 离职 裸辞 失业 裁员 换工作 创业 存款 手里 积蓄 备用','突然没收入，这几个月就靠它撑',22,0],
    ['unemp','失业空窗期开销','work',2,15,58,'辞职 离职 裸辞 失业 裁员 跳槽 换工作 自由职业 空窗 待业 找工作','没工资那几个月，房租饭钱照付',24,0],
    ['social','自己交社保医保','work',1,4,45,'辞职 离职 裸辞 自由职业 社保 医保 断缴 自己交 灵活就业 五险','断了要补，自己交一个月一千多',26,0],
    ['upskill','技能培训与考证','work',0.5,3,52,'转行 培训 考证 学技能 课程 进修 换赛道 学习 证书','想转行先交学费，考完才算数',18,0],
    ['side_gig','副业试错成本','work',0.2,2,40,'副业 兼职 自由职业 接单 试水 摆摊 试单 自媒体','先用小钱试单，别一上来就砸大钱',22,0],
    ['startup_cap','创业或开店本金','work',8,50,20,'创业 开店 摆摊 合伙 加盟 入伙 做生意 启动 启动资金','房租装修进货押金，一次投下去',38,1],
    ['startup_loss','创业失败亏掉的钱','work',5,40,14,'创业 开店 摆摊 合伙 加盟 亏损 失败 生意 赔','最坏不是不赚，是本钱回不来',34,1],
    ['shop_rent','店面租金与转让费','work',3,30,16,'开店 店面 租店 转让费 租金 摆摊 加盟 门店','押金转让费装修，开门前先花一笔',38,1],
    ['relocate','换城市搬迁','work',1,5,42,'搬家 换城市 外地 离开 搬迁 回老家 异地','押金、运费、重新安家，一趟几万',14,0],
    ['invest_loss','投资被套或亏损','work',1,30,44,'投资 股票 基金 理财 亏损 套牢 补仓 入股 闲钱','亏的不只是本金，还有心态',12,0],
    ['betray','合伙翻脸或欠款','work',3,30,16,'合伙 借钱 欠款 担保 借条 入股 翻脸 分红 股份','熟人账最难要，最好先写清楚',26,1],

    /* ---------- 成家 ---------- */
    ['wedding','婚礼与婚宴','family',5,15,52,'结婚 婚礼 婚宴 摆酒 领证 求婚 办酒','酒席一桌一桌，份子钱只回来一部分',18,0],
    ['wedding_photo','婚纱照与三金','family',1,6,55,'结婚 婚纱照 三金 戒指 首饰 婚礼 订婚','拍一次、买一套，好看但不便宜',16,0],
    ['bride_price','彩礼或嫁妆','family',5,30,48,'结婚 彩礼 嫁妆 订婚 婚礼','各地差得远，谈不拢最伤感情',20,0],
    ['honeymoon','蜜月旅行','family',1,5,36,'结婚 蜜月 旅行 婚礼 旅游','一趟出门，预算很容易超',10,0],
    ['house_down','买房首付','family',30,200,55,'买房 首付 房子 二手房 新房 置业 按揭 购房','凑齐首付只是开始，后面还有月供',22,0],
    ['mortgage_int','房贷利息','family',30,150,50,'买房 房贷 月供 按揭 还贷 利息 提前还贷 贷款','贷三十年，利息常常接近本金',18,0],
    ['house_tax','中介费与税费','family',3,15,52,'买房 中介费 税费 二手房 过户 契税 新房','中介收两头，加上契税个税',12,0],
    ['renovate','装修','family',10,40,60,'装修 买房 二手房 新房 软装 硬装 入住','预算没有不超的，隐蔽工程最贵',14,0],
    ['appliance','家电家具','family',2,10,76,'装修 家电 家具 买房 搬家 入住','冰箱空调床和柜，一次配齐不便宜',10,0],
    ['property_fee','物业与维修基金','family',1,5,55,'买房 物业 维修基金 新房 交房 小区','交房先交一笔，之后月月交',8,0],
    ['parking','车位','family',8,30,38,'买房 车位 停车 小区 车','车位有时比车还贵，租和买要算',14,0],
    ['car_loan','车贷','family',3,15,35,'买车 车贷 车 贷款 月供','月供加保险油费，养车才是大头',12,0],
    ['car_keep','养车开销','family',2,15,62,'买车 车 油费 保险 保养 停车 养车','油、险、保养、停车，一年一年交',10,0],
    ['divorce','离婚分割与律师费','family',3,50,15,'离婚 分手 财产分割 律师 抚养权 离婚后','房子存款要分，律师按标的收',36,1],
    ['hometown_build','老家盖房或翻修','family',10,40,15,'老家 盖房 翻修 自建房 农村 回乡 宅基地','一年住不了几天，也得花钱维护',32,1],
    ['second_home','第二套房首付','family',20,100,12,'第二套 投资房 买房 老家 置业 再买一套','第二套首付和税费都更高',34,1],

    /* ---------- 养娃 ---------- */
    ['second_child','生二胎的额外开销','kids',5,20,28,'二胎 二孩 生二胎 再要一个 两个孩子','奶粉学费都是双份，房间也要多一间',36,1],
    ['nanny','育儿嫂或托班','kids',2,12,30,'育儿嫂 保姆 托班 带孩子 没人带 育儿','没人带就得请人，一个月几千起',18,0],
    ['kid_college','孩子大学学费','kids',8,25,58,'孩子 上大学 大学 学费 高考 子女 儿子 女儿','和你自己的大学账，是两笔',12,0],
    ['kid_abroad','孩子留学','kids',30,150,17,'孩子 留学 出国 国外 子女 留学费用','一年几十万，读四年就是一套首付',32,1],
    ['kid_marry','孩子婚房首付','kids',20,100,38,'孩子 结婚 婚房 首付 儿子 女儿 子女 买房','帮到哪一步，最好提前说清楚',12,0],
    ['kid_wedding','孩子婚礼与彩礼','kids',5,30,35,'孩子 结婚 婚礼 彩礼 子女 儿子 女儿 嫁妆','办一场、给一份，面子和里子都算',12,0],
    ['kid_health','孩子看病与保险','kids',1,8,68,'孩子 宝宝 看病 住院 保险 生病 发烧','小病常跑门诊，大病靠保险兜',8,0],

    /* ---------- 中年 ---------- */
    ['parents_live','父母赡养生活费','mid',5,30,80,'父母 赡养 爸妈 生活费 照顾 老人','每月给一点，十年二十年就是大数',10,0],
    ['parents_hosp','父母住院与手术','mid',3,30,65,'父母 爸妈 老人 住院 手术 看病 生病 医保','一场大病，押金和自费药最扎手',14,0],
    ['parents_care','父母护理或养老院','mid',5,40,42,'父母 养老院 护理 护工 失能 卧床 照顾 老人','请护工或住养老院，按月花钱',22,0],
    ['self_hosp','自己住院与手术','mid',2,30,52,'自己 住院 手术 开刀 复查 生病 难受','医保报完，自费部分仍是一笔',10,0],
    ['critical','大病与长期吃药','mid',5,50,32,'大病 癌症 化疗 重病 慢病 长期吃药 住院 手术','一场大病，疗程拉长就是无底洞',30,1],
    ['social_self','自己承担的社保医保','mid',8,30,94,'医保 社保 五险 公积金 工资 扣','工资里扣的那部分，几十年下来是一大笔',0,0],
    ['checkup','体检与慢病管理','mid',0.5,5,82,'体检 复查 慢病 血压 血糖 健康 身体 结节','每年一次，异常复查更贵',8,0],
    ['dental','看牙与种牙','mid',0.5,5,62,'看牙 种牙 牙 根管 补牙 拔牙 牙疼','种一颗上万，拖久了更贵',10,0],
    ['insurance','商业保险保费','mid',2,20,48,'保险 重疾 医疗险 寿险 保费 意外险','重疾医疗意外，一年交一次',12,0],
    ['new_car','换车','mid',8,30,52,'换车 买车 车 二手车 新车','车开几年就换，旧车抵不了多少',10,0],
    ['family_trip','家庭旅行','mid',1,10,72,'旅游 旅行 出去玩 度假 带孩子','一年一趟，全家出门就是几万',8,0],
    ['gift_money','人情红包与份子钱','mid',1,8,90,'人情 红包 份子钱 随礼 结婚 生娃 搬家','结婚、生娃、搬家，一年年随出去',6,0],
    ['accident','意外事故与赔偿','mid',2,30,22,'意外 事故 受伤 赔偿 车祸 摔伤 撞','一次意外，医疗和赔偿一起来',32,1],
    ['lawsuit','法律纠纷与维权','mid',0.5,5,24,'官司 诉讼 律师 仲裁 纠纷 维权 起诉 欠薪','律师费按小时或标的算，拖久更贵',28,1],
    ['pet','宠物一辈子开销','mid',2,10,22,'宠物 养猫 养狗 猫 狗 铲屎','粮、疫苗、看病，十几年细水长流',28,1],
    ['digital','换手机与数码','mid',1,5,92,'手机 电脑 数码 平板 换新 换手机','屏幕碎了、卡了，就又想换',0,0],

    /* ---------- 养老 ---------- */
    ['pension_gap','退休后生活费缺口','old',30,120,65,'退休 养老金 养老钱 退休金 晚年 年金 攒','退休金不够花，得靠之前攒的补',18,0],
    ['medical_fund','医疗备用金','old',10,50,58,'退休 医疗 备用金 看病 住院 身体','年纪大了，这笔钱要随时拿得出',12,0],
    ['nursing_home','养老院费用','old',15,80,38,'养老院 护理院 养老床位 失能 照顾 父母 老人','住进去按月交，好床位还要排队',20,0],
    ['lifelong_care','长期护理或护工','old',10,60,26,'护理 护工 失能 卧床 照顾 不能自理','老了不能自理，请人按月就是一个数',26,1],
    ['senior_travel','老年旅行与兴趣','old',2,15,45,'退休 旅游 旅行 老年 兴趣 广场舞 老年大学','有时间了，出门和爱好都花钱',8,0],
    ['grandkid','给孙辈红包与帮衬','old',1,10,55,'孙辈 孙子 孙女 红包 帮带孩子 孩子 外孙','红包、学费、帮衬，都是心意',8,0],
    ['estate','遗产与赠与','old',10,100,22,'遗产 继承 赠与 过户 儿女 房子 遗嘱','房子过户有税有费，早安排少扯皮',26,1],

    /* ---------- 终老 ---------- */
    ['funeral','丧葬费','end',1,8,96,'丧葬 去世 后事 葬礼 丧事 墓地','从简也要几万，仪式和车马都算',10,0],
    ['cemetery','墓地或骨灰位','end',3,20,70,'墓地 骨灰 丧葬 去世 后事 安葬','城郊一块地，价格年年涨',8,0],
    ['end_care','临终抢救与照护','end',2,20,60,'临终 抢救 ICU 住院 去世 后事 病危','最后那段，ICU 一天就是几千',10,0],
    ['funeral_gift','丧事人情与回礼','end',0.5,3,55,'丧事 丧葬 人情 白事 回礼','白包、酒席、回礼，都是体面钱',6,0],
    ['will','遗嘱与继承公证','end',0.3,2,25,'遗嘱 公证 继承 遗产 公证处','一份公证，省掉后面很多麻烦',24,1]
  ];

  function fmtNum(n){
    if (n >= 10) return String(Math.round(n));
    var s = (Math.round(n * 10) / 10).toFixed(1);
    return s.replace(/\.0$/, '');
  }
  function costText(lo, hi){ return fmtNum(lo) + '–' + fmtNum(hi) + ' 万'; }
  function tierOf(hi){ return hi <= 3 ? 1 : hi <= 15 ? 2 : hi <= 80 ? 3 : 4; }
  function roundTotal(n){
    if (n >= 100) return Math.round(n / 10) * 10;
    if (n >= 10) return Math.round(n);
    return Math.round(n * 10) / 10;
  }
  function clean(v, max){
    var s = String(v == null ? '' : v).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    if (max && s.length > max) s = s.slice(0, max - 1) + '…';
    return s;
  }

  /* 词库只解析一次 */
  var ITEMS = RAW.map(function(r){
    var kw = String(r[6] || '').split(/\s+/).filter(function(x){ return !!x; });
    var lv = tierOf(r[4]);
    return {
      id: r[0], t: r[1], stage: r[2], stageName: STAGE_NAME[r[2]] || '',
      lo: r[3], hi: r[4], p: r[5], kw: kw, note: r[7] || '',
      add: r[8] || 0, special: !!r[9],
      lv: lv, lvName: LV_NAME[lv], costText: costText(r[3], r[4])
    };
  });

  /* ---------- 按用户原话算一次：命中词抬高可能，排序按「碰上的可能」从高到低 ---------- */
  this.build = function(question, analysis){
    var q = String(question || '').toLowerCase();
    var items = ITEMS.map(function(it){
      var hit = false;
      for (var i = 0; i < it.kw.length; i++){
        if (q.indexOf(it.kw[i].toLowerCase()) >= 0){ hit = true; break; }
      }
      var p = hit ? Math.min(99, it.p + it.add) : it.p;
      return {
        id: it.id, t: it.t, stage: it.stage, stageName: it.stageName,
        p: p, pBase: it.p, lv: it.lv, lvName: it.lvName, lo: it.lo, hi: it.hi,
        costText: it.costText, note: it.note, rel: hit, special: it.special
      };
    });
    items.sort(function(a, b){
      return b.p - a.p || b.hi - a.hi || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });

    var rels = items.filter(function(x){ return x.rel; });
    var tierCount = [0, 0, 0, 0];
    var sumLo = 0, sumHi = 0;
    items.forEach(function(x){
      tierCount[x.lv - 1]++;
      sumLo += x.pBase * x.lo / 100;
      sumHi += x.pBase * x.hi / 100;
    });

    /* 展示集合 = 最可能的前 10 笔 ∪ 跟这次有关的（保证「挂钩」的账不会被概率排序挤掉） */
    var shown = {}, list = [];
    items.slice(0, 10).forEach(function(x){ shown[x.id] = 1; list.push(x); });
    rels.slice(0, 6).forEach(function(x){ if (!shown[x.id]){ shown[x.id] = 1; list.push(x); } });
    list.sort(function(a, b){ return b.p - a.p || b.hi - a.hi; });

    var totalLo = roundTotal(sumLo);
    var totalHi = roundTotal(sumHi);
    var lead;
    if (rels.length){
      var names = rels.slice(0, 4).map(function(x){ return x.t; });
      lead = '按本地人生账本粗估，这一生要过手的大账约 ' + totalLo + '–' + totalHi + ' 万。' +
        '和这次决定直接相关的有 ' + rels.length + ' 笔：' + names.join('、') + (rels.length > 4 ? ' 等' : '') + '。';
    } else {
      var topNames = items.slice(0, 3).map(function(x){ return x.t; });
      lead = '按本地人生账本粗估，这一生要过手的大账约 ' + totalLo + '–' + totalHi + ' 万。' +
        '最可能碰上的是' + topNames.join('、') + '；按你问的这件事，暂时没对上特别的大账。';
    }

    return {
      lead: lead,
      items: items,
      list: list.slice(0, 16),
      rels: rels.slice(0, 6).map(function(x){ return x.id; }),
      nRel: rels.length,
      tierCount: tierCount,
      totalLo: totalLo,
      totalHi: totalHi,
      count: items.length,
      ai: false,
      picks: null
    };
  };

  /* ---------- AI 回来后的合并：只收词库里有的 id；排序仍按本地算出的可能 ---------- */
  this.mergeAi = function(life, raw){
    if (!life) return null;
    var out = {
      lead: life.lead,
      items: life.items,
      list: life.list,
      rels: life.rels,
      nRel: life.nRel,
      tierCount: life.tierCount,
      totalLo: life.totalLo,
      totalHi: life.totalHi,
      count: life.count,
      ai: false,
      picks: null
    };
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.picks)) return out;
    var byId = {};
    out.items.forEach(function(x){ byId[x.id] = x; });
    var whyById = {}, pickIds = [];
    raw.picks.forEach(function(p){
      if (!p || typeof p !== 'object') return;
      var id = String(p.id || '').trim();
      if (!id || whyById[id] || !byId[id] || pickIds.length >= 8) return;
      pickIds.push(id);
      whyById[id] = clean(p.why, 48);
    });
    /* 少于 3 笔说明这次 AI 没认真给，视作没给，回退本地 */
    if (pickIds.length < 3) return out;

    var lead = clean(raw.lead, 90);
    if (lead) out.lead = lead;
    out.ai = true;
    out.picks = pickIds;

    /* 展示集合 = 本地前 10 ∪ 跟这次有关 ∪ AI 点名的，全部按可能从高到低 */
    var shown = {}, list = [];
    function add(x){
      if (!x || shown[x.id]) return;
      shown[x.id] = 1;
      var it = {};
      Object.keys(x).forEach(function(k){ it[k] = x[k]; });
      if (whyById[x.id]) it.why = whyById[x.id];
      list.push(it);
    }
    out.items.slice(0, 10).forEach(add);
    out.items.forEach(function(x){ if (x.rel) add(x); });
    pickIds.forEach(function(id){ add(byId[id]); });
    list.sort(function(a, b){ return b.p - a.p || b.hi - a.hi; });
    out.list = list.slice(0, 18);
    return out;
  };

  /* 给 AI 第 3 步的候选清单（id 固定，AI 只能从中挑） */
  this.aiShortlist = function(life){
    if (!life || !life.items) return '';
    var seen = {};
    var picked = [];
    function take(x){
      if (!x || seen[x.id] || picked.length >= 16) return;
      seen[x.id] = 1;
      picked.push(x);
    }
    life.items.slice(0, 12).forEach(take);
    life.items.forEach(function(x){ if (x.rel) take(x); });
    var lines = [];
    lines.push('【本地人生账本词库 · 这一生会碰上的大账（只能从下面挑 id，不许编新名目或金额）】');
    picked.forEach(function(x){
      lines.push('- ' + x.id + '｜' + x.t + '｜碰上可能 ' + x.p + '%｜等级' + x.lvName + '｜' + x.costText +
        '｜' + x.stageName + (x.rel ? '｜跟这次有关' : ''));
    });
    lines.push('请从上面挑 6~8 笔：至少 2 笔「跟这次有关」的，以及最可能碰上的几笔；按碰上可能从高到低排列。');
    return lines.join('\n');
  };

  this.stages = function(){ return STAGES.slice(); };
  this.tierNames = function(){ return LV_NAME.slice(); };
  this.tierDesc = function(){ return LV_DESC.slice(); };
}

var NLLife = new LifeLedger();
