import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me();

        if (user?.role !== 'admin') {
            return Response.json({ error: 'Forbidden: Admin access required' }, { status: 403 });
        }

        // Get all non-expired earned transactions
        const oldTransactions = await base44.asServiceRole.entities.LoyaltyTransaction.filter({
            transaction_type: 'earned',
            is_expired: false
        });

        const now = new Date();
        const expiredTransactions = oldTransactions.filter(t => {
            // Expire if expires_at is set and has passed
            if (t.expires_at) return new Date(t.expires_at) < now;
            // Fallback: expire if created more than 1 year ago (and no explicit expires_at)
            const oneYearAgo = new Date(now - 365 * 24 * 60 * 60 * 1000);
            return new Date(t.created_date) < oneYearAgo;
        });

        // Old pooled balances were handed back to customers on 3 Dec 2026; their
        // entries are history only and must never expire against anyone.
        const POOL_KEYS = ['service+949a924c-c009-496c-9305-9354a07e4e6b@no-reply.base44.com', 'anonymous'];

        let expiredCount = 0;
        // Points to take off, per balance: the platform-wide (legacy) balance, or
        // a restaurant's own balance on the new loyalty module.
        const toDeduct = new Map();   // "key|scope" -> { key, scope, points }

        for (const transaction of expiredTransactions) {
            await base44.asServiceRole.entities.LoyaltyTransaction.update(transaction.id, {
                is_expired: true
            });
            expiredCount++;
            if (POOL_KEYS.includes(transaction.user_email)) continue;

            const pts = Math.abs(transaction.points || 0);
            if (pts > 0) {
                const scope = transaction.scope_id && transaction.scope_id !== 'legacy_platform' ? transaction.scope_id : null;
                const id = `${transaction.user_email}|${scope || ''}`;
                const row = toDeduct.get(id) || { key: transaction.user_email, scope, points: 0 };
                row.points += pts;
                toDeduct.set(id, row);
            }
        }

        for (const { key, scope, points: pointsToDeduct } of toDeduct.values()) {
            if (scope) {
                const bal = (await base44.asServiceRole.entities.LoyaltyBalance.filter({ loyalty_key: key, restaurant_id: scope }))?.[0];
                if (!bal) continue;
                const deducted = Math.min(pointsToDeduct, Math.max(0, bal.total_points || 0));
                await base44.asServiceRole.entities.LoyaltyBalance.update(bal.id, {
                    total_points: Math.max(0, (bal.total_points || 0) - pointsToDeduct),
                });
                await base44.asServiceRole.entities.LoyaltyTransaction.create({
                    user_email: key, transaction_type: 'expired', points: -deducted,
                    scope_id: scope, source: 'system',
                    description: `${deducted} points expired`,
                });
                continue;
            }
            const userPoints = await base44.asServiceRole.entities.LoyaltyPoints.filter({ user_email: key });
            if (userPoints.length > 0) {
                const loyaltyRecord = userPoints[0];
                // Only what is still in the balance can expire (some may already be spent).
                const deducted = Math.min(pointsToDeduct, Math.max(0, loyaltyRecord.total_points || 0));
                const newTotal = Math.max(0, (loyaltyRecord.total_points || 0) - pointsToDeduct);

                // Tier still based on lifetime earned - expiry doesn't change tier
                const totalEarned = loyaltyRecord.points_earned || 0;
                let tier = 'bronze';
                if (totalEarned >= 3000) tier = 'platinum';
                else if (totalEarned >= 1500) tier = 'gold';
                else if (totalEarned >= 500) tier = 'silver';

                await base44.asServiceRole.entities.LoyaltyPoints.update(loyaltyRecord.id, {
                    total_points: newTotal,
                    tier
                });

                await base44.asServiceRole.entities.LoyaltyTransaction.create({
                    user_email: key,
                    transaction_type: 'expired',
                    points: -deducted,
                    scope_id: 'legacy_platform', source: 'system',
                    description: `${deducted} points expired`
                });
            }
        }

        // Deactivate expired reward coupons - use filter instead of list for efficiency
        const expiredCoupons = await base44.asServiceRole.entities.Coupon.filter({
            is_active: true,
            expires_at: { $lt: now.toISOString() }
        });

        let deactivatedCount = 0;
        for (const coupon of (expiredCoupons || [])) {
            await base44.asServiceRole.entities.Coupon.update(coupon.id, { is_active: false });
            deactivatedCount++;
        }

        return Response.json({
            success: true,
            message: 'Expiration processing complete',
            expired_points_transactions: expiredCount,
            deactivated_coupons: deactivatedCount
        });
    } catch (error) {
        return Response.json({ error: error.message }, { status: 500 });
    }
});