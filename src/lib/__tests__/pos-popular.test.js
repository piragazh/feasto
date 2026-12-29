import { describe, expect, it } from 'vitest';
import { POPULAR_LIMIT, keptRank, keepRank, popularItems, rankBySales } from '../pos-popular.js';

const item = (id, category) => ({ id, name: id, category });
const pick = (menu, opts = {}) => popularItems({ groups: [...new Set(menu.map(i => i.category))].map(c => menu.filter(i => i.category === c)), ...opts }).map(i => i.id);

describe('rankBySales', () => {
    it('counts how many were sold, the most first', () => {
        expect(rankBySales([
            { items: [{ menu_item_id: 'tea', quantity: 3 }, { menu_item_id: 'vadai', quantity: 1 }] },
            { items: [{ menu_item_id: 'vadai', quantity: 5 }, { menu_item_id: 'milk' }] },
        ])).toEqual(['vadai', 'tea', 'milk']);
    });
    it('leaves out orders that did not go through, and lines with no menu item', () => {
        expect(rankBySales([
            { status: 'cancelled', items: [{ menu_item_id: 'a', quantity: 9 }] }, { status: 'refunded', items: [{ menu_item_id: 'b', quantity: 9 }] },
            { status: 'rejected', items: [{ menu_item_id: 'c', quantity: 9 }] }, { status: 'completed', items: [{ name: 'Custom', quantity: 4 }, { menu_item_id: 'd', quantity: 1 }] }, { status: 'completed' }, null,
        ])).toEqual(['d']);
    });
    it('a line rung in on the till counts for its menu item, not for the line', () => {
        expect(rankBySales([{ items: [{ menu_item_id: 'tea', id: 'tea_1700', quantity: 1 }] }])).toEqual(['tea']);
    });
});

describe('popularItems', () => {
    const menu = [item('d1', 'Dosai'), item('d2', 'Dosai'), item('d3', 'Dosai'), item('t1', 'Tea'), item('t2', 'Tea'), item('s1', 'Sweets')];
    it('stands in menu order, so a tile keeps its place when its sales move', () => {
        expect(pick(menu, { ranked: ['t2', 'd3', 'd1'], limit: 3 })).toEqual(['d1', 'd3', 't2']);
        expect(pick(menu, { ranked: ['d1', 't2', 'd3'], limit: 3 })).toEqual(['d1', 'd3', 't2']);
    });
    it('the shop\'s own choice comes before what sold most', () => {
        expect(pick(menu, { picked: ['s1', 't1'], ranked: ['d1', 'd2', 'd3'], limit: 3 })).toEqual(['d1', 't1', 's1']);
    });
    it('a new shop with no sales gets a few of every category, not one long category', () => {
        expect(pick(menu, { limit: 4 })).toEqual(['d1', 'd2', 't1', 's1']);
    });
    it('an item that is off the menu makes room for the next one', () => {
        expect(pick(menu, { picked: ['gone'], ranked: ['off', 't1', 'd2'], limit: 2 })).toEqual(['d2', 't1']);
    });
    it('a small menu is simply all of it, once each', () => {
        expect(pick(menu, { picked: ['t1', 't1'], ranked: ['t1', 'd1'] })).toEqual(['d1', 'd2', 'd3', 't1', 't2', 's1']); expect(POPULAR_LIMIT).toBe(30);
    });
});

describe('kept on the till', () => {
    const storage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
    const day = 86400000;
    it('is worked out once a week, so the first screen does not change under the staff\'s hands', () => {
        const s = storage(); keepRank('r1', ['a', 'b'], 0, s);
        expect(keptRank('r1', 6 * day, s)).toEqual({ ids: ['a', 'b'], fresh: true }); expect(keptRank('r1', 8 * day, s)).toEqual({ ids: ['a', 'b'], fresh: false });
        expect(keptRank('r2', 0, s)).toEqual({ ids: [], fresh: false });
    });
    it('a new shop looks again the next day: the first sales matter most', () => {
        const s = storage(); keepRank('r1', ['a'], 0, s, 12); expect(keptRank('r1', 0.5 * day, s).fresh).toBe(true); expect(keptRank('r1', 1.5 * day, s).fresh).toBe(false);
    });
    it('blocked or broken storage is only an empty list', () => {
        expect(keptRank('r1', 0, { getItem: () => { throw new Error('blocked'); } })).toEqual({ ids: [], fresh: false }); expect(keptRank('r1', 0, { getItem: () => '{oops' })).toEqual({ ids: [], fresh: false });
        expect(() => keepRank('r1', ['a'], 0, { setItem: () => { throw new Error('full'); } })).not.toThrow();
    });
});
