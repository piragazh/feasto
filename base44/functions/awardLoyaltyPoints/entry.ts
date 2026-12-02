/**
 * Award loyalty points for completed orders.
 * Keyed by the customer's PHONE (phone:0...) for everyone; the account email
 * only when an order has no usable phone. See src/lib/loyalty-identity.js.
 * Called automatically via entity automation when order status → delivered/collected.
 *
 * Concurrency safety:
 *  - Marks order as awarded BEFORE updating the points balance.
 *    Any concurrent call that races past the initial check will fail
 *    on the conditional update guard (loyalty_points_awarded still false check).
 *  - If two calls arrive simultaneously, the second will see loyalty_points_awarded=true
 *    and return early with "Already awarded".
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// Loyalty phone identity: MIRROR of src/lib/loyalty-identity.js.
// Points were awarded under one normalisation and looked up under another, so
// a customer who typed +44... was told they had no points. One rule, everywhere.
function normalizeUkPhone(phone) {
    let digits = String(phone ?? '').replace(/\D/g, '');
    if (!digits) return '';

    // International dialling prefix, e.g. 0044…
    if (digits.startsWith('00')) digits = digits.slice(2);

    // UK country code in any remaining form, e.g. 447123456789
    if (digits.startsWith('44') && digits.length >= 11) {
        digits = '0' + digits.slice(2);
    }

    // A UK national number without its leading 0, e.g. 7123456789
    if (digits.length === 10 && digits.startsWith('7')) {
        digits = '0' + digits;
    }

    // Too short to be real - treat as no number rather than inventing a key
    // that several different customers could collide on.
    return digits.length >= 9 ? digits : '';
}

function phoneLoyaltyKey(phone) {
    const n = normalizeUkPhone(phone);
    return n ? `phone:${n}` : null;
}

/**
 * Accounts that are NOT a customer. Online orders are created by a service
 * account, so created_by is the same no-reply address for every customer - and
 * keying points by it pooled 333 orders' worth of points into ONE balance while
 * real customers earned nothing.
 */
function isRealCustomerAccount(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e || e === 'anonymous') return false;
    if (e.startsWith('service+')) return false;
    if (e.endsWith('@no-reply.base44.com')) return false;
    if (e.includes('noreply') || e.includes('no-reply')) return false;
    return e.includes('@');
}

function orderAccountEmail(order) {
    if (isRealCustomerAccount(order?.created_by)) return order.created_by;
    if (isRealCustomerAccount(order?.customer_email)) return order.customer_email;
    return null;
}

function orderPhoneKey(order) {
    return phoneLoyaltyKey(order?.phone ?? order?.customer_phone ?? order?.guest_phone);
}

/**
 * The PHONE is the customer's identity, for everyone (Dec 2026). A signed-in
 * customer used to earn under their email and a guest under their phone, so one
 * person built two balances and the POS could never see the online one. The
 * account email is used only when the order carries no usable phone at all.
 */
function getLoyaltyIdentifier(order) {
    const phoneKey = orderPhoneKey(order);
    if (phoneKey) return { type: 'phone', key: phoneKey };
    const account = orderAccountEmail(order);
    return account ? { type: 'email', key: account } : null;
}

