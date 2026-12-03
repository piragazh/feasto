/**
 * loyaltyBackfill — hand points stuck in pooled balances back to the customers
 * who earned them, and keep every customer's share EXACTLY right.
 *
 * Online orders were created by a service account, and older ones had no
 * customer at all ("anonymous"), so their points went to those POOLS instead of
 * the customer. Each pooled order belongs to the phone on that order.
 *
 * HOW IT WORKS - TOTALS, NOT FLAGS (rewritten 3 Dec 2026)
 *   The first run on 3 Dec hit Base44's limit of 140 updates a minute. Customers
 *   whose points HAD been credited were reported as failed, the order flags that
 *   should have stopped a re-run were never written, and pressing the button
 *   again credited them a second time.
 *
 *   So this no longer trusts flags. Every call works out, per phone:
 *     owed     = points of each pooled order, counted ONCE (the pool holds up to
 *                six duplicate entries per order)
 *     credited = every repair credit already on that phone, plus corrections
 *   and writes ONE "adjusted" entry for the difference - negative where a
 *   customer was credited twice, positive where they were missed. Running it
 *   again finds a difference of zero, so it can never double-count.
 *
 *   Work is done in small batches to stay under the rate limit; the admin
 *   screen calls it repeatedly until `remaining` is 0. When nothing is left the
 *   two pools are cleared to zero with an entry explaining why.
 *
 * Admin only.  { "dry_run": true } = report only (default).
 *              { "dry_run": false, "confirm": "YES" } = apply one batch.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// MIRROR of src/lib/loyalty-identity.js
// loyalty-phone:start
// SYNC RULE: server copy of the loyalty phone rule in src/lib/loyalty-identity.js.
// Every copy must be identical to scripts/loyalty-phone.snippet.js;
// scripts/check-loyalty-identity.mjs enforces it and compares every copy with
// the library across UK, Sri Lankan and foreign numbers.
//
// A phone number is the customer's identity, so every place must reduce it to
// the SAME key. `country` is the restaurant's country (Restaurant.country):
//   UK (the default) - unchanged: 07123456789, +44 7123..., 0044..., 7123...
//                      all become 07123456789
//   Sri Lanka        - 0771234567, 771234567, 94771234567, +94 77 123 4567
//                      all become +94771234567
//   Any number typed with + or 00 keeps its own country: +33612345678
// Returns '' for anything too short to be a phone number.
const LOYALTY_PHONE_COUNTRY_CODES = { GB: '44', LK: '94' };
function normalizeUkPhone(phone, country = 'GB') {
    const raw = String(phone ?? '').trim();
    let digits = raw.replace(/\D/g, '');
    if (!digits) return '';
    let international = raw.startsWith('+');
    if (digits.startsWith('00')) { digits = digits.slice(2); international = true; }
    const c = typeof country === 'string' && country.trim() ? country.trim().toUpperCase() : 'GB';

    // UK in any international form stays in the UK national form.
    if (digits.startsWith('44') && digits.length >= 11 && (international || c === 'GB')) {
        digits = '0' + digits.slice(2);
        return digits.length >= 9 ? digits : '';
    }
    // Any other number typed with its country code keeps it.
    if (international) return digits.length >= 8 ? `+${digits}` : '';

    if (c === 'GB') {
        // A UK national number without its leading 0, e.g. 7123456789
        if (digits.length === 10 && digits.startsWith('7')) digits = '0' + digits;
        return digits.length >= 9 ? digits : '';
    }
    const cc = LOYALTY_PHONE_COUNTRY_CODES[c];
    if (!cc) return digits.length >= 9 ? digits : '';   // unknown country: digits as typed
    if (digits.startsWith(cc) && digits.length >= cc.length + 8) return `+${digits}`;
    if (digits.startsWith('0')) digits = digits.slice(1);
    return digits.length >= 7 ? `+${cc}${digits}` : '';
}

function phoneLoyaltyKey(phone, country = 'GB') {
    const n = normalizeUkPhone(phone, country);
    return n ? `phone:${n}` : null;
}
// loyalty-phone:end

const POOL_KEYS = ['service+949a924c-c009-496c-9305-9354a07e4e6b@no-reply.base44.com', 'anonymous'];
// Points were only ever awarded on completion; a refunded or cancelled order earns nothing.
const COUNTABLE = ['confirmed', 'preparing', 'ready_for_collection', 'out_for_delivery', 'delivered', 'collected', 'refund_rejected_by_restaurant'];
const CREDIT_MARK = 'had not reached your balance';   // text of every repair credit
const FIX_MARK = 'Repair correction';                  // text of every correction
const BATCH = 25;                                      // customers per call (2 writes each)

const isRateLimit = (e) => /rate limit|429/i.test(String(e?.message || e));

/** What every phone is owed from the pools, each order counted once. */
async function owedByPhone(E) {
    const owed = new Map();
    const pools = [];
    for (const poolKey of POOL_KEYS) {
        const txs = (await E.LoyaltyTransaction.filter({ user_email: poolKey, transaction_type: 'earned' }, 'created_date', 5000)) || [];
        const firstPerOrder = new Map();
        for (const t of txs) if (t.order_id && !firstPerOrder.has(t.order_id)) firstPerOrder.set(t.order_id, t);
        const ids = [...firstPerOrder.keys()];
        const orders = new Map();
        for (let i = 0; i < ids.length; i += 100) {
            const chunk = await E.Order.filter({ id: { $in: ids.slice(i, i + 100) } }, '-created_date', 200);
            for (const o of chunk || []) orders.set(o.id, o);
        }
        const pool = { key: poolKey, entries: txs.length, distinct_orders: ids.length, owed_points: 0,
                       skipped: { order_missing: 0, not_completed: 0, no_phone: 0 } };
        for (const [orderId, t] of firstPerOrder) {
            const o = orders.get(orderId);
            if (!o) { pool.skipped.order_missing++; continue; }
            if (!COUNTABLE.includes(o.status)) { pool.skipped.not_completed++; continue; }
            const key = phoneLoyaltyKey(o.phone ?? o.customer_phone ?? o.guest_phone);
            if (!key) { pool.skipped.no_phone++; continue; }
            const pts = Math.max(0, Math.floor(Number(t.points || 0)));
            const row = owed.get(key) || { points: 0, orders: 0 };
            row.points += pts;
            row.orders += 1;
            owed.set(key, row);
            pool.owed_points += pts;
        }
        const rec = (await E.LoyaltyPoints.filter({ user_email: poolKey }))?.[0];
        pool.balance_now = Math.floor(Number(rec?.total_points || 0));
        pool.record_id = rec?.id || null;
        pools.push(pool);
    }
    return { owed, pools };
}

