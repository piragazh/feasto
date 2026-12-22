#!/usr/bin/env node
/**
 * check-order-route.mjs - the whole online order route, on the REAL functions talking to
 * each other (22 Dec 2026): checkout, Stripe webhook, lost-order recovery, refunds,
 * cancels and order edits, with an in-memory database and a fake Stripe.
 *
 * Unlike the single-function checks, functions.invoke here behaves as it does live: it
 * THROWS on any non-2xx, with the reply on err.data. Code that forgot that never ran its
 * refund path.
 *
 * The rule behind every random round: one payment ends as exactly one live order, or a full
 * refund - never both, never neither.
 */
import fs from 'node:fs';

const NAMES = ['verifyAndCreateOrder', 'createPaymentIntent', 'stripeWebhook', 'createIdempotentOrder', 'recoverPayment',
    'refundWithRetry', 'rejectOrderWithRefund', 'approveRefund', 'restaurantData', 'posUpdateOrder', 'reconcileOrphanedPayments'];
const { transformSync } = await import('esbuild');
const SRC = Object.fromEntries(NAMES.map((n) => [n, transformSync(
    fs.readFileSync(new URL(`../base44/functions/${n}/entry.ts`, import.meta.url), 'utf8').split('\n').filter((l) => !/^import /.test(l)).join('\n'),
    { loader: 'ts' }).code]));
