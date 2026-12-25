/* W107 练习台顶栏进度文案（原 W101 欢迎页已撤，入口直接进统一来源选择器）：
   队列 meta、「看本组结果 →」按钮文案。依赖 host：state / t。 */
(function (root) {
  "use strict";
  var host = null;
  function S() { return host.state(); }
  function $(id) { return document.getElementById(id); }
  function T(zh, ja) { return host.t(zh, ja); }
  function queueLabel(q) {
    if (q.kind === "set") return T("本组", "このセット");
    if (q.kind === "wrong") return T("错题", "間違い");
    if (q.kind === "mine") return T("我的句子", "マイ文庫");
    return "";
  }
  function setNextLabel(q, pos) {
    var el = $("tyNext");
    if (!el) return;
    var last = !!(q && q.kind === "set" && pos + 1 >= q.items.length);
    var zh = last ? "看本组结果 →" : "下一句 →";
    var ja = last ? "セットの結果へ →" : "次の文 →";
    el.setAttribute("data-zh", zh);
    el.setAttribute("data-ja", ja);
    el.textContent = T(zh, ja);
  }
  function update() { }
  function meta() {
    var s = S(), q = s.queue;
    if (q && q.items && q.items.length) {
      var pos = Math.max(0, Math.min(q.pos || 0, q.items.length - 1));
      $("tyMeta").textContent = queueLabel(q) + " · " +
        T("第 " + (pos + 1) + " / " + q.items.length + " 句", (pos + 1) + " / " + q.items.length + " 文");
      setNextLabel(q, pos);
      return;
    }
    setNextLabel(null, 0);
    if (!s.meta && !(s.current && s.current.adhoc)) return;
    var total = s.items.length;
    if (s.current && s.current.adhoc) {
      var d = s.current.display;
      $("tyMeta").textContent = T("临时练这句 · 只记本机", "臨時の文 · この端末だけ") + " · " +
        d.slice(0, 24) + (d.length > 24 ? "…" : "");
    } else if (s.current && s.index >= 0) {
      $("tyMeta").textContent = s.meta.title + " · " +
        T("第 " + (s.index + 1) + " / " + total + " 句", (s.index + 1) + " / " + total + " 文");
    } else {
      $("tyMeta").textContent = s.meta.title + " · " + T(total + " 句", total + " 文");
    }
  }
  root.TypingWelcome = {
    mount: function (h) { host = h; },
    update: update,
    meta: meta
  };
})(typeof window !== "undefined" ? window : globalThis);
