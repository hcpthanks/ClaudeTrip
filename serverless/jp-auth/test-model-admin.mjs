// W27 模型管理：候选 / 晋升 / 回滚 / 鉴权的本地测试（不联网）。
// 运行：node --test test-model-admin.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('./src/index.js', import.meta.url), 'utf8');
const mod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
const { listModels, setModel, promoteModel, rollbackModel, testModel, resetModelCache, resetVoiceCache } = mod;

function makeDB(initial) {
  const models = new Map(initial.map(r => [r.key, Object.assign(
    { fallback: '', candidate: null, candidate_at: null, params: null, status: 'active', note: '', updated_at: 0, updated_by: '' }, r)]));
  const events = [];
  let eid = 1;
  function stmt(sql, a) {
    return {
      async first() {
        if (sql.includes('FROM model_config WHERE key')) return models.get(a[0]) || null;
        if (sql.includes('FROM model_events WHERE key')) {
          const list = events.filter(e => e.key === a[0] && (e.action === 'promote' || e.action === 'update'))
            .sort((x, y) => y.created_at - x.created_at);
          return list[0] || null;
        }
        return null;
      },
      async all() {
        if (sql.includes('FROM model_config ORDER BY key')) return { results: [...models.values()] };
        if (sql.includes('FROM model_events')) {
          return { results: [...events].sort((x, y) => y.created_at - x.created_at).slice(0, 20) };
        }
        return { results: [] };
      },
      async run() {
        if (sql.startsWith('INSERT INTO model_config')) {
          const [key, model, fallback, params, status, note, updated_at, updated_by] = a;
          models.set(key, { key, model, fallback, candidate: null, candidate_at: null, params, status, note, updated_at, updated_by });
        } else if (sql.includes('SET candidate = ?')) {
          const [cand, at, note, updated_at, by, key] = a;
          Object.assign(models.get(key), { candidate: cand, candidate_at: at, note, updated_at, updated_by: by });
        } else if (sql.includes('candidate = NULL, candidate_at = NULL')) {
          const [model, fallback, at, by, key] = sql.includes('status = ?')
            ? [a[0], a[1], a[3], a[4], a[5]]
            : a;
          const patch = { model, fallback, candidate: null, candidate_at: null, updated_at: at, updated_by: by };
          if (sql.includes('status = ?')) patch.status = a[2];
          Object.assign(models.get(key), patch);
        } else if (sql.includes('SET model = ?, fallback = ?, note = ?')) {
          const [model, fallback, note, at, by, key] = a;
          Object.assign(models.get(key), { model, fallback, note, updated_at: at, updated_by: by });
        } else if (sql.startsWith('INSERT INTO model_events')) {
          const [key, from, to, action, actor, detail, created_at] = a;
          events.push({ id: eid++, key, from_model: from, to_model: to, action, actor, detail, created_at });
        }
        return { meta: { changes: 1 } };
      }
    };
  }
  function prepare(sql) {
    return Object.assign(stmt(sql, []), { bind: (...a) => stmt(sql, a) });
  }
  return { DB: { prepare }, models, events };
}

function envOf(db) {
  return { DB: db.DB, ADMIN_KEY: 'k-test', MAIL_MODE: 'dev' };
}

test('新角色直接写入 active 并留 add 事件', async () => {
  resetModelCache(); resetVoiceCache();
  const db = makeDB([]);
  const out = await setModel(envOf(db), 'tts.default', { model: 'm1' }, 'admin');
  assert.equal(out.ok, true);
  assert.equal(out.mode, 'add');
  assert.equal(db.models.get('tts.default').model, 'm1');
  assert.equal(db.models.get('tts.default').status, 'active');
  assert.equal(db.events[0].action, 'add');
});

test('已有角色默认写候选，不动 active', async () => {
  const db = makeDB([{ key: 'tts.default', model: 'm1' }]);
  const out = await setModel(envOf(db), 'tts.default', { model: 'm2' }, 'admin');
  assert.equal(out.mode, 'candidate');
  const row = db.models.get('tts.default');
  assert.equal(row.model, 'm1');
  assert.equal(row.candidate, 'm2');
  assert.ok(row.candidate_at > 0);
});

test('promote 把候选变成 active，旧模型转 fallback', async () => {
  const db = makeDB([{ key: 'tts.default', model: 'm1', candidate: 'm2' }]);
  const out = await promoteModel(envOf(db), 'tts.default', {}, 'admin');
  assert.equal(out.ok, true);
  const row = db.models.get('tts.default');
  assert.equal(row.model, 'm2');
  assert.equal(row.fallback, 'm1');
  assert.equal(row.candidate, null);
  assert.equal(db.events.at(-1).action, 'promote');
});

test('rollback 恢复到最近一次晋升前的模型与 fallback', async () => {
  const db = makeDB([{ key: 'tts.default', model: 'm1', fallback: 'm0', candidate: 'm2' }]);
  await promoteModel(envOf(db), 'tts.default', {}, 'admin');
  const out = await rollbackModel(envOf(db), 'tts.default', {}, 'admin');
  assert.equal(out.ok, true);
  const row = db.models.get('tts.default');
  assert.equal(row.model, 'm1');
  assert.equal(row.fallback, 'm0');
  assert.equal(db.events.at(-1).action, 'rollback');
});

test('没有可回滚记录时返回 400', async () => {
  const db = makeDB([{ key: 'tts.default', model: 'm1' }]);
  const out = await rollbackModel(envOf(db), 'tts.default', {}, 'admin');
  assert.equal(out.code, 400);
});

test('list 返回角色与最近事件', async () => {
  const db = makeDB([{ key: 'tts.default', model: 'm1' }]);
  await setModel(envOf(db), 'tts.default', { model: 'm2' }, 'admin');
  const out = await listModels(envOf(db));
  assert.equal(out.models.length, 1);
  assert.equal(out.models[0].candidate, 'm2');
  assert.equal(out.events.length, 1);
});

test('文本模型测试接口留到 W31', async () => {
  const db = makeDB([{ key: 'text.clean', model: 'q1' }]);
  const out = await testModel(envOf(db), 'text.clean', {}, 'admin');
  assert.equal(out.code, 501);
});

test('管理接口必须带 X-Admin-Key', async () => {
  const db = makeDB([{ key: 'tts.default', model: 'm1' }]);
  const env = envOf(db);
  const call = key => mod.default.fetch(new Request('https://x/admin/models', {
    headers: key ? { 'X-Admin-Key': key } : {}
  }), env);
  assert.equal((await call('')).status, 403);
  assert.equal((await call('bad')).status, 403);
  const res = await call('k-test');
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.models[0].key, 'tts.default');
});

test('候选与当前模型相同时拒绝晋升', async () => {
  const db = makeDB([{ key: 'tts.default', model: 'm1', candidate: 'm1' }]);
  const out = await promoteModel(envOf(db), 'tts.default', {}, 'admin');
  assert.equal(out.code, 400);
});
