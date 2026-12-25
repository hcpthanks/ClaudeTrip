/* W87 打字页错题本（T5）+ W89 云端错题合并（S4）：本机记录、按错次 / 时间排序、
   队列循环、临时题复原；登录后合并 /typing/progress 的 wrong（不改本机 n）。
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
  function cloudMap() {
    var c = S().cloud;
    return (c && c.wrong) || {};
  }
  /* W89 S4：/typing/progress 的 wrong 合并进云端字段（不改本机 n），recent[0] 显示上次成绩。 */
  function resetCloud() {
    S().cloud = { loaded: false, wrong: {}, last: null };
    renderLast();
  }
  function renderLast() {
    var el = $("tyCloudLast");
    if (!el) return;
    var c = S().cloud;
    if (!c || !c.loaded || !c.last) { el.hidden = true; el.textContent = ""; return; }
    var r = c.last, parts = [];
    if (typeof r.accuracy === "number") parts.push(Math.round(r.accuracy) + "%");
    if (typeof r.cpm === "number") parts.push(Math.round(r.cpm) + " CPM");
    if (r.created_at) parts.push(fmtDate(r.created_at));
    el.hidden = false;
    el.textContent = T("上次成绩（云端）：", "前回の成績（クラウド）：") + parts.join(" · ");
  }
  function setCloud(data) {
    var wrong = {};
    ((data && data.wrong) || []).forEach(function (w) {
      if (w && typeof w.item_id === "string") wrong[w.item_id] = Number(w.n) || 0;
    });
    var s = S();
    s.cloud = {
      loaded: true, wrong: wrong,
      last: (data && data.recent && data.recent[0]) ? data.recent[0] : null
    };
    renderLast();
    render();
    if (host.updateWelcome) host.updateWelcome();
  }
  function refreshProgress() {
    var s = S();
    var tok = host.token ? host.token() : "";
    var lang = s.lang;
    if (!tok) return;
    var base = host.api ? host.api() : "";
    fetch(base + "/typing/progress?lang=" + encodeURIComponent(lang) + "&limit=1", {
      headers: { "Authorization": "Bearer " + tok }
    }).then(function (r) {
      if (!r.ok) throw new Error("status " + r.status);
      return r.json();
    }).then(function (data) {
      if (lang !== S().lang) return;
      if (!data || !data.ok) return;
      setCloud(data);
    }).catch(function () {});
  }
  function localEntries(lang) {
    var mine = host.readJSON(host.key, {})[lang] || {};
    var cloud = cloudMap();
    var out = [];
    Object.keys(mine).forEach(function (id) {
      var rec = mine[id] || {};
      var it = itemForId(id, rec);
      if (it) out.push({ id: id, rec: rec, item: it, cloudN: cloud[id] || 0 });
    });
    out.sort(function (a, b) {
      return ((b.rec.n || 0) - (a.rec.n || 0)) || ((b.rec.last || 0) - (a.rec.last || 0));
    });
    return out;
  }
  function dueMap(lang, now) {
    var m = {};
    if (root.TypingReview && root.TypingReview.entries) {
      root.TypingReview.entries(lang, now).forEach(function (e) { m[e.id] = e.rec; });
    }
    return m;
  }
  function entries(lang) {
    var now = Date.now();
    var due = dueMap(lang, now);
    var local = localEntries(lang);
    var cloud = cloudMap();
    var seen = {};
    local.forEach(function (e) { seen[e.id] = true; e.due = due[e.id] || null; });
    var extra = [];
    Object.keys(cloud).forEach(function (id) {
      if (seen[id]) return;
      seen[id] = true;
      var it = itemForId(id, null);
      if (!it) return;
      extra.push({ id: id, rec: { n: 0, cloudN: cloud[id] || 0 }, item: it, cloud: true, due: due[id] || null });
    });
    extra.sort(function (a, b) { return (b.rec.cloudN || 0) - (a.rec.cloudN || 0); });
    var all = local.concat(extra);
    Object.keys(due).forEach(function (id) {
      if (seen[id]) return;
      var it = itemForId(id, due[id]);
      if (!it) return;
      all.push({ id: id, rec: { n: 0, cloudN: 0 }, item: it, due: due[id], dueOnly: true });
    });
    /* 该重练的排最前面（按到期时间），其余按错次 / 最近时间。 */
    all.sort(function (a, b) {
      if (a.due || b.due) {
        if (!a.due) return 1;
        if (!b.due) return -1;
        return (a.due.dueAt || 0) - (b.due.dueAt || 0);
      }
      return ((b.rec.n || 0) - (a.rec.n || 0)) || ((b.rec.cloudN || 0) - (a.rec.cloudN || 0)) ||
        ((b.rec.last || 0) - (a.rec.last || 0));
    });
    return all;
  }
  function cloudCount() {
    var cloud = cloudMap();
    var n = 0;
    Object.keys(cloud).forEach(function (id) { if (itemForId(id, null)) n++; });
    return n;
  }
  function render() {
    var s = S();
    var allRows = entries(s.lang);
    var q = String(s.query || "").trim().toLowerCase();
    var rows = q ? allRows.filter(function (e) { return String(e.item.display || "").toLowerCase().indexOf(q) >= 0; }) : allRows;
    var localN = allRows.filter(function (e) { return !e.cloud; }).length;
    var cloudN = cloudCount();
    var box = $("tyWrongList");
    box.textContent = "";
    if (allRows.length && !rows.length) {
      var crumb = document.createElement("p");
      crumb.className = "ty-crumb";
      crumb.textContent = T("没有匹配的句子。", "該当する文がありません。");
      box.appendChild(crumb);
    }
    var items = allRows.map(function (e) { return e.item; });
    rows.forEach(function (e) {
      var it = e.item;
      var row = document.createElement("button");
      row.type = "button";
      row.className = "ty-item ty-wrong-row" + (e.cloud ? " is-cloud" : "") + (e.due ? " is-due" : "");
      var t = document.createElement("span");
      t.className = "ty-item-t";
      t.textContent = it.display;
      var meta = document.createElement("span");
      meta.className = "ty-wrong-meta";
      if (e.due) {
        meta.textContent = T("该重练 · 盒 " + (e.due.box || 1), "復習どき · 箱 " + (e.due.box || 1));
      } else if (e.cloud) {
        meta.textContent = T("云端 · 错 " + (e.rec.cloudN || 0) + " 次", "クラウド · 誤 " + (e.rec.cloudN || 0) + " 回");
      } else {
        var when = e.rec.last ? fmtDate(e.rec.last) : "";
        meta.textContent = T("错 " + (e.rec.n || 0) + " 次", "誤 " + (e.rec.n || 0) + " 回") + (when ? " · " + when : "");
      }
      row.appendChild(t);
      row.appendChild(meta);
      row.addEventListener("click", function () {
        var at = items.indexOf(it);
        S().queue = { kind: "wrong", items: items, pos: at < 0 ? 0 : at, results: {} };
        host.startItem(it, true);
      });
      box.appendChild(row);
    });
    $("tyWrong").hidden = allRows.length === 0;
    if ($("tyWrongEmpty")) $("tyWrongEmpty").hidden = allRows.length > 0;
    if ($("tyWrongPractice")) {
      $("tyWrongPractice").hidden = allRows.length === 0;
      $("tyWrongPractice").textContent = T("练错题 (" + allRows.length + ")", "間違いを練習 (" + allRows.length + ")");
    }
    if (s.cloud && s.cloud.loaded) {
      $("tyWrongMeta").textContent = T("本机 " + localN + " · 云端 " + cloudN,
        "端末 " + localN + " · クラウド " + cloudN);
    } else {
      $("tyWrongMeta").textContent = allRows.length ? T(allRows.length + " 句", allRows.length + " 文") : "";
    }
    var dueN = allRows.filter(function (e) { return !!e.due; }).length;
    if (dueN && $("tyWrongMeta").textContent) {
      $("tyWrongMeta").textContent += T(" · 该重练 " + dueN, " · 復習どき " + dueN);
    }
    if (host.updateWelcome) host.updateWelcome();
  }
  function record(item, res, typedText, wrong, opts) {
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
    if (root.TypingReview) root.TypingReview.update(item, res, wrong);
    render();
    if (host.updateWelcome) host.updateWelcome();
    host.submitAttempt(item, res, typedText, opts);
  }
  function startPractice() {
    var rows = entries(S().lang);
    if (!rows.length) return;
    var items = rows.map(function (e) { return e.item; });
    S().queue = { kind: "wrong", items: items, pos: 0, results: {} };
    host.startItem(items[0], true);
  }
  root.TypingWrong = {
    mount: function (h) { host = h; },
    entries: entries,
    render: render,
    record: record,
    startPractice: startPractice,
    resetCloud: resetCloud,
    setCloud: setCloud,
    refreshProgress: refreshProgress
  };
})(window);
