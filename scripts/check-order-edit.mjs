#!/usr/bin/env node
/**
 * check-order-edit.mjs - changing and voiding an order, through the REAL server
 * functions against an in-memory database.
 *
 * Every edit from the till's Edit window was refused with "status code 400": it
 * sent the unchanged discount, and any discount needed a reason (27 Dec 2026).
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto, createHmac } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.crypto ||= webcrypto;
const SECRET = 'test-secret';
const handlers = {};
let loading;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? SECRET : undefined) }, serve: (h) => { handlers[loading] = h; } };
for (const fn of ['posUpdateOrder', 'posVoidOrder', 'posValidateCoupon']) {
    loading = fn;
    const out = path.join(os.tmpdir(), `${fn}-${process.pid}.mjs`);
    await build({
        entryPoints: [path.join(root, `base44/functions/${fn}/entry.ts`)], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
        plugins: [{ name: 'fake', setup(b) {
            b.onResolve({ filter: /^npm:/ }, () => ({ path: 'sdk', namespace: 'fake' }));
            b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client; export default class {}' }));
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
    const body = Buffer.from(JSON.stringify({ staff_id: 's1', staff_name: 'Mo', role: 'manager', restaurant_id: 'lk', exp: new Date(Date.now() + 3600e3).toISOString(), ...over })).toString('base64');
    return `${body}.${createHmac('sha256', SECRET).update(body).digest('hex')}`;
};
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const reset = (order = {}) => {
    user = { email: 'till@x', role: 'user' };
    db = {
        Restaurant: [{ id: 'lk', name: 'Krishna Bhavan', country: 'LK' }], RestaurantManager: [{ user_email: 'till@x', is_active: true, restaurant_ids: ['lk'] }],
        MenuItem: [{ id: 'd', restaurant_id: 'lk', name: 'Masala Dosai', price: 300 }, { id: 'n', restaurant_id: 'lk', name: 'Nestomalt', price: 150 }, { id: 's', restaurant_id: 'lk', name: 'Soda', price: 150 }],
        StaffMember: [{ id: 's2', restaurant_id: 'lk', full_name: 'Rishan', role: 'manager' }, { id: 'sx', restaurant_id: 'elsewhere', full_name: 'Stranger', role: 'manager' }],
        Order: [{ id: 'o', restaurant_id: 'lk', status: 'preparing', order_type: 'dine_in', payment_method: 'cash', payment_status: 'pending_payment', items: [{ menu_item_id: 'n', name: 'Nestomalt', price: 150, quantity: 1 }], subtotal: 150, discount: 0, total: 150, ...order }],
        Coupon: [{ id: 'c1', code: 'TEN', is_active: true, restaurant_id: 'lk', discount_type: 'percentage', discount_value: 10, usage_count: 4 }, { id: 'c2', code: 'BIG', is_active: true, restaurant_id: 'lk', discount_type: 'fixed', discount_value: 9000, usage_count: 0 },
            { id: 'c3', code: 'OLD', is_active: true, restaurant_id: 'lk', discount_type: 'fixed', discount_value: 20, valid_until: '2024-01-01' }, { id: 'c4', code: 'ADD', is_active: true, restaurant_id: 'lk', discount_type: 'fixed', discount_value: 20, stackable: true }, { id: 'c5', code: 'ADDTOO', is_active: true, restaurant_id: 'lk', discount_type: 'fixed', discount_value: 10, stackable: true },
            { id: 'c6', code: 'REWARD', is_active: true, restaurant_id: 'lk', discount_type: 'fixed', discount_value: 20, loyalty_owner: 'phone:+94771234567' }, { id: 'c7', code: 'FREEBIE', is_active: true, restaurant_id: 'lk', discount_type: 'free_item' }],
        PosAuditLog: [], DashboardActivity: [],
    };
    const entities = new Proxy({}, { get: (_, n) => table(n) });
    const functions = { invoke: async (fn, body) => { const { http, ...data } = await run(fn, body); if (http >= 400) { const e = new Error(`Request failed with status code ${http}`); e.data = data; throw e; } return { data }; } };
    globalThis.__client = { auth: { me: async () => user }, entities, asServiceRole: { entities, functions }, functions };
};
const run = async (fn, body) => { const r = await handlers[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { http: r.status, ...(await r.json()) }; };
const edit = (updates, extra = {}) => run('posUpdateOrder', { order_id: 'o', updates, ...extra });
const o = () => db.Order[0];
const nesto = { menu_item_id: 'n', name: 'Nestomalt', price: 150, quantity: 1 }, dosai = { menu_item_id: 'd', name: 'Masala Dosai', price: 300, quantity: 1 };
const quiet = [console.log, console.warn, console.error]; if (!process.argv.includes('-v')) console.warn = console.error = () => {};
const say = console.log; console.log = (...a) => { if (!/AUDIT/.test(String(a[0]))) say(...a); };

// ── Editing ──────────────────────────────────────────────────────────────────
reset(); let r = await edit({ items: [nesto, dosai], discount: 0 });
ck('REGRESSION GUARD: adding an item works on a till that still sends the unchanged discount', r.order?.total === 450 && o().items.length === 2, JSON.stringify(r));
reset(); r = await edit({ items: [nesto, dosai] });
ck('and on one that does not send it', r.order?.total === 450 && o().subtotal === 450);
reset({ discount: 50, total: 100 }); r = await edit({ items: [nesto, dosai], discount: 50 });
ck('a discount already given stays, with no new reason and no new log entry', r.order?.total === 400 && o().discount === 50 && !db.DashboardActivity.length, JSON.stringify(r));
reset(); r = await edit({ items: [nesto], discount: 20 });
ck('a new discount still needs a reason', r.http === 400 && /reason/.test(r.error) && o().total === 150);
reset({ discount: 50, total: 100 }); r = await edit({ discount: 0 });
ck('and so does taking one off', r.http === 400 && o().discount === 50);
reset(); r = await edit({ discount: 20, discount_reason_code: 'other' });
ck('with a reason it is given and logged', r.order?.total === 130 && db.DashboardActivity.length === 1);
reset(); r = await edit({ discount: 60, discount_reason_code: 'other' });
ck("over the manager's limit is still refused", r.http === 403 && o().total === 150);
reset(); r = await edit({ items: [{ ...dosai, price: 1 }, { menu_item_id: 's', name: 'Soda', price: 380, quantity: 1, customizations: { Size: '1500ml' } }] });
ck('prices come from the menu; a size keeps its own price', r.order?.total === 680, JSON.stringify(o().items));
reset(); await edit({ items: [nesto, dosai], discount: 0 }, { staff_session: token() });
ck('the edit is logged against who made it', db.PosAuditLog[0]?.staff_name === 'Mo' && db.PosAuditLog[0].amount === 300);

// ── An order already paid for ────────────────────────────────────────────────
const paid = { payment_status: 'payment_confirmed', order_type: 'takeaway', order_source: 'pos', cash_amount: 450, card_amount: 0, items: [nesto, dosai], subtotal: 450, total: 450 };
reset(paid); r = await edit({ items: [nesto] });
ck('REGRESSION GUARD: items cannot come off a paid order - the money taken would no longer match', r.http === 409 && r.code === 'PAID_TOTAL_FIXED' && o().total === 450 && o().items.length === 2, JSON.stringify(r));
ck('and the till is told what to do instead', /already paid/.test(r.error) && /new sale.*use Refund/.test(r.error), r.error);
reset(paid); r = await edit({ items: [nesto, dosai, dosai] });
ck('nor go on', r.http === 409 && o().total === 450);
reset({ ...paid, payment_method: 'card', payment_status: 'paid_card', cash_amount: 0, card_amount: 450 }); r = await edit({ discount: 50, discount_reason_code: 'other' });
ck('nor can a discount be given after the money', r.http === 409 && o().discount === 0 && !db.DashboardActivity.length);
reset(paid); r = await edit({ items: [{ ...nesto, menu_item_id: 's', name: 'Soda' }, dosai] });
ck('a swap at the same price is fine', r.order?.total === 450 && o().items[0].name === 'Soda', JSON.stringify(r));
reset(paid); r = await edit({ cash_amount: 0, card_amount: 0, tip_amount: 99, payment_status: 'pending_payment' });
ck('how it was paid cannot be rewritten', o().cash_amount === 450 && o().payment_status === 'payment_confirmed' && !o().tip_amount);
reset(paid); r = await edit({ notes: 'extra napkins' });
ck('a note can still be added', r.http === 200 && o().notes === 'extra napkins');

// ── Timed prices ─────────────────────────────────────────────────────────────
const clock = (min) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + min * 60e3));
const happy = (on) => { db.MenuItem[0].price_windows = [on ? { start: clock(-60), end: clock(60), price: 200 } : { start: clock(-120), end: clock(-60), price: 200 }]; };
const cheap = { ...dosai, price: 200 };
reset({ items: [cheap], subtotal: 200, total: 200 }); happy(false); r = await edit({ items: [cheap, nesto] });
ck('REGRESSION GUARD: something ordered at a timed price keeps it when the order is changed', r.order?.total === 350 && o().items[0].price === 200, JSON.stringify(o().items));
reset(); happy(true); r = await edit({ items: [nesto, cheap] });
ck('something added while the timed price is on gets it', r.order?.total === 350, JSON.stringify(o().items));
reset(); happy(false); r = await edit({ items: [nesto, cheap] });
ck('and not once it has ended', r.order?.total === 450, JSON.stringify(o().items));
reset({ items: [{ ...dosai, price: 380, customizations: { Extra: ['Cheese'] } }], subtotal: 380, total: 380 }); r = await edit({ items: [{ ...dosai, price: 1, customizations: { Extra: ['Cheese'] } }] });
ck('a made-up price is still put right', o().total === 380, JSON.stringify(o().items));

// ── A coupon on an order already placed ──────────────────────────────────────
const coupon = (code, extra = {}) => edit({ coupon_codes: [code], coupon_code: code, discount: 1, discount_reason_code: 'coupon', ...extra }, { staff_session: token() });
const big = { items: [{ ...dosai, quantity: 2 }], subtotal: 600, total: 600 };
reset(big); r = await coupon('TEN');
ck('REGRESSION GUARD: a coupon can be put on a placed order (it was refused with a 400)', r.http === 200 && r.order?.total === 540 && o().discount === 60 && o().coupon_code === 'TEN' && o().coupon_codes.length === 1, JSON.stringify(r));
ck('the amount is worked out here, never taken from the till', o().discount === 60);
ck('it counts as a use, and is in the exceptions log as a coupon', db.Coupon[0].usage_count === 5 && db.PosAuditLog.some(a => a.action === 'coupon.apply' && a.amount === 60 && a.staff_name === 'Mo'), JSON.stringify(db.PosAuditLog));
reset(big); r = await coupon('BIG');
ck('never more than half the bill', r.order?.total === 300, JSON.stringify(r));
reset(big); r = await coupon('OLD');
ck('an expired one is refused, with the reason', r.http === 400 && /expired/.test(r.error) && o().total === 600);
reset(big); r = await coupon('NOPE');
ck('so is one that does not exist', r.http === 400 && /not found/i.test(r.error));
reset({ ...big, discount: 50, total: 550 }); r = await coupon('TEN');
ck('not on top of a discount given by hand', r.http === 400 && /discount/i.test(r.error) && o().total === 550);
reset({ ...big, discount: 60, total: 540, coupon_code: 'TEN', coupon_codes: ['TEN'] }); r = await edit({ coupon_codes: ['TEN', 'ADD'], coupon_code: 'TEN', discount: 80, discount_reason_code: 'coupon' });
ck('two only when both can be combined', r.http === 400 && /combined/.test(r.error) && o().total === 540, JSON.stringify(r));
reset({ ...big, discount: 20, total: 580, coupon_code: 'ADD', coupon_codes: ['ADD'] }); r = await edit({ coupon_codes: ['ADD', 'ADDTOO'], coupon_code: 'ADD', discount: 30, discount_reason_code: 'coupon' });
ck('and then they add up', r.order?.total === 570 && o().coupon_codes.join() === 'ADD,ADDTOO', JSON.stringify(r));
reset({ ...big, discount: 60, total: 540, coupon_code: 'TEN', coupon_codes: ['TEN'] }); r = await coupon('TEN');
ck('the same one twice is refused', r.http === 400 && o().discount === 60 && db.Coupon[0].usage_count === 4);
reset(big); r = await coupon('REWARD');
ck("a customer's loyalty reward is used when paying, not here", r.http === 400 && /loyalty/i.test(r.error));
reset(big); r = await coupon('FREEBIE');
ck('one that takes no money off says so', r.http === 400 && o().coupon_code === undefined, JSON.stringify(r));
reset({ ...paid, ...big }); r = await coupon('TEN');
ck('and never on an order already paid for', r.http === 409 && o().total === 600 && db.Coupon[0].usage_count === 4);
reset(big); r = await edit({ coupon_code: 'BIG', notes: 'x' });
ck('a coupon cannot be written onto an order without being checked', o().coupon_code === undefined && o().notes === 'x');

// ── Voiding ──────────────────────────────────────────────────────────────────
const kept = { offline_created: true, offline_created_at: ago(3) };
reset(kept); r = await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', offline_staff_id: 's2', voided_at: ago(2) });
ck('voided on a till with no internet: the staff member is named, and when', r.success && db.PosAuditLog[0].staff_name === 'Rishan' && /no internet/.test(db.PosAuditLog[0].detail) && Math.abs(new Date(o().status_history[0].timestamp) - new Date(ago(2))) < 5000, JSON.stringify(db.PosAuditLog));
reset(); await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', offline_staff_id: 's2', voided_at: ago(2) });
ck('a name cannot be typed in for an ordinary order', !db.PosAuditLog[0].staff_name);
reset(kept); await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', offline_staff_id: 'sx', voided_at: ago(2) });
ck("another restaurant's staff id names nobody", !db.PosAuditLog[0].staff_name);
reset(kept); await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', staff_session: token(), offline_staff_id: 's2', voided_at: ago(2) });
ck('the signed session comes first', db.PosAuditLog[0].staff_name === 'Mo');
reset(); r = await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', staff_session: token({ role: 'waiter' }) });
ck('a waiter still cannot void without a manager', r.http === 403 && o().status === 'preparing');

// ── Once part of it has been refunded ────────────────────────────────────────
const back = { ...paid, refunds: [{ id: 'r1', amount: 1, cash: 1, card: 0, tip: 0, items: [] }], refund_amount: 1 };
reset(back); r = await run('posVoidOrder', { order_id: 'o', reason_code: 'operator_error', staff_session: token({ role: 'manager' }) });
ck('it is not voided: the rest is refunded, so nothing is given back twice', r.http === 409 && /refund/i.test(r.error) && o().status === 'preparing', JSON.stringify(r));
reset(back); r = await edit({ items: [] }); ck('nor are its items changed: the refund says which they were', r.http === 409 && /refund/i.test(r.error) && o().items.length > 0, JSON.stringify(r));
reset(back); r = await edit({ notes: 'ring the bell' }); ck('a note can still be added', o().notes === 'ring the bell', JSON.stringify(r));
reset(paid); await edit({ notes: 'x', refunds: [{ id: 'mine', cash: 50 }], till_refunded: true, pay_on: 'collection' }); ck('a refund cannot be typed in with an edit', !o().refunds && !o().till_refunded && !o().pay_on, JSON.stringify(o()));

[console.log, console.warn, console.error] = quiet;
const good = results.filter(Boolean).length;
console.log(`${good}/${results.length} order edit and void checks correct`);
process.exit(good === results.length ? 0 : 1);