const REAL = [console.log, console.warn, console.error];
const mute = () => { console.log = console.warn = console.error = () => {}; };
mute();
const checks = [];
const ck = (l, ok, d = '') => { checks.push(!!ok); REAL[0](`  ${ok ? '✓' : '✗ WRONG'}  ${l.padEnd(78)} ${ok ? '' : JSON.stringify(d)}`); };
// Required fields and choices are enforced as they are live: a record the platform would refuse is refused here.
const SCHEMA = (name) => { try { return JSON.parse(fs.readFileSync(new URL(`../base44/entities/${name}.jsonc`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '')); } catch { return null; } };
const RULES = Object.fromEntries(['PosAuditLog', 'DashboardActivity'].map((k) => [k, SCHEMA(k)]));
const refuse = (name, d) => { const s = RULES[name]; if (!s) return;
    for (const f of s.required || []) if (d[f] == null) throw new Error(`Error in field ${f}: Field required`);
    for (const [f, v] of Object.entries(d)) { const p = s.properties[f]; if (v == null) continue; if (!p) throw new Error(`unknown field ${f}`); if (p.enum && !p.enum.includes(v)) throw new Error(`bad ${f}`); if (typeof v !== (p.type === 'number' ? 'number' : 'string')) throw new Error(`type ${f}`); } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const MGR = { email: 'mgr@r1.test', role: 'user' }, ADMIN = { email: 'a@md', role: 'admin' };
const KEY = 'internal-key';

function world({ lag = 0, fail = () => false } = {}) {
    let n = 0, tick = 0;
    const db = { Restaurant: [{ id: 'r1', name: 'Tilbury Chicken', country: 'GB' }],
        MenuItem: [{ id: 'big', restaurant_id: 'r1', name: 'Bucket', price: 25, is_available: true }, { id: 'side', restaurant_id: 'r1', name: 'Side', price: 5, is_available: true }],
        Promotion: [{ id: 'p', restaurant_id: 'r1', is_active: true, promotion_code: 'WEB15', name: 'Web offer', promotion_type: 'percentage_off', discount_value: 15, minimum_order: 20, start_date: '2026-01-01T00:00', end_date: '2036-01-01T00:00' }],
        RestaurantManager: [{ id: 'm', user_email: MGR.email, restaurant_ids: ['r1'], is_active: true }] };
    const match = (r, q) => Object.entries(q || {}).every(([k, v]) => (v && typeof v === 'object' && '$in' in v ? v.$in.includes(r[k]) : (r[k] ?? null) === (v ?? null)));
    const io = async (op, name) => { if (lag) await pause(Math.random() * lag); if (fail(op, name)) throw new Error(`simulated ${op} ${name}`); };
    const ent = (name) => ({
        filter: async (q, sort, limit, skip) => { await io('filter', name); let rows = (db[name] ||= []).filter((r) => match(r, q)).map((r) => structuredClone(r));
            if (sort === 'created_date') rows.sort((a, b) => String(a.created_date).localeCompare(String(b.created_date))); if (sort === '-created_date') rows.sort((a, b) => String(b.created_date).localeCompare(String(a.created_date)));
            return rows.slice(skip || 0, limit ? (skip || 0) + limit : undefined); },
        create: async (d) => { await io('create', name); refuse(name, d); const r = { ...structuredClone(d), id: `${name}-${String(++n).padStart(5, '0')}`, created_date: new Date().toISOString().replace('Z', '') + String(++tick % 1000).padStart(3, '0') }; (db[name] ||= []).push(r); return structuredClone(r); },
        update: async (id, d) => { await io('update', name); const r = (db[name] || []).find((x) => x.id === id); if (!r) throw new Error('not found'); Object.assign(r, structuredClone(d)); return structuredClone(r); },
        delete: async (id) => { const i = (db[name] || []).findIndex((x) => x.id === id); if (i >= 0) db[name].splice(i, 1); },
    });
    const entities = new Proxy({}, { get: (_, k) => ent(k) });
    const intents = new Map(); const refunds = []; const S = { refundsFail: false, down: false };
    class Stripe {
        constructor() {
            this.paymentIntents = {
                retrieve: async (id) => { await pause(lag / 2); if (S.down) throw new Error('stripe down'); const p = intents.get(id); if (!p) throw new Error('No such payment_intent'); return structuredClone(p); },
                create: async (p, o) => { const id = `pi_${intents.size + 1}`; const same = [...intents.values()].find((x) => x.k === o.idempotencyKey); if (same) return same; const pi = { id, k: o.idempotencyKey, client_secret: `${id}_secret`, status: 'requires_payment_method', ...p }; intents.set(id, pi); return structuredClone(pi); },
            };
            this.refunds = { create: async (p, o) => { await pause(lag / 2); if (S.refundsFail) throw new Error('refund declined');
                const prior = o?.idempotencyKey && refunds.find((r) => r.k === o.idempotencyKey); if (prior) return prior;
                const pi = intents.get(p.payment_intent); const c = pi?.latest_charge; if (!c) throw new Error('no charge'); const left = pi.amount - c.amount_refunded;
                if (left <= 0) throw Object.assign(new Error('Charge has already been refunded.'), { code: 'charge_already_refunded' });
                const amount = p.amount ?? left; if (amount > left) throw new Error('Refund amount is greater than unrefunded amount');
                c.amount_refunded += amount; c.refunded = c.amount_refunded >= pi.amount; const r = { id: `re_${refunds.length + 1}`, k: o?.idempotencyKey, payment_intent: p.payment_intent, amount }; refunds.push(r); return r; } };
            this.webhooks = { constructEventAsync: async (b) => JSON.parse(b) };
            this.charges = { list: async () => ({ data: [] }) };
        }
    }
    const h = {}; const calls = [];
    const env = { STRIPE_SECRET_KEY: 'sk_live_' + 'x', STRIPE_WEBHOOK_SECRET: 'whsec_' + 'x', AI_CORE_API_KEY: KEY, SCHEDULED_DIGEST_SECRET: 'sched' };
    const client = (req) => ({ auth: { me: async () => { const u = req.headers.get('x-user'); if (!u) throw new Error('no user'); return JSON.parse(u); } },
        asServiceRole: { entities, functions: { invoke: async (fn, body) => { calls.push(fn); if (fail('invoke', fn)) throw new Error('Network Error'); if (!h[fn]) return { data: {} };
            const r = await h[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(body), headers: { 'stripe-signature': 's' } })); const data = await r.json();
            if (!r.ok) throw Object.assign(new Error(`Request failed with status code ${r.status}`), { data, status: r.status }); return { data, status: r.status }; } } } });
    for (const name of NAMES) new Function('Deno', 'createClientFromRequest', 'Stripe', SRC[name])({ serve: (f) => { h[name] = f; }, env: { get: (k) => env[k] } }, client, Stripe);
    const call = async (fn, body, user, headers = {}) => { const r = await h[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(body), headers: { 'stripe-signature': 's', ...(user ? { 'x-user': JSON.stringify(user), authorization: 'Bearer t' } : {}), ...headers } })); return { http: r.status, ...(await r.json()) }; };
    const charge = (id, ageMs = 0) => { const p = intents.get(id); Object.assign(p, { status: 'succeeded', amount_received: p.amount, latest_charge: { id: `ch_${id}`, created: Math.floor((Date.now() - ageMs) / 1000), amount_refunded: 0, refunded: false } }); };
    const event = (id, type = 'payment_intent.succeeded') => call('stripeWebhook', { id: `evt_${type}_${id}`, type, data: { object: type === 'charge.refunded' ? { id: `ch_${id}`, payment_intent: id, amount_refunded: intents.get(id).latest_charge.amount_refunded } : { id, metadata: intents.get(id).metadata } } });
    return { db, h, S, intents, refunds, calls, call, charge, event };
}
const basket = (x = {}) => ({ restaurant_id: 'r1', order_type: 'delivery', items: [{ menu_item_id: 'big', name: 'Bucket', price: 25, quantity: 1, customizations: {}, itemQuantities: { a: 2 } }], subtotal: 25, delivery_fee: 0, small_order_surcharge: 0, discount: 0, total: 25,
    phone: '07700900123', guest_name: 'Ann', guest_email: 'ann@x.test', delivery_address: '1 High St', notes: 'ring bell', coupon_codes: [], promotion_codes: [], ...x });
