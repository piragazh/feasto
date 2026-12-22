/**
 * STRIPE WEBHOOK ENDPOINT - Production-Safe Order Reconciliation
 * Stripe destination "Mealdrop" (live) -> https://mealdrop.base44.app/functions/stripeWebhook,
 * set up 21 Dec 2026 with 8 events; its signing secret is STRIPE_WEBHOOK_SECRET.
 * 
 * Source of truth for payment success.
 * Responsible for creating orders when frontend fails after charge.
 * Handles idempotent processing using event deduplication.
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import Stripe from 'npm:stripe';

// ── Stripe environment validation (inline) ────────────────────────────────
function getStripeMode(key = '') {
    if (key.startsWith('sk_live_') || key.startsWith('pk_live_')) return 'live';
    if (key.startsWith('sk_test_') || key.startsWith('pk_test_')) return 'test';
    return 'unknown';
}
function validateStripeWebhookEnv() {
    const sk = Deno.env.get('STRIPE_SECRET_KEY') || '';
    const pk = Deno.env.get('STRIPE_PUBLIC_KEY') || Deno.env.get('VITE_STRIPE_PUBLIC_KEY') || '';
    const wh = Deno.env.get('STRIPE_WEBHOOK_SECRET') || '';
    const skMode = getStripeMode(sk);
    const pkMode = pk ? getStripeMode(pk) : skMode;
    console.log(`[STRIPE_ENV] stripeWebhook | secret=${skMode} | publishable=${pk ? pkMode : 'not_checked'} | webhook_secret=${wh ? 'present' : 'MISSING'}`);
    if (!sk) throw new Error('[STRIPE_ENV] FATAL: STRIPE_SECRET_KEY is not set');
    if (skMode === 'unknown') throw new Error(`[STRIPE_ENV] FATAL: STRIPE_SECRET_KEY has unrecognised format (prefix: ${sk.slice(0, 8)}...)`);
    if (pk && skMode !== pkMode) throw new Error(`[STRIPE_ENV] FATAL: KEY MODE MISMATCH — secret=${skMode} but publishable=${pkMode}. Mixed live/test keys rejected.`);
    if (!wh) throw new Error('[STRIPE_ENV] FATAL: STRIPE_WEBHOOK_SECRET is not set — signature verification impossible');
    if (!wh.startsWith('whsec_')) throw new Error(`[STRIPE_ENV] FATAL: STRIPE_WEBHOOK_SECRET has invalid format (must start with 'whsec_', got '${wh.slice(0, 20)}...')`);
    return skMode;
}

const _stripeWebhookMode = validateStripeWebhookEnv();
const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY'));
const WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET');

// ─────────────────────────────────────────────────────────────────────
// EVENT DEDUPLICATION — Stripe retries webhook deliveries
//
// NOTE: This is BEST-EFFORT only. The filter+create sequence is NOT atomic
// and two simultaneous deliveries of the same event can both pass this check.
// The TRUE dedup guard is Order.filter({ payment_intent_id }) inside
// handlePaymentIntentSucceeded, backed by the idempotency check in
// createIdempotentOrder. This function only fast-paths obvious duplicates
// (retries of already-terminal events).
// ─────────────────────────────────────────────────────────────────────
async function acquireEventLock(base44, stripeEventId, eventType) {
    try {
        const existing = await base44.asServiceRole.entities.WebhookEventLog.filter({
            stripe_event_id: stripeEventId
        });

        // 'failed' is NOT terminal: a failure we answered with 500 is one Stripe
        // retries, and that retry must be processed. (Failures that should not be
        // retried are answered 200, so Stripe never sends them again anyway.)
        // Treating 'failed' as done meant every retry was thrown away.
        const terminal = (existing || []).find((entry) =>
            ['processed', 'duplicate_ignored'].includes(entry.status)
        );
        if (terminal) {
            console.log(`[WEBHOOK] Event ${stripeEventId} already terminal with status=${terminal.status}`);
            return { alreadyProcessed: true, lockId: terminal.id };
        }

        // If a concurrent call is already processing, add a short random jitter then
        // let the handler's own payment_intent_id dedup be the real guard.
        const activeLock = (existing || []).find((entry) => entry.status === 'processing');
        if (activeLock) {
            const jitter = 200 + Math.floor(Math.random() * 300); // 200–500ms
            console.log(`[WEBHOOK] Event ${stripeEventId} already has active processing lock — jittering ${jitter}ms then relying on PI-level dedup`);
            await new Promise(r => setTimeout(r, jitter));
            return { alreadyProcessed: false, lockId: activeLock.id };
        }

        const created = await base44.asServiceRole.entities.WebhookEventLog.create({
            stripe_event_id: stripeEventId,
            event_type: eventType,
            status: 'processing',
            processed_at: new Date().toISOString(),
            details: { locked_at: Date.now() }
        });

        return { alreadyProcessed: false, lockId: created?.id || null };
    } catch (lockErr) {
        // Lock write failed — proceed anyway; PI-level dedup in createIdempotentOrder is the real guard.
        console.warn(`[WEBHOOK] Lock write failed — proceeding to handler (PI dedup will guard):`, lockErr.message);
        return { alreadyProcessed: false, lockId: null };
    }
}

async function logWebhookEvent(base44, eventId, eventType, status, details) {
    try {
        const existing = await base44.asServiceRole.entities.WebhookEventLog.filter({ stripe_event_id: eventId });
        if (existing?.[0]?.id) {
            await base44.asServiceRole.entities.WebhookEventLog.update(existing[0].id, {
                event_type: eventType,
                status,
                details,
                processed_at: new Date().toISOString(),
            });
            return;
        }

        await base44.asServiceRole.entities.WebhookEventLog.create({
            stripe_event_id: eventId,
            event_type: eventType,
            status,
            details,
            processed_at: new Date().toISOString(),
        });
    } catch (e) {
        console.error('[WEBHOOK] Failed to log event:', e.message);
    }
}

// ─────────────────────────────────────────────────────────────────────
// COMPENSATION — Refund + log incident for post-payment order failures
// ─────────────────────────────────────────────────────────────────────
async function triggerCompensation(base44, piId, reason, failureCode, metadata) {
    const now = new Date().toISOString();
    console.error(`[WEBHOOK] 🚨 Triggering compensation for intent=${piId} reason=${reason} code=${failureCode}`);

    // Step 1: Mark PaymentTransaction as payment_succeeded_order_failed
    try {
        const pts = await base44.asServiceRole.entities.PaymentTransaction.filter({
            payment_intent_id: piId
        });
        if (pts?.[0]) {
            await base44.asServiceRole.entities.PaymentTransaction.update(pts[0].id, {
                status: 'needs_review',
                failure_reason: `[${failureCode}] ${reason}`,
                refund_attempted_at: now
            });
        }
    } catch (e) {
        console.warn(`[WEBHOOK] Could not update PT status for intent=${piId}:`, e.message);
    }

    // Step 2: Attempt automatic refund via refundWithRetry
    let refundResult = null;
    try {
        const refundResponse = await base44.asServiceRole.functions.invoke('refundWithRetry', {
            paymentIntentId: piId,
            reason: `webhook_compensation_${failureCode}`,
            internalKey: Deno.env.get('AI_CORE_API_KEY'),
        });
        refundResult = refundResponse?.data;
        if (refundResult?.success) {
            console.log(`[WEBHOOK] ✅ Compensation refund succeeded for intent=${piId} refund_id=${refundResult.refund_id}`);
        } else {
            console.error(`[WEBHOOK] ❌ Compensation refund failed for intent=${piId}:`, refundResult?.error);
        }
    } catch (e) {
        // invoke throws on a refusal; its reason is on the error
        const detail = e?.data?.error || e?.response?.data?.error || e.message;
        console.error(`[WEBHOOK] ❌ refundWithRetry invocation threw for intent=${piId}:`, detail);
        refundResult = { success: false, error: detail };
    }

    // Step 3: Log incident in FailureLog regardless of refund outcome
    const incidentSeverity = refundResult?.success ? 'warning' : 'critical';
    const incidentDetails = {
        payment_intent_id: piId,
        failure_code: failureCode,
        failure_reason: reason,
        refund_attempted: true,
        refund_succeeded: refundResult?.success || false,
        refund_id: refundResult?.refund_id || null,
        refund_error: refundResult?.error || null,
        restaurant_id: metadata?.restaurant_id || null,
        customer_email: metadata?.user_email || metadata?.guest_email || null,
        cart_summary: metadata?.items_json ? (() => {
            try {
                const parsed = JSON.parse(metadata.items_json);
                return parsed.map(i => {
                    // Backward-compatible: handle both qty (old) and quantity (new)
                    const qty = i.quantity || i.qty || 1;
                    return `${qty}x ${i.name}`;
                }).join(', ');
            }
            catch { return metadata.items_json; }
        })() : null,
        amount: metadata?.total || null,
        incident_at: now
    };

    try {
        await base44.asServiceRole.entities.FailureLog.create({
            failure_type: refundResult?.success
                ? 'payment_succeeded_order_failed_refund_issued'
                : 'payment_succeeded_order_failed_refund_failed',
            severity: incidentSeverity,
            failure_code: failureCode,
            compensation_status: refundResult?.success ? 'refund_issued' : 'manual_review_required',
            payment_intent_id: piId,
            refund_id: refundResult?.refund_id || null,
            customer_email: metadata?.user_email && metadata.user_email !== 'guest' ? metadata.user_email : (metadata?.guest_email || null),
            restaurant_id: metadata?.restaurant_id || null,
            error_message: `[${failureCode}] ${reason}`,
            context: incidentDetails,
            logged_at: now,
            alert_triggered: true,
            alert_condition: 'payment_success_order_failed'
        });
        console.log(`[WEBHOOK] Incident logged: severity=${incidentSeverity} failure_code=${failureCode} compensation=${refundResult?.success ? 'refund_issued' : 'manual_review_required'}`);
    } catch (e) {
        console.error(`[WEBHOOK] CRITICAL: Could not log incident for intent=${piId}:`, e.message);
    }

    // Step 4: If refund failed, flag PT for manual review
    if (!refundResult?.success) {
        try {
            const pts = await base44.asServiceRole.entities.PaymentTransaction.filter({ payment_intent_id: piId });
            if (pts?.[0]) {
                await base44.asServiceRole.entities.PaymentTransaction.update(pts[0].id, {
                    status: 'needs_review',
                    failure_reason: `MANUAL ACTION REQUIRED: Refund failed after retries. [${failureCode}] ${reason}. Refund error: ${refundResult?.error}`
                });
            }
        } catch (e) {
            console.warn(`[WEBHOOK] Could not set manual_review status for intent=${piId}:`, e.message);
        }
        // FIX #10: Emit a structured terminal log for every refund failure
        console.error(JSON.stringify({
            level: 'CRITICAL',
            event: 'webhook_refund_failure_terminal',
            payment_intent_id: piId,
            failure_code: failureCode,
            failure_reason: reason,
            refund_error: refundResult?.error,
            restaurant_id: metadata?.restaurant_id || null,
            customer_email: metadata?.user_email || metadata?.guest_email || null,
            amount: metadata?.total || null,
            timestamp: new Date().toISOString(),
            alert: 'MANUAL_REFUND_REQUIRED'
        }));
    }

    return {
        success: false,
        status: refundResult?.success ? 'compensation_refund_issued' : 'compensation_refund_failed_manual_review_required',
        refunded: refundResult?.success || false,
        failure_code: failureCode
    };
}

// ─────────────────────────────────────────────────────────────────────
// PAYMENT INTENT SUCCEEDED — Reconcile or create order
// ─────────────────────────────────────────────────────────────────────
async function handlePaymentIntentSucceeded(base44, paymentIntent) {
    const piId = paymentIntent.id;
    const metadata = paymentIntent.metadata || {};
    
    console.log(`[WEBHOOK] payment_intent.succeeded event: ${piId}`);
    
    // Check if order already exists for this payment intent (normal path / duplicate event)
    try {
        const existingOrders = await base44.asServiceRole.entities.Order.filter({
            payment_intent_id: piId
        });
        if (existingOrders && existingOrders.length > 0) {
            console.log(`[WEBHOOK] Order already exists for intent=${piId} order_id=${existingOrders[0].id} created_at=${existingOrders[0].created_date} — skipping duplicate`);
            return { success: true, status: 'already_reconciled', order_id: existingOrders[0].id };
        }
    } catch (e) {
        console.error(`[WEBHOOK] Failed to check existing order for intent=${piId}:`, e.message);
        // Recoverable DB error — return non-200 so Stripe retries
        return { success: false, error: 'Failed to check for existing order', recoverable: true };
    }

    // Kiosk Scan to Pay: the order is made from the basket saved when the QR was
    // shown (kioskQrPayment settle). It must never reach createIdempotentOrder,
    // which cannot rebuild a kiosk order from this metadata and would refund it.
    if (metadata.source === 'kiosk_qr') {
        return await handleKioskQrPaid(base44, piId);
    }

    // Give the customer's browser time to save the order first. Stripe sends this
    // event about a second BEFORE the checkout saves its order (seen live on
    // 21 Dec 2026), and recovering straight away raced the checkout: two orders
    // created at the same instant both pass every duplicate check, so the kitchen
    // makes the food twice and the restaurant is paid twice. Recovery is for a
    // browser that never comes back, so waiting a few seconds costs nothing.
    const existingAfterWait = await waitForCheckoutOrder(base44, piId, metadata.idempotency_key);
    if (existingAfterWait) {
        console.log(`[WEBHOOK] Checkout saved order ${existingAfterWait.id} for intent=${piId} while we waited — nothing to recover`);
        return { success: true, status: 'already_reconciled', order_id: existingAfterWait.id };
    }

    // Never bring back an order whose money has already gone back. The checkout
    // refunds a payment it refuses (wrong amount, item gone), which leaves exactly
    // this: a succeeded payment with no order. On 22 Dec 2026 that was recovered
    // as a PAID order 13 s after its refund. If Stripe can't be asked, retry later.
    let state;
    try {
        state = await paymentState(piId);
    } catch (e) {
        console.error(`[WEBHOOK] Could not check refund state for intent=${piId}:`, e.message);
        return { success: false, error: 'Could not check whether the payment was refunded', recoverable: true };
    }
    if (state.refunded) {
        console.log(`[WEBHOOK] intent=${piId} was already refunded — no order created`);
        await markDraftRefunded(base44, piId);
        return { success: true, status: 'refunded_not_recovered' };
    }

    // Too late to cook: a delayed or retried event used to make a confirmed order
    // hours after the customer paid, even with the shop shut. Give the money back.
    if (state.paidAt && Date.now() - state.paidAt > RECOVERY_MAX_AGE_MS) {
        return await refundLostPayment(base44, piId, 'Payment had no order after 30 minutes', 'RECOVERED_TOO_LATE', metadata);
    }

    // Recreate the checkout's request; verifyAndCreateOrder checks and saves it.
    console.log(`[WEBHOOK] No existing order for intent=${piId}. Attempting webhook recovery...`);
    let result;
    try {
        const response = await base44.asServiceRole.functions.invoke('createIdempotentOrder', {
            paymentIntentId: piId,
            paymentIntentMetadata: metadata,
            sourceType: 'webhook_recovery',
            internalKey: Deno.env.get('AI_CORE_API_KEY'),
        });
        result = response?.data;
    } catch (e) {
        console.error(`[WEBHOOK] createIdempotentOrder invocation threw for intent=${piId}:`, e.message);
        // Network/infra error — recoverable, Stripe will retry
        return { success: false, error: e.message, recoverable: true };
    }

    if (result?.success) {
        // Also answers success when it finds the checkout's own order; say which.
        const status = result.status === 'already_exists' ? 'already_reconciled' : 'created_from_webhook';
        console.log(`[WEBHOOK] ✅ ${status === 'already_reconciled' ? 'Order already saved by checkout' : 'Order created from webhook recovery'}: ${result.order_id}`);
        return { success: true, status, order_id: result.order_id };
    }
    console.error(`[WEBHOOK] Order not recovered intent=${piId} code=${result?.code} refunded=${result?.refunded === true} compensatable=${result?.compensatable === true}`);
    if (result?.refunded === true) {
        await markDraftRefunded(base44, piId);
        return { success: true, status: 'refused_and_refunded', code: result.code };
    }
    if (result?.compensatable === true) {
        return await refundLostPayment(base44, piId, result.error || 'Order could not be created', result.code || 'NOT_RECOVERABLE', metadata);
    }
    // DB errors, timeouts: Stripe will redeliver the event
    return { success: false, error: result?.error || 'Order creation failed', recoverable: true };
}

// Same limit as reconcileOrphanedPayments, which refunds what this never hears about.
const RECOVERY_MAX_AGE_MS = 30 * 60 * 1000;

async function refundLostPayment(base44, piId, reason, code, metadata) {
    const outcome = await triggerCompensation(base44, piId, reason, code, metadata);
    if (outcome.refunded) await markDraftRefunded(base44, piId);
    // Refund failed: answer 500 so Stripe sends the event again and it is retried.
    return outcome.refunded ? { ...outcome, success: true } : { ...outcome, recoverable: true };
}

// Asked of Stripe directly, because its events can arrive in any order.
async function paymentState(piId) {
    const pi = await stripe.paymentIntents.retrieve(piId, { expand: ['latest_charge'] });
    const charge = pi?.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
    return {
        refunded: !!(charge && (charge.refunded || Number(charge.amount_refunded) > 0)),
        paidAt: Number(charge?.created) > 0 ? Number(charge.created) * 1000 : null,
    };
}

// Close the saved basket so no later job treats the payment as waiting for an order.
async function markDraftRefunded(base44, piId) {
    try {
        const drafts = await base44.asServiceRole.entities.OrderDraft.filter({ payment_intent_id: piId });
        for (const d of drafts || []) {
            if (d.status === 'pending') await base44.asServiceRole.entities.OrderDraft.update(d.id, { status: 'refunded' });
        }
    } catch (e) {
        console.warn(`[WEBHOOK] Could not mark draft refunded for intent=${piId}: ${e.message}`);
    }
}

// Wait for the checkout's own order (by payment id, then by its idempotency key).
// 4 looks over ~12 s: well inside Stripe's webhook timeout (check-payment-audit.mjs).
const CHECKOUT_WAIT_TRIES = 4;
const CHECKOUT_WAIT_MS = 3000;
async function waitForCheckoutOrder(base44, piId, idempotencyKey, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
    const db = base44.asServiceRole.entities;
    for (let i = 0; i < CHECKOUT_WAIT_TRIES; i++) {
        await sleep(CHECKOUT_WAIT_MS);
        try {
            const byPi = (await db.Order.filter({ payment_intent_id: piId }))?.[0];
            if (byPi) return byPi;
            if (idempotencyKey) {
                const byKey = (await db.Order.filter({ idempotency_key: idempotencyKey }))?.[0];
                if (byKey) return byKey;
            }
        } catch (e) {
            console.warn(`[WEBHOOK] wait-for-checkout lookup failed (try ${i + 1}): ${e.message}`);
        }
    }
    return null;
}

// ─────────────────────────────────────────────────────────────────────
// KIOSK SCAN TO PAY — hand over to kioskQrPayment (settle)
// ─────────────────────────────────────────────────────────────────────
async function handleKioskQrPaid(base44, piId) {
    try {
        const res = await base44.asServiceRole.functions.invoke('kioskQrPayment', {
            action: 'settle',
            paymentIntentId: piId,
            internalKey: Deno.env.get('AI_CORE_API_KEY'),
        });
        const result = res?.data || res || {};
        console.log(`[WEBHOOK] Kiosk Scan to Pay intent=${piId} outcome=${result.outcome}`);
        return { success: true, status: `kiosk_qr_${result.outcome || 'done'}`, order_id: result.order_id || null };
    } catch (e) {
        // 503 (retry) or any failure: let Stripe redeliver. settle is safe to repeat,
        // and the kiosk's status check retries it too.
        console.warn(`[WEBHOOK] Kiosk Scan to Pay intent=${piId} not settled yet:`, e?.message);
        return { success: false, error: e?.message || 'kiosk Scan to Pay settle failed', recoverable: true };
    }
}

// ─────────────────────────────────────────────────────────────────────
// PAYMENT FAILED — Log for investigation
// ─────────────────────────────────────────────────────────────────────
async function handlePaymentIntentPaymentFailed(base44, paymentIntent) {
    const piId = paymentIntent.id;
    const lastError = paymentIntent.last_payment_error;
    
    console.warn(`[WEBHOOK] payment_intent.payment_failed: ${piId} reason=${lastError?.type || 'unknown'}`);
    
    // No order should have been created for failed payment
    // Log for monitoring
    try {
        await base44.asServiceRole.entities.FailureLog.create({
            failure_type: 'payment_failed_via_webhook',
            severity: 'info',
            payment_intent_id: piId,
            error_message: lastError?.message || 'Unknown payment error',
            context: { error_type: lastError?.type, error_code: lastError?.code }
        });
    } catch (e) {
        console.warn('[WEBHOOK] Failed to log payment failure:', e.message);
    }
    
    return { success: true, status: 'logged' };
}

// ─────────────────────────────────────────────────────────────────────
// CHARGE REFUNDED — Track refund completion
// ─────────────────────────────────────────────────────────────────────
/**
 * What a Stripe refund means for the order. Pure - tested in check-refund-webhook.
 *   'none'      already refunded in-app, or an in-app refund is mid-way
 *               (approveRefund / platformRefundOverride write who pays themselves)
 *   'note_only' the order was CANCELLED (rejected, voided, expired): the money
 *               goes back to the customer, but the order must stay cancelled.
 *               Turning it into 'refunded' made payouts treat it as a sale whose
 *               refund MealDrop absorbed - paying the restaurant in full for an
 *               order it rejected.
 *   'refund'    a refund made outside the app (Stripe dashboard) on a live or
 *               completed order: record it, MealDrop-paid unless already set.
 */
