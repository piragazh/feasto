import { describe, it, expect } from 'vitest';
import { usableOptionGroups, withUsableOptions, duplicateGroupNames } from '../option-groups';
import { missingRequired } from '../item-pricing';

// The live Tilbury "Smash Box Meal" shape: a drink, an unnamed extras group and
// an EMPTY unnamed group left behind in the editor.
const smashBox = {
    id: 'm2', name: 'Smash Box Meal', price: 10.99, pos_price: 9.99,
    customization_options: [
        { name: 'Choose A Drink:', type: 'single', required: true, options: [{ label: 'Pepsi Max 330ml Can', price: 0 }] },
        { name: '', type: 'multiple', required: false, options: [{ label: 'Plain', price: 0 }, { label: 'Add extra Cheese ', price: 0.8 }] },
        { name: '', type: 'single', required: false, options: [] },
    ],
};

describe('option groups', () => {
    it('drops groups with nothing to choose', () => {
        expect(usableOptionGroups(smashBox.customization_options)).toHaveLength(2);
        expect(withUsableOptions(smashBox).customization_options.map(g => g.name)).toEqual(['Choose A Drink:', '']);
    });

    it('returns the same item when nothing is dropped (stable for React)', () => {
        const clean = { ...smashBox, customization_options: smashBox.customization_options.slice(0, 2) };
        expect(withUsableOptions(clean)).toBe(clean);
        expect(withUsableOptions(null)).toBe(null);
    });

    it('the empty group no longer collides with the real unnamed group', () => {
        expect(duplicateGroupNames(smashBox.customization_options)).toEqual([]);
    });

    it('flags two real groups sharing a name, or both unnamed', () => {
        expect(duplicateGroupNames([
            { name: '', options: [{ label: 'a' }] },
            { name: '', options: [{ label: 'b' }] },
        ])).toEqual(['(no name)']);
        expect(duplicateGroupNames([
            { name: 'Drink:', options: [{ label: 'a' }] },
            { name: 'drink', options: [{ label: 'b' }] },
        ])).toEqual(['drink']);
    });

    it('a required group with no options never blocks an order on the server', () => {
        const item = { customization_options: [{ name: 'Size', required: true, options: [] }] };
        expect(missingRequired(item, {})).toEqual([]);
        expect(missingRequired(smashBox, {})).toEqual(['Choose A Drink']);
    });
});

describe('server pricing with the old empty group', async () => {
    const { priceSelection } = await import('../item-pricing');
    it('an extra on the unnamed group is priced, not refused', () => {
        const r = priceSelection(smashBox, { 'Choose A Drink:': 'Pepsi Max 330ml Can', '': ['Add extra Cheese '] }, {});
        expect(r.error).toBeUndefined();
        expect(Math.round(r.unitPrice * 100 || r.price * 100 || r.total * 100)).toBe(1079);
    });
});