const offer = { discount: 3.75, total: 21.25, promotion_codes: ['WEB15'] };
let seq = 0;
const start = async (w, b, extra = {}) => { const key = `ps_${++seq}_abcdef0123456789`; const r = await w.call('createPaymentIntent', { ...b, amount: b.total, idempotency_key: key, restaurant_name: 'Tilbury Chicken', ...extra }); return { key, pi: r.paymentIntentId, r }; };
const send = (w, b, p) => w.call('verifyAndCreateOrder', { orderData: { ...b, restaurant_name: 'Tilbury Chicken', payment_method: 'card', marketing_opt_in: { sms: true } }, paymentIntentId: p.pi, idempotency_key: p.key });
const live = (w, pi) => (w.db.Order || []).filter((o) => o.payment_intent_id === pi && !['cancelled', 'refunded'].includes(o.status));
const back = (w, pi) => w.refunds.filter((r) => r.payment_intent === pi).reduce((s, r) => s + r.amount, 0);
const T = [];
const test = (f) => T.push(f());

// ── normal orders ───────────────────────────────────────────────────────────
test(async () => { const w = world(); const b = basket(offer); const p = await start(w, b); w.charge(p.pi); const [ev, r] = await Promise.all([w.event(p.pi), send(w, b, p)]);
    ck('card order with 15% offer: one pending, paid order; webhook adds nothing', r.success && live(w, p.pi).length === 1 && w.db.Order[0].status === 'pending' && w.db.Order[0].total === 21.25 && ev.status === 'already_reconciled' && !w.refunds.length, { r, ev });
    ck('no claims left behind', !(w.db.WebhookEventLog || []).some((x) => x.stripe_event_id.startsWith('order_claim_')), w.db.WebhookEventLog); });
test(async () => { const w = world(); const r = await w.call('verifyAndCreateOrder', { orderData: basket({ payment_method: 'cash' }), idempotency_key: 'ps_cash_1_abcdef0123456789' }); const again = await w.call('verifyAndCreateOrder', { orderData: basket({ payment_method: 'cash' }), idempotency_key: 'ps_cash_1_abcdef0123456789' });
    ck('cash order sent again with its key: same order, not a second', r.success && again.duplicate && w.db.Order.length === 1, again); });

// ── price can't be chosen ───────────────────────────────────────────────────
for (const [label, b] of [
    ['item price edited to 50p', basket({ items: [{ menu_item_id: 'big', name: 'Bucket', price: 0.5, quantity: 1 }], subtotal: 0.5, total: 0.5 })],
    ['made-up £24 discount', basket({ discount: 24, total: 1 })],
    ['15% code but 50% claimed', basket({ discount: 12.5, total: 12.5, promotion_codes: ['WEB15'] })],
    ['made-up offer code', basket({ discount: 5, total: 20, promotion_codes: ['FREE'] })],
    ['real code plus a made-up one, 50% claimed', basket({ discount: 12.5, total: 12.5, promotion_codes: ['WEB15', 'X'] })]]) {
    test(async () => { const w = world(); const p = await start(w, b); ck(`${label}: refused BEFORE the card is charged`, !p.pi && p.r.http === 409 && !w.intents.size, p.r); });
}
for (const [label, b] of [['50p price', basket({ items: [{ menu_item_id: 'big', name: 'Bucket', price: 0.5, quantity: 1 }], subtotal: 0.5, total: 0.5, coupon_codes: undefined, promotion_codes: undefined })],
    ['£24 discount', basket({ discount: 24, total: 1, coupon_codes: undefined, promotion_codes: undefined })]]) {
    test(async () => { const w = world({ fail: (op, n) => op === 'invoke' && n === 'verifyAndCreateOrder' && !w?.go }); w.go = false; const p = await start(w, b); w.go = true; w.charge(p.pi); const ev = await w.event(p.pi);
        ck(`REGRESSION GUARD: ${label} paid, page closed: no order, refunded in full`, p.pi && !(w.db.Order || []).length && back(w, p.pi) === w.intents.get(p.pi).amount, ev); });
}