/** What every phone has already been credited by the repair (credits + corrections). */
async function creditedByPhone(E) {
    let rows;
    try {
        rows = await E.LoyaltyTransaction.filter({ description: { $regex: `${CREDIT_MARK}|^${FIX_MARK}` } }, 'created_date', 5000);
    } catch (_) {
        // No regex support: read the two kinds and filter here.
        const earned = (await E.LoyaltyTransaction.filter({ transaction_type: 'earned' }, 'created_date', 10000)) || [];
        const adjusted = (await E.LoyaltyTransaction.filter({ transaction_type: 'adjusted' }, 'created_date', 5000)) || [];
        rows = [...earned, ...adjusted];
    }
    const credited = new Map();
    for (const t of rows || []) {
        const d = String(t.description || '');
        const isCredit = t.transaction_type === 'earned' && d.includes(CREDIT_MARK);
        const isFix = t.transaction_type === 'adjusted' && d.startsWith(FIX_MARK);
        if (!isCredit && !isFix) continue;
        const row = credited.get(t.user_email) || { points: 0, orders: 0 };
        row.points += Math.floor(Number(t.points || 0));
        if (isCredit) {
            const m = d.match(/from (\d+) earlier order/);
            row.orders += m ? Number(m[1]) : 0;
        } else {
            row.orders += Math.floor(Number(t.orders_delta || 0));
        }
        credited.set(t.user_email, row);
    }
    return credited;
}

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
            return Response.json({ error: 'Set confirm:"YES" to apply' }, { status: 400 });
        }
        const E = base44.asServiceRole.entities;

        const { owed, pools } = await owedByPhone(E);
        const credited = await creditedByPhone(E);

        const todo = [];
        for (const key of new Set([...owed.keys(), ...credited.keys()])) {
            const o = owed.get(key) || { points: 0, orders: 0 };
            const c = credited.get(key) || { points: 0, orders: 0 };
            const dp = o.points - c.points;
            const dor = o.orders - c.orders;
            if (dp !== 0 || dor !== 0) todo.push({ key, owed: o.points, credited: c.points, dp, dor });
        }
        todo.sort((a, b) => a.dp - b.dp);   // biggest over-credits first

        const poolsToClear = pools.filter(p => p.record_id && p.balance_now > 0);
        const report = {
            dry_run: !apply,
            customers_owed: owed.size,
            points_owed: [...owed.values()].reduce((s, r) => s + r.points, 0),
            to_fix: todo.length,
            over_credited: todo.filter(t => t.dp < 0).length,
            points_to_remove: -todo.filter(t => t.dp < 0).reduce((s, t) => s + t.dp, 0),
            under_credited: todo.filter(t => t.dp > 0).length,
            points_to_add: todo.filter(t => t.dp > 0).reduce((s, t) => s + t.dp, 0),
            pools: pools.map(({ record_id, ...p }) => p),
            pools_to_clear: poolsToClear.length,
            sample: todo.slice(0, 10).map(t => ({ phone: t.key.replace('phone:', ''), owed: t.owed, credited: t.credited, change: t.dp })),
        };
        report.remaining = todo.length + (poolsToClear.length ? 1 : 0);

        if (!apply) return Response.json(report);

        // ── Apply one batch ─────────────────────────────────────────────────
        let fixed = 0, clamped = 0, stoppedByLimit = false;
        for (const t of todo.slice(0, BATCH)) {
            let entry = null;
            try {
                // The correction is recorded first; if the balance write then fails
                // it is removed again, so entries and balance always agree.
                entry = await E.LoyaltyTransaction.create({
                    user_email: t.key,
                    transaction_type: 'adjusted',
                    points: t.dp,
                    orders_delta: t.dor,
                    description: t.dp < 0
                        ? `${FIX_MARK}: ${-t.dp} points that were credited twice on 3 Dec removed`
                        : `${FIX_MARK}: ${t.dp} points from earlier orders added`,
                });
                const rec = (await E.LoyaltyPoints.filter({ user_email: t.key }))?.[0];
                if (rec) {
                    const total = Math.floor(Number(rec.total_points || 0)) + t.dp;
                    if (total < 0) clamped++;
                    await E.LoyaltyPoints.update(rec.id, {
                        total_points: Math.max(0, total),
                        points_earned: Math.max(0, Math.floor(Number(rec.points_earned || 0)) + t.dp),
                        orders_count: Math.max(0, Math.floor(Number(rec.orders_count || 0)) + t.dor),
                    });
                } else if (t.dp > 0) {
                    await E.LoyaltyPoints.create({
                        user_email: t.key, phone: t.key.replace('phone:', ''),
                        total_points: t.dp, points_earned: t.dp, points_redeemed: 0,
                        orders_count: Math.max(0, t.dor), tier: 'bronze',
                    });
                }
                fixed++;
            } catch (e) {
                if (entry) { try { await E.LoyaltyTransaction.delete(entry.id); } catch (_) {} }
                console.error(`[BACKFILL] correction for ${t.key} not applied: ${e?.message}`);
                if (isRateLimit(e)) { stoppedByLimit = true; break; }
            }
        }

        // Pools are cleared only once every customer is right.
        let poolsCleared = 0;
        if (!stoppedByLimit && fixed === todo.length) {
            for (const p of pools) {
                if (!p.record_id || p.balance_now <= 0) continue;
                try {
                    await E.LoyaltyPoints.update(p.record_id, { total_points: 0 });
                    await E.LoyaltyTransaction.create({
                        user_email: p.key, transaction_type: 'expired', points: -p.balance_now,
                        description: `Pooled balance cleared: ${p.owed_points} points belong to customers and were handed back by phone; the rest were duplicate or unattributable entries`,
                    });
                    poolsCleared++;
                } catch (e) {
                    console.error(`[BACKFILL] could not clear pool ${p.key}: ${e?.message}`);
                    if (isRateLimit(e)) { stoppedByLimit = true; break; }
                }
            }
        }

        report.fixed_this_call = fixed;
        report.clamped_at_zero = clamped;
        report.pools_cleared_this_call = poolsCleared;
        report.remaining = (todo.length - fixed) + (poolsToClear.length - poolsCleared);
        report.wait_seconds = report.remaining > 0 ? (stoppedByLimit ? 60 : 20) : 0;
        console.log(`[BACKFILL] batch by ${user.email}: fixed ${fixed}, pools cleared ${poolsCleared}, remaining ${report.remaining}`);
        return Response.json(report);
    } catch (error) {
        console.error('[BACKFILL] error:', error?.message || error);
        return Response.json({ error: error?.message || 'Backfill failed' }, { status: 500 });
    }
});
