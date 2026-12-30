'use strict';

/* P1 练习路由 + 读音生效区自测：node --test test-practice.mjs（不联网） */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, createHmac } from 'node:crypto';
import worker from './src/index.js';
import { resetFlagCache } from './src/flags.js';
import { dictCandidates } from './src/reading_core.js';
import { aiCacheGet, aiCachePut } from './src/cache_store.js';
import { handlePracticePlan, handlePracticeRead } from './src/practice.js';
import {
  addSuggestion, loadActiveOverrides, listOverrides, listSuggestions, resetOverridesCache, resolveSuggestion, upsertOverride
} from './src/reading_overrides_store.js';

function makeEnv(store) {
  const s = store || { anon: {}, flags: [] };
  s.usage = s.usage || {};
  const db = {
    prepare(sql) {
      const st = { sql, args: [] };
      return {
        bind(...args) { st.args = args; return this; },
        async all() {
          if (sql.includes('FROM feature_flags')) return { results: s.flags || [] };
          if (sql.includes('FROM reading_overrides')) return { results: s.overrides || [] };
          if (sql.includes('FROM reading_suggestions')) return { results: s.suggestions || [] };
          throw new Error('unexpected all: ' + sql);
        },
        async first() {
          if (sql.includes('FROM practice_anon')) {
            const [key, day] = st.args;
            const n = s.anon[key + '|' + day];
            return n != null ? { used: n } : null;
          }
          if (sql.includes('FROM app_config')) return s.config ? { value: String(s.config) } : null;
          if (sql.includes('FROM reading_suggestions WHERE id')) {
            return (s.suggestions || []).find(r => r.id === st.args[0]) || null;
          }
          if (sql.includes('FROM reading_suggestions WHERE status')) {
            return (s.suggestions || []).find(r => r.status === 'pending' && r.lang === st.args[0] && r.surface === st.args[1] && r.reading === st.args[2]) || null;
          }
          if (sql.includes('FROM users')) {
            return (s.users || {})[st.args[0]] || null;
          }
          if (sql.includes('SELECT n FROM ai_usage')) {
            const [uid, day, kind] = st.args;
            const n = (s.usage || {})[uid + '|' + day + '|' + kind];
            return n != null ? { n: n } : null;
          }
          if (sql.includes('FROM ai_usage')) return null;
          if (sql.includes('FROM practice_sessions')) return null;
          if (sql.includes('FROM ai_cache')) {
            const body = s.cache ? s.cache[st.args[0]] : null;
            return body != null ? { body: body } : null;
          }
          return null;
        },
        async run() {
          if (sql.includes('INSERT INTO practice_anon')) {
            const [key, day, add, , , limit] = st.args;
            const k = key + '|' + day;
            const cur = s.anon[k] || 0;
            if (add > limit || cur + add > limit) return { meta: { changes: 0 } };
            s.anon[k] = cur + add;
            return { meta: { changes: 1 } };
          }
          if (sql.includes('UPDATE practice_anon')) {
            const [sub, , key, day] = st.args;
            const k = key + '|' + day;
            s.anon[k] = Math.max(0, (s.anon[k] || 0) - sub);
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO ai_usage')) {
            const a = st.args;
            const selectForm = sql.includes('SELECT ?1');
            const [uid, day, kind, n, tier, limit] = selectForm
              ? [a[0], a[1], a[2], a[3], a[4], a[5]]
              : [a[0], a[1], a[2], a[3], a[8], null];
            const k = uid + '|' + day + '|' + kind;
            const cur = s.usage[k] || 0;
            if (selectForm && (n > limit || cur + n > limit)) return { meta: { changes: 0 } };
            s.usage[k] = cur + n;
            s.usageTier = Object.assign(s.usageTier || {}, { [k]: tier });
            if (selectForm) return { meta: { changes: 1 } };
            return { meta: { changes: 1 } };
          }
          if (sql.includes('UPDATE ai_usage')) {
            const [sub, , uid, day, kind] = st.args;
            if (sql.includes('CASE WHEN n -')) {
              const k = uid + '|' + day + '|' + kind;
              s.usage[k] = Math.max(0, (s.usage[k] || 0) - sub);
            }
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO practice_sessions')) return { meta: { changes: 1 } };
          if (sql.includes('INSERT INTO ai_cache')) {
            s.cache = s.cache || {};
            s.cache[st.args[0]] = st.args[4];
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO reading_overrides')) {
            s.overrides = s.overrides || [];
            const [lang, kind, surface, payload, source, , now, by] = st.args;
            const idx = s.overrides.findIndex(r => r.lang === lang && r.kind === kind && r.surface === surface);
            const row = { lang, kind, surface, payload, source, updated_at: now, updated_by: by };
            if (idx >= 0) s.overrides[idx] = row; else s.overrides.push(row);
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO app_config')) {
            s.config = s.config ? Number(s.config) + 1 : 1;
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO reading_suggestions')) {
            s.suggestions = s.suggestions || [];
            const row = {
              id: s.suggestions.length + 1, lang: st.args[0], kind: st.args[1], surface: st.args[2],
              sentence_hash: st.args[3], reading: st.args[4], options: st.args[5], source: st.args[6],
              model: st.args[7], confidence: st.args[8], payload: st.args[9], status: 'pending',
              note: '', created_at: st.args[10], resolved_at: 0, resolved_by: ''
            };
            s.suggestions.push(row);
            return { meta: { last_row_id: row.id, changes: 1 } };
          }
          if (sql.includes('UPDATE reading_suggestions')) {
            const row = (s.suggestions || []).find(r => r.id === st.args[st.args.length - 1]);
            if (row) { row.note = st.args[0]; row.status = sql.includes("'rejected'") ? 'rejected' : 'approved'; }
            return { meta: { changes: row ? 1 : 0 } };
          }
          throw new Error('unexpected run: ' + sql);
        }
      };
    }
  };
  return {
    DB: db,
    AUTH_SECRET: 'test-secret',
    DASHSCOPE_API_KEY: 'test-key',
    PRACTICE_ANON_DAILY: '3'
  };
}

function req(path, opt) {
  const o = opt || {};
  const headers = Object.assign({ 'CF-Connecting-IP': '1.2.3.4', 'User-Agent': 'node-test' }, o.headers || {});
  if (o.body) headers['Content-Type'] = 'application/json';
  return new Request('https://api.test' + path, { method: o.method || 'GET', headers, body: o.body ? JSON.stringify(o.body) : undefined });
}

test('读音生效区：D1 覆盖优先于打包快照；dictCandidates 接受覆盖参数', async () => {
  resetOverridesCache();
  const s = { overrides: [{ lang: 'ja', kind: 'words', surface: '猫', payload: JSON.stringify({ readings: ['にゃん'] }) }], config: 7 };
  const env = makeEnv(s);
  const out = await loadActiveOverrides(env, { fresh: true });
  assert.equal(out.version, '7');
  assert.equal(out.source, 'd1');
  assert.equal(dictCandidates('ja', '猫', out.overrides).defaultReading, 'にゃん');
  assert.notEqual(dictCandidates('ja', '猫', out.overrides).defaultReading, dictCandidates('ja', '猫').defaultReading);
});

test('读音生效区：无表时回落快照；upsert 递增版本；建议审批写入生效区', async () => {
  resetOverridesCache();
  const s = { anon: {} };
  const env = makeEnv(s);
  const snap = await loadActiveOverrides(env, { fresh: true });
  assert.equal(snap.source, 'snap');
  assert.ok(snap.overrides.ja.words['今日']);
  const up = await upsertOverride(env, { lang: 'ja', kind: 'word', surface: '猫', reading: 'にゃん', source: 'test' }, 'tester');
  assert.equal(up.ok, true);
  assert.equal(up.version, '1');
  const list = await listOverrides(env);
  assert.equal(list.version, '1');
  assert.ok(list.rows.some(r => r.surface === '猫' && r.kind === 'words'));
  const add = await addSuggestion(env, { lang: 'ja', surface: '犬', reading: 'わん', kind: 'word' });
  assert.equal(add.ok, true);
  const dup = await addSuggestion(env, { lang: 'ja', surface: '犬', reading: 'わん', kind: 'word' });
  assert.equal(dup.duplicate, true);
  const pend = await listSuggestions(env, new URL('https://x.test/admin/reading-suggestions?status=pending'));
  assert.equal(pend.items.length, 1);
  const res = await resolveSuggestion(env, { action: 'approve', id: add.id }, 'admin');
  assert.equal(res.ok, true);
  assert.equal(res.status, 'approved');
  assert.ok(s.overrides.some(r => r.surface === '犬'));
  const again = await resolveSuggestion(env, { action: 'reject', id: add.id }, 'admin');
  assert.equal(again.ok, false);
});

test('匿名访客：3 句预置命中，第 4 句 429 引导登录', async () => {
  const s = { anon: {}, flags: [] };
  const env = makeEnv(s);
  for (let i = 0; i < 3; i++) {
    const res = await worker.fetch(req('/practice/plan', { method: 'POST', body: { level: 'N5', topic: '日常', fp: 'fp-1' } }), env, {});
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.ok, true);
    assert.equal(j.source, 'preset');
    assert.equal(j.sentence.level, 'N5');
    assert.ok(j.sentence.ja && j.sentence.kana && j.sentence.zh);
    assert.equal(j.resume_stage, '');
    assert.equal(j.difficulty, 5);
    assert.ok(Array.isArray(j.agents) && j.agents.length === 4);
    assert.equal(j.quota.sentences.used, i + 1);
  }
  const over = await worker.fetch(req('/practice/plan', { method: 'POST', body: { level: 'N5', fp: 'fp-1' } }), env, {});
  assert.equal(over.status, 429);
  assert.equal(over.headers.get('Retry-After'), '3600');
  const oj = await over.json();
  assert.match(oj.error, /登录/);
  assert.equal(oj.reason, 'anon_limit');
});