// ── the page never comes back ───────────────────────────────────────────────
test(async () => { const w = world(); const b = basket(offer); const p = await start(w, b);
    await w.call('createPaymentIntent', { action: 'update_draft', payment_intent_id: p.pi, idempotency_key: p.key, details: { delivery_address: '2 New Road', total: 1, items: [], marketing_opt_in: { sms: true } } }, { email: 'ann@account.test' });
    w.charge(p.pi); const ev = await w.event(p.pi); const o = w.db.Order[0] || {};
    ck('page closed after paying: one full order, waiting for the restaurant to accept', ev.status === 'created_from_webhook' && w.db.Order.length === 1 && o.status === 'pending' && o.payment_status === 'payment_confirmed', { ev, o });
    ck('...with name, phone, email, note, extras, points, consent and a payment record', o.restaurant_name && o.customer_phone && o.customer_email === 'ann@account.test' && o.notes === 'ring bell' && o.items[0].itemQuantities.a === 2 && o.loyalty_points_earned === 21 && o.marketing_opt_in?.sms === true && w.db.PaymentTransaction.length === 1, o);
    ck('...to the address on the page when they paid; money and items untouched', o.delivery_address === '2 New Road' && o.total === 21.25 && o.items.length === 1, o); });
test(async () => { const w = world(); const p = await start(w, basket()); const r = await w.call('createPaymentIntent', { action: 'update_draft', payment_intent_id: p.pi, idempotency_key: 'someone-elses-key', details: { delivery_address: 'Thief' } });
    ck("someone else can't change a saved basket", r.updated === false && w.db.OrderDraft[0].order_data.delivery_address === '1 High St', r); });
test(async () => { const w = world(); const b = basket({ ...offer, coupon_codes: undefined, promotion_codes: undefined }); const p = await start(w, b); w.charge(p.pi); const ev = await w.event(p.pi);
    ck('older page (no offer codes saved), genuine 15% offer: still recovered', ev.status === 'created_from_webhook' && w.db.Order[0].total === 21.25, ev); });
test(async () => { const w = world(); const p = await start(w, basket()); w.charge(p.pi); w.db.MenuItem.length = 0; const ev = await w.event(p.pi);
    ck('item removed after paying: refunded, no order', ev.http === 200 && !(w.db.Order || []).length && back(w, p.pi) === 2500, ev); });
test(async () => { const w = world(); const p = await start(w, basket()); w.charge(p.pi, 9 * 3600e3); const ev = await w.event(p.pi);
    ck('Stripe event 9 hours late: refunded, no order in the night', !(w.db.Order || []).length && back(w, p.pi) === 2500 && w.db.OrderDraft[0].status === 'refunded', ev); });
test(async () => { let broken = true; const w = world({ fail: (op, n) => broken && op === 'filter' && n === 'MenuItem' }); broken = false; const p = await start(w, basket()); w.charge(p.pi); broken = true; const a = await w.event(p.pi); broken = false; const b = await w.event(p.pi);
    ck('menu unreadable during recovery: waits for the retry, then one order', a.http === 500 && b.status === 'created_from_webhook' && live(w, p.pi).length === 1 && !w.refunds.length, { a, b }); });
test(async () => { const w = world(); const b = basket(); const p = await start(w, b); w.charge(p.pi); w.S.refundsFail = true; const r = await send(w, { ...b, total: 20.9, subtotal: 25, discount: 4.1 }, p); const ev = await w.event(p.pi); w.S.refundsFail = false; const ev2 = await w.event(p.pi);
    ck('checkout refused but its refund failed: never becomes an order, refund retried until done', r.refunded === false && ev.http === 500 && ev2.http === 200 && !(w.db.Order || []).length && back(w, p.pi) === 2500, { r, ev, ev2 }); });

// ── tonight, replayed ───────────────────────────────────────────────────────
test(async () => { const w = world(); const wrong = basket({ discount: 7.5, total: 17.5, coupon_codes: undefined, promotion_codes: undefined }); const p = await start(w, wrong); w.charge(p.pi); const hook = w.event(p.pi); const r = await send(w, basket(offer), p); const ref = await w.event(p.pi, 'charge.refunded'); const ev = await hook;
    ck('22 Dec incident replayed: refunded, and no paid order appears', r.code === 'STRIPE_AMOUNT_MISMATCH' && back(w, p.pi) === 1750 && !(w.db.Order || []).length && ev.status === 'refunded_not_recovered', { r, ref, ev }); });

