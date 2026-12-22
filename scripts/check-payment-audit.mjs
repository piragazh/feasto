#!/usr/bin/env node
/**
 * check-payment-audit.mjs - the 21 Dec 2026 payment audit fixes, on the REAL
 * handlers with an in-memory database and a fake Stripe:
 *   verifyAndCreateOrder, createPaymentIntent, stripeWebhook (charge.refunded,
 *   event retries), rejectOrderWithRefund, posVoidOrder, reconcileOrphanedPayments.
 */
import fs from 'node:fs';

const load = (name) => fs.readFileSync(new URL(`../base44/functions/${name}/entry.ts`, import.meta.url), 'utf8')
    .split('\n').filter((l) => !/^import /.test(l)).join('\n');
const checks = []; const ck = (l, ok, d = '') => { checks.push(!!ok); REAL[0](`  ${ok ? '✓' : '✗ WRONG'}  ${l.padEnd(70)} ${typeof d === 'string' ? d : JSON.stringify(d)}`); };
const REAL = [console.log, console.warn, console.error];
const mute = () => { console.log = console.warn = console.error = () => {}; };
const unmute = () => { [console.log, console.warn, console.error] = REAL; };
const quiet = async (fn) => { mute(); try { return await fn(); } finally { unmute(); } };

function world({ user = { email: 'admin@md', role: 'admin' } } = {}) {
    let n = 0;
    const db = {
        Restaurant: [{ id: 'r1', name: 'Tilbury Chicken', country: 'GB' }],
        MenuItem: [{ id: 'big', restaurant_id: 'r1', name: 'Bucket', price: 25, is_available: true }],
        Order: [], PaymentTransaction: [], OrderDraft: [], FailureLog: [], ReconciliationIssue: [], WebhookEventLog: [],
        Coupon: [], SystemSettings: [], Promotion: [], RestaurantManager: [], Driver: [], DashboardActivity: [], PosAuditLog: [], AiOrderSession: [], MealDeal: [],
    };
    const match = (r, q) => Object.entries(q || {}).every(([k, v]) => (v && typeof v === 'object' && '$in' in v ? v.$in.includes(r[k]) : r[k] === v));
    const ent = (name) => ({
        filter: async (q, sort, limit) => {
            let rows = (db[name] ||= []).filter((r) => match(r, q)).map((r) => structuredClone(r));
            if (sort === 'created_date') rows.sort((a, b) => a.created_date.localeCompare(b.created_date));
            if (sort === '-created_date') rows.sort((a, b) => b.created_date.localeCompare(a.created_date));
            return limit ? rows.slice(0, limit) : rows;
        },
        create: async (d) => { const r = { created_date: new Date().toISOString().replace('Z', ''), ...structuredClone(d), id: `${name}-${++n}` }; (db[name] ||= []).push(r); return structuredClone(r); },
        update: async (id, d) => { const r = db[name].find((x) => x.id === id); Object.assign(r, structuredClone(d)); return structuredClone(r); },
    });
    const entities = new Proxy({}, { get: (_, k) => ent(k) });
    const stripe = { intents: new Map(), refunds: [], created: [] };
    class FakeStripe {
        constructor() {
            this.paymentIntents = {
                retrieve: async (id) => { const p = stripe.intents.get(id); if (!p) throw Object.assign(new Error(`No such payment_intent: '${id}'`), { code: 'resource_missing' }); return structuredClone(p); },
                create: async (p) => { const pi = { id: `pi_new${stripe.created.length}`, client_secret: 'sec', status: 'requires_payment_method', ...p }; stripe.created.push(pi); return pi; },
            };
            this.refunds = { create: async (p, o) => {
                const pi = stripe.intents.get(p.payment_intent);
                if (!pi) throw new Error('No such payment_intent');
                if (pi.refunded) throw Object.assign(new Error('Charge has already been refunded.'), { code: 'charge_already_refunded' });
                pi.refunded = true; if (pi.latest_charge) pi.latest_charge.refunded = true;
                stripe.refunds.push({ ...p, key: o?.idempotencyKey }); return { id: `re_${stripe.refunds.length}` };
            } };
            this.webhooks = { constructEventAsync: async (b) => JSON.parse(b) };
            this.charges = { list: async () => ({ data: [] }) };
        }
    }
    const paid = (id, pence, extra = {}) => stripe.intents.set(id, { id, status: 'succeeded', amount: pence, amount_received: pence, currency: 'gbp', metadata: {}, latest_charge: { refunded: false }, ...extra });
    const env = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', AI_CORE_API_KEY: 'k', SCHEDULED_DIGEST_SECRET: 'sched' };
    const handlers = {};
    const invoked = [];
    const client = () => ({ auth: { me: async () => user }, asServiceRole: { entities, functions: { invoke: async (fn, body) => { invoked.push({ fn, body }); return { data: fn === 'createIdempotentOrder' ? { success: true, order_id: 'recovered', status: 'created' } : {} }; } } } });
    mute();
    for (const name of ['verifyAndCreateOrder', 'createPaymentIntent', 'stripeWebhook', 'rejectOrderWithRefund', 'posVoidOrder', 'reconcileOrphanedPayments']) {
        new Function('Deno', 'createClientFromRequest', 'Stripe', load(name))({ serve: (f) => { handlers[name] = f; }, env: { get: (k) => env[k] } }, client, FakeStripe);
    }
    unmute();
    const call = (name, body, headers = {}) => quiet(async () => {
        const r = await handlers[name](new Request('http://x', { method: 'POST', body: JSON.stringify(body), headers: { 'stripe-signature': 's', authorization: 'Bearer t', ...headers } }));
        const j = await r.json(); return { http: r.status, ...j };
    });
    return { db, stripe, paid, call, invoked };
}

