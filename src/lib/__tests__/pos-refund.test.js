import { describe, it, expect } from 'vitest';
import { refundable, refundLines, planRefund, refundedSoFar, itemsLeft, refundHow, refundOf } from '../pos-refund-logic.js';
import { countsAsRevenue, sumRevenue, sumTips, tipsByStaff } from '../pos-money-logic.js';
import { dayTakings, refundsGiven } from '../day-takings.js';
import { cashTakenForOrder, expectedCash } from '../pos-cash-logic.js';

const order = (over = {}) => ({
    id: 'o1', order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_status: 'payment_confirmed', payment_method: 'cash',
    items: [{ name: 'Chips', price: 3, quantity: 2 }, { name: 'Cola', price: 1.5, quantity: 1 }], subtotal: 7.5, discount: 0, total: 7.5,
    cash_amount: 7.5, card_amount: 0, created_date: '2026-12-28T10:00:00Z', ...over,
});
// The order as the server saves it after a refund.
const after = (o, plan, over = {}) => ({ ...o, refunds: [...(o.refunds || []), { id: `r${(o.refunds || []).length}`, at: '2026-12-28T11:00:00Z', terminal: 1, ...plan }], ...(plan.full ? { status: 'refunded' } : {}), ...over });

describe('what can be refunded', () => {
    it('one item charged by mistake', () => {
        expect(planRefund(order(), { items: [{ line: 1, quantity: 1 }] })).toEqual({ amount: 1.5, tip: 0, service: 0, cash: 1.5, card: 0, full: false, items: [{ line: 1, name: 'Cola', quantity: 1, amount: 1.5 }] });
        expect(planRefund(order(), { items: [{ line: 0, quantity: 1 }] }).amount).toBe(3);
    });
    it('the whole order, with its tip, the way it was paid', () => {
        const split = order({ total: 7.5, tip_amount: 1, tip_method: 'card', cash_amount: 3, card_amount: 5.5 });
        expect(planRefund(split, { full: true })).toMatchObject({ amount: 7.5, tip: 1, service: 0, cash: 3, card: 5.5, full: true });
    });
    it('after a discount, what the customer really paid for it; every item together is exactly the total', () => {
        const o = order({ items: [{ name: 'Whisky', price: 56.99, quantity: 1 }, { name: 'Bag', price: 1.5, quantity: 1 }], subtotal: 58.49, discount: 5.85, total: 52.64, cash_amount: 52.64 });
        expect(planRefund(o, { items: [{ line: 1, quantity: 1 }] }).amount).toBe(1.35);
        const lines = refundLines(o); expect(lines.reduce((s, l) => s + Math.round(l.amountFor(l.left) * 100), 0)).toBe(5264);
    });
    it('three for £10: one at a time still adds up to the penny', () => {
        let o = order({ items: [{ name: 'Wrap', price: 3.34, quantity: 3 }], subtotal: 10.02, discount: 0.02, total: 10, cash_amount: 10 }); let sum = 0;
        for (let i = 0; i < 3; i++) { const p = planRefund(o, { items: [{ line: 0, quantity: 1 }] }); sum += Math.round(p.amount * 100); o = after(o, p); }
        expect(sum).toBe(1000); expect(o.status).toBe('refunded'); expect(refundable(o).why).toBe('done');
    });
    it('a delivery charge is only given back with the whole order', () => {
        const o = order({ delivery_fee: 2, total: 9.5, cash_amount: 9.5 });
        expect(planRefund(o, { items: [{ line: 0, quantity: 2 }, { line: 1, quantity: 1 }] })).toMatchObject({ amount: 7.5, full: false });
        expect(planRefund(o, { full: true })).toMatchObject({ amount: 9.5, full: true });
    });
    it('whole rupees where there are no small coins', () => {
        const o = order({ items: [{ name: 'Rice', price: 350, quantity: 3 }, { name: 'Tea', price: 100, quantity: 1 }], subtotal: 1150, discount: 115, total: 1035, cash_amount: 1035 });
        for (const line of [0, 1]) expect(planRefund(o, { items: [{ line, quantity: 1 }] }, true).amount % 1).toBe(0);
        expect(refundLines(o, true).reduce((s, l) => s + l.amountFor(l.left), 0)).toBe(1035);
    });
    it('any amount, but never more than is left', () => {
        const once = after(order(), planRefund(order(), { amount: 5 }));
        expect(refundable(once)).toMatchObject({ ok: true, amount: 2.5 });
        expect(planRefund(once, { amount: 2.51 })).toEqual({ error: 'too_much', left: 2.5 });
        expect(planRefund(once, { items: [{ line: 0, quantity: 1 }] })).toEqual({ error: 'too_much', left: 2.5 });
        expect(planRefund(once, { full: true })).toMatchObject({ amount: 2.5, full: true });
        for (const amount of [0, -3, NaN, 'x']) expect(planRefund(order(), { amount }).error).toBe('nothing');
    });
    it('not the same item twice, nor more than were bought', () => {
        const once = after(order(), planRefund(order(), { items: [{ line: 1, quantity: 1 }] }));
        expect(planRefund(once, { items: [{ line: 1, quantity: 1 }] }).error).toBe('items');
        for (const items of [[{ line: 0, quantity: 3 }], [{ line: 9, quantity: 1 }], [{ line: 0, quantity: 0.5 }], [{ line: 0, quantity: 1 }, { line: 0, quantity: 1 }, { line: 0, quantity: 1 }]]) expect(planRefund(order(), { items }).error).toBe('items');
    });
    it('part cash, part card: the card first, or as the cashier says, and never more than each took', () => {
        const o = order({ cash_amount: 3, card_amount: 4.5 });
        expect(planRefund(o, { amount: 2 })).toMatchObject({ card: 2, cash: 0 }); expect(planRefund(o, { amount: 2, prefer: 'cash' })).toMatchObject({ card: 0, cash: 2 });
        expect(planRefund(o, { amount: 5, prefer: 'cash' })).toMatchObject({ card: 2, cash: 3 });
    });
    it('not an order that is unpaid, void, paid online, or already refunded', () => {
        const why = (over) => refundable(order(over)).why;
        expect(why({ order_type: 'dine_in', payment_status: 'pending_payment' })).toBe('unpaid'); expect(why({ pay_on: 'collection', payment_status: 'pending_payment' })).toBe('unpaid');
        expect(why({ status: 'cancelled' })).toBe('cancelled'); expect(why({ status: 'refunded' })).toBe('done'); expect(why({ order_source: 'online' })).toBe('online');
        expect(why({ order_source: 'kiosk', payment_intent_id: 'pi_123', payment_method: 'card' })).toBe('online'); expect(why({ status: 'refund_requested' })).toBe('in_process');
        // Old till sales kept the field's default and were paid all the same.
        expect(refundable(order({ payment_status: 'pending_payment', cash_amount: undefined, card_amount: undefined }))).toMatchObject({ ok: true, cash: 7.5 });
    });
    it('an order the guest made with the table\'s QR code, once it is paid at the till', () => {
        const qr = { order_source: 'qr', order_type: 'dine_in', payment_method: 'pay_at_counter' };
        expect(refundable(order({ ...qr, payment_status: 'pending_payment' })).why).toBe('unpaid');
        expect(planRefund(order({ ...qr, status: 'delivered' }), { full: true })).toMatchObject({ amount: 7.5, cash: 7.5, card: 0, full: true });
        expect(planRefund(order({ ...qr, status: 'delivered', cash_amount: 0, card_amount: 7.5 }), { full: true })).toMatchObject({ cash: 0, card: 7.5 });
    });
    it('the kitchen is left with what was not refunded', () => {
        const o = after(order(), planRefund(order(), { items: [{ line: 0, quantity: 1 }, { line: 1, quantity: 1 }] }));
        expect(itemsLeft(o).map(i => [i.name, i.quantity])).toEqual([['Chips', 1]]); expect(itemsLeft(order())).toHaveLength(2);
    });
});

