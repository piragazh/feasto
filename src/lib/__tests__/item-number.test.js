import { describe, it, expect } from 'vitest';
import { addKey, findByNumber, numberClash, proposeNumbers, readEntry, sameNumber } from '../item-number.js';

const items = [
    { id: 't', name: 'Masala Tea', menu_item_no: '15', price: 150 },
    { id: 'o', name: 'Vadai', menu_item_no: '1', price: 70 },
    { id: 'p', name: 'Strips', menu_item_no: 'P5', price: 7 },
    { id: 's', name: 'Rolls', menu_item_no: '7', is_available: false },
    { id: 'n', name: 'No number', menu_item_no: null },
];

describe('what was typed', () => {
    it('a number, or a quantity and a number', () => {
        expect(readEntry('15')).toEqual({ quantity: 1, number: '15' });
        expect(readEntry('3*15')).toEqual({ quantity: 3, number: '15' });
        expect(readEntry('12*')).toEqual({ quantity: 12, number: '' });
        expect(readEntry('')).toEqual({ quantity: 1, number: '' });
        expect(readEntry('p5')).toEqual({ quantity: 1, number: 'P5' });
    });
    it('builds up key by key and ignores keys that mean nothing', () => {
        const type = (keys) => [...keys].reduce(addKey, '');
        expect(type('15')).toBe('15'); expect(type('3*15')).toBe('3*15'); expect(type('p5')).toBe('P5');
        expect(type('*15')).toBe('15');              // nothing to multiply yet
        expect(type('3**15')).toBe('3*15');
        expect(type('A*5')).toBe('A5');              // a letter is not a quantity
        expect(type('100*5')).toBe('1005');          // over 99 is not a quantity
        expect(type('0*5')).toBe('05');
        expect(type('1 5.-')).toBe('15');
        expect(type('1'.repeat(60))).toHaveLength(24);
    });
});

describe('finding the item', () => {
    it('whatever the capitals, spaces, dashes or leading zeros', () => {
        expect(findByNumber(items, '15').item.id).toBe('t');
        for (const n of ['015', ' 15 ']) expect(findByNumber(items, n).item.id).toBe('t');
        for (const n of ['p5', 'P-5', 'P 5']) expect(findByNumber(items, n).item.id).toBe('p');
        expect(findByNumber(items, '1').item.id).toBe('o');
        expect(sameNumber('0', '0')).toBe(true); expect(sameNumber('', '')).toBe(false); expect(sameNumber(null, undefined)).toBe(false);
    });
    it('off sale is not the same as not there', () => {
        expect(findByNumber(items, '7')).toMatchObject({ item: { id: 's' }, soldOut: true });
        expect(findByNumber(items, '99')).toEqual({ item: null, soldOut: false });
        expect(findByNumber(items, '')).toEqual({ item: null, soldOut: false });
        // the one on sale wins if two share a number
        expect(findByNumber([{ id: 'x', menu_item_no: '15', is_available: false }, ...items], '15')).toMatchObject({ item: { id: 't' }, soldOut: false });
    });
    it('says who already has a number', () => {
        expect(numberClash(items, '015', 'o').id).toBe('t');
        expect(numberClash(items, '15', 't')).toBeNull();
        expect(numberClash(items, '', 'o')).toBeNull();
    });
});

describe('numbering a menu', () => {
    const cat = (name, n, over = {}) => ({ name, items: Array.from({ length: n }, (_, i) => ({ id: `${name}${i}`, name: `${name} ${i}`, ...over })) });
    it('by category: each starts a new ten and has room to grow', () => {
        const p = proposeNumbers([cat('Eats', 8), cat('Dosai', 17), cat('Tea', 10)]);
        expect(p.Eats0).toBe('1'); expect(p.Eats7).toBe('8'); expect(p.Dosai0).toBe('11'); expect(p.Dosai16).toBe('27');
        expect(p.Tea0).toBe('31'); expect(p.Tea9).toBe('40');
        expect(new Set(Object.values(p)).size).toBe(35);
        // Tea fills its ten, so what follows leaves it another
        expect(proposeNumbers([cat('Tea', 10), cat('Juice', 1)]).Juice0).toBe('21');
    });
    it('straight through', () => {
        const p = proposeNumbers([cat('Eats', 2), cat('Tea', 2)], 'straight');
        expect(p).toEqual({ Eats0: '1', Eats1: '2', Tea0: '3', Tea1: '4' });
    });
    it('never touches a number already given, and never repeats one', () => {
        const groups = [{ name: 'A', items: [{ id: 'a', menu_item_no: '1' }, { id: 'b' }] }, { name: 'B', items: [{ id: 'c', menu_item_no: '27' }, { id: 'd', menu_item_no: 'P5' }, { id: 'e' }] }];
        expect(proposeNumbers(groups)).toEqual({ b: '31', e: '41' });
        expect(proposeNumbers(groups, 'straight')).toEqual({ b: '2', e: '3' });
        expect(proposeNumbers([{ name: 'A', items: [{ id: 'a', menu_item_no: '01' }, { id: 'b' }] }], 'straight')).toEqual({ b: '2' });
        expect(proposeNumbers([{ name: 'A', items: [{ id: 'a', menu_item_no: '4' }] }])).toEqual({});
    });
});