const bucket = (extra = {}) => ({ restaurant_id: 'r1', order_type: 'delivery', items: [{ menu_item_id: 'big', name: 'Bucket', price: 25, quantity: 1 }], subtotal: 25, delivery_fee: 0, discount: 0, total: 25, ...extra });

// ── 1. checkout: payment must be real, price can't be chosen ───────────────
{
    const w = world();
    let r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'apple_pay' }), paymentIntentId: 'pi_madeup' });
    ck('Apple Pay with a made-up payment reference is refused', !r.success && w.db.Order.length === 0, r.code);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'card' }) });
    ck('card order with no payment reference is refused', r.code === 'PAYMENT_REFERENCE_MISSING' && w.db.Order.length === 0);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'cash' }), paymentIntentId: 'pi_madeup' });
    const cash = w.db.Order[0];
    ck('cash order with a payment reference is NOT marked paid', r.success && cash.payment_status === 'pending_payment' && !cash.payment_intent_id, cash?.payment_status);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'cash', delivery_fee: -20, total: 5 }) });
    ck('negative delivery fee is refused (was £25 for £5)', r.code === 'INVALID_AMOUNT', r.code);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'cash', small_order_surcharge: -3, total: 22 }) });
    ck('negative small-order charge is refused', r.code === 'INVALID_AMOUNT', r.code);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'cash', items: [{ menu_item_id: 'big', name: 'Bucket', price: 25, quantity: 0.2 }], subtotal: 5, total: 5 }) });
    ck('fractional quantity is refused (0.2 of a £25 bucket)', r.code === 'INVALID_QUANTITY', r.code);
    w.paid('pi_bad', 500);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'card', delivery_fee: -20, total: 5 }), paymentIntentId: 'pi_bad' });
    ck('...and a card customer who got that far is refunded', r.refunded === true && w.stripe.refunds.some((x) => x.payment_intent === 'pi_bad'));
    w.paid('pi_ok', 2500);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'card' }), paymentIntentId: 'pi_ok' });
    const card = w.db.Order.find((o) => o.payment_intent_id === 'pi_ok');
    ck('genuine card order still goes through, paid', r.success && card?.payment_status === 'payment_confirmed', card?.payment_status);
    w.paid('pi_gp', 2500);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'google_pay' }), paymentIntentId: 'pi_gp' });
    ck('genuine Google Pay order goes through (verified with Stripe)', r.success === true);
    w.paid('pi_short', 500);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'apple_pay' }), paymentIntentId: 'pi_short' });
    ck('Apple Pay paying £5 for a £25 order: refused and refunded', r.code === 'STRIPE_AMOUNT_MISMATCH' && r.refunded === true, r.code);
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'cash' }) });
    ck('genuine cash order still goes through', r.success === true);

    r = await w.call('createPaymentIntent', { amount: 5, idempotency_key: 'key-12345678', restaurant_id: 'r1', items: [{ menu_item_id: 'big', name: 'Bucket', price: 25, quantity: 1 }], subtotal: 25, delivery_fee: -20, discount: 0 });
    ck('negative delivery fee refused BEFORE the card is charged', r.code === 'INVALID_AMOUNT' && w.stripe.created.length === 0, r.code);
    r = await w.call('createPaymentIntent', { amount: 5, idempotency_key: 'key-12345679', restaurant_id: 'r1', items: [{ menu_item_id: 'big', name: 'Bucket', price: 25, quantity: 0.2 }], subtotal: 5, delivery_fee: 0, discount: 0 });
    ck('fractional quantity refused BEFORE the card is charged', r.code === 'INVALID_QUANTITY' && w.stripe.created.length === 0, r.code);
}