function refundEffect(order) {
    if (!order) return 'none';
    if (order.status === 'refunded') return 'none';
    if (['refund_requested', 'refund_under_platform_review'].includes(order.status)) return 'none';
    if (order.status === 'cancelled') return 'note_only';
    return 'refund';
}

async function handleChargeRefunded(base44, charge) {
    const chargeId = charge.id;
    const piId = charge.payment_intent;
    const db = base44.asServiceRole.entities;
    const refunded = Math.round(Number(charge.amount_refunded || 0)) / 100;

    console.log(`[WEBHOOK] charge.refunded: ${chargeId} for intent=${piId} amount_refunded=£${refunded.toFixed(2)}`);

    // The payment record, if there is one.
    let pt = null;
    try {
        pt = (await db.PaymentTransaction.filter({ payment_intent_id: piId }))?.[0] || null;
        if (pt && pt.status !== 'refunded') {
            await db.PaymentTransaction.update(pt.id, { status: 'refunded', refund_amount: refunded, refund_confirmed_at: new Date().toISOString() });
        }
    } catch (e) {
        console.warn('[WEBHOOK] Failed to update PaymentTransaction on refund:', e.message);
    }

    // The order: by its payment id first (every Stripe-paid order carries it -
    // including ones with no payment record, e.g. webhook-recovered orders),
    // then through the payment record.
    let order = null;
    try {
        order = (await db.Order.filter({ payment_intent_id: piId }))?.[0] || null;
        if (!order && pt?.order_id) order = (await db.Order.filter({ id: pt.order_id }))?.[0] || null;
    } catch (e) {
        console.warn('[WEBHOOK] Order lookup failed on refund:', e.message);
        return { success: false, error: 'order lookup failed', recoverable: true };
    }

    if (!order) await markDraftRefunded(base44, piId);

    const effect = refundEffect(order);
    try {
        if (effect === 'note_only') {
            await db.Order.update(order.id, { refund_amount: refunded, refund_approved_date: new Date().toISOString() });
            console.log(`[WEBHOOK] Cancelled order ${order.id}: refund of £${refunded.toFixed(2)} noted, order stays cancelled`);
        } else if (effect === 'refund') {
            await db.Order.update(order.id, {
                status: 'refunded',
                refund_amount: refunded,
                refund_paid_by: order.refund_paid_by || 'platform',
                refund_approved_date: new Date().toISOString(),
            });
            console.log(`[WEBHOOK] Order ${order.id} marked refunded (made outside the app)`);
        } else {
            console.log(`[WEBHOOK] Order ${order?.id || '(none)'} left unchanged (${order ? order.status : 'no order'})`);
        }
    } catch (orderErr) {
        console.warn(`[WEBHOOK] Failed to update Order ${order?.id} on refund:`, orderErr.message);
        return { success: false, error: orderErr.message, recoverable: true };
    }

    return { success: true, status: `tracked_${effect}` };
}

