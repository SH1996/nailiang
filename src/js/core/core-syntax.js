/* ===== scripts/core-syntax.js ===== */
/* ============================================================
   耐良内核 · 问法分型（Syntax）
   同一件事，问法不同，该看的账也不同：
     binary   要不要做  —— 做 vs 不做
     choice   二选一    —— A 还是 B
     when     时机题    —— 现在动还是等
     howmuch  投多少    —— 投入 / 时长
     howtalk  怎么谈    —— 开口 / 拒绝 / 要条件
   只做识别与提示，不改路径与概率；识别不到就按 binary 兜底。
   ============================================================ */

function Syntax(){

  var KINDS = {
    binary:   { label:'要不要做',     hint:'这类题要算两边的账：做的代价，和不做的代价。维持现状也不是零成本。' },
    choice:   { label:'二选一',       hint:'别急着比优点。先比选哪边最可能让你后悔，哪边还留得住退路。' },
    when:     { label:'时机题',       hint:'时机看窗口：哪件事拖下去会变贵，哪件事拖下去反而更便宜。' },
    howmuch:  { label:'投多少',       hint:'先定止损线，再定上限；能小步试，就别一次押满。' },
    howtalk:  { label:'怎么谈',       hint:'开口前想清三样：对方最在意什么、你的底线在哪、谈崩了你还有什么。' },
    diagnose: { label:'找原因 / 想办法', hint:'这不是要不要的选择题：先找准原因，再一次只改一个变量。' }
  };

  var RE_WHEN = /什么时候|何时|该不该等|要不要等|现在.{0,10}还是.{0,6}(等|以后|明年|后面)|(等|再等).{0,6}还是.{0,6}(现在|马上)|的时机|时机(对不对|成熟|到了)|好时机|时机(好不好|怎么样|合适)|是不是时候|适不适合现在|现在.{0,8}(合适|适合)吗|该趁现在|来得及|赶得上|是不是太晚|太晚(了|吗)|晚不晚/;
  var RE_HOWMUCH = /投多少|投入多少|投多少钱|花多少|要花多少钱|多少钱合适|多少合适|做多久|干多久|持续多久|下注多少|准备多少|预算(多少|怎么定)|押多少|放多少钱|砸多少钱|拿多少|出多少|掏多少|留多少|拿.{0,4}多少.{0,2}(出来|投|花|做|开店)|多少.{0,2}出来/;
  var RE_HOWTALK = /怎么(跟|和|向|去)?\s*.{0,10}(说|谈|提|开口|拒绝|回绝|要|讲|辞|请假|要价|要回)|如何(拒绝|开口|谈|提|要|请假)|要不要(拒绝|翻脸|摊牌|直接说|开口)/;
  var RE_DIAG = /为什么|为啥|怎么才能|怎么样才能|如何(才能|避免|改掉|解决)|怎么回事|啥原因|什么原因|问题出在哪/;
  var RE_CHOICE_WORD = /二选一|选哪个|选哪一个|哪个更|哪个好|哪个划算|怎么选|对比|比较一下|不如/;
  var RE_CHOICE_OR = /还是/;
  var RE_BINARY = /要不要|该不该|该不该|能不能|可不可以|值不值|有没有必要|是不是应该|是否应该|该选|该买|该做/;

  function stripCand(s){
    s = String(s || '').replace(/[\s，。！？；、,.!?;:：]/g, '');
    var pre = /^(我到底|我现在|我该|要不要|能不能|可不可以|该不该|是不是|是否|应该|如果|要是|那我|我|那|到底|请问|现在|今年|明年|暂时|先)+/;
    for (var i = 0; i < 4; i++){
      var next = s.replace(pre, '');
      if (next === s) break;
      s = next;
    }
    return s.slice(0, 12);
  }

  /* 从「A 还是 B」里抽两侧的选项名 */
  function splitOr(text){
    var m = String(text || '').match(/([^，。！？；,.!?;]{1,16}?)\s*还是\s*([^，。！？；,.!?;]{1,16}?)(?:[？?。，,；;！!]|$|呢)/);
    if (!m) return { left:'', right:'' };
    var L = stripCand(m[1]), R = stripCand(m[2]);
    // 口语里的「还是」常是连接词，不是选项：两侧至少得留下点东西
    if (!L || !R || L.length > 10 || R.length > 10) return { left:'', right:'' };
    // 过滤掉「我还是想…」「他还是…」这种不是二选一的用法
    if (/^(想|觉得|感觉|要|会|没|不|挺|很|有点|在|是)/.test(L)) return { left:'', right:'' };
    return { left:L, right:R };
  }

  function topicOf(text){
    var t = String(text || '').replace(/\s+/g, '').replace(/[。！!？?]+$/g, '');
    return t.length > 22 ? t.slice(0, 21) + '…' : t;
  }

  this.detect = function(question){
    var text = String(question || '');
    var t = text.replace(/\s+/g, '');
    var kind = 'binary';
    var left = '', right = '';

    if (RE_HOWTALK.test(t)){
      kind = 'howtalk';
    } else if (RE_DIAG.test(t)){
      kind = 'diagnose';
    } else if (RE_WHEN.test(t)){
      kind = 'when';
    } else if (RE_CHOICE_WORD.test(t) || RE_CHOICE_OR.test(t)){
      var sp = RE_CHOICE_OR.test(t) ? splitOr(text) : { left:'', right:'' };
      if (RE_CHOICE_WORD.test(t) || sp.left){
        kind = 'choice';
        left = sp.left;
        right = sp.right;
      } else {
        kind = 'binary';
      }
    } else if (RE_HOWMUCH.test(t)){
      kind = 'howmuch';
    } else if (!RE_BINARY.test(t)){
      kind = 'binary';
    }

    var meta = KINDS[kind] || KINDS.binary;
    return {
      kind: kind,
      label: meta.label,
      hint: meta.hint,
      left: left,
      right: right,
      topic: topicOf(text)
    };
  };
}