describe('where a refund counts', () => {
    const sale = order({ tip_amount: 1, tip_method: 'cash', cash_amount: 8.5 });
    it('on the day it is given: yesterday stays as it was, today goes down', () => {
        const o = after({ ...sale, created_date: '2026-12-27T10:00:00Z' }, planRefund(sale, { full: true }));
        expect(countsAsRevenue(o)).toBe(true);
        const yesterday = dayTakings([o], refundsGiven([o], new Date('2026-12-27T00:00:00Z'), new Date('2026-12-27T23:59:59Z')));
        expect(yesterday).toMatchObject({ totalSales: 7.5, cashTaken: 8.5, orderCount: 1, refunds: { count: 0, total: 0 } });
        const today = dayTakings([], refundsGiven([o], new Date('2026-12-28T00:00:00Z'), new Date('2026-12-28T23:59:59Z')));
        expect(today).toMatchObject({ totalSales: -7.5, cashTotal: -7.5, cashTaken: -8.5, orderCount: 0, refunds: { count: 1, total: 7.5 } }); expect(today.tips.cash).toBe(-1);
    });
    it('same day: sales less refunds, each on the side it was paid', () => {
        const card = order({ id: 'o2', payment_method: 'card', payment_status: 'paid_card', cash_amount: 0, card_amount: 7.5 });
        const all = [after(order(), planRefund(order(), { items: [{ line: 1, quantity: 1 }] })), after(card, planRefund(card, { amount: 2 }))]; const d = dayTakings(all);
        expect(d).toMatchObject({ salesBeforeRefunds: 15, totalSales: 11.5, cashTotal: 6, cardTotal: 5.5, orderCount: 2, refunds: { count: 2, total: 3.5, cash: 1.5, card: 2 } });
        expect(d.byMethod.cash).toEqual({ count: 1, total: 6 }); expect(sumRevenue(all)).toBe(11.5);
    });
    it('refunds made before this, and voided orders, are as they were: not sales at all', () => {
        expect(countsAsRevenue(order({ status: 'refunded', refund_amount: 7.5 }))).toBe(false);
        const v = after(order(), planRefund(order(), { amount: 2 }), { status: 'cancelled' }); expect(dayTakings([v])).toMatchObject({ totalSales: 0, refunds: { total: 0 } });
    });
    it('the drawer: the sale is in it, the cash refund is out of it', () => {
        const o = after(order(), planRefund(order(), { items: [{ line: 0, quantity: 1 }] }));
        expect(cashTakenForOrder(o).cash).toBe(7.5); expect(expectedCash({ openingFloat: 100, orders: [o], refunds: o.refunds })).toMatchObject({ expected: 104.5, cashSales: 7.5, cashRefunds: 3 });
        const whole = after(order(), planRefund(order(), { full: true })); expect(expectedCash({ openingFloat: 100, orders: [whole], refunds: whole.refunds }).expected).toBe(100);
    });
    it('a tip given back is no longer owed to staff', () => {
        const o = after({ ...sale, staff_id: 's1', staff_name: 'Ann' }, planRefund(sale, { full: true })); expect(sumTips([o])).toBe(0); expect(tipsByStaff([o])).toEqual([]);
        expect(refundedSoFar(o)).toEqual({ amount: 7.5, tip: 1, service: 0, cash: 8.5, card: 0 });
    });
});

