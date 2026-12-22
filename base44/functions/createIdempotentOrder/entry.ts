/**
 * LOST-ORDER RECOVERY — called by the Stripe webhook when a card was charged but
 * the checkout never saved its order (browser closed, connection lost).
 *
 * This function no longer builds an order itself (22 Dec 2026). It used to, and
 * it trusted the saved basket: someone who edited a price, paid 50p for a £25
 * item and closed the page got a confirmed, paid order. Its orders also skipped
 * the restaurant's new-order alert and lost half their details.
 *
 * Now it rebuilds the checkout's request from the saved basket (OrderDraft) and
 * sends it through verifyAndCreateOrder — the same price checks, duplicate guard,
 * payment record and alerts as every other online order. A basket that fails is
 * refunded there.
 *
 * Always answers 200 with a verdict, because functions.invoke throws on anything
 * else and the caller would lose the reason:
 *   { success: true, order_id, status: 'created_from_webhook' | 'already_exists' }
 *   { success: false, refunded: true, code, error }          money already returned
 *   { success: false, compensatable: true, code, error }     caller must refund
 *   { success: false, recoverable: true, error }             try again later
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const LOG = '[createIdempotentOrder]';

// Server-to-server only (13 Dec 2026). The Stripe webhook calls this with the internal key;
// an admin may also call it. Everyone else is refused - this used to answer anyone.
function internalCaller(body) {
    const expected = Deno.env.get('AI_CORE_API_KEY') || '';
    const key = typeof body?.internalKey === 'string' ? body.internalKey : '';
    if (!expected || key.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= key.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
}
async function allowed(base44, body) {
    if (internalCaller(body)) return true;
    const user = await base44.auth.me().catch(() => null);
    return user?.role === 'admin';
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

/**
 * The checkout's order request, rebuilt. The draft has everything; Stripe's
 * metadata is the fallback if the draft was never written (long baskets are cut
 * there, which fails the parse and is refunded rather than half-made).
 */