// ── refresh right after paying ──────────────────────────────────────────────
test(async () => { const w = world(); const b = basket(offer); const p = await start(w, b); w.charge(p.pi); const r = await w.call('recoverPayment', { paymentIntentId: p.pi, idempotencyKey: p.key, orderData: { ...b, payment_method: 'card', promotion_codes: undefined } });
    ck('page refreshed after paying with an offer: order made, not refunded', r.status === 'order_created' && live(w, p.pi).length === 1 && !w.refunds.length, r);
    w.db.Order[0].status = 'refunded'; const r2 = await w.call('recoverPayment', { paymentIntentId: p.pi, idempotencyKey: p.key, orderData: { ...b, payment_method: 'card' } });
    ck("a refunded order isn't announced as confirmed on the next visit", r2.status === 'already_refunded', r2); });

// ── refunds and cancels ─────────────────────────────────────────────────────
const paidOrder = async (w, status = 'delivered', b = basket()) => { const p = await start(w, b); w.charge(p.pi); await send(w, b, p); const o = w.db.Order.find((x) => x.payment_intent_id === p.pi); o.status = status; return { ...p, o }; };
const write = (w, id, data, user = MGR) => w.call('restaurantData', { action: 'write', entity: 'Order', op: 'update', id, data }, user);
test(async () => { const w = world(); const { o, pi } = await paidOrder(w); const r = await write(w, o.id, { status: 'refunded', refund_amount: 25, refund_reason: 'cold', refunded_items: o.items }); await w.event(pi, 'charge.refunded'); const f = w.db.Order[0];
    ck('REGRESSION GUARD: Issue Refund really returns the money', r.http === 200 && back(w, pi) === 2500 && f.status === 'refunded' && f.refund_paid_by === 'restaurant' && f.refund_reason === 'cold', { r, f });
    const u = await write(w, o.id, { status: 'delivered', refund_amount: null }); ck("...and can't be undone once the money is back", u.http === 409 && w.db.Order[0].status === 'refunded', u); });
test(async () => { const w = world(); const { o, pi } = await paidOrder(w); const r = await write(w, o.id, { status: 'refunded', refund_amount: 5 }); ck('part refund: £5 of £25 goes back', r.http === 200 && back(w, pi) === 500 && w.db.Order[0].refund_amount === 5, r); });
test(async () => { const w = world(); const { o, pi } = await paidOrder(w, 'delivered', basket(offer)); await write(w, o.id, { status: 'refunded', refund_amount: 25 }); ck('older screen asks for more than was paid: capped at £21.25', back(w, pi) === 2125 && w.db.Order[0].refund_amount === 21.25, w.db.Order[0]); });
test(async () => { const w = world(); const { o, pi } = await paidOrder(w); w.S.refundsFail = true; const r = await write(w, o.id, { status: 'refunded', refund_amount: 25 }); ck('Stripe refuses the refund: order stays delivered and staff are told', r.http === 502 && r.error && w.db.Order[0].status === 'delivered' && !back(w, pi), r); });
test(async () => { const w = world(); const { o, pi } = await paidOrder(w); const rs = await Promise.all([1, 2, 3].map(() => write(w, o.id, { status: 'refunded', refund_amount: 25 }))); ck('Issue Refund pressed three times at once: refunded once', back(w, pi) === 2500 && w.db.Order[0].status === 'refunded', rs); });
test(async () => { const w = world(); const { o, pi } = await paidOrder(w); let slow = w.h.approveRefund; w.h.approveRefund = async (q) => slow(q); const r = write(w, o.id, { status: 'refunded', refund_amount: 25 }); await pause(3); w.intents.get(pi).latest_charge.amount_refunded = 0; const ev = w.event(pi, 'charge.refunded'); await r; await ev; ck("Stripe's refund notice arriving early never charges the refund to MealDrop", w.db.Order[0].refund_paid_by === 'restaurant', w.db.Order[0]); });
for (const st of ['pending', 'preparing']) test(async () => { const w = world(); const { o, pi } = await paidOrder(w, st); const r = await write(w, o.id, { status: 'cancelled', rejection_reason: 'busy' }); ck(`REGRESSION GUARD: tablet / Modifications cancel (${st}) refunds the card`, r.http === 200 && back(w, pi) === 2500 && w.db.Order[0].status === 'cancelled', r); });
test(async () => { const w = world(); const { o, pi } = await paidOrder(w, 'preparing'); const r = await w.call('rejectOrderWithRefund', { order_id: o.id, rejection_reason: 'Cancelled by MealDrop' }, ADMIN); ck('Super Admin cancel refunds the card', r.refunded && back(w, pi) === 2500, r); });
test(async () => { const w = world(); const { o } = await paidOrder(w, 'pending'); ck('ordinary status change still works on a paid order', (await write(w, o.id, { status: 'confirmed', status_history: [] })).http === 200 && w.db.Order[0].status === 'confirmed');
    const t = await write(w, o.id, { total: 900 }); const m = await write(w, o.id, { payment_method: 'cash' }); ck("a restaurant can't change what a paid order is worth", t.http === 403 && m.http === 403 && w.db.Order[0].total === 25, { t, m });
    const e = await w.call('posUpdateOrder', { order_id: o.id, updates: { items: [{ menu_item_id: 'side', name: 'Side', price: 5, quantity: 1, customizations: {} }] } }, MGR); ck("editing a paid order can't change its total", e.code === 'PAID_TOTAL_FIXED' && w.db.Order[0].total === 25, e); });
