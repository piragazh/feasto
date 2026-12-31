// till-discount:start
// SYNC RULE: server copy of the rule in src/lib/till-discount.js. Every copy must be identical
// to scripts/till-discount.snippet.js; scripts/check-till-discount.mjs enforces it and compares
// it with the till. Needs regionLimits and overManagerPct (region-limits, region-whole).
//
// The till decides a discount on the spot, with no internet needed: a cashier alone up to the
// shop's own limit, above it with a manager's PIN. Here it is recorded: who gave it, and who
// stood behind it. The money has been taken by then, so nothing is refused or cut down: a
// discount nobody stood behind is kept as given and marked for a manager.
const CASHIER_PERCENT = 10;
const DISCOUNT_ROLES = { cashier: ['discount.apply'], manager: ['discount.apply', 'discount.over_limit'] };
function mayDiscount(restaurant, role, permission) {
    const map = restaurant?.role_permissions;
    const granted = (map && Object.keys(map).length > 0 ? map : DISCOUNT_ROLES)[role];
    return Array.isArray(granted) && granted.includes(permission);
}
/** The most a cashier may take off alone, in percent of the bill. 0 = a manager is always asked. */
function cashierPercent(restaurant) {
    const set = restaurant?.cashier_discount_percent;
    if (set === null || set === undefined || set === '' || !Number.isFinite(Number(set))) return CASHIER_PERCENT;
    return Math.min(100, Math.max(0, Math.round(Number(set))));
}
function withinCashierLimit(amount, subtotal, restaurant) {
    const pct = cashierPercent(restaurant);
    return pct > 0 && amount <= regionLimits(restaurant).managerDiscountMax + 0.001 && !overManagerPct(amount, subtotal, pct, restaurant);
}
/** Who stands behind this discount: { ok, by: the manager who approved it, note: what to tell one if nobody did, say: for the log }. */
async function discountStanding(base44, { restaurant, amount, subtotal, staff, approval }) {
    if (staff && mayDiscount(restaurant, staff.role, 'discount.over_limit')) return { ok: true };
    if (withinCashierLimit(amount, subtotal, restaurant) && (!staff || mayDiscount(restaurant, staff.role, 'discount.apply'))) return { ok: true };
    const id = typeof approval?.staff_id === 'string' ? approval.staff_id : '';
    if (id) {
        try {
            const m = (await base44.asServiceRole.entities.StaffMember.filter({ id, restaurant_id: restaurant.id }))?.[0];
            if (m && m.is_active !== false && mayDiscount(restaurant, m.role, 'discount.over_limit')) return { ok: true, by: { id: m.id, name: m.full_name }, say: approval.offline === true ? 'PIN checked on the till, no internet' : null };
        } catch (_) { /* not found = nobody stood behind it */ }
    }
    const pct = subtotal > 0 ? Math.round((amount / subtotal) * 1000) / 10 : 0;
    return { ok: false, note: `Discount ${regionLimits(restaurant).prefix}${Number(amount).toFixed(2)} (${pct}% of the bill) without a manager's approval`, say: "Without a manager's approval" };
}
// till-discount:end
