/**
 * getMyLoyalty — a signed-in customer's ONE loyalty balance.
 *
 * The phone number is the customer's identity (Dec 2026): what they earned as a
 * guest, signed in, in store or over the phone is one balance. This returns it,
 * with its history and the reward coupons they own, merging any older balance
 * kept under their account email into it first.
 *
 * The profile phone is not verified. That is no new exposure - a balance can
 * already be looked up and spent by phone alone (getGuestLoyaltyPoints,
 * redeemGuestReward) - and the wallet-card SMS link is what will verify it.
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

/**
 * The balance a signed-in customer sees and spends: their profile phone, or the
 * account email only when they have no usable phone. Any older balance under
 * the email is merged into the phone first, so they always see ONE balance.
 */
async function signedInLoyaltyKey(base44, user) {
    const phoneKey = phoneLoyaltyKey(user?.phone);
    if (phoneKey) {
        try {
            await mergeAccountIntoPhone(base44, user.email, phoneKey);
        } catch (e) {
            console.error('[LOYALTY] merge on sign-in failed:', e?.message);
        }
        return phoneKey;
    }
    return await resolveLoyaltyKey(base44, user?.email);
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

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me().catch(() => null);
        if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

        const E = base44.asServiceRole.entities;
        const key = await signedInLoyaltyKey(base44, user);
        if (!key) return Response.json({ key: null, record: null, transactions: [], coupons: [] });

        const record = (await E.LoyaltyPoints.filter({ user_email: key }))?.[0] || null;
        const transactions = ((await E.LoyaltyTransaction.filter({ user_email: key })) || [])
            .sort((a, b) => new Date(b.created_date) - new Date(a.created_date))
            .slice(0, 100);

        // Rewards they own: under the phone, under the account (redeemed before
        // the switch), and the oldest "loyalty_user_<email>" tag.
        const owners = [key, `email:${user.email}`];
        const lists = await Promise.all([
            ...owners.map(o => E.Coupon.filter({ loyalty_owner: o }).catch(() => [])),
            E.Coupon.filter({ restaurant_id: `loyalty_user_${user.email}` }).catch(() => []),
        ]);
        const seen = new Set();
        const coupons = lists.flat().filter(c => c && !seen.has(c.id) && seen.add(c.id))
            .sort((a, b) => new Date(b.created_date) - new Date(a.created_date));

        return Response.json({
            key,
            key_type: key.startsWith('phone:') ? 'phone' : 'email',
            record: record && {
                total_points: Math.floor(Number(record.total_points || 0)),
                points_earned: Math.floor(Number(record.points_earned || 0)),
                points_redeemed: Math.floor(Number(record.points_redeemed || 0)),
                orders_count: Math.floor(Number(record.orders_count || 0)),
                tier: record.tier || 'bronze',
            },
            transactions,
            coupons,
        });
    } catch (error) {
        console.error('[LOYALTY] getMyLoyalty error:', error?.message || error);
        return Response.json({ error: 'Could not load your points' }, { status: 500 });
    }
});
