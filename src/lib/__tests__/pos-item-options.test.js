import { describe, it, expect } from 'vitest';
import {
    startSelection, toggleChoice, selectionPrice, firstMissing, missingPrompt,
    selectionSummary, confirmItem, visibleGroups, groupTitle,
    moveMark, startMark, takeChoice,
} from '../pos-item-options';
import { categoryColor, itemColor } from '../posTileColors';
import { maskFromPixels } from '../iconGlyph';

// The live Tilbury "Tower Burger" shape.
const tower = {
    id: 't', name: 'Tower Burger', price: 4.99, pos_price: 4.99,
    customization_options: [
        { name: 'Flaver', type: 'single', required: true, options: [{ label: 'Normal', price: 0 }, { label: 'Spicy', price: 0 }] },
        { name: 'Tower Burger:', type: 'meal_upgrade', required: true,
            options: [{ label: 'On its Own', price: 0 }, { label: 'Meal', price: 2.5, pos_price: 2 }],
            meal_customizations: [{ name: 'Choose A Drink:', type: 'single', required: true, options: [{ label: 'Pepsi', price: 0 }, { label: '7UP', price: 0 }] }] },
        { name: 'Options:', type: 'multiple', required: false, options: [{ label: 'No Mayo', price: 0 }, { label: 'Add extra Cheese ', price: 0.8 }] },
    ],
};
const tap = (item, selection, title, label) => {
    const entry = visibleGroups(item, selection.isMeal).find(e => groupTitle(e.group) === title);
    return toggleChoice(selection, entry, entry.group.options.find(o => o.label === label));
};
const pick = (item, selection, title, label) => tap(item, selection, title, label).selection;

describe('choosing options at the till', () => {
    it('prices a meal with extras at the till prices', () => {
        let s = startSelection(tower);
        expect(selectionPrice(tower, s)).toBe(4.99);
        s = pick(tower, s, 'Flaver', 'Spicy');
        s = pick(tower, s, 'Make it a meal?', 'Meal');
        expect(missingPrompt(firstMissing(tower, s))).toBe('Choose A Drink');
        s = pick(tower, s, 'Choose A Drink', 'Pepsi');
        s = pick(tower, s, 'Options', 'Add extra Cheese ');
        expect(firstMissing(tower, s)).toBe(null);
        expect(selectionPrice(tower, s)).toBe(7.79);
        expect(selectionSummary(tower, s)).toBe('Spicy, Meal, Pepsi, Add extra Cheese');
    });

    it('asks for a drink only with a meal, and forgets it when the meal goes', () => {
        let s = pick(tower, startSelection(tower), 'Flaver', 'Normal');
        expect(firstMissing(tower, s)).toBe(null);
        s = pick(tower, s, 'Make it a meal?', 'Meal');
        s = pick(tower, s, 'Choose A Drink', '7UP');
        s = pick(tower, s, 'Make it a meal?', 'On its Own');
        expect(confirmItem(tower, s, '')).toMatchObject({ price: 4.99, pos_price: 4.99, isMeal: false, mealCustomizations: null, customizations: { Flaver: 'Normal' } });
    });

    it('a line edited from meal to on its own drops the drink from the ticket', () => {
        const line = { customizations: { Flaver: 'Spicy', 'Choose A Drink:': 'Pepsi' }, mealCustomizations: { 'Choose A Drink:': 'Pepsi' }, isMeal: true };
        let s = startSelection(tower, line);
        expect(confirmItem(tower, s, ' no salt ')).toMatchObject({ price: 6.99, isMeal: true, specialInstructions: 'no salt', customizations: line.customizations, mealCustomizations: line.mealCustomizations });
        s = pick(tower, s, 'Make it a meal?', 'On its Own');
        expect(confirmItem(tower, s, '').customizations).toEqual({ Flaver: 'Spicy' });
    });

    it('keeps to the maximum; 0 and empty mean no maximum', () => {
        const pizza = (max) => ({ price: 7, customization_options: [{ name: 'Toppings', type: 'multiple', required: true, max_quantity: max, options: ['a', 'b', 'c'].map(label => ({ label, price: 1 })) }] });
        let s = startSelection(pizza(2));
        for (const label of ['a', 'b']) s = pick(pizza(2), s, 'Toppings', label);
        expect(tap(pizza(2), s, 'Toppings', 'c')).toEqual({ limit: 2 });
        s = pick(pizza(2), s, 'Toppings', 'a');
        expect(selectionPrice(pizza(2), s)).toBe(8);
        let free = startSelection(pizza(0));
        for (const label of ['a', 'b', 'c']) free = pick(pizza(0), free, 'Toppings', label);
        expect(selectionPrice(pizza(0), free)).toBe(10);
    });

    it('unnamed groups get a heading and still save under their real name', () => {
        const item = { price: 5, customization_options: [{ name: '', type: 'single', required: true, options: [{ label: '9"', price: 0 }] }, { name: '', type: 'multiple', options: [] }] };
        const s = startSelection(item);
        expect(missingPrompt(firstMissing(item, s))).toBe('Choose an option');
        expect(confirmItem(item, pick(item, s, 'Options', '9"'), '').customizations).toEqual({ '': '9"' });
    });
});

