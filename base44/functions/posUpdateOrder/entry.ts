import { createClientFromRequest } from 'npm:@base44/sdk@0.8.21';

const MANAGER_MAX_PCT   = 20;   // %  — above this requires admin
const MANAGER_MAX_FIXED = 20;   // £  — above this requires admin

const VALID_DISCOUNT_REASON_CODES = [
    'customer_complaint',
    'staff_meal',
    'loyalty_gesture',
    'promotional_event',
    'pricing_error_correction',
    'manager_discretion',
    'other',
];

/**
 * Verify a staff session token from posVerifyStaffPin. Duplicated per function
 * because Base44 functions are self-contained - keep in step with posCreateOrder.
 * Used here only for ATTRIBUTION of edits in the audit log.
 */
async function verifyStaffSession(token, restaurantId) {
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
        const hex = Array.from(new Uint8Array(expected)).map(b => b.toString(16).padStart(2, '0')).join('');
        if (hex.length !== sig.length) return null;
        let diff = 0;
        for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ sig.charCodeAt(i);
        if (diff !== 0) return null;
        const payload = JSON.parse(atob(body));
        if (payload.exp && new Date(payload.exp) < new Date()) return null;
        if (restaurantId && payload.restaurant_id !== restaurantId) return null;
        return payload;
    } catch {
        return null;
    }
}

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

