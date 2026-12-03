#!/usr/bin/env node
/**
 * check-loyalty-backfill.mjs - runs the REAL loyaltyBackfill handler against a
 * fake database that reproduces 3 Dec 2026: pooled orders with duplicate
 * entries, a first repair run that credited some customers twice, and a rate
 * limit that stops a batch half way. Every customer must end up with exactly
 * what their orders earned, and re-running must change nothing.
 */
import fs from 'node:fs';
const src = fs.readFileSync(process.argv[2] || new URL('../base44/functions/loyaltyBackfill/entry.ts', import.meta.url), 'utf8')
  .split('\n').filter(l => !/^import /.test(l)).join('\n');

const checks = [];
const LOG = console.log.bind(console);
console.log = console.warn = console.error = () => {};
const check = (label, ok, detail = '') => { checks.push(!!ok); LOG(`  ${ok ? '✓' : '✗ WRONG'}  ${label.padEnd(62)} ${detail}`); };

const S = 'service+949a924c-c009-496c-9305-9354a07e4e6b@no-reply.base44.com';
const CREDIT = (n) => `Points from ${n} earlier order(s) that had not reached your balance`;

function world({ limitAfter = Infinity } = {}) {
  let n = 0, writes = 0;
  const db = {
    LoyaltyTransaction: [
      // order o1 (A, 20 pts) pooled 3 times, o2 (A, 15), o3 (B, 30) twice, o4 cancelled (C), o5 anonymous (D, 5)
      { id: 't1', user_email: S, transaction_type: 'earned', points: 20, order_id: 'o1' },
      { id: 't2', user_email: S, transaction_type: 'earned', points: 20, order_id: 'o1' },
      { id: 't3', user_email: S, transaction_type: 'earned', points: 20, order_id: 'o1' },
      { id: 't4', user_email: S, transaction_type: 'earned', points: 15, order_id: 'o2' },
      { id: 't5', user_email: S, transaction_type: 'earned', points: 30, order_id: 'o3' },
      { id: 't6', user_email: S, transaction_type: 'earned', points: 30, order_id: 'o3' },
      { id: 't7', user_email: S, transaction_type: 'earned', points: 9, order_id: 'o4' },
      { id: 't8', user_email: 'anonymous', transaction_type: 'earned', points: 5, order_id: 'o5' },
      // the 3 Dec runs: A credited TWICE (35 each), B credited once, D never
      { id: 'c1', user_email: 'phone:07111111111', transaction_type: 'earned', points: 35, description: CREDIT(2) },
      { id: 'c2', user_email: 'phone:07111111111', transaction_type: 'earned', points: 35, description: CREDIT(2) },
      { id: 'c3', user_email: 'phone:07222222222', transaction_type: 'earned', points: 30, description: CREDIT(1) },
      // an ordinary purchase must not be touched
      { id: 'x1', user_email: 'phone:07111111111', transaction_type: 'earned', points: 12, order_id: 'o9', description: 'Earned 12 points from order at Tilbury' },
    ],
    Order: [
      { id: 'o1', status: 'delivered', phone: '07111111111' },
      { id: 'o2', status: 'collected', customer_phone: '+447111111111' },
      { id: 'o3', status: 'delivered', phone: '07222222222' },
      { id: 'o4', status: 'cancelled', phone: '07333333333' },
      { id: 'o5', status: 'delivered', phone: '07444444444' },
    ],
    LoyaltyPoints: [
      { id: 'P', user_email: S, total_points: 104 },
      { id: 'N', user_email: 'anonymous', total_points: 5 },
      { id: 'A', user_email: 'phone:07111111111', total_points: 82, points_earned: 82, orders_count: 5 },  // 12 own + 70 credited
      { id: 'B', user_email: 'phone:07222222222', total_points: 30, points_earned: 30, orders_count: 1 },
    ],
  };
  const match = (r, q) => Object.entries(q).every(([k, v]) => {
    if (v && typeof v === 'object' && v.$in) return v.$in.includes(r[k]);
    if (v && typeof v === 'object' && v.$regex) return new RegExp(v.$regex).test(String(r[k] ?? ''));
    return r[k] === v;
  });
  const guard = () => { if (++writes > limitAfter) throw new Error('Rate limit exceeded: entity_update allows 140 requests per 60s'); };
  const T = (name) => ({
    filter: async (q = {}) => (db[name] || []).filter(r => match(r, q)).map(r => ({ ...r })),
    create: async (d) => { guard(); const r = { id: `${name}-${++n}`, ...d }; (db[name] ||= []).push(r); return { ...r }; },
    update: async (id, d) => { guard(); const r = db[name].find(x => x.id === id); Object.assign(r, d); return r; },
    delete: async (id) => { const a = db[name]; const i = a.findIndex(x => x.id === id); if (i >= 0) a.splice(i, 1); },
  });
  const ents = new Proxy({}, { get: (_, k) => T(k) });
  const b44 = { auth: { me: async () => ({ email: 'admin@x', role: 'admin' }) }, asServiceRole: { entities: ents } };
  let h; new Function('Deno', 'createClientFromRequest', src)({ serve: (f) => { h = f; } }, () => b44);
  const call = async (body) => (await h(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }))).json();
  const bal = (k) => db.LoyaltyPoints.find(r => r.user_email === k);
  return { db, call, bal, unlimit: () => { limitAfter = Infinity; } };
}