test('配额查询与 SSE 首屏：skeleton 先到，随后 sentence / done', async () => {
  const env = makeEnv({ anon: {}, flags: [] });
  const q = await worker.fetch(req('/practice/quota?fp=fp-2'), env, {});
  const qj = await q.json();
  assert.equal(qj.ok, true);
  assert.equal(qj.tier, 'anon');
  assert.equal(qj.sentences.limit, 3);
  const sse = await worker.fetch(req('/practice/sentence?id=pn5-01&fp=fp-3'), env, {});
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get('Content-Type'), /text\/event-stream/);
  const text = await sse.text();
  const order = ['event: skeleton', 'event: sentence', 'event: done'].map(x => text.indexOf(x));
  assert.ok(order[0] >= 0 && order[1] > order[0] && order[2] > order[1]);
  assert.match(text, /"source":"preset"/);
});

test('登录用户用 practice_sent 配额；practice_until 会员按 300 句', async () => {
  const now = Date.now();
  const s = {
    anon: {}, flags: [],
    users: {
      u1: { id: 'u1', trial_ends_at: now + 3600000, access_until: 0, practice_until: 0 },
      u2: { id: 'u2', trial_ends_at: now - 1000, access_until: 0, practice_until: now + 86400000 }
    }
  };
  const env = makeEnv(s);
  function token(uid) {
    const exp = now + 3600000;
    const payload = uid + '.' + exp;
    const sig = createHmac('sha256', env.AUTH_SECRET).update(payload).digest('base64url');
    return payload + '.' + sig;
  }
  const r1 = await worker.fetch(req('/practice/quota', { headers: { Authorization: 'Bearer ' + token('u1') } }), env, {});
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.tier, 'registered');
  assert.equal(j1.member, false);
  assert.equal(j1.sentences.limit, 30);
  assert.equal(j1.seconds.limit, 300);
  const r2 = await worker.fetch(req('/practice/quota', { headers: { Authorization: 'Bearer ' + token('u2') } }), env, {});
  const j2 = await r2.json();
  assert.equal(j2.member, true);
  assert.equal(j2.sentences.limit, 300);
  assert.equal(j2.seconds.limit, 18000);
  const r3 = await worker.fetch(req('/practice/plan', { method: 'POST', headers: { Authorization: 'Bearer ' + token('u1') }, body: { level: 'N4', fp: 'x' } }), env, {});
  const j3 = await r3.json();
  assert.equal(j3.ok, true);

  assert.equal(j3.quota.sentences.used, 1);
  assert.match(j3.session_id, /^ps_/);
});

