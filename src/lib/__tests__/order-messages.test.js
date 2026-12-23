import { describe, it, expect } from 'vitest';
import { conversations, orderLabel, toAlert, messageTime } from '../order-messages';

const at = (min) => new Date(Date.UTC(2026, 11, 21, 19, min)).toISOString().replace('Z', '000');
const m = (id, order_id, sender_type, message, min, x = {}) => ({ id, order_id, sender_type, message, created_date: at(min), is_read: false, ...x });

describe('order messages on the till', () => {
    it('groups by order, newest first, with unread and needs-reply', () => {
        const c = conversations([m('1', 'A', 'customer', 'hi', 1, { is_read: true }), m('2', 'A', 'restaurant', 'hello', 2), m('3', 'B', 'customer', 'where?', 5)]);
        expect(c.map((x) => [x.orderId, x.unread, x.needsReply])).toEqual([['B', 1, true], ['A', 0, false]]);
    });
    it('REGRESSION GUARD: read but never answered still shows as no reply', () => {
        const [c] = conversations([m('0', 'A', 'restaurant', 'Restaurant ACCEPTED order via WhatsApp', 0), m('1', 'A', 'customer', 'Any update?', 6, { is_read: true })]);
        expect([c.unread, c.needsReply]).toEqual([0, true]);
    });
    it('an automatic note is not a conversation or a reply', () => {
        expect(conversations([m('0', 'A', 'restaurant', 'Restaurant ACCEPTED order via WhatsApp', 0)])).toEqual([]);
        const [c] = conversations([m('1', 'A', 'customer', 'hi', 1), m('2', 'A', 'restaurant', 'Restaurant ACCEPTED order via WhatsApp', 2)]);
        expect(c.needsReply).toBe(true);
    });
    it('uses the short order number', () => {
        expect(orderLabel(null, '6b2af27072fb194b5d31f5f7')).toBe('#31f5f7');
        expect(orderLabel({ id: 'x', order_number: 'C-602118' })).toBe('C-602118');
    });
    it('rings only for recent, unread, undismissed customer messages', () => {
        const now = messageTime({ created_date: at(59) });
        const list = [m('new', 'A', 'customer', 'x', 50), m('gone', 'A', 'customer', 'x', 51), m('read', 'A', 'customer', 'x', 52, { is_read: true }), m('mine', 'A', 'restaurant', 'x', 53), m('old', 'A', 'customer', 'x', -30)];
        expect(toAlert(list, new Set(['gone']), now).map((x) => x.id)).toEqual(['new']);
    });
});
