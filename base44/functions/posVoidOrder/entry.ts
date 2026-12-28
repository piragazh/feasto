/**
 * POS Order Void / Cancellation — server-side enforcement
 *
 * Policy:
 *   - Only managers or admins may void a POS order.
 *   - A structured reason code is required.
 *   - Cash orders: void is always permitted by a manager.
 *   - Paid through MealDrop's Stripe (online card, Apple Pay, Google Pay, kiosk
 *     Scan to Pay): the customer is REFUNDED automatically when the order is voided.
 *     (Until 21 Dec 2026 this only set a refund_requested_amount on an order it had
 *     just cancelled - and approveRefund refuses cancelled orders, so the flag led
 *     nowhere and the customer was never refunded.)
 *   - Card taken on the restaurant's own card machine: flagged, refund on the machine.
 *   - Every void is written to the audit log with before/after status.
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import Stripe from 'npm:stripe';

const STRIPE_METHODS = ['card', 'apple_pay', 'google_pay'];
/** Paid through MealDrop's Stripe (a real PaymentIntent, not a card-machine ref). */
const isStripePaid = (o) => STRIPE_METHODS.includes(o?.payment_method) && String(o?.payment_intent_id || '').startsWith('pi_')
    && ['payment_confirmed', 'paid_card'].includes(o?.payment_status);

const VALID_REASON_CODES = [
    'customer_changed_mind',
    'item_unavailable',
    'duplicate_order',
    'payment_issue',
    'operator_error',
    'restaurant_closed',
    'manager_discretion',
    'other',
];

const VOIDABLE_STATUSES = ['pending', 'confirmed', 'preparing'];

// Mirrors src/lib/posPermissions.js. Functions are self-contained on this
// platform, so this is duplicated rather than imported - keep the two in step.
const DEFAULT_ROLE_PERMISSIONS = {
    waiter: ['order.create', 'table.move'],
    cashier: ['order.create', 'payment.take', 'order.edit', 'discount.apply', 'coupon.apply', 'drawer.no_sale', 'table.move'],
    kitchen_staff: [],
    manager: [
        'order.create', 'order.edit', 'order.void', 'payment.take', 'payment.refund',
        'discount.apply', 'discount.over_limit', 'coupon.apply', 'drawer.no_sale',
        'table.move', 'table.merge', 'reports.view', 'eod.run', 'staff.manage', 'settings.manage',
    ],
};

/**
 * Refund a voided Stripe-paid order in full. Safe to repeat (idempotency key;
 * an already-refunded charge counts as done). Never throws.
 */
async function refundVoided(base44, order, actor, reasonCode) {
    const db = base44.asServiceRole.entities;
    const now = new Date().toISOString();
    let refundId = null, error = null;
    try {
        const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY'));
        const r = await stripe.refunds.create(
            { payment_intent: order.payment_intent_id, reason: 'requested_by_customer', metadata: { order_id: order.id, voided_by: String(actor || '').slice(0, 100), reason: reasonCode } },
            { idempotencyKey: `void_refund_${order.id}` },
        );
        refundId = r.id;
    } catch (e) {
        if (e?.code === 'charge_already_refunded') refundId = 'already_refunded';
        else error = e?.message || 'refund failed';
    }
    try {
        const pt = (await db.PaymentTransaction.filter({ payment_intent_id: order.payment_intent_id }))?.[0];
        const fields = refundId
            ? { status: 'refunded', refund_id: refundId, refund_amount: order.total, refund_attempted_at: now, refund_confirmed_at: now }
            : { status: 'needs_review', failure_reason: `Void refund failed: ${error}`, refund_attempted_at: now };
        if (pt) await db.PaymentTransaction.update(pt.id, fields);
        else await db.PaymentTransaction.create({ payment_intent_id: order.payment_intent_id, restaurant_id: order.restaurant_id, order_id: order.id, amount: order.total, currency: 'gbp', ...fields });
    } catch (e) {
        console.warn('[POS-VOID] payment record update failed:', e?.message);
    }
    if (!refundId) {
        console.error(`[POS-VOID] REFUND FAILED order=${order.id} pi=${order.payment_intent_id}: ${error}`);
        try {
            await db.FailureLog.create({
                failure_type: 'refund_initiate', severity: 'critical', restaurant_id: order.restaurant_id,
                payment_intent_id: order.payment_intent_id, order_id: order.id,
                error_message: `Voided order refund failed: ${error}`,
                context: { order_total: order.total, actor, reason: reasonCode },
                logged_at: now, alert_triggered: true, alert_condition: 'critical_payment_issue',
            });
        } catch { /* the void stands either way */ }
    } else {
        console.log(`[POS-VOID] Refunded order=${order.id} pi=${order.payment_intent_id} refund=${refundId}`);
    }
    return { refunded: !!refundId, refund_id: refundId };
}

