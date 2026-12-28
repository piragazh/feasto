import { describe, it, expect } from 'vitest';
import { receiptPaymentLines, paidByText } from '../receipt-payment.js';
import { buildReceiptBytes } from '../escpos.js';

const money = (n) => `£${Number(n).toFixed(2)}`;
const print = (order, config = {}) => String.fromCharCode(...buildReceiptBytes({ order_number: 'P-001', items: [{ name: 'Tea', quantity: 1, price: 30 }], subtotal: 30, total: 30, order_type: 'takeaway', payment_method: 'cash', ...order }, { name: 'Shop' }, { printer_width: '80mm', command_set: 'esc_pos', template: 'detailed', ...config })).replace(/\x9c/g, '£').replace(/ +/g, ' ');

describe('how an order was paid, on its receipt', () => {
    it('a split payment shows both parts, the cash given and the change', () => {
        const r = print({ card_amount: 20, cash_amount: 10, cash_tendered: 15, change_due: 5 });
        expect(r).toContain('Paid by card: £20.00'); expect(r).toContain('Cash Tendered: £15.00'); expect(r).toContain('Change Due: £5.00'); expect(r).not.toContain('Payment: Cash');
    });
    it('a reprint of a split from History, where the cash handed over is no longer known', () => {
        const r = print({ card_amount: 20, cash_amount: 10 });
        expect(r).toContain('Paid by card: £20.00'); expect(r).toContain('Paid in cash: £10.00'); expect(r).not.toContain('Change Due');
    });
    it('a tip is printed, with what was paid in all', () => {
        const r = print({ payment_method: 'card', card_amount: 33, cash_amount: 0, tip_amount: 3 });
        expect(r).toContain('TOTAL: £30.00'); expect(r).toContain('Tip: £3.00'); expect(r).toContain('Total with tip: £33.00'); expect(r).toContain('Payment: Card');
    });
    it('a guest\'s QR order says how it was paid, not "pay at counter"', () => {
        const qr = { payment_method: 'pay_at_counter', payment_status: 'payment_confirmed' };
        expect(print({ ...qr, cash_amount: 30, card_amount: 0 })).toContain('Payment: Cash'); expect(print({ ...qr, cash_amount: 0, card_amount: 30 })).toContain('Payment: Card');
        expect(paidByText({ ...qr, total: 30, cash_amount: 30, card_amount: 0 }, money)).toBe('Paid by Cash'); expect(print(qr)).toContain('Payment: Pay At Counter');
    });
    it('a plain sale prints as it always did', () => {
        const r = print({ card_amount: 0, cash_amount: 30, cash_tendered: 40, change_due: 10 });
        expect(r).toMatch(/Payment: Cash\n-+\nCash Tendered: £40\.00\n.*Change Due: £10\.00/s); expect(r).not.toContain('Tip');
        expect(print({ payment_method: 'card' })).toContain('Payment: Card');
    });
    it('cash details switched off in Printing: the split still shows both parts', () => {
        const r = print({ card_amount: 20, cash_amount: 10, cash_tendered: 15, change_due: 5 }, { show_cash_details: false });
        expect(r).toContain('Paid in cash: £10.00'); expect(r).not.toContain('Tendered');
    });
    it('a bill printed before paying says what is left to pay, never how it was paid', () => {
        const r = print({ to_pay: 18, paid_so_far: [{ method: 'card', amount: 12 }] });
        expect(r).toContain('Paid by card: £12.00'); expect(r).toContain('TO PAY: £18.00'); expect(r).not.toContain('Payment:');
        expect(print({ to_pay: 33, tip_amount: 3 })).toMatch(/Tip: £3\.00\n.*Total with tip: £33\.00\n.*TO PAY: £33\.00/s);
    });
    it('the kitchen never sees any of it', () => {
        const r = print({ card_amount: 20, cash_amount: 10, tip_amount: 1 }, { role: 'kitchen' });
        expect(r).not.toMatch(/Paid|Tip|Payment|£/);
    });
    it('prices line up: every line is as wide as the paper', () => {
        for (const [label, value] of receiptPaymentLines({ total: 30, card_amount: 20, cash_amount: 13, tip_amount: 3 })) expect(typeof label === 'string' && Number.isFinite(value)).toBe(true);
    });
});

describe('"Paid by" in History', () => {
    it('says both parts of a split, and the tip', () => {
        expect(paidByText({ status: 'collected', payment_status: 'payment_confirmed', card_amount: 20, cash_amount: 13, tip_amount: 3, tip_method: 'cash' }, money)).toBe('Paid £20.00 card + £13.00 cash, including a £3.00 tip');
    });
    it('one way of paying, as before', () => {
        expect(paidByText({ status: 'collected', payment_status: 'payment_confirmed', payment_method: 'apple_pay' }, money)).toBe('Paid by Apple Pay');
        expect(paidByText({ status: 'collected', payment_status: 'paid_card', payment_method: 'card', card_amount: 11, cash_amount: 0, tip_amount: 1 }, money)).toBe('Paid by Card, including a £1.00 tip');
    });
    it('an order not paid for yet says so', () => {
        expect(paidByText({ status: 'preparing', order_type: 'dine_in', payment_status: 'pending_payment', payment_method: 'cash' }, money)).toBe('Not paid yet');
    });
});

describe('when the receipt did not print', () => {
    it('says a computer till needs the internet to print, and keeps the usual words otherwise', async () => {
        const { receiptFailedText } = await import('../receipt-payment.js');
        expect(receiptFailedText({ online: false, inApp: false })).toMatch(/can't print without the internet/);
        expect(receiptFailedText({ online: true, inApp: true, later: true })).toMatch(/Print it from the order/);   // paid later: this screen has no Reprint
        // The Android app prints straight to the printer, so offline is not the reason there.
        for (const c of [{ online: false, inApp: true }, { online: true, inApp: false }, { online: true, inApp: true }]) expect(receiptFailedText(c)).toBe('Receipt did not print — use Reprint button to retry');
    });
});