test(async () => { const w = world(); const r = await w.call('verifyAndCreateOrder', { orderData: basket({ payment_method: 'cash' }), idempotency_key: 'ps_cash_9_abcdef0123456789' }); const c = await write(w, r.order_id, { status: 'cancelled', rejection_reason: 'x' }); const d = await write(w, r.order_id, { total: 1 });
    ck('cash order: cancel works as before; its total is protected too', c.http === 200 && w.db.Order[0].status === 'cancelled' && d.http === 403 && !w.refunds.length, { c, d }); });
test(async () => { const w = world(); (w.db.Order ||= []).push({ id: 'pos1', restaurant_id: 'r1', order_source: 'pos', payment_method: 'card', payment_status: 'pending_payment', status: 'preparing', total: 9 }, { id: 'qr1', restaurant_id: 'r1', order_source: 'qr', payment_method: 'cash', payment_status: 'pending_payment', status: 'preparing', total: 9 });
    const a = await write(w, 'pos1', { status: 'delivered', payment_status: 'payment_confirmed' }); const b = await write(w, 'qr1', { status: 'delivered', payment_status: 'payment_confirmed' }); ck('till and table orders settle exactly as before', a.http === 200 && b.http === 200, { a, b }); });
test(async () => { const w = world(); const { o } = await paidOrder(w); const r = await write(w, o.id, { status: 'refunded' }, { email: 'x@y', role: 'user' }); const d = await w.call('approveRefund', { order_id: o.id, refund: { amount: 25 }, aiCoreKey: 'wrong-key-xx', actor: 'x' }); ck("a stranger can't refund anything", r.http === 403 && d.http === 401 && !w.refunds.length, { r, d }); });
test(async () => { const w = world(); const r = await w.call('verifyAndCreateOrder', { orderData: basket({ payment_method: 'card', account_email: 'boss@x', items: [{ menu_item_id: 'big', name: 'B', price: 1, quantity: 1 }], subtotal: 1, total: 1 }), check_only: true, recovery: true }); ck("a customer can't switch on the server-only modes", !r.success && !r.valid && r.code === 'PAYMENT_REFERENCE_MISSING', r); });

// ── who refunded what ───────────────────────────────────────────────────────
const refundsLogged = (w) => (w.db.PosAuditLog || []).filter((x) => x.action.startsWith('order.refund'));
test(async () => { const w = world(); const { o } = await paidOrder(w); await write(w, o.id, { status: 'refunded', refund_amount: 5, refund_reason: 'cold' }); const [a, ...more] = refundsLogged(w);
    ck('REGRESSION GUARD: a card refund is on record once: who, how much, why, Stripe reference', !more.length && a?.staff_name === MGR.email && a.amount === 5 && a.reason === 'cold' && a.order_id === o.id && a.restaurant_id === 'r1' && /Part refund of £25\.00/.test(a.detail) && /re_1/.test(a.detail), w.db.PosAuditLog); });
test(async () => { const w = world(); const { o } = await paidOrder(w, 'refund_requested'); Object.assign(w.db.Order[0], { refund_request_type: 'full', refund_requested_amount: 25, refund_request_reason: 'missing item' }); const r = await w.call('approveRefund', { order_id: o.id }, MGR); const [a, ...more] = refundsLogged(w);
    ck("approving a customer's request is on record too", r.success && !more.length && a?.staff_name === MGR.email && a.amount === 25 && a.reason === 'missing item' && /Asked for by the customer/.test(a.detail), { r, a }); });
