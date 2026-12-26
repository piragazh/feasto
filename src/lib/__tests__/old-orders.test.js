import { describe, it, expect } from 'vitest';
import { isOldPendingOrder, alertsFor } from '../old-orders.js';

// Local clock times, as the till sees them. created_date reaches the till in UTC.
const at = (s) => new Date(s);
const placed = (s, over = {}) => ({ id: s, order_source: 'online', status: 'pending', created_date: at(s).toISOString(), ...over });

describe('old orders nobody accepted', () => {
    const now = at('2026-12-26T18:00:00');
    it('one from days ago is old', () => expect(isOldPendingOrder(placed('2026-12-14T00:05:00'), now)).toBe(true));
    it('one placed yesterday lunchtime is old', () => expect(isOldPendingOrder(placed('2026-12-25T13:00:00'), now)).toBe(true));
    it("today's orders still ring, however long they have waited", () => {
        for (const t of ['17:59', '12:00', '00:01']) expect(isOldPendingOrder(placed(`2026-12-26T${t}:00`), now), t).toBe(false);
    });
    it('REGRESSION GUARD: an order placed just before midnight still rings after it', () => {
        const o = placed('2026-12-25T23:50:00');
        expect(isOldPendingOrder(o, at('2026-12-26T00:10:00'))).toBe(false);
        expect(isOldPendingOrder(o, at('2026-12-26T04:00:00'))).toBe(false);
        expect(isOldPendingOrder(o, at('2026-12-26T06:00:00'))).toBe(true);
    });
    it('a scheduled order is judged by when it is due, not when it was placed', () => {
        const o = placed('2026-12-14T00:05:00', { is_scheduled: true, scheduled_for: '2026-12-26T19:00' });
        expect(isOldPendingOrder(o, at('2026-12-20T12:00:00'))).toBe(false);      // still days ahead
        expect(isOldPendingOrder(o, now)).toBe(false);                             // due today
        expect(isOldPendingOrder(o, at('2026-12-26T23:59:00'))).toBe(false);
        expect(isOldPendingOrder(o, at('2026-12-27T00:30:00'))).toBe(false);      // due last night, shop may be open
        expect(isOldPendingOrder(o, at('2026-12-27T09:00:00'))).toBe(true);
    });
    it('a scheduled order with no usable time falls back to when it was placed', () => {
        for (const scheduled_for of [null, '', 'soon']) {
            expect(isOldPendingOrder(placed('2026-12-14T00:05:00', { is_scheduled: true, scheduled_for }), now)).toBe(true);
            expect(isOldPendingOrder(placed('2026-12-26T17:00:00', { is_scheduled: true, scheduled_for }), now)).toBe(false);
        }
    });
    it('when in doubt it rings: no date, or a bad one', () => {
        for (const created_date of [undefined, null, '', 'nonsense']) expect(isOldPendingOrder({ created_date }, now)).toBe(false);
        expect(isOldPendingOrder(null, now)).toBe(false);
    });
    it('reads a server time with no zone as UTC', () => {
        const iso = at('2026-12-25T23:50:00').toISOString().replace('Z', '000');
        expect(isOldPendingOrder({ created_date: iso }, at('2026-12-26T00:10:00'))).toBe(false);
    });
    it('splits a mixed list, newest first as given', () => {
        const a = placed('2026-12-26T17:55:00'), b = placed('2026-12-26T12:00:00'), c = placed('2026-12-14T00:05:00');
        expect(alertsFor([a, b, c], now)).toEqual({ ringing: [a, b], old: [c] });
        expect(alertsFor(undefined, now)).toEqual({ ringing: [], old: [] });
    });
});
