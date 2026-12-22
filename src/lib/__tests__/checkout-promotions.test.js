import { describe, it, expect } from 'vitest';
import { refreshPromotions, mergeAutoPromotions } from '../checkout-promotions';

const web15 = { id: 'web15', promotion_type: 'percentage_off', discount_value: 15, minimum_order: 20 };
const pence = (list) => list.map((p) => Math.round(p.discount * 100));

describe('offers follow the basket', () => {
    it('REGRESSION 22 Dec: 15% of an old £25.79 basket is repriced for £24.59', () => {
        const old = mergeAutoPromotions([], [web15], 25.79);
        expect(pence(old)).toEqual([387]);
        expect(pence(refreshPromotions(old, 24.59))).toEqual([369]);
        expect(pence(mergeAutoPromotions(old, [web15], 24.59))).toEqual([369]);
    });
    it('the same offer is never counted twice', () => {
        expect(pence(refreshPromotions([{ ...web15, discount: 3.87 }, { ...web15, discount: 3.69 }], 24.59))).toEqual([369]);
    });
    it('drops an offer when the basket falls below its minimum', () => {
        expect(refreshPromotions([{ ...web15, discount: 3.87 }], 19.99)).toEqual([]);
    });
    it('returns the same array when nothing changed, so screens do not loop', () => {
        const list = refreshPromotions([{ ...web15, discount: 0 }], 24.59);
        expect(refreshPromotions(list, 24.59)).toBe(list);
        expect(mergeAutoPromotions(list, [web15], 24.59)).toBe(list);
    });
    it('leaves buy-one-get-one amounts and an unloaded basket alone', () => {
        const bogo = [{ id: 'x_bogo', promotion_type: 'buy_one_get_one', discount: 5, is_automatic: true }];
        expect(refreshPromotions(bogo, 10)).toBe(bogo);
        const list = [{ ...web15, discount: 3.87 }];
        expect(refreshPromotions(list, 0)).toBe(list);
    });
});