// region-whole:start
// SYNC RULE: server copy of wholeMoney and roundDiscount (src/lib/region.js).
// Every copy must be identical to scripts/region-whole.snippet.js;
// scripts/check-region.mjs enforces it and compares it with region.js.
// Where cash has no small coins (Sri Lanka) a discount worked out from a
// percentage is a whole amount; everywhere else it is to the penny, as before.
const REGION_WHOLE_MONEY = { GB: false, LK: true };
function wholeMoney(restaurant) {
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return REGION_WHOLE_MONEY[c] === true;
}
function roundDiscount(amount, restaurant) {
    const n = Number(amount) || 0;
    return wholeMoney(restaurant) ? Math.round(n) : parseFloat(n.toFixed(2));
}
/** Over the manager's percentage? Compared as the money the till works out: 20% of 12.99 is 2.60, which is allowed. */
function overManagerPct(discount, subtotal, maxPct, restaurant) {
    return subtotal > 0 && discount > roundDiscount((subtotal * maxPct) / 100, restaurant) + 0.001;
}
// region-whole:end

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me();

        if (!user) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { order_id, updates, staff_session } = await req.json();

        if (!order_id || !updates) {
            return Response.json({ error: 'order_id and updates required' }, { status: 400 });
        }

        // CRITICAL TENANT CHECK: fetch the order first and verify ownership
        const orders = await base44.asServiceRole.entities.Order.filter({ id: order_id });
        if (!orders || orders.length === 0) {
            return Response.json({ error: 'Order not found' }, { status: 404 });
        }
        const existingOrder = orders[0];
        // Discount cap and money text in the restaurant's own currency (region-limits below).
        const limitsRestaurant = await restaurantForRegion(base44, existingOrder.restaurant_id);
        const lim = regionLimits(limitsRestaurant);

        if (user.role !== 'admin') {
            const managers = await base44.asServiceRole.entities.RestaurantManager.filter({
                user_email: user.email,
                is_active: true
            });
            const hasAccess = managers.some(m => m.restaurant_ids?.includes(existingOrder.restaurant_id));
            if (!hasAccess) {
                console.error(`[SECURITY] ${user.email} attempted to update order ${order_id} belonging to restaurant ${existingOrder.restaurant_id}`);
                return Response.json({ error: 'Access denied to this order' }, { status: 403 });
            }
        }

        // Strip immutable fields — never allow spoofing of owner or restaurant
        const {
            restaurant_id: _rid,
            created_by: _cb,
            payment_intent_id: _pi,
            idempotency_key: _ik,
            // Financial fields must not be modified directly via posUpdateOrder
            total: _total,
            subtotal: _subtotal,
            platform_commission_amount: _comm,
            restaurant_earnings: _earn,
            // How an order was paid and refunded is decided at checkout and by the
            // refund functions, never by an edit.
            payment_method: _pm,
            order_source: _os,
            refund_amount: _ra,
            refund_paid_by: _rp,
            stripe_fee: _sf,
            kiosk_scan_to_pay: _ksp,
            ...safeUpdates
        } = updates;
        const paidByStripe = ['card', 'apple_pay', 'google_pay'].includes(existingOrder.payment_method)
            && String(existingOrder.payment_intent_id || '').startsWith('pi_');
        if (paidByStripe) {
            delete safeUpdates.payment_status;
            delete safeUpdates.delivery_fee;
            delete safeUpdates.small_order_surcharge;
        }
        if (safeUpdates.status === 'refunded') {
            return Response.json({ error: 'Use Issue Refund in Order History to refund an order.' }, { status: 400 });
        }

        // Cancellation must go through posVoidOrder (has audit + reason requirement)
        if (safeUpdates.status === 'cancelled') {
            return Response.json({
                error: 'Use posVoidOrder to cancel orders. A reason code is required.',
            }, { status: 400 });
        }

        // ── Discount handling with reason code + threshold + audit ───────────────
        // When items or discount change, we recompute subtotal and total server-side.
        // ── Re-price items from the live menu before recomputing ─────────────
        //
        // `total` and `subtotal` are stripped above, but the recompute below used
        // the CLIENT's item.price values - so an edited order could be repriced to
        // anything by sending items with altered prices. posCreateOrder and
        // kioskCreateOrder both verify against the live menu; this path did not.
        //
        // Prices are taken from the MenuItem record (pos_price preferred, matching
        // how the POS prices items). Option surcharges are preserved by keeping any
        // amount the client claims ABOVE the base price only when the item carries
        // customizations - otherwise the base price is used outright.
        // NOTE: does not use hasItemsUpdate - that const is declared below this
        // block, and referencing it here would throw a TDZ ReferenceError.
        if (Array.isArray(safeUpdates.items)) {
            const menuItems = await base44.asServiceRole.entities.MenuItem.filter({
                restaurant_id: existingOrder.restaurant_id,
            });
            const menuMap = new Map(menuItems.map(m => [m.id, m]));

            for (const item of safeUpdates.items) {
                const menuItem = item.menu_item_id ? menuMap.get(item.menu_item_id) : null;
                if (!menuItem) {
                    // Custom / manually-priced line: keep as-is but bound it so a
                    // negative or absurd value cannot pass through.
                    const p = Number(item.price);
                    item.price = Number.isFinite(p) && p >= 0 ? p : 0;
                    continue;
                }
                const basePrice = menuItem.pos_price != null ? menuItem.pos_price : menuItem.price;
                const claimed = Number(item.price);
                const hasCustomisations = item.customizations && Object.keys(item.customizations).length > 0;
                // Allow a surcharge above base only for customised lines, never a
                // reduction below the menu price.
                item.price = (hasCustomisations && Number.isFinite(claimed) && claimed > basePrice)
                    ? claimed
                    : basePrice;
                const qty = Number(item.quantity);
                item.quantity = Number.isInteger(qty) && qty > 0 && qty <= 99 ? qty : 1;
            }
        }

        const hasItemsUpdate = Array.isArray(safeUpdates.items);
        // The Edit window sent the discount with every change, 0 included, and any
        // discount needs a reason: adding an item was refused with a 400. One that
        // has not changed is not an update.
        const sameDiscount = 'discount' in safeUpdates
            && Math.abs((Number(safeUpdates.discount) || 0) - (Number(existingOrder.discount) || 0)) < 0.005;
        if (sameDiscount) { delete safeUpdates.discount; delete safeUpdates.discount_reason_code; }
        const hasDiscountUpdate = 'discount' in safeUpdates;

        if (hasDiscountUpdate) {
            const reasonCode = safeUpdates.discount_reason_code;
            if (!reasonCode || !VALID_DISCOUNT_REASON_CODES.includes(reasonCode)) {
                return Response.json({
                    error: 'A valid discount_reason_code is required when applying a discount',
                    valid_codes: VALID_DISCOUNT_REASON_CODES,
                }, { status: 400 });
            }

            const newDiscount = parseFloat(safeUpdates.discount) || 0;
            if (newDiscount < 0) {
                return Response.json({ error: 'Discount cannot be negative' }, { status: 400 });
            }

            // Compute the discount as a percentage of subtotal for threshold check
            const baseSubtotal = hasItemsUpdate
                ? safeUpdates.items.reduce((sum, item) => sum + (item.price * item.quantity), 0)
                : (existingOrder.subtotal || 0);
            const discountPct = baseSubtotal > 0 ? (newDiscount / baseSubtotal) * 100 : 0;

            const exceedsThreshold = newDiscount > lim.managerDiscountMax || overManagerPct(newDiscount, baseSubtotal, MANAGER_MAX_PCT, limitsRestaurant);
            if (exceedsThreshold && user.role !== 'admin') {
                console.warn(`[POS-ORDER-EDIT] Discount threshold exceeded by ${user.email}: £${newDiscount} (${discountPct.toFixed(1)}%) — requires admin`);
                return Response.json({
                    error: `Discounts above ${lim.prefix}${lim.managerDiscountMax} or ${MANAGER_MAX_PCT}% require admin approval`,
                    requires_admin: true,
                }, { status: 403 });
            }

            // Audit log the discount
            try {
                await base44.asServiceRole.entities.DashboardActivity.create({
                    user_email: user.email,
                    action: 'POS_ORDER_DISCOUNT_EDITED',
                    resource_type: 'Order',
                    resource_id: order_id,
                    details: JSON.stringify({
                        restaurant_id: existingOrder.restaurant_id,
                        order_id,
                        old_discount: existingOrder.discount || 0,
                        new_discount: newDiscount,
                        subtotal: baseSubtotal,
                        reason_code: reasonCode,
                        actor_role: user.role === 'admin' ? 'admin' : 'manager',
                        exceeded_threshold: exceedsThreshold,
                    }),
                    severity: exceedsThreshold ? 'high' : 'info',
                });
            } catch (dbErr) {
                console.warn('[AUDIT] Could not persist POS order edit discount audit log:', dbErr.message);
            }
        }

        // ── Server-side total recompute when items or discount change ─────────────
        if (hasItemsUpdate || hasDiscountUpdate) {
            const finalItems = hasItemsUpdate ? safeUpdates.items : (existingOrder.items || []);
            const recomputedSubtotal = finalItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
            const finalDiscount = hasDiscountUpdate ? (parseFloat(safeUpdates.discount) || 0) : (existingOrder.discount || 0);
            const deliveryFee = existingOrder.delivery_fee || 0;
            const smallOrderSurcharge = existingOrder.small_order_surcharge || 0;
            const recomputedTotal = Math.max(0, recomputedSubtotal + deliveryFee + smallOrderSurcharge - finalDiscount);

            safeUpdates.subtotal = parseFloat(recomputedSubtotal.toFixed(2));
            safeUpdates.total = parseFloat(recomputedTotal.toFixed(2));

            // The customer has already paid this exact amount. Changing the total would
            // pay the restaurant for money never taken, or keep money the customer is
            // owed. Swaps at the same price are fine.
            if (paidByStripe && Math.abs(safeUpdates.total - Number(existingOrder.total || 0)) > 0.005) {
                return Response.json({
                    error: `This order is already paid by card (${lim.prefix}${Number(existingOrder.total || 0).toFixed(2)}), so its total can't change. Refund an item after it's delivered, or cancel it and ask the customer to re-order.`,
                    code: 'PAID_TOTAL_FIXED',
                }, { status: 409 });
            }
        }

        const order = await base44.asServiceRole.entities.Order.update(order_id, safeUpdates);

        // Lightweight audit for status transitions
        if (safeUpdates.status && safeUpdates.status !== existingOrder.status) {
            console.log(`[AUDIT] ORDER_STATUS_CHANGED: actor=${user.email} order=${order_id} from=${existingOrder.status} to=${safeUpdates.status}`);
        }

        // ── Audit the edit ──────────────────────────────────────────────────────
        //
        // Edits were logged only to the console. Changing items on an order after
        // it is placed is a classic way to under-ring a sale (take the money for
        // three items, then edit the order down to two), so it belongs in the
        // exceptions report with who did it and what changed.
        try {
            const staffSession = await verifyStaffSession(staff_session, existingOrder.restaurant_id);
            const changed = Object.keys(safeUpdates).filter(k => k !== 'updated_date');
            const prevTotal = Number(existingOrder.total || 0);
            const newTotal = Number(order?.total ?? prevTotal);
            await base44.asServiceRole.entities.PosAuditLog.create({
                restaurant_id: existingOrder.restaurant_id,
                action: 'order.edit',
                outcome: 'allowed',
                staff_id: staffSession?.staff_id,
                staff_name: staffSession?.staff_name,
                staff_role: staffSession?.role,
                order_id,
                // The CHANGE in value is what matters for review, not the new total.
                amount: Math.round((newTotal - prevTotal) * 100) / 100,
                detail: [
                    `Changed: ${changed.join(', ') || 'nothing'}`,
                    `Total ${lim.prefix}${prevTotal.toFixed(2)} → ${lim.prefix}${newTotal.toFixed(2)}`,
                    !staffSession ? 'No staff session - unattributed' : null,
                ].filter(Boolean).join(' · '),
            });
        } catch (auditErr) {
            console.warn('[AUDIT] Could not persist edit entry:', auditErr?.message);
        }

        return Response.json({ order });
    } catch (error) {
        console.error('[posUpdateOrder] error:', error.message);
        return Response.json({ error: 'Order update failed. Please try again.' }, { status: 500 });
    }
});