/**
 * loyaltyBackfill — hand points stuck in pooled balances back to the customers
 * who earned them (rewritten Dec 2026).
 *
 * Online orders are created by a service account, and older ones had no
 * customer at all ("anonymous"), so their points were credited to those POOLS
 * instead of the customer. This hands every pooled point back, keyed by the
 * phone on the order that earned it.
 *
 * WHY THE REWRITE
 *   The first version counted every order created by the service account. Orders
 *   since the awarding fix ALREADY earned under the customer's phone, so it would
 *   have credited them twice; and the pool holds duplicate "earned" entries for
 *   the same order (an old race), so the pool total overstates what is owed.
 *   This version reads the pool's OWN entries and counts each order once.
 *
 * ALWAYS DRY RUN FIRST - admin only (Super Admin > Loyalty Program > Top Customers)
 *   { "dry_run": true }                    -> report only, writes NOTHING (default)
 *   { "dry_run": false, "confirm": "YES" } -> hands the points back
 *
 * SAFE TO RE-RUN: credited orders are marked loyalty_backfilled and spent pool
 * entries are marked is_expired, so nothing is ever credited twice. The pools
 * are kept (at zero) with an entry explaining the clear-out.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// Loyalty phone identity: MIRROR of src/lib/loyalty-identity.js.
function normalizeUkPhone(phone) {
    let digits = String(phone ?? '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('44') && digits.length >= 11) {
        digits = '0' + digits.slice(2);
    }
    if (digits.length === 10 && digits.startsWith('7')) {
        digits = '0' + digits;
    }
    return digits.length >= 9 ? digits : '';
}

function phoneLoyaltyKey(phone) {
    const n = normalizeUkPhone(phone);
    return n ? `phone:${n}` : null;
}


const POOL_KEYS = ['service+949a924c-c009-496c-9305-9354a07e4e6b@no-reply.base44.com', 'anonymous'];
// Points were only ever awarded on completion; a refunded or cancelled order earns nothing.
const COUNTABLE = ['confirmed', 'preparing', 'ready_for_collection', 'out_for_delivery', 'delivered', 'collected', 'refund_rejected_by_restaurant'];

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me().catch(() => null);
        if (!user || user.role !== 'admin') {
            return Response.json({ error: 'Admin only' }, { status: 403 });
        }
        const body = await req.json().catch(() => ({}));
        const apply = body.dry_run === false;
        if (apply && body.confirm !== 'YES') {
            return Response.json({ error: 'Set confirm:"YES" to hand the points back' }, { status: 400 });
        }
        const E = base44.asServiceRole.entities;
        const report = { dry_run: !apply, pools: [], recipients: 0, points_handed_back: 0 };

        // ── 1. Pools ────────────────────────────────────────────────────────
        const byPhone = new Map();
        const spentTxIds = [];
        for (const poolKey of POOL_KEYS) {
            const txs = ((await E.LoyaltyTransaction.filter({ user_email: poolKey, transaction_type: 'earned' }, 'created_date', 5000)) || [])
                .filter(t => !t.is_expired);
            const firstPerOrder = new Map();
            for (const t of txs) {
                spentTxIds.push(t.id);
                if (t.order_id && !firstPerOrder.has(t.order_id)) firstPerOrder.set(t.order_id, t);
            }
            const ids = [...firstPerOrder.keys()];
            const orders = new Map();
            for (let i = 0; i < ids.length; i += 100) {
                const chunk = await E.Order.filter({ id: { $in: ids.slice(i, i + 100) } }, '-created_date', 200);
                for (const o of chunk || []) orders.set(o.id, o);
            }
            const pool = { key: poolKey, entries: txs.length, distinct_orders: ids.length,
                           points_in_entries: txs.reduce((s, t) => s + Math.floor(Number(t.points || 0)), 0),
                           counted_points: 0, skipped: { order_missing: 0, not_completed: 0, already_done: 0, no_phone: 0 } };
            for (const [orderId, t] of firstPerOrder) {
                const o = orders.get(orderId);
                if (!o) { pool.skipped.order_missing++; continue; }
                if (o.loyalty_backfilled) { pool.skipped.already_done++; continue; }
                if (!COUNTABLE.includes(o.status)) { pool.skipped.not_completed++; continue; }
                const key = phoneLoyaltyKey(o.phone ?? o.customer_phone ?? o.guest_phone);
                if (!key) { pool.skipped.no_phone++; continue; }
                const pts = Math.max(0, Math.floor(Number(t.points || 0)));
                const row = byPhone.get(key) || { key, points: 0, orders: [], latest: null };
                row.points += pts;
                row.orders.push(orderId);
                if (!row.latest || new Date(o.created_date) > new Date(row.latest)) row.latest = o.created_date;
                byPhone.set(key, row);
                pool.counted_points += pts;
            }
            const rec = (await E.LoyaltyPoints.filter({ user_email: poolKey }))?.[0];
            pool.balance_before = Math.floor(Number(rec?.total_points || 0));
            pool.record_id = rec?.id || null;
            report.pools.push(pool);
        }
        const recipients = [...byPhone.values()].sort((a, b) => b.points - a.points);
        report.recipients = recipients.length;
        report.points_handed_back = recipients.reduce((s, r) => s + r.points, 0);
        report.top = recipients.slice(0, 15).map(r => ({ phone: r.key.slice(6), points: r.points, orders: r.orders.length }));

        if (apply) {
            let credited = 0, failed = 0;
            for (const r of recipients) {
                try {
                    const rec = (await E.LoyaltyPoints.filter({ user_email: r.key }))?.[0];
                    if (rec) {
                        await E.LoyaltyPoints.update(rec.id, {
                            total_points: Math.floor(Number(rec.total_points || 0)) + r.points,
                            points_earned: Math.floor(Number(rec.points_earned || 0)) + r.points,
                            orders_count: Math.floor(Number(rec.orders_count || 0)) + r.orders.length,
                        });
                    } else {
                        await E.LoyaltyPoints.create({
                            user_email: r.key, phone: r.key.slice(6),
                            total_points: r.points, points_earned: r.points, points_redeemed: 0,
                            orders_count: r.orders.length, tier: 'bronze',
                        });
                    }
                    const expires = new Date(new Date(r.latest || Date.now()).getTime() + 365 * 86400000);
                    await E.LoyaltyTransaction.create({
                        user_email: r.key, transaction_type: 'earned', points: r.points,
                        expires_at: (expires > new Date() ? expires : new Date(Date.now() + 30 * 86400000)).toISOString(),
                        description: `Points from ${r.orders.length} earlier order(s) that had not reached your balance`,
                    });
                    for (const id of r.orders) await E.Order.update(id, { loyalty_backfilled: true });
                    credited += r.points;
                } catch (e) {
                    failed++;
                    console.error(`[BACKFILL] credit failed for ${r.key}: ${e?.message}`);
                }
            }
            if (!failed) {
                for (const id of spentTxIds) await E.LoyaltyTransaction.update(id, { is_expired: true });
                for (const p of report.pools) {
                    if (!p.record_id) continue;
                    await E.LoyaltyPoints.update(p.record_id, { total_points: 0 });
                    await E.LoyaltyTransaction.create({
                        user_email: p.key, transaction_type: 'expired', points: -p.balance_before,
                        description: `Pooled balance cleared: ${p.counted_points} points handed back to customers by phone; the rest were duplicate or unattributable entries`,
                    });
                }
            }
            report.credited = credited;
            report.credit_failures = failed;
        }

        console.log(`[BACKFILL] ${apply ? 'applied' : 'dry run'} by ${user.email}:`, JSON.stringify(report));
        return Response.json(report);
    } catch (error) {
        console.error('[BACKFILL] error:', error?.message || error);
        return Response.json({ error: error?.message || 'Repair failed' }, { status: 500 });
    }
});
