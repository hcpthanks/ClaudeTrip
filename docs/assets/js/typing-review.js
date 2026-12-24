/* W90 打字页 Leitner 三盒复习表（本机 jp-typing-review-v1）。
   做错 → 盒 1（dueAt = now）；盒 1 对 → 盒 2（+3 天）；盒 2 对 → 盒 3（+7 天）；
   盒 3 再对 → 移出；任意一次做错回盒 1。
   2026-12-24：不再单独有「今日复习」入口；错题列表（typing_wrong.js）用它把该重练的排最前。
   依赖 host：state / readJSON / writeJSON / adhoc。 */
(function (root) {
  "use strict";
  var KEY = "jp-typing-review-v1";
  var DAY = 86400000;
  var host = null;
  function S() { return host.state(); }
  function langStore(lang) {
    var all = host.readJSON(KEY, {});
    if (!all || typeof all !== "object") all = {};
    if (!all[lang] || typeof all[lang] !== "object") all[lang] = {};
    return { all: all, mine: all[lang] };
  }
  function itemFor(id, rec) {
    var s = S();
    if (s.byId[id]) return s.byId[id];
    if (rec && rec.d && host.adhoc) {
      var it = host.adhoc.make(s.lang, rec.d, rec.src || "");
      if (it && it.id === id) return it;
    }
    return null;
  }
  function gapOf(box) { return box >= 3 ? 7 * DAY : 3 * DAY; }
  function update(item, res, wrong, at) {
    if (!item) return;
    var now = at == null ? Date.now() : at;
    var st = langStore(S().lang);
    var cur = st.mine[item.id] || null;
    if (wrong) {
      var rec = { box: 1, dueAt: now, last: now, n: ((cur && cur.n) || 0) + 1 };
      if (item.adhoc) { rec.d = item.display.slice(0, 300); rec.src = item.src || ""; }
      st.mine[item.id] = rec;
    } else if (cur) {
      if ((cur.box || 1) >= 3) {
        delete st.mine[item.id];
      } else {
        var next = (cur.box || 1) + 1;
        st.mine[item.id] = {
          box: next, dueAt: now + gapOf(next), last: now, n: (cur.n || 0) + 1
        };
        if (cur.d) { st.mine[item.id].d = cur.d; st.mine[item.id].src = cur.src || ""; }
      }
    } else {
      return;
    }
    host.writeJSON(KEY, st.all);
  }
  function entries(lang, at) {
    var now = at == null ? Date.now() : at;
    var st = langStore(lang);
    var out = [];
    Object.keys(st.mine).forEach(function (id) {
      var rec = st.mine[id] || {};
      if ((rec.box || 1) > 3 || (rec.dueAt || 0) > now) return;
      var it = itemFor(id, rec);
      if (it) out.push({ id: id, rec: rec, item: it });
    });
    out.sort(function (a, b) { return (a.rec.dueAt || 0) - (b.rec.dueAt || 0); });
    return out;
  }
  root.TypingReview = {
    KEY: KEY,
    mount: function (h) { host = h; },
    update: update,
    entries: entries
  };
})(typeof window !== "undefined" ? window : globalThis);
