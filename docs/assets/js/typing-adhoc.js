/* W87 打字练习：跨板块入口的本机临时题（T8）。
   未命中静态书的句子（我的书 / 其它书 / 选区 / 我的句子）在这里现场生成最小题；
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

  function make(lang, text, src, ref, extra) {
    var display = clean(text);
    if (!display) return null;
    var l = lang === "zh" ? "zh" : "ja";
    var sid = "local:" + hash(l + "|" + display);
    var it = {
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
    var ex = extra || {};
    /* P4：卡片带读音 / 拼音时，运行时现场生成 units / char_units（假名行 + 罗马音 + 单元高亮） */
    var rd = clean(ex.reading || "").slice(0, 200);
    if (l === "ja" && rd && root.TypingUnits) {
      var built = root.TypingUnits.enrichJa(rd);
      if (built) {
        it.reading = built.reading;
        it.units = built.units;
        it.char_units = root.TypingUnits.charUnits(display, built.units);
      }
    }
    if (l === "zh" && ex.pinyin) {
      var py = Array.isArray(ex.pinyin) ? ex.pinyin : String(ex.pinyin).split(/\s+/);
      it.pinyin = py.map(function (x) { return String(x || ""); });
    }
    if (ex.zh) it.zh = String(ex.zh).slice(0, 4000);
    return it;
  }

  root.TypingAdhoc = {
    hash: hash,
    clean: clean,
    make: make,
    normalizeSrc: normalizeSrc
  };
})(typeof window !== "undefined" ? window : globalThis);
