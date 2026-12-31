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
    if (status === 400){
      var raw = String((err && err.__body) || '');
      var m = raw.match(/"message"\s*:\s*"([^"]{0,160})/);
      return { type:'badreq', title:'请求被接口拒绝（400）', lines:[
        m ? m[1] : '接口不接受这次请求里的参数，请核对模型名与配置。',
        '若刚换过接口或模型，先确认地址填到 /v1、模型名与接口一致。'
      ]};
    }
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

  // 读取 SSE 流：按行解析 data:，累加 delta.content 与 delta.reasoning_content
  // 遇 [DONE] 或连接结束返回 usage（DeepSeek 在最后一个分片带 usage）
  function readStream(body, onDelta, onReasoning){
    var reader = body.getReader();
    var decoder = new TextDecoder('utf-8');
    var buffer = '';
    var usage = null, finish = '', errObj = null;

    function done(){
      return { usage: usage, finish: finish, error: errObj };
    }

    function pump(){
      return reader.read().then(function(result){
        if (result.done) return done();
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
            if (json.error){
              errObj = { message: (json.error && json.error.message) || String(json.error) };
              continue;
            }
            if (json.usage && typeof json.usage === 'object') usage = json.usage;
            var ch = json.choices && json.choices[0];
            /* finish_reason=length 说明输出撞到上限被截断（思考太长时正文可能还没开始写） */
            if (ch && ch.finish_reason) finish = ch.finish_reason;
            var delta = ch && ch.delta;
            if (delta && typeof delta.reasoning_content === 'string' && delta.reasoning_content){
              if (onReasoning) onReasoning(delta.reasoning_content);
            }
            if (delta && typeof delta.content === 'string' && delta.content){
              onDelta(delta.content);
            }
          } catch (e) { /* 忽略不完整或非法分片 */ }
        }
        if (finished) return done();
        return pump();
      });
    }
    return pump();
  }

  this.stream = function(opts){
    // opts: baseUrl, apiKey, model, question, systemPrompt,
    //       onDelta, onReasoning, onDone, onError, onStatus, effort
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
    /* DeepSeek V4 Flash：默认开思考模式并打满 reasoning_effort（max）
       - thinking / reasoning_effort 为 DeepSeek 扩展字段，仅在命中 DeepSeek 接口时携带
       - stream_options.include_usage 让最后一个分片带回 usage（用于「本次花了多少」）
       - 思考模式下 temperature 不生效，不再发送 */
    var deep = /deepseek/i.test(String(opts.model || '')) || /deepseek\.com/i.test(String(opts.baseUrl || ''));
    var effort = opts.effort || 'max';
    var payload = {
      model: opts.model,
      messages: messages,
      stream: true
    };
    if (deep){
      payload.stream_options = { include_usage: true };
      /* 思考 token 也算在 max_tokens 里：接口默认额度可能只够「长思考」、不够再写完整正文，
         先把额度放大（DeepSeek 官方支持 64K 输出）；接口若不认这个值，下面会自动去掉重发。
         调用方可以按步骤收紧（如支撑步骤传 opts.maxTokens），防止思考跑飞把额度烧在长思考上 */
      payload.max_tokens = (opts.maxTokens && Number(opts.maxTokens) > 0) ? Math.round(Number(opts.maxTokens)) : 65536;
      if (effort === 'off'){
        payload.thinking = { type: 'disabled' };
        payload.temperature = 0.4;
      } else {
        payload.thinking = { type: 'enabled' };
        payload.reasoning_effort = (effort === 'high' ? 'high' : 'max');
      }
    } else {
      payload.temperature = 0.4;
    }
    /* 结构化输出：支持 response_format 的接口会强制返回合法 JSON；不支持时下面自动去掉重发 */
    if (opts.json) payload.response_format = { type: 'json_object' };

    function post(pl){
      return fetch(url, {
        method:'POST',
        headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + opts.apiKey },
        body:JSON.stringify(pl),
        signal:controller.signal
      }).then(function(res){
        if (res.ok) return res;
        return res.text().then(function(txt){
          /* 400 且是在挑 max_tokens / response_format 的毛病：去掉该字段自动重发一次，不打扰用户 */
          if (res.status === 400 || res.status === 422){
            var strip = '';
            if (pl.max_tokens && /max_tokens/i.test(txt)) strip = 'max_tokens';
            else if (pl.response_format && /response_format|json_object|json mode|json\s*模式|不支持.*json/i.test(txt)) strip = 'response_format';
            if (strip){
              var pl2 = {};
              Object.keys(pl).forEach(function(k){ if (k !== strip) pl2[k] = pl[k]; });
              return post(pl2);
            }
          }
          throw { __status: res.status, __body: String(txt || '').slice(0, 400) };
        });
      });
    }

    post(payload).then(function(res){
      if (!res.body) return Promise.reject({ message:'当前环境不支持流式读取' });
      if (opts.onStatus) opts.onStatus('AI 正在落子…');
      return readStream(res.body, opts.onDelta, opts.onReasoning);
    }).then(function(out){
      out = out || {};
      controller = null;
      if (out.usage && window.NLLedger){
        try { NLLedger.record(out.usage, opts.model); } catch (e) {}
      }
      if (out.error){
        if (opts.onError) opts.onError({ type:'server-stream', title:'服务端返回错误', lines:[out.error.message || '流式响应里带了错误，可稍后重试。'] });
        return;
      }
      /* 把 finish_reason 一起交给上层：length=输出到顶被截断，可据此给出具体建议 */
      if (opts.onDone) opts.onDone(out.usage || null, { finish: out.finish || '', truncated: out.finish === 'length' });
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
