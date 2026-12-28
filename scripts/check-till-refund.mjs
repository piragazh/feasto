#!/usr/bin/env node
/**
 * check-till-refund.mjs - giving money back at the till (posRefund).
 *
 * Runs the REAL function against an in-memory database, and its sums over
 * thousands of random orders. Refunding an order item by item must come to
 * exactly what the customer paid: a penny over is a till that is short.
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto, createHmac } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { planRefund, refundLines, refundable } from '../src/lib/pos-refund-logic.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.crypto ||= webcrypto;
const SECRET = 'test-secret';
let handler;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? SECRET : undefined) }, serve: (h) => { handler = h; } };
const file = path.join(root, 'base44/functions/posRefund/entry.ts');
const out = path.join(os.tmpdir(), `refund-${process.pid}.mjs`);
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

// ── 1. The sums, and one copy of them ─────────────────────────────────────────
const blockOf = (p) => fs.readFileSync(path.join(root, p), 'utf8').match(/\/\/ till-refund:start([\s\S]*?)\/\/ till-refund:end/)?.[1];
ck('the server works a refund out exactly as the till shows it', blockOf('src/lib/pos-refund-logic.js') === blockOf('base44/functions/posRefund/entry.ts'));
let seed = 11;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
let bad = 0;
for (let n = 0; n < 40000; n++) {
    const whole = n % 2 === 1;
    const items = Array.from({ length: 1 + rnd(5) }, (_, i) => ({ name: `i${i}`, price: whole ? rnd(900) : rnd(2500) / 100, quantity: 1 + rnd(4) }));
    const subtotal = Math.round(items.reduce((s, i) => s + i.price * i.quantity, 0) * 100) / 100;
    const discount = rnd(2) ? 0 : whole ? rnd(Math.floor(subtotal) + 1) : rnd(Math.round(subtotal * 100) + 1) / 100;
    const total = Math.round((subtotal - discount) * 100) / 100; const tip = rnd(3) ? 0 : whole ? rnd(50) : rnd(300) / 100;
    const all = Math.round((total + tip) * 100); const card = [0, all, rnd(all + 1)][rnd(3)];
    let o = { order_source: 'pos', status: 'confirmed', payment_status: 'payment_confirmed', items, subtotal, discount, total, tip_amount: tip, cash_amount: (all - card) / 100, card_amount: card / 100 };
    if (!(total > 0)) continue;
    // One item at a time, in any order, until nothing is left.
    let sum = { amount: 0, tip: 0, cash: 0, card: 0 }, fine = true;
    for (let guard = 0; guard < 40 && refundable(o).ok; guard++) {
        const lines = refundLines(o, whole).filter((l) => l.left > 0);
        const l = lines.find((x) => x.amountFor(1) > 0 && rnd(2)) || lines.find((x) => x.amountFor(1) > 0) || null;
        const p = planRefund(o, l ? { items: [{ line: l.line, quantity: 1 }], prefer: ['cash', 'card', undefined][rnd(3)] } : { full: true }, whole);
        if (p.error || (whole && l && p.amount % 1)) { fine = false; break; }
        for (const k of Object.keys(sum)) sum[k] = Math.round((sum[k] + p[k]) * 100) / 100;
        o = { ...o, refunds: [...(o.refunds || []), p], status: p.full ? 'refunded' : o.status };
    }
    if (!fine || sum.amount !== total || sum.tip !== tip || Math.round(sum.cash * 100) !== all - card || Math.round(sum.card * 100) !== card) { if (!bad++) console.log('  first bad order', JSON.stringify({ o, sum, total, tip })); }
}
ck('40,000 random orders refunded one item at a time come to exactly what was paid, each way it was paid', bad === 0, `${bad} wrong`);

// ── 2. The function ───────────────────────────────────────────────────────────
let db, onUpdate;
const table = (name) => ({
    filter: async (q = {}) => structuredClone((db[name] || []).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v))),
    create: async (d) => { const r = { id: `n${db[name].length}`, ...d }; db[name].push(r); return r; },
    update: async (id, d) => { const r = db[name].find((x) => x.id === id); Object.assign(r, structuredClone(d)); onUpdate?.(name, r); return structuredClone(r); },
});
const entities = new Proxy({}, { get: (_, n) => table(n) });
let user;
globalThis.__client = { auth: { me: async () => user }, asServiceRole: { entities } };
const sign = (p) => { const b = btoa(JSON.stringify(p)); return `${b}.${createHmac('sha256', SECRET).update(b).digest('hex')}`; };
const later = () => new Date(Date.now() + 6e5).toISOString();
const session = (role, over = {}) => sign({ staff_id: `s-${role}`, staff_name: role, role, restaurant_id: 'uk', exp: later(), ...over });
const approval = (over = {}) => sign({ kind: 'override', permission: 'payment.refund', restaurant_id: 'uk', order_id: 'o1', approver_id: 's-manager', approver_name: 'Mel', exp: later(), ...over });
const reset = (over = {}, shop = {}) => {
    onUpdate = null; user = { email: 'till@x', role: 'user' };
    db = {
        Restaurant: [{ id: 'uk', name: 'PK STORE', ...shop }], RestaurantManager: [{ user_email: 'till@x', is_active: true, restaurant_ids: ['uk'] }],
        StaffMember: [{ id: 's-cashier', restaurant_id: 'uk', is_active: true }], PosAuditLog: [],
        MenuItem: [{ id: 'cola', restaurant_id: 'uk', track_stock: true, stock_quantity: 0, auto_86ed: true, is_available: false }, { id: 'chips', restaurant_id: 'uk' }],
        Order: [{ id: 'o1', restaurant_id: 'uk', order_number: 'P-004', order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_status: 'payment_confirmed', payment_method: 'cash', stock_applied: true,
            items: [{ menu_item_id: 'chips', name: 'Chips', price: 3, quantity: 2 }, { menu_item_id: 'cola', name: 'Cola', price: 1.5, quantity: 1 }], subtotal: 7.5, total: 7.5, cash_amount: 7.5, card_amount: 0, terminal: 1, created_date: '2026-12-28T10:00:00Z', ...over }],
    };
};
const print = console.log; console.warn = console.error = () => {}; console.log = (...a) => (/^\[REFUND\]/.test(a[0]) ? null : print(...a));
let n = 0;
const call = async (body = {}) => { const r = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify({ order_id: 'o1', refund_id: `offline_refund_${++n}`, reason: 'charged_by_mistake', items: [{ line: 1, quantity: 1 }], staff_session: session('manager'), terminal: 1, ...body }) })); return { status: r.status, ...(await r.json()) }; };
const o1 = () => db.Order[0];

reset(); let r = await call();
ck('one item charged by mistake: the sale carries on, less £1.50', r.success && o1().status === 'confirmed' && o1().refunds.length === 1 && o1().refunds[0].amount === 1.5 && o1().refund_amount === 1.5 && o1().total === 7.5, JSON.stringify(r));
ck('who, why, when, which till, and how it was given back', o1().refunds[0].staff_name === 'manager' && o1().refunds[0].reason === 'charged_by_mistake' && o1().refunds[0].terminal === 1 && o1().refunds[0].cash === 1.5 && o1().refunds[0].card === 0 && !!o1().refunds[0].at && o1().last_refund_at === o1().refunds[0].at && o1().till_refunded === true, JSON.stringify(o1().refunds));
ck('it is in the exceptions report', db.PosAuditLog.length === 1 && db.PosAuditLog[0].action === 'order.refund' && db.PosAuditLog[0].amount === 1.5 && /Cola/.test(db.PosAuditLog[0].detail), JSON.stringify(db.PosAuditLog));
ck('the item that never left goes back into stock, and back on sale', db.MenuItem[0].stock_quantity === 1 && db.MenuItem[0].is_available === true && o1().refunds[0].stock_returned === true);
r = await call({ full: true, items: undefined });
ck('the rest of it: the order is refunded, and the two come to the total', o1().status === 'refunded' && o1().refund_amount === 7.5 && o1().refunds[1].amount === 6 && o1().status_history.at(-1).status === 'refunded', JSON.stringify(o1().refunds));
r = await call(); ck('nothing more can be given back', r.status === 409 && r.code === 'done' && o1().refunds.length === 2, JSON.stringify(r));

reset(); r = await call({ reason: 'problem_with_food' }); ck('food that was made is not put back into stock', db.MenuItem[0].stock_quantity === 0 && !o1().refunds[0].stock_returned);
reset({ stock_applied: false }); r = await call(); ck('nor is an item whose stock was never taken', db.MenuItem[0].stock_quantity === 0 && r.success);
reset(); r = await call({ refund_id: 'offline_same_1' }); const r2 = await call({ refund_id: 'offline_same_1' });
ck('the same refund sent twice (a lost reply) is given once', r2.success && r2.duplicate && o1().refunds.length === 1 && db.PosAuditLog.length === 1 && r2.refund.cash === 1.5, JSON.stringify(r2));

reset({ payment_method: 'card', payment_status: 'paid_card', cash_amount: 0, card_amount: 7.5 }); r = await call();
ck('a card sale is given back on the card, not from the drawer', r.refund.card === 1.5 && r.refund.cash === 0, JSON.stringify(r));
reset({ order_source: 'kiosk', order_status: 'preparing' }); r = await call({ full: true, items: undefined }); ck('a kiosk order leaves the kitchen when it is refunded in full', o1().status === 'refunded' && o1().order_status === 'cancelled', JSON.stringify(o1()));

// ── Who may ──
reset(); r = await call({ staff_session: session('cashier') });
ck('a cashier needs a manager', r.status === 403 && r.requires_override === true && r.permission === 'payment.refund' && !o1().refunds && db.PosAuditLog[0].outcome === 'denied', JSON.stringify(r));
r = await call({ staff_session: session('cashier'), override: approval() });
ck("with a manager's PIN it goes through, in both names", r.success && o1().refunds[0].staff_name === 'cashier' && o1().refunds[0].authorised_by === 'Mel' && db.PosAuditLog.at(-1).outcome === 'overridden' && db.PosAuditLog.at(-1).authorised_by_name === 'Mel', JSON.stringify(r));
for (const [what, bad2] of [['for a void', approval({ permission: 'order.void' })], ['for another order', approval({ order_id: 'o9' })], ['from another shop', approval({ restaurant_id: 'lk' })], ['that has run out', approval({ exp: '2020-01-01T00:00:00Z' })], ['that was changed', `${approval()}0`]]) {
    reset(); r = await call({ staff_session: session('cashier'), override: bad2 }); ck(`an approval ${what} does not count`, r.status === 403 && !o1().refunds, JSON.stringify(r));
}
reset({}, { role_permissions: { cashier: ['order.create', 'payment.refund'] } }); r = await call({ staff_session: session('cashier') }); ck('unless the owner lets cashiers refund', r.success, JSON.stringify(r));
reset(); r = await call({ staff_session: undefined }); ck('nobody signed in: not in a shop with staff', r.status === 401 && r.code === 'SIGN_IN' && !o1().refunds, JSON.stringify(r));
reset(); r = await call({ staff_session: approval() }); ck('an approval is not a sign-in', r.status === 401 && !o1().refunds, JSON.stringify(r));
reset(); r = await call({ staff_session: session('manager', { restaurant_id: 'lk' }) }); ck("nor is another shop's sign-in", r.status === 401 && !o1().refunds, JSON.stringify(r));
reset(); db.StaffMember = []; user.full_name = 'Owner'; r = await call({ staff_session: undefined }); ck('a shop with no staff: the account holder', r.success && o1().refunds[0].staff_name === 'Owner', JSON.stringify(r));
reset(); db.RestaurantManager = []; r = await call(); ck("another shop's order can't be refunded", r.status === 403 && !o1().refunds, JSON.stringify(r));
reset(); user = null; r = await call(); ck('nor without an account', r.status === 401 && !o1().refunds);

// ── What it won't do ──
reset(); r = await call({ reason: 'because' }); ck('a reason is needed', r.status === 400 && !o1().refunds);
reset(); r = await call({ reason: 'other' }); ck('"Other" has to be explained', r.status === 400 && /note/i.test(r.error) && !o1().refunds, JSON.stringify(r));
r = await call({ reason: 'other', note: 'Rang on the wrong till' }); ck('and is kept', r.success && o1().refunds[0].note === 'Rang on the wrong till');
reset(); r = await call({ items: undefined, amount: 8 }); ck('never more than was paid', r.status === 409 && /£7\.50/.test(r.error) && !o1().refunds, JSON.stringify(r));
reset(); r = await call({ expected: 3 }); ck('the amount the cashier saw is the amount given, or nothing is', r.status === 409 && r.code === 'CHANGED' && !o1().refunds, JSON.stringify(r));
reset({ pay_on: 'collection', payment_status: 'pending_payment' }); r = await call(); ck('an unpaid order has nothing to give back', r.status === 409 && r.code === 'unpaid' && !o1().refunds, JSON.stringify(r));
reset({ order_source: 'online', payment_intent_id: 'pi_1', payment_method: 'card' }); r = await call(); ck('a card paid online goes back through Stripe, not from the till', r.status === 409 && r.code === 'online' && !o1().refunds, JSON.stringify(r));
reset(); r = await call({ refund_id: undefined }); ck('every refund has its own id', r.status === 400 && !o1().refunds);

// ── Two tills at once ──
reset(); let clash = true;
onUpdate = (name, row) => { if (name === 'Order' && clash) { clash = false; row.refunds = [{ id: 'other', amount: 3, tip: 0, cash: 3, card: 0, at: 'x', items: [{ line: 0, quantity: 1, amount: 3 }] }]; row.refund_amount = 3; } };
r = await call(); ck('two tills refunding at once: both refunds are kept', r.success && o1().refunds.length === 2 && o1().refund_amount === 4.5, JSON.stringify(o1().refunds));
reset({ country: 'LK' }, { country: 'LK' }); r = await call({ items: undefined, amount: 800 }); ck("in the shop's own money", /Rs 7\.50/.test(r.error), JSON.stringify(r));

const wrong = results.filter((x) => !x).length;
console.log(`till refunds: ${results.length - wrong}/${results.length} pass`);
process.exit(wrong ? 1 : 0);
