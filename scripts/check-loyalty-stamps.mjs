#!/usr/bin/env node
/**
 * check-loyalty-stamps.mjs - stamp cards (loyalty plan phase 3), end to end on
 * ONE fake database through the REAL handlers:
 *   awardLoyaltyPoints  - item stamps, visit stamps (min spend, cooldown), once
 *                         per order even with calls at once, the free item not
 *                         earning, only on restaurants on the new module
 *   posLoyalty          - stamp cards on the till, Apply, taking it off
 *   reverseLoyaltyPoints- a cancelled order loses its stamps, a partial refund
 *                         keeps them
 *   loyaltyReconcile    - a card behind its history is found and fixed
 *   loyaltyPrograms     - offers are checked and only this restaurant's staff
 */
import fs from 'node:fs';
const load = (name) => fs.readFileSync(new URL(`../base44/functions/${name}/entry.ts`, import.meta.url), 'utf8')
  .split('\n').filter(l => !/^import /.test(l)).join('\n');
const SRC = Object.fromEntries(['awardLoyaltyPoints', 'posLoyalty', 'reverseLoyaltyPoints', 'loyaltyReconcile', 'loyaltyPrograms'].map(n => [n, load(n)]));

const checks = [];
const LOG = console.log.bind(console);
console.log = console.warn = console.error = () => {};
const check = (label, ok, detail = '') => { checks.push(!!ok); LOG(`  ${ok ? '✓' : '✗ WRONG'}  ${label.padEnd(62)} ${detail}`); };
const jitter = () => new Promise(r => setTimeout(r, Math.random() * 20));
const K = 'phone:07123456789';