// ── 2. Stripe refund webhook ────────────────────────────────────────────────
{
    const w = world();
    const ev = (id, pi, pence) => ({ id, type: 'charge.refunded', data: { object: { id: `ch_${id}`, payment_intent: pi, amount_refunded: pence } } });
    w.db.Order.push({ id: 'rej', status: 'cancelled', payment_method: 'card', payment_intent_id: 'pi_rej', total: 17.4, rejection_reason: 'busy' });
    w.db.PaymentTransaction.push({ id: 'pt1', payment_intent_id: 'pi_rej', order_id: 'rej', status: 'refunded' });
    await w.call('stripeWebhook', ev('e1', 'pi_rej', 1740));
    const rej = w.db.Order.find((o) => o.id === 'rej');
    ck('REGRESSION GUARD: refund of a REJECTED order keeps it cancelled', rej.status === 'cancelled' && !rej.refund_paid_by && rej.refund_amount === 17.4, rej);
    w.db.Order.push({ id: 'del', status: 'delivered', payment_method: 'card', payment_intent_id: 'pi_del', total: 20 });
    await w.call('stripeWebhook', ev('e2', 'pi_del', 2000));
    const del = w.db.Order.find((o) => o.id === 'del');
    ck('dashboard refund of a delivered order (no payment record) is found and recorded', del.status === 'refunded' && del.refund_paid_by === 'platform' && del.refund_amount === 20, del.status);
    w.db.Order.push({ id: 'req', status: 'refund_requested', payment_method: 'card', payment_intent_id: 'pi_req', total: 9 });
    await w.call('stripeWebhook', ev('e3', 'pi_req', 900));
    ck('refund mid-way through approval is left to approveRefund', w.db.Order.find((o) => o.id === 'req').status === 'refund_requested');
    w.db.WebhookEventLog.push({ id: 'l1', stripe_event_id: 'e4', status: 'failed' });
    w.db.Order.push({ id: 'col', status: 'collected', payment_method: 'card', payment_intent_id: 'pi_col', total: 7 });
    const r = await w.call('stripeWebhook', ev('e4', 'pi_col', 700));
    ck('REGRESSION GUARD: a retry of a failed event is processed, not ignored', r.status !== 'duplicate_ignored' && w.db.Order.find((o) => o.id === 'col').status === 'refunded', r.status);
}

