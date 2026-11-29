/* 本地书库：上传的书只存在这台机器的 IndexedDB 里，不上传服务器。
   这里只定义工厂，具体库名由各页面在末尾实例化（中日两个库互不相通）。 */
window.BookStoreFactory = window.BookStoreFactory || (function () {
  return function (dbName) {
  var DB = dbName, VER = 2;
  var S_BOOK = 'books', S_CHAP = 'chapters', S_FILE = 'files';
  var dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(DB, VER);
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains(S_BOOK)) {
          var s = db.createObjectStore(S_BOOK, { keyPath: 'id' });
          s.createIndex('owner', 'owner', { unique: false });
        }
        if (!db.objectStoreNames.contains(S_CHAP)) {
          var c = db.createObjectStore(S_CHAP, { keyPath: 'key' });
          c.createIndex('bookId', 'bookId', { unique: false });
        }
        if (!db.objectStoreNames.contains(S_FILE)) {
          db.createObjectStore(S_FILE, { keyPath: 'id' });
        }
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }

  function run(stores, mode, fn) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(stores, mode);
        var out = fn(t);
        t.oncomplete = function () { res(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { rej(t.error); };
        t.onabort = function () { rej(t.error || new Error('事务中止')); };
      });
    });
  }

  function owner() {
    try {
      var s = JSON.parse(localStorage.getItem('jp-ent') || 'null');
      return s && s.email ? String(s.email).toLowerCase() : '';
    } catch (e) { return ''; }
  }

  /* 段落切分：一行一段；行尾没有句末标点就接到下一行（兼容 PDF 转 txt 的硬折行） */
  var HEAD = /^(第[〇零一二三四五六七八九十百千0-9]+[章节回卷部篇集](?:[ 　]*[^\s　]{1,20})?|序章|序言|自序|小引|楔子|引子|后记|尾声|跋|番外.{0,16})$/;
  var END = /[。！？…”’」』）)~～—]$/;

  function parse(text) {
    text = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    var lines = text.split('\n');
    var chapters = [], cur = { title: '正文', paras: [] }, buf = '';
    function flush() {
      var s = buf.replace(/\s+$/, '');
      if (s) cur.paras.push(s);
      buf = '';
    }
    function start(t) {
      flush();
      if (cur.paras.length) chapters.push(cur);
      cur = { title: t, paras: [] };
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].replace(/　/g, ' ').replace(/^\s+|\s+$/g, '');
      if (!line) { flush(); continue; }
      if (HEAD.test(line)) { start(line); continue; }
      buf = buf ? buf + line : line;
      if (END.test(line)) flush();
    }
    flush();
    if (cur.paras.length) chapters.push(cur);
    if (chapters.length && !chapters[0].paras.length) chapters.shift();
    var chars = 0;
    chapters.forEach(function (c) {
      c.paras.forEach(function (p) { chars += p.length; });
    });
    return { chapters: chapters, chars: chars };
  }

  function newId() {
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function isText(file) {
    return /\.txt$/i.test(file.name || '') || file.type === 'text/plain';
  }

  /* 假名 / 汉字 / 总字数：用来判断这是哪国书。
     日文原文假名一般 ≥30%；中文接近 0；纯英文两者都低。 */
  function langStats(chapters) {
    var kana = 0, cjk = 0, total = 0;
    for (var i = 0; i < chapters.length; i++) {
      for (var j = 0; j < chapters[i].paras.length; j++) {
        var p = chapters[i].paras[j];
        for (var k = 0; k < p.length; k++) {
          var c = p.charCodeAt(k);
          if (c <= 0x3000) continue;
          total++;
          if ((c >= 0x3041 && c <= 0x309f) || (c >= 0x30a1 && c <= 0x30ff)) kana++;
          else if (c >= 0x3400 && c <= 0x9fff) cjk++;
        }
      }
    }
    return { kana: kana, cjk: cjk, total: total };
  }

  function langOf(parsed) {
    var s = langStats(parsed.chapters);
    if (!s.total) return 'other';
    if (s.kana / s.total >= 0.05) return 'ja';
    if (s.cjk / s.total >= 0.2) return 'zh';
    return 'other';
  }

  var LANG_ERR = {
    ja: '这个文件不像日文原文（几乎找不到假名）。中文译本请去中文书库上传。',
    zh: '这个文件里有大量假名，像是日文原书。请去日文书库上传。'
  };

  function checkLang(parsed, want) {
    if (!want) return;
    var got = langOf(parsed);
    if (want === 'ja' && got !== 'ja') throw new Error(LANG_ERR.ja);
    if (want === 'zh' && got !== 'zh') throw new Error(LANG_ERR.zh);
  }

  /* PDF 解析库按需加载：1.5MB，不放进主包，选到 PDF 时才下载 */
  function ensurePdfLib() {
    if (window.PdfText) return Promise.resolve(window.PdfText);
    if (window.__pdfLibPromise) return window.__pdfLibPromise;
    window.__pdfLibPromise = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'assets/js/pdf-text.bundle.js';
      s.onload = function () { res(window.PdfText); };
      s.onerror = function () { window.__pdfLibPromise = null; rej(new Error('PDF 解析库没有加载')); };
      document.body.appendChild(s);
    });
    return window.__pdfLibPromise;
  }

  /* 只解析不落库：统一入口先用它判断这是哪国书 */
  function parseFile(file, opts) {
    opts = opts || {};
    if (!file || !file.size) return Promise.reject(new Error('空文件'));
    if (/\\.pdf$/i.test(file.name || '') || file.type === 'application/pdf') {
      return ensurePdfLib().then(function (lib) { return lib.extractPdf(file, opts); });
    }
    var common = { fileName: file.name || '', size: file.size || 0, _file: file };
    if (isText(file)) {
      return file.text().then(function (text) {
        var p = parse(text);
        if (!p.chars) throw new Error('这个文件里没有读到文字');
        var out = {
          title: opts.title || file.name.replace(/\.txt$/i, ''),
          author: '', format: 'txt', chapters: p.chapters, chars: p.chars
        };
        for (var k in common) out[k] = common[k];
        return out;
      });
    }
    if (!window.FoliateLoader) return Promise.reject(new Error('解析库没有加载'));
    return FoliateLoader.parseBook(file).then(function (b) {
      var out = {
        title: opts.title || b.title || file.name.replace(/\.[^.]+$/, ''),
        author: b.author || '', format: b.format,
        chapters: b.chapters,
        chars: b.chapters.reduce(function (n, c) {
          return n + c.paras.reduce(function (m, p) { return m + p.length; }, 0);
        }, 0)
      };
      for (var k2 in common) out[k2] = common[k2];
      return out;
    });
  }

  /* 把已经解析好的书写进当前库 */
  function saveParsed(parsed, opts) {
    opts = opts || {};
    var who = owner();
    if (!who) return Promise.reject(new Error('请先登记'));
    if (!parsed || !parsed.chars) return Promise.reject(new Error('这本书没有解析出正文'));
    var id = newId();
    var file = parsed._file;
    var meta = {
      id: id, owner: who,
      title: parsed.title, author: parsed.author || '',
      format: parsed.format || 'txt',
      chars: parsed.chars,
      chapterCount: parsed.chapters.length,
      createdAt: Date.now(),
      fileName: parsed.fileName || '',
      size: parsed.size || 0
    };
    return run([S_BOOK, S_CHAP, S_FILE], 'readwrite', function (t) {
      t.objectStore(S_BOOK).add(meta);
      var cs = t.objectStore(S_CHAP);
      for (var i = 0; i < parsed.chapters.length; i++) {
        cs.add({
          key: id + '#' + i, bookId: id, idx: i,
          title: parsed.chapters[i].title,
          paras: parsed.chapters[i].paras
        });
      }
      // 原文件留一份，方便以后重新解析（不走网络）
      if (file && !isText(file)) t.objectStore(S_FILE).add({ id: id, name: file.name || '', blob: file });
      return meta;
    });
  }

  /* 解析 + 语言校验 + 落库 */
  function saveBook(file, opts) {
    opts = opts || {};
    return parseFile(file, opts).then(function (parsed) {
      checkLang(parsed, opts.requireLang);
      return saveParsed(parsed, opts);
    });
  }

  function txReq(store, mode, fn) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(store, mode);
        var r = fn(t.objectStore(store));
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      });
    });
  }

  return {
    owner: owner,
    parse: parse,
    inspect: parseFile,
    langOf: langOf,
    saveParsed: saveParsed,
    saveBook: saveBook,
    list: function (who) {
      return txReq(S_BOOK, 'readonly', function (s) { return s.getAll(); }).then(function (all) {
        all = all || [];
        // v1 的旧记录没有 chapterCount，直接忽略
        all = all.filter(function (b) { return b && b.chapterCount; });
        return who ? all.filter(function (b) { return b.owner === who; }) : all;
      });
    },
    get: function (id) { return txReq(S_BOOK, 'readonly', function (s) { return s.get(id); }); },
    chapter: function (id, idx) {
      return txReq(S_CHAP, 'readonly', function (s) { return s.get(id + '#' + idx); });
    },
    del: function (id) {
      return open().then(function (db) {
        return new Promise(function (res, rej) {
          var t = db.transaction([S_BOOK, S_CHAP, S_FILE], 'readwrite');
          t.objectStore(S_BOOK).delete(id);
          t.objectStore(S_FILE).delete(id);
          var r = t.objectStore(S_CHAP).index('bookId').openKeyCursor(IDBKeyRange.only(id));
          r.onsuccess = function () {
            var cur = r.result;
            if (!cur) return;
            t.objectStore(S_CHAP).delete(cur.primaryKey);
            cur.continue();
          };
          t.oncomplete = function () { res(true); };
          t.onerror = function () { rej(t.error); };
        });
      });
    }
  };
  };
})();
window.CNStore = window.BookStoreFactory('jp-cn-books');