test('读 Agent：SSE 事件顺序 + JSON 回退（假模型）', async () => {
  const { handlePracticeRead } = await import('./src/practice.js');
  const s = { anon: { 'k': 0 }, flags: [] };
  const env = makeEnv(s);
  const sent = {};
  const deps = {
    json: (b, st) => new Response(JSON.stringify(b), { status: st || 200, headers: { 'Content-Type': 'application/json' } }),
    withCors: async (r) => r,
    rateLimited: (msg, ra, extra) => new Response(JSON.stringify(Object.assign({ ok: false, error: msg }, extra || {})), { status: 429, headers: { 'Retry-After': String(ra || 3600) } }),
    aiClientIp: () => '1.2.3.4',
    loadUser: async () => null,
    aiTierOf: () => 'registered',
    dayInShanghai: (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10),
    aiLimit: (e, kind, tier) => tier === 'paid' ? 300 : 30,
    aiUsed: async () => 0,
    aiReserve: async () => ({ ok: true }),
    aiRelease: async () => {},
    aiSettle: async () => {},
    aiBump: async () => {},
    aiAfterSpend: async () => {},
    aiCostMicro: (e, pt, ct) => pt + ct,
    aiBudgetOpen: async () => true,
    loadFlags: async () => ({ 'practice.enabled': '1', 'practice.sse': '1' }),
    flagOn: (v) => ['1', 'true', 'on', 'yes'].includes(String(v).trim().toLowerCase()),
    sha256Hex: async () => 'abc123',
    modelFor: async () => ({ model: 'm1', fallback: '' }),
    defaultModel: 'm1',
    loadActiveOverrides: async () => null,
    aiChat: async (e, key, cfg, sys) => {
      if (sys.includes('读音标注')) return { ok: true, reply: '{"items":[{"id":"1","reading":"きょうは いい てんき ですね"}]}', pt: 10, ct: 5, model: 'm1' };
      return { ok: true, reply: '{"items":[{"surface":"天気","reading":"てんき","meaning":"天气"}]}', pt: 8, ct: 4, model: 'm1' };
    },
    translateCore: async () => ({ ok: true, out: ['今天天气真好啊。'], pt: 12, ct: 6, model: 'm1' })
  };
  const body = { dir: 'ja2zh', blocks: [{ id: '1', source: '今日はいい天気ですね。' }], stream: true, fp: 'fp-read' };
  const res = await handlePracticeRead(env, body, {}, req('/practice/read', { method: 'POST' }), null, deps);
  assert.match(res.headers.get('Content-Type'), /text\/event-stream/);
  const text = await res.text();
  const order = ['event: skeleton', 'event: reading', 'event: translation', 'event: vocab', 'event: done'].map(x => text.indexOf(x));
  assert.ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), text);
  assert.match(text, /きょうは/);
  assert.match(text, /今天天气真好啊/);
  assert.match(text, /天気/);
  const jr = await handlePracticeRead(env, Object.assign({}, body, { stream: false, fp: 'fp-read-2' }), {}, req('/practice/read', { method: 'POST' }), null, deps);
  const jj = await jr.json();
  assert.equal(jj.ok, true);
  assert.equal(jj.translation.translations[0], '今天天气真好啊。');
  assert.equal(jj.vocab.items[0].surface, '天気');
});