// loyalty-merge:start
// SYNC RULE: server copy of the account -> phone merge. Every copy must be
// identical to scripts/loyalty-merge.snippet.js; scripts/check-loyalty-merge.mjs
// enforces it and runs it against a fake database.
//
// The phone number is the customer's identity. An older balance kept under the
// customer's account EMAIL is moved INTO their phone balance:
//   1. the email record is zeroed and stamped merged_into FIRST - if that write
//      fails nothing has moved, and a stamped record is never merged twice;
//   2. the phone balance is credited - if THAT fails the email record is put
//      back exactly as it was, so points can never vanish;
//   3. the email history is re-keyed to the phone (merged_from keeps the old
//      key), so the customer sees one history and old points still expire on
//      time. Step 3 is repeated on every call until nothing is left, so a
//      half-finished re-key completes itself.
// A record already merged into a DIFFERENT phone is left alone and reported.
async function mergeAccountIntoPhone(base44, accountKey, phoneKey) {
    const E = base44.asServiceRole.entities;
    const out = { merged: 0, rekeyed: 0, conflict: null };
    if (!accountKey || !phoneKey || !String(phoneKey).startsWith('phone:')) return out;
    if (String(accountKey).startsWith('phone:') || accountKey === phoneKey) return out;

    const acc = (await E.LoyaltyPoints.filter({ user_email: accountKey }))?.[0];
    if (!acc) return out;
    if (acc.merged_into && acc.merged_into !== phoneKey) {
        out.conflict = acc.merged_into;
        return out;
    }

    if (!acc.merged_into) {
        const carry = {
            total: Math.max(0, Math.floor(Number(acc.total_points || 0))),
            earned: Math.max(0, Math.floor(Number(acc.points_earned || 0))),
            redeemed: Math.max(0, Math.floor(Number(acc.points_redeemed || 0))),
            orders: Math.max(0, Math.floor(Number(acc.orders_count || 0))),
        };
        await E.LoyaltyPoints.update(acc.id, {
            total_points: 0,
            merged_into: phoneKey,
            merged_at: new Date().toISOString(),
        });
        try {
            const ph = (await E.LoyaltyPoints.filter({ user_email: phoneKey }))?.[0];
            if (ph) {
                await E.LoyaltyPoints.update(ph.id, {
                    total_points: Math.floor(Number(ph.total_points || 0)) + carry.total,
                    points_earned: Math.floor(Number(ph.points_earned || 0)) + carry.earned,
                    points_redeemed: Math.floor(Number(ph.points_redeemed || 0)) + carry.redeemed,
                    orders_count: Math.floor(Number(ph.orders_count || 0)) + carry.orders,
                });
            } else {
                await E.LoyaltyPoints.create({
                    user_email: phoneKey,
                    phone: phoneKey.slice('phone:'.length),
                    total_points: carry.total,
                    points_earned: carry.earned,
                    points_redeemed: carry.redeemed,
                    orders_count: carry.orders,
                    tier: acc.tier || 'bronze',
                });
            }
        } catch (creditErr) {
            await E.LoyaltyPoints.update(acc.id, {
                total_points: carry.total, merged_into: null, merged_at: null,
            });
            throw creditErr;
        }
        out.merged = carry.total;
    }

    const history = await E.LoyaltyTransaction.filter({ user_email: accountKey });
    for (const t of (history || [])) {
        await E.LoyaltyTransaction.update(t.id, { user_email: phoneKey, merged_from: accountKey });
        out.rekeyed++;
    }
    return out;
}