describe('tile colours', () => {
    it('item colour, then category colour, then automatic', () => {
        const options = { categoryColors: { Pizzas: 'green' }, categories: ['Pizzas', 'Breakfast'] };
        expect(itemColor({ category: 'Pizzas', pos_tile_color: 'red' }, options)).toBe('red');
        expect(itemColor({ category: 'Pizzas', pos_tile_color: 'none' }, options)).toBe('green');
        expect(categoryColor('Burgers and Burger Meals')).toBe('orange');
        expect(categoryColor('Peri Peri Chicken / Meals')).toBe('red');
        expect(categoryColor('Breakfast', options)).toBe('amber');
        expect(categoryColor('', options)).toBe('grey');
    });
});

describe('lifting the drawing from a category icon', () => {
    const image = (size, colourAt) => {
        const data = new Uint8ClampedArray(size * size * 4);
        for (let i = 0; i < size * size; i += 1) data.set([...colourAt(i % size, Math.floor(i / size)), 255], i * 4);
        return data;
    };
    it('finds a white shape on a flat colour and ignores a white frame', () => {
        const mask = maskFromPixels(image(40, (x, y) => {
            if (x < 4 || y < 4 || x > 35 || y > 35) return [255, 255, 255];
            return x > 14 && x < 25 && y > 14 && y < 25 ? [255, 255, 255] : [238, 150, 48];
        }), 40);
        expect(mask[20 * 40 + 20]).toBe(255);
        expect(mask[0]).toBe(0);
        expect(mask[8 * 40 + 8]).toBe(0);
    });
    it('leaves a photo alone', () => {
        expect(maskFromPixels(image(40, (x, y) => [x * 6, y * 6, (x * y) % 255]), 40)).toBe(null);
    });
});

describe('choosing with the keyboard', () => {
    const size = { group: { name: 'Size', type: 'single', required: true, options: [{ label: '500ml' }, { label: '1000ml', price: 40 }, { label: '1500ml', price: 70 }] }, meal: false };
    const extras = { group: { name: 'Extras', type: 'multiple', required: false, max_quantity: 2, options: [{ label: 'Egg' }, { label: 'Cheese' }, { label: 'Onion' }] }, meal: false };
    const none = { picks: {}, mealPicks: {}, isMeal: false };
    it('marks the first choice where one is needed, the picked one when there is one, and nothing on an optional question', () => {
        expect(startMark(none, size)).toBe(0); expect(startMark({ ...none, picks: { Size: '1500ml' } }, size)).toBe(2); expect(startMark(none, extras)).toBe(-1);
    });
    it('takes a choice and never drops it', () => {
        const one = takeChoice(none, size, 1).selection; expect(one.picks.Size).toBe('1000ml');
        const two = takeChoice(takeChoice(none, extras, 0).selection, extras, 0).selection; expect(two.picks.Extras).toEqual(['Egg']);
        const full = takeChoice(takeChoice(two, extras, 1).selection, extras, 2); expect(full.limit).toBe(2);
        expect(takeChoice(none, size, -1).selection).toBe(none); expect(takeChoice(none, size, 9).selection).toBe(none);
    });
    it('arrows: along the row, and by row where there are several', () => {
        const row = [0, 1, 2].map(i => ({ top: 0, left: i * 100 }));
        expect(moveMark('ArrowRight', 0, row)).toBe(1); expect(moveMark('ArrowDown', 0, row)).toBe(1); expect(moveMark('ArrowRight', 2, row)).toBe(2);
        expect(moveMark('ArrowLeft', 0, row)).toBe(0); expect(moveMark('ArrowLeft', 0, row, -1)).toBe(-1); expect(moveMark('ArrowUp', 1, row)).toBe(0);
        expect(moveMark('ArrowDown', -1, row, -1)).toBe(0); expect(moveMark('ArrowLeft', -1, row, -1)).toBe(-1);
        const grid = [0, 1, 2, 3, 4].map(i => ({ top: Math.floor(i / 3) * 80, left: (i % 3) * 100 }));
        expect(moveMark('ArrowDown', 1, grid)).toBe(4); expect(moveMark('ArrowDown', 2, grid)).toBe(4); expect(moveMark('ArrowUp', 4, grid)).toBe(1);
        expect(moveMark('ArrowDown', 3, grid)).toBe(3); expect(moveMark('ArrowUp', 1, grid)).toBe(1); expect(moveMark('ArrowUp', 1, grid, -1)).toBe(-1);
    });
});
