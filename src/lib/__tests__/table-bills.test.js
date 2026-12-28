/**
 * What is on a table when some of it is still on the till: orders taken with no
 * connection must show and be payable, once each, before and after they sync.
 */
import { describe, it, expect } from 'vitest';
import { keptTableOrder, tableBills, tableAmountDue, isOpenTableOrder, canClearTable, joinedTables, joinedName, joinedBill, floorSummary } from '../pos-table-logic.js';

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

describe('tables pushed together', () => {
    const T = (id, merged_with = [], over = {}) => ({ id, table_number: `Table ${id}`, merged_with, status: 'available', ...over });
    const ids = (g) => g.map(t => t.id);
    it('a table on its own is just itself', () => { const t = [T('1'), T('2')]; expect(ids(joinedTables(t, t[0]))).toEqual(['1']); expect(joinedName(joinedTables(t, t[0]))).toBe('Table 1'); });
    it('joined either way round, the one that was tapped first', () => {
        const t = [T('1', ['2']), T('2')]; expect(ids(joinedTables(t, t[0]))).toEqual(['1', '2']); expect(ids(joinedTables(t, t[1]))).toEqual(['2', '1']); expect(joinedName(joinedTables(t, t[1]))).toBe('Table 2 + Table 1');
    });
    it('three in a row are one party', () => { const t = [T('1', ['2']), T('2', ['1', '3']), T('3', ['2']), T('4')]; expect(ids(joinedTables(t, t[2]))).toEqual(['3', '2', '1']); });
    it('a table that was since removed does not matter', () => { const t = [T('1', ['gone'])]; expect(ids(joinedTables(t, t[0]))).toEqual(['1']); });
    it('one bill: everything on all of them', () => {
        const t = [T('1', ['2']), T('2', ['1']), T('3')]; const orders = [sent('a', { table_id: '1', total: 10 }), sent('b', { table_id: '2', total: 5.5 }), sent('c', { table_id: '3', total: 99 })];
        expect(joinedBill(t, t[1], orders).map(o => o.id)).toEqual(['a', 'b']); expect(tableAmountDue(joinedBill(t, t[1], orders))).toBe(15.5);
    });
    it('an empty table joined to one that is eating is not free', () => {
        const t = [T('1', ['2'], { status: 'occupied', party_size: 6 }), T('2', ['1']), T('3')]; expect(floorSummary(t, [sent('a', { table_id: '1' })])).toMatchObject({ free: 1, occupied: 2, covers: 6 });
    });
});

describe('what a table is called on screen', () => {
    it('a table saved as "Table 2" is not "Table Table 2"', async () => {
        const { tableLabel } = await import('../pos-table-logic.js');
        expect(tableLabel('Table 2')).toBe('Table 2'); expect(tableLabel('2')).toBe('Table 2'); expect(tableLabel(2)).toBe('Table 2'); expect(tableLabel('T2')).toBe('Table 2'); expect(tableLabel('table 12A')).toBe('Table 12A');
    });
    it('a named table keeps its own name', async () => {
        const { tableLabel } = await import('../pos-table-logic.js');
        expect(tableLabel('Terrace 1')).toBe('Terrace 1'); expect(tableLabel('Window')).toBe('Window'); expect(tableLabel('')).toBe(''); expect(tableLabel(null)).toBe('');
    });
    it('short, for the kitchen', async () => {
        const { tableLabel } = await import('../pos-table-logic.js');
        expect(tableLabel('Table 2', true)).toBe('T2'); expect(tableLabel('T2', true)).toBe('T2'); expect(tableLabel('Terrace 1', true)).toBe('Terrace 1');
    });
});