test(async () => { const w = world(); const r = await w.call('verifyAndCreateOrder', { orderData: basket({ payment_method: 'cash' }), idempotency_key: 'ps_cash_10_abcdef012345678' }); await write(w, r.order_id, { status: 'delivered' }); await write(w, r.order_id, { status: 'refunded', refund_amount: 25 }); await write(w, r.order_id, { status: 'delivered', refund_amount: null }); const l = refundsLogged(w);
    ck('cash refund, then undone: both on record, no card touched', l.map((x) => x.action).join() === 'order.refund,order.refund_undone' && l.every((x) => x.amount === 25 && x.staff_name === MGR.email) && !w.refunds.length, l); });
test(async () => { const w = world(); const { o } = await paidOrder(w); w.S.refundsFail = true; await write(w, o.id, { status: 'refunded', refund_amount: 25 }); ck('a refund Stripe refused is not recorded as made', !refundsLogged(w).length, w.db.PosAuditLog); });
const rejectsLogged = (w) => (w.db.PosAuditLog || []).filter((x) => x.action === 'order.reject');
test(async () => { const w = world({ lag: 20 }); const { o } = await paidOrder(w); await Promise.all([1, 2, 3].map(() => write(w, o.id, { status: 'refunded', refund_amount: 25 }))); ck('Issue Refund pressed three times: one record, not three', refundsLogged(w).length === 1, refundsLogged(w)); });
for (const [how, go] of [['tablet Reject / Modifications cancel', (w, o) => write(w, o.id, { status: 'cancelled', rejection_reason: 'busy' })], ['Live Orders Reject', (w, o) => w.call('rejectOrderWithRefund', { order_id: o.id, rejection_reason: 'busy' }, MGR)]])
    test(async () => { const w = world(); const { o, pi } = await paidOrder(w, 'pending'); await go(w, o); const [a, ...more] = rejectsLogged(w);
        ck(`${how}: on record once, with who, why and the refund`, !more.length && a?.staff_name === MGR.email && a.amount === 25 && a.reason === 'busy' && /re_1/.test(a.detail) && !refundsLogged(w).length && back(w, pi) === 2500, w.db.PosAuditLog); });
test(async () => { const w = world(); const { o } = await paidOrder(w, 'pending'); await w.call('rejectOrderWithRefund', { order_id: o.id, rejection_reason: 'Rejected via WhatsApp', aiCoreKey: KEY, actor: 'WhatsApp 447700900000' }); ck('WhatsApp Reject: recorded against that phone', rejectsLogged(w)[0]?.staff_name === 'WhatsApp 447700900000', w.db.PosAuditLog); });
test(async () => { const w = world({ lag: 20 }); const { o, pi } = await paidOrder(w, 'pending'); await Promise.all([1, 2, 3].map(() => w.call('rejectOrderWithRefund', { order_id: o.id, rejection_reason: 'busy' }, MGR))); const texts = rejectsLogged(w).map((x) => x.detail); ck('Reject pressed three times at once: refunded once, nothing recorded twice', back(w, pi) === 2500 && texts.length >= 1 && new Set(texts).size === texts.length, texts); });
test(async () => { const w = world(); const { o, pi } = await paidOrder(w, 'pending'); w.S.refundsFail = true; await w.call('rejectOrderWithRefund', { order_id: o.id, rejection_reason: 'busy' }, MGR); ck("rejected but Stripe refused: the record says the card was NOT refunded", rejectsLogged(w).length === 1 && /REFUND FAILED/.test(rejectsLogged(w)[0].detail) && !back(w, pi), w.db.PosAuditLog); });
test(async () => { const w = world(); const r = await w.call('verifyAndCreateOrder', { orderData: basket({ payment_method: 'cash' }), idempotency_key: 'ps_cash_11_abcdef012345678' }); const c = await w.call('rejectOrderWithRefund', { order_id: r.order_id, rejection_reason: 'busy' }, MGR); ck('unpaid cash order rejected: no refund and no money record', c.success && !rejectsLogged(w).length && !w.refunds.length, w.db.PosAuditLog); });
test(async () => { const w = world({ fail: (op, n) => op === 'create' && n === 'PosAuditLog' }); const { o, pi } = await paidOrder(w, 'pending'); const r = await w.call('rejectOrderWithRefund', { order_id: o.id, rejection_reason: 'busy' }, MGR); ck('record table down: the reject still refunds', r.refunded && back(w, pi) === 2500, r); });
test(async () => { const w = world({ fail: (op, n) => op === 'create' && n === 'PosAuditLog' }); const { o, pi } = await paidOrder(w); const r = await write(w, o.id, { status: 'refunded', refund_amount: 25 }); ck('record table down: the refund still goes through', r.http === 200 && back(w, pi) === 2500 && w.db.Order[0].status === 'refunded', r); });