test('三开关：flag.readonly / flag.agent_off 拦截练习', async () => {
  resetFlagCache();
  const env1 = makeEnv({ anon: {}, flags: [{ key: 'flag.readonly', value: '1' }] });
  const r1 = await worker.fetch(req('/practice/plan', { method: 'POST', body: { level: 'N5', fp: 'f1' } }), env1, {});
  assert.equal(r1.status, 503);
  assert.match((await r1.json()).error, /维护/);
  const env2 = makeEnv({ anon: {}, flags: [{ key: 'flag.agent_off', value: 'read,write' }] });
  resetFlagCache();
  const r2 = await worker.fetch(req('/practice/plan', { method: 'POST', body: { level: 'N5', fp: 'f2' } }), env2, {});
  assert.equal(r2.status, 503);
  assert.match((await r2.json()).error, /关闭/);
});

function makeDeps(env, store, extra) {
  const u = store.usage = store.usage || {};
  const cnt = store.cnt = store.cnt || { chat: 0, tr: 0, gen: 0 };
  const key = (uid, day, kind) => uid + '|' + day + '|' + kind;
  const lim = (e, kind, tier) => {
    const paid = tier === 'paid';
    if (kind === 'practice_sent') return paid ? 300 : 30;
    if (kind === 'practice_sec') return paid ? 18000 : 300;
    if (kind === 'practice_call') return paid ? 300 : 60;
    return 0;
  };
  const deps = {
    json: (b, st) => new Response(JSON.stringify(b), { status: st || 200, headers: { 'Content-Type': 'application/json' } }),
    withCors: async (r) => r,
    rateLimited: (msg, ra, ex) => new Response(JSON.stringify(Object.assign({ ok: false, error: msg }, ex || {})), { status: 429, headers: { 'Retry-After': String(ra || 3600) } }),
    aiClientIp: () => '1.2.3.4',
    loadUser: async (e, uid) => (store.users || {})[uid] || null,
    dayInShanghai: (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10),
    aiLimit: lim,
    aiUsed: async (e, uid, day, kind) => u[key(uid, day, kind)] || 0,
    aiReserve: async (e, uid, day, kind, limit, tier, n) => {
      const k = key(uid, day, kind);
      const cur = u[k] || 0;
      if (cur + n > limit) return { ok: false, reason: 'limit' };
      u[k] = cur + n;
      return { ok: true };
    },
    aiRelease: async (e, uid, day, kind, n) => { const k = key(uid, day, kind); u[k] = Math.max(0, (u[k] || 0) - n); },
    aiSettle: async () => {},
    aiBump: async (e, uid, day, kind, o) => {
      const k = key(uid, day, kind);
      u[k] = (u[k] || 0) + ((o && o.n) || 1);
      store.cost = (store.cost || 0) + ((o && o.cost) || 0);
    },
    aiAfterSpend: async () => {},
    aiCostMicro: (e, pt, ct) => (pt || 0) + (ct || 0),
    aiBudgetOpen: async () => true,
    loadFlags: async () => ({ 'practice.enabled': '1' }),
    flagOn: (v) => ['1', 'true', 'on', 'yes'].includes(String(v).trim().toLowerCase()),
    sha256Hex: async (t) => createHash('sha256').update(String(t)).digest('hex'),
    modelFor: async () => ({ model: 'm1', fallback: '' }),
    defaultModel: 'm1',
    loadActiveOverrides: async () => null,
    aiCacheGet: aiCacheGet,
    aiCachePut: aiCachePut,
    aiChat: async (e, role, cfg, sys, user) => {
      cnt.chat += 1;
      if (sys.includes('读音标注')) {
        const ids = String(user || '').split('\n').slice(1).map((l) => l.split('.')[0].trim()).filter(Boolean);
        const items = (ids.length ? ids : ['1']).map((id) => ({ id: id, reading: 'きょうは はれ です' }));
        return { ok: true, reply: JSON.stringify({ items: items }), pt: 10, ct: 5, model: 'm1' };
      }
      if (sys.includes('词汇')) return { ok: true, reply: '{"items":[{"surface":"天気","reading":"てんき","meaning":"天气"}]}', pt: 8, ct: 4, model: 'm1' };
      cnt.gen += 1;
      const n = cnt.gen;
      return { ok: true, reply: JSON.stringify({ ja: '今日は晴れです' + n + '。', kana: 'きょうははれです' + n + '。', zh: '今天晴' + n + '。' }), pt: 9, ct: 6, model: 'm1' };
    },
    translateCore: async (e, cfg, o) => {
      cnt.tr += 1;
      const out = (o.texts || []).map((t) => '译：' + String(t).slice(0, 8));
      return { ok: true, out: o.format === 'single' ? [out[0]] : out, pt: 12, ct: 6, model: 'm1' };
    },
    addSuggestion: async () => {}
  };
  return Object.assign(deps, extra || {});
}

