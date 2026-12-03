/**
 * src/lib/loyalty-identity.js
 * ===========================
 * TESTED source of truth for WHO a loyalty balance belongs to.
 *
 * ─── THE RULE (Dec 2026) ────────────────────────────────────────────────────
 * The PHONE NUMBER is the customer's identity - for guests, signed-in customers,
 * the POS and the AI phone agent alike. One person, one phone, one balance.
 *
 * Before this, a signed-in customer earned under their EMAIL and a guest under
 * their PHONE, so the same person built two balances depending on whether they
 * happened to be logged in, and the in-store POS (which only ever has a phone)
 * could never see the online balance. An email is now used ONLY when there is no
 * usable phone at all, and an email balance is merged INTO the phone balance
 * the moment the two are seen together (mergeCandidate).
 *
 * ─── WHY ONE NORMALISATION ─────────────────────────────────────────────────
 * Points were AWARDED with one normalisation and LOOKED UP with another. A
 * customer who typed "+44 7123 456789" earned points under 07123456789 and was
 * then told they had none. Every place that touches the phone must agree exactly.
 *
 * SYNC RULE: the phone rule is copied, byte for byte, between the
 * `loyalty-phone` markers into every loyalty backend function and the two
 * order paths (verifyAndCreateOrder, posCreateOrder) from
 * scripts/loyalty-phone.snippet.js. scripts/check-loyalty-identity.mjs checks
 * the copies and runs them side by side with this library.
 */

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
export const LOYALTY_PHONE_COUNTRY_CODES = { GB: '44', LK: '94' };
export function normalizeUkPhone(phone, country = 'GB') {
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

export function phoneLoyaltyKey(phone, country = 'GB') {
    const n = normalizeUkPhone(phone, country);
    return n ? `phone:${n}` : null;
}
// loyalty-phone:end

/** Same rule, by a name that does not say UK. */
export const normalizeLoyaltyPhone = normalizeUkPhone;

/**
 * Accounts that are NOT a customer. Online orders are created by a service
 * account, so created_by is the same no-reply address for every customer -
 * keying points by it once pooled 333 orders' worth of points into ONE balance.
 */
export function isRealCustomerAccount(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e || e === 'anonymous') return false;
    if (e.startsWith('service+')) return false;
    if (e.endsWith('@no-reply.base44.com')) return false;
    if (e.includes('noreply') || e.includes('no-reply')) return false;
    return e.includes('@');
}

/** The customer's own account email on an order, if it has one. */
export function orderAccountEmail(order) {
    if (isRealCustomerAccount(order?.created_by)) return order.created_by;
    if (isRealCustomerAccount(order?.customer_email)) return order.customer_email;
    return null;
}

/** The phone on an order, as a loyalty key. */
export function orderPhoneKey(order, country = 'GB') {
    return phoneLoyaltyKey(order?.phone ?? order?.customer_phone ?? order?.guest_phone, country);
}

/**
 * Which loyalty balance an order belongs to.
 *
 * Phone first, for everyone. The account email is used only when the order
 * carries no usable phone at all.
 */
export function loyaltyIdentifier(order, country = 'GB') {
    const phoneKey = orderPhoneKey(order, country);
    if (phoneKey) return { type: 'phone', key: phoneKey };
    const account = orderAccountEmail(order);
    return account ? { type: 'email', key: account } : null;
}

/**
 * Does this order show an account balance and a phone balance belonging to the
 * same person? If so the account balance is merged INTO the phone balance.
 */
export function mergeCandidate(order, country = 'GB') {
    const accountKey = orderAccountEmail(order);
    const phoneKey = orderPhoneKey(order, country);
    return (accountKey && phoneKey) ? { accountKey, phoneKey } : null;
}

/**
 * Which balance a signed-in customer sees and spends: their profile phone,
 * or their account email only if they have no usable phone on file.
 */
export function loyaltyKeyForUser(user, country = 'GB') {
    const phoneKey = phoneLoyaltyKey(user?.phone, country);
    if (phoneKey) return { type: 'phone', key: phoneKey };
    return user?.email ? { type: 'email', key: user.email } : null;
}