/**
 * Verify an HMAC-signed token from posVerifyStaffPin or posAuthorizeAction.
 *
 * The UI hides actions a role lacks, but hiding is not enforcement - anyone can
 * call this function directly. This is where the decision is actually made.
 */
async function verifySignedToken(token) {
    try {
        if (!token || typeof token !== 'string') return null;
        const secret = Deno.env.get('STAFF_SESSION_SECRET');
        if (!secret) return null;

        const [body, sig] = token.split('.');
        if (!body || !sig) return null;

        const key = await crypto.subtle.importKey(
            'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
        );
        const expected = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
        const expectedHex = Array.from(new Uint8Array(expected))
            .map(b => b.toString(16).padStart(2, '0')).join('');

        if (expectedHex.length !== sig.length) return null;
        let diff = 0;
        for (let i = 0; i < expectedHex.length; i++) diff |= expectedHex.charCodeAt(i) ^ sig.charCodeAt(i);
        if (diff !== 0) return null;

        const payload = JSON.parse(atob(body));
        if (payload.exp && new Date(payload.exp) < new Date()) return null;
        return payload;
    } catch {
        return null;
    }
}

function roleHasPermission(rolePermissions, role, permission) {
    const map = (rolePermissions && Object.keys(rolePermissions).length > 0)
        ? rolePermissions : DEFAULT_ROLE_PERMISSIONS;
    const granted = map[role];
    return Array.isArray(granted) && granted.includes(permission);
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return Response.json({ error: 'POST only' }, { status: 405 });
    }

    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me();

        if (!user) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { order_id, reason_code, reason_note, staff_session, override, offline_staff_id, voided_at } = await req.json();

        if (!order_id) {
            return Response.json({ error: 'order_id required' }, { status: 400 });
        }

        if (!reason_code || !VALID_REASON_CODES.includes(reason_code)) {
            return Response.json({
                error: 'A valid reason_code is required',
                valid_codes: VALID_REASON_CODES,
            }, { status: 400 });
        }

        // ── Fetch order ───────────────────────────────────────────────────────────
        let orders;
        try {
            orders = await base44.asServiceRole.entities.Order.filter({ id: order_id });
        } catch {
            return Response.json({ error: 'Order not found' }, { status: 404 });
        }
        if (!orders?.length) {
            return Response.json({ error: 'Order not found' }, { status: 404 });
        }
        const order = orders[0];

        // ── Already-terminal guard ────────────────────────────────────────────────
        //
        // There was no check for this, so an order could be voided repeatedly.
        // On a card order each void re-set refund_request_type/amount, producing
        // duplicate refund requests for the same money; on any order it wrote
        // repeated audit entries and could re-cancel an order that had already
        // been settled or refunded.
        if (order.status === 'cancelled') {
            return Response.json({
                error: 'This order has already been voided.',
                already_voided: true,
            }, { status: 409 });
        }
        if (['refunded', 'refund_requested'].includes(order.status)) {
            return Response.json({
                error: 'This order is already in the refund process and cannot be voided.',
            }, { status: 409 });
        }

        // Part of it has been given back at the till (posRefund). Voiding would drop the
        // sale and that refund together, and hand the whole amount back again.
        if (order.refunds?.length) {
            return Response.json({
                error: 'Part of this order has already been refunded, so it can\'t be voided. Use Refund to give back the rest.',
                code: 'PART_REFUNDED',
            }, { status: 409 });
        }

        // ── Staff permission check ────────────────────────────────────────────────
        //
        // Enforced HERE, not in the UI. usePermissionGate hides the Void button
        // from a role that lacks the permission, but anyone can call this endpoint
        // directly - so the decision has to be made server-side or it isn't made
        // at all.
        //
        // Two ways through:
        //   1. The acting staff member's role holds order.void, or
        //   2. A manager authorised it and posAuthorizeAction issued an override
        //      token bound to this permission and this order.
        //
        // If no session token is present at all the check is skipped: the till is
        // still authenticated as the restaurant, and refusing every void because
        // a staff session expired would stop the restaurant trading. The action is
        // recorded as unattributed instead.
        const session = await verifySignedToken(staff_session);
        if (session) {
            const restaurantsForPerm = await base44.asServiceRole.entities.Restaurant.filter({
                id: order.restaurant_id,
            });
            const rolePermissions = restaurantsForPerm?.[0]?.role_permissions;
            const permitted = roleHasPermission(rolePermissions, session.role, 'order.void');

            if (!permitted) {
                const ovr = await verifySignedToken(override);
                const validOverride = ovr
                    && ovr.kind === 'override'
                    && ovr.permission === 'order.void'
                    && ovr.restaurant_id === order.restaurant_id
                    && (!ovr.order_id || ovr.order_id === order_id);

                if (!validOverride) {
                    console.warn(`[POS-VOID] denied: ${session.staff_name} (${session.role}) lacks order.void, no valid override. order=${order_id}`);
                    try {
                        await base44.asServiceRole.entities.PosAuditLog.create({
                            restaurant_id: order.restaurant_id,
                            action: 'order.void',
                            outcome: 'denied',
                            staff_id: session.staff_id,
                            staff_name: session.staff_name,
                            staff_role: session.role,
                            order_id,
                            amount: order.total,
                            detail: 'Attempted void without permission or a valid manager override',
                        });
                    } catch { /* audit failure must not change the decision */ }

                    return Response.json({
                        error: 'You are not permitted to void orders. Ask a manager to authorise it.',
                        requires_override: true,
                        permission: 'order.void',
                    }, { status: 403 });
                }
            }
        }

        // ── Tenant check ──────────────────────────────────────────────────────────
        const isAdmin = user.role === 'admin';

        if (!isAdmin) {
            const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
                user_email: user.email,
                is_active: true,
            });
            const hasAccess = managers.some(m => m.restaurant_ids?.includes(order.restaurant_id));
            if (!hasAccess) {
                console.error(`[SECURITY] ${user.email} attempted void on order ${order_id} (restaurant ${order.restaurant_id})`);
                return Response.json({ error: 'Access denied to this order' }, { status: 403 });
            }
        }

        // ── Voided on a till with no internet ────────────────────────────────────
        // The order was taken and voided before it was ever sent; the till sends both
        // when it is back (POSOfflineSyncBanner). A PIN checked on the till has no
        // signed session, so the staff member is looked up by id - at this restaurant,
        // and for an offline order only. It names them; it grants nothing.
        const said = new Date(voided_at).getTime();
        const offlineVoid = order.offline_created === true && Number.isFinite(said)
            ? new Date(Math.min(Date.now(), Math.max(said, new Date(order.offline_created_at || 0).getTime()))) : null;
        let actor = session;
        if (!actor && offlineVoid && typeof offline_staff_id === 'string' && offline_staff_id) {
            const m = (await base44.asServiceRole.entities.StaffMember.filter({ id: offline_staff_id, restaurant_id: order.restaurant_id }).catch(() => []))?.[0];
            if (m) actor = { staff_id: m.id, staff_name: m.full_name, role: m.role };
        }

        // ── Status guard ──────────────────────────────────────────────────────────
        if (!VOIDABLE_STATUSES.includes(order.status)) {
            return Response.json({
                error: `Cannot void an order with status "${order.status}". Only ${VOIDABLE_STATUSES.join(', ')} orders can be voided.`,
            }, { status: 400 });
        }

        // ── Build update ──────────────────────────────────────────────────────────
        const previousStatus = order.status;

        const updatePayload = {
            status: 'cancelled',
            rejection_reason: `[VOID] ${reason_code}${reason_note ? `: ${reason_note}` : ''}`,
            status_history: [
                ...(order.status_history || []),
                {
                    status: 'cancelled',
                    timestamp: (offlineVoid || new Date()).toISOString(),
                    note: `Voided by ${user.email} — reason: ${reason_code}${reason_note ? ` (${reason_note})` : ''}`,
                },
            ],
        };

        // Card-type payment: refunded below if it went through Stripe, else flagged
        // for a refund on the restaurant's card machine.
        const stripePaid = isStripePaid(order) && order.total > 0;
        const cardPaid = STRIPE_METHODS.includes(order.payment_method) && order.total > 0;
        if (cardPaid) {
            updatePayload.refund_request_type = 'full';
            updatePayload.refund_requested_amount = order.total;
            updatePayload.refund_request_reason = reason_code;
            updatePayload.refund_request_description = `Auto-flagged: order voided at POS by ${user.email}. ${reason_note || ''}`;
            updatePayload.refund_request_date = new Date().toISOString();
        }

        await base44.asServiceRole.entities.Order.update(order_id, updatePayload);

        // ── Refund a Stripe payment straight away ──────────────────────────────────
        let refund = null;
        if (stripePaid) refund = await refundVoided(base44, order, user.email, reason_code);

        // ── Audit log ─────────────────────────────────────────────────────────────
        const auditDetails = {
            order_id,
            restaurant_id: order.restaurant_id,
            previous_status: previousStatus,
            new_status: 'cancelled',
            reason_code,
            reason_note: reason_note || null,
            payment_method: order.payment_method,
            order_total: order.total,
            card_paid: cardPaid,
            flagged_for_refund_review: cardPaid && !refund?.refunded,
            stripe_refund: refund,
            actor_role: isAdmin ? 'admin' : 'manager',
        };

        console.log(`[AUDIT] POS_ORDER_VOIDED: actor=${user.email} order=${order_id} restaurant=${order.restaurant_id} prev_status=${previousStatus} reason=${reason_code} card_paid=${cardPaid}`);

        try {
            await base44.asServiceRole.entities.DashboardActivity.create({
                user_email: user.email,
                action: 'POS_ORDER_VOIDED',
                resource_type: 'Order',
                resource_id: order_id,
                details: JSON.stringify(auditDetails),
                severity: cardPaid ? 'high' : 'warning',
            });
        } catch (dbErr) {
            console.warn('[AUDIT] Could not persist void audit log:', dbErr.message);
        }

        // ── PosAuditLog: the record the exceptions report reads ─────────────────
        //
        // The DashboardActivity entry above is attributed to user.email - the
        // TILL's account - so it records that "the till" voided an order, never
        // which person did. And it lived in a different entity from every other
        // POS audit event, so no single report could show voids alongside the
        // overrides and failed logins that explain them.
        //
        // This records the actual staff member from the verified session, plus
        // whether a manager override was involved. DashboardActivity is kept for
        // any existing consumer.
        try {
            const ovrPayload = override ? await verifySignedToken(override) : null;
            await base44.asServiceRole.entities.PosAuditLog.create({
                restaurant_id: order.restaurant_id,
                action: 'order.void',
                outcome: ovrPayload ? 'overridden' : 'allowed',
                staff_id: actor?.staff_id,
                staff_name: actor?.staff_name,
                staff_role: actor?.role,
                authorised_by_staff_id: ovrPayload?.approver_id,
                authorised_by_name: ovrPayload?.approver_name,
                order_id,
                amount: Number(order.total || 0),
                reason: reason_code,
                detail: [
                    reason_note ? `Note: ${reason_note}` : null,
                    `Previous status: ${previousStatus}`,
                    cardPaid ? 'Card-paid - flagged for refund review' : null,
                    offlineVoid ? `Voided on the till with no internet, before the order was sent (${offlineVoid.toISOString()})` : null,
                    !actor ? 'No staff session - unattributed' : null,
                ].filter(Boolean).join(' · '),
            });
        } catch (auditErr) {
            // Never fail a completed void because the audit write failed.
            console.warn('[AUDIT] Could not persist PosAuditLog void entry:', auditErr?.message);
        }

        return Response.json({
            success: true,
            order_id,
            new_status: 'cancelled',
            card_paid_flagged_for_review: cardPaid && !refund?.refunded,
            refunded: refund?.refunded === true,
            ...(refund && !refund.refunded ? { refund_error: 'The order is voided, but the automatic refund failed. MealDrop has been alerted - do not refund by hand yet.' } : {}),
            ...(cardPaid && !stripePaid && order.order_source !== 'third_party' ? { refund_on_card_machine: true } : {}),
        });

    } catch (error) {
        console.error('[POS-VOID] posVoidOrder error:', error);
        return Response.json({ error: 'Order void failed. Please try again.' }, { status: 500 });
    }
});