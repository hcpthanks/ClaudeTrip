/* W101 打字页本组（先收 → 批量打字）：协议 jp-typing-set-v1（JPCards.buildSet / saveSet / loadSet）。
   一组一种语言，≤100 句；本组逐条解析成书上的原题（浅拷贝，照常 POST 成绩）或整句临时题（只记本机）。
   队列 S.queue = {kind:'set', setId, set, items, kinds, entries, pos, results, skipped}；
   末句「看本组结果 →」进 #tySetSummary，可只练错的 / 再练一遍。
   依赖 host：state / t / engine / adhoc / startItem / setHint。 */
(function (root) {
  "use strict";
  var host = null;
  var KEY = "jp-typing-set-v1";

  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function TE() { return host.engine; }
  function AD() { return host.adhoc; }
  function JC() { return root.JPCards; }

  function load() {
    var jc = JC();
    if (jc && jc.loadSet) return jc.loadSet();
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || "null");
      if (s && s.v === 1 && Array.isArray(s.items)) return s;
    } catch (e) {}
    return null;
  }
  function save(set) {
    var jc = JC();
    if (jc && jc.saveSet) return jc.saveSet(set);
    try { localStorage.setItem(KEY, JSON.stringify(set)); return true; } catch (e) { return false; }
  }

  function findStatic(text) {
    var s = S(), want = TE().normalize(text || ""), hit = null;
    (s.items || []).forEach(function (it) {
      if (!hit && !it.adhoc && TE().normalize(it.display) === want) hit = it;
    });
    return hit;
  }

  /* 一条收藏 → 题目：优先精确匹配当前书（浅拷贝，不改原件），否则整句临时题。 */
  function itemFor(lang, entry) {
    var text = String((entry && entry.text) || "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 300) return null;
    var hit = findStatic(text);
    if (hit) {
      var copy = {};
      Object.keys(hit).forEach(function (k) { copy[k] = hit[k]; });
      if (entry && entry.ruby) copy.ruby = entry.ruby;
      /* P4：收藏卡的读音优先（带 reading 且与书内原题不同 → 运行时重建 units / char_units） */
      if (lang === "ja" && entry && entry.reading && root.TypingUnits && entry.reading !== copy.reading) {
        var built = root.TypingUnits.enrichJa(entry.reading);
        if (built) {
          copy.reading = built.reading;
          copy.units = built.units;
          copy.char_units = root.TypingUnits.charUnits(copy.display || text, built.units);
        }
      }
      return copy;
    }
    var ad = AD() && AD().make(lang, text, "sentencebook", (entry && (entry.ref || entry.cardId)) || "", {
      reading: entry && entry.reading, pinyin: entry && entry.pinyin, zh: entry && entry.zh
    });
    return ad || null;
  }

  function resolve(set) {
    var lang = set.lang === "zh" ? "zh" : "ja";
    var out = { items: [], kinds: [], entries: [] };
    (set.items || []).forEach(function (en) {
      var it = itemFor(lang, en);
      if (!it) return;
      out.items.push(it);
      out.kinds.push(it.adhoc ? "adhoc" : "bank");
      out.entries.push(en);
    });
    return out;
  }

  function queueFor(set, res, pos, extra) {
    var n = res.items.length;
    var p = Math.max(0, Math.min(Number(pos) || 0, Math.max(0, n - 1)));
    var q = {
      kind: "set", setId: set.id, set: set,
      items: res.items, kinds: res.kinds, entries: res.entries,
      pos: p, results: {}, skipped: set.skipped || {}
    };
    if (extra) Object.keys(extra).forEach(function (k) { q[k] = extra[k]; });
    return q;
  }

  function hintSkipped(set) {
    var sk = (set && set.skipped) || {};
    var long = Number(sk.long) || 0;
    if (long > 0) {
      host.setHint(T("已跳过 " + long + " 句超过 300 字的句子。", "300 字を超える " + long + " 文はスキップしました。"), "warn");
    }
  }

  function start(set, pos) {
    if (!set || !set.items || !set.items.length) return;
    var res = resolve(set);
    if (!res.items.length) {
      host.setHint(T("本组里没有能练的句子。", "このセットに練習できる文がありません。"), "warn");
      return;
    }
    var q = queueFor(set, res, pos);
    S().queue = q;
    host.startItem(res.items[q.pos], true);
    hintSkipped(set);
  }

  /* 结果页 / 跳过调用：只记本组队列（错题照旧走 WR.record）。 */
  function record(item, wrong) {
    var q = S().queue;
    if (!q || q.kind !== "set" || !item) return;
    q.results[item.id] = !!wrong;
  }
  function recordSkip(item) {
    var q = S().queue;
    if (!q || q.kind !== "set" || !item) return;
    if (q.results[item.id] === undefined) q.results[item.id] = "skip";
  }

  function tally(q) {
    var pass = 0, wrong = 0, skip = 0;
    (q.items || []).forEach(function (it) {
      var r = q.results[it.id];
      if (r === false) pass++;
      else if (r === true) wrong++;
      else skip++;
    });
    return { total: (q.items || []).length, pass: pass, wrong: wrong, skip: skip };
  }

  function hideStages() {
    ["tyEmpty", "tyPractice", "tyResult"].forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = true;
    });
  }

  function showSummary() {
    var q = S().queue;
    if (!q || q.kind !== "set") return;
    var s = S(), t = tally(q), sum = $("tySetSummary");
    if (!sum) return;
    hideStages();
    sum.hidden = false;
    s.current = null; s.index = -1; s.done = true; s.feed = null;
    $("tySetTotal").textContent = String(t.total);
    $("tySetPass").textContent = String(t.pass);
    $("tySetWrongN").textContent = String(t.wrong);
    $("tySetSkipN").textContent = String(t.skip);
    var nb = 0, na = 0;
    (q.kinds || []).forEach(function (k) { if (k === "bank") nb++; else na++; });
    var parts = [T("书 " + nb + " 句 · 临时题 " + na + " 句", "本 " + nb + " 文・臨時 " + na + " 文")];
    var long = Number((q.skipped && q.skipped.long) || 0);
    if (long) parts.push(T("入组时跳过超长 " + long + " 句", "長すぎる " + long + " 文をスキップ"));
    $("tySetNote").textContent = parts.join(" · ");
    var wo = $("tySetWrongOnly");
    wo.hidden = t.wrong === 0;
    wo.textContent = T("只练本组错题 (" + t.wrong + ")", "このセットの間違いだけ (" + t.wrong + ")");
    $("tySetAgain").textContent = T("再练本组 (" + t.total + ")", "このセットをもう一度 (" + t.total + ")");
    $("tyMeta").textContent = T("本组 · 结果", "このセット · 結果");
    $("tyBar").style.width = "100%";
    host.setHint(T("本组练完了。", "セットが終わりました。"), "normal");
    try { sum.focus(); } catch (e) {}
  }

  function wrongOnly() {
    var q = S().queue;
    if (!q || q.kind !== "set") return;
    var res = { items: [], kinds: [], entries: [] };
    (q.items || []).forEach(function (it, i) {
      if (q.results[it.id] !== true) return;
      res.items.push(it); res.kinds.push(q.kinds[i]); res.entries.push(q.entries[i]);
    });
    if (!res.items.length) return;
    S().queue = queueFor(q.set, res, 0, { wrongOnly: true });
    host.startItem(res.items[0], true);
  }

  function again() {
    var q = S().queue;
    if (!q || q.kind !== "set" || !q.set) return;
    start(q.set, 0);
  }

  function bindSummary() {
    var wo = $("tySetWrongOnly"), ag = $("tySetAgain");
    if (wo) wo.addEventListener("click", wrongOnly);
    if (ag) ag.addEventListener("click", again);
  }

  root.TypingSet = {
    KEY: KEY,
    mount: function (h) { host = h; bindSummary(); },
    load: load,
    save: save,
    resolve: resolve,
    itemFor: itemFor,
    start: start,
    record: record,
    recordSkip: recordSkip,
    tally: tally,
    showSummary: showSummary,
    wrongOnly: wrongOnly,
    again: again
  };
})(typeof window !== "undefined" ? window : globalThis);
