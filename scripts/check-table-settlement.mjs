#!/usr/bin/env node
/**
 * check-table-settlement.mjs - paying a table's bill (posSettleTable).
 *
 * Runs the REAL function against an in-memory database, and its bill maths over
 * thousands of random bills. A penny lost between orders is a drawer that never
 * balances, and a payment recorded twice is a customer charged twice.
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { cashTakenForOrder } from '../src/lib/pos-cash-logic.js';
import { revenueByTender } from '../src/lib/pos-money-logic.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.crypto ||= webcrypto;
const SECRET = 'test-secret';
let handler;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? SECRET : undefined) }, serve: (h) => { handler = h; } };
const file = path.join(root, 'base44/functions/posSettleTable/entry.ts');
const out = path.join(os.tmpdir(), `settle-${process.pid}.mjs`);
await build({
    entryPoints: [file], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
    plugins: [{ name: 'fake', setup(b) {
        b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'sdk', namespace: 'fake' }));
        b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' }));
    } }],
});
await import(pathToFileURL(out).href);
fs.rmSync(out, { force: true });

const results = [];
const ck = (name, ok, extra = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${name}${ok ? '' : `  ${extra}`}`); };

// ── 1. The maths ──────────────────────────────────────────────────────────────
const src = fs.readFileSync(file, 'utf8');
const block = src.match(/\/\/ table-settlement:start([\s\S]*?)\/\/ table-settlement:end/)[1];
const { splitBill } = new Function(`${block}\nreturn { splitBill };`)();
let seed = 7;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const sum = (a, k) => a.reduce((s, x) => s + x[k], 0);
let bad = 0;
for (let n = 0; n < 60000; n++) {
    const scale = n % 2 ? 9000 : 900000;                       // pounds, rupees
    const bills = Array.from({ length: 1 + rnd(6) }, () => rnd(scale));
    const bill = bills.reduce((s, x) => s + x, 0);
    const discount = rnd(4) ? 0 : rnd(bill + 1);
    const tip = rnd(3) ? 0 : rnd(bill - discount + 1);
    const card = [0, bill - discount + tip, rnd(bill + tip + 1)][rnd(3)];
    const rows = splitBill({ bills, discount, tip, card });
    const owed = bill - discount + tip;
    const good = sum(rows, 'discount') === discount && sum(rows, 'total') === bill - discount && sum(rows, 'tip') === tip
        && sum(rows, 'card') === Math.min(card, owed) && sum(rows, 'cash') + sum(rows, 'card') === owed
        && rows.every((r) => [r.discount, r.total, r.tip, r.card, r.cash].every((x) => Number.isInteger(x) && x >= 0) && r.cash + r.card === r.total + r.tip);
    if (!good) { if (!bad++) console.log('  first bad split', JSON.stringify({ bills, discount, tip, card, rows })); }
}
ck('60,000 random bills: every penny lands on exactly one order', bad === 0, `${bad} wrong`);

// ── 2. The function ───────────────────────────────────────────────────────────
let db, failUpdates;
const table = (name) => ({
    filter: async (q = {}) => structuredClone((db[name] || []).filter((r) => Object.entries(q).every(([k, v]) => (v && v.$in ? v.$in.includes(r[k]) : r[k] === v)))),
    create: async (d) => { const r = { id: `n${db[name].length}`, ...d }; db[name].push(r); return r; },
    update: async (id, d) => {
        if (name === 'Order' && failUpdates?.(id)) throw new Error('blip');
        const r = db[name].find((x) => x.id === id); Object.assign(r, structuredClone(d)); return r;
    },
});
const entities = new Proxy({}, { get: (_, n) => table(n) });
const UK = { id: 'uk', name: 'PK STORE', country: null }, LK = { id: 'lk', name: 'Prince Hotel', country: 'LK' };
const admin = { email: 'a@x', role: 'admin', full_name: 'Admin' }, till = { email: 'till@x', role: 'user' };
let couponSubtotal;
const reset = (user = till) => {
    failUpdates = null;
    db = {
        Restaurant: [UK, LK], RestaurantManager: [{ user_email: 'till@x', is_active: true, restaurant_ids: ['uk', 'lk'] }], PosAuditLog: [],
        Coupon: [{ id: 'c1', code: 'TEN', usage_count: 3 }, { id: 'c2', code: 'REWARD', loyalty_owner: 'phone:07123456789' }],
        Order: [
            { id: 'a', restaurant_id: 'lk', table_id: 't1', table_number: 'Table 1', order_type: 'dine_in', order_source: 'pos', status: 'preparing', payment_method: 'cash', payment_status: 'pending_payment', total: 1200, subtotal: 1200, staff_id: 's9', staff_name: 'Waiter' },
            { id: 'b', restaurant_id: 'lk', table_id: 't1', table_number: 'Table 1', order_type: 'dine_in', order_source: 'pos', status: 'ready_for_collection', payment_method: 'cash', payment_status: 'pending_payment', total: 330, subtotal: 330 },
            { id: 'q', restaurant_id: 'uk', table_id: 't2', table_number: 'Table 2', order_type: 'dine_in', order_source: 'qr', status: 'preparing', payment_method: 'pay_at_counter', payment_status: 'pending_payment', total: 12.99, subtotal: 12.99 },
            { id: 'u', restaurant_id: 'uk', table_id: 't2', table_number: 'Table 2', order_type: 'dine_in', order_source: 'pos', status: 'preparing', payment_method: 'cash', payment_status: 'pending_payment', total: 12.99, subtotal: 12.99 },
            { id: 'other', restaurant_id: 'someone-else', table_id: 't9', order_type: 'dine_in', order_source: 'pos', status: 'preparing', payment_status: 'pending_payment', total: 5 },
        ],
    };
    globalThis.__client = {
        auth: { me: async () => { if (!user) throw new Error('401'); return user; } }, asServiceRole: { entities },
        functions: { invoke: async (fn, a) => { couponSubtotal = a.subtotal; return { data: a.coupon_code === 'TEN' ? { valid: true, discount_amount: Math.round(a.subtotal * 10) / 100 } : { valid: false, error: 'Coupon code not found' } }; } },
    };
};
const call = async (body) => { const r = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, ...(await r.json()) }; };
const get = (id) => db.Order.find((o) => o.id === id);
let n = 0;
const lk = (extra = {}) => ({ restaurant_id: 'lk', table_id: 't1', order_ids: ['a', 'b'], bill_total: 1530, settlement_id: `offline_test_${++n}`, card_amount: 0, terminal: 1, ...extra });
const uk = (extra = {}) => ({ restaurant_id: 'uk', table_id: 't2', order_ids: ['u'], bill_total: 12.99, settlement_id: `offline_test_${++n}`, card_amount: 0, ...extra });
const quiet = console.error, quietW = console.warn; console.error = console.warn = () => {};

reset(); let r = await call(lk({ card_amount: 1377, discount: 153, discount_reason_code: 'manager_discretion' }));
ck('card with 10% off: saved as card, discounted, no cash in the drawer', r.success && r.paid === 1377
    && get('a').payment_method === 'card' && get('a').payment_status === 'paid_card' && get('a').status === 'delivered'
    && get('a').total + get('b').total === 1377 && get('a').discount + get('b').discount === 153
    && cashTakenForOrder(get('a')).cash + cashTakenForOrder(get('b')).cash === 0
    && revenueByTender(get('a')).card + revenueByTender(get('b')).card === 1377, JSON.stringify(r));
ck('the discount is in the exceptions report, in rupees', db.PosAuditLog.some((l) => l.action === 'discount.apply' && l.amount === 153 && /Rs 153\.00/.test(l.detail)));
ck('the waiter who served keeps the sale', get('a').staff_id === 's9');

reset(); r = await call(lk());
ck('cash: full bill in the drawer', r.success && get('a').payment_method === 'cash' && get('a').payment_status === 'payment_confirmed'
    && cashTakenForOrder(get('a')).cash === 1200 && cashTakenForOrder(get('b')).cash === 330 && get('a').terminal === 1 && !!get('a').payment_confirmed_at
    && get('a').total === 1200 && !('discount' in get('a')));

reset(); r = await call(lk({ card_amount: 700, tip_amount: 153, tip_method: 'card' }));
ck('split with a tip: only the cash part is in the drawer, tip kept beside the total', r.success && r.paid === 1683
    && cashTakenForOrder(get('a')).cash + cashTakenForOrder(get('b')).cash === 983 && get('a').tip_amount + get('b').tip_amount === 153
    && get('a').total + get('b').total === 1530 && get('a').tip_method === 'card');

reset(); r = await call(uk({ order_ids: ['u', 'q'], bill_total: 25.98, card_amount: 25.98 }));
ck("a QR order is never turned into a 'card' order (payouts would treat it as MealDrop's money)", r.success
    && get('q').payment_method === 'pay_at_counter' && get('q').payment_status === 'payment_confirmed' && get('q').card_amount === 12.99 && get('q').cash_amount === 0
    && get('u').payment_method === 'card');

reset(); get('b').table_id = 't7'; r = await call(lk());
ck('an order that was moved to another table is not paid with this one', r.status === 409 && r.code === 'BILL_CHANGED' && get('b').payment_status === 'pending_payment');
r = await call(lk({ table_id: undefined, table_ids: ['t1', 't7'] }));
ck('two tables joined together pay as one bill', r.success && r.paid === 1530 && get('a').payment_status === 'payment_confirmed' && get('b').payment_status === 'payment_confirmed', JSON.stringify(r));
reset(); get('b').table_id = 't7'; r = await call(lk({ table_id: undefined, table_ids: ['t1', 't8'] }));
ck('but only the tables named', r.status === 409 && get('a').payment_status === 'pending_payment');

reset(); const once = lk({ card_amount: 1530 }); await call(once); const logs = db.PosAuditLog.length; r = await call(once);
ck('the same payment sent twice is recorded once', r.success && r.duplicate && db.PosAuditLog.length === logs && get('a').payment_audit_trail.length === 1);
r = await call(lk());
ck('a second payment for a paid bill is refused', r.status === 409 && r.code === 'ALREADY_PAID' && get('a').payment_method === 'card');

reset(); const half = lk({ card_amount: 1000, discount: 153, discount_reason_code: 'other', tip_amount: 100, tip_method: 'cash' });
failUpdates = (id) => id === 'b'; r = await call(half);
ck('half saved is reported as half saved', r.status === 500 && r.code === 'PART_SAVED' && get('a').status === 'delivered' && get('b').status === 'ready_for_collection');
failUpdates = null; r = await call(half);
const both = [get('a'), get('b')], tot = (k) => Math.round(both.reduce((s, o) => s + (o[k] || 0), 0) * 100) / 100;
ck('sending it again finishes the bill to the penny', r.success && tot('total') === 1377 && tot('discount') === 153 && tot('tip_amount') === 100 && tot('card_amount') === 1000 && tot('cash_amount') === 477, JSON.stringify(both));

reset(); let once2 = true; failUpdates = (id) => id === 'b' && once2 && !(once2 = false); r = await call(lk());
ck('one blip while saving is retried without anyone noticing', r.success && get('b').status === 'delivered');

reset(); r = await call(lk({ bill_total: 1200 }));
ck('refused when the bill has changed, and says the new amount', r.status === 409 && r.code === 'BILL_CHANGED' && /Rs 1530\.00/.test(r.error) && get('a').status === 'preparing');
reset(); get('b').status = 'cancelled'; r = await call(lk());
ck('refused when an order on the bill was voided', r.status === 409 && get('a').status === 'preparing');
reset(); get('b').table_id = 't5'; r = await call(lk());
ck('refused when an order was moved to another table', r.status === 409 && r.code === 'BILL_CHANGED');

reset(); r = await call(uk({ discount: 2.6, discount_reason_code: 'staff_meal' }));
ck('20% of 12.99 (2.60) is within the manager limit', r.success && get('u').total === 10.39, JSON.stringify(r));
reset(); r = await call(uk({ discount: 2.62, discount_reason_code: 'staff_meal' }));
ck('more than 20% needs an admin', r.status === 403 && r.requires_admin && get('u').status === 'preparing');
reset(admin); r = await call(uk({ discount: 6, discount_reason_code: 'staff_meal' }));
ck('an admin may give more', r.success);
reset(); get('a').total = 40000; r = await call(lk({ order_ids: ['a'], bill_total: 40000, discount: 5001, discount_reason_code: 'other' }));
ck('Sri Lanka: over Rs 5,000 needs an admin', r.status === 403 && /Rs 5000/.test(r.error));
reset(); r = await call(uk({ discount: 1 }));
ck('a discount needs a reason', r.status === 400);

reset(); r = await call(lk({ coupon_code: 'ten', card_amount: 1377 }));
ck('a coupon is checked on the bill, saved and counted once', r.success && couponSubtotal === 1530 && get('a').coupon_code === 'TEN' && db.Coupon[0].usage_count === 4 && get('a').total + get('b').total === 1377);
reset(); r = await call(lk({ coupon_code: 'NOPE' }));
ck('a bad coupon is refused', r.status === 400 && get('a').status === 'preparing');
reset(); r = await call(lk({ coupon_code: 'REWARD' }));
ck("someone's loyalty reward can't be spent on a table", r.status === 400 && r.code === 'REWARD_NOT_YOURS');
reset(); r = await call(lk({ coupon_code: 'TEN', discount: 1, discount_reason_code: 'other' }));
ck('coupon and manual discount together are refused', r.status === 400);
reset(); r = await call(lk({ tip_amount: 1531 }));
ck('a tip larger than the bill is refused', r.status === 400);
for (const x of [{ card_amount: -1 }, { discount: 'abc' }, { tip_amount: -5 }, { bill_total: undefined }, { order_ids: [] }, { settlement_id: 'x' }]) {
    reset(); r = await call(lk(x)); ck(`bad input refused: ${JSON.stringify(x)}`, r.status === 400 && get('a').status === 'preparing');
}

reset(null); r = await call(lk()); ck('signed out: refused', r.status === 401);
reset({ email: 'stranger@x', role: 'user' }); r = await call(lk()); ck('someone else’s restaurant: refused', r.status === 403 && get('a').status === 'preparing');
reset(); r = await call(lk({ order_ids: ['a', 'other'], bill_total: 1205 })); ck("another restaurant's order can't be slipped in", r.status === 409 && get('other').status === 'preparing' && get('a').status === 'preparing');

const enc = new TextEncoder();
const token = async (p) => {
    const b = btoa(JSON.stringify(p));
    const k = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return `${b}.${Buffer.from(await crypto.subtle.sign('HMAC', k, enc.encode(b))).toString('hex')}`;
};
reset(); await call(lk({ staff_session: await token({ staff_id: 's1', staff_name: 'Rishan', role: 'manager', restaurant_id: 'lk' }) }));
ck('the signed-in cashier is on the payment', get('a').payment_confirmed_by === 'Rishan' && db.PosAuditLog[0].staff_id === 's1');
reset(); await call(lk({ staff_session: await token({ staff_id: 's1', staff_name: 'Rishan', role: 'manager', restaurant_id: 'uk' }), staff_name: 'Forged' }));
ck("another restaurant's staff session, or a typed name, is ignored", get('a').payment_confirmed_by === 'till@x');

// A bill paid on a till with no connection names an order by the id it was taken under.
reset(); get('b').offline_id = 'offline_b'; r = await call(lk({ order_ids: ['a', 'offline_b'] }));
ck('an order taken offline is found by its offline id, and both are paid', r.success && get('a').status === 'delivered' && get('b').status === 'delivered' && get('b').cash_amount === 330, JSON.stringify(r));
r = await call(lk({ order_ids: ['a', 'offline_b'] })); ck('... and is not paid twice', r.code === 'ALREADY_PAID');
reset(); r = await call(lk({ order_ids: ['a', 'offline_nowhere'] })); ck('an offline id the server does not have refuses the bill', r.status === 409 && r.code === 'BILL_CHANGED' && get('a').status === 'preparing');
reset(); get('b').offline_id = 'offline_b'; r = await call(lk({ order_ids: ['b', 'offline_b'], bill_total: 330 })); ck('the same order under both names is charged once', r.success && r.bill_total === 330, JSON.stringify(r));
reset(); get('other').offline_id = 'offline_o'; r = await call(lk({ order_ids: ['offline_o'], bill_total: 5 })); ck("another restaurant's offline id is not found", r.status === 409 && get('other').status === 'preparing');

// ── A phone order the customer pays for when it is handed over ───────────────
const later = (over = {}) => { reset(); db.Order.push({ id: 'ph', restaurant_id: 'uk', offline_id: 'offline_ph', order_number: 'P-004', order_type: 'collection', order_source: 'pos', pay_on: 'collection', status: 'ready_for_collection', payment_method: 'cash', payment_status: 'pending_payment', total: 20, subtotal: 20, terminal: 2, ...over }); };
const ph = (extra = {}) => ({ restaurant_id: 'uk', order_ids: ['ph'], bill_total: 20, settlement_id: `offline_test_${++n}`, card_amount: 0, terminal: 1, ...extra });
later(); r = await call(ph()); ck('paid in cash as it is collected: finished, and in the drawer of the till that took it', r.success && get('ph').status === 'collected' && get('ph').payment_status === 'payment_confirmed' && cashTakenForOrder(get('ph')).cash === 20 && get('ph').terminal === 1 && !!get('ph').payment_confirmed_at, JSON.stringify([r, get('ph')]));
ck('and the record says so, not "Table"', /P-004/.test(db.PosAuditLog[0].detail) && !/table/i.test(db.PosAuditLog[0].detail + get('ph').payment_audit_trail[0].note), JSON.stringify(db.PosAuditLog));
later(); r = await call(ph({ card_amount: 20 })); ck('by card: none of it in the drawer', get('ph').payment_method === 'card' && get('ph').payment_status === 'paid_card' && cashTakenForOrder(get('ph')).cash === 0, JSON.stringify(get('ph')));
later({ status: 'preparing' }); r = await call(ph()); ck('paid while it is still being made: paid, and still in the kitchen', r.success && get('ph').status === 'preparing' && get('ph').payment_status === 'payment_confirmed', JSON.stringify(get('ph')));
later({ pay_on: 'delivery', order_type: 'delivery', status: 'out_for_delivery' }); await call(ph()); ck('a delivery is delivered', get('ph').status === 'delivered');
later({ pay_on: 'delivery', order_type: 'delivery', status: 'out_for_delivery', driver_id: 'd1' }); await call(ph()); ck("unless a driver has it on their app: they finish it", get('ph').status === 'out_for_delivery' && get('ph').payment_status === 'payment_confirmed');
later(); r = await call(ph({ order_ids: ['offline_ph'] })); ck('by the name the till gave it with no internet', r.success && get('ph').status === 'collected', JSON.stringify(r));
later(); await call(ph()); r = await call(ph()); ck('it is paid once', r.status === 409 && r.code === 'ALREADY_PAID', JSON.stringify(r));
later({ pay_on: undefined }); r = await call(ph()); ck('any other order is not settled here', r.status === 409 && get('ph').payment_status === 'pending_payment', JSON.stringify(r));
later(); r = await call(ph({ table_id: 't2' })); ck('nor on a table', r.status === 409 && get('ph').payment_status === 'pending_payment', JSON.stringify(r));

console.error = quiet; console.warn = quietW;
const good = results.filter(Boolean).length;
console.log(`\n  table payments: ${good}/${results.length} correct`);
process.exit(good === results.length ? 0 : 1);