{
  const w = world();
  const before = JSON.stringify(w.db);
  const d = await w.call({});
  check('dry run writes nothing', JSON.stringify(w.db) === before);
  check('dry run: A over by 35, D missing 5', d.points_to_remove === 35 && d.points_to_add === 5 && d.to_fix === 2,
        `remove ${d.points_to_remove}, add ${d.points_to_add}, fix ${d.to_fix}`);
  const r = await w.call({ dry_run: false, confirm: 'YES' });
  const A = w.bal('phone:07111111111'), B = w.bal('phone:07222222222'), D = w.bal('phone:07444444444');
  check('A: own 12 + owed 35 (duplicate removed)', A.total_points === 47 && A.points_earned === 47, `total ${A.total_points}`);
  check('A: order count corrected (1 own + 2 pooled)', A.orders_count === 3, `orders ${A.orders_count}`);
  check('B: already right, untouched', B.total_points === 30, `total ${B.total_points}`);
  check('D: missed customer credited', D?.total_points === 5, `total ${D?.total_points}`);
  check('cancelled order owner gets nothing', !w.bal('phone:07333333333'));
  check('pools cleared once everyone is right', w.bal(S).total_points === 0 && w.bal('anonymous').total_points === 0 && r.remaining === 0,
        `pool ${w.bal(S).total_points}, remaining ${r.remaining}`);
  const snap = JSON.stringify(w.db);
  const again = await w.call({ dry_run: false, confirm: 'YES' });
  check('REGRESSION GUARD: running again changes nothing', JSON.stringify(w.db) === snap && again.to_fix === 0, `to_fix ${again.to_fix}`);
}

{
  // Rate limit after 1 write: the batch stops, nothing half-applied, a retry finishes it.
  const w = world({ limitAfter: 1 });
  const r1 = await w.call({ dry_run: false, confirm: 'YES' });
  const A1 = w.bal('phone:07111111111').total_points;
  check('rate limited batch: stops, reports work remaining', r1.remaining > 0 && r1.wait_seconds > 0, `remaining ${r1.remaining}`);
  check('rate limited: no correction entry without its balance change',
        w.db.LoyaltyTransaction.filter(t => t.transaction_type === 'adjusted').length === (A1 === 47 ? 1 : 0), `A ${A1}`);
  w.unlimit();
  let r = r1, guard = 0;
  while (r.remaining > 0 && guard++ < 5) r = await w.call({ dry_run: false, confirm: 'YES' });
  check('after retries: everyone exactly right, pools cleared',
        w.bal('phone:07111111111').total_points === 47 && w.bal('phone:07444444444')?.total_points === 5 && w.bal(S).total_points === 0,
        `A ${w.bal('phone:07111111111').total_points}`);
}

{
  const w = world();
  w.db.LoyaltyPoints.find(r => r.id === 'A').total_points = 10;   // A already spent most of it
  await w.call({ dry_run: false, confirm: 'YES' });
  check('never below zero when the extra was already spent', w.bal('phone:07111111111').total_points === 0, `${w.bal('phone:07111111111').total_points}`);
}

const good = checks.filter(Boolean).length;
LOG(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