// ── 3. reject and void refund every Stripe payment type ─────────────────────
{
    const w = world();
    w.paid('pi_ap', 1200);
    w.db.Order.push({ id: 'ap', restaurant_id: 'r1', status: 'pending', payment_method: 'apple_pay', payment_status: 'paid_card', payment_intent_id: 'pi_ap', total: 12, kiosk_scan_to_pay: true });
    let r = await w.call('rejectOrderWithRefund', { order_id: 'ap', rejection_reason: 'sold out' });
    ck('rejected Apple Pay / Scan to Pay order is refunded', r.refunded === true && w.stripe.refunds.some((x) => x.payment_intent === 'pi_ap'), r.message);
    w.db.Order.push({ id: 'mach', restaurant_id: 'r1', status: 'pending', payment_method: 'card', payment_status: 'paid_card', payment_intent_id: 'KIOSK-ABC-1', total: 8 });
    r = await w.call('rejectOrderWithRefund', { order_id: 'mach', rejection_reason: 'x' });
    ck('card-machine payment: told to refund on the machine (no Stripe call)', r.refund_on_card_machine === true && !w.stripe.refunds.some((x) => x.payment_intent === 'KIOSK-ABC-1'), r.message);
    w.paid('pi_done', 900, { refunded: true });
    w.db.Order.push({ id: 'done', restaurant_id: 'r1', status: 'pending', payment_method: 'card', payment_status: 'payment_confirmed', payment_intent_id: 'pi_done', total: 9 });
    r = await w.call('rejectOrderWithRefund', { order_id: 'done', rejection_reason: 'x' });
    ck('already refunded by hand in Stripe: recorded as refunded, no alarm', r.refunded === true && !w.db.FailureLog.length, r.message);

    w.paid('pi_v', 1500);
    w.db.Order.push({ id: 'v', restaurant_id: 'r1', status: 'confirmed', payment_method: 'google_pay', payment_status: 'paid_card', payment_intent_id: 'pi_v', total: 15 });
    r = await w.call('posVoidOrder', { order_id: 'v', reason_code: 'item_unavailable' });
    const pt = w.db.PaymentTransaction.find((p) => p.payment_intent_id === 'pi_v');
    ck('REGRESSION GUARD: voiding a Stripe-paid order refunds it', r.refunded === true && pt?.status === 'refunded' && w.stripe.refunds.some((x) => x.payment_intent === 'pi_v'), r);
    w.db.Order.push({ id: 'vm', restaurant_id: 'r1', status: 'confirmed', payment_method: 'card', payment_status: 'paid_card', total: 6 });
    r = await w.call('posVoidOrder', { order_id: 'vm', reason_code: 'operator_error' });
    ck('voiding a till card-machine sale: refund on the machine', r.refund_on_card_machine === true && !r.refunded, r);
    w.db.Order.push({ id: 'vc', restaurant_id: 'r1', status: 'confirmed', payment_method: 'cash', payment_status: 'payment_confirmed', total: 6 });
    r = await w.call('posVoidOrder', { order_id: 'vc', reason_code: 'operator_error' });
    ck('voiding a cash sale: no refund attempted', r.success && !r.refunded && !r.refund_on_card_machine);
}

// ── 4. orphaned online card payments (OrderDraft) ───────────────────────────
{
    const w = world();
    const ago = (mins) => new Date(Date.now() - mins * 60000).toISOString().replace('Z', '');
    const draft = (id, pi, mins, extra = {}) => w.db.OrderDraft.push({ id, payment_intent_id: pi, restaurant_id: 'r1', amount: 20, status: 'pending', created_date: ago(mins), order_data: {}, ...extra });
    w.paid('pi_orphan', 2000); draft('d1', 'pi_orphan', 90);
    w.paid('pi_has', 2000); draft('d2', 'pi_has', 90); w.db.Order.push({ id: 'o2', payment_intent_id: 'pi_has', status: 'delivered' });
    w.paid('pi_young', 2000); draft('d3', 'pi_young', 5);
    w.stripe.intents.set('pi_left', { id: 'pi_left', status: 'requires_payment_method' }); draft('d4', 'pi_left', 26 * 60);
    w.paid('pi_old', 2000); draft('d5', 'pi_old', 10 * 24 * 60);
    w.paid('pi_ref', 2000, { latest_charge: { refunded: true } }); draft('d6', 'pi_ref', 90);
    w.stripe.intents.set('pi_wait', { id: 'pi_wait', status: 'requires_action' }); draft('d7', 'pi_wait', 60);
    const r = await w.call('reconcileOrphanedPayments', {}, { 'x-scheduler-secret': 'sched' });
    const st = (id) => w.db.OrderDraft.find((d) => d.id === id).status;
    ck('charged, no order after 90 min: refunded and logged', st('d1') === 'refunded' && w.stripe.refunds.some((x) => x.payment_intent === 'pi_orphan') && w.db.FailureLog.some((f) => f.payment_intent_id === 'pi_orphan'), st('d1'));
    ck('has its order: linked, never refunded', st('d2') === 'consumed' && !w.stripe.refunds.some((x) => x.payment_intent === 'pi_has'));
    ck('a 5-minute-old checkout is left alone', st('d3') === 'pending' && !w.stripe.refunds.some((x) => x.payment_intent === 'pi_young'));
    ck('never charged after a day: abandoned', st('d4') === 'abandoned');
    ck('too old to refund automatically: flagged for a person, not refunded', st('d5') === 'needs_review' && !w.stripe.refunds.some((x) => x.payment_intent === 'pi_old'));
    ck('already refunded (e.g. refused order): recorded, not refunded twice', st('d6') === 'refunded' && !w.stripe.refunds.some((x) => x.payment_intent === 'pi_ref'));
    ck('customer still authenticating after an hour: waits', st('d7') === 'pending');
    ck('job reports it', r.results?.drafts_refunded === 1 && r.results?.drafts_linked === 1, r.results);
}

