/* 练习台统一输入扩展（W106）：首页嵌入（?embed=home）。
   - 默认两本书按语言取一本，记上次练到第几句；
   - 每种语言 3 句试练：按练完的句子计（打字结果 / 手写「像，下一句」），换一句不扣；
   - 练满后显示结束卡（去练习台 + 切换语言 + 通票额度）；
   - 方式条右侧加语言切换 / 换一句；iframe 高度 postMessage 给首页。 */
(function () {
  "use strict";
  var page = document.querySelector(".ty-page");
  var EMBED = new URLSearchParams(location.search).get("embed") === "home" ||
    document.documentElement.classList.contains("pv-embed-early");
  if (!page || !EMBED) {
    window.__tyUniHome = { EMBED: false, isGateOn: function () { return false; }, exhausted: function () { return false; },
      mark: function () { }, show: function () { }, hide: function () { }, init: function () { }, addControls: function () { },
      syncLang: function () { } };
    return;
  }
  var $ = function (id) { return document.getElementById(id); };
  var UIObj = window.UI || null;
  var LS_IDX = "jp-typing-uni-idx";
  var HOME_KEY = "jp-home-typing-v1", HOME_LIMIT = 3;
  function T(zh, ja) { return UIObj && UIObj.t ? UIObj.t(zh, ja) : zh; }
  function uiLang() {
    try { return UIObj && UIObj.lang && UIObj.lang() === "ja" ? "ja" : "zh"; } catch (e) { return "zh"; }
  }
  function hostState() { return window.__typingHost ? window.__typingHost.state() : null; }
  function curItem() { var S = hostState(); return S && S.current ? S.current : null; }
  function homeData() {
    var d = null;
    try { d = JSON.parse(localStorage.getItem(HOME_KEY) || "null"); } catch (e) { d = null; }
    if (!d || typeof d !== "object") d = {};
    if (!Array.isArray(d.ja)) d.ja = [];
    if (!Array.isArray(d.zh)) d.zh = [];
    return d;
  }
  function homeDone(lang) { return homeData()[lang === "zh" ? "zh" : "ja"]; }
  function homeExhausted(lang) { return homeDone(lang).length >= HOME_LIMIT; }
  function homeMark(lang, it) {
    if (!it) return;
    var id = String(it.id || it.display || "");
    if (!id) return;
    var lg = lang === "zh" ? "zh" : "ja";
    var d = homeData();
    if (d[lg].indexOf(id) < 0) {
      d[lg].push(id);
      try { localStorage.setItem(HOME_KEY, JSON.stringify(d)); } catch (e) { }
    }
  }
  function switchLang(lg) {
    var S = hostState();
    if (S && S.lang === lg) return;
    var tabs = document.querySelectorAll("#tyLang [data-lang]");
    Array.prototype.forEach.call(tabs, function (t) {
      if (t.getAttribute("data-lang") === lg) t.click();
    });
  }
  var gateLang = null;
  function ensureHomeGate() {
    var g = $("pvHomeGate");
    if (g) return g;
    g = document.createElement("section");
    g.id = "pvHomeGate"; g.className = "pv-home-gate"; g.hidden = true;
    g.setAttribute("aria-live", "polite");
    g.innerHTML = '<p class="pv-hg-title"></p><p class="pv-hg-text"></p>' +
      '<div class="pv-hg-actions"><a class="ty-btn ty-btn-primary pv-hg-go" href="./typing.html" target="_top"></a>' +
      '<span class="pv-hg-lang"><button type="button" class="pv-mini" data-lang="ja">日本語</button>' +
      '<button type="button" class="pv-mini" data-lang="zh">中文</button></span></div>';
    Array.prototype.forEach.call(g.querySelectorAll(".pv-hg-lang [data-lang]"), function (b) {
      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        switchLang(b.getAttribute("data-lang"));
      });
    });
    var work = document.querySelector(".ty-work") || page;
    work.appendChild(g);
    return g;
  }
  function renderHomeGate(lang) {
    var g = ensureHomeGate(); if (!g) return;
    var lg = lang === "zh" ? "zh" : "ja";
    var zh = lg === "zh";
    g.querySelector(".pv-hg-title").textContent = T((zh ? "中文" : "日语") + " 3 句试练练完了。",
      (zh ? "中国語" : "日本語") + "の 3 文を練習しました。");
    g.querySelector(".pv-hg-text").textContent = T("去练习台继续：未注册 10 句/日，登录 20 句/日，2 年通票 1000 句/日。",
      "練習台へ：未登録 10 文/日、ログイン 20 文/日、2 年定期券 1000 文/日。");
    g.querySelector(".pv-hg-go").textContent = T("进练习台 →", "練習台へ →");
    gateLang = lg;
    syncLang();
  }
  function showHomeGate(lang) {
    var lg = lang === "zh" ? "zh" : "ja";
    var g = ensureHomeGate(); if (!g) return;
    var wasOn = page.classList.contains("pv-home-gate-on");
    page.classList.add("pv-home-gate-on");
    g.hidden = false;
    if (!wasOn || gateLang !== lg) renderHomeGate(lg);
    reportHeight();
  }
  function hideHomeGate() {
    page.classList.remove("pv-home-gate-on");
    var g = $("pvHomeGate"); if (g) g.hidden = true;
    gateLang = null;
  }

  function syncLang() {
    var S = hostState();
    var lg = S && S.lang === "zh" ? "zh" : "ja";
    Array.prototype.forEach.call(document.querySelectorAll(".pv-embed-lang [data-lang], .pv-hg-lang [data-lang]"), function (b) {
      b.classList.toggle("is-on", b.getAttribute("data-lang") === lg);
    });
  }
  function addControls(bar) {
    var seg = document.createElement("span");
    seg.className = "pv-embed-lang";
    [["ja", "日本語"], ["zh", "中文"]].forEach(function (p) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "pv-mini"; b.setAttribute("data-lang", p[0]);
      b.textContent = p[1];
      b.addEventListener("click", function (ev) { ev.stopPropagation(); switchLang(p[0]); });
      seg.appendChild(b);
    });
    bar.appendChild(seg);
    var chg = document.createElement("button");
    chg.type = "button"; chg.id = "pvTyChange"; chg.className = "pv-mini";
    chg.setAttribute("data-zh", "换一句"); chg.setAttribute("data-ja", "別の文");
    chg.textContent = uiLang() === "ja" ? "別の文" : "换一句";
    chg.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var r = $("tyResult");
      if (r && !r.hidden) { var nx = $("tyNext"); if (nx) { nx.click(); return; } }
      var sk = $("tySkip"); if (sk) sk.click();
    });
    bar.appendChild(chg);
    syncLang();
  }
  function reportHeight() {
    var h = Math.max(150, Math.ceil(page.getBoundingClientRect().height + 16));
    try { parent.postMessage({ type: "pv-embed-h", id: "phFrame", h: h }, "*"); } catch (e) { }
  }
  function init() {
    window.addEventListener("resize", reportHeight);
    if (window.ResizeObserver) {
      try { new ResizeObserver(reportHeight).observe(page); } catch (e) { }
    }
    setTimeout(reportHeight, 100);
    setTimeout(reportHeight, 600);
    setInterval(reportHeight, 400);
  }
  /* 首页嵌入：第 3 句练完后，下一句 / 换一句 / 手写「像，下一句」→ 显示试练结束卡 */
  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t || !t.closest) return;
    var S = hostState();
    var lang = S && S.lang === "zh" ? "zh" : "ja";
    var like = t.closest("#tyHandLike");
    if (like) {
      homeMark(lang, curItem());
      if (homeExhausted(lang)) {
        ev.preventDefault(); ev.stopPropagation();
        if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
        showHomeGate(lang);
        return;
      }
    }
    var nx = t.closest('#pvWholeResult [data-act="next"], #pvTyChange, #tySkip');
    if (nx && homeExhausted(lang)) {
      ev.preventDefault(); ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      showHomeGate(lang);
    }
  }, true);

  window.__tyUniHome = {
    EMBED: true,
    mark: homeMark,
    exhausted: homeExhausted,
    isGateOn: function () { return page.classList.contains("pv-home-gate-on"); },
    show: showHomeGate,
    hide: hideHomeGate,
    init: init,
    addControls: addControls,
    syncLang: syncLang
  };
})();
