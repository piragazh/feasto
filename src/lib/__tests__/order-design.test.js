import { describe, it, expect } from 'vitest';
import { tilesDesignOn, orderAccentVars, missingChoice, missingLabel, questionName, choicesText, stepChoice } from '../orderDesign';

const burger = {
    customization_options: [
        { name: 'Flavour', type: 'single', options: [{ label: 'Normal' }, { label: 'Spicy' }] },
        { name: 'Meal', type: 'meal_upgrade', options: [{ label: 'On its own' }, { label: 'Meal', price: 2 }],
          meal_customizations: [{ name: 'Drink', type: 'single', required: true, options: [{ label: 'Pepsi' }] }] },
        { name: 'Extras', type: 'multiple', max_quantity: 3, options: [{ label: 'Cheese' }, { label: 'BBQ dip' }] },
    ],
};

describe('tilesDesignOn', () => {
    it('follows the restaurant, and a link can preview or turn it off', () => {
        expect(tilesDesignOn({ menu_layout: 'tiles' }, '', null)).toBe(true);
        expect(tilesDesignOn({ menu_layout: 'grid' }, '', null)).toBe(false);
        expect(tilesDesignOn({ menu_layout: 'grid' }, '?id=1&design=tiles', null)).toBe(true);
        expect(tilesDesignOn({ menu_layout: 'tiles' }, '?design=classic', null)).toBe(false);
        expect(tilesDesignOn(null, '', null)).toBe(false);
    });
    it('remembers a preview for the tab, so checkout matches the menu', () => {
        const box = new Map();
        const store = { getItem: k => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
        expect(tilesDesignOn({ menu_layout: 'list' }, '?design=tiles', store)).toBe(true);
        expect(tilesDesignOn({ menu_layout: 'list' }, '', store)).toBe(true);
        expect(tilesDesignOn({ menu_layout: 'tiles' }, '?design=classic', store)).toBe(false);
        expect(tilesDesignOn({ menu_layout: 'tiles' }, '', store)).toBe(false);
    });
});

describe('orderAccentVars', () => {
    it('keeps a readable brand colour and replaces a pale one', () => {
        const contrast = (a) => (a === '#111111' ? 12 : 2.8);
        expect(orderAccentVars({ primary: '#111111', onPrimary: '#ffffff' }, contrast)['--order-accent']).toBe('#111111');
        expect(orderAccentVars({ primary: '#f97316', onPrimary: '#ffffff' }, contrast)).toEqual({ '--order-accent': '#C2410C', '--order-on-accent': '#ffffff' });
    });
});

describe('missingChoice', () => {
    it('asks for a meal drink only once Meal is chosen', () => {
        expect(missingChoice(burger, { Flavour: 'Normal', Meal: 'On its own' })).toBeNull();
        expect(missingChoice(burger, { Flavour: 'Normal', Meal: 'Meal', Meal_meal_customizations: {} })).toEqual({ name: 'Drink', meal: true });
        expect(missingChoice(burger, { Meal: 'Meal', Meal_meal_customizations: { Drink: 'Pepsi' } })).toBeNull();
    });
    it('treats an empty list as unanswered', () => {
        const item = { customization_options: [{ name: 'Sauce', type: 'multiple', required: true, options: [] }] };
        expect(missingChoice(item, { Sauce: [] })).toEqual({ name: 'Sauce', meal: false });
        expect(missingLabel({ name: 'Drink' })).toBe('Choose drink');
        expect(missingLabel({ name: 'Choose A Drink:' })).toBe('Choose A Drink');
        expect(questionName({ name: 'Tower Burger:', type: 'meal_upgrade' })).toBe('Make it a meal?');
        expect(questionName({ name: 'Extras:' })).toBe('Extras');
    });
});

describe('choicesText', () => {
    it('lists the choices, meal questions after the meal, with counts', () => {
        expect(choicesText(
            { Flavour: 'Spicy ', Meal: 'Meal', Meal_meal_customizations: { Drink: 'Pepsi' }, Extras: ['Cheese', 'BBQ dip'] },
            { Extras_Cheese: 1, 'Extras_BBQ dip': 2 },
        )).toBe('Spicy, Meal, Pepsi, Cheese, 2× BBQ dip');
        expect(choicesText(null)).toBe('');
    });
});

describe('stepChoice', () => {
    const start = { customizations: { Extras: [] }, itemQuantities: { Extras_Cheese: 0, 'Extras_BBQ dip': 0 } };
    const step = (s, label, delta) => stepChoice(s, { path: ['Extras'], prefix: 'Extras_', label, delta, max: 3 });
    it('adds, counts and removes a choice', () => {
        let s = step(start, 'Cheese', 1);
        expect(s.customizations.Extras).toEqual(['Cheese']);
        s = step(s, 'Cheese', 1);
        expect(s.itemQuantities.Extras_Cheese).toBe(2);
        expect(s.customizations.Extras).toEqual(['Cheese']);
        s = step(s, 'Cheese', -2);
        expect(s.customizations.Extras).toEqual([]);
    });
    it('stops at the question limit', () => {
        let s = step(start, 'Cheese', 1); s = step(s, 'Cheese', 1); s = step(s, 'BBQ dip', 1);
        expect(step(s, 'BBQ dip', 1)).toBeNull();
    });
    it('works inside a meal', () => {
        const s = stepChoice({ customizations: {}, itemQuantities: {} },
            { path: ['Meal_meal_customizations', 'Dips'], prefix: 'Meal_meal_Dips_', label: 'BBQ', delta: 1 });
        expect(s.customizations.Meal_meal_customizations.Dips).toEqual(['BBQ']);
        expect(s.itemQuantities.Meal_meal_Dips_BBQ).toBe(1);
    });
});
