import { describe, it, expect } from 'vitest';
import { dayTakings } from '../day-takings.js';
import { notPaidYet } from '../pos-table-logic.js';
import { revenueByTender } from '../pos-money-logic.js';
import { cashTakenForOrder } from '../pos-cash-logic.js';

const pos = (o) => ({ order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_status: 'payment_confirmed', payment_method: 'cash', ...o });
const online = (o) => ({ order_source: 'online', order_type: 'collection', status: 'confirmed', payment_status: 'pending_payment', payment_method: 'cash', ...o });

describe('has this order been paid for?', () => {
    it('an open table bill has not', () => {
        expect(notPaidYet(pos({ order_type: 'dine_in', payment_status: 'pending_payment' }))).toBe(true);
    });
    it('an online cash order has not, from the moment it is accepted until it is handed over', () => {
        for (const status of ['confirmed', 'preparing', 'ready_for_collection', 'out_for_delivery']) expect(notPaidYet(online({ status })), status).toBe(true);
        for (const status of ['collected', 'delivered']) expect(notPaidYet(online({ status })), status).toBe(false);
    });
    it('a kiosk order waiting at the counter has not', () => {
        expect(notPaidYet(online({ order_source: 'kiosk', payment_method: 'pay_at_counter' }))).toBe(true);
    });
    it('a counter sale has: it is paid as it is rung up, and old ones never recorded a payment status', () => {
        expect(notPaidYet(pos({ payment_status: 'pending_payment' }))).toBe(false);
        expect(notPaidYet(pos({ payment_status: undefined }))).toBe(false);
    });
    it('a cancelled order owes nothing', () => {
        expect(notPaidYet(online({ status: 'cancelled' }))).toBe(false);
        expect(notPaidYet(pos({ order_type: 'dine_in', status: 'cancelled', payment_status: 'pending_payment' }))).toBe(false);
    });
});

describe("a day's takings", () => {
    it('a split payment is part cash and part card, never all cash', () => {
        const d = dayTakings([pos({ total: 30, cash_amount: 10, card_amount: 20 }), pos({ total: 5, cash_amount: 5, card_amount: 0 })]);
        expect(d.byMethod).toEqual({ cash: { count: 2, total: 15 }, card: { count: 1, total: 20 } });
        expect(d.cashTotal).toBe(15); expect(d.splitCount).toBe(1); expect(d.totalSales).toBe(35); expect(d.orderCount).toBe(2);
    });
    it('tips are money taken but not sales, on lines of their own', () => {
        const d = dayTakings([pos({ total: 30, cash_amount: 13, card_amount: 20, tip_amount: 3, tip_method: 'cash' }), pos({ total: 10, payment_method: 'card', cash_amount: 0, card_amount: 11, tip_amount: 1, tip_method: 'card' })]);
        expect(d.byMethod).toEqual({ cash: { count: 1, total: 10 }, card: { count: 2, total: 30 } });
        expect(d.tips).toEqual({ cash: 3, card: 1, total: 4 }); expect(d.cashTotal).toBe(10); expect(d.cashTaken).toBe(13); expect(d.totalSales).toBe(40);
    });
    it('orders not paid for yet are left out of the takings and listed instead', () => {
        const table = pos({ order_type: 'dine_in', payment_status: 'pending_payment', total: 12.5 }), web = online({ total: 8 });
        const d = dayTakings([pos({ total: 5, cash_amount: 5, card_amount: 0 }), table, web]);
        expect(d.totalSales).toBe(5); expect(d.cashTotal).toBe(5); expect(d.orderCount).toBe(1);
        expect(d.unpaid).toEqual({ count: 2, total: 20.5, tables: { count: 1, total: 12.5 }, others: { count: 1, total: 8 } });
    });
    it('a table opened and not yet sent to the kitchen is owed too', () => {
        expect(dayTakings([pos({ order_type: 'dine_in', status: 'pending', payment_status: 'pending_payment', total: 7 })]).unpaid.tables.total).toBe(7);
    });
    it('the ways of paying always add up to the sales', () => {
        const orders = [pos({ total: 30.1, cash_amount: 10.05, card_amount: 20.05 }), online({ status: 'delivered', payment_status: 'payment_confirmed', total: 14.2 }), online({ payment_status: 'payment_confirmed', payment_method: 'apple_pay', total: 9.99 }), online({ payment_status: 'payment_confirmed', payment_method: 'card', total: 3.33 })];
        const d = dayTakings(orders); const sum = Object.values(d.byMethod).reduce((s, m) => s + m.total, 0);
        expect(Math.round(sum * 100) / 100).toBe(d.totalSales); expect(d.byMethod.apple_pay).toEqual({ count: 1, total: 9.99 }); expect(d.cashTotal).toBe(24.25); expect(d.cardTotal).toBe(33.37);
    });
    it('cancelled and refunded orders are counted apart', () => {
        const d = dayTakings([pos({ total: 5 }), pos({ total: 6, status: 'cancelled' }), pos({ total: 7, status: 'refunded' }), pos({ total: 8, status: 'refund_requested' })]);
        expect(d.totalSales).toBe(5); expect(d.cancelled.length).toBe(1); expect(d.refunded.length).toBe(2);
    });
    it('nothing taken', () => {
        expect(dayTakings([])).toMatchObject({ totalSales: 0, orderCount: 0, avgOrder: 0, byMethod: {}, cashTotal: 0, cashTaken: 0, unpaid: { count: 0 } });
    });
});

describe('the same rule everywhere', () => {
    it('Apple Pay and Google Pay are not cash', () => {
        for (const payment_method of ['apple_pay', 'google_pay']) expect(revenueByTender({ status: 'collected', total: 12, payment_method })).toEqual({ cash: 0, card: 12 });
    });
    it('the drawer does not expect cash for an online order nobody has paid for', () => {
        expect(cashTakenForOrder(online({ total: 8 })).cash).toBe(0);
        expect(cashTakenForOrder(online({ total: 8, status: 'collected', payment_status: 'payment_confirmed' })).cash).toBe(8);
    });
});

describe('why an order was voided, in words', () => {
    it('no codes on the report', async () => {
        const { voidReasonText } = await import('../day-takings.js');
        expect(voidReasonText('[VOID] operator_error')).toBe('Voided: operator error'); expect(voidReasonText('[VOID] other: rang twice')).toBe('Voided: other (rang twice)');
        expect(voidReasonText('Out of stock')).toBe('Out of stock'); expect(voidReasonText(undefined)).toBe(undefined);
    });
});
