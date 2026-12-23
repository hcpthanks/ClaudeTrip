/* W87 打字页整句模式（T3/T4/T9）：中文 / かな / 本机临时题的字数、拼音行、读音进度、提交判分。
   依赖 host：state / t / engine / kana / hintOn / fitTarget / showResult / setHint / now。 */
(function (root) {
  "use strict";
  var host = null;
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function TE() { return host.engine; }

  function kanaProgress(units, typed) {
    var acc = "", done = 0, cur = -1;
    for (var i = 0; i < units.length; i++) {
      var prev = acc;
      acc += units[i].kana;
      if (typed.length >= acc.length && typed.indexOf(acc) === 0) { done = i + 1; continue; }
      if (typed.indexOf(prev) === 0 && acc.indexOf(typed) === 0) cur = i;
      break;
    }
    return { done: done, cur: cur };
  }

  function jaProgress(s, typedKana) {
    if (s.feed) return { done: s.feed.unit, cur: s.feed.unit };
    var units = (s.current && s.current.units) || [];
    if (s.whole) {
      var norm = host.kana ? host.kana.normalizeJa(typedKana || "") : String(typedKana || "");
      var pg = kanaProgress(units, norm);
      return { done: pg.done, cur: pg.cur };
    }
    return { done: 0, cur: 0 };
  }

  function renderJaTarget(it, prog, typedKana) {
    var s = S();
    var el = $("tyTarget");
    var te = TE();
    var cfg = it.grading_config;
    var loc = "ja";
    var chars = te.splitGraphemes(String(it.display || ""), loc);
    var cu = it.char_units;
    var hasMap = !!(cu && cu.length === chars.length && it.units && it.units.length);
    var typed = te.splitGraphemes(te.normalize(typedKana || "", cfg), "zh");
    var expected = te.splitGraphemes(te.normalize(it.display || "", cfg), loc);
    var common = 0;
    while (common < typed.length && common < expected.length && typed[common] === expected[common]) common++;
    el.textContent = "";
    el.classList.remove("has-py");
    var gi = 0;
    chars.forEach(function (ch, idx) {
      var sp = document.createElement("span");
      if (!te.normalize(ch, cfg)) {
        sp.className = "ty-ch is-punct";
        sp.textContent = ch;
        el.appendChild(sp);
        return;
      }
      var cls = "ty-ch";
      var m = hasMap ? cu[idx] : null;
      if (hasMap) {
        if (m && m[1] <= prog.done) cls += " is-done";
        else if (m && prog.cur >= m[0] && prog.cur < m[1]) cls += " is-cur";
      } else if (it.adhoc) {
        if (gi < common) cls += " is-done";
        else if (gi === common && common < typed.length) cls += " is-cur";
      }
      sp.className = cls;
      sp.textContent = ch;
      el.appendChild(sp);
      gi++;
    });
    host.fitTarget();
  }

  function renderReading(typedKana) {
    var s = S();
    var el = $("tyReading");
    var it = s.current;
    if (s.lang !== "ja" || !it) {
      el.hidden = true; el.textContent = "";
      return;
    }
    var prog = jaProgress(s, typedKana);
    renderJaTarget(it, prog, typedKana);
    if (!it.reading || !host.hintOn()) {
      el.hidden = true; el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = "";
    var units = it.units || [];
    var joined = units.map(function (u) { return u.kana; }).join("");
    if (joined !== it.reading) { el.textContent = it.reading; return; }
    units.forEach(function (u, i) {
      var sp = document.createElement("span");
      if (i < prog.done) sp.className = "is-done";
      else if (i === prog.cur) sp.className = "is-cur";
      sp.textContent = u.kana;
      el.appendChild(sp);
    });
  }

  function updateCount(text) {
    var s = S();
    if (!s.current) return;
    if (s.lang === "ja") {
      var norm = host.kana ? host.kana.normalizeJa(text || "") : String(text || "");
      var typedN = TE().splitGraphemes(norm, "ja");
      var best = host.kana ? host.kana.bestCandidate(s.current, norm) : { text: norm };
      var expN = TE().splitGraphemes(best.text, "ja");
      $("tyZhCount").textContent = T("已输入 " + typedN.length + " / " + expN.length + " 字",
        "入力済み " + typedN.length + " / " + expN.length + " 文字");
      renderReading(text || "");
      return;
    }
    var exp = TE().splitGraphemes(TE().normalize(s.current.display, s.current.grading_config), "zh");
    var input = $("tyInput");
    if (s.lang === "zh" && s.wh) {
      evaluateZh(input);
      text = input.value;
    }
    if (s.lang === "zh" && s.wh && s.wh.badKey) {
      host.setHint(T("这个字不对，退格改一下；改对才继续。", "この字が違います。消して直すと進めます。"), "warn");
    } else if (s.lang === "zh") {
      host.setHint(host.defaultHint ? host.defaultHint() : T("用中文输入法（拼音等）把整句打出来，再点「提交」或按 Enter。", "中国語 IME（ピンインなど）で文を打ち、「提出」か Enter。"), "normal");
    }
    var typed = TE().splitGraphemes(TE().normalize(text || "", s.current.grading_config), "zh");
    $("tyZhCount").textContent = T("已输入 " + typed.length + " / " + exp.length + " 字",
      "入力済み " + typed.length + " / " + exp.length + " 文字");
    renderZhTarget(text || "");
  }

  function renderZhTarget(text) {
    var s = S();
    var el = $("tyTarget");
    if (!s.current) return;
    var loc = "zh";
    var cfg = s.current.grading_config;
    var expected = TE().splitGraphemes(TE().normalize(s.current.display, cfg), loc);
    var typed = TE().splitGraphemes(TE().normalize(text || "", cfg), loc);
    var common = 0;
    while (common < typed.length && common < expected.length && typed[common] === expected[common]) common++;
    var mismatch = common < typed.length && common < expected.length;
    var py = s.current.pinyin || null;
    var showPy = !!py && host.hintOn() && s.lang === "zh";
    el.textContent = "";
    el.classList.toggle("has-py", showPy);
    var gi = 0;
    TE().splitGraphemes(String(s.current.display), loc).forEach(function (ch, idx) {
      var sp = document.createElement("span");
      if (!TE().normalize(ch, cfg)) {
        sp.className = "ty-ch is-punct";
        sp.textContent = ch;
      } else {
        var cls = "ty-ch";
        if (gi < common) cls += " is-done";
        else if (gi === common && common < expected.length) {
          cls += " is-cur";
          if (mismatch) cls += " is-bad";
        } else if (gi === common && common === expected.length && typed.length > expected.length) {
          cls += " is-bad";
        }
        sp.className = cls;
        sp.textContent = ch;
        if (showPy) sp.setAttribute("data-py", py[idx] || "");
        gi++;
      }
      el.appendChild(sp);
    });
    host.fitTarget();
  }

  /* 中文严格纠错：上屏后第一个错字处停住，多余字截掉；退格改对才继续。 */
  function splitTyped(text, cfg) {
    var raw = TE().splitGraphemes(String(text || ""), "zh");
    var norm = [], idxOf = [];
    raw.forEach(function (ch, i) {
      TE().splitGraphemes(TE().normalize(ch, cfg), "zh").forEach(function (nc) {
        if (nc) { norm.push(nc); idxOf.push(i); }
      });
    });
    return { raw: raw, norm: norm, idxOf: idxOf };
  }

  function evaluateZh(input) {
    var s = S();
    if (!s.current) return;
    var cfg = s.current.grading_config;
    var expected = TE().splitGraphemes(TE().normalize(s.current.display, cfg), "zh");
    var z = splitTyped(input.value, cfg);
    var common = 0;
    while (common < z.norm.length && common < expected.length && z.norm[common] === expected[common]) common++;
    var extra = z.norm.length > expected.length;
    var mismatch = (common < z.norm.length && common < expected.length) || extra;
    if (!s.wh) s.wh = { errors: 0, badKey: "", badAt: -1 };
    if (mismatch) {
      var wrong = z.norm[common] || "";
      var key = common + "|" + wrong;
      if (s.wh.badKey !== key) {
        s.wh.errors = (s.wh.errors || 0) + 1;
        s.wh.badKey = key;
      }
      s.wh.badAt = common;
      var rawIdx = (common < z.idxOf.length) ? z.idxOf[common] : (z.raw.length - 1);
      var keep = rawIdx >= 0 ? z.raw.slice(0, rawIdx + 1).join("") : "";
      if (input.value !== keep) input.value = keep;
      if (host.flashWrong) host.flashWrong();
      host.setHint(T("这个字不对，退格改一下；改对才继续。", "この字が違います。消して直すと進めます。"), "warn");
    } else {
      s.wh.badKey = "";
      s.wh.badAt = -1;
    }
    return z;
  }

  function submit() {
    var s = S();
    if (!s.current || s.done || !s.whole) return;
    var text = $("tyInput").value;
    if (!text.trim()) {
      host.setHint(T("先输入这句再提交", "文を入力してから提出してください"), "warn");
      return;
    }
    if (s.lang === "zh" && s.wh && s.wh.badKey) {
      host.setHint(T("这个字不对，退格改一下；改对才继续。", "この字が違います。消して直すと進めます。"), "warn");
      return;
    }
    s.done = true;
    var ms = Math.max(1, Math.round(host.now() - (s.startedAt || host.now())));
    var res;
    if (s.lang === "ja") {
      var ks = host.kana.scoreWhole(s.current, text);
      res = {
        accuracy: ks.accuracy, matched: ks.matched, errors: ks.errors,
        cpm: Math.round(ks.matched / Math.max(ms / 60000, 1e-6)),
        durationMs: ms, ops: ks.ops, target: ks.target
      };
    } else {
      var zs = TE().score(s.current.display, text, "zh", s.current.grading_config);
      var strictN = (s.wh && s.wh.errors) || 0;
      var errAll = zs.errors + strictN;
      var totalAll = Math.max(zs.total || zs.matched || 0, 1);
      var acc = Math.max(0, 1 - errAll / totalAll) * 100;
      res = {
        accuracy: Math.round(acc * 100) / 100, matched: zs.matched, errors: errAll,
        cpm: Math.round(zs.matched / Math.max(ms / 60000, 1e-6)),
        durationMs: ms, ops: zs.ops, strictErrors: strictN
      };
    }
    host.showResult(res, text);
  }

  root.TypingWhole = {
    mount: function (h) { host = h; },
    renderReading: renderReading,
    updateCount: updateCount,
    submit: submit
  };
})(window);
