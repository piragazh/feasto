#!/usr/bin/env node
/**
 * check-loyalty-reverse.mjs - runs the REAL reverseLoyaltyPoints handler: a
 * refunded or cancelled order gives its points back, a partial refund gives back
 * the same share, and repeated or simultaneous saves never take points twice.
 */
import fs from 'node:fs';
const src = fs.readFileSync(process.argv[2] || new URL('../base44/functions/reverseLoyaltyPoints/entry.ts', import.meta.url), 'utf8')
  .split('\n').filter(l => !/^import /.test(l)).join('\n');

const checks = [];
const LOG = console.log.bind(console);
console.log = console.warn = console.error = () => {};
const check = (label, ok, detail = '') => { checks.push(!!ok); LOG(`  ${ok ? '✓' : '✗ WRONG'}  ${label.padEnd(58)} ${detail}`); };
const jitter = () => new Promise(r => setTimeout(r, Math.random() * 25));

function world(order, { balance = 100, earned = 20, mergedInto = null, scope = null } = {}) {
  let n = 0, clock = Date.parse('2026-12-03T17:00:00Z');
  const db = {
    Order: [{ id: 'o1', restaurant_id: 'r1', total: 20, ...order }],
    LoyaltyTransaction: earned ? [{ id: 'e1', user_email: mergedInto ? 'sam@x.com' : 'phone:07123456789', order_id: 'o1', transaction_type: 'earned', points: earned, ...(scope ? { scope_id: scope } : {}) }] : [],
    LoyaltyBalance: scope ? [{ id: 'rb', loyalty_key: 'phone:07123456789', restaurant_id: scope, total_points: 60, points_earned: 60, orders_count: 3 }] : [],
    LoyaltyPoints: mergedInto
      ? [{ id: 'acc', user_email: 'sam@x.com', total_points: 0, merged_into: mergedInto }, { id: 'ph', user_email: mergedInto, total_points: balance, points_earned: balance, orders_count: 5 }]
      : [{ id: 'ph', user_email: 'phone:07123456789', total_points: balance, points_earned: balance, orders_count: 5 }],
  };
  const T = (name) => ({
    filter: async (q = {}) => { await jitter(); return (db[name] || []).filter(r => Object.entries(q).every(([k, v]) => r[k] === v)).map(r => ({ ...r })); },
    create: async (d) => { await jitter(); const r = { id: `${name}-${String(++n).padStart(3, '0')}`, created_date: new Date(clock += 1).toISOString(), ...d }; (db[name] ||= []).push(r); return { ...r }; },
    update: async (id, d) => { await jitter(); Object.assign(db[name].find(x => x.id === id), d); },
    delete: async (id) => { const a = db[name]; const i = a.findIndex(x => x.id === id); if (i >= 0) a.splice(i, 1); },
  });
  const b44 = { auth: { me: async () => { throw new Error('no session'); } }, asServiceRole: { entities: new Proxy({}, { get: (_, k) => T(k) }) } };
  let h; new Function('Deno', 'createClientFromRequest', src)({ serve: (f) => { h = f; } }, () => b44);
  const call = async () => (await h(new Request('http://x', { method: 'POST', body: JSON.stringify({ entity_id: 'o1' }) }))).json();
  const ph = () => db.LoyaltyPoints.find(r => r.id === 'ph');
  const reversed = () => db.LoyaltyTransaction.filter(t => t.transaction_type === 'reversed');
  return { db, call, ph, reversed };
}

{ const w = world({ status: 'refunded', refund_amount: 20 });
  await w.call();
  check('full refund: all 20 points taken back', w.ph().total_points === 80 && w.reversed()[0]?.points === -20, `balance ${w.ph().total_points}`);
  check('full refund: one order fewer', w.ph().orders_count === 4, `${w.ph().orders_count}`);
  await w.call();
  check('saved again: nothing more taken', w.ph().total_points === 80 && w.reversed().length === 1); }

{ const w = world({ status: 'cancelled' });
  await w.call();
  check('cancelled after earning: points taken back', w.ph().total_points === 80); }

{ const w = world({ status: 'refunded', refund_amount: 8 });
  await w.call();
  check('partial refund 8 of 20: 40% of 20 points = 8', w.ph().total_points === 92, `balance ${w.ph().total_points}`);
  w.db.Order[0].refund_amount = 20;
  await w.call();
  check('then refunded in full: only the remaining 12 taken', w.ph().total_points === 80 && w.reversed().length === 2, `balance ${w.ph().total_points}`); }

for (let round = 1; round <= 4; round++) {
  const w = world({ status: 'refunded', refund_amount: 20 });
  await Promise.all([w.call(), w.call(), w.call(), w.call(), w.call()]);
  check(`5 saves at once (round ${round}): taken back exactly once`, w.ph().total_points === 80 && w.reversed().length === 1,
        `balance ${w.ph().total_points}, entries ${w.reversed().length}`);
}

{ const w = world({ status: 'refunded', refund_amount: 20 }, { balance: 5 });
  await w.call();
  check('already spent: balance stops at 0, never negative', w.ph().total_points === 0); }

{ const w = world({ status: 'refunded', refund_amount: 20 }, { earned: 0 });
  const r = await w.call();
  check('order that earned nothing: nothing to do', !!r.skipped && w.ph().total_points === 100); }

{ const w = world({ status: 'delivered' });
  const r = await w.call();
  check('order not refunded: ignored', !!r.skipped && w.ph().total_points === 100); }

{ const w = world({ status: 'refunded', refund_amount: 20 }, { mergedInto: 'phone:07999999999' });
  await w.call();
  check('earned under an email since merged: taken from the phone', w.ph().total_points === 80 && w.reversed()[0]?.user_email === 'phone:07999999999'); }

{ const w = world({ status: 'refunded', refund_amount: 20 }, { scope: 'r1' });
  await w.call();
  const rb = w.db.LoyaltyBalance[0];
  check('v2 order refunded: taken from the restaurant balance', rb.total_points === 40 && w.ph().total_points === 100, `restaurant ${rb.total_points}, legacy ${w.ph().total_points}`);
  check('v2 reversal scoped to the restaurant', w.reversed()[0]?.scope_id === 'r1'); }

const good = checks.filter(Boolean).length;
LOG(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
