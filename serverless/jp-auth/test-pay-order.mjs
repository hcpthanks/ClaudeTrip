// W32：/pay-order 的匿名枚举与重复下单回归。
// 运行：node --test test-pay-order.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('./src/index.js', import.meta.url), 'utf8');
const mod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
const { createPayOrder } = mod;

function fakeEnv(seed = []) {
  const orders = seed.map(o => Object.assign({ status: 'pending', note: '' }, o));
  let seq = orders.reduce((m, o) => Math.max(m, o.id), 0);
  return {
    orders,
    DB: {
      prepare(sql) {
        return {
          bind(...a) {
            return {
              async first() {
                if (sql.startsWith('SELECT COUNT(*) AS n FROM pay_orders')) {
                  return { n: orders.filter(o => o.email === a[0] && o.created_at >= a[1]).length };
                }
                if (sql.includes('FROM pay_orders WHERE email = ? AND sku = ?')) {
                  const [email, sku, channel, note, status, since] = a;
                  const hit = orders
                    .filter(o => o.email === email && o.sku === sku && o.channel === channel
                      && o.note === note && o.status === status && o.created_at >= since)
                    .sort((x, y) => y.id - x.id)[0];
                  return hit || null;
                }
                return null; // users: 一律当未注册
              },
              async run() {
                if (sql.startsWith('INSERT INTO pay_orders')) {
                  const [user_id, email, sku, channel, currency, amount, note, status, created_at, updated_at] = a;
                  seq += 1;
                  orders.push({ id: seq, user_id, email, sku, channel, currency, amount, note, status, created_at, updated_at });
                  return { meta: { last_row_id: seq } };
                }
                return { meta: {} };
              }
            };
          }
        };
      }
    }
  };
}

const req = () => new Request('https://api.hcpthanks.com/pay-order', { method: 'POST' });
const body = (patch = {}) => Object.assign({
  email: 'buyer@example.com', sku: 'pass', channel: 'wechat', note: '尾号 1234'
}, patch);

test('匿名下单不返回 registered（防用户枚举）', async () => {
  const env = fakeEnv();
  const out = await createPayOrder(env, body(), req());
  assert.equal(out.ok, true);
  assert.equal(out.registered, undefined);
  assert.equal(out.id, 1);
});

test('完全相同的请求 10 分钟内重放，返回原单号', async () => {
  const env = fakeEnv();
  const first = await createPayOrder(env, body(), req());
  const again = await createPayOrder(env, body(), req());
  assert.equal(again.id, first.id);
  assert.equal(again.duplicate, true);
  assert.equal(env.orders.length, 1);
});

test('备注不同则视为另一笔订单', async () => {
  const env = fakeEnv();
  const first = await createPayOrder(env, body(), req());
  const second = await createPayOrder(env, body({ note: '尾号 5678' }), req());
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, undefined);
  assert.notEqual(second.id, first.id);
  assert.equal(env.orders.length, 2);
});

test('已完成的旧单不参与幂等匹配', async () => {
  const env = fakeEnv([{ id: 9, email: 'buyer@example.com', sku: 'pass', channel: 'wechat', note: '尾号 1234', status: 'done', created_at: Date.now() }]);
  const out = await createPayOrder(env, body(), req());
  assert.equal(out.ok, true);
  assert.equal(out.duplicate, undefined);
  assert.notEqual(out.id, 9);
});
