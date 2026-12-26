/* W101 打字页成绩提交（从 typing_page.js 拆出）：/typing/attempts、待补交队列 jp-typing-pending-v1。
   依赖 host：state / api / token。 */
(function (root) {
  "use strict";
  var host = null;
  var PENDING_KEY = "jp-typing-pending-v1";
  function S() { return host.state(); }
  function readJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || "null"); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  /* ---------- 提交成绩 ---------- */
  function uuid() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return "k" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  var FP_KEY = "jp-typing-device-v1";
  function deviceFp() {
    var fp = "";
    try { fp = localStorage.getItem(FP_KEY) || ""; } catch (e) {}
    if (!fp) {
      fp = uuid();
      try { localStorage.setItem(FP_KEY, fp); } catch (e) {}
    }
    return fp;
  }
  function loadQuota(api, tok, done) {
    var headers = {};
    if (tok) headers.Authorization = "Bearer " + tok;
    fetch(api + "/typing/quota?fp=" + encodeURIComponent(deviceFp()), { headers: headers })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (d) { if (d && d.ok) done(d); })
      .catch(function () { });
  }
  function send(payload, tok) {
    var headers = { "Content-Type": "application/json" };
    if (tok) headers.Authorization = "Bearer " + tok;
    return fetch(host.api() + "/typing/attempts", {
      method: "POST",
      headers: headers,
      body: JSON.stringify(payload)
    }).then(function (r) {
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          var e = new Error("status " + r.status);
          e.status = r.status;
          e.code = (d && d.code) || "";
          throw e;
        });
      }
      return r.json();
    });
  }
  function dropPendingError(err) { return !!(err && (err.status === 400 || err.status === 401 || err.status === 429)); }
  function shouldQueueError(err) { return !err || !err.status || err.status >= 500; }
  function queuePending(payload) {
    var list = readJSON(PENDING_KEY, []);
    list.push(payload);
    if (list.length > 200) list = list.slice(list.length - 200);
    writeJSON(PENDING_KEY, list);
  }
  function dropPending(idem) {
    var left = readJSON(PENDING_KEY, []).filter(function (x) { return x.idem_key !== idem; });
    writeJSON(PENDING_KEY, left);
  }
  function flush() {
    var tok = host.token();
    var list = readJSON(PENDING_KEY, []);
    if (!tok || !list.length) return;
    var landed = 0, pending = list.length;
    list.forEach(function (p) {
      send(p, tok).then(function () {
        dropPending(p.idem_key);
        landed++;
      }).catch(function (err) {
        if (dropPendingError(err)) {
          dropPending(p.idem_key);
          try { console.warn("[typing] 丢弃无法补交的记录", err.status, err.code || ""); } catch (e) {}
        }
      }).then(function () {
        pending--;
        if (!pending && landed && root.TypingWrong) root.TypingWrong.refreshProgress();
      });
    });
  }
  function submit(item, res, typedText, opts) {
    if (!item || item.adhoc) return;
    var tok = host.token();
    var st = S();
    var mode = (opts && opts.mode) || (st.lang === "ja" ? (st.whole ? "kana" : "romaji") : "direct");
    var inputText = opts && opts.input != null ? opts.input : typedText;
    /* R3：打错再改对时 input_text 只剩改对后的文本，错键次数必须走 strict_errors（Worker 计入 errors） */
    var strictErr = (opts && opts.strictErrors != null) ? opts.strictErrors
      : (res && res.strictErrors != null ? res.strictErrors : 0);
    var payload = {
      item_id: item.id,
      sentence_id: item.sentence_id,
      skill: "write",
      lang: st.lang,
      mode: mode,
      input_text: String(inputText || "").slice(0, 2000),
      duration_ms: Math.max(1, Math.round(res.durationMs)),
      item_version: Number(item.item_version) || 1,
      strict_errors: Math.max(0, Math.round(Number(strictErr) || 0)),
      fp: deviceFp(),
      idem_key: uuid()
    };
    send(payload, tok).then(function (d) {
      if (d && d.quota && host.setQuota) host.setQuota(d.quota);
      if (root.TypingWrong) root.TypingWrong.refreshProgress();
    }).catch(function (err) {
      if (dropPendingError(err)) {
        if (err.status === 429 && host.quotaExhausted) host.quotaExhausted();
        try { console.warn("[typing] 丢弃被拒绝的成绩", err.status, err.code || ""); } catch (e) {}
        return;
      }
      if (tok && shouldQueueError(err)) queuePending(payload);
    });
  }
  root.TypingSubmit = {
    mount: function (h) { host = h; },
    submit: submit,
    flush: flush,
    deviceFp: deviceFp,
    loadQuota: loadQuota
  };
})(typeof window !== "undefined" ? window : globalThis);
