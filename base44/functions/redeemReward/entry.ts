/**
 * redeemReward — a signed-in customer spends points on a reward.
 *
 * Spends from the customer's ONE balance, keyed by their phone (Dec 2026); the
 * account email only if they have no phone on file. The reward coupon is owned
 * by that same key, so it works at the till or online with that phone.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// Loyalty phone identity: MIRROR of src/lib/loyalty-identity.js.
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

        if (!user) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { reward_id } = await req.json();
        const E = base44.asServiceRole.entities;

        const rewards = await E.LoyaltyReward.filter({ id: reward_id });
        const targetReward = rewards[0];

        if (!targetReward || targetReward.is_active === false) {
            return Response.json({ error: 'Reward not found' }, { status: 404 });
        }

        const key = await signedInLoyaltyKey(base44, user);
        if (!key) {
            return Response.json({ error: 'Insufficient points' }, { status: 400 });
        }

        // CONCURRENCY GUARD: the same reward redeemed by this customer in the
        // last 30 seconds is treated as a double tap.
        const recentTransactions = await E.LoyaltyTransaction.filter({
            user_email: key,
            reward_id: reward_id,
            transaction_type: 'redeemed'
        });
        const veryRecent = (recentTransactions || []).find(t => {
            const age = Date.now() - new Date(t.created_date).getTime();
            return age < 30000;
        });
        if (veryRecent) {
            return Response.json({ error: 'Redemption already in progress. Please wait.' }, { status: 429 });
        }

        // Read the balance at the point of write to catch any race
        const freshRecord = (await E.LoyaltyPoints.filter({ user_email: key }))?.[0];
        const cost = Math.floor(Number(targetReward.points_required || 0));
        if (!freshRecord || Math.floor(Number(freshRecord.total_points || 0)) < cost) {
            return Response.json({ error: 'Insufficient points' }, { status: 400 });
        }

        // Deduct points — tier is based on lifetime earned, not current balance
        const newTotal = Math.floor(Number(freshRecord.total_points || 0)) - cost;
        const totalEarned = freshRecord.points_earned || 0;
        let newTier = 'bronze';
        if (totalEarned >= 3000) newTier = 'platinum';
        else if (totalEarned >= 1500) newTier = 'gold';
        else if (totalEarned >= 500) newTier = 'silver';

        await E.LoyaltyPoints.update(freshRecord.id, {
            total_points: newTotal,
            points_redeemed: (freshRecord.points_redeemed || 0) + cost,
            tier: newTier
        });

        const couponCode = `REWARD-${Date.now()}-${Math.random().toString(36).substring(2, 9).toUpperCase()}`;
        const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();

        let couponDiscountType = 'percentage';
        if (targetReward.reward_type === 'fixed_discount') couponDiscountType = 'fixed';
        else if (targetReward.reward_type === 'percentage_discount') couponDiscountType = 'percentage';
        else if (targetReward.reward_type === 'free_delivery') couponDiscountType = 'fixed'; // handled at checkout level

        // Owned by the same key the points came from: "phone:07..." (or
        // "email:..." for a customer with no phone). Checkout only accepts it on
        // an order from that customer.
        const owner = key.startsWith('phone:') ? key : `email:${key}`;
        try {
            await E.Coupon.create({
                code: couponCode,
                description: `Reward: ${targetReward.name}`,
                discount_type: couponDiscountType,
                discount_value: targetReward.discount_value || 0,
                is_active: true,
                valid_until: expiresAt.split('T')[0],
                expires_at: expiresAt,
                loyalty_owner: owner,
                restaurant_id: targetReward.restaurant_id || null
            });
        } catch (couponErr) {
            // Never take points for a reward that was not created.
            await E.LoyaltyPoints.update(freshRecord.id, {
                total_points: Math.floor(Number(freshRecord.total_points || 0)),
                points_redeemed: freshRecord.points_redeemed || 0,
            });
            console.error(`[LOYALTY] redemption rolled back for ${key}: ${couponErr?.message}`);
            return Response.json({ error: 'Could not create your reward. Your points have not been used.' }, { status: 500 });
        }

        try {
            await E.LoyaltyTransaction.create({
                user_email: key,
                transaction_type: 'redeemed',
                points: cost,
                description: `Redeemed: ${targetReward.name}`,
                reward_id: reward_id
            });
        } catch { /* the coupon exists and points are spent - a missing log entry must not fail it */ }

        return Response.json({
            success: true,
            message: `Successfully redeemed ${targetReward.name}!`,
            new_balance: newTotal,
            reward: targetReward,
            coupon_code: couponCode
        });
    } catch (error) {
        console.error('redeemReward error:', error);
        return Response.json({ error: 'Reward redemption failed. Please try again.' }, { status: 500 });
    }
});
