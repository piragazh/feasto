#!/usr/bin/env node
/**
 * check-pos-loyalty.mjs - runs the REAL posLoyalty handler (the till's loyalty
 * panel): look-up, spending legacy points first, who pays, the reward coupon,
 * giving points back when a reward is taken off, and the guards around it.
 */
import fs from 'node:fs';
const src = fs.readFileSync(process.argv[2] || new URL('../base44/functions/posLoyalty/entry.ts', import.meta.url), 'utf8')
  .split('\n').filter(l => !/^import /.test(l)).join('\n');
const checks = [];
const LOG = console.log.bind(console);
console.log = console.warn = console.error = () => {};
const check = (label, ok, detail = '') => { checks.push(!!ok); LOG(`  ${ok ? '✓' : '✗ WRONG'}  ${label.padEnd(60)} ${detail}`); };

function world({ v2 = true, user = { email: 'staff@x', role: 'user' }, manager = true, legacy = 30, own = 50, country = 'GB' } = {}) {
  let n = 0, clock = Date.parse('2026-12-03T17:00:00Z');
  const K = country === 'LK' ? 'phone:+94771234567' : 'phone:07123456789';
  const db = {
    Restaurant: [{ id: 'r1', name: 'PK STORE', loyalty_v2_enabled: v2, country }],
    RestaurantManager: manager ? [{ user_email: 'staff@x', is_active: true, restaurant_ids: ['r1'] }] : [],
    LoyaltyPoints: legacy === null ? [] : [{ id: 'lp', user_email: K, total_points: legacy, points_redeemed: 0 }],
    LoyaltyBalance: own === null ? [] : [{ id: 'lb', loyalty_key: K, restaurant_id: 'r1', total_points: own, points_redeemed: 0, orders_count: 4 }],
    LoyaltyReward: [
      { id: 'w1', name: '£2 off', reward_type: 'fixed_discount', discount_value: 2, points_required: 50, is_active: true },
      { id: 'w2', name: 'Free milkshake', reward_type: 'free_item', free_item_id: 'm1', discount_value: 0, points_required: 70, restaurant_id: 'r1', is_active: true },
      { id: 'w3', name: 'Other shop', reward_type: 'fixed_discount', discount_value: 5, points_required: 10, restaurant_id: 'r2', is_active: true },
      { id: 'w4', name: 'Free delivery', reward_type: 'free_delivery', points_required: 10, is_active: true },
    ],
    MenuItem: [{ id: 'm1', price: 4.5, pos_price: 3.99 }],
    Coupon: [], LoyaltyTransaction: [],
  };
  const T = (name) => ({
    filter: async (q = {}) => (db[name] || []).filter(r => Object.entries(q).every(([k, v]) => r[k] === v)).map(r => ({ ...r })),
    create: async (d) => { const r = { id: `${name}-${++n}`, created_date: new Date(clock += 1000).toISOString(), ...d }; db[name].push(r); return { ...r }; },
    update: async (id, d) => { Object.assign(db[name].find(x => x.id === id), d); },
    delete: async (id) => { const a = db[name]; const i = a.findIndex(x => x.id === id); if (i >= 0) a.splice(i, 1); },
  });
  const b44 = { auth: { me: async () => user }, asServiceRole: { entities: new Proxy({}, { get: (_, k) => T(k) }) } };
  let h; new Function('Deno', 'createClientFromRequest', src)({ serve: (f) => { h = f; } }, () => b44);
  const call = async (body) => { const r = await h(new Request('http://x', { method: 'POST', body: JSON.stringify({ restaurant_id: 'r1', ...body }) })); return { status: r.status, ...(await r.json()) }; };
  const lp = () => db.LoyaltyPoints.find(x => x.id === 'lp'), lb = () => db.LoyaltyBalance.find(x => x.id === 'lb');
  return { db, call, lp, lb, K };
}

{ const w = world();
  const r = await w.call({ action: 'lookup', phone: '+44 7123 456789', subtotal: 12 });
  check('look-up: both balances and the total', r.restaurant_points === 50 && r.legacy_points === 30 && r.available_points === 80, JSON.stringify([r.restaurant_points, r.legacy_points]));
  check('look-up: only this restaurant and platform rewards; no delivery reward', r.rewards.map(x => x.id).join() === 'w1,w2', r.rewards.map(x => x.id).join());
  check('look-up: free item priced at its till price', r.rewards.find(x => x.id === 'w2').value === 3.99, `${r.rewards.find(x => x.id === 'w2').value}`); }

