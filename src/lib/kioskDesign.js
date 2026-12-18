/**
 * The new design on the self-order kiosk - the same look as the new POS
 * (tiles in their category colour, choices as large chips).
 *
 * Like the POS, it is switched on PER DEVICE, from the kiosk's staff panel,
 * and is off until someone turns it on. Stored as '' (classic), 'light' or
 * 'dark'. Pure, so the rules are unit tested.
 */
export const KIOSK_DESIGN_KEY = 'mealdrop.kiosk.design';
export const KIOSK_DESIGNS = ['', 'light', 'dark'];

export function readKioskDesign(storage = globalThis.localStorage) {
    try {
        const value = storage?.getItem(KIOSK_DESIGN_KEY) || '';
        return KIOSK_DESIGNS.includes(value) ? value : '';
    } catch { return ''; }
}

export function writeKioskDesign(value, storage = globalThis.localStorage) {
    try {
        if (KIOSK_DESIGNS.includes(value) && value) storage?.setItem(KIOSK_DESIGN_KEY, value);
        else storage?.removeItem(KIOSK_DESIGN_KEY);
    } catch { /* private mode / full storage: stays as it was */ }
    return readKioskDesign(storage);
}

/** The choices of an item's line, in one sentence: "Meal, Pepsi, Extra cheese". */
export function kioskChoicesText(customizations) {
    return Object.values(customizations || {})
        .flatMap(v => (Array.isArray(v) ? v : v ? [v] : []))
        .map(v => String(v).trim()).filter(Boolean).join(', ');
}
