/**
 * loyaltyRepairOnce — TEMPORARY one-off repair (Dec 2026). Delete after use.
 *
 * 1. Hands points stuck in pooled balances (the service account that created
 *    online orders, and "anonymous") back to the customers whose orders earned
 *    them, keyed by the phone on each order. Each order counts ONCE - the pool
 *    holds duplicate "earned" entries for the same order from an old race.
 * 2. Merges the listed account-email balances into the customer's profile phone.
 *
 * Runs only from a workflow (no user session) carrying the one-off token held in
 * the LOYALTY_REPAIR_TOKEN secret. { "mode": "dry_run" } writes nothing.
 * Re-running "apply" is safe: credited orders are marked loyalty_backfilled and
 * spent pool entries are marked is_expired, so nothing is credited twice.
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

const POOL_KEYS = ['service+949a924c-c009-496c-9305-9354a07e4e6b@no-reply.base44.com', 'anonymous'];
const MERGE_ACCOUNTS = [
    'herringtonc88@outlook.com', 'stace_williams@hotmail.co.uk', 'perrinfairchildt@gmail.com',
    'piragazh@gmail.com', 'anna.clark83@live.com', 'scarlettfoxxx88@gmail.com', 'jake-gibson@hotmail.co.uk',
];
const COUNTABLE = ['confirmed', 'preparing', 'ready', 'ready_for_collection', 'out_for_delivery', 'delivered', 'collected', 'completed'];

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        const session = await base44.auth.me().catch(() => null);
        const body = await req.json().catch(() => ({}));
        const expected = Deno.env.get('LOYALTY_REPAIR_TOKEN');
        if (session || !expected || body.token !== expected) {
            return Response.json({ error: 'Forbidden' }, { status: 403 });
        }
        const apply = body.mode === 'apply';
        const E = base44.asServiceRole.entities;
        const report = { mode: apply ? 'apply' : 'dry_run', pools: [], recipients: 0, points_handed_back: 0, merges: [] };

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
                    console.error(`[REPAIR] credit failed for ${r.key}: ${e?.message}`);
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

        // ── 2. Account -> phone merges ──────────────────────────────────────
        for (const email of MERGE_ACCOUNTS) {
            const u = (await E.User.filter({ email }).catch(() => []))?.[0];
            const phoneKey = phoneLoyaltyKey(u?.phone);
            const acc = (await E.LoyaltyPoints.filter({ user_email: email }))?.[0];
            const row = { account: email, phone: phoneKey ? phoneKey.slice(6) : null, points: Math.floor(Number(acc?.total_points || 0)), already_merged: !!acc?.merged_into };
            if (apply && phoneKey) {
                try { Object.assign(row, await mergeAccountIntoPhone(base44, email, phoneKey)); }
                catch (e) { row.error = e?.message || String(e); }
            }
            report.merges.push(row);
        }

        console.log('[REPAIR]', JSON.stringify(report));
        return Response.json(report);
    } catch (error) {
        console.error('[REPAIR] error:', error?.message || error);
        return Response.json({ error: error?.message || 'Repair failed' }, { status: 500 });
    }
});
