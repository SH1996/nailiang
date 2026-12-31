/* ===== ui/15-boot.js · 初始化启动 ===== */
  /* ---------- 初始化 ---------- */
  fillConfigForm();
  setMode(settingsMode, false);   // 默认方式来自设置，出厂默认本地内核
  setReportShell(null, null);
  initVoice();
  renderLedger();
  renderDue();
  renderRecent();
  initRecentSwipe();
  refreshHot(false);   // 加载缓存或联网获取热点话题
  scheduleHot();       // 每 30 分钟自动刷新
  $('dictSizeLabel').textContent = ((core.dictSize() || NLData.DICT_COUNT || 0) / 10000).toFixed(1) + ' 万+';
  prefetchDict();      // 空闲时把词典拉下来，首次推演不用等
  prefetchLife();      // 人生大账词库同样空闲预取，首屏不为 5 万笔账等解析
