/**
 * reverseLoyaltyPoints — take back the points an order earned when it is refunded
 * or cancelled.
 *
 * Until Dec 2026 nothing did this: a refunded order kept its points, so a
 * customer could order, earn, get a refund and spend the points anyway.
 *
 * Runs from the "Reverse Loyalty Points on Refund" workflow whenever an order
 * becomes `refunded` or `cancelled`, whichever path changed it (refund approval,
 * POS, kiosk, Stripe, marketplace cancellation...).
 *
 *   - Full refund or cancellation: all the order's points are taken back.
 *   - Partial refund (refund_amount below the order total): the same share of
 *     the points, rounded down - refund 40% of the order, lose 40% of its points.
 *   - Written as a `reversed` entry (negative points) against the balance the
 *     points went to, so the history explains the change.
 *   - Idempotent: it works out what SHOULD have been reversed so far and only
 *     writes the difference, so a second save, or a partial refund followed by
 *     a full one, never takes points twice.
 *   - Calls running at once (an order is often saved several times) are settled
 *     by a claim, exactly as in awardLoyaltyPoints: the oldest entry wins.
 *   - A balance never goes below zero: if the customer already spent the points,
 *     what is left is taken and the shortfall is logged.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const POOL_KEYS = ['service+949a924c-c009-496c-9305-9354a07e4e6b@no-reply.base44.com', 'anonymous'];
const CLAIM_SETTLE_MS = 400;

const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
const whole = (n) => Math.max(0, Math.floor(Math.abs(Number(n || 0))));
const byAge = (x, y) => String(x.created_date || '').localeCompare(String(y.created_date || '')) || String(x.id).localeCompare(String(y.id));

/**
 * Stamps (loyalty plan phase 3). A cancelled or FULLY refunded order loses the
 * stamps it earned; a partial refund keeps them (a stamp is a whole item or
 * visit). Same rules as the points: only the difference from what is already
 * reversed, claim-protected, and a card never goes below zero.
 */
