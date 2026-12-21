/* W87 打字练习：跨板块入口的本机临时题（T8）。
   未命中静态题库的句子（我的书 / 其它书 / 选区 / 句子本）在这里现场生成最小题；
   id 为 <lang>:local:<hash>@1，只写本机错题，不提交 Worker。 */
(function (root) {
  "use strict";

  var MAX_LEN = 300;
  var SOURCES = ["book", "ingest", "mybook", "pool", "sentencebook", "assistant", "adhoc"];

  function hash(str) {
    var h = 2166136261 >>> 0;
    var s = String(str == null ? "" : str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return ("0000000" + h.toString(16)).slice(-8);
  }

  function clean(text) {
    return String(text == null ? "" : text).replace(/\s+/g, " ").trim().slice(0, MAX_LEN);
  }

  function normalizeSrc(src) {
    var s = String(src || "").toLowerCase();
    return SOURCES.indexOf(s) >= 0 ? s : "adhoc";
  }

  function make(lang, text, src, ref) {
    var display = clean(text);
    if (!display) return null;
    var l = lang === "zh" ? "zh" : "ja";
    var sid = "local:" + hash(l + "|" + display);
    return {
      id: l + ":" + sid + "@1",
      sentence_id: sid,
      display: display,
      item_version: 1,
      grading_config: { normalize: "nfc", strip: "punct", width: "strict" },
      source_kind: "local",
      adhoc: true,
      src: normalizeSrc(src),
      source_ref: String(ref || "")
    };
  }

  root.TypingAdhoc = {
    hash: hash,
    clean: clean,
    make: make,
    normalizeSrc: normalizeSrc
  };
})(typeof window !== "undefined" ? window : globalThis);