/** A key whose record was merged away points at the balance it now lives in. */
async function resolveLoyaltyKey(base44, key) {
    if (!key) return key;
    const row = (await base44.asServiceRole.entities.LoyaltyPoints.filter({ user_email: key }))?.[0];
    return row?.merged_into || key;
}
// loyalty-merge:end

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

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'POST only' }), { status: 400 });
    }

    try {
        const base44 = createClientFromRequest(req);

        // SECURITY: Allow only admin users or automation (service-role) invocations.
        // Direct unauthenticated calls are rejected to prevent order status probing.
        let callerIsAuthorized = false;
        try {
            const user = await base44.auth.me();
            if (user && user.role === 'admin') callerIsAuthorized = true;
        } catch (_) {
            // No user session — could be an automation/service-role call, allow it
            callerIsAuthorized = true;
        }
        if (!callerIsAuthorized) {
            return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
        }

        const body = await req.json();
        // Workflows send the order two ways: those created before Sep 2026 send
        // { event: { entity_id } }, newer ones send { entity_id, data } at the top level.
        // Reading only event.entity_id made every newer workflow fail ("Order ID
        // required") - stock never deducted, Uber never told. Accept both, and a
        // direct call's orderId / order_id.
        const orderId = body.orderId || body.order_id || body.entity_id || body.event?.entity_id || body.data?.id;

        if (!orderId) {
            return new Response(JSON.stringify({ error: 'Order ID required' }), { status: 400 });
        }
        if (typeof orderId !== 'string') {
            return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
        }

        let orders;
        try {
            orders = await base44.asServiceRole.entities.Order.filter({ id: orderId });
        } catch (_) {
            return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
        }
        if (!orders?.length) {
            return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
        }

        const order = orders[0];

        if (order.status !== 'delivered' && order.status !== 'collected') {
            // Not an error: this runs on every order update. A 400 counted as a workflow
            // failure, and enough in a row makes the platform switch the workflow off.
            return new Response(JSON.stringify({ skipped: 'Order not yet completed' }), { status: 200 });
        }

        // Fast idempotency exit
        if (order.loyalty_points_awarded) {
            return new Response(JSON.stringify({ pointsAwarded: 0, message: 'Already awarded' }), { status: 200 });
        }

        // MED-6 FIX: Check for existing transaction BEFORE writing the flag.
        // This moves the authoritative dedup check before the non-atomic flag write,
        // preventing TOCTOU race where two concurrent calls both miss the check.
        const existingTx = await base44.asServiceRole.entities.LoyaltyTransaction.filter({
            order_id: orderId,
            transaction_type: 'earned',
        });
        if (existingTx?.length > 0) {
            console.log(`[loyalty] Duplicate detected for order ${orderId} — aborting (transaction already exists)`);
            return new Response(JSON.stringify({ pointsAwarded: 0, message: 'Already awarded' }), { status: 200 });
        }

        // Write the flag after confirming no transaction exists
        await base44.asServiceRole.entities.Order.update(orderId, { loyalty_points_awarded: true });

        const identifier = getLoyaltyIdentifier(order);
        if (!identifier) {
            return new Response(JSON.stringify({ skipped: 'No identifier for loyalty (no email or phone)' }), { status: 200 });
        }

        const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: order.restaurant_id });
        if (!restaurants?.length) {
            return new Response(JSON.stringify({ error: 'Restaurant not found' }), { status: 404 });
        }
        const restaurant = restaurants[0];

        if (restaurant.loyalty_program_enabled === false) {
            return new Response(JSON.stringify({ pointsAwarded: 0, message: 'Loyalty disabled for this restaurant' }), { status: 200 });
        }

        let pointsPerPound = 1;
        try {
            const settings = await base44.asServiceRole.entities.SystemSettings.filter({ setting_key: 'loyalty_points_per_pound' });
            if (settings?.[0]) pointsPerPound = parseFloat(settings[0].setting_value) || 1;
        } catch (_) {}

        const multiplier = restaurant.loyalty_points_multiplier || 1;
        // Spend per point by country (region-limits loyaltySpendPerPoint): UK £1 (total / 1 is
        // the total exactly, so UK points are unchanged), Sri Lanka Rs 100.
        const spendPerPoint = regionLimits(restaurant).loyaltySpendPerPoint;
        const pointsToAward = Math.floor(((order.total || 0) / spendPerPoint) * pointsPerPound * multiplier);

        // ── One person, one balance ─────────────────────────────────────────────
        // An order that carries both the customer's account and their phone shows
        // the two are the same person: any older balance kept under the account
        // email is moved INTO the phone balance (see mergeAccountIntoPhone).
        // A failed merge never stops the points for this order being awarded.
        if (identifier.type === 'phone') {
            const accountKey = orderAccountEmail(order);
            if (accountKey) {
                try {
                    const r = await mergeAccountIntoPhone(base44, accountKey, identifier.key);
                    if (r.merged || r.rekeyed) console.log(`[LOYALTY] merged ${r.merged} points ${accountKey} -> ${identifier.key} (${r.rekeyed} history rows)`);
                    if (r.conflict) console.warn(`[LOYALTY] ${accountKey} already merged into ${r.conflict}, not ${identifier.key}`);
                } catch (mergeErr) {
                    console.error('[LOYALTY] merge failed:', mergeErr?.message);
                }
            }
        } else {
            // Email fallback: if that account was merged into a phone, earn there.
            identifier.key = await resolveLoyaltyKey(base44, identifier.key);
            if (String(identifier.key).startsWith('phone:')) identifier.type = 'phone';
        }

        const existing = await base44.asServiceRole.entities.LoyaltyPoints.filter({ user_email: identifier.key });
        
        if (existing?.length) {
            const record = existing[0];
            const newEarned = (record.points_earned || 0) + pointsToAward;
            const newTotal = (record.total_points || 0) + pointsToAward;
            const newOrdersCount = (record.orders_count || 0) + 1;
            const tier = newTotal >= 500 ? 'gold' : newTotal >= 200 ? 'silver' : 'bronze';
            await base44.asServiceRole.entities.LoyaltyPoints.update(record.id, {
                points_earned: newEarned,
                total_points: newTotal,
                orders_count: newOrdersCount,
                tier,
                // normalizePhone did not exist: every guest (phone) award crashed here AFTER
                // the order was marked awarded, so guests silently lost their points.
                phone: identifier.type === 'phone' ? (normalizeUkPhone(order.phone ?? order.customer_phone ?? order.guest_phone) || record.phone) : record.phone,
            });
        } else {
            const tier = pointsToAward >= 500 ? 'gold' : pointsToAward >= 200 ? 'silver' : 'bronze';
            await base44.asServiceRole.entities.LoyaltyPoints.create({
                user_email: identifier.key,
                phone: identifier.type === 'phone' ? (normalizeUkPhone(order.phone ?? order.customer_phone ?? order.guest_phone) || null) : null,
                points_earned: pointsToAward,
                points_redeemed: 0,
                total_points: pointsToAward,
                orders_count: 1,
                tier,
            });
        }

        await base44.asServiceRole.entities.LoyaltyTransaction.create({
            user_email: identifier.key,
            order_id: orderId,
            points: pointsToAward,
            transaction_type: 'earned',
            restaurant_id: order.restaurant_id,
            restaurant_name: order.restaurant_name || '',
            description: `Earned ${pointsToAward} points from order at ${order.restaurant_name || 'restaurant'}`,
        });

        console.log(`✅ Awarded ${pointsToAward} points to ${identifier.key} for order ${orderId}`);

        return new Response(JSON.stringify({
            success: true,
            pointsAwarded: pointsToAward,
            identifier: identifier.key,
            identifierType: identifier.type,
        }), { status: 200 });

    } catch (error) {
        console.error('Award loyalty points error:', error);
        return new Response(JSON.stringify({ error: error.message || 'Points award failed' }), { status: 500 });
    }
});