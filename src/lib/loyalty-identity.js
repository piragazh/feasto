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
 * SYNC RULE: mirrored in functions/awardLoyaltyPoints, getGuestLoyaltyPoints,
 * getMyLoyalty, redeemReward, redeemGuestReward and loyaltyMergeAccounts.
 * scripts/check-loyalty-identity.mjs executes them side by side.
 */

/**
 * A UK mobile or landline in any of the ways people actually write it, reduced
 * to one canonical form: 0 followed by the national number.
 *
 *   07123456789, 07123 456789, (07123) 456-789,
 *   +447123456789, 447123456789, 00447123456789   →  07123456789
 *
 * A number that isn't recognisably UK keeps its digits, so international
 * customers still get a stable key rather than being merged together.
 * Returns '' for anything too short to be a phone number.
 */
export function normalizeUkPhone(phone) {
    let digits = String(phone ?? '').replace(/\D/g, '');
    if (!digits) return '';

    // International dialling prefix, e.g. 0044…
    if (digits.startsWith('00')) digits = digits.slice(2);

    // UK country code in any remaining form, e.g. 447123456789
    if (digits.startsWith('44') && digits.length >= 11) {
        digits = '0' + digits.slice(2);
    }

    // A UK national number without its leading 0, e.g. 7123456789
    if (digits.length === 10 && digits.startsWith('7')) {
        digits = '0' + digits;
    }

    // Too short to be real - treat as no number rather than inventing a key
    // that several different customers could collide on.
    return digits.length >= 9 ? digits : '';
}

/** The key a phone-identified balance is stored under. */
export function phoneLoyaltyKey(phone) {
    const n = normalizeUkPhone(phone);
    return n ? `phone:${n}` : null;
}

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
export function orderPhoneKey(order) {
    return phoneLoyaltyKey(order?.phone ?? order?.customer_phone ?? order?.guest_phone);
}

/**
 * Which loyalty balance an order belongs to.
 *
 * Phone first, for everyone. The account email is used only when the order
 * carries no usable phone at all.
 */
export function loyaltyIdentifier(order) {
    const phoneKey = orderPhoneKey(order);
    if (phoneKey) return { type: 'phone', key: phoneKey };
    const account = orderAccountEmail(order);
    return account ? { type: 'email', key: account } : null;
}

/**
 * Does this order show an account balance and a phone balance belonging to the
 * same person? If so the account balance is merged INTO the phone balance.
 */
export function mergeCandidate(order) {
    const accountKey = orderAccountEmail(order);
    const phoneKey = orderPhoneKey(order);
    return (accountKey && phoneKey) ? { accountKey, phoneKey } : null;
}

/**
 * Which balance a signed-in customer sees and spends: their profile phone,
 * or their account email only if they have no usable phone on file.
 */
export function loyaltyKeyForUser(user) {
    const phoneKey = phoneLoyaltyKey(user?.phone);
    if (phoneKey) return { type: 'phone', key: phoneKey };
    return user?.email ? { type: 'email', key: user.email } : null;
}
