/**
 * Public endpoint: look up loyalty points balance by phone number.
 * Used by guests on the TrackOrder page to see their points balance.
 */

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.21';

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

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'POST only' }), { status: 400 });
    }

    try {
        const base44 = createClientFromRequest(req);
        const { phone, orderId, restaurant_id } = await req.json();

        if (!phone && !orderId) {
            return new Response(JSON.stringify({ error: 'phone or orderId required' }), { status: 400 });
        }

        // The restaurant's country decides how a local number is read, exactly as
        // when the points were awarded (UK when unknown).
        const countryOf = async (rid) => {
            if (!rid) return 'GB';
            try { return (await base44.asServiceRole.entities.Restaurant.filter({ id: rid }))?.[0]?.country || 'GB'; }
            catch (_) { return 'GB'; }
        };
        let order = null;
        if (orderId) {
            const orders = await base44.asServiceRole.entities.Order.filter({ id: orderId });
            if (!orders?.length) {
                return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
            }
            order = orders[0];
        }
        const country = await countryOf(order?.restaurant_id || restaurant_id);

        // Same rule as awarding - these two disagreed, so a customer who typed
        // their number in international form was shown a balance of zero.
        let normalizedPhone = normalizeUkPhone(phone, country);

        // If orderId provided, verify phone matches order (security check)
        if (order) {
            // Normalised the same way, or a customer whose order stored
            // "+447..." is told their own phone "does not match" and refused.
            const orderPhone = normalizeUkPhone(order.phone ?? order.customer_phone ?? order.guest_phone, country);

            // If phone provided, verify it matches the order
            if (phone && orderPhone !== normalizedPhone) {
                return new Response(JSON.stringify({ error: 'Phone does not match order' }), { status: 403 });
            }
            normalizedPhone = orderPhone;
        }

        if (!normalizedPhone) {
            return new Response(JSON.stringify({ error: 'No valid phone number' }), { status: 400 });
        }

        const identifier = `phone:${normalizedPhone}`;

        // Look up loyalty points record
        const records = await base44.asServiceRole.entities.LoyaltyPoints.filter({ user_email: identifier });

        if (!records?.length) {
            return new Response(JSON.stringify({
                found: false,
                total_points: 0,
                points_earned: 0,
                points_redeemed: 0,
                orders_count: 0,
                tier: 'bronze',
            }), { status: 200 });
        }

        const record = records[0];

        // Fetch recent transactions
        const transactions = await base44.asServiceRole.entities.LoyaltyTransaction.filter({ user_email: identifier });

        return new Response(JSON.stringify({
            found: true,
            total_points: record.total_points || 0,
            points_earned: record.points_earned || 0,
            points_redeemed: record.points_redeemed || 0,
            orders_count: record.orders_count || 0,
            tier: record.tier || 'bronze',
            transactions: (transactions || []).slice(-5), // last 5
        }), { status: 200 });

    } catch (error) {
        console.error('Guest loyalty lookup error:', error);
        return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    }
});