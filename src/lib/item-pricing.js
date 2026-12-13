/**
 * The price of one kiosk / QR item with its chosen options - ONE rule for the
 * screen the customer reads and the server that charges them.
 *
 * Why this exists: the kiosk screen and kioskCreateOrder priced options
 * differently. The kiosk stores a multi-choice quantity under "Group_Label";
 * the server looked it up under the bare label, missed, and charged x1 - so
 * 3 dips showed GBP 1.80 and the till charged GBP 0.60. Meal-upgrade extras
 * were never charged at all. With card on, the terminal charged the kiosk's
 * total, the server rejected the order as a mismatch, and the customer paid
 * for nothing. And because the server read a key the caller chose, a crafted
 * request could send a NEGATIVE quantity and make an order's total negative.
 *
 * The block between the markers is copied VERBATIM into
 *   base44/functions/kioskCreateOrder/entry.ts
 *   base44/functions/tableCreateOrder/entry.ts
 * (functions cannot import from src/). scripts/check-item-pricing.mjs fails
 * if any copy differs by a single character.
 */

// ── ITEM PRICING (shared - keep identical in every copy) ─────────────────────
const OPTION_QTY_MAX = 99;

/**
 * Unit price for one item: base (POS price, else online price) plus options.
 * Walks the LIVE menu's option groups, never the client's keys, so a caller
 * cannot add groups or prices the menu does not have.
 * Returns { unit } in pounds rounded to the penny, or { error } to refuse.
 */
function priceSelection(menuItem, customizations, itemQuantities) {
    const rawBase = menuItem?.pos_price != null ? menuItem.pos_price : menuItem?.price;
    const base = rawBase == null || rawBase === '' ? NaN : Number(rawBase);
    if (!Number.isFinite(base) || base < 0) return { error: 'has no valid price' };
    const picks = customizations && typeof customizations === 'object' ? customizations : {};
    const qtys = itemQuantities && typeof itemQuantities === 'object' ? itemQuantities : {};
    const priceOf = optionPrice;
    const find = (group, label) => (group?.options || []).find(o => o.label === label);
    let total = base;

    for (const group of menuItem?.customization_options || []) {
        // An empty group has nothing to price - and it must not read another
        // group's choice: picks are keyed by NAME, so an empty unnamed group
        // read the unnamed extras group's list as its own single choice and
        // refused the whole order ("option ... is no longer available").
        if (!Array.isArray(group?.options) || group.options.length === 0) continue;
        const picked = picks[group.name];
        if (group.type === 'single' || group.type === 'meal_upgrade') {
            if (picked == null || picked === '') continue;
            const opt = find(group, picked);
            if (!opt) return { error: `option "${picked}" is no longer available` };
            total += priceOf(opt);
            if (group.type !== 'meal_upgrade') continue;
            const subs = group.meal_customizations || opt.meal_customizations || [];
            for (const sub of subs) {
                const subPicked = picks[`${group.name}_meal_${sub.name}`];
                const labels = sub.type === 'multiple' ? (Array.isArray(subPicked) ? subPicked : [])
                    : sub.type === 'single' ? (subPicked == null || subPicked === '' ? [] : [subPicked]) : [];
                for (const label of labels) {
                    const subOpt = find(sub, label);
                    if (!subOpt) return { error: `option "${label}" is no longer available` };
                    total += priceOf(subOpt);
                }
            }
        } else if (group.type === 'multiple') {
            if (!Array.isArray(picked)) continue;
            for (const label of picked) {
                const opt = find(group, label);
                if (!opt) return { error: `option "${label}" is no longer available` };
                // The kiosk's key. Missing or 0 means one - the kiosk's own rule.
                const raw = qtys[`${group.name}_${label}`];
                let qty = 1;
                if (raw != null && raw !== 0) {
                    qty = Number(raw);
                    if (!Number.isInteger(qty) || qty < 1 || qty > OPTION_QTY_MAX) {
                        return { error: `has an invalid quantity for "${label}"` };
                    }
                }
                total += priceOf(opt) * qty;
            }
        }
    }
    return { unit: Math.round(total * 100) / 100 };
}

/**
 * What one choice costs in the shop: its POS price when the menu sets one,
 * else its online price - the same rule the till uses (a 3-wing option at
 * POS £1.80 / online £2.25 is £1.80 at the till, the kiosk and the table QR).
 * A menu price may be negative on purpose ("no cheese -20p"); only non-numbers
 * count as 0.
 */
function optionPrice(o) {
    if (typeof o?.pos_price === 'number' && Number.isFinite(o.pos_price)) return o.pos_price;
    return typeof o?.price === 'number' && Number.isFinite(o.price) ? o.price : 0;
}

/** "On its own" in a meal-upgrade group: no meal choices are needed. */
function isOwnChoice(opt) {
    return /\b(own|alone|no meal|just the)\b/i.test(String(opt?.label || ''));
}

/**
 * Required choices the selection is missing, by group name ([] = complete).
 * Kept apart from priceSelection so a screen can still show a running price
 * while the customer is choosing; the order is refused until this is empty.
 * Meal choices (drink, side) are required only when a meal was picked.
 */
function missingRequired(menuItem, customizations) {
    const picks = customizations && typeof customizations === 'object' ? customizations : {};
    const empty = (v) => v == null || v === '' || (Array.isArray(v) && v.length === 0);
    const missing = [];
    for (const group of menuItem?.customization_options || []) {
        // A group with nothing in it can't be chosen from, so it is never
        // "missing" (the ordering screens don't show it - option-groups.js).
        if (!Array.isArray(group?.options) || group.options.length === 0) continue;
        const picked = picks[group.name];
        if (group.required && empty(picked)) { missing.push(String(group.name || '').replace(/\s*:+\s*$/, '') || 'an option'); continue; }
        if (group.type !== 'meal_upgrade' || empty(picked)) continue;
        const opt = (group.options || []).find(o => o.label === picked);
        if (!opt || isOwnChoice(opt)) continue;
        for (const sub of group.meal_customizations || opt.meal_customizations || []) {
            if (sub.required && empty(picks[`${group.name}_meal_${sub.name}`])) {
                missing.push(String(sub.name || '').replace(/\s*:+\s*$/, '') || 'a meal option');
            }
        }
    }
    return missing;
}
// ── END ITEM PRICING ─────────────────────────────────────────────────────────

export { priceSelection, optionPrice, missingRequired, isOwnChoice, OPTION_QTY_MAX };
