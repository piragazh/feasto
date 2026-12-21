#!/usr/bin/env node
/**
 * check-kiosk-qr.mjs - kiosk "Scan to Pay", end to end, on the REAL handlers:
 * kioskQrPayment (start / status / cancel / settle), kioskCreateOrder (quote and
 * QR paths) and stripeWebhook's routing. Stripe is a fake; everything else runs
 * as written, sharing one in-memory database.
 *
 * What must hold:
 *  - no order exists until Stripe has the money; then exactly one, at the price paid
 *  - the order is built from the basket saved when the QR was shown, never a caller's
 *  - paid but the order can't be made -> refunded, never kept
 *  - cancelling never races a payment into "cancelled AND paid"
 *  - the webhook never sends a Scan to Pay payment to the online-order recovery
 */
import fs from 'node:fs';

const load = (name) => fs.readFileSync(new URL(`../base44/functions/${name}/entry.ts`, import.meta.url), 'utf8')
    .split('\n').filter((l) => !/^import /.test(l)).join('\n');
const SRC = { kioskCreateOrder: load('kioskCreateOrder'), kioskQrPayment: load('kioskQrPayment'), stripeWebhook: load('stripeWebhook') };
const KEY = 'internal-key-123';

const checks = []; const ck = (l, ok, d = '') => { checks.push(!!ok); console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${l.padEnd(66)} ${typeof d === 'string' ? d : JSON.stringify(d)}`); };

// ── an in-memory world ──────────────────────────────────────────────────────
function world({ restaurant = {}, menu, failOrderCreate = 0 } = {}) {
    let id = 0;
    const db = {
        Restaurant: [{ id: 'r1', name: 'Tilbury Chicken', is_open: true, country: 'GB', kiosk_config: { payment_qr_enabled: true, payment_counter_enabled: true }, ...restaurant }],
        MenuItem: menu || [{ id: 'm1', restaurant_id: 'r1', name: 'Wings', price: 5, pos_price: 4, is_available: true }],
        Order: [], KioskQrPayment: [], PaymentTransaction: [], FailureLog: [], WebhookEventLog: [],
    };
    const match = (r, q) => Object.entries(q || {}).every(([k, v]) => (v && typeof v === 'object' && '$in' in v ? v.$in.includes(r[k]) : r[k] === v));
    const stats = { orderCreateFails: failOrderCreate };
    const ent = (name) => ({
        filter: async (q) => (db[name] || []).filter((r) => match(r, q)).map((r) => structuredClone(r)),
        create: async (d) => {
            if (name === 'Order' && stats.orderCreateFails > 0) { stats.orderCreateFails--; throw new Error('db down'); }
            const r = { ...structuredClone(d), id: `${name}-${++id}`, created_date: new Date().toISOString().replace('Z', '') };
            (db[name] ||= []).push(r); return structuredClone(r);
        },
        update: async (rid, d) => { const r = db[name].find((x) => x.id === rid); Object.assign(r, structuredClone(d)); return structuredClone(r); },
    });
    const entities = new Proxy({}, { get: (_, n) => ent(n) });

    // Fake Stripe: sessions and payment intents the test can "pay".
    const stripe = { sessions: new Map(), intents: new Map(), expired: [], created: [] };
    class FakeStripe {
        constructor() {
            this.checkout = { sessions: {
                create: async (p, opts) => { const s = { id: `cs_${stripe.sessions.size + 1}`, url: `https://checkout.stripe.com/c/pay/cs_${stripe.sessions.size + 1}`, status: 'open', payment_status: 'unpaid', params: p, opts }; stripe.sessions.set(s.id, s); stripe.created.push(s); return s; },
                retrieve: async (sid) => structuredClone(stripe.sessions.get(sid)),
                expire: async (sid) => { const s = stripe.sessions.get(sid); if (s.status !== 'open') throw new Error('not open'); s.status = 'expired'; stripe.expired.push(sid); return s; },
            } };
            this.paymentIntents = { retrieve: async (pid) => structuredClone(stripe.intents.get(pid)) };
            this.webhooks = { constructEventAsync: async (body) => JSON.parse(body) };
        }
    }
    // The customer pays on their phone: Stripe completes the session.
    const pay = (sessionId, { amount, wallet = 'apple_pay', fee = 32, currency = 'gbp' } = {}) => {
        const s = stripe.sessions.get(sessionId);
        const pid = `pi_${s.id.slice(3)}`;
        s.status = 'complete'; s.payment_status = 'paid'; s.payment_intent = pid;
        stripe.intents.set(pid, {
            id: pid, status: 'succeeded', amount_received: amount ?? s.params.line_items[0].price_data.unit_amount, currency,
            metadata: s.params.payment_intent_data.metadata,
            latest_charge: { payment_method_details: { card: { wallet: wallet === 'card' ? null : { type: wallet } } }, balance_transaction: fee == null ? null : { fee } },
        });
        return pid;
    };

    const refunds = [];
    const invoked = [];
    const handlers = {};
    const env = { AI_CORE_API_KEY: KEY, STRIPE_SECRET_KEY: 'sk_test_abc', STRIPE_WEBHOOK_SECRET: 'whsec_x', BASE44_APP_URL: 'https://app.mealdrop.co.uk' };
    const client = () => ({
        auth: { me: async () => null },
        asServiceRole: {
            entities,
            functions: {
                invoke: async (fn, body) => {
                    invoked.push({ fn, body });
                    if (fn === 'refundWithRetry') { refunds.push(body); return { data: { success: true, refund_id: `re_${refunds.length}` } }; }
                    if (!handlers[fn]) throw Object.assign(new Error(`no ${fn}`), { status: 500, data: {} });
                    const res = await handlers[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));
                    const data = await res.json();
                    if (res.status >= 400) throw Object.assign(new Error(data.error || 'failed'), { status: res.status, data });
                    return { data };
                },
            },
        },
    });
    const log = console.log; console.log = () => {};   // the webhook logs its key check on load
    for (const name of ['kioskCreateOrder', 'kioskQrPayment', 'stripeWebhook']) {
        new Function('Deno', 'createClientFromRequest', 'Stripe', SRC[name])(
            { serve: (f) => { handlers[name] = f; }, env: { get: (k) => env[k] } }, client, FakeStripe);
    }
    console.log = log;
    const quiet = async (fn) => { const e = console.error, w = console.warn, l = console.log; console.error = console.warn = console.log = () => {}; try { return await fn(); } finally { console.error = e; console.warn = w; console.log = l; } };
    const call = (name, body) => quiet(async () => { const r = await handlers[name](new Request('http://x', { method: 'POST', body: JSON.stringify(body), headers: { 'stripe-signature': 't=1,v1=fake' } })); return { status: r.status, ...(await r.json()) }; });
    const qr = (body) => call('kioskQrPayment', { restaurantId: 'r1', ...body });
    const basket = [{ menu_item_id: 'm1', name: 'Wings', quantity: 2 }];
    const start = () => qr({ action: 'start', items: basket, orderType: 'takeaway' });
    const record = (ref) => db.KioskQrPayment.find((r) => r.ref === ref);
    return { db, stripe, pay, refunds, invoked, call, qr, start, record, stats };
}

