/* W87 打字页错题本（T5）：本机错题记录、按错次 / 时间排序、队列循环、临时题复原。
   依赖 host：state / t / readJSON / writeJSON / key / adhoc / startItem / submitAttempt。 */
(function (root) {
  "use strict";
  var host = null;
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function fmtDate(ms) {
    var d = new Date(ms);
    return (d.getMonth() + 1) + "/" + d.getDate();
  }
  function itemForId(id, rec) {
    var s = S();
    if (s.byId[id]) return s.byId[id];
    if (rec && rec.d && host.adhoc) {
      var it = host.adhoc.make(s.lang, rec.d, rec.src || "");
      if (it && it.id === id) return it;
    }
    return null;
  }
  function entries(lang) {
    var mine = host.readJSON(host.key, {})[lang] || {};
    var out = [];
    Object.keys(mine).forEach(function (id) {
      var rec = mine[id] || {};
      var it = itemForId(id, rec);
      if (it) out.push({ id: id, rec: rec, item: it });
    });
    out.sort(function (a, b) {
      return ((b.rec.n || 0) - (a.rec.n || 0)) || ((b.rec.last || 0) - (a.rec.last || 0));
    });
    return out;
  }
  function render() {
    var s = S();
    var rows = entries(s.lang);
    var box = $("tyWrongList");
    box.textContent = "";
    rows.forEach(function (e) {
      var it = e.item;
      var row = document.createElement("button");
      row.type = "button";
      row.className = "ty-item ty-wrong-row";
      var t = document.createElement("span");
      t.className = "ty-item-t";
      t.textContent = it.display;
      var meta = document.createElement("span");
      meta.className = "ty-wrong-meta";
      var when = e.rec.last ? fmtDate(e.rec.last) : "";
      meta.textContent = T("错 " + (e.rec.n || 0) + " 次", "誤 " + (e.rec.n || 0) + " 回") + (when ? " · " + when : "");
      row.appendChild(t);
      row.appendChild(meta);
      row.addEventListener("click", function () { host.startItem(it); });
      box.appendChild(row);
    });
    $("tyWrong").hidden = rows.length === 0;
    $("tyWrongMeta").textContent = rows.length ? T(rows.length + " 句", rows.length + " 文") : "";
  }
  function record(item, res, typedText, wrong) {
    if (!item) return;
    var s = S();
    var store = host.readJSON(host.key, {});
    if (!store[s.lang]) store[s.lang] = {};
    if (wrong) {
      var cur = store[s.lang][item.id] || { n: 0 };
      var rec = { n: (cur.n || 0) + 1, last: Date.now() };
      if (item.adhoc) { rec.d = item.display.slice(0, 300); rec.src = item.src || ""; rec.sid = item.sentence_id; }
      store[s.lang][item.id] = rec;
    } else {
      delete store[s.lang][item.id];
    }
    host.writeJSON(host.key, store);
    s.seen[item.id] = true;
    render();
    host.submitAttempt(item, res, typedText);
  }
  function startPractice() {
    var rows = entries(S().lang);
    if (!rows.length) return;
    var items = rows.map(function (e) { return e.item; });
    S().queue = { items: items, pos: 0 };
    host.startItem(items[0], true);
  }
  root.TypingWrong = {
    mount: function (h) { host = h; },
    entries: entries,
    render: render,
    record: record,
    startPractice: startPractice
  };
})(window);
