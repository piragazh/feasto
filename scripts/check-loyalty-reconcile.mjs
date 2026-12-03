#!/usr/bin/env node
/**
 * check-loyalty-reconcile.mjs - runs the REAL loyaltyReconcile handler. It must
 * find balances that disagree with their history and orders that earned twice,
 * change NOTHING on a normal (nightly) run, and only fix when an admin asks.
 */
import fs from 'node:fs';
const src = fs.readFileSync(process.argv[2] || new URL('../base44/functions/loyaltyReconcile/entry.ts', import.meta.url), 'utf8')
  .split('\n').filter(l => !/^import /.test(l)).join('\n');
const checks = [];
const LOG = console.log.bind(console);
console.log = console.warn = console.error = () => {};
const check = (label, ok, detail = '') => { checks.push(!!ok); LOG(`  ${ok ? '✓' : '✗ WRONG'}  ${label.padEnd(56)} ${detail}`); };

function world(user) {
  let n = 0;
  const db = {
    LoyaltyPoints: [
      { id: 'a', user_email: 'phone:0711', total_points: 70 },              // 100 earned - 50 redeemed + 20 adjusted = 70 ✓
      { id: 'b', user_email: 'phone:0722', total_points: 41 },              // history 36 -> off by 5
      { id: 'c', user_email: 'phone:0733', total_points: 0 },               // 34 earned, 34 reversed ✓
      { id: 'm', user_email: 'sam@x.com', total_points: 0, merged_into: 'phone:0711' },
      { id: 'p', user_email: 'anonymous', total_points: 0 },
    ],
    LoyaltyTransaction: [
      { user_email: 'phone:0711', transaction_type: 'earned', points: 100, order_id: 'o1' },
      { user_email: 'phone:0711', transaction_type: 'redeemed', points: 50 },
      { user_email: 'phone:0711', transaction_type: 'adjusted', points: 20 },
      { user_email: 'phone:0722', transaction_type: 'earned', points: 31, order_id: 'o2' },
      { user_email: 'phone:0722', transaction_type: 'earned', points: 5, order_id: 'o3' },
      { user_email: 'phone:0722', transaction_type: 'earned', points: 5, order_id: 'o3' },   // o3 earned twice
      { user_email: 'phone:0722', transaction_type: 'expired', points: -5 },
      { user_email: 'phone:0733', transaction_type: 'earned', points: 34, order_id: 'o4' },
      { user_email: 'phone:0733', transaction_type: 'reversed', points: -34, order_id: 'o4' },
      { user_email: 'anonymous', transaction_type: 'earned', points: 302, order_id: 'o9' },
      { user_email: 'phone:0711', transaction_type: 'earned', points: 20, order_id: 'o5', scope_id: 'r1' },
      { user_email: 'phone:0711', transaction_type: 'redeemed', points: 5, scope_id: 'r1' },
      { user_email: 'phone:0722', transaction_type: 'earned', points: 7, order_id: 'o6', scope_id: 'r1' },
    ],
    LoyaltyBalance: [
      { id: 'r1b', loyalty_key: 'phone:0711', restaurant_id: 'r1', total_points: 15 },   // 20 earned at r1 - 5 redeemed ✓
      { id: 'r2b', loyalty_key: 'phone:0722', restaurant_id: 'r1', total_points: 9 },    // history 7 -> off by 2
    ],
    SystemSettings: [],
  };
  const T = (name) => ({
    filter: async (q = {}) => (db[name] || []).filter(r => Object.entries(q).every(([k, v]) => r[k] === v)).map(r => ({ ...r })),
    create: async (d) => { const r = { id: `${name}-${++n}`, ...d }; db[name].push(r); return r; },
    update: async (id, d) => { Object.assign(db[name].find(x => x.id === id), d); },
  });
  const b44 = { auth: { me: async () => { if (!user) throw new Error('no session'); return user; } }, asServiceRole: { entities: new Proxy({}, { get: (_, k) => T(k) }) } };
  let h; new Function('Deno', 'createClientFromRequest', src)({ serve: (f) => { h = f; } }, () => b44);
  const call = async (body = {}) => (await h(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }))).json();
  return { db, call };
}

{ const w = world(null);
  const before = JSON.stringify(w.db.LoyaltyPoints);
  const r = await w.call();
  check('finds the wrong platform and restaurant balances (and only those)', r.mismatches === 2 && r.top_mismatches[0].key === 'phone:0722' && r.top_mismatches[0].difference === 5 && r.top_mismatches[1].scope === 'r1' && r.top_mismatches[1].difference === 2,
        `${r.mismatches} ${JSON.stringify(r.top_mismatches[0] || {})}`);
  check('finds the order that earned twice', r.duplicate_orders === 1 && r.duplicate_points === 5, `${r.duplicate_orders}`);
  check('skips pools and merged balances', r.balances_checked === 5, `${r.balances_checked}`);
  check('nightly run changes no balance', JSON.stringify(w.db.LoyaltyPoints) === before);
  check('report saved for the admin screen', w.db.SystemSettings.length === 1);
  const f = await w.call({ fix: true, confirm: 'YES' });
  check('the workflow can never fix', !!f.error && JSON.stringify(w.db.LoyaltyPoints) === before); }

{ const w = world({ email: 'admin@x', role: 'admin' });
  const r = await w.call({ fix: true, confirm: 'YES' });
  const b = w.db.LoyaltyPoints.find(x => x.id === 'b');
  check('admin fix: balances set to their history', r.fixed === 2 && b.total_points === 36 && w.db.LoyaltyBalance.find(x => x.id === 'r2b').total_points === 7, `${b.total_points}`);
  check('fix leaves a 0-point note in the history', w.db.LoyaltyTransaction.some(t => t.user_email === 'phone:0722' && t.transaction_type === 'adjusted' && t.points === 0));
  const again = await w.call();
  check('afterwards every balance matches', again.mismatches === 0, `${again.mismatches}`); }

{ const w = world({ email: 'u@x', role: 'user' });
  const r = await w.call();
  check('a non-admin user is refused', !!r.error); }

const good = checks.filter(Boolean).length;
LOG(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
