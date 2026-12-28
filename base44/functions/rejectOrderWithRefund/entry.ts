/**
 * CRITICAL MONEY SAFETY: Reject order + auto-refund if paid by card
 * 
 * When restaurant rejects a paid card order, this function:
 * 1. Sets order status to 'cancelled' with rejection_reason
 * 2. If payment_method === 'card' AND payment was authorized:
 *    - Sets payment_status to 'refund_pending'
 *    - Attempts Stripe refund immediately
 *    - Updates PaymentTransaction with outcome
 * 3. If refund succeeds: payment_status = 'refunded'
 * 4. If refund fails: payment_status = 'manual_review' + critical alert
 * 
 * Prevents duplicate refunds via idempotency check on payment_intent_id
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import Stripe from 'npm:stripe';

// Card, Apple Pay and Google Pay are all Stripe payments - including kiosk
// Scan to Pay orders, which are always one of the three. Only 'card' used to be
// refunded, so a rejected Apple Pay / Google Pay order kept the customer's money.
const STRIPE_METHODS = ['card', 'apple_pay', 'google_pay'];
/** Paid through MealDrop's Stripe (a real PaymentIntent, not a card-machine ref). */
const isStripePaid = (o) => STRIPE_METHODS.includes(o?.payment_method) && String(o?.payment_intent_id || '').startsWith('pi_');

/**
 * One line in PosAuditLog (what the till's Exceptions report reads). A button pressed
 * several times runs this several times for the same refund, so the oldest line stays and
 * the copies remove themselves. Never throws: the money has already moved.
 */