// ── 5. webhook waits for the checkout before recovering (live race, 21 Dec) ──
{
    const w = world();
    const succeeded = (id) => ({ id: `evt_${id}`, type: 'payment_intent.succeeded', data: { object: { id, metadata: { idempotency_key: `key_${id}`, restaurant_id: 'r1' } } } });
    // The checkout saves its order 1.5 s after Stripe's event arrives.
    setTimeout(() => w.db.Order.push({ id: 'late', payment_intent_id: 'pi_race', idempotency_key: 'key_pi_race', status: 'pending' }), 1500);
    let r = await w.call('stripeWebhook', succeeded('pi_race'));
    ck('REGRESSION GUARD: checkout order saved during the wait - no second order', r.status === 'already_reconciled' && !w.invoked.some((x) => x.fn === 'createIdempotentOrder'), r.status);
    const t0 = Date.now();
    w.paid('pi_lost', 2500);
    r = await w.call('stripeWebhook', succeeded('pi_lost'));
    ck('browser never comes back: recovery still creates the order', r.status === 'created_from_webhook' && w.invoked.some((x) => x.fn === 'createIdempotentOrder'), r.status);
    ck('...after waiting about 12 seconds (inside Stripe\'s timeout)', Date.now() - t0 >= 11500 && Date.now() - t0 < 20000, `${Math.round((Date.now() - t0) / 1000)} s`);
}

// ── 6. a refunded payment never becomes an order (live, 22 Dec) ─────────────
{
    const w = world();
    const succeeded = (id) => ({ id: `evt_${id}`, type: 'payment_intent.succeeded', data: { object: { id, metadata: { idempotency_key: `key_${id}`, restaurant_id: 'r1' } } } });
    w.paid('pi_ref', 1703);
    w.db.OrderDraft.push({ id: 'dr', payment_intent_id: 'pi_ref', restaurant_id: 'r1', amount: 17.03, status: 'pending', order_data: {} });
    // As it happened: Stripe's event arrives, then the checkout refuses and refunds.
    const hook = w.call('stripeWebhook', succeeded('pi_ref'));
    let r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'card' }), paymentIntentId: 'pi_ref' });
    ck('wrong amount: refused and refunded', r.code === 'STRIPE_AMOUNT_MISMATCH' && r.refunded === true, r.code);
    r = await hook;
    ck('REGRESSION GUARD: refunded payment is NOT recovered as a paid order', r.status === 'refunded_not_recovered' && !w.invoked.some((x) => x.fn === 'createIdempotentOrder') && w.db.Order.length === 0, r.status);
    ck('...and its saved basket is closed', w.db.OrderDraft[0].status === 'refunded', w.db.OrderDraft[0].status);
    w.paid('pi_again', 2500, { latest_charge: { refunded: true } });
    r = await w.call('verifyAndCreateOrder', { orderData: bucket({ payment_method: 'card' }), paymentIntentId: 'pi_again' });
    ck('replaying a refunded payment creates no order, even at the right price', r.code === 'PAYMENT_ALREADY_REFUNDED' && w.db.Order.length === 0, r.code);
    r = await w.call('stripeWebhook', succeeded('pi_unknown'));
    ck('Stripe cannot be asked: event fails so Stripe retries, no order', r.http === 500 && !w.invoked.some((x) => x.fn === 'createIdempotentOrder'), r.http);
}

const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
