#!/usr/bin/env node
/**
 * check-loyalty-merge.mjs - the PHONE is the customer's identity (Dec 2026).
 *
 * Runs the REAL awardLoyaltyPoints handler against a fake database:
 *   - every order earns under the customer's phone, signed in or not;
 *   - an older balance kept under the account email is moved INTO the phone
 *     balance - zeroed and stamped first, restored if the credit fails, never
 *     applied twice - and its history follows it;
 * and checks every server copy of the merge code is identical to
 * scripts/loyalty-merge.snippet.js.
 *
 *   node scripts/check-loyalty-merge.mjs [path/to/awardLoyaltyPoints.ts]
 */
import fs from 'node:fs';

const root = new URL('..', import.meta.url);
const awardPath = process.argv[2] || new URL('base44/functions/awardLoyaltyPoints/entry.ts', root);
const src = fs.readFileSync(awardPath, 'utf8').split('\n').filter(l => !/^import /.test(l)).join('\n');

const checks = [];
const check = (label, ok, detail = '') => { checks.push(!!ok); console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${label.padEnd(58)} ${detail}`); };

// ── Every server copy of the merge code must match the snippet ─────────────
{
  const block = (s) => { const a = s.indexOf('// loyalty-merge:start'), b = s.indexOf('// loyalty-merge:end'); return a < 0 || b < 0 ? null : s.slice(a, b); };
  const want = block(fs.readFileSync(new URL('scripts/loyalty-merge.snippet.js', root), 'utf8'));
  const fnDir = new URL('base44/functions/', root);
  const users = ['awardLoyaltyPoints', 'getMyLoyalty', 'redeemReward', 'loyaltyMergeAccounts'];
  for (const f of users) {
    const p = new URL(`${f}/entry.ts`, fnDir);
    const s = f === 'awardLoyaltyPoints' ? fs.readFileSync(awardPath, 'utf8') : (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
    check(`merge code in ${f} matches the snippet`, block(s) === want, block(s) ? '' : 'missing');
  }
}

function world({ account = null, phone = null, order: orderOver = {}, accountRow = {} } = {}) {
  const ctl = { failPhoneCredit: false };
  const db = { LoyaltyPoints: [], LoyaltyTransaction: [] };
  let n = 0;
  if (account !== null) {
    db.LoyaltyPoints.push({ id: 'acc', user_email: 'sam@x.com', total_points: account, points_earned: account, points_redeemed: 0, orders_count: 2, ...accountRow });
    db.LoyaltyTransaction.push({ id: 'tx-old', user_email: 'sam@x.com', transaction_type: 'earned', points: account, order_id: 'old' });
  }
  if (phone !== null) db.LoyaltyPoints.push({ id: 'ph', user_email: 'phone:07123456789', phone: '07123456789', total_points: phone, points_earned: phone, points_redeemed: 0, orders_count: 3 });
  const order = { id: 'o1', restaurant_id: 'r1', total: 20, status: 'delivered', created_by: 'sam@x.com', phone: '+44 7123 456789', ...orderOver };
  const table = (name) => ({
    filter: async (q = {}) => (name === 'Order' ? [order] : name === 'Restaurant' ? [{ id: 'r1', loyalty_enabled: true, loyalty_points_multiplier: 1 }]
      : name === 'SystemSettings' ? [{ setting_key: 'loyalty_points_per_pound', setting_value: '1' }]
      : (db[name] || [])).filter(r => Object.entries(q).every(([k, v]) => r[k] === v)),
    create: async (d) => {
      if (name === 'LoyaltyPoints' && d.user_email === 'phone:07123456789' && ctl.failPhoneCredit) throw new Error('simulated write failure');
      const r = { id: `${name}-${++n}`, ...d }; (db[name] ||= []).push(r); return r;
    },
    update: async (id, d) => {
      if (name === 'LoyaltyPoints' && id === 'ph' && ctl.failPhoneCredit) throw new Error('simulated write failure');
      const r = (db[name] || []).find(x => x.id === id); Object.assign(r || {}, d); return r;
    },
  });
  const ents = {}; for (const k of ['Order', 'Restaurant', 'SystemSettings', 'LoyaltyPoints', 'LoyaltyTransaction']) ents[k] = table(k);
  const base44 = { auth: { me: async () => { throw new Error('no session'); } }, asServiceRole: { entities: ents } };
  let handler;
  new Function('Deno', 'createClientFromRequest', src)({ serve: (f) => { handler = f; }, env: { get: () => 'x' } }, () => base44);
  const call = async () => {
    order.loyalty_points_awarded = false;
    db.LoyaltyTransaction = db.LoyaltyTransaction.filter(t => !(t.order_id === 'o1' && t.transaction_type === 'earned'));
    const q = [console.log, console.warn, console.error]; console.log = console.warn = console.error = () => {};
    try { const r = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify({ orderId: 'o1' }) })); return await r.json().catch(() => ({})); }
    finally { [console.log, console.warn, console.error] = q; }
  };
  const find = (key) => db.LoyaltyPoints.find(r => r.user_email === key);
  return { call, db, find, ctl };
}

// ── Whose balance an order goes to ──────────────────────────────────────────
{
  const a = src.indexOf('function normalizeUkPhone'), b = src.indexOf('// loyalty-merge:start');
  const ident = new Function(src.slice(a, b) + '\nreturn getLoyaltyIdentifier;')();
  const k = (o) => ident(o)?.key;
  check('service-account order earns under the CUSTOMER\'S phone', k({ created_by: 'service+949a924c@no-reply.base44.com', customer_email: 'c@x.com', phone: '07931729926' }) === 'phone:07931729926');
  check('guest order earns under their phone', k({ created_by: 'anonymous', phone: '07599055393' }) === 'phone:07599055393');
  check('signed-in customer ALSO earns under their phone', k({ created_by: 'sam@x.com', phone: '+44 7123 456789' }) === 'phone:07123456789');
  check('no phone at all: falls back to the account email', k({ created_by: 'sam@x.com' }) === 'sam@x.com');
  check('no phone and no real account: earns nothing', ident({ created_by: 'anonymous' }) === null);
}

// ── Merging an account balance into the phone ───────────────────────────────
{ const w = world({ account: 50, phone: 120 });
  await w.call();
  const acc = w.find('sam@x.com'), ph = w.find('phone:07123456789');
  check('account balance moves into the phone balance', ph.total_points === 190 && acc.total_points === 0, `phone ${ph.total_points}, account ${acc.total_points}`);
  check('account record kept and stamped, not deleted', acc.merged_into === 'phone:07123456789' && !!acc.merged_at, `merged_into ${acc.merged_into}`);
  const moved = w.db.LoyaltyTransaction.find(t => t.id === 'tx-old');
  check('account history follows it to the phone', moved.user_email === 'phone:07123456789' && moved.merged_from === 'sam@x.com', moved.user_email);
  check('lifetime earned and order count carry over', ph.points_earned === 190 && ph.orders_count === 6, `earned ${ph.points_earned}, orders ${ph.orders_count}`); }

{ const w = world({ account: 50, phone: 120 });
  await w.call(); const first = w.find('phone:07123456789').total_points;
  await w.call(); const second = w.find('phone:07123456789').total_points;
  check('REGRESSION GUARD: never merges twice', second - first === 20, `after 1st ${first}, after 2nd ${second}`); }

{ const w = world({ account: 50, phone: 120, order: { created_by: 'anonymous', customer_email: '' } });
  await w.call();
  check('a guest order does not touch any account balance', w.find('sam@x.com').total_points === 50 && !w.find('sam@x.com').merged_into, `account ${w.find('sam@x.com').total_points}`); }

{ const w = world({ account: 80, phone: null });
  await w.call();
  const ph = w.find('phone:07123456789');
  check('merges even when the phone has no balance yet', ph && ph.total_points === 100, `phone ${ph?.total_points}`); }

{ const w = world({ account: 50, phone: 120 });
  w.ctl.failPhoneCredit = true;
  await w.call();
  const acc = w.find('sam@x.com');
  check('account points are restored if the phone credit fails', acc.total_points === 50 && !acc.merged_into, `account ${acc.total_points}, stamped ${!!acc.merged_into}`); }

{ const w = world({ account: 0, phone: 120, accountRow: { merged_into: 'phone:07123456789' }, order: { phone: '' } });
  await w.call();
  check('email-only order after a merge earns into the phone', w.find('phone:07123456789').total_points === 140 && w.find('sam@x.com').total_points === 0,
        `phone ${w.find('phone:07123456789').total_points}`); }

{ const w = world({ account: 0, phone: 120, accountRow: { merged_into: 'phone:07999999999' } });
  await w.call();
  check('an account merged into a DIFFERENT phone is left alone', w.find('sam@x.com').merged_into === 'phone:07999999999' && w.find('phone:07123456789').total_points === 140,
        `merged_into ${w.find('sam@x.com').merged_into}`); }

// ── Signed-in customers read and spend the PHONE balance ─────────────────────
function signedInWorld({ user, rows = [], txs = [], reward = { id: 'rw1', name: '£5 off', points_required: 100, reward_type: 'fixed_discount', discount_value: 5, is_active: true } }) {
  const db = { LoyaltyPoints: rows.map(r => ({ ...r })), LoyaltyTransaction: txs.map(t => ({ ...t })), Coupon: [], LoyaltyReward: [reward] };
  let n = 0;
  const table = (name) => ({
    filter: async (q = {}) => (db[name] || []).filter(r => Object.entries(q).every(([k, v]) => r[k] === v)),
    create: async (d) => { const r = { id: `${name}-${++n}`, created_date: new Date().toISOString(), ...d }; (db[name] ||= []).push(r); return r; },
    update: async (id, d) => { const r = (db[name] || []).find(x => x.id === id); Object.assign(r || {}, d); return r; },
  });
  const ents = new Proxy({}, { get: (_, k) => table(k) });
  const base44 = { auth: { me: async () => user }, entities: ents, asServiceRole: { entities: ents } };
  const run = async (fn, body = {}) => {
    const s = fs.readFileSync(new URL(`base44/functions/${fn}/entry.ts`, root), 'utf8').split('\n').filter(l => !/^import /.test(l)).join('\n');
    let h; new Function('Deno', 'createClientFromRequest', s)({ serve: (f) => { h = f; } }, () => base44);
    const q = [console.log, console.warn, console.error]; console.log = console.warn = console.error = () => {};
    try { const r = await h(new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return await r.json(); }
    finally { [console.log, console.warn, console.error] = q; }
  };
  return { db, run };
}
{
  const w = signedInWorld({
    user: { email: 'sam@x.com', phone: '+44 7123 456789' },
    rows: [{ id: 'acc', user_email: 'sam@x.com', total_points: 40, points_earned: 40 }, { id: 'ph', user_email: 'phone:07123456789', total_points: 70, points_earned: 70 }],
    txs: [{ id: 't1', user_email: 'sam@x.com', transaction_type: 'earned', points: 40 }],
  });
  const me = await w.run('getMyLoyalty');
  check('profile shows ONE balance: account + phone', me.key === 'phone:07123456789' && me.record?.total_points === 110, `${me.key} ${me.record?.total_points}`);
  check('profile history includes the old account entries', me.transactions?.some(t => t.id === 't1'), `${me.transactions?.length} entries`);
  const red = await w.run('redeemReward', { reward_id: 'rw1' });
  const c = w.db.Coupon[0];
  check('redeeming spends from the phone balance', red.success && w.db.LoyaltyPoints.find(r => r.id === 'ph').total_points === 10, `left ${w.db.LoyaltyPoints.find(r => r.id === 'ph').total_points}`);
  check('the reward coupon is owned by the phone', c?.loyalty_owner === 'phone:07123456789', c?.loyalty_owner);
}
{
  const w = signedInWorld({ user: { email: 'sam@x.com', phone: '' }, rows: [{ id: 'acc', user_email: 'sam@x.com', total_points: 150, points_earned: 150 }] });
  const me = await w.run('getMyLoyalty');
  check('no phone on file: still sees the account balance', me.key === 'sam@x.com' && me.record?.total_points === 150, `${me.key} ${me.record?.total_points}`);
  await w.run('redeemReward', { reward_id: 'rw1' });
  check('...and their reward is owned by the account', w.db.Coupon[0]?.loyalty_owner === 'email:sam@x.com', w.db.Coupon[0]?.loyalty_owner);
}
{
  const w = signedInWorld({ user: { email: 'sam@x.com', phone: '07123456789' }, rows: [{ id: 'ph', user_email: 'phone:07123456789', total_points: 30 }] });
  const r = await w.run('redeemReward', { reward_id: 'rw1' });
  check('not enough points: nothing spent, no coupon', !!r.error && w.db.Coupon.length === 0 && w.db.LoyaltyPoints[0].total_points === 30, r.error);
}

const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