// ── 1. quote (kioskCreateOrder quoteOnly) ───────────────────────────────────
{
    const w = world();
    const r = await w.call('kioskCreateOrder', { restaurantId: 'r1', paymentMethod: 'qr', quoteOnly: true, items: [{ menu_item_id: 'm1', quantity: 2 }] });
    ck('quote uses the till price (2 x POS 4.00 = 8.00)', r.success && r.quote?.total === 8, r.quote?.total);
    ck('quote writes nothing', w.db.Order.length === 0);
    const off = world({ restaurant: { kiosk_config: { payment_qr_enabled: false } } });
    const r2 = await off.call('kioskCreateOrder', { restaurantId: 'r1', paymentMethod: 'qr', quoteOnly: true, items: [{ menu_item_id: 'm1', quantity: 1 }] });
    ck('quote refused when Scan to Pay is off', r2.status === 400, r2.error);
    const lk = world({ restaurant: { country: 'LK' } });
    const r3 = await lk.call('kioskCreateOrder', { restaurantId: 'r1', paymentMethod: 'qr', quoteOnly: true, items: [{ menu_item_id: 'm1', quantity: 1 }] });
    ck('quote refused where there is no card provider (Sri Lanka)', r3.status === 400, r3.error);
}

// ── 2. start ────────────────────────────────────────────────────────────────
{
    const w = world();
    const s = await w.start();
    const rec = w.record(s.ref);
    const sess = w.stripe.created[0];
    ck('start returns a QR link and a random ref', s.success && /^https:\/\/checkout\.stripe\.com/.test(s.url) && /^KQR-[A-Za-z0-9]{24}$/.test(s.ref), s.ref);
    ck('no order yet - only a pending payment', w.db.Order.length === 0 && rec?.status === 'pending', rec?.status);
    ck('Stripe asked for the SERVER price in pence (800 gbp)', sess.params.line_items[0].price_data.unit_amount === 800 && sess.params.line_items[0].price_data.currency === 'gbp');
    ck('Stripe page lives >= 30 min (Stripe minimum)', sess.params.expires_at - Date.now() / 1000 >= 30 * 60);
    ck('QR shown for 5 minutes', Math.abs(Date.parse(s.qr_expires_at) - Date.now() - 5 * 60e3) < 5000);
    ck('payment carries the ref for the webhook', sess.params.payment_intent_data.metadata.source === 'kiosk_qr' && sess.params.payment_intent_data.metadata.kiosk_qr_ref === s.ref);
    ck('phone comes back to the KioskPaid page', sess.params.success_url.startsWith('https://app.mealdrop.co.uk/KioskPaid?ref='));
    ck('the basket is saved server-side', rec.cart.items.length === 1 && rec.cart.items[0].price === 4 && rec.amount === 8, rec.cart);
    const st = await w.qr({ action: 'status', ref: s.ref });
    ck('status while waiting: pending, no basket or Stripe ids leaked', st.status === 'pending' && !('cart' in st) && !('stripe_session_id' in st), Object.keys(st));
    const off = world({ restaurant: { kiosk_config: { payment_qr_enabled: false } } });
    ck('start refused when Scan to Pay is off', (await off.start()).status === 400);
    ck('unknown ref is "not found"', (await w.qr({ action: 'status', ref: 'KQR-AAAAAAAAAAAAAAAAAAAAAAAA' })).status === 404);
}

