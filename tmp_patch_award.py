src_path = 'base44/functions/awardLoyaltyPoints/entry.ts'
out_path = '/tmp/ly/award2.ts'
s = open(src_path).read()

s = s.replace("""        if (!orderId) {
            return new Response(JSON.stringify({ error: 'Order ID required' }), { status: 400 });
        }""", """        if (!orderId) {
            // The 5-minute schedule calls with no order. Not an error: a 400 counts as
            // a workflow failure, and enough in a row switches the workflow off.
            return new Response(JSON.stringify({ skipped: 'No order in this call' }), { status: 200 });
        }""")

a = s.index("        // MED-6 FIX: Check for existing transaction BEFORE writing the flag.")
b = s.index("        console.log(`✅ Awarded ${pointsToAward} points to ${identifier.key} for order ${orderId}`);")

new = r'''        // A completed order is often saved several times in a row (status, payment,
        // printing...), and every save fires this function. Checking "has this
        // order earned yet?" and then writing is not atomic, so two calls running
        // at once both passed the check - the pooled balance holds orders credited
        // up to SIX times. The award is now CLAIMED first (see claimAward): exactly
        // one call wins and only the winner touches the balance.
        const existingTx = await base44.asServiceRole.entities.LoyaltyTransaction.filter({
            order_id: orderId,
            transaction_type: 'earned',
        });
        if (existingTx?.length > 0) {
            return new Response(JSON.stringify({ pointsAwarded: 0, message: 'Already awarded' }), { status: 200 });
        }

        const identifier = getLoyaltyIdentifier(order);
        if (!identifier) {
            await base44.asServiceRole.entities.Order.update(orderId, { loyalty_points_awarded: true });
            return new Response(JSON.stringify({ skipped: 'No identifier for loyalty (no email or phone)' }), { status: 200 });
        }

        const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: order.restaurant_id });
        if (!restaurants?.length) {
            return new Response(JSON.stringify({ error: 'Restaurant not found' }), { status: 404 });
        }
        const restaurant = restaurants[0];

        if (restaurant.loyalty_program_enabled === false) {
            await base44.asServiceRole.entities.Order.update(orderId, { loyalty_points_awarded: true });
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

        // ── Claim the award: exactly one call wins ──────────────────────────────
        const claim = await claimAward(base44, {
            user_email: identifier.key,
            order_id: orderId,
            points: pointsToAward,
            transaction_type: 'earned',
            restaurant_id: order.restaurant_id,
            restaurant_name: order.restaurant_name || '',
            expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
            description: `Earned ${pointsToAward} points from order at ${order.restaurant_name || 'restaurant'}`,
        });
        if (!claim.won) {
            console.log(`[loyalty] order ${orderId}: another call already claimed this award`);
            return new Response(JSON.stringify({ pointsAwarded: 0, message: 'Already awarded' }), { status: 200 });
        }

        try {
            const existing = await base44.asServiceRole.entities.LoyaltyPoints.filter({ user_email: identifier.key });
            if (existing?.length) {
                const record = existing[0];
                const newEarned = (record.points_earned || 0) + pointsToAward;
                await base44.asServiceRole.entities.LoyaltyPoints.update(record.id, {
                    points_earned: newEarned,
                    total_points: (record.total_points || 0) + pointsToAward,
                    orders_count: (record.orders_count || 0) + 1,
                    tier: tierFor(newEarned),
                    // normalizePhone did not exist: every guest (phone) award crashed here AFTER
                    // the order was marked awarded, so guests silently lost their points.
                    phone: identifier.type === 'phone' ? (normalizeUkPhone(order.phone ?? order.customer_phone ?? order.guest_phone) || record.phone) : record.phone,
                });
            } else {
                await base44.asServiceRole.entities.LoyaltyPoints.create({
                    user_email: identifier.key,
                    phone: identifier.type === 'phone' ? (normalizeUkPhone(order.phone ?? order.customer_phone ?? order.guest_phone) || null) : null,
                    points_earned: pointsToAward,
                    points_redeemed: 0,
                    total_points: pointsToAward,
                    orders_count: 1,
                    tier: tierFor(pointsToAward),
                });
            }
        } catch (balanceErr) {
            // The balance was not credited: give the claim back so the next call
            // (the order is saved again, or the schedule) can award it properly.
            try { await base44.asServiceRole.entities.LoyaltyTransaction.delete(claim.id); } catch (_) {}
            throw balanceErr;
        }

        // Shown to the customer on the tracking page ("points from this order").
        try {
            await base44.asServiceRole.entities.Order.update(orderId, {
                loyalty_points_awarded: true,
                loyalty_points_earned: pointsToAward,
            });
        } catch (flagErr) {
            // The claim already stops a second award; the flag is only a fast exit.
            console.warn(`[loyalty] could not flag order ${orderId}: ${flagErr?.message}`);
        }

'''
s = s[:a] + new + s[b:]

helpers = r'''/**
 * Tier by LIFETIME points earned, so spending never demotes anyone. Same
 * thresholds as redeemReward and expireOldPoints (this function used to use the
 * current balance with different numbers, so a tier could flip back and forth).
 */
function tierFor(lifetimeEarned) {
    const e = Number(lifetimeEarned || 0);
    if (e >= 3000) return 'platinum';
    if (e >= 1500) return 'gold';
    if (e >= 500) return 'silver';
    return 'bronze';
}

/**
 * Claim an order's award, so that of several calls running at once exactly ONE
 * credits the balance. Each call writes its own "earned" entry, waits a moment,
 * then reads back every entry for the order: the oldest (ties broken by id) wins.
 * Every call sees the same entries, so they all agree on the winner. Losers
 * delete their own entry and stop.
 */
const CLAIM_SETTLE_MS = 400;
async function claimAward(base44, entry) {
    const T = base44.asServiceRole.entities.LoyaltyTransaction;
    const mine = await T.create(entry);
    await new Promise((r) => setTimeout(r, CLAIM_SETTLE_MS));
    const all = ((await T.filter({ order_id: entry.order_id, transaction_type: 'earned' })) || [])
        .slice()
        .sort((x, y) => String(x.created_date || '').localeCompare(String(y.created_date || '')) || String(x.id).localeCompare(String(y.id)));
    const winner = all[0];
    if (winner && winner.id !== mine.id) {
        try { await T.delete(mine.id); } catch (_) {}
        return { won: false, id: mine.id };
    }
    return { won: true, id: mine.id };
}

'''
s = s.replace("// region-limits:start", helpers + "// region-limits:start", 1)
open(out_path, 'w').write(s)
print('patched', len(s))
