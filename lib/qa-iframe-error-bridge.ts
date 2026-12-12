// ── iframe 執行時報錯回傳 ────────────────────────────
// 注入進遊戲/劇場等 srcDoc iframe 的指令碼：捕獲 iframe 內的 JS 報錯、
// 未處理 promise 拒絕、console.error，postMessage 給宿主。宿主側由
// qa-error-log 統一收集，供工坊「最近報錯」診斷工具讀取。

export const IFRAME_ERROR_CAPTURE_SCRIPT = `<script>
(function(){
  function report(kind, message, source){
    try {
      parent.postMessage({
        source: 'ai-phone-iframe-error',
        kind: kind,
        message: String(message == null ? '' : message).slice(0, 500),
        origin: (document.title || location.hash || 'iframe'),
        source_loc: source || '',
      }, '*');
    } catch (e) {}
  }
  window.addEventListener('error', function(event){
    var loc = event.filename ? (String(event.filename).split('/').pop() + ':' + event.lineno) : '';
    report('error', event.message || (event.error && event.error.message) || 'script error', loc);
  });
  window.addEventListener('unhandledrejection', function(event){
    var reason = event.reason;
    var msg = reason && reason.message ? reason.message : reason;
    report('unhandledrejection', msg, '');
  });
  var origError = console.error;
  console.error = function(){
    try {
      var parts = Array.prototype.map.call(arguments, function(a){
        return (a && a.message) ? a.message : (typeof a === 'object' ? JSON.stringify(a) : String(a));
      });
      report('console', parts.join(' '), '');
    } catch (e) {}
    return origError.apply(console, arguments);
  };
})();
</script>`;
