'use strict';

/* W88 / 阶段二 S1 打字成绩服务端复核自测：node --test test-typing.mjs
 * 假 D1 + 假站点快照，只测 src/typing.js 与 index.js 路由，不联网。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from './src/index.js';
import {
  validateAttempt, saveTypingAttempt, typingProgress, gradeAttempt, replayRomaji,
  resetTypingSnapshotCache, dayStartShanghai, typingDailyLimit
} from './src/typing.js';

const NOW = Date.UTC(2026, 11, 21, 4, 0, 0); // 2026-12-21 12:00 上海时间
const SNAP_JA = {
  lang: 'ja', book: 'test', count: 1,
  items: [{
    id: 'ja:book:test:0.1@1', sentence_id: 'book:test:0.1',
    display: '必ず。', reading: 'かならず', item_version: 1,
    units: [
      { kana: 'か', alts: ['ka'] }, { kana: 'な', alts: ['na'] },
      { kana: 'ら', alts: ['ra'] }, { kana: 'ず', alts: ['zu'] }
    ]
  }]
};
const SNAP_ZH = {
  lang: 'zh', book: 'test', count: 1,
  items: [{ id: 'zh:book:cn:test:0.0@1', sentence_id: 'book:cn:test:0.0', display: '我常想。', item_version: 1 }]
};

function snapshotFetch(over) {
  const map = Object.assign({ 'items_ja.json': SNAP_JA, 'items_zh.json': SNAP_ZH }, over || {});
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const name = Object.keys(map).find((k) => url.endsWith(k));
    if (!name) return { ok: false, status: 404, json: async () => ({}) };
    const val = map[name];
    if (val && val.__status) return { ok: false, status: val.__status, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => val };
  };
  fn.calls = calls;
  return fn;
}

function fakeEnv(opts) {
  const o = opts || {};
  const rows = [];
  const anonRows = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              if (sql.startsWith('INSERT OR IGNORE INTO typing_attempts')) {
                const [user_id, item_id, sentence_id, skill, lang, mode, input_text,
                  duration_ms, accuracy, cpm, errors, item_version, idem_key, created_at] = args;
                if (rows.some((r) => r.idem_key === idem_key)) return { meta: { changes: 0 } };
                rows.push({ user_id, item_id, sentence_id, skill, lang, mode, input_text,
                  duration_ms, accuracy, cpm, errors, item_version, idem_key, created_at });
                return { meta: { changes: 1 } };
              }
              if (sql.startsWith('INSERT OR IGNORE INTO typing_anon_attempts')) {
                const [idem_key, fp_key, day, created_at] = args;
                if (anonRows.some((r) => r.idem_key === idem_key)) return { meta: { changes: 0 } };
                anonRows.push({ idem_key, fp_key, day, created_at });
                return { meta: { changes: 1 } };
              }
              throw new Error('unexpected run: ' + sql);
            },
            async first() {
              if (sql.startsWith('SELECT COUNT(*) AS n FROM typing_attempts')) {
                const [user_id, since] = args;
                return { n: rows.filter((r) => r.user_id === user_id && r.created_at >= since).length };
              }
              if (sql.startsWith('SELECT COUNT(*) AS n FROM typing_anon_attempts')) {
                const [fp_key, day] = args;
                return { n: anonRows.filter((r) => r.fp_key === fp_key && r.day === day).length };
              }
              if (sql.startsWith('SELECT * FROM users WHERE id = ?')) {
                return { id: args[0], access_until: 0, trial_ends_at: 0 };
              }
              throw new Error('unexpected first: ' + sql);
            },
            async all() {
              if (sql.includes('GROUP BY item_id')) {
                const scoped = rows.filter((r) => r.user_id === args[0] && (args.length < 2 || r.lang === args[1]));
                const bad = scoped.filter((r) => r.errors > 0 || r.accuracy < 90);
                const counts = {};
                bad.forEach((r) => { counts[r.item_id] = (counts[r.item_id] || 0) + 1; });
                const results = Object.keys(counts).sort((a, b) => counts[b] - counts[a])
                  .map((id) => ({ item_id: id, n: counts[id] }));
                return { results };
              }
              if (sql.includes('ORDER BY created_at DESC')) {
                const scoped = rows.filter((r) => r.user_id === args[0] && (args.length < 3 || r.lang === args[1]));
                return { results: scoped.slice().reverse() };
              }
              throw new Error('unexpected all: ' + sql);
            }
          };
        }
      };
    }
  };
  return Object.assign({ DB, rows, anonRows, SITE_URL: 'https://site.test' }, o.env || {});
}

function setup(opts) {
  resetTypingSnapshotCache();
  const o = opts || {};
  const fetch = o.fetch || snapshotFetch();
  return {
    env: fakeEnv({ env: o.env }),
    fetch,
    deps: { fetch, now: () => (o.now == null ? NOW : o.now) }
  };
}

const GOOD = {
  item_id: 'ja:book:test:0.1@1',
  sentence_id: 'book:test:0.1',
  lang: 'ja',
  mode: 'romaji',
  input_text: 'kanarazu',
  duration_ms: 12000,
  item_version: 1,
  idem_key: 'k-1'
};
const GOOD_ZH = {
  item_id: 'zh:book:cn:test:0.0@1',
  sentence_id: 'book:cn:test:0.0',
  lang: 'zh',
  mode: 'direct',
  input_text: '我常想',
  duration_ms: 6000,
  item_version: 1,
  idem_key: 'z-1'
};

test('validateAttempt 只收输入字段，忽略客户端 accuracy / cpm / errors', () => {
  const v = validateAttempt({ ...GOOD, accuracy: 100, cpm: 999, errors: 0 });
  assert.equal(v.ok, true);
  assert.equal(v.row.skill, 'write');
  assert.equal(v.row.duration_ms, 12000);
  assert.equal(v.row.item_version, 1);
  assert.equal('accuracy' in v.row, false);
  assert.equal('cpm' in v.row, false);
  assert.equal('errors' in v.row, false);
});

test('validateAttempt 缺省 item_version=1，拒绝越界与未知枚举', () => {
  assert.equal(validateAttempt(GOOD).row.item_version, 1);
  assert.equal(validateAttempt({ ...GOOD, lang: 'en' }).error, 'lang 不合法');
  assert.equal(validateAttempt({ ...GOOD, mode: 'flick' }).error, 'mode 不合法');
  assert.equal(validateAttempt({ ...GOOD, duration_ms: 0 }).error, '数值越界');
  assert.equal(validateAttempt({ ...GOOD, input_text: 'x'.repeat(2001) }).error, 'input_text 不合法');
  assert.equal(validateAttempt({ ...GOOD, item_version: 0 }).error, 'item_version 不合法');
  assert.equal(validateAttempt({ ...GOOD, item_version: 1.5 }).error, 'item_version 不合法');
});

test('引擎副本挂在 globalThis 上，重放与判分口径', () => {
  const st = replayRomaji(SNAP_JA.items[0].units, 'kanarazu');
  assert.equal(st.done, true);
  assert.equal(st.unit, 4);
  assert.equal(st.totalKeys, 8);
  assert.equal(st.correctKeys, 8);
  assert.equal(st.errors, 0);
  const bad = replayRomaji(SNAP_JA.items[0].units, 'kkanarazu');
  assert.equal(bad.errors, 1);
  assert.equal(bad.totalKeys, 9);
  const g = gradeAttempt(SNAP_JA.items[0], { ...GOOD, input_text: 'kkanarazu' });
  assert.equal(g.accuracy, 88.89);
  assert.equal(g.cpm, 20);
});

test('伪造成绩被覆盖：落库为 Worker 重算值', async () => {
  const { env, deps } = setup();
  const out = await saveTypingAttempt(env, 'u1', {
    ...GOOD, input_text: 'kkanarazu', accuracy: 100, cpm: 3000, errors: 0
  }, deps);
  assert.equal(out.ok, true);
  assert.equal(out.saved, true);
  assert.equal(out.accuracy, 88.89);
  assert.equal(env.rows.length, 1);
  assert.equal(env.rows[0].accuracy, 88.89);
  assert.equal(env.rows[0].cpm, 20);
  assert.equal(env.rows[0].errors, 1);
  assert.equal(env.rows[0].item_version, 1);

  const out2 = await saveTypingAttempt(env, 'u1', {
    ...GOOD, idem_key: 'k-2', accuracy: 12, cpm: 999, errors: 5
  }, deps);
  assert.equal(out2.accuracy, 100);
  assert.equal(env.rows[1].accuracy, 100);
  assert.equal(env.rows[1].cpm, 20);
  assert.equal(env.rows[1].errors, 0);
});

test('W89 判分配置：NFC 归一化与 strip 开关按题目的 grading_config 生效', () => {
  const g1 = gradeAttempt({ display: 'が。', grading_config: { normalize: 'nfc', strip: 'punct', width: 'strict' } },
    { mode: 'direct', input_text: 'か\u3099', duration_ms: 6000 });
  assert.equal(g1.accuracy, 100);
  const g2 = gradeAttempt({ display: '我常想。', grading_config: { normalize: 'nfc', strip: 'none', width: 'strict' } },
    { mode: 'direct', input_text: '我常想', duration_ms: 6000 });
  assert.ok(g2.accuracy < 100);
  const g3 = gradeAttempt({ display: 'Ａ', grading_config: { normalize: 'nfc', strip: 'punct', width: 'strict' } },
    { mode: 'direct', input_text: 'A', duration_ms: 6000 });
  assert.equal(g3.accuracy, 0);
});

test('中文整句重算 accuracy / cpm / errors', async () => {
  const { env, deps } = setup();
  const ok = await saveTypingAttempt(env, 'u1', { ...GOOD_ZH, accuracy: 1, cpm: 1, errors: 99 }, deps);
  assert.equal(ok.ok, true);
  assert.equal(env.rows[0].accuracy, 100);
  assert.equal(env.rows[0].cpm, 30);
  assert.equal(env.rows[0].errors, 0);
  const bad = await saveTypingAttempt(env, 'u1', {
    ...GOOD_ZH, idem_key: 'z-2', input_text: '我常', accuracy: 100, errors: 0
  }, deps);
  assert.equal(bad.ok, true);
  assert.equal(env.rows[1].accuracy, 66.67);
  assert.equal(env.rows[1].cpm, 20);
  assert.equal(env.rows[1].errors, 1);
});

test('缺题 400 unknown_item，不落库', async () => {
  const { env, deps } = setup();
  const out = await saveTypingAttempt(env, 'u1', {
    ...GOOD, item_id: 'ja:book:test:9.9@1', sentence_id: 'book:test:9.9'
  }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.status, 400);
  assert.equal(out.code, 'unknown_item');
  assert.equal(env.rows.length, 0);
});

test('版本不一致 400 stale_item（id 后缀或 body 版本），不落库', async () => {
  const { env, deps } = setup();
  const a = await saveTypingAttempt(env, 'u1', {
    ...GOOD, item_id: 'ja:book:test:0.1@2', item_version: 2
  }, deps);
  assert.equal(a.status, 400);
  assert.equal(a.code, 'stale_item');
  const b = await saveTypingAttempt(env, 'u1', { ...GOOD, item_version: 2 }, deps);
  assert.equal(b.status, 400);
  assert.equal(b.code, 'stale_item');
  assert.equal(env.rows.length, 0);
});

test('lang / mode / sentence_id 不匹配返回 400', async () => {
  const { env, deps } = setup();
  const a = await saveTypingAttempt(env, 'u1', { ...GOOD, mode: 'direct' }, deps);
  assert.equal(a.status, 400);
  assert.equal(a.error, 'mode 不合法');
  const b = await saveTypingAttempt(env, 'u1', { ...GOOD, sentence_id: 'book:test:9.9' }, deps);
  assert.equal(b.status, 400);
  assert.equal(b.code, 'item_mismatch');
  const c = await saveTypingAttempt(env, 'u1', { ...GOOD_ZH, mode: 'romaji' }, deps);
  assert.equal(c.status, 400);
  assert.equal(c.error, 'mode 不合法');
  assert.equal(env.rows.length, 0);
});

test('快照拉不到返回 503，不放行客户端分数', async () => {
  const { env, deps } = setup({ fetch: snapshotFetch({ 'items_ja.json': { __status: 500 } }) });
  const out = await saveTypingAttempt(env, 'u1', { ...GOOD, accuracy: 100 }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.status, 503);
  assert.equal(out.code, 'snapshot_unavailable');
  assert.equal(env.rows.length, 0);
});

test('W91 かな模式：整句上屏按 reading / display 候选重算，片假名先归一化', async () => {
  const { env, deps } = setup();
  const a = await saveTypingAttempt(env, 'u1', { ...GOOD, mode: 'kana', input_text: 'かならず', idem_key: 'ka-1' }, deps);
  assert.equal(a.ok, true);
  assert.equal(a.accuracy, 100);
  assert.equal(a.cpm, 20);
  const b = await saveTypingAttempt(env, 'u1', { ...GOOD, mode: 'kana', input_text: 'カナラズ', idem_key: 'ka-2' }, deps);
  assert.equal(b.accuracy, 100);
  const c = await saveTypingAttempt(env, 'u1', { ...GOOD, mode: 'kana', input_text: 'かな', idem_key: 'ka-3', accuracy: 100 }, deps);
  assert.equal(c.accuracy, 50);
  assert.equal(c.cpm, 10);
  assert.equal(c.errors, 2);
  const d = await saveTypingAttempt(env, 'u1', { ...GOOD_ZH, mode: 'kana', idem_key: 'ka-4' }, deps);
  assert.equal(d.status, 400);
  assert.equal(d.error, 'mode 不合法');
});

test('同一个 idem_key 重放只落一条', async () => {
  const { env, deps } = setup();
  const a = await saveTypingAttempt(env, 'u1', GOOD, deps);
  const b = await saveTypingAttempt(env, 'u1', GOOD, deps);
  assert.equal(a.saved, true);
  assert.equal(b.saved, false);
  assert.equal(env.rows.length, 1);
});

test('每日限流：超限 429 带 retryAfter，上海自然日切日', async () => {
  const { env, deps } = setup({ env: { TYPING_DAILY: '2' } });
  assert.equal(typingDailyLimit(env), 2);
  assert.equal(typingDailyLimit({}), 20);
  assert.equal(typingDailyLimit({}, 'anon'), 10);
  assert.equal(typingDailyLimit({}, 'paid'), 1000);
  await saveTypingAttempt(env, 'u1', { ...GOOD, idem_key: 'a' }, deps);
  await saveTypingAttempt(env, 'u1', { ...GOOD, idem_key: 'b' }, deps);
  const out = await saveTypingAttempt(env, 'u1', { ...GOOD, idem_key: 'c' }, deps);
  assert.equal(out.status, 429);
  assert.equal(out.code, 'rate_limited');
  assert.equal(out.retryAfter, 43200);
  const nextDay = setup({ env: { TYPING_DAILY: '2' }, now: NOW + 12 * 3600 * 1000 });
  nextDay.env.rows.push(...env.rows);
  const fresh = await saveTypingAttempt(nextDay.env, 'u1', { ...GOOD, idem_key: 'd' }, nextDay.deps);
  assert.equal(fresh.ok, true);
  assert.equal(dayStartShanghai(NOW), Date.UTC(2026, 11, 20, 16, 0, 0));
});

test('typingProgress 返回最近记录与错题汇总（按 lang 过滤）', async () => {
  const { env, deps } = setup();
  await saveTypingAttempt(env, 'u1', { ...GOOD, input_text: 'kkanarazu', idem_key: 'k-1' }, deps);
  await saveTypingAttempt(env, 'u1', { ...GOOD, idem_key: 'k-2' }, deps);
  await saveTypingAttempt(env, 'u1', GOOD_ZH, deps);
  const out = await typingProgress(env, 'u1', new URL('https://x/typing/progress?lang=ja'));
  assert.equal(out.recent.length, 2);
  assert.deepEqual(out.wrong, [{ item_id: GOOD.item_id, n: 1 }]);
});

function makeToken(uid, secret) {
  const exp = Date.now() + 3600 * 1000;
  const payload = uid + '.' + exp;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return payload + '.' + sig;
}

test('匿名打字：按设备+IP计数，额度 10，缺设备 400', async () => {
  const { env, deps } = setup({ env: { TYPING_DAILY_ANON: '2' } });
  const noFp = await saveTypingAttempt(env, '', { ...GOOD, idem_key: 'anon-0' }, { ...deps, fp: '', ip: '1.2.3.4' });
  assert.equal(noFp.status, 400);
  assert.equal(noFp.code, 'device_required');
  const a = await saveTypingAttempt(env, '', { ...GOOD, idem_key: 'anon-1' }, { ...deps, fp: 'dev-a', ip: '1.2.3.4' });
  assert.equal(a.ok, true);
  assert.equal(a.anon, true);
  assert.equal(a.quota.used, 1);
  assert.equal(a.quota.limit, 2);
  const b = await saveTypingAttempt(env, '', { ...GOOD, idem_key: 'anon-2' }, { ...deps, fp: 'dev-a', ip: '1.2.3.4' });
  assert.equal(b.ok, true);
  assert.equal(b.quota.left, 0);
  const c = await saveTypingAttempt(env, '', { ...GOOD, idem_key: 'anon-3' }, { ...deps, fp: 'dev-a', ip: '1.2.3.4' });
  assert.equal(c.status, 429);
  assert.equal(env.anonRows.length, 2);
  const otherIp = await saveTypingAttempt(env, '', { ...GOOD, idem_key: 'anon-4' }, { ...deps, fp: 'dev-a', ip: '5.6.7.8' });
  assert.equal(otherIp.ok, true);
});

test('中文 strict_errors 计入服务端错误与准确率', async () => {
  const { env, deps } = setup();
  const a = await saveTypingAttempt(env, 'u1', { ...GOOD_ZH, idem_key: 's-1', strict_errors: 1 }, deps);
  assert.equal(a.ok, true);
  assert.equal(a.errors, 1);
  assert.ok(a.accuracy < 100);
  const bad = await saveTypingAttempt(env, 'u1', { ...GOOD_ZH, idem_key: 's-2', strict_errors: 999 }, deps);
  assert.equal(bad.status, 400);
});

test('日语 romaji / kana strict_errors 计入服务端错误与准确率（R3）', async () => {
  const { env, deps } = setup();
  const r = await saveTypingAttempt(env, 'u1', { ...GOOD, input_text: 'kanarazu', strict_errors: 2, idem_key: 'sr-1' }, deps);
  assert.equal(r.ok, true);
  assert.equal(env.rows[0].errors, 2);
  assert.ok(env.rows[0].accuracy < 100, '打错又改对不能记 100 分');
  const k = await saveTypingAttempt(env, 'u1', { ...GOOD, mode: 'kana', input_text: 'かならず', strict_errors: 2, idem_key: 'sr-2' }, deps);
  assert.equal(k.ok, true);
  assert.equal(env.rows[1].errors, 2);
  assert.ok(env.rows[1].accuracy < 100, 'かな模式同样计入');
  const clean = await saveTypingAttempt(env, 'u1', { ...GOOD, input_text: 'kanarazu', idem_key: 'sr-3' }, deps);
  assert.equal(clean.accuracy, 100);
  assert.equal(env.rows[2].errors, 0);
});

test('路由层：未登录缺设备 400，匿名可提交，登录限流 429 带 Retry-After 与 code', async () => {
  resetTypingSnapshotCache();
  const realFetch = globalThis.fetch;
  globalThis.fetch = snapshotFetch();
  try {
  const env = fakeEnv({ env: { MAIL_MODE: 'dev', AUTH_SECRET: 'unit-test-secret-unit-test-secret', TYPING_DAILY_REG: '1', TYPING_DAILY_ANON: '1' } });
  const req = new Request('https://api.test/typing/attempts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(GOOD)
  });
  const res = await worker.fetch(req, env, {});
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'device_required');
  const reqAnon = new Request('https://api.test/typing/attempts', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '9.9.9.9' },
    body: JSON.stringify({ ...GOOD, fp: 'route-dev', idem_key: 'k-anon' })
  });
  const resAnon = await worker.fetch(reqAnon, env, {});
  assert.equal(resAnon.status, 200);
  const anonBody = await resAnon.json();
  assert.equal(anonBody.tier, 'anon');
  assert.equal(anonBody.quota.limit, 1);
  const reqQuota = new Request('https://api.test/typing/quota?fp=route-dev', {
    headers: { 'CF-Connecting-IP': '9.9.9.9' }
  });
  const resQuota = await worker.fetch(reqQuota, env, {});
  const quotaBody = await resQuota.json();
  assert.equal(quotaBody.limit, 1);
  assert.equal(quotaBody.left, 0);

  env.rows.push({
    user_id: 'u1', item_id: GOOD.item_id, sentence_id: GOOD.sentence_id, skill: 'write',
    lang: 'ja', mode: 'romaji', input_text: 'kanarazu', duration_ms: 1000,
    accuracy: 100, cpm: 60, errors: 0, item_version: 1, idem_key: 'old', created_at: Date.now()
  });
  const token = makeToken('u1', env.AUTH_SECRET);
  const req2 = new Request('https://api.test/typing/attempts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ ...GOOD, idem_key: 'k-rate' })
  });
  const res2 = await worker.fetch(req2, env, {});
  assert.equal(res2.status, 429);
  assert.ok(Number(res2.headers.get('Retry-After')) > 0);
  const body = await res2.json();
  assert.equal(body.code, 'rate_limited');
  } finally {
    globalThis.fetch = realFetch;
  }
});
