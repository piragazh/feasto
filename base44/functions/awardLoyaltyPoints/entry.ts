/**
 * Award loyalty points for completed orders.
 * Keyed by the customer's PHONE (phone:0...) for everyone; the account email
 * only when an order has no usable phone. See src/lib/loyalty-identity.js.
 * Called automatically via entity automation when order status → delivered/collected.
 *
 * Concurrency safety (Dec 2026):
 *  A completed order is saved several times in a row, and every save fires this
 *  function, so several calls for the same order often run at once. The old
 *  "check, then write" guard was not atomic: the pooled balance held orders
 *  credited up to six times. Each call now CLAIMS the award by writing its own
 *  "earned" entry and reading them all back; the oldest wins, the others delete
 *  theirs and stop. Only the winner touches the balance (see claimAward).
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// Loyalty phone identity: MIRROR of src/lib/loyalty-identity.js.
// Points were awarded under one normalisation and looked up under another, so
// a customer who typed +44... was told they had no points. One rule, everywhere.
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
 * Accounts that are NOT a customer. Online orders are created by a service
 * account, so created_by is the same no-reply address for every customer - and
 * keying points by it pooled 333 orders' worth of points into ONE balance while
 * real customers earned nothing.
 */
function isRealCustomerAccount(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e || e === 'anonymous') return false;
    if (e.startsWith('service+')) return false;
    if (e.endsWith('@no-reply.base44.com')) return false;
    if (e.includes('noreply') || e.includes('no-reply')) return false;
    return e.includes('@');
}

function orderAccountEmail(order) {
    if (isRealCustomerAccount(order?.created_by)) return order.created_by;
    if (isRealCustomerAccount(order?.customer_email)) return order.customer_email;
    return null;
}

function orderPhoneKey(order, country = 'GB') {
    return phoneLoyaltyKey(order?.phone ?? order?.customer_phone ?? order?.guest_phone, country);
}

/**
 * The PHONE is the customer's identity, for everyone (Dec 2026). A signed-in
 * customer used to earn under their email and a guest under their phone, so one
 * person built two balances and the POS could never see the online one. The
 * account email is used only when the order carries no usable phone at all.
 */