// ─────────────────────────────────────────────────────────────────────
// CARD DISPUTES (chargebacks) → restaurant payout adjustments
// Policy: the restaurant bears the disputed amount and Stripe's dispute fee; if the
// dispute is won, whatever Stripe returns goes back to them. Every dispute event
// recalculates the dispute's total effect from its Stripe balance transactions and
// records only the difference, so repeats or out-of-order events can't double-charge.
// ─────────────────────────────────────────────────────────────────────
async function handleDispute(base44, dispute) {
    const db = base44.asServiceRole.entities;
    const piId = dispute.payment_intent;
    const order = piId ? (await db.Order.filter({ payment_intent_id: piId }))?.[0] : null;
    if (!order) {
        console.error(`[WEBHOOK] Dispute ${dispute.id}: no order for payment_intent ${piId}`);
        try {
            await db.FailureLog.create({ failure_type: 'dispute_unmatched', severity: 'critical', payment_intent_id: piId || '', error_message: `Stripe dispute ${dispute.id} (£${(Number(dispute.amount || 0) / 100).toFixed(2)}, ${dispute.reason}) has no matching order — charge the restaurant manually`, logged_at: new Date().toISOString(), alert_triggered: true, alert_condition: 'critical_payment_issue' });
        } catch (_) {}
        return { success: true, status: 'dispute_no_order' };
    }
    const bts = Array.isArray(dispute.balance_transactions) ? dispute.balance_transactions : [];
    const target = {
        chargeback: bts.reduce((s, b) => s + Number(b.amount || 0), 0), // pence; negative once funds are withdrawn
        dispute_fee: -bts.reduce((s, b) => s + Number(b.fee || 0), 0),
    };
    const existing = (await db.PayoutAdjustment.filter({ stripe_dispute_id: dispute.id })) || [];
    const created = [];
    for (const type of ['chargeback', 'dispute_fee']) {
        const mine = existing.filter((x) => x.type === type && x.status !== 'cancelled');
        const have = mine.reduce((s, x) => s + Math.round(Number(x.amount || 0) * 100), 0);
        const delta = target[type] - have;
        if (delta === 0) continue;
        // If an admin waived this dispute (MealDrop absorbs it), money Stripe later returns is MealDrop's too.
        const waived = mine.some((x) => x.status === 'waived');
        const num = order.order_number || order.id.slice(-6).toUpperCase();
        const what = type === 'chargeback'
            ? (delta < 0 ? `Card dispute on order ${num} (${dispute.reason || 'unspecified'})` : `Card dispute on order ${num} won — amount returned`)
            : (delta < 0 ? `Stripe dispute fee, order ${num}` : `Stripe dispute fee returned, order ${num}`);
        const adj = await db.PayoutAdjustment.create({
            restaurant_id: order.restaurant_id, restaurant_name: order.restaurant_name, type, amount: delta / 100,
            description: what, status: waived ? 'waived' : 'open', available_from: new Date().toISOString(),
            order_id: order.id, stripe_dispute_id: dispute.id, payment_intent_id: piId, created_by: 'stripe',
            ...(waived ? { waived_by: 'system', waived_at: new Date().toISOString(), waive_reason: 'Dispute already waived — MealDrop keeps any amount returned' } : {}),
        });
        created.push({ id: adj.id, type, amount: delta / 100 });
    }
    console.log(`[WEBHOOK] Dispute ${dispute.id} (${dispute.status}) order=${order.id}: ${JSON.stringify(created)}`);
    return { success: true, status: 'dispute_recorded', adjustments: created };
}

