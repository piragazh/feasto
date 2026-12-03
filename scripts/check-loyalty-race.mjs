#!/usr/bin/env node
/**
 * check-loyalty-race.mjs - runs the REAL awardLoyaltyPoints handler with several
 * calls for the same order AT ONCE, against a fake database that delays every
 * read and write by a random amount. A completed order is saved several times in
 * a row and every save fires the function; the old check-then-write guard let
 * them all through, crediting orders up to six times. Exactly one may win.
 *
 *   node scripts/check-loyalty-race.mjs [path/to/awardLoyaltyPoints.ts]
 */
import fs from 'node:fs';
const src = fs.readFileSync(process.argv[2] || new URL('../base44/functions/awardLoyaltyPoints/entry.ts', import.meta.url), 'utf8').split('\n').filter(l => !/^import /.test(l)).join('\n');

const checks = [];
const LOG = console.log.bind(console);
console.log = console.warn = console.error = () => {};
const check = (label, ok, detail = '') => { checks.push(!!ok); LOG(`  ${ok ? '✓' : '✗ WRONG'}  ${label.padEnd(60)} ${detail}`); };
const jitter = () => new Promise(r => setTimeout(r, Math.random() * 30));

function world({ phoneBal = null, account = null, failBalance = 0, orderOver = {}, restaurant = { id: 'r1' } } = {}) {
  const db = { LoyaltyPoints: [], LoyaltyTransaction: [] };
  let n = 0, clock = Date.parse('2026-12-02T15:00:00Z');
  const ctl = { failBalance };
  if (phoneBal !== null) db.LoyaltyPoints.push({ id: 'ph', user_email: 'phone:07123456789', total_points: phoneBal, points_earned: phoneBal, orders_count: 1 });
  if (account !== null) db.LoyaltyPoints.push({ id: 'acc', user_email: 'sam@x.com', total_points: account, points_earned: account, orders_count: 1 });
  const order = { id: 'o1', restaurant_id: 'r1', restaurant_name: 'Tilbury', total: 20, status: 'delivered', created_by: 'service+1@no-reply.base44.com', customer_email: 'sam@x.com', phone: '07123456789', ...orderOver };
  const rows = (name) => name === 'Order' ? [order] : name === 'Restaurant' ? [restaurant] : name === 'SystemSettings' ? [] : (db[name] ||= []);
  const table = (name) => ({
    filter: async (q = {}) => { await jitter(); return rows(name).filter(r => Object.entries(q).every(([k, v]) => r[k] === v)).map(r => ({ ...r })); },
    create: async (d) => {
      await jitter();
      if (name === 'LoyaltyPoints' && ctl.failBalance > 0) { ctl.failBalance--; throw new Error('simulated'); }
      const r = { id: `${name}-${String(++n).padStart(4, '0')}`, created_date: new Date(clock += 1).toISOString(), ...d };
      rows(name).push(r); return { ...r };
    },
    update: async (id, d) => {
      await jitter();
      if (name === 'LoyaltyPoints' && ctl.failBalance > 0) { ctl.failBalance--; throw new Error('simulated'); }
      if (name === 'Order') { Object.assign(order, d); return order; }
      const r = rows(name).find(x => x.id === id); Object.assign(r || {}, d); return r;
    },
    delete: async (id) => { await jitter(); const a = rows(name); const i = a.findIndex(x => x.id === id); if (i >= 0) a.splice(i, 1); },
  });
  const ents = new Proxy({}, { get: (_, k) => table(k) });
  const base44 = { auth: { me: async () => { throw new Error('no session'); } }, asServiceRole: { entities: ents } };
  let handler;
  new Function('Deno', 'createClientFromRequest', src)({ serve: (f) => { handler = f; }, env: { get: () => '' } }, () => base44);
  const call = async (body = { orderId: 'o1' }) => {
    const r = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));
    return { status: r.status, ...(await r.json()) };
  };
  const bal = (k = 'phone:07123456789') => db.LoyaltyPoints.find(r => r.user_email === k);
  const rbal = (k = 'phone:07123456789') => (db.LoyaltyBalance || []).find(r => r.loyalty_key === k && r.restaurant_id === restaurant.id);
  const earned = () => db.LoyaltyTransaction.filter(t => t.order_id === 'o1' && t.transaction_type === 'earned');
  return { call, db, order, bal, rbal, earned, ctl };
}

