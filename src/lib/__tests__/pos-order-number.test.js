import { describe, it, expect, beforeEach } from 'vitest';
import { tillPrefix, sequenceOf, highestToday, seedTillNumber, nextTillNumber, formatTillNumber } from '../pos-order-number.js';

// Minimal localStorage for the node test environment.
beforeEach(() => {
    const store = new Map();
    globalThis.window = { localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) } };
});

describe('till order numbers', () => {
    it('prefix carries the till number from till 2 up', () => {
        expect(tillPrefix(1)).toBe('P');
        expect(tillPrefix(undefined)).toBe('P');
        expect(tillPrefix(2)).toBe('P2');
        expect(formatTillNumber('P2', 7)).toBe('P2-007');
    });
    it('reads only this till\'s numbers', () => {
        expect(sequenceOf('P-023', 'P')).toBe(23);
        expect(sequenceOf('P2-023', 'P')).toBe(0);
        expect(sequenceOf('K-023', 'P')).toBe(0);
        expect(sequenceOf('C-123456', 'P')).toBe(0);
    });
    it('counts up per till per day, and restarts the next day', () => {
        const day1 = new Date('2026-12-13T10:00:00Z');
        const a = nextTillNumber({ restaurantId: 'r', terminal: 1, timeZone: 'Europe/London', now: day1 });
        const b = nextTillNumber({ restaurantId: 'r', terminal: 1, timeZone: 'Europe/London', now: day1 });
        const t2 = nextTillNumber({ restaurantId: 'r', terminal: 2, timeZone: 'Europe/London', now: day1 });
        expect([a, b, t2]).toEqual(['P-001', 'P-002', 'P2-001']);
        expect(nextTillNumber({ restaurantId: 'r', terminal: 1, timeZone: 'Europe/London', now: new Date('2026-12-14T10:00:00Z') })).toBe('P-001');
    });
    it('a reloaded till carries on from the day\'s saved orders, never reusing a number', () => {
        const now = new Date('2026-12-13T18:00:00Z');
        const orders = [
            { order_number: 'P-041', created_date: '2026-12-13T17:00:00' },
            { order_number: 'P-099', created_date: '2026-12-12T17:00:00' }, // yesterday
            { order_number: 'P2-060', created_date: '2026-12-13T17:30:00' }, // other till
        ];
        expect(highestToday(orders, 'P', 'Europe/London', now)).toBe(41);
        seedTillNumber({ restaurantId: 'r', terminal: 1, timeZone: 'Europe/London', orders, now });
        expect(nextTillNumber({ restaurantId: 'r', terminal: 1, timeZone: 'Europe/London', now })).toBe('P-042');
    });
    it('the day follows the restaurant clock (Colombo is ahead of UTC)', () => {
        // 20:00Z on 12 Dec is 01:30 on 13 Dec in Colombo.
        const now = new Date('2026-12-12T20:00:00Z');
        expect(highestToday([{ order_number: 'P-005', created_date: '2026-12-12T19:00:00' }], 'P', 'Asia/Colombo', now)).toBe(5);
        expect(highestToday([{ order_number: 'P-005', created_date: '2026-12-12T10:00:00' }], 'P', 'Asia/Colombo', now)).toBe(0);
    });
});
