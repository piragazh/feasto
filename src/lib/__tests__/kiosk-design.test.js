import { describe, it, expect } from 'vitest';
import { readKioskDesign, writeKioskDesign, kioskChoicesText, KIOSK_DESIGN_KEY } from '../kioskDesign';

const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };

describe('kiosk design switch', () => {
    it('is classic until turned on', () => { expect(readKioskDesign(store())).toBe(''); });
    it('keeps light or dark', () => { const s = store(); expect(writeKioskDesign('dark', s)).toBe('dark'); expect(writeKioskDesign('light', s)).toBe('light'); });
    it('goes back to classic, and ignores anything unknown', () => {
        const s = store(); writeKioskDesign('light', s); expect(writeKioskDesign('', s)).toBe('');
        s.setItem(KIOSK_DESIGN_KEY, 'neon'); expect(readKioskDesign(s)).toBe('');
    });
    it('treats storage errors as classic', () => { expect(readKioskDesign({ getItem: () => { throw new Error('x'); } })).toBe(''); });
});

describe('kioskChoicesText', () => {
    it('joins single and multiple choices, skipping empty ones', () => {
        expect(kioskChoicesText({ Size: 'Meal', Drink: 'Pepsi', Extras: ['Cheese', 'Bacon'], Sauce: [], Note: '' })).toBe('Meal, Pepsi, Cheese, Bacon');
    });
    it('handles nothing', () => { expect(kioskChoicesText(undefined)).toBe(''); });
});
