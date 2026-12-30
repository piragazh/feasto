#!/usr/bin/env node
/**
 * check-offline-sale.mjs - sales kept on a till with no connection, and the
 * discount and coupon rules around them, through the REAL server functions
 * against an in-memory database.
 *
 * An offline sale used to come back with no tip, no card/cash split, no till and
 * no staff name, dated when it synced: the drawer, the tips and the day were wrong.
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto, createHmac } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { cashTakenForOrder } from '../src/lib/pos-cash-logic.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.crypto ||= webcrypto;
const SECRET = 'test-secret';
const handlers = {};
let loading;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? SECRET : undefined) }, serve: (h) => { handlers[loading] = h; } };
for (const fn of ['syncOfflineOrder', 'posCreateOrder', 'posValidateCoupon', 'posApplyDiscount', 'posCashSession', 'posSettleTable', 'detectReconciliationIssues', 'confirmKioskPayment']) {
    loading = fn;
    const out = path.join(os.tmpdir(), `${fn}-${process.pid}.mjs`);
    await build({
        entryPoints: [path.join(root, `base44/functions/${fn}/entry.ts`)], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
        plugins: [{ name: 'fake', setup(b) {
            b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'sdk', namespace: 'fake' }));
            b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' }));
        } }],
    });
    await import(pathToFileURL(out).href);
    fs.rmSync(out, { force: true });
}
const results = [];
const ck = (name, ok, extra = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${name}${ok ? '' : `  ${extra}`}`); };

let db, user;
const fits = (v, q) => (q && typeof q === 'object' && !Array.isArray(q)
    ? Object.entries(q).every(([op, x]) => (op === '$in' ? x.includes(v) : op === '$nin' ? !x.includes(v) : op === '$ne' ? (v ?? null) !== x : op === '$all' ? x.every(e => (v || []).includes(e)) : op === '$gte' ? v >= x : true))
    : (v ?? null) === (q ?? null));
const table = (name) => ({
    filter: async (q = {}, sort, limit) => structuredClone((db[name] ||= []).filter((r) => Object.entries(q).every(([k, v]) => fits(r[k], v))).slice(0, limit || 5000)),
    create: async (d) => { const r = JSON.parse(JSON.stringify({ id: `n${(db[name] ||= []).length + 1}`, created_date: new Date().toISOString(), ...d })); db[name].push(r); return structuredClone(r); },
    update: async (id, d) => { const r = db[name].find((x) => x.id === id); Object.assign(r, structuredClone(d)); return structuredClone(r); },
});
const token = (over = {}) => {
    const body = Buffer.from(JSON.stringify({ staff_id: 's1', staff_name: 'Kala', role: 'cashier', restaurant_id: 'lk', exp: new Date(Date.now() + 3600e3).toISOString(), ...over })).toString('base64');
    return `${body}.${createHmac('sha256', SECRET).update(body).digest('hex')}`;
};
const till = { email: 'till@x', role: 'user' };
const reset = () => {
    user = till;
    db = {
        Restaurant: [{ id: 'uk', name: 'PK STORE', country: null }, { id: 'lk', name: 'Prince Hotel', country: 'LK', timezone: 'UTC' }],
        RestaurantManager: [{ user_email: 'till@x', is_active: true, restaurant_ids: ['uk', 'lk'] }],
        MenuItem: [
            { id: 'd', restaurant_id: 'lk', name: 'Masala Dosai', price: 300, is_available: true }, { id: 'e', restaurant_id: 'lk', name: 'Egg Rotti', price: 251, is_available: true },
            { id: 'p', restaurant_id: 'uk', name: 'Pizza', price: 12.99, is_available: true }, { id: 'b', restaurant_id: 'uk', name: 'Breakfast', price: 5, is_available: true, availability_windows: [{ start: '07:00', end: '11:30' }] },
        ],
        StaffMember: [{ id: 's2', restaurant_id: 'lk', full_name: 'Ravi', role: 'cashier' }, { id: 'sx', restaurant_id: 'elsewhere', full_name: 'Stranger', role: 'manager' }],
        Coupon: [
            { id: 'c1', code: 'TEN', is_active: true, discount_type: 'percentage', discount_value: 10, usage_count: 0 },
            { id: 'c2', code: 'BIG', is_active: true, discount_type: 'fixed', discount_value: 1000, usage_count: 0 },
            { id: 'c3', code: 'MIN', is_active: true, discount_type: 'percentage', discount_value: 10, minimum_order: 5000 },
        ],
        Order: [], PosAuditLog: [], CashSession: [], DashboardActivity: [], ReconciliationIssue: [], PaymentTransaction: [],
    };
    const entities = new Proxy({}, { get: (_, n) => table(n) });
    globalThis.__client = { auth: { me: async () => user }, entities, asServiceRole: { entities },
        functions: { invoke: async (fn, a) => ({ data: await call(fn, a) }) } };
};
const call = async (fn, body) => { const r = await handlers[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { http: r.status, ...(await r.json()) }; };
const quiet = [console.log, console.warn, console.error]; const hush = () => { console.log = console.warn = console.error = () => {}; }; const loud = () => { [console.log, console.warn, console.error] = quiet; };
const run = async (fn, body) => { hush(); try { return await call(fn, body); } finally { loud(); } };
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const line = (id, name, price, quantity = 1, more = {}) => ({ menu_item_id: id, name, price, quantity, customizations: {}, ...more });
const sale = (over = {}) => ({ restaurant_id: 'lk', offline_id: `offline_${Math.random()}`, items: [line('d', 'Masala Dosai', 300, 4)], subtotal: 1200, discount: 0, total: 1200, payment_method: 'cash', card_amount: 0, order_type: 'takeaway', terminal: 2, created_at: ago(20), ...over });

// ── A sale taken yesterday, split, with a tip ────────────────────────────────
reset();
let r = await run('syncOfflineOrder', sale({ tip_amount: 120, tip_method: 'cash', card_amount: 1000, staff_session: token({ exp: ago(12) }), items: [line('d', 'Masala Dosai', 300, 4, { specialInstructions: 'no chilli' })] }));
let o = r.order || {};
ck('the tip is kept, beside the total', o.tip_amount === 120 && o.tip_method === 'cash' && o.total === 1200, JSON.stringify(o));
ck('the card part is not cash in the drawer', o.card_amount === 1000 && o.cash_amount === 320 && cashTakenForOrder(o).cash === 320, `${o.card_amount}/${o.cash_amount}`);
ck('the till number is kept', o.terminal === 2);
ck('the staff session counts if it was good when the sale was made', o.staff_id === 's1' && o.staff_name === 'Kala');
ck('dated when it was taken, not when it synced', Math.abs(new Date(o.offline_created_at) - (Date.now() - 20 * 3600e3)) < 5000);
ck('the line note survives', o.items[0].specialInstructions === 'no chilli');
ck('no secrets saved on the order', !('staff_session' in o) && !('offline_staff_id' in o));
ck('nothing to review', o.needs_review === false && !o.sync_validation_notes);
r = await run('syncOfflineOrder', { ...sale(), offline_id: o.offline_id });
ck('synced twice, saved once', r.isDuplicate && db.Order.length === 1);

reset(); o = (await run('syncOfflineOrder', sale({ offline_staff_id: 's2' }))).order;
ck('signed in while offline: the staff member is named and the order says so', o.staff_name === 'Ravi' && /signed in while the till was offline/.test(o.sync_validation_notes) && o.needs_review === false, JSON.stringify(o));
o = (await run('syncOfflineOrder', sale({ offline_staff_id: 'sx' }))).order;
ck("another restaurant's staff id names nobody", !o.staff_id);
o = (await run('syncOfflineOrder', sale({ staff_session: token({ exp: ago(30) }) }))).order;
ck('a session already over when the sale was made names nobody', !o.staff_id);
o = (await run('syncOfflineOrder', sale({ staff_session: `${token().split('.')[0]}.${'0'.repeat(64)}`, staff_name: 'Forged' }))).order;
ck('a forged session or name is ignored', !o.staff_id && !o.staff_name);
o = (await run('syncOfflineOrder', sale({ created_at: new Date(Date.now() + 9 * 3600e3).toISOString() }))).order;
ck('a till clock running ahead cannot date a sale in the future', new Date(o.offline_created_at) <= new Date());
o = (await run('syncOfflineOrder', sale({ payment_method: null, card_amount: undefined }))).order;
ck('no tender stays unpaid', o.payment_status === 'pending_payment' && o.cash_amount === undefined);

// ── The drawer ───────────────────────────────────────────────────────────────
reset();
db.CashSession = [{ id: 'cs', restaurant_id: 'lk', terminal: 2, status: 'open', opened_at: ago(3), opening_float: 1000, movements: [] }];
await run('syncOfflineOrder', sale({ created_at: ago(20) }));           // yesterday, synced now
await run('syncOfflineOrder', sale({ created_at: ago(1) }));            // this shift
r = await run('posCashSession', { action: 'close', restaurant_id: 'lk', terminal: 2, counted_cash: 2200 });
ck("yesterday's offline sale is not in today's drawer", r.session?.expected_cash === 2200 && r.session?.variance === 0, JSON.stringify(r.session));

// ── A table order kept on the till ───────────────────────────────────────────
reset();
const at1115 = new Date(); at1115.setUTCHours(10, 0, 0, 0); if (at1115 > new Date()) at1115.setUTCDate(at1115.getUTCDate() - 1);   // 10:00 or 11:00 in London
const tableOrder = { restaurant_id: 'uk', offline_id: 'offline_t1', items: [line('b', 'Breakfast', 5)], order_type: 'dine_in', payment_method: null, table_id: 't', table_number: 'Table 1', status: 'preparing' };
r = await run('posCreateOrder', { ...tableOrder, offline_created_at: at1115.toISOString() });
ck('breakfast ordered in time is accepted when it syncs later', r.order?.offline_created === true && r.order.payment_status === 'pending_payment' && r.order.offline_created_at === at1115.toISOString(), JSON.stringify(r));
r = await run('posCreateOrder', { ...tableOrder, offline_id: undefined, items: [line('p', 'Pizza', 12.99)], offline_created_at: ago(50) });
ck('a live order cannot claim an earlier time', r.order && !r.order.offline_created && !r.order.offline_created_at);

// The food has been served, and often paid for, by the time these arrive.
r = await run('posCreateOrder', { ...tableOrder, offline_id: 'offline_t2', items: [line('b', 'Breakfast', 4), line('zz', 'Old Special', 7)], offline_created_at: at1115.toISOString() });
ck('a price changed or an item deleted since does not strand an offline table order: kept as charged, for review', r.order?.total === 11 && r.order.needs_review === true && /Breakfast.*Old Special/.test(r.order.sync_validation_notes), JSON.stringify(r));
db.MenuItem.find((m) => m.id === 'p').is_available = false;
r = await run('posCreateOrder', { ...tableOrder, offline_id: 'offline_t3', items: [line('p', 'Pizza', 12.99)], offline_created_at: ago(1) });
ck('nor does an item sold out since', r.order?.total === 12.99 && !r.order.needs_review, JSON.stringify(r));
r = await run('posCreateOrder', { ...tableOrder, offline_id: 'offline_t4', items: [line('p', 'Pizza', 12.99)] });
ck('a live order for a sold-out item is still refused', r.http === 409 && !r.order);
r = await run('posCreateOrder', { ...tableOrder, offline_id: 'offline_t5', items: [line('b', 'Breakfast', 4)] });
ck('a live order below the menu price is still refused', r.http === 409 && !r.order);

// ── Till first (src/lib/tillFirst.js): sent at once, and by the sync if that did not work ──
reset();
const till1 = (over = {}) => { const { created_at: _c, ...live } = sale({ staff_session: token(), order_number: 'P2-007', status: 'confirmed', notes: 'x', tip_amount: 100, tip_method: 'card', card_amount: 500, ...over }); return live; };
const again = (live, at = new Date().toISOString()) => ({ ...live, offline_staff_id: 's1', created_at: at });
let live = till1();
r = await run('posCreateOrder', live); const direct = r.order;
r = await run('syncOfflineOrder', again(live));
ck('the answer was lost: the sync finds the sale already there', r.isDuplicate && r.order.id === direct.id && db.Order.length === 1);
live = till1(); r = await run('syncOfflineOrder', again(live)); const synced = r.order;
r = await run('posCreateOrder', live);
ck('and the other way round', r.isDuplicate && r.order.id === synced.id && db.Order.length === 2);
const SAME = ['restaurant_id', 'order_number', 'order_source', 'order_type', 'status', 'payment_status', 'payment_method', 'subtotal', 'discount', 'total', 'tip_amount', 'tip_method', 'cash_amount', 'card_amount', 'terminal', 'staff_id', 'staff_name', 'staff_role', 'notes', 'items'];
const differ = SAME.filter((k) => JSON.stringify(direct[k]) !== JSON.stringify(synced[k]));
ck('the same sale is the same order through either door', differ.length === 0, differ.map((k) => `${k}: ${JSON.stringify(direct[k])} / ${JSON.stringify(synced[k])}`).join('; '));
ck('neither needs a manager', !direct.needs_review && !synced.needs_review);
live = till1({ items: [line('d', 'Masala Dosai', 280, 4), line('zz', 'Old Special', 90)], total: 1210 });
r = await run('posCreateOrder', live); ck('an old price is refused on the way in, with nothing saved', r.http === 409 && r.stale_price && db.Order.length === 2, JSON.stringify(r));
r = await run('syncOfflineOrder', again(live));
ck('then kept as charged, for a manager to check', r.order?.total === 1210 && r.order.needs_review === true && /Masala Dosai: charged Rs 280.00, menu minimum Rs 300.00/.test(r.order.sync_validation_notes) && /Old Special: no longer on the menu/.test(r.order.sync_validation_notes), JSON.stringify(r));
db.MenuItem.find((m) => m.id === 'd').is_available = false;
live = till1(); r = await run('posCreateOrder', live); ck('sold out a second ago: refused on the way in', r.http === 409 && r.unavailable);
r = await run('syncOfflineOrder', again(live)); ck('the sale stands, with nothing to review: the price is right', r.order?.total === 1200 && r.order.needs_review === false, JSON.stringify(r));
ck('no till-only marks on any order', !db.Order.some((x) => ['sending_until', 'staff_session', 'offline_staff_id', 'syncAttempts'].some((k) => k in x)));

// ── 20% ──────────────────────────────────────────────────────────────────────
reset();
const counter = (over) => ({ restaurant_id: 'uk', items: [line('p', 'Pizza', 12.99)], discount: 2.6, discount_reason_code: 'staff_meal', payment_method: 'cash', card_amount: 0, order_type: 'takeaway', ...over });
r = await run('posCreateOrder', counter());
ck('20% off £12.99 (£2.60) is accepted', r.order?.total === 10.39 || Math.abs(r.order?.total - 10.39) < 1e-9, JSON.stringify(r));
r = await run('posCreateOrder', counter({ discount: 2.61 }));
ck('a penny more is refused', r.http === 403 && r.requires_admin);
r = await run('posApplyDiscount', { restaurant_id: 'lk', discount_type: 'percentage', discount_value: 20, subtotal: 1253, reason_code: 'staff_meal' });
ck('20% off Rs 1,253 is a whole Rs 251', r.allowed && r.discount_amount === 251, JSON.stringify(r));
r = await run('posCreateOrder', counter({ restaurant_id: 'lk', items: [line('e', 'Egg Rotti', 251, 3), line('d', 'Masala Dosai', 300)], discount: 211 }));
ck('... and the sale is saved with it (20% of Rs 1,053 is Rs 211)', r.order?.total === 842, JSON.stringify(r));
r = await run('posApplyDiscount', { restaurant_id: 'uk', discount_type: 'percentage', discount_value: 20, subtotal: 150, reason_code: 'staff_meal' });
ck('over £20 is refused before payment, not after the receipt has printed', r.http === 403 && r.requires_admin, JSON.stringify(r));
r = await run('posApplyDiscount', { restaurant_id: 'uk', discount_type: 'percentage', discount_value: 10, subtotal: 12.99, reason_code: 'staff_meal' });
ck('UK percentages stay to the penny', r.discount_amount === 1.3);

// ── Coupons ──────────────────────────────────────────────────────────────────
reset();
const today = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
db.Coupon.push({ id: 'c4', code: 'LASTDAY', is_active: true, discount_type: 'percentage', discount_value: 10, valid_from: today('Europe/London'), valid_until: today('Europe/London') });
r = await run('posValidateCoupon', { restaurant_id: 'uk', coupon_code: 'LASTDAY', subtotal: 12.99 });
const r2 = await run('posCreateOrder', counter({ discount: 0, coupon_code: 'LASTDAY' }));
ck('REGRESSION GUARD: a coupon works at the till all through its last day, and the sale saves', r.valid && !!r2.order, `${r.error} / ${r2.error}`);
r = await run('posValidateCoupon', { restaurant_id: 'lk', coupon_code: 'MIN', subtotal: 1200 });
ck('minimum order shown in rupees', /Rs 5000\.00/.test(r.error || ''), r.error);
r = await run('posValidateCoupon', { restaurant_id: 'lk', coupon_code: 'TEN', subtotal: 1253 });
ck('10% coupon on Rs 1,253 is Rs 125', r.discount_amount === 125);
const shown = (await run('posValidateCoupon', { restaurant_id: 'lk', coupon_code: 'BIG', subtotal: 1200 })).discount_amount;
r = await run('posCreateOrder', { restaurant_id: 'lk', items: [line('d', 'Masala Dosai', 300, 4)], coupon_code: 'BIG', payment_method: 'cash', card_amount: 0 });
ck('the till shows the discount the sale is saved with (half the bill at most)', shown === 600 && r.order?.total === 600, `${shown} / ${r.order?.total}`);

// ── A table paid offline ─────────────────────────────────────────────────────
reset();
db.Order = [{ id: 'a', restaurant_id: 'lk', table_id: 't1', table_number: 'Table 1', order_type: 'dine_in', order_source: 'pos', status: 'preparing', payment_status: 'pending_payment', total: 1200, subtotal: 1200 }];
r = await run('posSettleTable', { restaurant_id: 'lk', table_id: 't1', order_ids: ['a'], bill_total: 1200, card_amount: 0, settlement_id: 'offline_settle_1', paid_at: ago(15), offline_staff_id: 's2' });
ck('it counts when it was paid, by who took it', r.success && Math.abs(new Date(db.Order[0].payment_confirmed_at) - (Date.now() - 15 * 3600e3)) < 5000 && db.Order[0].payment_confirmed_by === 'Ravi', JSON.stringify(r));

// ── Reconciliation and kiosk text ────────────────────────────────────────────
reset(); user = { email: 'a@x', role: 'admin' };
db.Order = [
    { id: 'till', restaurant_id: 'uk', order_source: 'pos', payment_method: 'card', total: 10 },
    { id: 'counter', restaurant_id: 'uk', order_source: 'kiosk', payment_method: 'card', total: 10, payment_audit_trail: [{ action: 'payment_confirmed_at_counter' }] },
    { id: 'web', restaurant_id: 'uk', order_source: 'online', payment_method: 'card', total: 10 },
    { id: 'kiosk', restaurant_id: 'uk', order_source: 'kiosk', payment_method: 'card', total: 10 },
];
await run('detectReconciliationIssues', {});
ck('card sales on the shop machine are not listed as unpaid; online and kiosk card orders still are', db.ReconciliationIssue.map((i) => i.order_id).sort().join() === 'kiosk,web', db.ReconciliationIssue.map((i) => i.order_id).join());
db.Order = [{ id: 'k', restaurant_id: 'lk', order_source: 'kiosk', payment_method: 'pay_at_counter', payment_status: 'pending_payment', status: 'pending', total: 850, order_number: 'K-001' }];
await run('confirmKioskPayment', { order_id: 'k', tender: 'cash', terminal: 1 });
ck('the audit log says Rs for a Sri Lankan kiosk order', /Took Rs 850\.00 by cash/.test(db.PosAuditLog[0]?.detail || ''), db.PosAuditLog[0]?.detail);

// ── Order numbers: the till counts its own; the server never uses the till's ────
reset(); { const make = (over) => run('posCreateOrder', { restaurant_id: 'uk', items: [line('p', 'Pizza', 12.99)], order_type: 'dine_in', table_id: 't1', table_number: '1', payment_method: null, status: 'preparing', ...over });
  const n1 = (await make({ order_number: 'P-001' })).order?.order_number, a = (await make()).order?.order_number, n2 = (await make({ order_number: 'P-002' })).order?.order_number, b = (await make()).order?.order_number;
  ck("REGRESSION: a waiter's order never takes a number the till is about to use", new Set([n1, a, n2, b]).size === 4 && n1 === 'P-001' && n2 === 'P-002' && a === 'W-001' && b === 'W-002', JSON.stringify([n1, a, n2, b])); }

// ── A phone order to be paid when it is handed over ─────────────────────────────
for (const fn of ['posCreateOrder', 'syncOfflineOrder']) { reset(); const at = fn === 'posCreateOrder' ? 'saved' : 'synced';
  const make = async (over) => (await run(fn, { ...sale({ payment_method: 'cash', card_amount: undefined, tip_amount: undefined, order_type: 'collection', guest_name: 'Ann', phone: '0771234567', offline_id: `offline_${Math.random()}`, ...over }) })).order;
  let x = await make({ pay_on: 'collection' }); ck(`pay on collection, ${at}: owed, and nothing in the drawer`, x?.pay_on === 'collection' && x.payment_status === 'pending_payment' && x.payment_method === 'cash' && cashTakenForOrder(x).cash === 0, JSON.stringify(x));
  x = await make({ pay_on: 'delivery', order_type: 'delivery', delivery_address: '1 Main St', payment_method: 'card', card_amount: 1200, tip_amount: 50 }); ck(`pay on delivery, ${at}: whatever else was sent, no money has been taken`, x?.pay_on === 'delivery' && x.payment_status === 'pending_payment' && x.payment_method === 'cash' && !x.card_amount && !x.cash_amount && !x.tip_amount, JSON.stringify(x));
  x = await make({ pay_on: 'never' }); ck(`anything else, ${at}: an ordinary paid sale`, x?.pay_on === undefined && x.payment_status === 'payment_confirmed', JSON.stringify(x));
  x = await make({ refunds: [{ id: 'x', cash: 5 }], refund_amount: 5, till_refunded: true }); ck(`a sale is never ${at} with a refund on it`, x && !x.refunds && !x.refund_amount && !x.till_refunded, JSON.stringify(x)); }

const good = results.filter(Boolean).length;
console.log(`${good}/${results.length} offline-sale, discount and coupon checks correct`);
process.exit(good === results.length ? 0 : 1);