// ── 3. paid -> settle -> one order ──────────────────────────────────────────
{
    const w = world();
    const s = await w.start();
    const pid = w.pay(w.stripe.created[0].id, { wallet: 'apple_pay', fee: 32 });
    const denied = await w.qr({ action: 'settle', paymentIntentId: pid });
    ck('settle without the internal key is refused', denied.status === 403);
    const r = await w.qr({ action: 'settle', paymentIntentId: pid, internalKey: KEY });
    const o = w.db.Order[0];
    ck('settle makes the order', r.outcome === 'order_created' && w.db.Order.length === 1, r);
    ck('order: paid, Apple Pay, Stripe payment id, Scan to Pay', o.payment_status === 'paid_card' && o.payment_method === 'apple_pay' && o.payment_intent_id === pid && o.kiosk_scan_to_pay === true, o);
    ck('order total is what was paid (8.00) and fee recorded (0.32)', o.total === 8 && o.stripe_fee === 0.32, `${o.total} ${o.stripe_fee}`);
    ck('order goes to the kitchen (new, not awaiting the counter)', o.order_status === 'new' && o.order_source === 'kiosk' && /K-\d{3}/.test(o.order_number), o.order_status);
    ck('record and payment transaction say done', w.record(s.ref).status === 'order_created' && w.db.PaymentTransaction[0]?.status === 'order_created');
    const again = await w.qr({ action: 'settle', paymentIntentId: pid, internalKey: KEY });
    ck('REGRESSION GUARD: settling twice never makes a second order', again.outcome === 'order_created' && w.db.Order.length === 1);
    const st = await w.qr({ action: 'status', ref: s.ref });
    ck('kiosk sees the order (number to show and print)', st.status === 'order_created' && st.order?.order_number === o.order_number);
    ck('no refunds', w.refunds.length === 0);
}