function rebuildOrder(draft, meta) {
    const d = draft?.order_data || null;
    const items = Array.isArray(d?.items) && d.items.length ? d.items : parse(meta.items_json, null);
    if (!Array.isArray(items) || !items.length) return null;
    const restaurant_id = d?.restaurant_id || meta.restaurant_id;
    if (!restaurant_id) return null;
    const order_type = d?.order_type || meta.order_type || 'delivery';
    const codesKnown = Array.isArray(d?.promotion_codes) || Array.isArray(d?.coupon_codes);
    return {
        codesKnown,
        orderData: {
            restaurant_id,
            restaurant_name: d?.restaurant_name || undefined,
            items: items.map((i) => ({
                menu_item_id: i.menu_item_id || i.id,
                name: i.name,
                price: i.price,
                quantity: i.quantity ?? i.qty ?? 1,
                customizations: i.customizations || {},
                itemQuantities: i.itemQuantities || {},
            })),
            subtotal: num(d ? d.subtotal : meta.subtotal),
            delivery_fee: num(d ? d.delivery_fee : meta.delivery_fee),
            small_order_surcharge: num(d ? d.small_order_surcharge : meta.small_order_surcharge),
            discount: num(d ? d.discount : meta.discount),
            total: num(d ? d.total : meta.total),
            coupon_codes: Array.isArray(d?.coupon_codes) ? d.coupon_codes : [],
            promotion_codes: Array.isArray(d?.promotion_codes) ? d.promotion_codes : [],
            payment_method: 'card',
            order_type,
            order_number: order_type === 'collection' ? `C-${Date.now().toString().slice(-6)}` : null,
            delivery_address: d?.delivery_address || meta.delivery_address || '',
            delivery_coordinates: d?.delivery_coordinates || parse(meta.delivery_coordinates || 'null', null),
            phone: d?.phone || meta.phone || '',
            guest_name: d?.guest_name || meta.guest_name || '',
            guest_email: d?.guest_email || meta.guest_email || '',
            notes: d?.notes || meta.notes || '',
            is_scheduled: d ? d.is_scheduled === true : meta.is_scheduled === 'true',
            scheduled_for: d?.scheduled_for || meta.scheduled_for || null,
            is_group_order: d?.is_group_order === true,
            group_order_id: d?.group_order_id || null,
            ...(d?.marketing_opt_in ? { marketing_opt_in: d.marketing_opt_in } : {}),
            ...(d?.ai_checkout_token ? { ai_checkout_token: d.ai_checkout_token } : {}),
            ...(d?.account_email ? { account_email: d.account_email } : {}),
        },
    };
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const body = await req.json().catch(() => ({}));
        if (!(await allowed(base44, body))) {
            return Response.json({ error: 'Not allowed', success: false }, { status: 403 });
        }
        const { paymentIntentId, paymentIntentMetadata, sourceType } = body;
        if (!paymentIntentId || !paymentIntentMetadata) {
            return Response.json({ error: 'Missing paymentIntentId or metadata', success: false }, { status: 400 });
        }
        const db = base44.asServiceRole.entities;
        console.log(`${LOG} Recovering order from ${sourceType} for intent=${paymentIntentId}`);

        const existing = (await db.Order.filter({ payment_intent_id: paymentIntentId }))?.[0];
        if (existing) return Response.json({ success: true, order_id: existing.id, status: 'already_exists' });

        const draft = (await db.OrderDraft.filter({ payment_intent_id: paymentIntentId }))?.[0] || null;
        if (draft?.status === 'refunded') {
            return Response.json({ success: false, refunded: true, code: 'ALREADY_REFUNDED', error: 'Payment was already refunded' });
        }
        if (draft?.status === 'needs_review') {
            // The checkout refused this order but its refund failed: never revive it.
            return Response.json({ success: false, recoverable: false, compensatable: true, code: 'REFUSED_AT_CHECKOUT', error: 'The checkout refused this order' });
        }

        const rebuilt = rebuildOrder(draft, paymentIntentMetadata);
        if (!rebuilt) {
            return Response.json({ success: false, recoverable: false, compensatable: true, code: 'BASKET_LOST', error: 'The saved basket could not be read' });
        }

        let result = null, httpStatus = 0;
        try {
            const res = await base44.asServiceRole.functions.invoke('verifyAndCreateOrder', {
                orderData: rebuilt.orderData,
                paymentIntentId,
                idempotency_key: draft?.idempotency_key || paymentIntentMetadata.idempotency_key || null,
                recovery: true,
                offer_codes_unknown: !rebuilt.codesKnown,
                internalKey: Deno.env.get('AI_CORE_API_KEY'),
            });
            result = res?.data; httpStatus = 200;
        } catch (e) {
            // invoke throws on any refusal; the reason is on the error
            result = e?.data ?? e?.response?.data ?? null;
            httpStatus = Number(e?.status ?? e?.response?.status ?? 0);
        }

        if (result?.success && result.order_id) {
            if (draft?.id) {
                await db.OrderDraft.update(draft.id, { status: 'consumed', consumed_order_id: result.order_id })
                    .catch((e) => console.warn(`${LOG} Failed to mark draft consumed: ${e.message}`));
            }
            console.log(`${LOG} ✅ ${result.duplicate ? 'Order already saved' : 'Order recovered'}: ${result.order_id}`);
            return Response.json({ success: true, order_id: result.order_id, status: result.duplicate ? 'already_exists' : 'created_from_webhook' });
        }

        const code = result?.code || 'NO_ANSWER';
        const error = result?.error || 'Order recovery failed';
        console.error(`${LOG} not recovered intent=${paymentIntentId} code=${code} refunded=${result?.refunded === true} http=${httpStatus}`);
        if (result?.refunded === true) return Response.json({ success: false, refunded: true, code, error });

        // A refusal about the order itself (4xx with a code) won't change on a retry:
        // give the money back. Anything else is a hiccup worth another try.
        const RETRY = ['ORDER_IN_PROGRESS', 'PAYMENT_NOT_SUCCEEDED', 'STRIPE_RETRIEVE_FAILED', 'VALIDATION_UNAVAILABLE', 'ORDER_CREATE_FAILED'];
        const final = !!result?.code && !RETRY.includes(code) && httpStatus >= 400 && httpStatus < 500;
        return Response.json(final
            ? { success: false, recoverable: false, compensatable: true, code, error }
            : { success: false, recoverable: true, code, error });
    } catch (error) {
        console.error(`${LOG} Unhandled error: ${error.message}`);
        return Response.json({ success: false, recoverable: true, error: error.message });
    }
});