async function recordOnce(base44, entry) {
    const log = base44.asServiceRole.entities.PosAuditLog;
    try {
        const mine = await log.create({ outcome: 'allowed', ...entry });
        const alike = ((await log.filter({ order_id: entry.order_id, action: entry.action })) || [])
            .filter((x) => x.detail === entry.detail)
            .sort((a, b) => String(a.created_date).localeCompare(String(b.created_date)) || String(a.id).localeCompare(String(b.id)));
        if (alike.length > 1 && alike[0].id !== mine.id) await log.delete(mine.id);
    } catch (e) {
        console.warn('[AUDIT] Could not save the record:', e?.message);
    }
}

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const { order_id, rejection_reason, aiCoreKey, actor } = await req.json();

    // Staff user, or a server function with the server key acting for the restaurant
    // (WhatsApp Reject button). Before 6 Dec 2026 a WhatsApp reject cancelled the order
    // directly and a card payment was never refunded.
    let user = null;
    const expected = Deno.env.get('AI_CORE_API_KEY');
    if (expected && typeof aiCoreKey === 'string' && aiCoreKey.length === expected.length) {
      let diff = 0;
      for (let i = 0; i < expected.length; i++) diff |= aiCoreKey.charCodeAt(i) ^ expected.charCodeAt(i);
      if (diff === 0) {
        const name = String(actor || 'system').slice(0, 80);
        user = { email: `system:${name}`, full_name: name, role: 'admin' };
      }
    }
    if (!user) {
      try { user = await base44.auth.me(); } catch (_) { user = null; }
    }

    if (!user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!order_id || !rejection_reason) {
      return Response.json(
        { error: 'Missing required fields: order_id, rejection_reason' },
        { status: 400 }
      );
    }

    // Fetch order
    const orders = await base44.asServiceRole.entities.Order.filter({ id: order_id });
    const order = orders?.[0];

    if (!order) {
      return Response.json({ error: 'Order not found' }, { status: 404 });
    }

    // IDEMPOTENCY GUARD: If order is already cancelled/refunded, don't cancel it twice.
    // Exception: a cancelled card order whose refund never went through (e.g. the function
    // crashed after cancelling) resumes at the refund step instead of silently reporting success.
    let resumeRefund = false;
    if (['cancelled', 'refunded'].includes(order.status)) {
      if (order.status === 'cancelled' && isStripePaid(order)) {
        const pts = await base44.asServiceRole.entities.PaymentTransaction.filter({
          payment_intent_id: order.payment_intent_id,
        });
        resumeRefund = !(pts || []).some((p) => p.status === 'refunded');
      }
      if (!resumeRefund) {
        console.log(`[REJECT-IDEMPOTENT] Order ${order_id} already in status=${order.status} — blocking double rejection`);
        return Response.json({
          success: true,
          message: 'Order already cancelled/refunded',
          refunded: order.status === 'refunded',
        });
      }
      console.log(`[REJECT-RESUME] Order ${order_id} is cancelled but its card payment was never refunded — resuming refund`);
    }

    // Permission check: user must belong to restaurant or be admin
    if (user.role !== 'admin') {
      const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
        user_email: user.email,
        is_active: true,
      });
      const hasAccess = managers.some((manager) => manager.restaurant_ids?.includes(order.restaurant_id));
      if (!hasAccess) {
        return Response.json(
          { error: 'Access denied: not authorized for this restaurant' },
          { status: 403 }
        );
      }
    }

    // Who rejected a card order and what happened to the money, for the Exceptions report.
    // The WhatsApp button and other server callers have a name, not an account.
    const record = (money) => recordOnce(base44, {
      restaurant_id: order.restaurant_id,
      action: 'order.reject',
      staff_name: String(user.email || '').startsWith('system:') ? user.full_name : user.email,
      order_id,
      amount: Number(order.total) || 0,
      reason: String(rejection_reason).slice(0, 500),
      detail: `Order #${String(order_id).slice(-6)} · ${money}`,
    });

    // Cancel, free the driver and notify the customer — skipped when resuming a refund,
    // because all of this already happened the first time.
    if (!resumeRefund) {
      // Update order status to cancelled with rejection reason
      const statusHistory = order.status_history || [];
      statusHistory.push({
        status: 'cancelled',
        timestamp: new Date().toISOString(),
        note: `Rejected by restaurant: ${rejection_reason}`,
      });

      await base44.asServiceRole.entities.Order.update(order_id, {
        status: 'cancelled',
        rejection_reason,
        status_history: statusHistory,
      });

      console.log(`[REJECT] Order ${order_id} rejected by ${user.email}. Reason: ${rejection_reason}`);

      // A cancelled order must not leave its driver marked busy. Free them unless
      // they are still carrying another live order.
      if (order.driver_id) {
        try {
          const live = await base44.asServiceRole.entities.Order.filter({
            driver_id: order.driver_id,
            status: { $in: ['preparing', 'out_for_delivery'] },
          });
          const driver = (await base44.asServiceRole.entities.Driver.filter({ id: order.driver_id }))?.[0];
          const others = (live || []).filter((o) => o.id !== order_id);
          await base44.asServiceRole.entities.Driver.update(order.driver_id, others.length === 0
            ? { current_order_id: null, is_available: driver?.on_shift !== false }
            : { current_order_id: others[0].id, is_available: false });
        } catch (e) {
          console.error('[REJECT] Driver release failed for order', order_id, e?.message || e);
        }
      }

      // The customer's cancellation message is sent by the "Send Order Status Notifications"
      // workflow (notifyDispatch) when the status changes to cancelled - not from here.
    }

    // ─────────────────────────────────────────────────────────────────────────
    // AUTO-REFUND LOGIC: Only for paid card orders
    // ─────────────────────────────────────────────────────────────────────────

    // Check if payment went through MealDrop's Stripe
    if (!isStripePaid(order)) {
      // A card taken on the restaurant's own card machine (till, kiosk reader)
      // is not in MealDrop's Stripe: it can only be refunded on that machine.
      // (An Uber Eats order also says 'paid_card', but it was paid to Uber.)
      const onMachine = STRIPE_METHODS.includes(order.payment_method) && order.payment_status === 'paid_card' && order.order_source !== 'third_party';
      console.log(`[REJECT] No Stripe refund for ${order_id}: payment_method=${order.payment_method}${onMachine ? ' (card machine)' : ''}`);
      if (onMachine) await record('To be refunded on the card machine');
      return Response.json({
        success: true,
        message: onMachine
          ? 'Order rejected. This card payment was taken on your card machine - refund it there.'
          : 'Order rejected. No refund issued (unpaid or cash payment)',
        refunded: false,
        ...(onMachine ? { refund_on_card_machine: true } : {}),
      });
    }

    const paymentIntentId = order.payment_intent_id;

    // IDEMPOTENCY CHECK: Is there already a PaymentTransaction for this PI?
    const existingPT = await base44.asServiceRole.entities.PaymentTransaction.filter({
      payment_intent_id: paymentIntentId,
    });

    if (existingPT && existingPT.length > 0) {
      const pt = existingPT[0];
      // Check if refund already happened or is in progress
      if (pt.status === 'refunded') {
        console.log(`[REJECT-IDEMPOTENT] PI ${paymentIntentId} already refunded (status=refunded)`);
        await record(`Card already refunded (${pt.refund_id || 'earlier'})`);
        return Response.json({
          success: true,
          message: 'Order rejected. Refund was already issued previously.',
          refunded: true,
          refund_id: pt.refund_id,
        });
      }
      if (pt.status === 'needs_review') {
        console.log(`[REJECT-IDEMPOTENT] PI ${paymentIntentId} in needs_review — blocking retry`);
        await record('CARD NOT REFUNDED: with MealDrop to check');
        return Response.json({
          success: false,
          message: 'Refund already failed and is under manual review. Contact support.',
          refunded: false,
          requires_manual_action: true,
        });
      }
    }

    // Attempt refund with Stripe
    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY'));
    let refundResult = null;
    let refundId = null;
    let refundError = null;

    try {
      const refund = await stripe.refunds.create({
        payment_intent: paymentIntentId,
        reason: 'requested_by_customer',
        metadata: {
          order_id,
          rejection_reason: rejection_reason.slice(0, 200),
          actor_email: user.email,
        },
      }, { idempotencyKey: `reject_refund_${order_id}` });

      refundId = refund.id;
      refundResult = refund;
      console.log(`[REFUND] Success for PI ${paymentIntentId}: refund_id=${refundId}`);
    } catch (stripeErr) {
      if (stripeErr?.code === 'charge_already_refunded') {
        // Already refunded (e.g. by hand in the Stripe dashboard): the customer
        // has their money, so record it as refunded rather than raising an alarm.
        refundId = 'already_refunded';
        console.log(`[REFUND] PI ${paymentIntentId} was already refunded in Stripe`);
      } else {
        refundError = stripeErr.message;
        console.error(`[REFUND] FAILED for PI ${paymentIntentId}: ${stripeErr.message}`);
      }
    }

    const now = new Date().toISOString();

    // Update or create PaymentTransaction record
    if (existingPT && existingPT.length > 0) {
      const pt = existingPT[0];
      // Update existing PT
      if (refundId) {
        // Refund succeeded
        await base44.asServiceRole.entities.PaymentTransaction.update(pt.id, {
          status: 'refunded',
          refund_id: refundId,
          refund_amount: order.total,
          refund_attempted_at: now,
          refund_confirmed_at: now,
          failure_reason: null,
          failure_stage: null,
        });
      } else {
        // Refund failed
        await base44.asServiceRole.entities.PaymentTransaction.update(pt.id, {
          status: 'needs_review',
          failure_reason: `Order rejection refund failed: ${refundError}`,
          refund_attempted_at: now,
        });
      }
    } else {
      // Create new PT record
      try {
        await base44.asServiceRole.entities.PaymentTransaction.create({
          payment_intent_id: paymentIntentId,
          restaurant_id: order.restaurant_id,
          amount: order.total,
          currency: 'gbp',
          order_id,
          status: refundId ? 'refunded' : 'needs_review',
          user_email: order.created_by || null,
          guest_email: order.guest_email || null,
          guest_phone: order.phone || null,
          refund_id: refundId || null,
          refund_amount: order.total,
          failure_reason: refundId ? null : `Rejection refund failed: ${refundError}`,
          refund_attempted_at: now,
          refund_confirmed_at: refundId ? now : null,
          stripe_verified_at: now,
        });
      } catch (ptErr) {
        console.error(`[PT] Failed to create PaymentTransaction: ${ptErr.message}`);
        // Don't block response — record exists conceptually
      }
    }

    // If refund failed, create critical FailureLog + ReconciliationIssue
    if (!refundId) {
      try {
        await base44.asServiceRole.entities.FailureLog.create({
          failure_type: 'refund_initiate',
          severity: 'critical',
          restaurant_id: order.restaurant_id,
          payment_intent_id: paymentIntentId,
          order_id,
          user_email: order.created_by || 'guest',
          guest_email: order.guest_email,
          phone: order.phone,
          error_message: `Order rejection refund failed: ${refundError}`,
          context: {
            http_status: 500,
            order_total: order.total,
            rejection_reason,
            actor_email: user.email,
          },
          alert_triggered: true,
          alert_condition: 'payment_success_order_failed',
        });

        await base44.asServiceRole.entities.ReconciliationIssue.create({
          issue_type: 'refund_failed',
          severity: 'critical',
          status: 'open',
          payment_transaction_id: existingPT?.[0]?.id || 'unknown',
          order_id,
          restaurant_id: order.restaurant_id,
          provider: 'stripe',
          amount: order.total,
          currency: 'gbp',
          detected_at: now,
          detected_by: 'automated_reconciliation',
          metadata: {
            payment_intent_id: paymentIntentId,
            order_number: order.order_number,
            customer_email: order.created_by,
            failure_reason: refundError,
            rejection_reason,
          },
          suggested_action: 'Manual refund via Stripe dashboard or contact support',
          requires_escalation: true,
        });
      } catch (logErr) {
        console.error(`[LOG] Failed to record refund failure: ${logErr.message}`);
      }
    }

    await record(!refundId ? 'CARD REFUND FAILED: with MealDrop to check'
      : refundId === 'already_refunded' ? 'Card already refunded in Stripe' : `Full refund sent to the customer's card (${refundId})`);

    // Return result
    if (refundId) {
      console.log(`[REJECT-SUCCESS] Order ${order_id} rejected and refunded (refund_id=${refundId})`);
      return Response.json({
        success: true,
        message: 'Order rejected and refund issued automatically',
        refunded: true,
        refund_id: refundId,
      });
    } else {
      console.error(
        `[REJECT-FAILED] Order ${order_id} rejected but refund FAILED. Manual review required.`
      );
      return Response.json(
        {
          success: false,
          message: `Order rejected, but automatic refund failed: ${refundError}. Manual review initiated.`,
          refunded: false,
          requires_manual_action: true,
          refund_error: refundError,
        },
        { status: 500 }
      );
    }
  } catch (error) {
    console.error('[rejectOrderWithRefund] Unhandled error:', error);
    return Response.json(
      { error: error.message || 'Order rejection failed' },
      { status: 500 }
    );
  }
});