function registerStore() {
  const now = Date.now();
  return { anon: {}, flags: [], users: { u1: { id: 'u1', trial_ends_at: now - 1000, access_until: 0, practice_until: 0 } } };
}

test('A4：生成句缓存——同 id 重放命中 ai_cache，扣 1 句、0 秒、0 调用', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s);
  const r1 = await handlePracticePlan(env, { level: 'N3', topic: '日常', generate: true }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps);
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.source, 'generated');
  assert.equal(j1.cache_hit, false);
  assert.match(j1.sentence.id, /^gen:[0-9a-f]{12}$/);
  assert.equal(j1.quota.sentences.used, 1);
  assert.equal(j1.quota.seconds.used, 15);
  assert.equal(j1.quota.llm.used, 1);
  assert.ok(Object.keys(s.cache || {}).some((k) => k.indexOf('pc:sent:v1:') === 0));
  const genN = s.cnt.gen;
  const r2 = await handlePracticePlan(env, { level: 'N3', id: j1.sentence.id }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps);
  const j2 = await r2.json();
  assert.equal(j2.ok, true);
  assert.equal(j2.source, 'cache');
  assert.equal(j2.reason, 'sentence_cache_hit');
  assert.equal(j2.cache_hit, true);
  assert.equal(j2.sentence.id, j1.sentence.id);
  assert.equal(j2.sentence.ja, j1.sentence.ja);
  assert.equal(j2.sentence.kana, j1.sentence.kana);
  assert.equal(j2.quota.sentences.used, 2);
  assert.equal(j2.quota.seconds.used, 15);
  assert.equal(j2.quota.llm.used, 1);
  assert.equal(s.cnt.gen, genN);
});

