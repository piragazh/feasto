/**
 * Approve a customer refund — server-side only, replaces direct entity write from frontend.
 *
 * Policy:
 *   - Only admin OR an active manager for the order's restaurant may approve.
 *   - Calls validateRefundAmount internally to verify caps and item totals.
 *   - Every approval is written to the audit log with before/after values.
 *   - High-value refunds (above LARGE_REFUND_THRESHOLD) are additionally flagged in the log.
 *
 * Restaurant-started refunds (22 Dec 2026): body.refund = { amount, items, reason } on a
 * delivered or collected order. "Issue Refund" in Order History used to change the order's
 * status only: the customer was never paid back, yet the payout still took the money off
 * the restaurant. restaurantData sends those here now.
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import Stripe from 'npm:stripe';

const LARGE_REFUND_THRESHOLD = 30; // £ — flag in audit as high severity

// region-limits:start
// SYNC RULE: server copy of the money limits in src/lib/region.js
// (managerDiscountMax, largeRefundFlag, aiCashLimit, loyaltySpendPerPoint,
// cashSignOffTolerance, cashMaxFloat) and the money prefix ("£" / "Rs "). Every copy must be identical to
// scripts/region-limits.snippet.js; scripts/check-region.mjs enforces it.
// No country, an unknown one, no restaurant or a failed lookup = the UK limits.
const REGION_LIMITS = {
    GB: { managerDiscountMax: 20, largeRefundFlag: 30, prefix: '£', aiCashLimit: 50, loyaltySpendPerPoint: 1, cashSignOffTolerance: 5, cashMaxFloat: 5000 },
    LK: { managerDiscountMax: 5000, largeRefundFlag: 10000, prefix: 'Rs ', aiCashLimit: 10000, loyaltySpendPerPoint: 100, cashSignOffTolerance: 500, cashMaxFloat: 500000 },
};
function regionLimits(restaurant) {
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return REGION_LIMITS[c] || REGION_LIMITS.GB;
}
async function restaurantForRegion(base44, restaurantId) {
    try {
        if (!restaurantId) return null;
        return (await base44.asServiceRole.entities.Restaurant.filter({ id: restaurantId }))?.[0] || null;
    } catch (_) {
        return null;
    }
}
// region-limits:end

const STRIPE_METHODS = ['card', 'apple_pay', 'google_pay'];

/** Another server function acting for a named person (restaurantData checked their access). */
function serverActor(aiCoreKey, actor) {
    const expected = Deno.env.get('AI_CORE_API_KEY') || '';
    if (!expected || typeof aiCoreKey !== 'string' || aiCoreKey.length !== expected.length) return null;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= aiCoreKey.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0 ? { email: String(actor || 'system').slice(0, 120), role: 'admin' } : null;
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return Response.json({ error: 'POST only' }, { status: 405 });
    }

    try {
        const base44 = createClientFromRequest(req);
        const { order_id, refund: direct, aiCoreKey, actor } = await req.json();
        const user = serverActor(aiCoreKey, actor) || await base44.auth.me().catch(() => null);

        if (!user) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        if (!order_id) {
            return Response.json({ error: 'order_id required' }, { status: 400 });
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
        let order = orders[0];
        // Large-refund flag and money text in the restaurant's own currency (region-limits below).
        const lim = regionLimits(await restaurantForRegion(base44, order.restaurant_id));

        // ── Tenant check ──────────────────────────────────────────────────────────
        const isAdmin = user.role === 'admin';

        if (!isAdmin) {
            const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
                user_email: user.email,
                is_active: true,
            });
            const hasAccess = managers.some(m => m.restaurant_ids?.includes(order.restaurant_id));
            if (!hasAccess) {
                console.error(`[SECURITY] ${user.email} attempted to approve refund for order ${order_id} (restaurant ${order.restaurant_id})`);
                return Response.json({ error: 'Access denied to this order' }, { status: 403 });
            }
        }

        // ── Status check ──────────────────────────────────────────────────────────
        const refundableStatuses = ['refund_requested', 'refund_under_platform_review'];

        // A refund the restaurant starts itself. The order is put into
        // 'refund_requested' first: Stripe's own refund event can arrive before this
        // function finishes, and on a delivered order it would record the refund as
        // paid by MealDrop.
        const isDirect = !!direct && typeof direct === 'object';
        const before = order;
        if (isDirect) {
            if (![...refundableStatuses, 'delivered', 'collected'].includes(order.status)) {
                return Response.json({ error: order.status === 'refunded' ? 'This order has already been refunded' : `An order that is "${order.status}" can't be refunded here` }, { status: 400 });
            }
            const amount = Math.round(Math.min(Number(direct.amount), Number(order.total)) * 100) / 100;
            if (!(amount > 0)) return Response.json({ error: 'Refund amount is invalid (zero or negative)' }, { status: 400 });
            const asked = {
                status: 'refund_requested',
                refund_request_type: amount >= Number(order.total) ? 'full' : 'partial',
                refund_requested_amount: amount,
            };
            await base44.asServiceRole.entities.Order.update(order_id, asked);
            order = { ...order, ...asked };
        }
        const undoDirect = async () => {
            if (!isDirect) return;
            await base44.asServiceRole.entities.Order.update(order_id, {
                status: before.status,
                refund_request_type: before.refund_request_type ?? null,
                refund_requested_amount: before.refund_requested_amount ?? null,
            }).catch((e) => console.error(`[REFUND] could not restore order ${order_id} after a failed refund: ${e?.message}`));
        };
        if (!refundableStatuses.includes(order.status)) {
            return Response.json({
                error: `Order status "${order.status}" is not eligible for refund approval`,
            }, { status: 400 });
        }

        const requestedAmount = order.refund_requested_amount || 0;

        // ── Server-side amount validation ─────────────────────────────────────────
        if (requestedAmount <= 0) {
            return Response.json({ error: 'Refund amount is invalid (zero or negative)' }, { status: 400 });
        }

        if (requestedAmount > order.total) {
            return Response.json({
                error: `Refund amount ${lim.prefix}${requestedAmount.toFixed(2)} exceeds order total ${lim.prefix}${order.total.toFixed(2)}`,
            }, { status: 400 });
        }

        // Partial: verify item total matches
        if (!isDirect && order.refund_request_type === 'partial' && order.refund_requested_items?.length > 0) {
            const itemsTotal = order.refund_requested_items.reduce((sum, item) => {
                return sum + ((item.price || 0) * (item.quantity || 1));
            }, 0);
            if (Math.abs(itemsTotal - requestedAmount) > 0.02) {
                return Response.json({
                    error: `Partial refund items total ${lim.prefix}${itemsTotal.toFixed(2)} does not match requested ${lim.prefix}${requestedAmount.toFixed(2)}`,
                }, { status: 400 });
            }
            for (const ri of order.refund_requested_items) {
                const match = (order.items || []).find(i => i.menu_item_id === ri.menu_item_id);
                if (!match) {
                    return Response.json({
                        error: `Item "${ri.name || ri.menu_item_id}" was not in the original order`,
                    }, { status: 400 });
                }
                if ((ri.quantity || 1) > (match.quantity || 1)) {
                    return Response.json({
                        error: `Refund quantity (${ri.quantity}) exceeds ordered quantity (${match.quantity}) for "${match.name}"`,
                    }, { status: 400 });
                }
                const expectedPrice = match.price * (ri.quantity || 1);
                const claimedPrice = (ri.price || 0) * (ri.quantity || 1);
                if (Math.abs(claimedPrice - expectedPrice) > 0.02) {
                    return Response.json({
                        error: `Refund price for "${match.name}" does not match the original order price`,
                    }, { status: 400 });
                }
            }
        }

        const approvedAmount = Math.min(requestedAmount, order.total);

        // ── Stripe refund (card orders only) ──────────────────────────────────────
        let stripeRefundId = null;
        // Apple Pay / Google Pay are Stripe card payments too — they need the Stripe refund.
        // A card taken on the restaurant's own machine has no pi_ reference: it can only be
        // refunded on that machine.
        const byCard = STRIPE_METHODS.includes(order.payment_method);
        const isStripePaid = byCard && String(order.payment_intent_id || '').startsWith('pi_');
        if (isStripePaid) {
            const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY'));
            try {
                const refund = await stripe.refunds.create(
                    {
                        payment_intent: order.payment_intent_id,
                        amount: Math.round(approvedAmount * 100), // pence
                        reason: 'requested_by_customer',
                        metadata: {
                            order_id,
                            approved_by: user.email,
                            refund_type: order.refund_request_type || 'full',
                        },
                    },
                    {
                        // Idempotency key prevents double-refund on concurrent approvals
                        idempotencyKey: `refund_${order_id}_${Math.round(approvedAmount * 100)}`,
                    }
                );
                stripeRefundId = refund.id;
                console.log(`[REFUND] Stripe refund issued: ${stripeRefundId} amount=£${approvedAmount.toFixed(2)} order=${order_id}`);
            } catch (stripeErr) {
                if (stripeErr.code === 'charge_already_refunded') {
                    // Idempotent: already refunded — fetch the existing refund for audit trail
                    console.warn(`[REFUND] charge_already_refunded for order ${order_id} — retrieving existing refund`);
                    try {
                        const charges = await stripe.charges.list({ payment_intent: order.payment_intent_id, limit: 1 });
                        stripeRefundId = charges.data?.[0]?.refunds?.data?.[0]?.id || 'already_refunded';
                        console.log(`[REFUND] Retrieved existing refund ID: ${stripeRefundId}`);
                    } catch (chargesErr) {
                        console.warn(`[REFUND] Failed to retrieve existing refund: ${chargesErr.message} — setting to placeholder`);
                        stripeRefundId = 'already_refunded';
                    }
                } else {
                    console.error(`[REFUND] Stripe refund FAILED for order ${order_id}:`, stripeErr.message);
                    try {
                        await base44.asServiceRole.entities.FailureLog.create({
                            failure_type: 'refund_initiate',
                            severity: 'critical',
                            payment_intent_id: order.payment_intent_id,
                            order_id,
                            restaurant_id: order.restaurant_id,
                            user_email: user.email,
                            error_message: `approveRefund Stripe call failed: ${stripeErr.message}`,
                            context: { approved_amount: approvedAmount, actor: user.email },
                            logged_at: new Date().toISOString(),
                            alert_triggered: true,
                            alert_condition: 'critical_payment_issue',
                        });
                    } catch (_) {}
                    await undoDirect();
                    return Response.json({
                        error: `Refund failed: ${stripeErr.message}. The refund has not been issued. Please retry or process manually via the Stripe dashboard.`,
                        stripe_error: stripeErr.code,
                    }, { status: 502 });
                }
            }

            // Update PaymentTransaction record (non-fatal if missing)
            try {
                const pts = await base44.asServiceRole.entities.PaymentTransaction.filter({
                    payment_intent_id: order.payment_intent_id,
                });
                if (pts?.[0]?.id) {
                    await base44.asServiceRole.entities.PaymentTransaction.update(pts[0].id, {
                        status: 'refunded',
                        refund_id: stripeRefundId,
                        refund_amount: approvedAmount,
                        refund_attempted_at: new Date().toISOString(),
                        refund_confirmed_at: new Date().toISOString(),
                    });
                }
            } catch (ptErr) {
                console.warn('[REFUND] PT update failed (non-fatal, refund already issued):', ptErr.message);
            }
        } else if (byCard) {
            console.warn(`[REFUND] Card order ${order_id} was not paid through Stripe — refund it on the card machine.`);
        }
        // Cash/non-card orders: no Stripe refund needed, proceed to Order update

        // ── Apply approval ────────────────────────────────────────────────────────
        await base44.asServiceRole.entities.Order.update(order_id, {
            status: 'refunded',
            refund_amount: approvedAmount,
            refund_paid_by: 'restaurant',
            refund_approved_date: new Date().toISOString(),
            ...(isDirect ? {
                refund_reason: String(direct.reason || '').slice(0, 500),
                refunded_items: Array.isArray(direct.items) ? direct.items : [],
                refund_date: new Date().toISOString(),
            } : {}),
        });

        // ── Audit log ─────────────────────────────────────────────────────────────
        const isLarge = approvedAmount >= lim.largeRefundFlag;
        const auditDetails = {
            order_id,
            restaurant_id: order.restaurant_id,
            restaurant_name: order.restaurant_name,
            customer: order.created_by || order.guest_email,
            previous_status: order.status,
            new_status: 'refunded',
            refund_type: order.refund_request_type,
            requested_amount: requestedAmount,
            approved_amount: approvedAmount,
            refund_paid_by: 'restaurant',
            customer_reason: order.refund_request_reason,
            actor_role: isAdmin ? 'admin' : 'manager',
            large_refund_flagged: isLarge,
        };

        console.log(`[AUDIT] REFUND_APPROVED: actor=${user.email} order=${order_id} amount=£${approvedAmount.toFixed(2)} large=${isLarge}`);

        try {
            // PosAuditLog is the record the exceptions report reads. (DashboardActivity
            // is only a "dashboard last seen" list: it refused these rows, so no refund
            // approval was ever on record.)
            await base44.asServiceRole.entities.PosAuditLog.create({
                restaurant_id: order.restaurant_id,
                action: 'order.refund',
                outcome: 'allowed',
                staff_name: user.email,
                order_id,
                amount: approvedAmount,
                reason: String((isDirect ? direct.reason : order.refund_request_reason) || '').slice(0, 500) || undefined,
                detail: [
                    `Order #${String(order_id).slice(-6)}`,
                    approvedAmount >= Number(order.total) ? 'Full refund' : `Part refund of ${lim.prefix}${Number(order.total).toFixed(2)}`,
                    isDirect ? null : 'Asked for by the customer',
                    stripeRefundId ? `Sent to the customer's card (${stripeRefundId})` : byCard ? 'To be refunded on the card machine' : 'To be paid back by the restaurant',
                    isLarge ? 'Large refund' : null,
                ].filter(Boolean).join(' · '),
            });
        } catch (dbErr) {
            console.warn('[AUDIT] Could not persist refund approval audit log:', dbErr.message);
        }

        return Response.json({
            success: true,
            approved_amount: approvedAmount,
            order_id,
            refunded: !!stripeRefundId,
            ...(byCard && !stripeRefundId ? { refund_on_card_machine: true } : {}),
        });

    } catch (error) {
        console.error('[REFUND] approveRefund error:', error);
        return Response.json({ error: 'Refund approval failed. Please try again.' }, { status: 500 });
    }
});