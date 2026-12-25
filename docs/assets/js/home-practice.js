/* 首页内嵌练习台（日文书库 / 中文书库首页共用）。
   用 iframe 复用真实练习台 typing.html?embed=home：ローマ字 / かな / 手写临摹、日语 / 中文、听这句 / 问这句 / 换一句 都由练习台同一套代码提供。
   这里只负责按 iframe 内容高度自适应。 */
(function () {
  "use strict";
  var sec = document.getElementById("practice");
  if (!sec) return;
  var frame = document.getElementById("phFrame");
  if (!frame) return;
  frame.style.height = "520px";
  window.addEventListener("message", function (ev) {
    var d = ev.data || {};
    if (d.type === "pv-embed-h" && d.id === "phFrame") {
      var h = Math.max(150, Math.min(1600, Number(d.h) || 360));
      frame.style.height = h + "px";
    }
  });
})();
