/**
 * Discounts decided on the till.
 *
 * Taking money off is the shop's own decision, so the till makes it on the spot and
 * needs no internet: a cashier alone up to the shop's own limit, above it with a
 * manager's staff number and PIN. It used to ask the cloud every time, which made the
 * customer wait, did not work at all in an outage, and asked for no manager: any
 * cashier could take 20% off, and more than that nobody in the shop could approve.
 *
 * The cloud records it with the sale - who gave it, who approved it, why - and never
 * refuses or changes a sale that is already paid (scripts/till-discount.snippet.js,
 * compared with this file by scripts/check-till-discount.mjs).
 *
 * A coupon is different: it has a limit shared with the website and the other tills,
 * and only the cloud can count its uses.
 */
import { PERMISSIONS, roleHasPermission } from './posPermissions.js';
import { getMoneyLimits, roundDiscount } from './region.js';

export const DEFAULT_CASHIER_PERCENT = 10;

/** The most a cashier may take off alone, in percent of the bill. 0 = a manager is always asked. */
export function cashierPercent(restaurant) {
    const set = restaurant?.cashier_discount_percent;
    if (set === null || set === undefined || set === '' || !Number.isFinite(Number(set))) return DEFAULT_CASHIER_PERCENT;
    return Math.min(100, Math.max(0, Math.round(Number(set))));
}

/** Compared as the money the till works out: 10% of 12.99 is 1.30, which is 10%. */
export function withinCashierLimit(amount, subtotal, restaurant) {
    const pct = cashierPercent(restaurant);
    return pct > 0 && amount <= getMoneyLimits(restaurant).managerDiscountMax + 0.001
        && !(subtotal > 0 && amount > roundDiscount((subtotal * pct) / 100, restaurant) + 0.001);
}

/** What a discount takes off this bill: never more than the bill. */
export function discountAmount({ type, value }, subtotal, restaurant) {
    const n = Number(value) || 0;
    const off = type === 'percentage' ? roundDiscount((subtotal * Math.min(n, 100)) / 100, restaurant) : n;
    return Math.max(0, Math.min(off, subtotal));
}

/**
 * Who has to say yes: 'limit' (small enough for the person on the till), 'own' (they
 * may give any discount themselves) or 'manager' (somebody who may has to approve it).
 * A shop with no staff set up has only its owner on the till.
 */
export function whoDecides(amount, subtotal, restaurant, staff) {
    if (!staff) return 'own';
    const may = (permission) => roleHasPermission(restaurant?.role_permissions, staff.role, permission);
    if (may(PERMISSIONS.DISCOUNT_OVER_LIMIT)) return 'own';
    return may(PERMISSIONS.DISCOUNT_APPLY) && withinCashierLimit(amount, subtotal, restaurant) ? 'limit' : 'manager';
}

/** What goes with the sale: who stood behind the discount. */
export const approvalBy = (kind, person) => ({ kind, staff_id: person?.id || null, staff_name: person?.full_name || person?.name || null, at: new Date().toISOString() });

/**
 * The discount as it stands for this bill. Going back to the order and adding an item
 * left "10%" at the money it was worth before. Null when a cashier's own small
 * discount has become too big for the bill: it has to be given again.
 */
export function discountNow(discount, subtotal, restaurant) {
    if (!discount) return null;
    const amount = discount.type ? discountAmount(discount, subtotal, restaurant) : Math.min(Number(discount.amount) || 0, subtotal);
    if (discount.approval?.kind === 'limit' && !withinCashierLimit(amount, subtotal, restaurant)) return null;
    return Math.abs(amount - (Number(discount.amount) || 0)) < 0.001 ? discount : { ...discount, amount };
}
