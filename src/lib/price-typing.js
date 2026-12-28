/**
 * Typing a price, one key at a time or pasted: digits, one point, two decimals.
 * The till's own keyboard had no point at all, so 1-5-0 was £150.
 * whole: the currency has no small coins at the till (region.js wholeMoney).
 */
export function typePrice(value, key, whole = false) {
    const now = String(value ?? '');
    if (key === '.') return whole || now.includes('.') ? now : `${now || '0'}.`;
    if (!/^\d$/.test(key)) return now;
    if (/\.\d\d$/.test(now)) return now;
    return now === '0' ? key : now + key;
}

/** The same rules for text from a real keyboard or a paste. "2,50" is 2.50; "1,250" is 1250. */
export function cleanPrice(text, whole = false) {
    const plain = String(text ?? '').replace(/,(?=\d{3}(\D|$))/g, '').replace(/,/g, '.').replace(/[^\d.]/g, '');
    return [...plain].reduce((v, k) => typePrice(v, k, whole), '');
}
