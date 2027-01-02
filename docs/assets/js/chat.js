(function () {
  var SITE_KEY = "0x4AAAAAAG4iaBLsHBT9P_G9";
  var TS_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  var tsLoader = null, tsWidget = null, tsWait = null;

  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    if (tsLoader) return tsLoader;
    tsLoader = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = TS_URL; s.async = true; s.defer = true;
      s.onload = function () { window.turnstile ? resolve() : reject(new Error('turnstile')); };
      s.onerror = function () { reject(new Error('turnstile')); };
      document.head.appendChild(s);
    });
    return tsLoader;
  }

  function settle(token) {
    var fn = tsWait; tsWait = null;
    if (fn) fn(token == null ? null : (token || ''));
  }

  // 每次 /chat 取一张新 token（Turnstile token 一次性）；拿不到就传空串，由服务端决定是否放行。
  function turnstileToken() {
    if (!SITE_KEY) return Promise.resolve('');
    return loadTurnstile().then(function () {
      return new Promise(function (resolve) {
        var box = document.getElementById('jp-ts-box');
        if (!box) {
          box = document.createElement('div');
          box.id = 'jp-ts-box';
          box.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden';
          document.body.appendChild(box);
        }
        if (!tsWidget) {
          tsWidget = window.turnstile.render(box, {
            sitekey: SITE_KEY, execution: 'execute',
            callback: function (tok) { settle(tok); },
            'error-callback': function () { settle(null); },
            'expired-callback': function () { }
          });
        } else {
          try { window.turnstile.reset(tsWidget); } catch (e) { }
        }
        tsWait = resolve;
        setTimeout(function () { settle(null); }, 12000);
        try { window.turnstile.execute(tsWidget); } catch (e) { settle(null); }
      });
    }).catch(function () { return ''; });
  }

  function readSse(res, onDelta) {
    var reader = res.body.getReader();
    var dec = new TextDecoder();
    var buf = '', ev = '', dataLines = [];
    var reply = '', meta = null, done = null, err = null;
    function dispatch() {
      if (!dataLines.length && !ev) return;
      var raw = dataLines.join('\n');
      var data = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch (e) { data = {}; }
      if (ev === 'delta') {
        var t = data && data.text != null ? String(data.text) : '';
        if (t) {
          reply += t;
          if (typeof onDelta === 'function') { try { onDelta(t, reply); } catch (e2) { } }
        }
      } else if (ev === 'meta') meta = data;
      else if (ev === 'done') done = data;
      else if (ev === 'error') err = data;
      ev = ''; dataLines = [];
    }
    function line(s) {
      if (!s) { dispatch(); return; }
      var i = s.indexOf(':');
      var field = i >= 0 ? s.slice(0, i) : s;
      var val = i >= 0 ? s.slice(i + 1) : '';
      if (val.charAt(0) === ' ') val = val.slice(1);
      if (field === 'event') ev = val.trim();
      else if (field === 'data') dataLines.push(val);
    }
    function readAll() {
      return reader.read().then(function (r) {
        if (r.done) {
          buf += dec.decode();
          if (buf) buf.split(/\r?\n/).forEach(line);
          buf = '';
          dispatch();
          return;
        }
        buf += dec.decode(r.value, { stream: true });
        var parts = buf.split(/\r?\n/);
        buf = parts.pop();
        parts.forEach(line);
        return readAll();
      });
    }
    return readAll().then(function () {
      if (done) {
        return {
          ok: true, reply: String(done.reply || reply || ''), remaining: done.remaining,
          gen: done.gen || 'qwen', fellBack: !!done.fellBack, fallback_vendor: done.fallback_vendor || '',
          truncated: !!(done.truncated || done.lengthTruncated),
          reason: done.reason || '', format: done.format || 'text', mode: done.mode || '',
          request_id: done.request_id || (meta && meta.request_id) || '',
          history_dropped: done.history_dropped || 0, history_clipped: done.history_clipped || 0,
          tools: done.tools || (meta && meta.tools) || []
        };
      }
      if (err) {
        return { ok: false, status: err.status || 500, error: err.error || '', code: err.code || '',
                 reason: err.reason || '', request_id: err.request_id || (meta && meta.request_id) || '', gen: err.gen || '' };
      }
      if (reply) {
        return { ok: true, reply: reply, fellBack: false, truncated: false,
                 request_id: (meta && meta.request_id) || '', history_dropped: 0, history_clipped: 0 };
      }
      return { ok: false, status: 0, error: '网络错误，请稍后再试' };
    });
  }

  function ask(opts) {
    var base = String(opts.apiBase || '').replace(/\/+$/, '');
    var signal = opts.signal || null;
    if (signal && signal.aborted) return Promise.resolve({ ok: false, aborted: true, status: 0, error: '' });
    return turnstileToken().then(function (ts) {
      if (signal && signal.aborted) return { ok: false, aborted: true, status: 0, error: '' };
      /* widget 加载了但挑战没通过（常见于代理拦截 challenges.cloudflare.com）：本地直接提示，不再白发请求 */
      if (ts === null) {
        return {
          ok: false, status: 403, reason: 'turnstile',
          error: (window.UI && UI.t)
            ? UI.t('人机校验没有完成：如果开着代理 / VPN，请让 challenges.cloudflare.com 直连后再试，或刷新页面。',
                    '認証を完了できませんでした。プロキシ / VPN を使っている場合は、challenges.cloudflare.com を直通にしてから再試行してください。')
            : '人机校验没有完成：如果开着代理 / VPN，请让 challenges.cloudflare.com 直连后再试，或刷新页面。'
        };
      }
      var headers = { 'Content-Type': 'application/json' };
      if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
      var body = {
        question: opts.question,
        history: opts.history || [],
        context: opts.context || {},
        turnstileToken: ts
      };
      if (opts.stream !== false) body.stream = true;
      return fetch(base + '/chat', {
        method: 'POST', headers: headers,
        body: JSON.stringify(body),
        signal: signal || undefined
      }).then(function (res) {
        var ct = String((res.headers && res.headers.get && res.headers.get('content-type')) || '');
        if (res.ok && ct.indexOf('text/event-stream') >= 0 && res.body && res.body.getReader) {
          return readSse(res, opts.onDelta);
        }
        return res.json().catch(function () { return {}; }).then(function (d) {
          if (res.ok && d && d.ok) {
            return {
              ok: true, reply: String(d.reply || ''), remaining: d.remaining,
              gen: d.gen || 'qwen', fellBack: !!d.fellBack, fallback_vendor: d.fallback_vendor || '',
              truncated: !!(d.truncated || d.lengthTruncated),
              reason: d.reason || '',
              format: d.format || opts.format || 'text',
              mode: d.mode || '', requestedGen: d.requestedGen || '',
              request_id: d.request_id || '', history_dropped: d.history_dropped || 0,
              history_clipped: d.history_clipped || 0, tools: d.tools || []
            };
          }
          var msg = (d && d.error) || '';
          if (!msg && res.status === 401) msg = (window.UI && UI.t) ? UI.t('登录已过期，请重新登录', 'ログインの期限が切れました。再度ログインしてください') : '登录已过期，请重新登录';
          if (res.status === 429 && !msg) msg = (window.UI && UI.t) ? UI.t('今天的提问次数用完了，明天再来', '今日の質問回数を使い切りました。また明日') : '今天的提问次数用完了，明天再来';
          return { ok: false, status: res.status, error: msg || ('HTTP ' + res.status), code: (d && d.code) || '',
                   reason: (d && d.reason) || '', gen: (d && d.gen) || '', request_id: (d && d.request_id) || '' };
        });
      });
    }).catch(function (err) {
      if (err && (err.name === 'AbortError' || (signal && signal.aborted))) return { ok: false, aborted: true, status: 0, error: '' };
      return { ok: false, status: 0, error: '网络错误，请稍后再试' };
    });
  }

  function addMessage(logEl, role, text, actions) {
    var row = document.createElement('div');
    row.className = 'jpchat-row is-' + (role === 'user' ? 'user' : 'bot');
    var b = document.createElement('div');
    b.className = 'jpchat-bubble';
    b.textContent = text;
    row.appendChild(b);
    if (actions && actions.length) {
      var bar = document.createElement('div');
      bar.className = 'jpchat-acts';
      actions.forEach(function (a) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'jpchat-act';
        btn.textContent = a.label;
        btn.addEventListener('click', a.onClick);
        bar.appendChild(btn);
      });
      row.appendChild(bar);
    }
    logEl.appendChild(row);
    if (logEl.scrollHeight) logEl.scrollTop = logEl.scrollHeight;
    return row;
  }

  window.JPChat = { ask: ask, addMessage: addMessage, turnstileToken: turnstileToken, siteKey: SITE_KEY };
})();