test('A4：输入句缓存——重复输入第二次 source=cache，0 秒 0 调用', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s);
  const input = '明日の会議は三時から始まります。';
  const r1 = await handlePracticePlan(env, { level: 'N3', input: input }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps);
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.source, 'input');
  assert.match(j1.sentence.id, /^input:[0-9a-f]{12}$/);
  assert.equal(j1.sentence.zh, '译：' + input.slice(0, 8));
  assert.equal(j1.quota.sentences.used, 1);
  assert.equal(j1.quota.seconds.used, 15);
  assert.equal(j1.quota.llm.used, 2); // 读音核对 + 译文
  const chatN = s.cnt.chat, trN = s.cnt.tr;
  const r2 = await handlePracticePlan(env, { level: 'N3', input: input }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps);
  const j2 = await r2.json();
  assert.equal(j2.ok, true);
  assert.equal(j2.source, 'cache');
  assert.equal(j2.reason, 'input_cache_hit');
  assert.equal(j2.cache_hit, true);
  assert.equal(j2.sentence.kana, j1.sentence.kana);
  assert.equal(j2.quota.sentences.used, 2);
  assert.equal(j2.quota.seconds.used, 15);
  assert.equal(j2.quota.llm.used, 2);
  assert.equal(s.cnt.chat, chatN);
  assert.equal(s.cnt.tr, trN);
});

