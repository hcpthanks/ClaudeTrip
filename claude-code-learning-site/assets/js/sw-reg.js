(function () {
  if (!('serviceWorker' in navigator)) return;
  var secure = location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (!secure) return;

  function recent() {
    var title = document.body && document.body.getAttribute('data-book');
    if (!title) return;
    try {
      var list = JSON.parse(localStorage.getItem('jp-recent-books') || '[]');
      list = list.filter(function (x) { return x.href !== location.pathname; });
      list.unshift({ href: location.pathname, title: title, at: Date.now() });
      localStorage.setItem('jp-recent-books', JSON.stringify(list.slice(0, 3)));
    } catch (e) { }
  }

  function offlineBar() {
    if (navigator.onLine) return;
    var zh = document.documentElement.getAttribute('data-reader-lang') === 'zh';
    var b = document.createElement('div');
    b.setAttribute('role', 'status');
    b.textContent = zh ? '当前离线，已缓存的内容还能继续读。'
                       : 'オフラインです。キャッシュ済みの内容は読めます。';
    b.style.cssText = 'position:sticky;top:0;z-index:99;padding:6px 10px;'
      + 'background:#fff6d8;color:#6b5a20;font:13px/1.5 system-ui,sans-serif;'
      + 'text-align:center;border-bottom:1px solid #e8d9a8';
    document.body.insertBefore(b, document.body.firstChild);
    window.addEventListener('online', function () { b.remove(); });
  }

  recent();
  offlineBar();
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .catch(function () { });
  });
})();