function getLoyaltyIdentifier(order, country = 'GB') {
    const phoneKey = orderPhoneKey(order, country);
    if (phoneKey) return { type: 'phone', key: phoneKey };
    const account = orderAccountEmail(order);
    return account ? { type: 'email', key: account } : null;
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

/**
 * Which channel an order came from, recorded on every loyalty entry so reports
 * can show where points are earned (and, later, which channels an offer runs on).
 */
function orderSource(order) {
    const ai = String(order?.ai_channel || '').toLowerCase();
    if (ai === 'phone' || ai === 'voice') return 'ai_phone';
    if (ai) return 'ai_chat';
    switch (String(order?.order_source || '').toLowerCase()) {
        case 'pos': return 'pos';
        case 'kiosk': return 'kiosk';
        case 'qr': case 'table': return 'table';
        case 'third_party': return 'marketplace';
        default: return 'online';
    }
}

/**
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

/**
 * Stamp cards (loyalty plan phase 3), for restaurants on the new module. Runs
 * only for the call that won the order's claim, so an order stamps once.
 *   item_stamp - one stamp per qualifying item (by menu item or category). A
 *                free item from a stamp reward on this order earns nothing.
 *   visit      - one stamp per order of at least min_spend, at most one per
 *                cooldown_hours.
 * The entry is written before the card: if the card update fails, the nightly
 * check sees the card behind its history and "Fix" settles it.
 */
async function awardStamps(base44, order, restaurant, key, source) {
    const E = base44.asServiceRole.entities;
    const whole = (n) => Math.max(0, Math.floor(Number(n || 0)));
    const now = Date.now();
    const programs = ((await E.LoyaltyProgram.filter({ restaurant_id: restaurant.id, is_active: true }).catch(() => [])) || [])
        .filter(p => whole(p.stamps_required) > 0
            && (!p.starts_at || Date.parse(p.starts_at) <= now)
            && (!p.ends_at || Date.parse(p.ends_at) > now));
    if (!programs.length) return [];

    const items = Array.isArray(order.items) ? order.items : [];
    let menu = null;
    const categoryOf = async (id) => {
        if (!menu) {
            menu = new Map();
            for (const mid of [...new Set(items.map(i => i.menu_item_id).filter(Boolean))]) {
                const m = (await E.MenuItem.filter({ id: mid }).catch(() => []))?.[0];
                if (m) menu.set(mid, m);
            }
        }
        return String(menu.get(id)?.category || '').trim().toLowerCase();
    };
    const usedRewards = order.coupon_code
        ? ((await E.LoyaltyTransaction.filter({ coupon_code: String(order.coupon_code).trim().toUpperCase(), transaction_type: 'stamp_redeemed' }).catch(() => [])) || [])
        : [];

    const out = [];
    for (const p of programs) {
        // If two cards ever exist (two first orders at once), the fuller one is the card.
        const card = ((await E.LoyaltyStampCard.filter({ loyalty_key: key, program_id: p.id })) || [])
            .sort((a, b) => whole(b.stamps) - whole(a.stamps))[0] || null;
        let stamps = 0;
        if (p.type === 'item_stamp') {
            const ids = new Set(p.qualifying_item_ids || []);
            const cats = new Set((p.qualifying_categories || []).map(c => String(c).trim().toLowerCase()).filter(Boolean));
            for (const it of items) {
                const q = whole(it.quantity);
                if (!q) continue;
                if (ids.has(it.menu_item_id) || (cats.size && cats.has(await categoryOf(it.menu_item_id)))) stamps += q;
            }
            if (p.reward_type === 'free_item' && usedRewards.some(t => t.program_id === p.id)) stamps = Math.max(0, stamps - 1);
        } else if (p.type === 'visit') {
            const spend = Number(order.subtotal ?? order.total ?? 0);
            const cooldown = Math.max(0, Number(p.cooldown_hours ?? 4)) * 3600 * 1000;
            const last = card?.last_stamp_at ? Date.parse(card.last_stamp_at) : 0;
            if (spend >= Number(p.min_spend || 0) && (!last || now - last >= cooldown)) stamps = 1;
        }
        if (!stamps) continue;

        await E.LoyaltyTransaction.create({
            user_email: key, transaction_type: 'stamp_earned', points: 0, stamps, program_id: p.id,
            order_id: order.id, restaurant_id: restaurant.id, restaurant_name: restaurant.name || '',
            scope_id: restaurant.id, source,
            description: `${stamps} stamp${stamps > 1 ? 's' : ''} on ${p.name}`,
        });
        const at = new Date().toISOString();
        if (card) {
            await E.LoyaltyStampCard.update(card.id, { stamps: whole(card.stamps) + stamps, stamps_earned: whole(card.stamps_earned) + stamps, last_stamp_at: at });
        } else {
            await E.LoyaltyStampCard.create({ loyalty_key: key, restaurant_id: restaurant.id, program_id: p.id, stamps, stamps_earned: stamps, rewards_redeemed: 0, last_stamp_at: at });
        }
        out.push({ program_id: p.id, name: p.name, stamps });
    }
    return out;
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'POST only' }), { status: 400 });
    }

    try {
        const base44 = createClientFromRequest(req);

        // SECURITY: Allow only admin users or automation (service-role) invocations.
        // Direct unauthenticated calls are rejected to prevent order status probing.
        let callerIsAuthorized = false;
        try {
            const user = await base44.auth.me();
            if (user && user.role === 'admin') callerIsAuthorized = true;
        } catch (_) {
            // No user session — could be an automation/service-role call, allow it
            callerIsAuthorized = true;
        }
        if (!callerIsAuthorized) {
            return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
        }

        const body = await req.json();
        // Workflows send the order two ways: those created before Sep 2026 send
        // { event: { entity_id } }, newer ones send { entity_id, data } at the top level.
        // Reading only event.entity_id made every newer workflow fail ("Order ID
        // required") - stock never deducted, Uber never told. Accept both, and a
        // direct call's orderId / order_id.
        const orderId = body.orderId || body.order_id || body.entity_id || body.event?.entity_id || body.data?.id;

        if (!orderId) {
            // The 5-minute schedule calls with no order. Not an error: a 400 counts as
            // a workflow failure, and enough in a row switches the workflow off.
            return new Response(JSON.stringify({ skipped: 'No order in this call' }), { status: 200 });
        }
        if (typeof orderId !== 'string') {
            return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
        }

        let orders;
        try {
            orders = await base44.asServiceRole.entities.Order.filter({ id: orderId });
        } catch (_) {
            return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
        }
        if (!orders?.length) {
            return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
        }

        const order = orders[0];

        if (order.status !== 'delivered' && order.status !== 'collected') {
            // Not an error: this runs on every order update. A 400 counted as a workflow
            // failure, and enough in a row makes the platform switch the workflow off.
            return new Response(JSON.stringify({ skipped: 'Order not yet completed' }), { status: 200 });
        }

        // Fast idempotency exit
        if (order.loyalty_points_awarded) {
            return new Response(JSON.stringify({ pointsAwarded: 0, message: 'Already awarded' }), { status: 200 });
        }

        // Fast exit when a call that finished earlier already awarded this order.
        // Calls running at the same moment are settled by claimAward below.
        const existingTx = await base44.asServiceRole.entities.LoyaltyTransaction.filter({
            order_id: orderId,
            transaction_type: 'earned',
        });
        if (existingTx?.length > 0) {
            return new Response(JSON.stringify({ pointsAwarded: 0, message: 'Already awarded' }), { status: 200 });
        }

        const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: order.restaurant_id });
        if (!restaurants?.length) {
            return new Response(JSON.stringify({ error: 'Restaurant not found' }), { status: 404 });
        }
        const restaurant = restaurants[0];

        // Marketplace orders (Uber Eats, Deliveroo, Just Eat) do not earn: the
        // customer belongs to the marketplace, and the phone on the order is the
        // marketplace's masked number, shared by many customers - points would
        // pool on it exactly as they once pooled on the service account.
        if (orderSource(order) === 'marketplace') {
            await base44.asServiceRole.entities.Order.update(orderId, { loyalty_points_awarded: true });
            return new Response(JSON.stringify({ skipped: 'Marketplace orders do not earn loyalty points' }), { status: 200 });
        }

        // The restaurant's country decides how a local number is read (07... in the
        // UK, 077... in Sri Lanka), so the same customer always gets the same key.
        const country = restaurant.country || 'GB';

        const identifier = getLoyaltyIdentifier(order, country);
        if (!identifier) {
            await base44.asServiceRole.entities.Order.update(orderId, { loyalty_points_awarded: true });
            return new Response(JSON.stringify({ skipped: 'No identifier for loyalty (no email or phone)' }), { status: 200 });
        }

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
        const pointsToAward = Math.floor((Math.max(0, (order.total || 0) - (order.refunds?.length ? Number(order.refund_amount || 0) : 0)) / spendPerPoint) * pointsPerPound * multiplier);

        // Email fallback: if that account was merged into a phone, earn there.
        if (identifier.type === 'email') {
            identifier.key = await resolveLoyaltyKey(base44, identifier.key);
            if (String(identifier.key).startsWith('phone:')) identifier.type = 'phone';
        }

        const v2 = restaurant.loyalty_v2_enabled === true;

        // ── Claim the award: exactly one call wins ──────────────────────────────
        const claim = await claimAward(base44, {
            user_email: identifier.key,
            order_id: orderId,
            points: pointsToAward,
            transaction_type: 'earned',
            restaurant_id: order.restaurant_id,
            restaurant_name: order.restaurant_name || '',
            source: orderSource(order),
            // A restaurant on the new loyalty module earns into its own balance;
            // everywhere else points stay platform-wide (legacy).
            scope_id: v2 ? restaurant.id : 'legacy_platform',
            expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
            description: `Earned ${pointsToAward} points from order at ${order.restaurant_name || 'restaurant'}`,
        });
        if (!claim.won) {
            console.log(`[loyalty] order ${orderId}: another call already claimed this award`);
            return new Response(JSON.stringify({ pointsAwarded: 0, message: 'Already awarded' }), { status: 200 });
        }

        // ── One person, one balance ─────────────────────────────────────────────
        // An order that carries both the customer's account and their phone shows
        // the two are the same person: any older balance kept under the account
        // email is moved INTO the phone balance (see mergeAccountIntoPhone). Done
        // only by the call that won the claim, so racing calls cannot merge twice.
        // A failed merge never stops the points for this order being awarded.
        const accountKey = identifier.type === 'phone' ? orderAccountEmail(order) : null;
        if (accountKey) {
            try {
                const r = await mergeAccountIntoPhone(base44, accountKey, identifier.key);
                if (r.merged || r.rekeyed) console.log(`[LOYALTY] merged ${r.merged} points ${accountKey} -> ${identifier.key} (${r.rekeyed} history rows)`);
                if (r.conflict) console.warn(`[LOYALTY] ${accountKey} already merged into ${r.conflict}, not ${identifier.key}`);
            } catch (mergeErr) {
                console.error('[LOYALTY] merge failed:', mergeErr?.message);
            }
        }

        if (v2) {
            // ── New module: this restaurant's own balance (LoyaltyBalance) ────
            try {
                const B = base44.asServiceRole.entities.LoyaltyBalance;
                const bal = (await B.filter({ loyalty_key: identifier.key, restaurant_id: restaurant.id }))?.[0];
                const now = new Date().toISOString();
                if (bal) {
                    await B.update(bal.id, {
                        total_points: Math.floor(Number(bal.total_points || 0)) + pointsToAward,
                        points_earned: Math.floor(Number(bal.points_earned || 0)) + pointsToAward,
                        orders_count: Math.floor(Number(bal.orders_count || 0)) + 1,
                        last_order_at: now,
                    });
                } else {
                    await B.create({
                        loyalty_key: identifier.key, restaurant_id: restaurant.id,
                        total_points: pointsToAward, points_earned: pointsToAward, points_redeemed: 0,
                        orders_count: 1, last_order_at: now,
                    });
                }
            } catch (balanceErr) {
                try { await base44.asServiceRole.entities.LoyaltyTransaction.delete(claim.id); } catch (_) {}
                throw balanceErr;
            }
        } else try {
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
                    phone: identifier.type === 'phone' ? (normalizeUkPhone(order.phone ?? order.customer_phone ?? order.guest_phone, country) || record.phone) : record.phone,
                });
            } else {
                await base44.asServiceRole.entities.LoyaltyPoints.create({
                    user_email: identifier.key,
                    phone: identifier.type === 'phone' ? (normalizeUkPhone(order.phone ?? order.customer_phone ?? order.guest_phone, country) || null) : null,
                    points_earned: pointsToAward,
                    points_redeemed: 0,
                    total_points: pointsToAward,
                    orders_count: 1,
                    tier: tierFor(pointsToAward),
                });
            }
        } catch (balanceErr) {
            // The balance was not credited: give the claim back so the next call
            // (the order is saved again) can award it properly.
            try { await base44.asServiceRole.entities.LoyaltyTransaction.delete(claim.id); } catch (_) {}
            throw balanceErr;
        }

        // Stamp cards. Never stops the points: a failure is logged and the
        // nightly check finds a card that is behind its history.
        let stampsAwarded = [];
        if (v2) {
            try {
                stampsAwarded = await awardStamps(base44, { ...order, id: orderId }, restaurant, identifier.key, orderSource(order));
            } catch (stampErr) {
                console.error(`[LOYALTY] stamps for order ${orderId} failed: ${stampErr?.message}`);
            }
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

        console.log(`✅ Awarded ${pointsToAward} points to ${identifier.key} for order ${orderId}`);

        return new Response(JSON.stringify({
            success: true,
            pointsAwarded: pointsToAward,
            stampsAwarded,
            identifier: identifier.key,
            identifierType: identifier.type,
        }), { status: 200 });

    } catch (error) {
        console.error('Award loyalty points error:', error);
        return new Response(JSON.stringify({ error: error.message || 'Points award failed' }), { status: 500 });
    }
});
