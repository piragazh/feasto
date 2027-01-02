import { describe, expect, it } from 'vitest';
import { autoMinutes, finishIfDue, finishNow, minutesLeft, onTheClock } from '../auto-kitchen.js';

const now = Date.parse('2027-01-02T10:00:00Z'), at = (m) => new Date(now - m * 60000).toISOString();
const order = (o) => ({ id: '1', order_source: 'pos', status: 'confirmed', order_type: 'takeaway', payment_status: 'payment_confirmed', created_date: at(31), items: [{ name: 'Tea', quantity: 1 }], ...o });
const due = (o, minutes = 30) => finishIfDue(order(o), minutes, now);

describe('orders that finish by themselves', () => {
    it('is off unless the shop switched it on', () => { expect(autoMinutes({})).toBe(0); expect(autoMinutes({ kitchen_auto_minutes: null })).toBe(0); expect(autoMinutes({ kitchen_auto_minutes: 30 })).toBe(30); expect(autoMinutes({ kitchen_auto_minutes: 9999 })).toBe(180); expect(due({}, 0)).toBeNull(); });
    it('a paid counter sale is completed, timed for when it was due', () => { expect(due({})).toMatchObject({ status: 'collected', kitchen: { stage: 'bumped', bumped_by: 'timer', bumped_at: at(1) } }); });
    it('not a minute early', () => { expect(due({ created_date: at(29) })).toBeNull(); expect(minutesLeft(order({ created_date: at(18) }), 30, now)).toBe(12); });
    it('a table is served, and its bill stays open', () => { const u = due({ order_type: 'dine_in', table_id: 't1', status: 'preparing', payment_status: 'pending_payment' }); expect(u).toMatchObject({ status: 'ready_for_collection', kitchen: { stage: 'bumped' } }); expect(u.payment_status).toBeUndefined(); });
    it('a phone order to pay later waits, ready, for its customer', () => { expect(due({ order_type: 'collection', pay_on: 'collection', payment_status: 'pending_payment' })).toMatchObject({ status: 'ready_for_collection' }); });
    it('a delivery is food ready, once; it is not "on its way"', () => { const u = due({ order_type: 'delivery' }); expect(u).toMatchObject({ status: 'preparing', kitchen: { stage: 'ready' } }); expect(due({ order_type: 'delivery', ...u })).toBeNull(); });
    it('both fields of a kiosk order', () => { expect(due({ order_source: 'kiosk', order_status: 'confirmed' })).toMatchObject({ status: 'collected', order_status: 'completed' }); expect(due({ order_source: 'kiosk', order_status: 'confirmed', payment_method: 'pay_at_counter', payment_status: 'pending_payment' })).toBeNull(); });
    it('leaves alone: website and app orders, orders nobody accepted, cancelled and finished ones', () => {
        for (const o of [{ order_source: 'online' }, { order_source: 'third_party' }, { order_source: undefined }, { order_source: 'qr', status: 'pending' }, { status: 'cancelled' }, { status: 'collected' }, { status: 'refunded' }]) expect(due(o), JSON.stringify(o)).toBeNull();
    });
    it('food kept for later is not cooking; a course sent later has its own time', () => {
        expect(due({ order_type: 'dine_in', items: [{ name: 'a', fired: false }] })).toBeNull();
        const two = (m) => ({ order_type: 'dine_in', table_id: 't', payment_status: 'pending_payment', status: 'ready_for_collection', created_date: at(60), kitchen: { stage: 'bumped', cycle: at(50) }, items: [{ name: 'a', course: 'starter', fired: true, fired_at: at(50) }, { name: 'b', course: 'main', fired: true, fired_at: at(m) }] });
        expect(due(two(5))).toBeNull(); expect(due(two(31))).toMatchObject({ kitchen: { stage: 'bumped', cycle: at(31) } });
    });
    it('a sale taken with no internet counts from when it was taken', () => { expect(due({ created_date: at(1), offline_created: true, offline_created_at: at(45) })).toMatchObject({ kitchen: { bumped_at: at(15) } }); });
    it('once finished it is not finished again', () => { const o = order({ order_type: 'dine_in', table_id: 't', payment_status: 'pending_payment' }); const after = { ...o, ...finishNow(o) }; expect(onTheClock(after)).toBe(false); expect(finishIfDue(after, 30, now)).toBeNull(); });
});