{ const w = world();
  const r = await w.call({ action: 'redeem', phone: '07123456789', reward_id: 'w2', subtotal: 12 });
  const c = w.db.Coupon[0];
  check('redeem 70: legacy 30 used first, then 40 of the restaurant\'s', r.legacy_used === 30 && r.restaurant_used === 40 && w.lp().total_points === 0 && w.lb().total_points === 10,
        `legacy ${w.lp().total_points}, restaurant ${w.lb().total_points}`);
  check('redeem: one-use coupon owned by the customer, this restaurant only', c.loyalty_owner === w.K && c.restaurant_id === 'r1' && c.usage_limit === 1 && c.discount_value === 3.99 && !c.stackable);
  const tx = w.db.LoyaltyTransaction.filter(t => t.transaction_type === 'redeemed');
  check('who pays: legacy -> MealDrop, restaurant points -> restaurant',
        tx.find(t => t.scope_id === 'legacy_platform')?.funded_by === 'mealdrop' && tx.find(t => t.scope_id === 'r1')?.funded_by === 'restaurant');
  const again = await w.call({ action: 'redeem', phone: '07123456789', reward_id: 'w2', subtotal: 12 });
  check('double tap refused', again.status === 429 || again.status === 400, `${again.status}`);
  const x = await w.call({ action: 'cancel', coupon_code: r.coupon_code });
  check('taken off before paying: every point goes back where it came from', x.success && w.lp().total_points === 30 && w.lb().total_points === 50 && !w.db.Coupon[0].is_active,
        `legacy ${w.lp().total_points}, restaurant ${w.lb().total_points}`);
  const x2 = await w.call({ action: 'cancel', coupon_code: r.coupon_code });
  check('cancelling twice returns nothing more', x2.success && w.lp().total_points === 30 && w.lb().total_points === 50); }

{ const w = world();
  const r = await w.call({ action: 'redeem', phone: '07123456789', reward_id: 'w1', subtotal: 12 });
  w.db.Coupon[0].usage_count = 1;
  const x = await w.call({ action: 'cancel', coupon_code: r.coupon_code });
  check('a reward already used cannot be cancelled for points', x.status === 409 && w.lp().total_points === 0, `${x.status}`); }

{ const w = world({ legacy: 10, own: 20 });
  const r = await w.call({ action: 'redeem', phone: '07123456789', reward_id: 'w1', subtotal: 12 });
  check('not enough points: refused, nothing spent', r.status === 400 && w.lp().total_points === 10 && w.lb().total_points === 20 && w.db.Coupon.length === 0, r.error); }

{ const w = world();
  const r = await w.call({ action: 'redeem', phone: '07123456789', reward_id: 'w3', subtotal: 12 });
  check('another restaurant\'s reward refused', r.status === 404); }

{ const w = world();
  const r = await w.call({ action: 'redeem', phone: '07123456789', reward_id: 'w1', subtotal: 1.5 });
  check('reward never worth more than the order', w.db.Coupon[0].discount_value === 1.5, `${w.db.Coupon[0]?.discount_value}`); }

{ const w = world({ v2: false });
  const r = await w.call({ action: 'lookup', phone: '07123456789' });
  check('restaurant not on the new module: panel says so', r.enabled === false); }

{ const w = world({ manager: false });
  const r = await w.call({ action: 'lookup', phone: '07123456789' });
  check('staff of another restaurant refused', r.status === 403); }

{ const w = world({ country: 'LK' });
  const r = await w.call({ action: 'lookup', phone: '077 123 4567', subtotal: 1000 });
  check('Sri Lanka: local number finds the +94 customer', r.available_points === 80, `${r.available_points}`); }

{ const w = world({ legacy: null, own: null });
  const r = await w.call({ action: 'lookup', phone: '07123456789', subtotal: 5 });
  check('new customer: shown as new with 0 points', r.is_new === true && r.available_points === 0); }

const good = checks.filter(Boolean).length;
LOG(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
