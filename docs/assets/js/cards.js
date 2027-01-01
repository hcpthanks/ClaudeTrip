/* W98：我的句子（句子卡片）共享客户端。构建时拷到 assets/js/cards.js。
 * 存本机 jp-cards-v1，登录后分批推服务端 /cards；助手保存、资料池我的句子、打字页共用。
 * 所有文本用 textContent 渲染，这里只处理数据。 */
(function () {
  'use strict';
  var LS = 'jp-cards-v1', SET_LS = 'jp-typing-set-v1';
  var CARD_MAX = 2000, BATCH = 100, SET_MAX = 100, SET_TEXT_MAX = 300;
  var GENRE_SUGGESTIONS = ['小说', '新闻', '例句', '对话', '歌词', '演讲', '其他'];
  var CHANNEL = {
    assistant: ['双语助手', 'バイリンガルアシスタント'],
    topic: ['单元音频', '単元音声'],
    pool: ['资料池', '資料庫'],
    listen: ['精听', '精聴'],
    reader: ['书页', '本ページ'],
    manual: ['手动', '手動']
  };

  function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lset(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lrem(k) { try { localStorage.removeItem(k); } catch (e) { } }
  function T(zh, ja) { return window.UI ? window.UI.t(zh, ja) : zh; }
  function apiBase() {
    if (location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
      return 'http://127.0.0.1:8787';
    }
    return 'https://api.hcpthanks.ccwu.cc';
  }
  function token() { return ls('jp-token'); }
  function clip(s, n) { return String(s == null ? '' : s).slice(0, n); }
  function normText(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function h32(s) {
    var h = 5381, str = String(s || '');
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function assistantId(text) { return 'a' + h32('assistant|' + normText(text)); }
  function channelLabel(card) {
    var k = String((card && card.src && card.src.kind) || 'manual');
    var p = CHANNEL[k] || CHANNEL.manual;
    return T(p[0], p[1]);
  }
  function cardLang(card) {
    if (card && (card.lang === 'ja' || card.lang === 'zh')) return card.lang;
    var t = String((card && card.text) || '');
    if (/[\u3040-\u30ff]/.test(t)) return 'ja';
    if (card && card.pinyin) return 'zh';
    return 'ja';
  }

  function load() {
    try {
      var db = JSON.parse(ls(LS) || '{}');
      if (db && Array.isArray(db.items)) { db.v = db.v || 1; return db; }
    } catch (e) { }
    return { v: 1, items: [] };
  }
  function save(db) {
    db.v = db.v || 1;
    return lset(LS, JSON.stringify(db));
  }
  function liveItems() { return load().items.filter(function (x) { return x && !x.deleted; }); }
  function findById(id) {
    var hit = null;
    load().items.forEach(function (x) { if (x && x.id === id && !hit) hit = x; });
    return hit;
  }
  /* 按文本找一条活卡（助手保存去重 / 资料池/打字页「已存」状态） */
  function findLiveByText(text) {
    var want = normText(text);
    if (!want) return null;
    var hit = null, nonAssistant = null;
    liveItems().forEach(function (x) {
      if (normText(x.text) !== want && normText(x.orig) !== want) return;
      if (String((x.src && x.src.kind) || '') === 'assistant') { if (!hit) hit = x; }
      else if (!nonAssistant) nonAssistant = x;
    });
    return nonAssistant || hit;
  }

  function cleanDraft(d, old, now) {
    var src = d.src || {};
    var text = clip(d.text, 2000);
    var c = {
      id: String(d.id || ''),
      text: text,
      orig: clip(d.orig || text, 2000),
      zh: clip(d.zh, 4000),
      ruby: clip(d.ruby, 2000),
      src: { kind: clip(src.kind, 20), id: clip(src.id, 80), name: clip(src.name, 120) },
      at: Number(d.at) || 0, end: Number(d.end) || 0, audio: clip(d.audio, 500),
      added: Number((old && old.added) || d.added) || now,
      updated: now, deleted: 0, dirty: 1
    };
    var keys = ['author', 'genre', 'lang', 'pinyin', 'explain'];
    var max = { author: 60, genre: 20, lang: 8, pinyin: 2000, explain: 2000 };
    var only = !!d.onlyFields;
    keys.forEach(function (k) {
      if (old && only) { c[k] = old[k] || ''; return; }
      var has = Object.prototype.hasOwnProperty.call(d, k);
      c[k] = has ? clip(d[k], max[k]) : (old ? (old[k] || '') : '');
      if (k === 'author' || k === 'genre') c[k] = String(c[k]).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
      if (k === 'lang') c[k] = (c[k] === 'ja' || c[k] === 'zh') ? c[k] : '';
    });
    if (d.readingMeta !== undefined) c.readingMeta = d.readingMeta || null;
    else c.readingMeta = old ? (old.readingMeta || null) : null;
    /* P4 收藏扩列：sentenceKey / audioKey / level / tags / originAgent / itemType（缺省保留旧值） */
    function pickStr(k, max) {
      if (d[k] !== undefined) return clip(d[k], max);
      return old ? (old[k] || '') : '';
    }
    c.sentenceKey = pickStr('sentenceKey', 160);
    c.audioKey = pickStr('audioKey', 220);
    c.level = pickStr('level', 4).toUpperCase();
    c.originAgent = pickStr('originAgent', 12);
    c.itemType = (function () {
      var t = String(pickStr('itemType', 12) || 'sentence').toLowerCase();
      return ['sentence', 'word', 'grammar', 'explain'].indexOf(t) >= 0 ? t : 'sentence';
    })();
    if (d.tags !== undefined) {
      var tg = Array.isArray(d.tags) ? d.tags : String(d.tags || '').split(/[,，]/);
      c.tags = tg.map(function (x) { return clip(String(x || '').trim(), 24); }).filter(Boolean).slice(0, 8);
    } else c.tags = old ? (old.tags || []) : [];
    return c;
  }

  function draftId(d) {
    var src = d.src || {};
    if (d.id) return String(d.id);
    if (src.kind === 'assistant') return assistantId(d.text);
    return 'c' + h32(String(src.kind || '') + ':' + String(src.id || '') + '|' + normText(d.orig || d.text));
  }

  function postBatch(batch) {
    return fetch(apiBase() + '/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
      body: JSON.stringify({ items: batch })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d || {} }; });
    });
  }

  function applyAck(batch, aliases, dropDirty) {
    var db = load(), stamp = {}, aliasIds = {};
    batch.forEach(function (b) { stamp[b.id] = b.updated || 0; });
    Object.keys(aliases || {}).forEach(function (k) { aliasIds[k] = 1; });
    db.items = db.items.filter(function (x) { return x && !aliasIds[x.id]; });
    db.items.forEach(function (x) {
      if (stamp[x.id] === undefined || x.updated !== stamp[x.id]) return;
      if (dropDirty) x.dirty = 0;
      else x.dirty = 0;
    });
    save(db);
  }

  /* 分批推服务端；aliases 会把重复的助手卡从本机去掉。409 不重试，网络失败留 dirty。 */
  function pushMany(list) {
    var out = { ok: true, n: 0, aliases: {}, failed: 0, code: '', status: 0, error: '' };
    if (!token() || !list || !list.length) return Promise.resolve(out);
    var queue = list.slice();
    function step() {
      if (!queue.length) return Promise.resolve(out);
      var batch = queue.splice(0, BATCH);
      return postBatch(batch).then(function (res) {
        if (res.status === 401) {
          lrem('jp-token'); lrem('jp-ent');
          out.ok = false; out.status = 401; out.failed += batch.length;
          return out;
        }
        if (res.status === 409 || (res.d && res.d.code === 'cards_full')) {
          out.ok = false; out.code = 'cards_full'; out.status = 409;
          out.error = (res.d && res.d.error) || '';
          applyAck(batch, {}, true);
          return out;
        }
        if (!(res.d && res.d.ok)) {
          out.ok = false; out.failed += batch.length;
          if (res.d && res.d.error) out.error = String(res.d.error);
          return step();
        }
        out.n += Number(res.d.n) || 0;
        var al = res.d.aliases || {};
        Object.keys(al).forEach(function (k) { out.aliases[k] = al[k]; });
        applyAck(batch, al, false);
        return step();
      }).catch(function () {
        out.ok = false; out.failed += batch.length;
        return step();
      });
    }
    return step();
  }

  /* 批量保存（助手弹层 / 手动）：drafts 为卡片草稿；返回 {ok, saved:[card], aliases, code, status}。 */
  function saveDrafts(drafts) {
    var db = load(), now = Date.now(), saved = [], aliases = {}, skipped = 0;
    var idx = {};
    db.items.forEach(function (x, i) { if (x && x.id) idx[x.id] = i; });
    (drafts || []).forEach(function (raw) {
      var d = raw || {};
      var text = normText(d.text);
      if (!text) { skipped++; return; }
      var src = d.src || { kind: 'manual', id: '', name: '' };
      var id = draftId({ id: d.id, src: src, text: text });
      if (src.kind === 'assistant') {
        var hit = findLiveByText(text);
        if (hit && hit.id !== id) {
          aliases[String(d.id || id)] = hit.id;
          saved.push(hit);
          return;
        }
      }
      var old = idx[id] !== undefined ? db.items[idx[id]] : null;
      var card = cleanDraft({ id: id, src: src, text: text, orig: d.orig, zh: d.zh, ruby: d.ruby, at: d.at, end: d.end, audio: d.audio,
        author: d.author, genre: d.genre, lang: d.lang, pinyin: d.pinyin, explain: d.explain, readingMeta: d.readingMeta,
        sentenceKey: d.sentenceKey, audioKey: d.audioKey, level: d.level, tags: d.tags, originAgent: d.originAgent, itemType: d.itemType }, old, now);
      if (old) db.items[idx[id]] = card;
      else { db.items.unshift(card); idx[id] = 0; refreshIdx(db, idx); }
      saved.push(card);
    });
    if (!save(db)) return Promise.resolve({ ok: false, code: 'local_full', saved: [], aliases: aliases, error: T('浏览器存储满了，没存下来。', 'ブラウザの保存領域がいっぱいです。') });
    if (!token()) return Promise.resolve({ ok: true, saved: saved, aliases: aliases, n: 0, local: true, skipped: skipped });
    return pushMany(saved).then(function (res) {
      Object.keys(aliases).forEach(function (k) { if (!res.aliases[k]) res.aliases[k] = aliases[k]; });
      res.saved = saved;
      res.skipped = skipped;
      return res;
    });
  }

  function refreshIdx(db, idx) { db.items.forEach(function (x, i) { if (x && x.id) idx[x.id] = i; }); }

  /* 改一张已存卡（资料池「改标签」/ 读音确认）：整卡 LWW 推送。 */
  function updateCard(id, patch) {
    var db = load(), now = Date.now(), card = null, at = -1;
    db.items.forEach(function (x, i) { if (x && x.id === id) { card = x; at = i; } });
    if (!card) return Promise.resolve({ ok: false, code: 'not_found' });
    Object.keys(patch || {}).forEach(function (k) {
      if (k === 'deleted') { card.deleted = patch.deleted ? 1 : 0; return; }
      if (k === 'id' || k === 'dirty' || k === 'updated' || k === 'added') return;
      card[k] = patch[k];
    });
    card.author = clip(String(card.author || '').trim(), 60);
    card.genre = clip(String(card.genre || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), 20);
    card.lang = (card.lang === 'ja' || card.lang === 'zh') ? card.lang : '';
    card.updated = now;
    card.dirty = 1;
    db.items[at] = card;
    if (!save(db)) return Promise.resolve({ ok: false, code: 'local_full' });
    if (!token()) return Promise.resolve({ ok: true, card: card, local: true });
    return pushMany([card]).then(function (res) {
      return { ok: res.ok, card: card, code: res.code, status: res.status, error: res.error, local: false };
    });
  }

  /* ---------- 本组（先收 → 批量打字） ---------- */
  function buildSet(cards, opts) {
    opts = opts || {};
    var lang = opts.lang === 'zh' ? 'zh' : 'ja';
    var items = [], seen = {}, skipped = { empty: 0, long: 0, capped: 0 };
    (cards || []).forEach(function (c) {
      if (!c || c.deleted) return;
      var text = normText(c.text);
      if (!text) { skipped.empty++; return; }
      if (cardLang(c) !== lang) return;
      if (text.length > SET_TEXT_MAX) { skipped.long++; return; }
      if (seen[text]) return;
      seen[text] = 1;
      var rd = (c.readingMeta && c.readingMeta.kana) ? c.readingMeta.kana : (c.ruby || '');
      items.push({ cardId: c.id, text: text, zh: clip(c.zh, 4000), ruby: clip(c.ruby, 2000), reading: clip(rd, 2000),
        pinyin: clip(c.pinyin || '', 2000), src: 'sentencebook', ref: c.id, _added: Number(c.added) || 0 });
    });
    items.sort(function (a, b) { return a._added - b._added; });
    if (items.length > SET_MAX) { skipped.capped = items.length - SET_MAX; items = items.slice(0, SET_MAX); }
    items.forEach(function (it) { delete it._added; });
    var now = Date.now();
    return {
      v: 1, id: 's' + h32(lang + '|' + now + '|' + items.length + '|' + (items[0] ? items[0].cardId : '')),
      createdAt: now, lang: lang, source: 'sentencebook', title: clip(opts.title || '', 80),
      items: items, skipped: { empty: skipped.empty, long: skipped.long, capped: skipped.capped }
    };
  }
  function saveSet(set) { return lset(SET_LS, JSON.stringify(set)); }
  function loadSet() {
    try {
      var s = JSON.parse(ls(SET_LS) || 'null');
      if (s && s.v === 1 && Array.isArray(s.items)) return s;
    } catch (e) { }
    return null;
  }

  window.JPCards = {
    LS: LS, SET_LS: SET_LS, CARD_MAX: CARD_MAX, GENRE_SUGGESTIONS: GENRE_SUGGESTIONS,
    load: load, save: save, liveItems: liveItems, findById: findById, findLiveByText: findLiveByText,
    normText: normText, h32: h32, assistantId: assistantId, clip: clip, T: T,
    apiBase: apiBase, token: token, channelLabel: channelLabel, cardLang: cardLang,
    cleanDraft: cleanDraft, draftId: draftId,
    pushMany: pushMany, saveDrafts: saveDrafts, updateCard: updateCard,
    buildSet: buildSet, saveSet: saveSet, loadSet: loadSet
  };
})();
