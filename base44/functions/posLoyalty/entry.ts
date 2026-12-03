/**
 * posLoyalty — the till's loyalty panel, for restaurants on the new loyalty
 * module (Restaurant.loyalty_v2_enabled).
 *
 *   { action: 'lookup', restaurant_id, phone, subtotal }
 *       The customer's points here and their platform-wide (legacy) points, and
 *       which rewards they can have on this order, each priced for this order.
 *   { action: 'redeem', restaurant_id, phone, reward_id, subtotal }
 *       Spends the points (legacy first, then this restaurant's) and returns a
 *       one-use reward coupon owned by the customer's phone. The till puts it on
 *       the order like any coupon; posCreateOrder checks the owner.
 *   { action: 'redeem', restaurant_id, phone, program_id, subtotal, items }
 *       A full stamp card (loyalty plan phase 3): takes the card's stamps and
 *       returns the same kind of one-use coupon. A free item is the dearest
 *       qualifying item in the basket (capped by the offer's maximum value).
 *   { action: 'cancel', restaurant_id, coupon_code }
 *       The reward was taken off before paying: the coupon is switched off and
 *       every point or stamp goes back where it came from.
 *
 *   `items` is the till basket: [{ menu_item_id, price (each), quantity }].
 *
 * WHO PAYS (loyalty plan D1): this restaurant's points are its own cost; legacy
 * points spent here are paid for by MealDrop (`funded_by: mealdrop`, credited to
 * the restaurant through Finance).
 *
 * Staff only: a signed-in admin, or a manager of this restaurant.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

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

const REWARD_HOURS = 24;
const SETTLE_MS = 300;
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const pts = (n) => Math.max(0, Math.floor(Number(n || 0)));

/** What a reward takes off this order, in money. */
async function rewardValue(E, reward, subtotal) {
    const sub = Math.max(0, Number(subtotal || 0));
    let v = 0;
    if (reward.reward_type === 'fixed_discount') v = Number(reward.discount_value || 0);
    else if (reward.reward_type === 'percentage_discount') v = sub * Math.min(100, Number(reward.discount_value || 0)) / 100;
    else if (reward.reward_type === 'free_item') {
        const item = reward.free_item_id ? (await E.MenuItem.filter({ id: reward.free_item_id }).catch(() => []))?.[0] : null;
        const price = Number(item?.pos_price ?? item?.price ?? 0);
        v = Number(reward.discount_value || 0) > 0 ? Math.min(price || Infinity, Number(reward.discount_value)) : price;
        if (!Number.isFinite(v)) v = 0;
    }
    return round2(Math.min(v, sub));
}

/** The offers (stamp cards) running at a restaurant now. */
async function activePrograms(E, restaurantId) {
    const now = Date.now();
    return ((await E.LoyaltyProgram.filter({ restaurant_id: restaurantId, is_active: true }).catch(() => [])) || [])
        .filter(p => pts(p.stamps_required) > 0
            && (!p.starts_at || Date.parse(p.starts_at) <= now)
            && (!p.ends_at || Date.parse(p.ends_at) > now));
}

/** The customer's card for an offer (the fuller one, should two ever exist). */
async function cardFor(E, key, programId) {
    return ((await E.LoyaltyStampCard.filter({ loyalty_key: key, program_id: programId })) || [])
        .sort((a, b) => pts(b.stamps) - pts(a.stamps))[0] || null;
}