function world({ v2 = true, programs, cards = [] } = {}) {
  let n = 0, clock = Date.parse('2026-12-03T12:00:00Z');
  const db = {
    Restaurant: [{ id: 'r1', name: 'PK STORE', loyalty_v2_enabled: v2, country: 'GB' }],
    RestaurantManager: [{ user_email: 'staff@x', is_active: true, restaurant_ids: ['r1'] }],
    MenuItem: [
      { id: 'shake', name: 'Milkshake', price: 3.5, category: 'Shakes', restaurant_id: 'r1' },
      { id: 'shakeL', name: 'Large shake', price: 4.5, category: 'Shakes', restaurant_id: 'r1' },
      { id: 'burger', name: 'Burger', price: 6, category: 'Mains', restaurant_id: 'r1' },
    ],
    LoyaltyProgram: programs ?? [
      { id: 'p1', restaurant_id: 'r1', name: 'Milkshake card', type: 'item_stamp', stamps_required: 5, qualifying_categories: ['Shakes'], reward_type: 'free_item', reward_value: 4, is_active: true },
      { id: 'p2', restaurant_id: 'r1', name: 'Visit card', type: 'visit', stamps_required: 3, min_spend: 10, cooldown_hours: 4, reward_type: 'fixed_discount', reward_value: 5, is_active: true },
    ],
    LoyaltyStampCard: cards, LoyaltyTransaction: [], LoyaltyPoints: [], LoyaltyBalance: [], LoyaltyReward: [], Coupon: [], SystemSettings: [], Order: [],
  };
  const T = (name) => ({
    filter: async (q = {}) => { await jitter(); return (db[name] ||= []).filter(r => Object.entries(q).every(([k, v]) => r[k] === v)).map(r => ({ ...r })); },
    create: async (d) => { await jitter(); const r = { id: `${name}-${String(++n).padStart(4, '0')}`, created_date: new Date(clock += 1000).toISOString(), ...d }; (db[name] ||= []).push(r); return { ...r }; },
    update: async (id, d) => { await jitter(); const r = (db[name] ||= []).find(x => x.id === id); Object.assign(r || {}, d); return r; },
    delete: async (id) => { const a = db[name] ||= []; const i = a.findIndex(x => x.id === id); if (i >= 0) a.splice(i, 1); },
  });
  const ents = new Proxy({}, { get: (_, k) => T(k) });
  const handler = (name, user) => {
    const b44 = { auth: { me: async () => { if (!user) throw new Error('no session'); return user; } }, asServiceRole: { entities: ents } };
    let h; new Function('Deno', 'createClientFromRequest', SRC[name])({ serve: (f) => { h = f; }, env: { get: () => '' } }, () => b44);
    return async (body) => { const r = await h(new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };
  };
  const staff = { email: 'staff@x', role: 'user' };
  const award = handler('awardLoyaltyPoints', null);
  const pos = handler('posLoyalty', staff);
  const reverse = handler('reverseLoyaltyPoints', null);
  const reconcile = handler('loyaltyReconcile', { email: 'admin@x', role: 'admin' });
  const programsFn = handler('loyaltyPrograms', staff);
  const otherStaff = handler('loyaltyPrograms', { email: 'other@x', role: 'user' });
  let orderNo = 0;
  const order = (items, over = {}) => {
    const o = { id: `o${++orderNo}`, restaurant_id: 'r1', restaurant_name: 'PK STORE', status: 'collected', phone: '07123456789', order_source: 'pos',
      items: items.map(([id, quantity]) => ({ menu_item_id: id, quantity, price: db.MenuItem.find(m => m.id === id).price })), ...over };
    o.subtotal = o.subtotal ?? o.items.reduce((s, i) => s + i.price * i.quantity, 0);
    o.total = o.total ?? o.subtotal;
    db.Order.push(o); return o;
  };
  const card = (p) => db.LoyaltyStampCard.filter(c => c.loyalty_key === K && c.program_id === p).reduce((s, c) => s + c.stamps, 0);
  return { db, award, pos, reverse, reconcile, programsFn, otherStaff, order, card, tick: (h) => { db.LoyaltyStampCard.forEach(c => { if (c.last_stamp_at) c.last_stamp_at = new Date(Date.parse(c.last_stamp_at) - h * 3600e3).toISOString(); }); } };
}

// ── Earning ──────────────────────────────────────────────────────────────
{ const w = world();
  const o = w.order([['shake', 2], ['shakeL', 1], ['burger', 1]]);
  await w.award({ orderId: o.id });
  check('item stamps: 3 shakes (by category) = 3 stamps, burger none', w.card('p1') === 3, `${w.card('p1')}`);
  check('visit: order of 17.50 (min 10) = 1 visit stamp', w.card('p2') === 1, `${w.card('p2')}`);
  const o2 = w.order([['shake', 1], ['burger', 1]]);
  await w.award({ orderId: o2.id });
  check('second visit inside 4 hours: no visit stamp, item stamps still', w.card('p2') === 1 && w.card('p1') === 4, `${w.card('p2')}/${w.card('p1')}`);
  w.tick(5);
  const o3 = w.order([['shake', 1]]);
  await w.award({ orderId: o3.id });
  check('order under the minimum spend: no visit stamp', w.card('p2') === 1 && w.card('p1') === 5, `${w.card('p2')}`);
  const o4 = w.order([['burger', 2]]);
  await w.award({ orderId: o4.id });
  check('after the cooldown, 12.00 order: visit stamp', w.card('p2') === 2, `${w.card('p2')}`); }

for (let round = 1; round <= 3; round++) {
  const w = world();
  const o = w.order([['shake', 2]]);
  await Promise.all(Array.from({ length: 5 }, () => w.award({ orderId: o.id })));
  const entries = w.db.LoyaltyTransaction.filter(t => t.transaction_type === 'stamp_earned' && t.program_id === 'p1');
  check(`5 calls at once (round ${round}): stamped exactly once`, w.card('p1') === 2 && entries.length === 1, `card ${w.card('p1')}, entries ${entries.length}`);
}

{ const w = world({ v2: false });
  const o = w.order([['shake', 3]]);
  await w.award({ orderId: o.id });
  check('restaurant not on the new module: no stamps', w.db.LoyaltyStampCard.length === 0); }

{ const w = world({ programs: [{ id: 'p1', restaurant_id: 'r1', name: 'Old', type: 'item_stamp', stamps_required: 5, qualifying_item_ids: ['shake'], reward_type: 'free_item', is_active: true, ends_at: '2026-01-01T00:00:00Z' }] });
  const o = w.order([['shake', 3]]);
  await w.award({ orderId: o.id });
  check('an offer that has ended earns nothing', w.db.LoyaltyStampCard.length === 0); }

// ── The till ─────────────────────────────────────────────────────────────
{ const w = world({ cards: [{ id: 'c1', loyalty_key: K, restaurant_id: 'r1', program_id: 'p1', stamps: 6, stamps_earned: 6, rewards_redeemed: 0 }] });
  const basket = [{ menu_item_id: 'shake', name: 'Milkshake', price: 3.5, quantity: 1 }, { menu_item_id: 'shakeL', name: 'Large shake', price: 4.5, quantity: 1 }, { menu_item_id: 'burger', name: 'Burger', price: 6, quantity: 1 }];
  const look = await w.pos({ action: 'lookup', restaurant_id: 'r1', phone: '07123456789', subtotal: 14, items: basket });
  const c = (look.stamp_cards || []).find(x => x.program_id === 'p1');
  check('till: card shown ready, 6/5', c?.ready === true && c.stamps === 6, JSON.stringify(c && [c.stamps, c.ready]));
  check('till: free item = dearest shake, capped at the offer max (4.50 -> 4.00)', c?.value === 4, `${c?.value}`);
  const v = (look.stamp_cards || []).find(x => x.program_id === 'p2');
  check('till: visit card with no stamps shown as 0/3, not ready', v?.stamps === 0 && v.ready === false);

  const noShake = await w.pos({ action: 'redeem', restaurant_id: 'r1', phone: '07123456789', program_id: 'p1', subtotal: 6, items: [basket[2]] });
  check('Apply with no shake in the basket: refused, stamps kept', noShake.status === 400 && w.card('p1') === 6, noShake.error);

  const r = await w.pos({ action: 'redeem', restaurant_id: 'r1', phone: '07123456789', program_id: 'p1', subtotal: 14, items: basket });
  const coupon = w.db.Coupon.find(x => x.code === r.coupon_code);
  check('Apply: 5 stamps used, 1 left, one-use coupon of 4.00 for this phone', r.success && w.card('p1') === 1 && coupon?.discount_value === 4 && coupon.loyalty_owner === K && coupon.usage_limit === 1,
        `card ${w.card('p1')}, coupon ${coupon?.discount_value}`);
  const twice = await w.pos({ action: 'redeem', restaurant_id: 'r1', phone: '07123456789', program_id: 'p1', subtotal: 14, items: basket });
  check('double tap refused', twice.status === 429 || twice.status === 400, `${twice.status}`);
  const x = await w.pos({ action: 'cancel', restaurant_id: 'r1', coupon_code: r.coupon_code });
  check('taken off before paying: stamps back on the card, coupon off', x.success && w.card('p1') === 6 && coupon && w.db.Coupon.find(y => y.code === r.coupon_code).is_active === false, `card ${w.card('p1')}`);
  const x2 = await w.pos({ action: 'cancel', restaurant_id: 'r1', coupon_code: r.coupon_code });
  check('cancelled twice: nothing more returned', x2.success && w.card('p1') === 6, `card ${w.card('p1')}`);

  // Used for real: the free shake on the paid order earns no stamp.
  w.db.LoyaltyTransaction = w.db.LoyaltyTransaction.filter(t => !(t.transaction_type === 'stamp_earned'));
  const r2 = await (async () => { w.db.LoyaltyTransaction.forEach(t => { if (t.transaction_type === 'stamp_redeemed') t.created_date = '2026-01-01T00:00:00Z'; }); return w.pos({ action: 'redeem', restaurant_id: 'r1', phone: '07123456789', program_id: 'p1', subtotal: 14, items: basket }); })();
  const o = w.order([['shake', 1], ['shakeL', 1], ['burger', 1]], { coupon_code: r2.coupon_code });
  await w.award({ orderId: o.id });
  check('paid with the reward: 2 shakes bought, the free one earns nothing = +1', w.card('p1') === 2, `card ${w.card('p1')}`); }

{ const w = world({ cards: [{ id: 'c2', loyalty_key: K, restaurant_id: 'r1', program_id: 'p2', stamps: 3, stamps_earned: 3, rewards_redeemed: 0 }] });
  const r = await w.pos({ action: 'redeem', restaurant_id: 'r1', phone: '07123456789', program_id: 'p2', subtotal: 3, items: [] });
  check('visit reward 5 off on a 3.00 order: never more than the order', r.success && w.db.Coupon[0]?.discount_value === 3, `${w.db.Coupon[0]?.discount_value}`); }

{ const w = world({ cards: [{ id: 'c3', loyalty_key: K, restaurant_id: 'r1', program_id: 'p2', stamps: 2, stamps_earned: 2, rewards_redeemed: 0 }] });
  const r = await w.pos({ action: 'redeem', restaurant_id: 'r1', phone: '07123456789', program_id: 'p2', subtotal: 20, items: [] });
  check('card not full: refused', r.status === 400 && w.db.Coupon.length === 0, r.error); }

// ── Refunds ──────────────────────────────────────────────────────────────
{ const w = world();
  const o = w.order([['shake', 3], ['burger', 1]]);
  await w.award({ orderId: o.id });
  o.status = 'refunded'; o.refund_amount = 3.5;
  await w.reverse({ orderId: o.id });
  check('partial refund: stamps kept', w.card('p1') === 3 && w.card('p2') === 1, `${w.card('p1')}/${w.card('p2')}`);
  o.status = 'cancelled';
  await Promise.all([w.reverse({ orderId: o.id }), w.reverse({ orderId: o.id }), w.reverse({ orderId: o.id })]);
  check('cancelled (3 calls at once): its stamps taken back exactly once', w.card('p1') === 0 && w.card('p2') === 0
        && w.db.LoyaltyTransaction.filter(t => t.transaction_type === 'stamp_reversed').length === 2, `${w.card('p1')}/${w.card('p2')}`); }

// ── Nightly check ────────────────────────────────────────────────────────
{ const w = world();
  const o = w.order([['shake', 2]]);
  await w.award({ orderId: o.id });
  const rep0 = await w.reconcile({});
  check('nightly check: cards that match their history are clean', rep0.clean === true, `${rep0.mismatches}`);
  w.db.LoyaltyStampCard.find(c => c.program_id === 'p1').stamps = 7;
  const rep = await w.reconcile({});
  check('nightly check: a card off by 5 is reported', rep.mismatches === 1 && rep.stamps_out === 5 && rep.points_out === 0, `${rep.mismatches}, ${rep.stamps_out}`);
  await w.reconcile({ fix: true, confirm: 'YES' });
  check('Fix: card set back to its history', w.card('p1') === 2, `${w.card('p1')}`); }

// ── Offer admin ──────────────────────────────────────────────────────────
{ const w = world({ programs: [] });
  const bad = await w.programsFn({ action: 'save', restaurant_id: 'r1', program: { name: 'Shakes', type: 'item_stamp', stamps_required: 5, reward_type: 'free_item' } });
  check('offer with no earning items refused', bad.status === 400, bad.error);
  const ok = await w.programsFn({ action: 'save', restaurant_id: 'r1', program: { name: 'Shakes', type: 'item_stamp', stamps_required: 5, reward_type: 'free_item', qualifying_categories: ['Shakes'], restaurant_id: 'r9' } });
  check('offer saved for THIS restaurant whatever the body says', ok.success && w.db.LoyaltyProgram[0]?.restaurant_id === 'r1');
  const other = await w.otherStaff({ action: 'list', restaurant_id: 'r1' });
  check('staff of another restaurant refused', other.status === 403); }

const good = checks.filter(Boolean).length;
LOG(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
