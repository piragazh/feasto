/**
 * What is on a table when some of it is still on the till: orders taken with no
 * connection must show and be payable, once each, before and after they sync.
 */
import { describe, it, expect } from 'vitest';
import { keptTableOrder, tableBills, tableAmountDue, isOpenTableOrder, canClearTable } from '../pos-table-logic.js';

const kept = (id, over = {}) => ({ offline_id: id, restaurant_id: 'r1', order_type: 'dine_in', table_id: 't1', table_number: 'Table 1', status: 'preparing', payment_method: null, discount: 0, created_at: '2026-12-27T20:13:25.512Z', items: [{ name: 'Pittu', price: 180, quantity: 2 }, { name: 'Tea', price: 50.5, quantity: 1 }], ...over });
const sent = (id, over = {}) => ({ id, order_type: 'dine_in', table_id: 't1', status: 'preparing', payment_status: 'pending_payment', total: 300, ...over });
const none = new Set();

describe('an order kept on the till', () => {
    it('reads like any other unpaid table order', () => {
        const o = keptTableOrder(kept('offline_a'));
        expect(o).toMatchObject({ id: 'offline_a', kept_on_till: true, total: 410.5, subtotal: 410.5, created_date: '2026-12-27T20:13:25.512Z' });
        expect(isOpenTableOrder(o)).toBe(true);
        expect(canClearTable([o])).toMatchObject({ allowed: false, unpaidCount: 1, amountDue: 410.5 });
    });
    it('goes on the same bill as orders the server knows', () => {
        const bill = tableBills([sent('s1')], [kept('offline_a')], none);
        expect(bill.map(o => o.id)).toEqual(['s1', 'offline_a']); expect(tableAmountDue(bill)).toBe(710.5);
    });
    it('is never shown twice once the server has it', () => {
        expect(tableBills([sent('s1', { offline_id: 'offline_a' })], [kept('offline_a')], none).map(o => o.id)).toEqual(['s1']);
    });
    it('is not owed again once it is paid here, by either of its names', () => {
        const paid = new Set(['offline_a', 's2']);
        expect(tableBills([], [kept('offline_a')], paid)).toEqual([]);
        expect(tableBills([sent('s1', { offline_id: 'offline_a' }), sent('s2')], [], paid)).toEqual([]);
    });
    it('is off the table once it is voided here', () => {
        expect(tableBills([], [kept('offline_a', { void: { reason_code: 'other' } })], none)).toEqual([]);
    });
    it('nothing kept: the list is left as it is', () => {
        const orders = [sent('s1')]; expect(tableBills(orders, [], none)).toBe(orders);
    });
});