describe('a phone order paid when it is handed over', () => {
    const phone = (over = {}) => ({ id: 'p1', order_source: 'pos', order_type: 'collection', pay_on: 'collection', status: 'preparing', payment_method: 'cash', payment_status: 'pending_payment', total: 20, ...over });
    it('is owed, not takings, and not in the drawer, until it is paid', async () => {
        const { paysLater } = await import('../pos-table-logic.js');
        expect(dayTakings([phone()])).toMatchObject({ totalSales: 0, orderCount: 0, unpaid: { count: 1, total: 20, others: { count: 1 } } }); expect(cashTakenForOrder(phone()).cash).toBe(0);
        // Marked collected with nobody taking the money: still owed, not quietly counted.
        expect(paysLater(phone({ status: 'collected' }))).toBe(true); expect(paysLater(phone({ status: 'cancelled' }))).toBe(false);
        const paid = phone({ status: 'collected', payment_status: 'paid_card', payment_method: 'card', card_amount: 20, cash_amount: 0 });
        expect(paysLater(paid)).toBe(false); expect(dayTakings([paid])).toMatchObject({ totalSales: 20, cardTotal: 20, unpaid: { count: 0 } });
    });
    it('the kitchen finishing it does not close it: the till still has to take the money', async () => {
        const { kitchenAction, actionLabel } = await import('../kds-board.js'); expect(actionLabel(phone(), 'ready')).toBe('Done'); expect(actionLabel(phone({ payment_status: 'payment_confirmed' }), 'ready')).toBe('Collected');
        expect(kitchenAction(phone(), 'bump').update).toMatchObject({ status: 'ready_for_collection', kitchen: { stage: 'bumped' } });
        const ready = kitchenAction(phone({ status: 'ready_for_collection' }), 'bump').update; expect(ready.status).toBe(undefined); expect(ready.payment_status).toBe(undefined);
        expect(kitchenAction(phone({ payment_status: 'payment_confirmed', status: 'ready_for_collection' }), 'bump').update.status).toBe('collected');
    });
    it('the receipt says what is to pay, and when; and shows a refund', async () => {
        const { receiptPaymentLines, paidByText } = await import('../receipt-payment.js');
        expect(receiptPaymentLines(phone())).toEqual([['TO PAY ON COLLECTION:', 20, true]]); expect(receiptPaymentLines(phone({ pay_on: 'delivery' }))[0][0]).toBe('TO PAY ON DELIVERY:');
        expect(receiptPaymentLines(phone({ payment_status: 'payment_confirmed', refunds: [{ amount: 1.5, tip: 0 }, { amount: 2, tip: 0.5 }] }))).toEqual([['Payment: Cash'], ['Refunded:', 4]]);
        expect(paidByText(phone(), (n) => `£${n}`)).toBe('To pay on collection');
    });
});

describe('which way it went back, in words', () => {
    const m = (n) => `£${n.toFixed(2)}`;
    it('cash, card, or both', () => { expect(refundHow({ cash: 2, card: 0 }, m)).toBe('£2.00 in cash'); expect(refundHow({ cash: 0, card: 5 }, m)).toBe('£5.00 on the card'); expect(refundHow({ cash: 2, card: 5 }, m)).toBe('£2.00 in cash and £5.00 on the card'); });
});

describe('what a refund was for, in words', () => {
    const some = { items: [{ quantity: 1, name: 'Cola' }] }; const rest = { items: [{ quantity: 2, name: 'Chips' }] };
    it('names the items, but not when the whole order went back in one go or it was an amount', () => { expect(refundOf(some, { status: 'preparing', refunds: [some] })).toBe('1× Cola'); expect(refundOf(some, { status: 'refunded', refunds: [some, rest] })).toBe('1× Cola'); expect(refundOf(some, { status: 'refunded', refunds: [some] })).toBe(''); expect(refundOf({ amount: 2, items: [] }, { status: 'preparing', refunds: [{}] })).toBe(''); });
});