async function reverseStamps(E, order, orderId) {
    const total = Number(order.total || 0);
    const refunded = Number(order.refund_amount || 0);
    const partial = order.status === 'refunded' && refunded > 0 && total > 0 && refunded < total;
    if (partial) return 0;
    const earned = (await E.LoyaltyTransaction.filter({ order_id: orderId, transaction_type: 'stamp_earned' })) || [];
    let taken = 0;
    for (const e of earned) {
        const target = whole(e.stamps);
        const mineSoFar = async () => ((await E.LoyaltyTransaction.filter({ order_id: orderId, transaction_type: 'stamp_reversed' })) || [])
            .filter(t => t.program_id === e.program_id && t.user_email === e.user_email);
        const already = (await mineSoFar()).reduce((s, t) => s + whole(t.stamps), 0);
        const n = target - already;
        if (n <= 0) continue;
        const mine = await E.LoyaltyTransaction.create({
            user_email: e.user_email, transaction_type: 'stamp_reversed', points: 0, stamps: n,
            program_id: e.program_id, order_id: orderId, restaurant_id: e.restaurant_id,
            restaurant_name: e.restaurant_name || '', scope_id: e.scope_id, source: 'system',
            description: `${n} stamp${n > 1 ? 's' : ''} taken back: the order was ${order.status}`,
        });
        await new Promise((r) => setTimeout(r, CLAIM_SETTLE_MS));
        let running = 0;
        for (const t of (await mineSoFar()).sort(byAge)) { running += whole(t.stamps); if (t.id === mine.id) break; }
        if (running > target) { try { await E.LoyaltyTransaction.delete(mine.id); } catch (_) {} continue; }
        const card = (await E.LoyaltyStampCard.filter({ loyalty_key: e.user_email, program_id: e.program_id }))?.[0];
        if (card) {
            try {
                await E.LoyaltyStampCard.update(card.id, {
                    stamps: Math.max(0, whole(card.stamps) - n),
                    stamps_earned: Math.max(0, whole(card.stamps_earned) - n),
                });
            } catch (err) {
                try { await E.LoyaltyTransaction.delete(mine.id); } catch (_) {}
                throw err;
            }
        }
        taken += n;
    }
    return taken;
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'POST only' }), { status: 400 });
    try {
        const base44 = createClientFromRequest(req);

        // Admins or the workflow (no user session) only.
        let allowed = false;
        try {
            const user = await base44.auth.me();
            if (user && user.role === 'admin') allowed = true;
        } catch (_) {
            allowed = true;
        }
        if (!allowed) return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });

        const body = await req.json().catch(() => ({}));
        const orderId = body.orderId || body.order_id || body.entity_id || body.event?.entity_id || body.data?.id;
        if (!orderId || typeof orderId !== 'string') return ok({ skipped: 'No order in this call' });

        const E = base44.asServiceRole.entities;
        const order = (await E.Order.filter({ id: orderId }))?.[0];
        if (!order) return ok({ skipped: 'Order not found' });
        if (order.status !== 'refunded' && order.status !== 'cancelled') return ok({ skipped: 'Order not refunded or cancelled' });

        let stampsReversed = 0;
        try {
            stampsReversed = await reverseStamps(E, order, orderId);
            if (stampsReversed) console.log(`[LOYALTY] reversed ${stampsReversed} stamps for ${order.status} order ${orderId}`);
        } catch (e) {
            console.error(`[LOYALTY] stamp reversal failed for ${orderId}: ${e?.message}`);
        }

        // What the order earned (customer balances only - points still sitting in
        // an old pool were never the customer's).
        const earned = ((await E.LoyaltyTransaction.filter({ order_id: orderId, transaction_type: 'earned' })) || [])
            .filter(t => !POOL_KEYS.includes(t.user_email));
        if (!earned.length) return ok({ skipped: 'Order earned no points', stampsReversed });
        const earnedPts = earned.reduce((s, t) => s + Math.max(0, Math.floor(Number(t.points || 0))), 0);
        let key = earned[0].user_email;
        // Which balance the points went to: a restaurant on the new loyalty
        // module (LoyaltyBalance), or the platform-wide (legacy) LoyaltyPoints.
        const scope = earned[0].scope_id && earned[0].scope_id !== 'legacy_platform' ? earned[0].scope_id : null;

        // Full or partial.
        const total = Number(order.total || 0);
        const refunded = Number(order.refund_amount || 0);
        const share = order.status === 'refunded' && refunded > 0 && total > 0 && refunded < total ? refunded / total : 1;
        const target = Math.floor(earnedPts * share);

        const reversedSoFar = async () => ((await E.LoyaltyTransaction.filter({ order_id: orderId, transaction_type: 'reversed' })) || []);
        const already = (await reversedSoFar()).reduce((s, t) => s + Math.abs(Math.floor(Number(t.points || 0))), 0);
        const toReverse = target - already;
        if (toReverse <= 0) return ok({ pointsReversed: 0, stampsReversed, message: 'Already reversed' });

        // The balance may have moved since (an email balance merged into the phone).
        if (!scope) {
            const first = (await E.LoyaltyPoints.filter({ user_email: key }))?.[0];
            if (first?.merged_into) key = first.merged_into;
        }

        // ── Claim: of several calls at once, only the oldest entry stands ──────
        const mine = await E.LoyaltyTransaction.create({
            user_email: key,
            transaction_type: 'reversed',
            points: -toReverse,
            order_id: orderId,
            restaurant_id: order.restaurant_id,
            restaurant_name: order.restaurant_name || '',
            scope_id: scope || 'legacy_platform',
            source: 'system',
            description: share < 1
                ? `${toReverse} points taken back: part of the order was refunded`
                : `${toReverse} points taken back: the order was ${order.status}`,
        });
        await new Promise((r) => setTimeout(r, CLAIM_SETTLE_MS));
        const all = (await reversedSoFar())
            .slice()
            .sort((x, y) => String(x.created_date || '').localeCompare(String(y.created_date || '')) || String(x.id).localeCompare(String(y.id)));
        let running = 0;
        for (const t of all) {
            running += Math.abs(Math.floor(Number(t.points || 0)));
            if (t.id === mine.id) break;
        }
        if (running > target) {
            try { await E.LoyaltyTransaction.delete(mine.id); } catch (_) {}
            return ok({ pointsReversed: 0, message: 'Another call already reversed this order' });
        }

        try {
            const rec = scope
                ? (await E.LoyaltyBalance.filter({ loyalty_key: key, restaurant_id: scope }))?.[0]
                : (await E.LoyaltyPoints.filter({ user_email: key }))?.[0];
            const Store = scope ? E.LoyaltyBalance : E.LoyaltyPoints;
            if (rec) {
                const before = Math.floor(Number(rec.total_points || 0));
                if (before < toReverse) {
                    console.warn(`[LOYALTY] order ${orderId}: ${toReverse} points to take back but ${key} has ${before}; balance set to 0`);
                }
                const fullyGone = already === 0 && share === 1;
                await Store.update(rec.id, {
                    total_points: Math.max(0, before - toReverse),
                    points_earned: Math.max(0, Math.floor(Number(rec.points_earned || 0)) - toReverse),
                    orders_count: fullyGone ? Math.max(0, Math.floor(Number(rec.orders_count || 0)) - 1) : rec.orders_count,
                });
            }
        } catch (balanceErr) {
            try { await E.LoyaltyTransaction.delete(mine.id); } catch (_) {}
            throw balanceErr;
        }

        console.log(`[LOYALTY] reversed ${toReverse} points from ${key} for ${order.status} order ${orderId}`);
        return ok({ success: true, pointsReversed: toReverse, stampsReversed, identifier: key });
    } catch (error) {
        console.error('[LOYALTY] reverse error:', error?.message || error);
        return new Response(JSON.stringify({ error: error?.message || 'Reverse failed' }), { status: 500 });
    }
});