// The bug: six saves of the same order fire six calls at once.
for (let round = 1; round <= 5; round++) {
  const w = world({ phoneBal: 100 });
  const results = await Promise.all(Array.from({ length: 6 }, () => w.call()));
  const winners = results.filter(r => r.success).length;
  check(`6 calls at once (round ${round}): credited exactly once`, winners === 1 && w.earned().length === 1 && w.bal().total_points === 120,
        `winners ${winners}, entries ${w.earned().length}, balance ${w.bal().total_points}`);
}

{ const w = world({ phoneBal: 100 });
  await w.call(); await w.call();
  check('called again later: no second award', w.bal().total_points === 120 && w.earned().length === 1, `balance ${w.bal().total_points}`); }

{ const w = world({ phoneBal: null });
  await w.call();
  check('first order creates the phone balance', w.bal()?.total_points === 20, `balance ${w.bal()?.total_points}`);
  check('order shows points earned (tracking page)', w.order.loyalty_points_earned === 20 && w.order.loyalty_points_awarded === true, `${w.order.loyalty_points_earned}`);
  check('earned entry has a 12-month expiry', !!w.earned()[0]?.expires_at, w.earned()[0]?.expires_at); }

{ const w = world({ phoneBal: 100, failBalance: 1 });
  const r1 = await w.call();
  check('balance write fails: claim given back, order not flagged', r1.status === 500 && w.earned().length === 0 && !w.order.loyalty_points_awarded, `entries ${w.earned().length}`);
  await w.call();
  check('...and the next call awards it properly', w.bal().total_points === 120 && w.earned().length === 1, `balance ${w.bal().total_points}`); }

{ const w = world({ phoneBal: 100, account: 50 });
  await Promise.all([w.call(), w.call(), w.call()]);
  check('racing calls + account merge: merged once, earned once', w.bal().total_points === 170 && w.bal('sam@x.com').total_points === 0, `phone ${w.bal().total_points}`); }

{ const w = world();
  const r = await w.call({});
  check('schedule call with no order is a skip, not a failure', r.status === 200 && !!r.skipped, `${r.status} ${r.skipped}`); }

{ const w = world({ orderOver: { status: 'preparing' } });
  const r = await w.call();
  check('not completed yet: skipped, nothing written', r.status === 200 && w.earned().length === 0); }

{ const w = world({ phoneBal: 490 });
  await w.call();
  check('tier follows lifetime earned (510 -> silver)', w.bal().tier === 'silver', w.bal().tier); }

// ── Restaurant on the new loyalty module: earns into its own balance ──────────
{ const w = world({ phoneBal: 100, restaurant: { id: 'r1', loyalty_v2_enabled: true } });
  const results = await Promise.all(Array.from({ length: 5 }, () => w.call()));
  check('v2 restaurant: earns into its own balance, exactly once', w.rbal()?.total_points === 20 && results.filter(r => r.success).length === 1,
        `restaurant ${w.rbal()?.total_points}`);
  check('v2 restaurant: the platform (legacy) balance is untouched', w.bal().total_points === 100, `legacy ${w.bal().total_points}`);
  check('v2 restaurant: entry scoped to the restaurant', w.earned()[0]?.scope_id === 'r1', w.earned()[0]?.scope_id); }

{ const w = world({ phoneBal: 100 });
  await w.call();
  check('restaurant not on v2: legacy scope as before', w.earned()[0]?.scope_id === 'legacy_platform' && w.bal().total_points === 120); }

{ const w = world({ phoneBal: 100, orderOver: { order_source: 'third_party' } });
  const r = await w.call();
  check('marketplace order: earns nothing', !!r.skipped && w.bal().total_points === 100 && w.earned().length === 0, r.skipped); }

const good = checks.filter(Boolean).length;
LOG(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