/** What a full stamp card takes off this order, and the item it applies to. */
async function stampRewardValue(E, program, items, subtotal) {
    const sub = Math.max(0, Number(subtotal || 0));
    let v = 0, item = null;
    if (program.reward_type === 'fixed_discount') v = Number(program.reward_value || 0);
    else if (program.reward_type === 'percentage_discount') v = sub * Math.min(100, Number(program.reward_value || 0)) / 100;
    else if (program.reward_type === 'free_item') {
        const ids = new Set(program.type === 'visit' ? (program.reward_item_ids || []) : (program.qualifying_item_ids || []));
        const cats = new Set(program.type === 'visit' ? [] : (program.qualifying_categories || []).map(c => String(c).trim().toLowerCase()).filter(Boolean));
        for (const it of (Array.isArray(items) ? items : [])) {
            if (!it || pts(it.quantity) < 1) continue;
            let ok = ids.has(it.menu_item_id);
            if (!ok && cats.size && it.menu_item_id) {
                const m = (await E.MenuItem.filter({ id: it.menu_item_id }).catch(() => []))?.[0];
                ok = cats.has(String(m?.category || '').trim().toLowerCase());
            }
            const price = Number(it.price || 0);
            if (ok && price > v) { v = price; item = it.name || null; }
        }
        if (Number(program.reward_value || 0) > 0) v = Math.min(v, Number(program.reward_value));
    }
    return { value: round2(Math.min(v, sub)), item };
}

const rewardLabel = (p) => p.reward_type === 'free_item' ? 'Free item'
    : p.reward_type === 'fixed_discount' ? `${p.reward_value} off` : `${p.reward_value}% off`;