// ── 4. the request can't change the basket ──────────────────────────────────
{
    const w = world({ menu: [
        { id: 'm1', restaurant_id: 'r1', name: 'Wings', price: 5, pos_price: 4, is_available: true },
        { id: 'm2', restaurant_id: 'r1', name: 'Platter', price: 40, is_available: true },
    ] });
    const s = await w.start();
    const pid = w.pay(w.stripe.created[0].id);
    w.record(s.ref).status = 'paid'; w.record(s.ref).stripe_payment_intent_id = pid;
    const r = await w.call('kioskCreateOrder', { restaurantId: 'r1', paymentMethod: 'qr', qrRef: s.ref, items: [{ menu_item_id: 'm2', quantity: 3 }] });
    ck('a caller\'s items are ignored: the saved basket is ordered', r.order?.items?.length === 1 && r.order.items[0].menu_item_id === 'm1' && r.order.total === 8, r.order?.items);
    const w2 = world(); const s2 = await w2.start();
    const r2 = await w2.call('kioskCreateOrder', { restaurantId: 'r1', paymentMethod: 'qr', qrRef: s2.ref });
    ck('an unpaid Scan to Pay cannot be turned into an order', r2.status === 409 && w2.db.Order.length === 0, r2.code);
}

// ── 5. paid, but the order can't be made -> refund ─────────────────────────
{
    const w = world(); const s = await w.start();
    const pid = w.pay(w.stripe.created[0].id);
    w.db.MenuItem[0].is_available = false;   // sold out while they paid
    const r = await w.qr({ action: 'settle', paymentIntentId: pid, internalKey: KEY });
    ck('item gone after payment: refunded, no order', r.outcome === 'refunded' && w.db.Order.length === 0 && w.refunds[0]?.paymentIntentId === pid, r);
    ck('kiosk is told to see staff', (await w.qr({ action: 'status', ref: s.ref })).message?.includes('refunded'));
    ck('logged for the admin', w.db.FailureLog.length === 1);

    const w2 = world(); await w2.start();
    const pid2 = w2.pay(w2.stripe.created[0].id, { amount: 700 });
    const r2 = await w2.qr({ action: 'settle', paymentIntentId: pid2, internalKey: KEY });
    ck('wrong amount received: refunded, no order', r2.outcome === 'refunded' && w2.db.Order.length === 0, r2);

    const w3 = world(); const s3 = await w3.start();
    w3.db.MenuItem[0].pos_price = 4.5;       // price changed after the QR was shown
    const pid3 = w3.pay(w3.stripe.created[0].id);
    const r3 = await w3.qr({ action: 'settle', paymentIntentId: pid3, internalKey: KEY });
    ck('menu price changed after payment: refunded, never re-priced', r3.outcome === 'refunded' && w3.db.Order.length === 0 && w3.record(s3.ref).status === 'refunded', r3);

    const w4 = world(); await w4.start();
    w4.db.Restaurant[0].is_open = false;     // closed while they paid
    const pid4 = w4.pay(w4.stripe.created[0].id);
    const r4 = await w4.qr({ action: 'settle', paymentIntentId: pid4, internalKey: KEY });
    ck('shop closed just after they paid: still gets the order', r4.outcome === 'order_created' && w4.db.Order.length === 1, r4);
}

