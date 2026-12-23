/* W98 四栏双语块前端模块（build/reading_blocks.js → assets/js/reading.js）。
 * 纯 DOM / textContent 渲染；解析规则与 Worker src/reading.js 的 parseFourFieldBlocks 镜像。
 * window.JPReading: parseFourFieldBlocks / detectDir / renderBlocks / verifyBlocks /
 *                   applyVerify / statusLabel / extractCandidates / normJa / normPinyin / splitSentences */
(function () {
  'use strict';

  var FIELD_ALIASES = {
    ja2zh: {
      source: ['日文原文', '原文', '日语原文', '日文'],
      reading: ['日文假名', '假名', '读音', '日语假名', '假名读音'],
      explain: ['日语解说', '解説', '解说', '日语解説', '日本語解説'],
      translation: ['中文意思', '中文译文', '中文释义', '中文', '日本語訳', '日语译文', '日文译文']
    },
    zh2ja: {
      source: ['中文原文', '原文', '中文'],
      reading: ['中文拼音', '拼音', '汉语拼音'],
      explain: ['中文解说', '解说', '解説'],
      translation: ['日语意思', '日语译文', '日本語訳', '日语', '日文译文']
    },
    note: ['補足', '补足', '补充', '备注', '小提示', '提示'],
    extra: ['読み', '读音补充']
  };

  var LABELS = {
    ja2zh: { source: '日文原文', reading: '日文假名', explain: '日语解说', translation: '中文意思' },
    zh2ja: { source: '中文原文', reading: '中文拼音', explain: '中文解说', translation: '日语意思' }
  };
  var LABELS_JA = {
    ja2zh: { source: '日本語原文', reading: '日本語の読み', explain: '日本語の解説', translation: '中国語の意味' },
    zh2ja: { source: '中国語原文', reading: '中国語のピンイン', explain: '中国語の解説', translation: '日本語の意味' }
  };

  var STATUS = {
    verified: '已核', dict_checked: '词典已核', likely: '较可信',
    ambiguous: '待确认', unverified: '未核', user_verified: '你选的'
  };
  var STATUS_JA = {
    verified: '確認済み', dict_checked: '辞書で確認', likely: '有力',
    ambiguous: '要確認', unverified: '未確認', user_verified: 'あなたの選択'
  };
  function uiLang() { return (window.UI && window.UI.lang) ? window.UI.lang() : 'zh'; }
  function T(zh, ja) { return uiLang() === 'ja' ? ja : zh; }
  function labelsFor(dir) { return (uiLang() === 'ja' ? LABELS_JA : LABELS)[dir] || (uiLang() === 'ja' ? LABELS_JA.ja2zh : LABELS.ja2zh); }

  function aliasMap(dir) {
    var table = FIELD_ALIASES[dir] || FIELD_ALIASES.ja2zh;
    var out = {};
    ['source', 'reading', 'explain', 'translation'].forEach(function (k) {
      (table[k] || []).forEach(function (a) { out[a] = k; });
    });
    FIELD_ALIASES.note.forEach(function (a) { out[a] = 'note'; });
    FIELD_ALIASES.extra.forEach(function (a) { out[a] = 'extra'; });
    return out;
  }

  function stripFences(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n')
      .split('\n').filter(function (ln) { return !/^\s*```/.test(ln); }).join('\n');
  }

  function cleanLabel(raw) {
    return String(raw || '').replace(/^[\s【\[*`]+|[\s】\]*`:：]+$/g, '')
      .replace(/^\d+\s*[.、．]\s*/, '').trim();
  }

  function parseFieldLine(line, aliases) {
    var m = /^\s*(?:[-*·]\s*)?([^\s:：]{1,16})\s*[:：]\s*(.*)$/.exec(line);
    if (!m) return null;
    var key = aliases[cleanLabel(m[1])];
    if (!key) return null;
    return { key: key, value: String(m[2] || '').trim() };
  }

  function blockStart(line) {
    var t = String(line || '').trim();
    if (!t) return null;
    var m = /^#{1,4}\s*(\d{1,2})\b\s*(.*)$/.exec(t);
    if (m) return { n: parseInt(m[1], 10), title: String(m[2] || '').trim() };
    m = /^(\d{1,2})\s*[、．.)）]\s*(.*)$/.exec(t);
    if (m && m[2] && /[：:]/.test(m[2]) === false && /^[\u3040-\u30ff\u4e00-\u9fff]/.test(m[2])) {
      return { n: parseInt(m[1], 10), title: m[2].trim() };
    }
    return null;
  }

  function isSeparator(line) {
    return /^\s*(?:-{3,}|—{3,}|_{3,}|={3,})\s*$/.test(line);
  }

  function detectDir(text) {
    var t = String(text || '');
    if (/中文拼音\s*[:：]|中文原文\s*[:：]|中文解说\s*[:：]|日语意思\s*[:：]/.test(t)) return 'zh2ja';
    return 'ja2zh';
  }

  function parseFourFieldBlocks(text, opts) {
    var o = opts || {};
    var dir = o.dir === 'zh2ja' ? 'zh2ja' : (o.dir === 'ja2zh' ? 'ja2zh' : detectDir(text));
    var aliases = aliasMap(dir);
    var lines = stripFences(text).split('\n');
    var blocks = [];
    var pre = [];
    var tail = [];
    var cur = null;
    var lastKey = '';
    var numbered = lines.some(function (ln) {
      return /^\s*#{1,4}\s*\d/.test(ln) || /^\s*\d{1,2}\s*[、．.)）]\s*\S/.test(ln);
    });

    function push() {
      if (!cur) return;
      ['source', 'reading', 'explain', 'translation', 'note', 'extra'].forEach(function (k) { cur[k] = String(cur[k] || '').trim(); });
      if (cur.source || cur.reading || cur.translation || cur.explain) blocks.push(cur);
      cur = null;
      lastKey = '';
    }
    function start(n, title) {
      push();
      cur = { id: String(n), n: n, title: title || '', source: '', reading: '', explain: '', translation: '', note: '', extra: '' };
    }
    function appendTo(obj, key, value) {
      obj[key] = obj[key] ? obj[key] + '\n' + value : value;
    }

    lines.forEach(function (line) {
      var trimmed = line.trim();
      var startHit = blockStart(line);
      if (startHit) { start(startHit.n, startHit.title); return; }
      if (isSeparator(line)) { push(); return; }
      if (!numbered && /^\s*[#＃]+\s*$/.test(trimmed)) { push(); return; }
      var field = parseFieldLine(line, aliases);
      if (field) {
        if (!cur) {
          if (field.key === 'source' && blocks.length === 0) {
            start(1, '');
          } else if (blocks.length === 0) {
            pre.push(line);
            return;
          } else {
            appendTo(blocks[blocks.length - 1], field.key, field.value);
            return;
          }
        }
        appendTo(cur, field.key, field.value);
        lastKey = field.key;
        return;
      }
      if (cur) {
        if (!trimmed) return;
        if (lastKey) cur[lastKey] += '\n' + trimmed;
        else cur.title = cur.title ? cur.title + ' ' + trimmed : trimmed;
      } else if (blocks.length === 0) {
        pre.push(line);
      } else {
        tail.push(line);
      }
    });
    push();
    var complete = blocks.some(function (b) { return b.source && b.reading; });
    return {
      dir: dir, blocks: blocks, preamble: pre.join('\n').trim(), tail: tail.join('\n').trim(),
      ok: blocks.length > 0, complete: complete
    };
  }

  function toHiragana(s) {
    return String(s || '').replace(/[\u30a1-\u30f6]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0x60); });
  }
  function lettersOnly(s) { return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); }
  function normJa(s) { return lettersOnly(toHiragana(String(s || '').normalize ? String(s).normalize('NFKC') : s)); }
  function normPinyin(s) {
    var v = String(s || '').normalize ? String(s).normalize('NFKC').toLowerCase() : String(s || '').toLowerCase();
    return lettersOnly(v.replace(/u:/g, 'ü'));
  }

  var END_RE = /[。！？!?]/;
  var CLOSE_RE = /[」』）)】》"”’]/;
  function splitSentences(text) {
    var s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    var out = [];
    var buf = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === '\n') { if (buf.trim()) out.push(buf.trim()); buf = ''; continue; }
      buf += ch;
      if (END_RE.test(ch) || (ch === '.' && (i + 1 >= s.length || /\s/.test(s[i + 1])))) {
        while (i + 1 < s.length && CLOSE_RE.test(s[i + 1])) buf += s[++i];
        if (buf.trim()) out.push(buf.trim());
        buf = '';
      }
    }
    if (buf.trim()) out.push(buf.trim());
    return out;
  }

  /* ---------- 渲染（纯 DOM） ---------- */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderBlocks(container, parsed) {
    var labels = labelsFor(parsed.dir);
    container.textContent = '';
    container.className = (container.className ? container.className + ' ' : '') + 'rd-wrap';
    if (parsed.preamble) container.appendChild(el('p', 'rd-pre', parsed.preamble));
    parsed.blocks.forEach(function (b, i) {
      var card = el('div', 'rd-block');
      card.dataset.blockId = b.id || String(i + 1);
      var n = b.n != null ? b.n : (i + 1);
      var head = el('p', 'rd-head', '#' + n + (b.title ? ' ' + b.title : ''));
      card.appendChild(head);
      ['source', 'reading', 'explain', 'translation'].forEach(function (key) {
        if (!b[key]) return;
        var row = el('div', 'rd-field rd-' + key);
        row.appendChild(el('span', 'rd-k', labels[key]));
        row.appendChild(el('span', 'rd-v', b[key]));
        card.appendChild(row);
      });
      if (b.extra) card.appendChild(el('p', 'rd-note', b.extra));
      if (b.note) card.appendChild(el('p', 'rd-note', '補足：' + b.note));
      container.appendChild(card);
    });
    if (parsed.tail) container.appendChild(el('p', 'rd-tail', parsed.tail));
    return container;
  }

  function statusLabel(s) {
    return (uiLang() === 'ja' ? STATUS_JA : STATUS)[s] || T(STATUS.unverified, STATUS_JA.unverified);
  }

  function sourcesText(arr) {
    if (!arr || !arr.length) return '';
    return arr.join('+');
  }

  /* 核对结果挂到对应的 .rd-block 上；不自动改写原栏（enforce=0），由用户点「采用此读音」。
     默认只展示一个推荐读法 + 状态徽章；其他读法折叠在 details 里。 */
  function applyVerify(container, res, opts) {
    var o = opts || {};
    if (!res || !res.ok || !res.blocks) return;
    var cards = container.querySelectorAll('.rd-block');
    var byId = {};
    Array.prototype.forEach.call(cards, function (c) { byId[c.dataset.blockId] = c; });
    res.blocks.forEach(function (rb, idx) {
      var card = byId[rb.id] || cards[idx];
      if (!card) return;
      var old = card.querySelector('.rd-verify');
      if (old) old.parentNode.removeChild(old);
      var box = el('div', 'rd-verify');
      box.dataset.status = rb.status || 'unverified';
      var top = el('div', 'rd-vtop');
      top.appendChild(el('span', 'rd-badge is-' + (rb.status || 'unverified'), statusLabel(rb.status)));
      if (res.degraded) top.appendChild(el('span', 'rd-degd', T('仅词典核对', '辞書のみで確認')));
      else if (res.verifier) top.appendChild(el('span', 'rd-by', T('核对：', '確認：') + res.verifier));
      if (res.cacheHit) top.appendChild(el('span', 'rd-by', T('缓存', 'キャッシュ')));
      box.appendChild(top);
      if (rb.issues && rb.issues.length) {
        box.appendChild(el('p', 'rd-issue', rb.issues.join('；')));
      }
      var optsArr = (rb.options || []).filter(function (op) { return op && op.reading; });
      var rec = null;
      optsArr.forEach(function (op) { if (!rec && op.default) rec = op; });
      if (!rec && optsArr.length) rec = optsArr[0];
      if (rec) {
        var one = el('p', 'rd-one');
        one.appendChild(el('span', 'rd-one-l', T('推荐读法', 'おすすめの読み')));
        one.appendChild(document.createTextNode(rec.reading));
        if (rec.label) one.appendChild(el('span', 'rd-one-note', rec.label));
        box.appendChild(one);
        var alts = optsArr.filter(function (op) { return op.reading !== rec.reading; });
        if (alts.length) {
          var det = el('details', 'rd-more');
          det.appendChild(el('summary', null, T('其他读法 (', '他の読み (') + alts.length + ')'));
          var body = el('div', 'rd-more-body');
          var ul = el('ul', 'rd-alt');
          alts.forEach(function (op) {
            var li = el('li');
            li.appendChild(document.createTextNode(op.reading));
            if (op.label) li.appendChild(el('em', 'rd-alt-l', op.label));
            if (op.sources && op.sources.length) li.appendChild(el('small', 'rd-alt-s', sourcesText(op.sources)));
            ul.appendChild(li);
          });
          body.appendChild(ul);
          det.appendChild(body);
          box.appendChild(det);
        }
        var btn = el('button', 'rd-adopt', T('采用此读音', 'この読みを採用'));
        btn.type = 'button';
        btn.addEventListener('click', function () {
          box.dataset.status = 'user_verified';
          var badge = box.querySelector('.rd-badge');
          if (badge) { badge.textContent = statusLabel('user_verified'); badge.className = 'rd-badge is-user_verified'; }
          if (typeof o.onChoose === 'function') o.onChoose(rb.id || String(idx + 1), rec.reading);
        });
        box.appendChild(btn);
      }
      if (rb.rejected && rb.rejected.length) {
        box.appendChild(el('p', 'rd-rej', T('原读法：', '元の読み：') + rb.rejected.join(' / ')));
      }
      card.appendChild(box);
    });
    if (o.uid === undefined) o.uid = '';
    return res;
  }

  function verifyBlocks(apiBase, token, dir, blocks, opts) {
    var o = opts || {};
    var base = String(apiBase || '').replace(/\/+$/, '');
    var body = {
      dir: dir,
      context: { genre: o.genre || '' },
      blocks: (blocks || []).map(function (b) {
        return { id: String(b.id || ''), source: b.source || '', reading: b.reading || '', generator: b.generator || '' };
      })
    };
    if (o.mode) body.mode = o.mode;
    return fetch(base + '/reading/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (res.ok && d && d.ok) return d;
        return { ok: false, status: res.status, error: (d && d.error) || ('HTTP ' + res.status), code: (d && d.code) || '' };
      });
    }).catch(function () { return { ok: false, status: 0, error: '网络错误' }; });
  }

  /* ---------- 收藏候选（无四栏块时的兜底切句） ---------- */
  var SKIP_LINE_RE = /^(解说|解説|说明|提示|注意|前提|補足|补足|补充|小提示|中文意思|中文译文|日语意思|日语译文|日文假名|中文拼音|日文原文|中文原文|日语解说|中文解说)\s*[:：]/;

  function extractCandidates(text) {
    var out = [];
    var seen = {};
    String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (line) {
      var t = line.replace(/^\s*(?:[-*·•]|\d+\s*[.、．)])\s*/, '').trim();
      if (!t || SKIP_LINE_RE.test(t)) return;
      if (/^#{1,4}\s*\d|\s*-{3,}\s*$/.test(t)) return;
      splitSentences(t).forEach(function (sent) {
        var s = sent.replace(/\s+/g, ' ').trim();
        if (s.length < 2 || s.length > 300) return;
        var lang = /[\u3040-\u30ff]/.test(s) ? 'ja' : (/[\u4e00-\u9fff]/.test(s) ? 'zh' : '');
        if (!lang) return;
        if (seen[s]) return;
        seen[s] = 1;
        out.push({ text: s, lang: lang });
      });
    });
    return out;
  }

  window.JPReading = {
    parseFourFieldBlocks: parseFourFieldBlocks,
    detectDir: detectDir,
    renderBlocks: renderBlocks,
    applyVerify: applyVerify,
    verifyBlocks: verifyBlocks,
    statusLabel: statusLabel,
    extractCandidates: extractCandidates,
    splitSentences: splitSentences,
    normJa: normJa,
    normPinyin: normPinyin,
    LABELS: LABELS,
    STATUS: STATUS
  };
})();