Deno.serve(async (req) => {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me().catch(() => null);
        if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

        const body = await req.json().catch(() => ({}));
        const { action, restaurant_id } = body;
        if (!restaurant_id) return Response.json({ error: 'restaurant_id required' }, { status: 400 });
        const E = base44.asServiceRole.entities;

        if (user.role !== 'admin') {
            const managers = await E.RestaurantManager.filter({ user_email: user.email, is_active: true });
            if (!managers.some(m => m.restaurant_ids?.includes(restaurant_id))) {
                return Response.json({ error: 'Access denied to this restaurant' }, { status: 403 });
            }
        }

        const restaurant = (await E.Restaurant.filter({ id: restaurant_id }))?.[0];
        if (!restaurant) return Response.json({ error: 'Restaurant not found' }, { status: 404 });
        if (restaurant.loyalty_v2_enabled !== true) return Response.json({ enabled: false });
        const country = restaurant.country || 'GB';

        const balancesFor = async (key) => {
            const legacy = (await E.LoyaltyPoints.filter({ user_email: key }))?.[0] || null;
            const own = (await E.LoyaltyBalance.filter({ loyalty_key: key, restaurant_id }))?.[0] || null;
            return { legacy, own, legacyPts: pts(legacy?.total_points), ownPts: pts(own?.total_points) };
        };

        // ── Cancel an unused reward ─────────────────────────────────────────
        if (action === 'cancel') {
            const code = String(body.coupon_code || '').trim().toUpperCase();
            const coupon = (await E.Coupon.filter({ code }))?.[0];
            if (!coupon || !coupon.loyalty_owner || coupon.restaurant_id !== restaurant_id) {
                return Response.json({ error: 'Not a loyalty reward from this restaurant' }, { status: 400 });
            }
            if ((coupon.usage_count || 0) > 0) return Response.json({ error: 'That reward has already been used' }, { status: 409 });

            const byType = async (type) => (await E.LoyaltyTransaction.filter({ coupon_code: code, transaction_type: type })) || [];
            const spent = [...await byType('redeemed'), ...await byType('stamp_redeemed')];
            const returns = async () => [...await byType('adjusted'), ...await byType('stamp_adjusted')];
            if ((await returns()).length) return Response.json({ success: true, message: 'Points already returned' });

            // Claim: of two taps, only the oldest set of entries stands.
            const mine = [];
            for (const t of spent) {
                const stamp = t.transaction_type === 'stamp_redeemed';
                mine.push(await E.LoyaltyTransaction.create(stamp ? {
                    user_email: t.user_email, transaction_type: 'stamp_adjusted', points: 0, stamps: pts(t.stamps),
                    program_id: t.program_id, scope_id: t.scope_id, source: 'pos', coupon_code: code,
                    description: `Reward not used: ${pts(t.stamps)} stamps returned`,
                } : {
                    user_email: t.user_email, transaction_type: 'adjusted', points: pts(t.points),
                    scope_id: t.scope_id, source: 'pos', coupon_code: code,
                    description: `Reward not used: ${pts(t.points)} points returned`,
                }));
            }
            await new Promise(r => setTimeout(r, SETTLE_MS));
            const all = (await returns())
                .sort((x, y) => String(x.created_date || '').localeCompare(String(y.created_date || '')) || String(x.id).localeCompare(String(y.id)));
            const winners = new Set(all.slice(0, spent.length).map(t => t.id));
            if (!mine.every(t => winners.has(t.id))) {
                for (const t of mine) { try { await E.LoyaltyTransaction.delete(t.id); } catch (_) {} }
                return Response.json({ success: true, message: 'Points already returned' });
            }

            await E.Coupon.update(coupon.id, { is_active: false });
            for (const t of spent) {
                if (t.transaction_type === 'stamp_redeemed') {
                    const c = await cardFor(E, t.user_email, t.program_id);
                    if (c) await E.LoyaltyStampCard.update(c.id, { stamps: pts(c.stamps) + pts(t.stamps), rewards_redeemed: Math.max(0, pts(c.rewards_redeemed) - 1) });
                    continue;
                }
                const p = pts(t.points);
                if (t.scope_id && t.scope_id !== 'legacy_platform') {
                    const b = (await E.LoyaltyBalance.filter({ loyalty_key: t.user_email, restaurant_id: t.scope_id }))?.[0];
                    if (b) await E.LoyaltyBalance.update(b.id, { total_points: pts(b.total_points) + p, points_redeemed: Math.max(0, pts(b.points_redeemed) - p) });
                } else {
                    const b = (await E.LoyaltyPoints.filter({ user_email: t.user_email }))?.[0];
                    if (b) await E.LoyaltyPoints.update(b.id, { total_points: pts(b.total_points) + p, points_redeemed: Math.max(0, pts(b.points_redeemed) - p) });
                }
            }
            return Response.json({
                success: true,
                points_returned: spent.reduce((s, t) => s + pts(t.points), 0),
                stamps_returned: spent.reduce((s, t) => s + (t.transaction_type === 'stamp_redeemed' ? pts(t.stamps) : 0), 0),
            });
        }

        const key = phoneLoyaltyKey(body.phone, country);
        if (!key) return Response.json({ error: 'Enter the customer\'s phone number' }, { status: 400 });

        const rewards = ((await E.LoyaltyReward.filter({ is_active: true })) || [])
            .filter(r => (!r.restaurant_id || r.restaurant_id === restaurant_id) && r.reward_type !== 'free_delivery');

        // ── Look the customer up ────────────────────────────────────────────
        if (action === 'lookup') {
            const { legacy, own, legacyPts, ownPts } = await balancesFor(key);
            const available = legacyPts + ownPts;
            const priced = [];
            for (const r of rewards) {
                const cost = pts(r.points_required);
                priced.push({
                    id: r.id, name: r.name, description: r.description || '', points_required: cost,
                    reward_type: r.reward_type, value: await rewardValue(E, r, body.subtotal),
                    affordable: available >= cost,
                });
            }
            priced.sort((a, b) => a.points_required - b.points_required);

            const stamp_cards = [];
            for (const p of await activePrograms(E, restaurant_id)) {
                const card = await cardFor(E, key, p.id);
                const have = pts(card?.stamps), need = pts(p.stamps_required);
                const { value, item } = await stampRewardValue(E, p, body.items, body.subtotal);
                stamp_cards.push({
                    program_id: p.id, name: p.name, description: p.description || '', type: p.type,
                    stamps: have, stamps_required: need, ready: have >= need,
                    reward_type: p.reward_type, reward_label: rewardLabel(p), value, item,
                });
            }
            return Response.json({
                stamp_cards,
                enabled: true,
                phone: key.replace('phone:', ''),
                is_new: !legacy && !own && stamp_cards.every(c => c.stamps === 0),
                restaurant_points: ownPts,
                legacy_points: legacyPts,
                available_points: available,
                orders_here: pts(own?.orders_count),
                rewards: priced,
            });
        }

        // ── Spend points on a reward ────────────────────────────────────────
        if (action === 'redeem' && body.program_id) {
            const program = (await activePrograms(E, restaurant_id)).find(p => p.id === body.program_id);
            if (!program) return Response.json({ error: 'That offer is not running here' }, { status: 404 });
            const need = pts(program.stamps_required);

            const recent = ((await E.LoyaltyTransaction.filter({ user_email: key, program_id: program.id, transaction_type: 'stamp_redeemed' })) || [])
                .some(t => Date.now() - new Date(t.created_date).getTime() < 15000);
            if (recent) return Response.json({ error: 'That reward was just applied - check the order' }, { status: 429 });

            const card = await cardFor(E, key, program.id);
            if (!card || pts(card.stamps) < need) {
                return Response.json({ error: `Needs ${need} stamps - the card has ${pts(card?.stamps)}` }, { status: 400 });
            }
            const { value, item } = await stampRewardValue(E, program, body.items, body.subtotal);
            if (value <= 0) {
                return Response.json({ error: program.reward_type === 'free_item' ? 'Add the free item to the order first' : 'This reward takes nothing off this order' }, { status: 400 });
            }

            const undo = [];
            try {
                await E.LoyaltyStampCard.update(card.id, { stamps: pts(card.stamps) - need, rewards_redeemed: pts(card.rewards_redeemed) + 1 });
                undo.push(() => E.LoyaltyStampCard.update(card.id, { stamps: pts(card.stamps), rewards_redeemed: pts(card.rewards_redeemed) }));

                const name = item ? `${program.name}: free ${item}` : `${program.name}: ${rewardLabel(program)}`;
                const code = `LR-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
                const expiresAt = new Date(Date.now() + REWARD_HOURS * 3600 * 1000).toISOString();
                const coupon = await E.Coupon.create({
                    code, description: `Reward: ${name}`,
                    discount_type: 'fixed', discount_value: value,
                    is_active: true, usage_limit: 1, usage_count: 0, per_customer_limit: 1, stackable: false,
                    valid_until: expiresAt.split('T')[0], expires_at: expiresAt,
                    loyalty_owner: key, restaurant_id,
                });
                undo.push(() => E.Coupon.update(coupon.id, { is_active: false }));

                await E.LoyaltyTransaction.create({
                    user_email: key, transaction_type: 'stamp_redeemed', points: 0, stamps: need, program_id: program.id,
                    coupon_code: code, restaurant_id, restaurant_name: restaurant.name || '', scope_id: restaurant_id,
                    funded_by: 'restaurant', source: 'pos', description: `Redeemed at the till: ${name}`,
                });
                console.log(`[LOYALTY] till stamp reward ${code}: ${name} for ${key} at ${restaurant_id}`);
                return Response.json({
                    success: true, coupon_code: code, discount_amount: value, reward_name: name,
                    stamps_used: need, stamps_left: pts(card.stamps) - need,
                });
            } catch (e) {
                for (const u of undo.reverse()) { try { await u(); } catch (_) {} }
                console.error(`[LOYALTY] till stamp reward failed for ${key}: ${e?.message}`);
                return Response.json({ error: 'Could not apply the reward. No stamps were used.' }, { status: 500 });
            }
        }

        if (action === 'redeem') {
            const reward = rewards.find(r => r.id === body.reward_id);
            if (!reward) return Response.json({ error: 'That reward is not available here' }, { status: 404 });
            const cost = pts(reward.points_required);

            // Double tap: the same reward for the same customer a moment ago.
            const recent = ((await E.LoyaltyTransaction.filter({ user_email: key, reward_id: reward.id, transaction_type: 'redeemed' })) || [])
                .some(t => Date.now() - new Date(t.created_date).getTime() < 15000);
            if (recent) return Response.json({ error: 'That reward was just applied - check the order' }, { status: 429 });

            const value = await rewardValue(E, reward, body.subtotal);
            if (value <= 0) return Response.json({ error: 'This reward takes nothing off this order (is the item in the basket?)' }, { status: 400 });

            const { legacy, own, legacyPts, ownPts } = await balancesFor(key);
            if (legacyPts + ownPts < cost) {
                return Response.json({ error: `Needs ${cost} points - the customer has ${legacyPts + ownPts}` }, { status: 400 });
            }
            // Legacy (platform) points first: they are the older ones, and MealDrop pays for them.
            const fromLegacy = Math.min(legacyPts, cost);
            const fromOwn = cost - fromLegacy;

            // Take the points; if anything after this fails they are put back.
            const undo = [];
            try {
                if (fromLegacy > 0) {
                    await E.LoyaltyPoints.update(legacy.id, { total_points: legacyPts - fromLegacy, points_redeemed: pts(legacy.points_redeemed) + fromLegacy });
                    undo.push(() => E.LoyaltyPoints.update(legacy.id, { total_points: legacyPts, points_redeemed: pts(legacy.points_redeemed) }));
                }
                if (fromOwn > 0) {
                    await E.LoyaltyBalance.update(own.id, { total_points: ownPts - fromOwn, points_redeemed: pts(own.points_redeemed) + fromOwn });
                    undo.push(() => E.LoyaltyBalance.update(own.id, { total_points: ownPts, points_redeemed: pts(own.points_redeemed) }));
                }

                const code = `LR-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
                const expiresAt = new Date(Date.now() + REWARD_HOURS * 3600 * 1000).toISOString();
                const coupon = await E.Coupon.create({
                    code, description: `Reward: ${reward.name}`,
                    discount_type: 'fixed', discount_value: value,
                    is_active: true, usage_limit: 1, usage_count: 0, per_customer_limit: 1, stackable: false,
                    valid_until: expiresAt.split('T')[0], expires_at: expiresAt,
                    loyalty_owner: key, restaurant_id,
                });
                undo.push(() => E.Coupon.update(coupon.id, { is_active: false }));

                const base = { user_email: key, transaction_type: 'redeemed', reward_id: reward.id, coupon_code: code,
                               restaurant_id, restaurant_name: restaurant.name || '', source: 'pos',
                               description: `Redeemed at the till: ${reward.name}` };
                if (fromLegacy > 0) await E.LoyaltyTransaction.create({ ...base, points: fromLegacy, scope_id: 'legacy_platform', funded_by: 'mealdrop' });
                if (fromOwn > 0) await E.LoyaltyTransaction.create({ ...base, points: fromOwn, scope_id: restaurant_id, funded_by: 'restaurant' });

                console.log(`[LOYALTY] till redemption ${code}: ${reward.name} for ${key} at ${restaurant_id} (legacy ${fromLegacy}, restaurant ${fromOwn})`);
                return Response.json({
                    success: true, coupon_code: code, discount_amount: value, reward_name: reward.name,
                    legacy_used: fromLegacy, restaurant_used: fromOwn,
                    points_left: legacyPts + ownPts - cost,
                });
            } catch (e) {
                for (const u of undo.reverse()) { try { await u(); } catch (_) {} }
                console.error(`[LOYALTY] till redemption failed for ${key}: ${e?.message}`);
                return Response.json({ error: 'Could not apply the reward. No points were used.' }, { status: 500 });
            }
        }

        return Response.json({ error: 'Unknown action' }, { status: 400 });
    } catch (error) {
        console.error('[LOYALTY] posLoyalty error:', error?.message || error);
        return Response.json({ error: 'Loyalty is unavailable - carry on without it' }, { status: 500 });
    }
});
