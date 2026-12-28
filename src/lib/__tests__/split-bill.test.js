import { describe, it, expect } from 'vitest';
import { billUnits, evenShares, itemShares } from '../split-bill.js';

const sum = (a) => Math.round(a.reduce((s, n) => s + n, 0) * 100) / 100;
describe('sharing a bill equally', () => {
    it('REGRESSION: £34.99 for two is not 2 x £17.50', () => { expect(evenShares(34.99, 2)).toEqual([17.5, 17.49]); });
    it('always adds up to the bill, and nobody pays more than a penny extra', () => {
        for (const [total, n] of [[10, 3], [0.05, 4], [100, 7], [33.33, 20], [61.2, 6]]) { const s = evenShares(total, n); expect(s).toHaveLength(n); expect(sum(s)).toBe(total); expect(Math.round((Math.max(...s) - Math.min(...s)) * 100)).toBeLessThanOrEqual(1); }
    });
    it('whole rupees where there are no small coins', () => { expect(evenShares(620, 3, true)).toEqual([207, 207, 206]); expect(sum(evenShares(620.5, 3, true))).toBe(620.5); });
});
describe('sharing a bill by item', () => {
    it('each one of a line can go to a different person; voided lines are not on the bill', () => {
        expect(billUnits([{ id: 'a', items: [{ name: 'Tea', price: 2, quantity: 2 }, { name: 'Gone', price: 9, quantity: 1, voided: true }] }]).map(u => [u.name, u.price])).toEqual([['Tea', 2], ['Tea', 2]]);
    });
    it('a discount is shared in proportion, so it can always be finished', () => { expect(itemShares(27, [20, 10])).toEqual([18, 9]); });
    it('the odd penny goes somewhere, never missing', () => { expect(sum(itemShares(10, [3.33, 3.33, 3.34]))).toBe(10); expect(sum(itemShares(9.99, [5, 5, 5]))).toBe(9.99); });
    it('part way through, a person sees what they have so far', () => { expect(itemShares(27, [20, 0], 30)).toEqual([18, 0]); });
});
