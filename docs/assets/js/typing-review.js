/* W90 打字页 Leitner 三盒复习（S9，本机 jp-typing-review-v1）。
   做错 → 盒 1（dueAt = now）；盒 1 对 → 盒 2（+3 天）；盒 2 对 → 盒 3（+7 天）；
   盒 3 再对 → 移出；任意一次做错回盒 1。与错题本并存：错题本管最近错过的，复习表管调度。
   依赖 host：state / t / readJSON / writeJSON / startItem / adhoc。 */
(function (root) {
  "use strict";
  var KEY = "jp-typing-review-v1";
  var DAY = 86400000;
  var host = null;
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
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
    render(now);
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
  function practiceRows(rows, row) {
    var items = rows.map(function (r) { return r.item; });
    var pos = row ? items.indexOf(row.item) : 0;
    S().queue = { kind: "review", items: items, pos: pos < 0 ? 0 : pos, results: {} };
    host.startItem(items[pos < 0 ? 0 : pos], true);
  }
  function render(at) {
    if (!host) return;
    var now = at == null ? Date.now() : at;
    var allRows = entries(S().lang, now);
    var q = String(S().query || "").trim().toLowerCase();
    var rows = q ? allRows.filter(function (e) { return String(e.item.display || "").toLowerCase().indexOf(q) >= 0; })
      : allRows;
    var btn = $("tyReviewBtn");
    if (btn) {
      btn.hidden = allRows.length === 0;
      btn.textContent = allRows.length ? T("错题复习 " + allRows.length + " 句", "間違い復習 " + allRows.length + " 文") : "";
    }
    var box = $("tyReview");
    if (!box) return;
    box.hidden = allRows.length === 0;
    if ($("tyReviewEmpty")) $("tyReviewEmpty").hidden = allRows.length > 0;
    $("tyReviewMeta").textContent = allRows.length ? T(allRows.length + " 句", allRows.length + " 文") : "";
    var list = $("tyReviewList");
    list.textContent = "";
    if (allRows.length && !rows.length) {
      var crumb = document.createElement("p");
      crumb.className = "ty-crumb";
      crumb.textContent = T("没有匹配的句子。", "該当する文がありません。");
      list.appendChild(crumb);
    }
    rows.forEach(function (e) {
      var row = document.createElement("button");
      row.type = "button";
      row.className = "ty-item ty-wrong-row ty-review-row";
      var t = document.createElement("span");
      t.className = "ty-item-t";
      t.textContent = e.item.display;
      var meta = document.createElement("span");
      meta.className = "ty-wrong-meta";
      meta.textContent = T("盒 " + (e.rec.box || 1), "箱 " + (e.rec.box || 1));
      row.appendChild(t);
      row.appendChild(meta);
      row.addEventListener("click", function () { practiceRows(allRows, e); });
      list.appendChild(row);
    });
    $("tyReviewStart").hidden = allRows.length === 0;
    if (host.updateWelcome) host.updateWelcome();
  }
  function startDue() {
    var rows = entries(S().lang);
    if (rows.length) practiceRows(rows, null);
  }
  function mount(h) {
    host = h;
    var btn = $("tyReviewBtn");
    if (btn) btn.addEventListener("click", function () {
      if (host.openPickerTab) host.openPickerTab("review");
      else startDue();
    });
    var start = $("tyReviewStart");
    if (start) start.addEventListener("click", startDue);
  }
  root.TypingReview = {
    KEY: KEY,
    mount: mount,
    update: update,
    entries: entries,
    render: render,
    startDue: startDue
  };
})(typeof window !== "undefined" ? window : globalThis);
