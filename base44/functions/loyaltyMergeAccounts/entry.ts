/**
 * loyaltyMergeAccounts — one-off cleanup: move balances kept under a customer's
 * account EMAIL into their PHONE balance (the phone is the identity, Dec 2026).
 *
 * New activity merges automatically (an order or a profile visit that shows the
 * account and the phone together). This finds the rest.
 *
 * ALWAYS DRY RUN FIRST - admin only
 *   { "dry_run": true }                    -> a report; writes NOTHING (default)
 *   { "dry_run": false, "confirm": "YES" } -> performs the merges in the report
 *   optional "accounts": ["a@b.com", ...]  -> limit to these accounts
 *
 * WHICH PHONE
 *   The phone on the customer's profile; if none, the phone on their most recent
 *   order. When their orders show more than one phone the row is flagged, and is
 *   still merged into the profile/most-recent phone - check flagged rows first.
 *
 * NOT TOUCHED
 *   Balances under a service account, "anonymous" or anything that is not a
 *   customer: those pooled points belong to many customers and are repaired by
 *   loyaltyBackfill (per order), not here.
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


function isRealCustomerAccount(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e || e === 'anonymous') return false;
    if (e.startsWith('service+')) return false;
    if (e.endsWith('@no-reply.base44.com')) return false;
    if (e.includes('noreply') || e.includes('no-reply')) return false;
    return e.includes('@');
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
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
    try {
        const base44 = createClientFromRequest(req);
        const user = await base44.auth.me().catch(() => null);
        if (!user || user.role !== 'admin') return Response.json({ error: 'Admin only' }, { status: 403 });

        const body = await req.json().catch(() => ({}));
        const dryRun = body.dry_run !== false;
        if (!dryRun && body.confirm !== 'YES') {
            return Response.json({ error: 'Set confirm:"YES" to perform the merge' }, { status: 400 });
        }
        const only = Array.isArray(body.accounts) ? new Set(body.accounts.map(a => String(a).toLowerCase())) : null;

        const E = base44.asServiceRole.entities;
        const all = (await E.LoyaltyPoints.filter({}, '-created_date', 5000)) || [];

        const toMerge = [], notCustomers = [], noPhone = [], alreadyMerged = [];
        for (const rec of all) {
            const key = String(rec.user_email || '');
            if (key.startsWith('phone:')) continue;
            if (rec.merged_into) { alreadyMerged.push({ account: key, merged_into: rec.merged_into }); continue; }
            if (!isRealCustomerAccount(key)) {
                notCustomers.push({ key, points: Math.floor(Number(rec.total_points || 0)), orders: rec.orders_count || 0 });
                continue;
            }
            if (only && !only.has(key.toLowerCase())) continue;

            const profile = (await E.User.filter({ email: key }).catch(() => []))?.[0];
            const profileKey = phoneLoyaltyKey(profile?.phone);
            const orders = [
                ...((await E.Order.filter({ customer_email: key }, '-created_date', 50).catch(() => [])) || []),
                ...((await E.Order.filter({ created_by: key }, '-created_date', 50).catch(() => [])) || []),
            ].sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
            const orderKeys = [...new Set(orders.map(o => phoneLoyaltyKey(o.phone ?? o.customer_phone ?? o.guest_phone)).filter(Boolean))];

            const phoneKey = profileKey || orderKeys[0] || null;
            const row = {
                account: key,
                points: Math.floor(Number(rec.total_points || 0)),
                orders: rec.orders_count || 0,
                phone: phoneKey ? phoneKey.slice('phone:'.length) : null,
                phone_from: profileKey ? 'profile' : (orderKeys[0] ? 'latest order' : null),
                other_phones_on_orders: orderKeys.filter(k => k !== phoneKey).map(k => k.slice('phone:'.length)),
            };
            if (!phoneKey) { noPhone.push(row); continue; }
            const ph = (await E.LoyaltyPoints.filter({ user_email: phoneKey }))?.[0];
            row.phone_points_before = Math.floor(Number(ph?.total_points || 0));
            row.phone_points_after = row.phone_points_before + row.points;
            row.flag = row.other_phones_on_orders.length ? 'orders used more than one phone - check' : null;
            toMerge.push({ row, phoneKey });
        }

        const results = [];
        if (!dryRun) {
            for (const { row, phoneKey } of toMerge) {
                try {
                    const r = await mergeAccountIntoPhone(base44, row.account, phoneKey);
                    results.push({ account: row.account, phone: row.phone, ...r });
                } catch (e) {
                    results.push({ account: row.account, phone: row.phone, error: e?.message || String(e) });
                }
            }
            console.log(`[LOYALTY] merge run by ${user.email}: ${results.length} accounts`);
        }

        return Response.json({
            dry_run: dryRun,
            summary: {
                to_merge: toMerge.length,
                points_moving: toMerge.reduce((s, x) => s + x.row.points, 0),
                flagged: toMerge.filter(x => x.row.flag).length,
                no_phone_found: noPhone.length,
                not_customers: notCustomers.length,
                already_merged: alreadyMerged.length,
            },
            to_merge: toMerge.map(x => x.row),
            no_phone_found: noPhone,
            not_customers: notCustomers,
            already_merged: alreadyMerged,
            results: dryRun ? undefined : results,
        });
    } catch (error) {
        console.error('[LOYALTY] loyaltyMergeAccounts error:', error?.message || error);
        return Response.json({ error: error?.message || 'Merge failed' }, { status: 500 });
    }
});
