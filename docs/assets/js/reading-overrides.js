window.JP_RV={"v": "1", "ja": {"夜も眠れぬ": "よるもねむれぬ", "今日の夜も眠れぬ": "きょうのよるもねむれぬ", "絵を描く": "えをかく", "君": "きみ", "俺": "おれ", "女": "おんな", "男": "おとこ", "想う": "おもう", "眠れ": "ねむれ", "眠れぬ": "ねむれぬ", "付き合っ": "つきあっ", "付き合って": "つきあって", "付き合う": "つきあう", "一人": "ひとり", "二人": "ふたり", "今日": "きょう", "明日": "あした", "大人": "おとな", "上手": "じょうず", "人気": "にんき", "角": "かど", "表": "おもて", "五月": "ごがつ", "夏目漱石": "なつめそうせき", "函館": "はこだて", "東京": "とうきょう", "日本": "にほん", "京都": "きょうと", "今日は": "きょうは", "肉身": "にくしん", "三千代": "みちよ", "門野": "かどの", "夜もすがら": "よもすがら", "出でて": "いでて", "締って": "しまって", "了念": "りょうねん"}, "zh": {"长大": "zhǎng dà", "成长": "chéng zhǎng", "银行": "yín háng", "行走": "xíng zǒu", "快乐": "kuài lè", "音乐": "yīn yuè", "重新": "chóng xīn", "重要": "zhòng yào", "重来": "chóng lái", "重量": "zhòng liàng", "还是": "hái shì", "还有": "hái yǒu", "归还": "guī huán", "偿还": "cháng huán", "了解": "liǎo jiě", "得到": "dé dào", "觉得": "jué de", "睡觉": "shuì jiào", "地方": "dì fang", "处理": "chǔ lǐ", "好处": "hǎo chù", "爱好": "ài hào", "数学": "shù xué", "因为": "yīn wèi", "认为": "rèn wéi", "朝着": "cháo zhe", "朝阳": "zhāo yáng", "收藏": "shōu cáng", "西藏": "xī zàng", "看着": "kàn zhe", "穿着": "chuān zhe", "传记": "zhuàn jì", "传达": "chuán dá", "弹琴": "tán qín", "子弹": "zǐ dàn", "调查": "diào chá", "调整": "tiáo zhěng", "答案": "dá àn", "答应": "dā ying", "曾经": "céng jīng", "解放": "jiě fàng", "角色": "jué sè", "角度": "jiǎo dù", "露水": "lù shuǐ", "露面": "lòu miàn", "着重": "zhuó zhòng", "着火": "zháo huǒ", "便宜": "pián yi", "方便": "fāng biàn", "东西": "dōng xi", "房子": "fáng zi", "孩子": "hái zi", "朋友": "péng you", "时候": "shí hou", "先生": "xiān sheng", "学生": "xué sheng", "名字": "míng zi", "漂亮": "piào liang", "窗户": "chuāng hu", "衣服": "yī fu", "哪儿": "nǎr", "一会儿": "yī huìr", "一点儿": "yì diǎnr", "花儿": "huār"}};
/* 读音生效区前端助手（P1）：最长匹配切分文本，命中段带覆盖读法。
   数据由构建脚本写入同文件的 window.JP_RV = {v, ja:{surface:reading}, zh:{...}}；
   未命中片段由各页面原引擎（kuromoji / pinyin-pro / 静态 ruby）处理。 */
(function () {
  var DATA = window.JP_RV || { v: '0', ja: {}, zh: {} };
  var TABLES = {};
  ['ja', 'zh'].forEach(function (lang) {
    var map = DATA[lang] || {};
    var max = 0;
    Object.keys(map).forEach(function (k) { if (k.length > max) max = k.length; });
    TABLES[lang] = { map: map, max: max };
  });

  function inBounds(b, i) { return !b || b[i] === true; }

  function split(text, lang, boundaries) {
    var s = String(text == null ? '' : text);
    var t = TABLES[lang] || TABLES.ja;
    var map = t.map, max = t.max;
    var b = boundaries || null;
    var out = [], buf = '', i = 0, n = s.length;
    while (i < n) {
      var hit = null;
      for (var ln = Math.min(max, n - i); ln > 0; ln--) {
        if (b && (!inBounds(b, i) || !inBounds(b, i + ln))) continue;
        var sub = s.slice(i, i + ln);
        if (Object.prototype.hasOwnProperty.call(map, sub)) { hit = [sub, map[sub]]; break; }
      }
      if (hit) {
        if (buf) { out.push({ t: buf, r: null }); buf = ''; }
        out.push({ t: hit[0], r: hit[1] });
        i += hit[0].length;
      } else {
        buf += s.charAt(i);
        i += 1;
      }
    }
    if (buf) out.push({ t: buf, r: null });
    return out;
  }

  function boundsOf(list, key) {
    var b = {}, pos = 0;
    b[0] = true;
    for (var i = 0; i < list.length; i++) {
      pos += String((list[i] && list[i][key]) || '').length;
      b[pos] = true;
    }
    return b;
  }

  function reading(surface, lang) {
    var t = TABLES[lang] || TABLES.ja;
    return Object.prototype.hasOwnProperty.call(t.map, surface) ? t.map[surface] : '';
  }

  window.JPReadingOverrides = {
    version: String(DATA.v || '0'),
    split: split,
    boundsOf: boundsOf,
    reading: reading,
    count: function (lang) { return Object.keys((TABLES[lang] || TABLES.ja).map).length; }
  };
})();
