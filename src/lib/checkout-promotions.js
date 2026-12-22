/**
 * Keeping offers in step with the basket (22 Dec 2026).
 *
 * An offer's discount used to be worked out once and then kept, so 15% of an
 * earlier, dearer basket followed the customer to checkout. The checkout quoted
 * one price, the server another, and the card payment was refused and refunded.
 * Every place that holds applied offers now goes through these.
 */

/** Today's discount for a subtotal, or null when this type isn't subtotal-based. */
export function promotionDiscount(promo, subtotal) {
    const value = Number(promo?.discount_value) || 0;
    if (promo?.promotion_type === 'percentage_off') return (subtotal * value) / 100;
    if (promo?.promotion_type === 'fixed_amount_off') return value;
    if (promo?.promotion_type === 'free_delivery') return 2.99;
    return null; // buy-one-get-one etc: worked out from the items elsewhere
}

/** Same offers for the same amounts? Lets callers skip a pointless state change. */
export function samePromotions(a = [], b = []) {
    return a.length === b.length
        && a.every((p, i) => p.id === b[i].id && Math.round((p.discount || 0) * 100) === Math.round((b[i].discount || 0) * 100));
}

/**
 * Applied offers, repriced for this subtotal: each offer once, dropped when the
 * basket no longer meets its minimum. Returns the SAME array if nothing changed.
 */
export function refreshPromotions(applied, subtotal) {
    const list = Array.isArray(applied) ? applied : [];
    if (!(subtotal > 0)) return list; // basket not loaded yet
    const byId = new Map();
    for (const promo of list) {
        if (!promo) continue;
        if (!promo.is_automatic && Number(promo.minimum_order) > 0 && subtotal < Number(promo.minimum_order)) continue;
        // Only a percentage moves with the basket; other amounts stay as applied
        byId.set(promo.id, !promo.is_automatic && promo.promotion_type === 'percentage_off'
            ? { ...promo, discount: promotionDiscount(promo, subtotal) } : promo);
    }
    const next = [...byId.values()];
    return samePromotions(list, next) ? list : next;
}

/** Applied offers plus every available one the basket now qualifies for. */
export function mergeAutoPromotions(applied, available, subtotal) {
    const list = Array.isArray(applied) ? applied : [];
    const extra = (available || []).filter((p) => subtotal >= (Number(p.minimum_order) || 0)
        && !list.some((a) => a.id === p.id)
        && !(p.usage_limit && p.usage_count >= p.usage_limit))
        .map((p) => ({ ...p, discount: promotionDiscount(p, subtotal) ?? 0 }));
    return refreshPromotions(extra.length ? [...list, ...extra] : list, subtotal);
}
