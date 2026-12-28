/* ===== scripts/api.js ===== */
/* ============================================================
   耐良 · AI 增强桥接层
   OpenAI 兼容 SSE 流式解析 / AbortController / 错误分类
   ============================================================ */

function AIBridge(){
  var controller = null;

  this.isRunning = function(){ return controller !== null; };

  this.abort = function(){
    if (controller){
      try { controller.abort(); } catch (e) {}
      controller = null;
    }
  };

  // 错误分类：把底层异常翻译成用户能读懂的建议
  function classify(err, status){
    if (status === 401 || status === 403) return { type:'key', title:'API Key 无效或没有权限', lines:['请到「设置」检查 API Key 是否填写正确、是否已过期。'] };
    if (status === 404) return { type:'notfound', title:'地址或模型名不对', lines:['API 地址填到 /v1 即可，不要再拼 /chat/completions。','模型名需要与服务商提供的名称完全一致。'] };
    if (status === 429) return { type:'rate', title:'额度不足或请求过于频繁', lines:['账户额度可能已用完，或短时间请求太多。','稍等片刻再试，或到服务商后台查看额度。'] };
    if (status && status >= 500) return { type:'server', title:'服务暂时不可用（' + status + '）', lines:['这是服务端问题，通常稍后重试即可。','若持续出现，可换一个兼容接口。'] };
    if (status) return { type:'http', title:'服务返回错误（' + status + '）', lines:['可稍后重试；若持续出现，请核对 API 地址与模型名。'] };

    var msg = (err && err.message) ? err.message : String(err || '');
    if (/Failed to fetch|TypeError|NetworkError|Load failed|network|ENOTFOUND|ECONNREFUSED/i.test(msg) || (err instanceof TypeError)){
      return { type:'network', title:'连接失败，可能是跨域或网络问题', lines:[
        '换网络：切换 Wi-Fi / 蜂窝数据后重试。',
        '自建转发：用同源反向代理绕过浏览器的跨域限制。',
        '换服务：改用支持浏览器直连（CORS）的兼容接口。'
      ]};
    }
    return { type:'unknown', title:'推演中断', lines:[msg || '发生未知错误，请稍后重试。'] };
  }

  // 读取 SSE 流：按行解析 data:，累加 delta.content，遇 [DONE] 结束
  function readStream(body, onDelta){
    var reader = body.getReader();
    var decoder = new TextDecoder('utf-8');
    var buffer = '';

    function pump(){
      return reader.read().then(function(result){
        if (result.done) return;
        buffer += decoder.decode(result.value, { stream:true });
        var lines = buffer.split('\n');
        buffer = lines.pop() || '';
        var finished = false;

        for (var k = 0; k < lines.length; k++){
          var line = lines[k].trim();
          if (!line || line.charAt(0) !== 'd' || line.indexOf('data:') !== 0) continue;
          var data = line.slice(5).trim();
          if (!data) continue;
          if (data === '[DONE]'){ finished = true; break; }
          try {
            var json = JSON.parse(data);
            var delta = json.choices && json.choices[0] && json.choices[0].delta;
            if (delta && typeof delta.content === 'string' && delta.content){
              onDelta(delta.content);
            }
          } catch (e) { /* 忽略不完整或非法分片 */ }
        }
        if (finished) return;
        return pump();
      });
    }
    return pump();
  }

  this.stream = function(opts){
    // opts: baseUrl, apiKey, model, question, systemPrompt,
    //       onDelta, onDone, onError, onStatus
    if (controller) this.abort();
    controller = new AbortController();
    var self = this;

    var url = String(opts.baseUrl || '').replace(/\/+$/, '') + '/chat/completions';
    // 追问时传入完整 messages（含历史），否则构造单次调用
    var messages = opts.messages;
    if (!messages || !messages.length){
      messages = [
        { role:'system', content: opts.systemPrompt },
        { role:'user', content: opts.question }
      ];
    }
    var payload = {
      model: opts.model,
      messages: messages,
      stream: true,
      temperature: 0.4
    };

    fetch(url, {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + opts.apiKey },
      body:JSON.stringify(payload),
      signal:controller.signal
    }).then(function(res){
      if (!res.ok) throw { __status: res.status };
      if (!res.body) return Promise.reject({ message:'当前环境不支持流式读取' });
      if (opts.onStatus) opts.onStatus('AI 正在落子…');
      return readStream(res.body, opts.onDelta);
    }).then(function(){
      controller = null;
      if (opts.onDone) opts.onDone();
    }).catch(function(err){
      var isAbort = (err && err.name === 'AbortError');
      controller = null;
      if (isAbort){
        if (opts.onError) opts.onError({ type:'abort', title:'已停止', lines:[] });
        return;
      }
      var info = classify(err, err && err.__status);
      if (opts.onError) opts.onError(info);
    });
  };
}
