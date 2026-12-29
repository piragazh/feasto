/**
 * Item numbers: typed at the till to ring an item in (15, Enter), and given out
 * in the menu editor. Pure, so the rules are unit tested.
 *
 * SYNC RULE: numberKey is copied in base44/functions/restaurantData, which
 * refuses a number another item already has (scripts/check-restaurant-data.mjs).
 */
const MAX_QUANTITY = 99;
const MAX_TYPED = 24;   // longer than any number; a scanned barcode still fits

/** 15 = 015 = " 15 ", P5 = p-5. Empty when there is no number. */
export const numberKey = (value) => String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+(?=.)/, '');

export const sameNumber = (a, b) => numberKey(a) !== '' && numberKey(a) === numberKey(b);

/** One more key. Keys that mean nothing here leave it as it was. */
export function addKey(typed, key) {
    if (typed.length >= MAX_TYPED) return typed;
    if (key === '*') return /^\d{1,2}$/.test(typed) && Number(typed) > 0 ? `${typed}*` : typed;
    return /^[0-9a-z]$/i.test(key) ? typed + key.toUpperCase() : typed;
}

/** "3*15" is three of number 15. */
export function readEntry(typed) {
    const [, quantity, number] = /^(?:(\d{1,2})\*)?(.*)$/.exec(String(typed || '').toUpperCase());
    return { quantity: Math.min(Math.max(Number(quantity) || 1, 1), MAX_QUANTITY), number };
}

/** The item with this number. soldOut: it has one, but is off sale now. */
export function findByNumber(items, number) {
    const all = (items || []).filter((i) => sameNumber(i.menu_item_no, number));
    const item = all.find((i) => i.is_available !== false) || all[0] || null;
    return { item, soldOut: !!item && item.is_available === false };
}

/** The other item that already has this number, or null. */
export const numberClash = (items, number, id) => (items || []).find((i) => i.id !== id && sameNumber(i.menu_item_no, number)) || null;

/**
 * Numbers for the items that have none. groups: [{ items }] in menu order.
 *   category  each category starts a new ten (1, 11, 21...) with at least one spare
 *   straight  1, 2, 3... through the menu, skipping numbers in use
 * Returns { itemId: number }. A number already given is never changed.
 */
export function proposeNumbers(groups, style = 'category') {
    const taken = new Set((groups || []).flatMap((g) => g.items).map((i) => numberKey(i.menu_item_no)).filter(Boolean));
    const highest = Math.max(0, ...[...taken].filter((n) => /^\d{1,4}$/.test(n)).map(Number));
    const out = {};
    let next = style === 'straight' ? 1 : Math.ceil(highest / 10) * 10 + 1;
    for (const { items } of groups || []) {
        const blank = items.filter((i) => !numberKey(i.menu_item_no));
        if (!blank.length) continue;
        const from = next;
        for (const item of blank) {
            while (taken.has(String(next))) next += 1;
            out[item.id] = String(next);
            next += 1;
        }
        if (style !== 'straight') next = from + Math.ceil((blank.length + 1) / 10) * 10;
    }
    return out;
}
