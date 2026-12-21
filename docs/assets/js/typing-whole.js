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
    var cursor = Math.min(typed.length, expected.length);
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
        else if (gi === cursor) cls += " is-cur";
        else if (gi < typed.length) cls += " is-bad";
        sp.className = cls;
        sp.textContent = ch;
        if (showPy) sp.setAttribute("data-py", py[idx] || "");
        gi++;
      }
      el.appendChild(sp);
    });
    host.fitTarget();
  }

  function submit() {
    var s = S();
    if (!s.current || s.done || !s.whole) return;
    var text = $("tyInput").value;
    if (!text.trim()) {
      host.setHint(T("先输入这句再提交", "文を入力してから提出してください"), "warn");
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
      res = {
        accuracy: zs.accuracy, matched: zs.matched, errors: zs.errors,
        cpm: Math.round(zs.matched / Math.max(ms / 60000, 1e-6)),
        durationMs: ms, ops: zs.ops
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