// ─────────────────────────────────────────────────────────────────────
// MAIN WEBHOOK HANDLER
// ─────────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
    }
    
    try {
        const base44 = createClientFromRequest(req);
        
        // CRITICAL: Verify Stripe webhook signature
        const body = await req.text();

        // Reject empty bodies immediately — prevents attacker triggering signature check with no payload
        if (!body || body.length === 0) {
            console.error('[WEBHOOK] Empty webhook body rejected');
            return new Response(JSON.stringify({ error: 'Invalid webhook' }), { status: 400 });
        }

        const signature = req.headers.get('stripe-signature');
        
        if (!WEBHOOK_SECRET || !signature) {
            console.error('[WEBHOOK] Missing webhook secret or signature');
            return new Response(JSON.stringify({ error: 'Invalid signature' }), { status: 401 });
        }
        
        let event;
        try {
            event = await stripe.webhooks.constructEventAsync(body, signature, WEBHOOK_SECRET);
        } catch (err) {
            console.error('[WEBHOOK] Signature verification failed:', err.message);
            return new Response(JSON.stringify({ error: 'Signature verification failed' }), { status: 401 });
        }
        
        const eventId = event.id;
        const eventType = event.type;
        
        console.log(`[WEBHOOK] Received event: type=${eventType} id=${eventId}`);
        
        // FIX #4: Atomic lock-and-check (replaces simple hasEventBeenProcessed)
        const { alreadyProcessed, lockId } = await acquireEventLock(base44, eventId, eventType);
        if (alreadyProcessed) {
            console.log(`[WEBHOOK] Event ${eventId} already processed or locked, skipping`);
            await logWebhookEvent(base44, eventId, eventType, 'duplicate_ignored', { reason: 'dedup' });
            return new Response(JSON.stringify({ success: true, status: 'duplicate_ignored' }), { status: 200 });
        }
        
        // Route to handler based on event type
        let result;
        try {
            switch (eventType) {
                case 'payment_intent.succeeded':
                    result = await handlePaymentIntentSucceeded(base44, event.data.object);
                    break;
                case 'payment_intent.payment_failed':
                    result = await handlePaymentIntentPaymentFailed(base44, event.data.object);
                    break;
                case 'charge.refunded':
                    result = await handleChargeRefunded(base44, event.data.object);
                    break;
                case 'charge.dispute.created':
                case 'charge.dispute.updated':
                case 'charge.dispute.closed':
                case 'charge.dispute.funds_withdrawn':
                case 'charge.dispute.funds_reinstated':
                    result = await handleDispute(base44, event.data.object);
                    break;
                default:
                    console.log(`[WEBHOOK] Ignoring event type: ${eventType}`);
                    result = { success: true, status: 'ignored' };
            }
        } catch (handlerError) {
            console.error(`[WEBHOOK] Handler error for ${eventType}:`, handlerError.message);
            result = { success: false, error: handlerError.message };
        }
        
        // Log the event processing
        await logWebhookEvent(base44, eventId, eventType, result.success ? 'processed' : 'failed', {
            ...result,
            lock_id: lockId || null,
        });
        
        if (!result?.success && result?.recoverable) {
            return new Response(JSON.stringify({ error: result.error || 'Recoverable webhook processing failure' }), { status: 500 });
        }

        // Return 200 to acknowledge to Stripe for terminal or successful outcomes
        return new Response(JSON.stringify({ received: true, status: result.status || 'processed' }), { status: 200 });
        
    } catch (error) {
        console.error('[WEBHOOK] Unhandled error:', error.message, error.stack);
        return new Response(JSON.stringify({ error: 'Internal server error' }), { status: 500 });
    }
});