// ── collisions ──────────────────────────────────────────────────────────────
test(async () => { const w = world({ lag: 30 }); const b = basket(); const p = await start(w, b); w.charge(p.pi); const rs = await Promise.all(Array.from({ length: 6 }, () => send(w, b, p))); ck('REGRESSION GUARD: the same paid checkout sent 6 times at once: one order, all told its id', w.db.Order.length === 1 && rs.every((r) => r.success && r.order_id === w.db.Order[0].id), rs); });
test(async () => { const w = world({ lag: 30 }); const b = basket(); const p = await start(w, b); w.charge(p.pi); const slow = send; const hook = w.event(p.pi); await pause(11900); const [r, ev] = await Promise.all([slow(w, b, p), hook]); ck('REGRESSION GUARD: slow checkout meets the webhook backup: one order', live(w, p.pi).length === 1 && w.db.Order.length === 1 && !w.refunds.length, { r, ev, n: w.db.Order.length }); });
test(async () => { const w = world(); (w.db.WebhookEventLog ||= []).push({ id: 'old', stripe_event_id: 'order_claim_pi_1', created_date: new Date(Date.now() - 200e3).toISOString().replace('Z', '') }); const b = basket(); const p = await start(w, b); w.charge(p.pi); const r = await send(w, b, p); ck('claim left by a crashed request is ignored after 90 s', r.success && w.db.Order.length === 1, r); });
test(async () => { const w = world({ fail: (op, n) => n === 'WebhookEventLog' && op === 'create' }); const b = basket(); const p = await start(w, b); w.charge(p.pi); const r = await send(w, b, p); ck('claim table down: a paying customer still gets their order', r.success && w.db.Order.length === 1, r); });

// ── random rounds ───────────────────────────────────────────────────────────
const ROUNDS = Number(process.env.ROUNDS || 60);
const bad = []; const tally = { order: 0, refund: 0 };
for (let i = 0; i < ROUNDS; i++) test(async () => {
    let shaky = false; const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const w = world({ lag: 25, fail: (op, n) => shaky && Math.random() < 0.04 && !(n === 'Order' && op === 'create') && !(op === 'delete') });
    const b = pick([basket(), basket(offer)]); const p = await start(w, b); if (!p.pi) { bad.push({ i, why: 'refused', r: p.r }); return; }
    w.charge(p.pi); shaky = true;
    const acts = []; const did = [];
    const sent = pick(['good', 'good', 'good', 'wrong', 'none']); const other = { ...basket(), items: [{ menu_item_id: 'side', name: 'Side', price: 5, quantity: 1 }], subtotal: 5, total: 5 };
    if (sent !== 'none') for (let k = 0; k < pick([1, 1, 2, 3]); k++) acts.push((async () => { await pause(Math.random() * pick([200, 2000, 13000])); did.push(sent); await send(w, sent === 'wrong' ? other : b, p); })());
    if (Math.random() < 0.3) acts.push((async () => { await pause(Math.random() * 3000); did.push('refresh'); await w.call('recoverPayment', { paymentIntentId: p.pi, idempotencyKey: p.key, orderData: { ...b, payment_method: 'card' } }); })());
    acts.push(w.event(p.pi)); if (Math.random() < 0.3) acts.push(pause(300).then(() => w.event(p.pi)));
    await Promise.allSettled(acts); shaky = false;
    for (let k = 0; k < 2; k++) await w.call('stripeWebhook', { id: `evt_retry_${k}`, type: 'payment_intent.succeeded', data: { object: { id: p.pi, metadata: w.intents.get(p.pi).metadata } } });
    const orders = live(w, p.pi).length, money = back(w, p.pi), all = w.intents.get(p.pi).amount;
    if (!((orders === 1 && money === 0) || (orders === 0 && money === all)) || w.db.Order?.length > 1) bad.push({ i, sent, did, orders, money, all, n: w.db.Order?.length });
    tally[orders ? 'order' : 'refund']++;
});
await Promise.all(T);
ck(`${ROUNDS} random rounds (delays, crashes, repeats): always one order or a full refund`, bad.length === 0, bad.slice(0, 4));
REAL[0](`     ended as an order: ${tally.order}, as a refund: ${tally.refund}`);
const good = checks.filter(Boolean).length; REAL[0](`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