test('A4：读 Agent 重复块命中缓存——不调模型、扣句不扣秒；混合块只补新块', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s);
  const body = { dir: 'ja2zh', blocks: [{ id: '1', source: '今日はいい天気ですね。' }], stream: false, fp: 'fp-a4' };
  const j1 = await (await handlePracticeRead(env, body, {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j1.ok, true);
  assert.equal(j1.degraded, false);
  assert.equal(j1.usage.calls, 3);
  assert.equal(j1.translation.translations[0], '译：今日はいい天気で');
  assert.equal(j1.vocab.items[0].surface, '天気');
  const chatN = s.cnt.chat, trN = s.cnt.tr;
  const j2 = await (await handlePracticeRead(env, body, {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j2.ok, true);
  assert.equal(j2.usage.calls, 0);
  assert.equal(j2.reading.blocks[0].reading, j1.reading.blocks[0].reading);
  assert.equal(j2.translation.translations[0], j1.translation.translations[0]);
  assert.equal(s.cnt.chat, chatN);
  assert.equal(s.cnt.tr, trN);
  const u = s.usage;
  const day = Object.keys(u).find((k) => k.indexOf('u1|') === 0).split('|')[1];
  assert.equal(u['u1|' + day + '|practice_sent'], 2);
  assert.equal(u['u1|' + day + '|practice_sec'], 15);
  assert.equal(u['u1|' + day + '|practice_call'], 3);
  const mixed = { dir: 'ja2zh', blocks: [{ id: '1', source: '今日はいい天気ですね。' }, { id: '2', source: '明日は雨が降るでしょう。' }], stream: false, fp: 'fp-a4' };
  const j3 = await (await handlePracticeRead(env, mixed, {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j3.ok, true);
  assert.equal(j3.usage.calls, 3);
  assert.equal(j3.translation.translations[0], '译：今日はいい天気で');
  assert.equal(s.cnt.chat, chatN + 2); // 读音只补第 2 块 + 生词整批
  assert.equal(s.cnt.tr, trN + 1);     // 译文只补第 2 块
  assert.equal(u['u1|' + day + '|practice_sent'], 4);
  assert.equal(u['u1|' + day + '|practice_sec'], 45);
});

test('A5：prefetch=3 生成候选计秒计调用不扣句，按 id 取句扣 1 句 0 秒 0 调用', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s);
  const r1 = await handlePracticePlan(env, { level: 'N3', topic: '日常', prefetch: 3 }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps);
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.prefetch, true);
  assert.equal(j1.generated, 3);
  assert.equal(j1.candidates.length, 3);
  const ids = j1.candidates.map((c) => c.id);
  assert.ok(ids.every((id) => /^gen:[0-9a-f]{12}$/.test(id)));
  assert.equal(new Set(ids).size, 3);
  assert.equal(j1.quota.sentences.used, 0);
  assert.equal(j1.quota.seconds.used, 45);
  assert.equal(j1.quota.llm.used, 3);
  assert.equal(s.cnt.gen, 3); // 每个候选只发一条提示词（不再双提示词竞速）
  const genN = s.cnt.gen;
  const da = Object.keys(s.usage).find((k) => k.indexOf('u1|') === 0).split('|')[1];
  const r2 = await handlePracticePlan(env, { level: 'N3', id: ids[0], session_id: 'ps_abcdefgh' }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps);
  const j2 = await r2.json();
  assert.equal(j2.ok, true);
  assert.equal(j2.source, 'cache');
  assert.equal(j2.cache_hit, true);
  assert.equal(j2.sentence.id, ids[0]);
  assert.equal(j2.sentence.ja, j1.candidates[0].ja);
  assert.equal(j2.quota.sentences.used, 1);
  assert.equal(j2.quota.seconds.used, 45);
  assert.equal(j2.quota.llm.used, 3);
  assert.equal(s.cnt.gen, genN);
  const r3 = await handlePracticePlan(env, { level: 'N3', topic: '日常', prefetch: 3, not: ids }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps);
  const j3 = await r3.json();
  assert.equal(j3.ok, true);
  assert.equal(j3.generated, 3);
  assert.equal(j3.candidates.length, 3);
  assert.ok(j3.candidates.every((c) => ids.indexOf(c.id) < 0));
  assert.equal(j3.quota.sentences.used, 1);
  assert.equal(j3.quota.seconds.used, 90);
  assert.equal(j3.quota.llm.used, 6);
  const anonS = { anon: {}, flags: [] };
  const anonEnv = makeEnv(anonS);
  const anonDeps = makeDeps(anonEnv, anonS);
  const r4 = await handlePracticePlan(anonEnv, { level: 'N3', prefetch: 3, fp: 'fp-anon' }, {}, req('/practice/plan', { method: 'POST' }), null, anonDeps);
  const j4 = await r4.json();
  assert.equal(j4.ok, true);
  assert.equal(j4.prefetch, true);
  assert.equal(j4.reason, 'anon_skip');
  assert.equal(j4.candidates.length, 0);
  assert.equal(j4.generated, 0);
  assert.equal(s.cnt.gen, genN + 3);
  assert.equal(u_sent(s, 'u1'), 1);
  assert.equal(s.usage['u1|' + da + '|practice_sent'], 1);
});

function u_sent(s, uid) {
  return Object.keys(s.usage).filter((k) => k.indexOf(uid + '|') === 0 && k.endsWith('|practice_sent'))
    .reduce((n, k) => n + s.usage[k], 0);
}

function dayOf(ms) {
  return new Date((ms || Date.now()) + 8 * 3600000).toISOString().slice(0, 10);
}

test('评审回归：空读音不写缓存，重复请求会重新核读', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s, {
    aiChat: async (e, role, cfg, sys) => {
      s.cnt.chat += 1;
      if (sys.includes('读音标注')) return { ok: true, reply: '{"items":[]}', pt: 5, ct: 1, model: 'm1' };
      return { ok: true, reply: '{"items":[{"surface":"天気","reading":"てんき","meaning":"天气"}]}', pt: 8, ct: 4, model: 'm1' };
    }
  });
  const body = { dir: 'ja2zh', blocks: [{ id: '1', source: '今日はいい天気ですね。' }], stream: false, fp: 'fp-empty' };
  const j1 = await (await handlePracticeRead(env, body, {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j1.ok, true);
  assert.equal(j1.reading.degraded, true);
  assert.ok(!Object.keys(s.cache || {}).some((k) => k.indexOf('pc:read:v1:') === 0), '空读音不应写入 pc:read');
  const j2 = await (await handlePracticeRead(env, body, {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j2.ok, true);
  assert.equal(s.cnt.chat, 3); // 第二次仍重调读音模型（第 1 次读音 + 生词共 2 调，第 2 次再 +1）
});

test('评审回归：块 id 原型键 / 重复 id 不绕过秒数计费、不串块', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s);
  const t = '明日は雨が降るでしょう。';
  const a = await (await handlePracticeRead(env, { dir: 'zh2ja', blocks: [{ id: '1', source: t }], genre: '日常', stream: false, fp: 'x' },
    {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(a.ok, true);
  const day = dayOf();
  const sec1 = s.usage['u1|' + day + '|practice_sec'];
  const b = await (await handlePracticeRead(env, { dir: 'ja2zh', blocks: [{ id: 'constructor', source: t }], genre: '日常', stream: false, fp: 'x' },
    {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(b.ok, true);
  const sec2 = s.usage['u1|' + day + '|practice_sec'];
  assert.equal(sec2, sec1 + 15, '生词命中但读音/译文未命中，该块仍应计 15 秒');
  const dup = await (await handlePracticeRead(env, { dir: 'ja2zh', blocks: [{ id: 'a', source: '甲です。' }, { id: 'a', source: '乙です。' }], stream: false, fp: 'x' },
    {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.deepEqual(dup.reading.blocks.map((x) => x.id), ['a', 'b2']);
});

test('评审回归：输入句首次生成后按 id 回放命中句子缓存', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s);
  const input = '来週の水曜日に友達と映画を見ます。';
  const j1 = await (await handlePracticePlan(env, { level: 'N3', input }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j1.source, 'input');
  const gen = s.cnt.gen;
  const j2 = await (await handlePracticePlan(env, { level: 'N3', id: j1.sentence.id }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j2.ok, true);
  assert.equal(j2.source, 'cache');
  assert.equal(j2.reason, 'sentence_cache_hit');
  assert.equal(j2.sentence.zh, j1.sentence.zh);
  assert.equal(j2.quota.seconds.used, 15);
  assert.equal(j2.quota.llm.used, 2);
  assert.equal(s.cnt.gen, gen);
});

test('评审回归：读 Agent 全失败退回句数与秒数，零 token 不计调用', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s, {
    aiChat: async () => ({ ok: false, error: 'timeout', pt: 0, ct: 0 }),
    translateCore: async () => ({ ok: false, error: 'bad', pt: 0, ct: 0 })
  });
  const j = await (await handlePracticeRead(env, { dir: 'ja2zh', blocks: [{ id: '1', source: '今日は晴れです。' }], stream: false, fp: 'x' },
    {}, req('/practice/read', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j.ok, true);
  assert.equal(j.reading.ok, true);
  assert.equal(j.reading.degraded, true);
  assert.equal(j.translation.ok, false);
  const day = dayOf();
  assert.equal(s.usage['u1|' + day + '|practice_sent'] || 0, 0);
  assert.equal(s.usage['u1|' + day + '|practice_sec'] || 0, 0);
  assert.equal(s.usage['u1|' + day + '|practice_call'] || 0, 0);
});

test('评审回归：输入句与读 Agent 全缓存命中时，秒数用尽 / 预算熔断仍放行', async () => {
  const s = registerStore();
  const env = makeEnv(s);
  const deps = makeDeps(env, s);
  const input = '週末は家でゆっくり本を読みたいです。';
  const j1 = await (await handlePracticePlan(env, { level: 'N3', input }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j1.source, 'input');
  const day = dayOf();
  s.usage['u1|' + day + '|practice_sec'] = 300;
  deps.aiBudgetOpen = async () => false;
  const j2 = await (await handlePracticePlan(env, { level: 'N3', input }, {}, req('/practice/plan', { method: 'POST' }), 'u1', deps)).json();
  assert.equal(j2.ok, true);
  assert.equal(j2.source, 'cache');
  assert.equal(j2.quota.seconds.used, 300);

  const s2 = registerStore();
  const env2 = makeEnv(s2);
  const deps2 = makeDeps(env2, s2);
  const body = { dir: 'ja2zh', blocks: [{ id: '1', source: '今日はいい天気ですね。' }], stream: false, fp: 'y' };
  const r1 = await (await handlePracticeRead(env2, body, {}, req('/practice/read', { method: 'POST' }), 'u1', deps2)).json();
  assert.equal(r1.usage.calls, 3);
  s2.usage['u1|' + day + '|practice_sec'] = 300;
  deps2.aiBudgetOpen = async () => false;
  const r2 = await (await handlePracticeRead(env2, body, {}, req('/practice/read', { method: 'POST' }), 'u1', deps2)).json();
  assert.equal(r2.ok, true);
  assert.equal(r2.usage.calls, 0);
  assert.equal(s2.usage['u1|' + day + '|practice_sec'], 300);
});

test('评审回归：访客指纹按服务端 IP+UA+语言，换 fp 不重置 3 句上限', async () => {
  resetFlagCache();
  const s = { anon: {}, flags: [] };
  const env = makeEnv(s);
  for (let i = 0; i < 3; i++) {
    const res = await worker.fetch(req('/practice/plan', { method: 'POST', body: { level: 'N5', fp: 'fp-' + i } }), env, {});
    assert.equal(res.status, 200);
  }
  const over = await worker.fetch(req('/practice/plan', { method: 'POST', body: { level: 'N5', fp: 'fp-new' } }), env, {});
  assert.equal(over.status, 429);
  assert.equal((await over.json()).reason, 'anon_limit');
});

test('评审回归：访客生成也受全站预算熔断', async () => {
  const s = { anon: {}, flags: [] };
  const env = makeEnv(s);
  const deps = makeDeps(env, s, { aiBudgetOpen: async () => false });
  const res = await handlePracticePlan(env, { level: 'N3', generate: true, fp: 'fp-budget' }, {}, req('/practice/plan', { method: 'POST' }), null, deps);
  assert.equal(res.status, 429);
  const j = await res.json();
  assert.equal(j.reason, 'budget');
});