// ── 6. a database blip is retried, not refunded ─────────────────────────────
{
    const w = world({ failOrderCreate: 1 }); const s = await w.start();
    const pid = w.pay(w.stripe.created[0].id);
    const r = await w.qr({ action: 'settle', paymentIntentId: pid, internalKey: KEY });
    ck('order save failed: "retry" (Stripe redelivers), no refund', r.status === 503 && r.outcome === 'retry' && w.refunds.length === 0, r);
    ck('the payment is handed back for the retry (not stuck locked)', w.record(s.ref).status === 'paid', w.record(s.ref).status);
    w.record(s.ref).paid_at = new Date(Date.now() - 20000).toISOString();
    const st = await w.qr({ action: 'status', ref: s.ref });
    ck('the kiosk\'s status check retries it: order made', st.status === 'order_created' && w.db.Order.length === 1, st.status);

    const w2 = world(); const s2 = await w2.start();
    const pid2 = w2.pay(w2.stripe.created[0].id);
    w2.record(s2.ref).status = 'creating_order';
    w2.record(s2.ref).lock_token = `${Date.now() - 5 * 60e3}-dead`;   // a worker died holding it
    const r2 = await w2.qr({ action: 'settle', paymentIntentId: pid2, internalKey: KEY });
    ck('a lock left by a dead worker is taken over', r2.outcome === 'order_created' && w2.db.Order.length === 1, r2);

    const w3 = world(); const s3 = await w3.start();
    const pid3 = w3.pay(w3.stripe.created[0].id);
    w3.db.PaymentTransaction.push({ id: 'pt1', payment_intent_id: pid3, status: 'refunded' });   // orphan job refunded it
    const r3 = await w3.qr({ action: 'settle', paymentIntentId: pid3, internalKey: KEY });
    ck('already refunded by the orphan job: never made afterwards', r3.outcome === 'refunded' && w3.db.Order.length === 0, r3);
    void s3;
}

// ── 7. cancel ───────────────────────────────────────────────────────────────
{
    const w = world(); const s = await w.start();
    const c = await w.qr({ action: 'cancel', ref: s.ref, reason: 'back' });
    ck('cancel expires the Stripe page and the payment', c.status === 'cancelled' && w.stripe.expired.length === 1 && w.record(s.ref).status === 'cancelled', c);
    const t = world(); const ts = await t.start();
    ck('time-out is recorded as expired', (await t.qr({ action: 'cancel', ref: ts.ref, reason: 'timeout' })).status === 'expired');

    const w2 = world(); const s2 = await w2.start();
    w2.pay(w2.stripe.created[0].id);           // paid in the same second as "pay at counter instead"
    const c2 = await w2.qr({ action: 'cancel', ref: s2.ref, reason: 'switch' });
    ck('REGRESSION GUARD: paid at the moment of cancel -> "paid", not cancelled', c2.status === 'paid' && w2.record(s2.ref).status === 'pending' && w2.stripe.expired.length === 0, c2);

    const w3 = world(); const s3 = await w3.start();
    await w3.qr({ action: 'cancel', ref: s3.ref });
    const pid3 = w3.pay(w3.stripe.created[0].id);   // impossible after expire, but if it ever happens:
    const r3 = await w3.qr({ action: 'settle', paymentIntentId: pid3, internalKey: KEY });
    ck('paid after a cancel: refunded, never a second order', r3.outcome === 'refunded' && w3.db.Order.length === 0, r3);
}

// ── 8. webhook backstop: kiosk notices a payment the webhook never sent ─────
{
    const w = world(); const s = await w.start();
    w.pay(w.stripe.created[0].id);
    const st1 = await w.qr({ action: 'status', ref: s.ref });
    ck('ordinary poll does not call Stripe', st1.status === 'pending');
    const st2 = await w.qr({ action: 'status', ref: s.ref, check: true });
    ck('"check" poll finds the payment and makes the order', st2.status === 'order_created' && w.db.Order.length === 1, st2.status);
}

// ── 9. the Stripe webhook routes Scan to Pay to settle ─────────────────────
{
    const w = world(); const s = await w.start();
    const pid = w.pay(w.stripe.created[0].id);
    const event = { id: 'evt_1', type: 'payment_intent.succeeded', data: { object: { id: pid, metadata: { source: 'kiosk_qr', kiosk_qr_ref: s.ref } } } };
    const r = await w.call('stripeWebhook', event);
    const fns = w.invoked.map((x) => x.fn);
    ck('webhook hands it to kioskQrPayment settle', fns.includes('kioskQrPayment') && w.invoked.find((x) => x.fn === 'kioskQrPayment').body.action === 'settle', fns);
    ck('REGRESSION GUARD: never to the online-order recovery', !fns.includes('createIdempotentOrder'), fns);
    ck('webhook acknowledges Stripe and the order is made', r.received === true && r.status === 'kiosk_qr_order_created' && w.db.Order.length === 1, r);
}

const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
