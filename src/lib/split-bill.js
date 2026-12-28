/**
 * Sharing a bill between people. Works in pennies so the shares always add up to
 * the bill: £34.99 for two used to be "2 x £17.50", a penny too much.
 * It only works the amounts out: each is taken as a part payment.
 */
const pennies = (n) => Math.round(Number(n || 0) * 100);

/** Give out `total` in the proportions of `weights`; what is left over goes round one unit at a time. */
function shareOut(total, weights, unit) {
    const all = weights.reduce((s, w) => s + w, 0);
    if (!(all > 0)) return weights.map(() => 0);
    const out = weights.map((w) => Math.floor((total * w) / all / unit) * unit);
    let left = total - out.reduce((s, n) => s + n, 0);
    for (let i = 0; left > 0; i = (i + 1) % out.length) {
        if (!weights[i]) continue;
        const add = Math.min(unit, left);
        out[i] += add; left -= add;
    }
    return out;
}

/** whole: the currency has no small coins at the till (region.js wholeMoney). */
export const evenShares = (total, people, whole = false) =>
    shareOut(pennies(total), Array(Math.max(1, people)).fill(1), whole ? 100 : 1).map((p) => p / 100);

/** Every single thing on the bill: 2 teas are two lines, as they may be two people's. */
export function billUnits(orders) {
    return (orders || []).flatMap((o) => (o.items || []).flatMap((item, line) => (item.voided ? [] :
        Array.from({ length: Math.max(1, Math.round(Number(item.quantity) || 1)) }, (_, i) => ({
            key: `${o.id}-${line}-${i}`, name: item.name, price: Number(item.price) || 0, item,
        })))));
}

/**
 * What each person owes for their items. A discount or delivery charge is shared
 * in proportion. `itemsTotal`: the price of everything on the bill, while some of
 * it has not been given to anyone yet.
 */
export function itemShares(total, amounts, itemsTotal = null) {
    const given = amounts.map(pennies), all = given.reduce((s, n) => s + n, 0);
    const whole = itemsTotal === null ? all : pennies(itemsTotal);
    if (whole > all) return given.map((p) => Math.round((pennies(total) * p) / whole) / 100);
    return shareOut(pennies(total), given, 1).map((p) => p / 100);
}
