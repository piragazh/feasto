import { describe, it, expect } from 'vitest';
import { typePrice, cleanPrice } from '../price-typing.js';
const type = (keys, whole = false) => [...keys].reduce((v, k) => typePrice(v, k, whole), '');

describe('typing a price on the till\'s keyboard', () => {
    it('1 . 5 0 is one pound fifty', () => { expect(type('1.50')).toBe('1.50'); expect(parseFloat(type('1.50'))).toBe(1.5); });
    it('starts with a point', () => expect(type('.5')).toBe('0.5'));
    it('one point only, and pence stop at two', () => expect(type('1.5.075')).toBe('1.50'));
    it('no silly leading noughts', () => { expect(type('007')).toBe('7'); expect(type('0.50')).toBe('0.50'); });
    it('letters do nothing', () => expect(type('1A2')).toBe('12'));
    it('whole rupees: the point does nothing', () => expect(type('1250.5', true)).toBe('12505'));
    it('what a real keyboard or a paste brings in is cleaned the same way', () => { expect(cleanPrice('£1,250.505')).toBe('1250.50'); expect(cleanPrice('2,50')).toBe('2.50'); expect(cleanPrice('Rs 300', true)).toBe('300'); });
});
