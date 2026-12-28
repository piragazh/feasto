import { buildReceiptBytes } from '../escpos.js';
import { describe, it, expect } from 'vitest';
import { chargeRate, tableChargeRate, partyChargeRate, serviceChargeOn, billWithService, serviceKept } from '../service-charge.js';
import { revenueByTender } from '../pos-money-logic.js';
import { dayTakings } from '../day-takings.js';
import { cashTakenForOrder, moneyToGiveBack } from '../pos-cash-logic.js';
import { planRefund } from '../pos-refund-logic.js';
import { receiptPaymentLines, receiptTotal, paidByText } from '../receipt-payment.js';
import { itemShares } from '../split-bill.js';

const shop = { service_charge_percent: 10 };
const paid = (over = {}) => ({ id: 'o', status: 'delivered', order_type: 'dine_in', order_source: 'pos', payment_status: 'payment_confirmed', payment_method: 'cash', total: 2000, cash_amount: 2200, card_amount: 0, service_charge: 200, service_charge_percent: 10, service_charge_method: 'cash', items: [{ name: 'Dosai', price: 500, quantity: 4 }], ...over });

describe('the rate', () => {
    it('is only at tables switched on: their own, else the shop\'s', () => {
        expect(tableChargeRate({ service_charge: true }, shop)).toBe(10);
        expect(tableChargeRate({ service_charge: true, service_charge_percent: 15 }, shop)).toBe(15);
        expect(tableChargeRate({ service_charge: false, service_charge_percent: 15 }, shop)).toBe(0);
        expect(tableChargeRate({}, shop)).toBe(0); expect(tableChargeRate(null, null)).toBe(0);
        expect(tableChargeRate({ service_charge: true }, {})).toBe(0);
    });
    it('takes nonsense as none', () => { for (const v of [-5, 26, 1000, 'x', null, undefined, NaN]) expect(chargeRate(v)).toBe(0); expect(chargeRate('12.5')).toBe(12.5); });
    it('is the highest of the tables joined', () => expect(partyChargeRate([{ }, { service_charge: true }, { service_charge: true, service_charge_percent: 5 }], shop)).toBe(10));
});
describe('the amount', () => {
    it('is whole rupees in Sri Lanka, pennies elsewhere', () => {
        expect(serviceChargeOn(1250, 10, true)).toBe(125); expect(serviceChargeOn(1255, 10, true)).toBe(126); expect(serviceChargeOn(1254, 10, true)).toBe(125);
        expect(serviceChargeOn(12.99, 12.5)).toBe(1.62); expect(serviceChargeOn(0, 10)).toBe(0);
    });
    it('is on the bill', () => expect(billWithService(2000, [{ service_charge: true }], shop, true)).toEqual({ food: 2000, percent: 10, service: 200, total: 2200 }));
    it('is shared when a bill is split by item', () => expect(itemShares(2200, [1500, 500])).toEqual([1650, 550]));
});
describe('money', () => {
    it('is in the drawer but not in sales', () => {
        expect(cashTakenForOrder(paid()).cash).toBe(2200);
        expect(revenueByTender(paid())).toEqual({ cash: 2000, card: 0 });
        expect(moneyToGiveBack(paid())).toEqual({ cash: 2200, card: 0 });
    });
    it('comes off the side it was put on, never making sales up', () => {
        expect(revenueByTender(paid({ cash_amount: 1200, card_amount: 1000, service_charge_method: 'card' }))).toEqual({ cash: 1200, card: 800 });
        expect(revenueByTender(paid({ cash_amount: 2090, card_amount: 110 }))).toEqual({ cash: 1890, card: 110 });
        expect(revenueByTender(paid({ cash_amount: 2300, tip_amount: 100, tip_method: 'cash' }))).toEqual({ cash: 2000, card: 0 });
    });
    it('has its own line at End of day', () => {
        const d = dayTakings([paid(), paid({ id: 'p', payment_method: 'card', cash_amount: 0, card_amount: 1100, total: 1000, service_charge: 100, service_charge_method: 'card' }), paid({ id: 'q', service_charge: undefined, cash_amount: 2000 })]);
        expect(d.totalSales).toBe(5000); expect(d.service).toEqual({ cash: 200, card: 100, total: 300 });
        expect(d.cashTotal).toBe(4000); expect(d.cardTotal).toBe(1000); expect(d.cashTaken).toBe(4200); expect(d.tips.total).toBe(0);
    });
});
describe('refunds', () => {
    it('gives all of it back with the whole order', () => {
        const p = planRefund(paid(), { full: true }, true);
        expect(p).toMatchObject({ amount: 2000, service: 200, cash: 2200, card: 0, full: true });
        const d = dayTakings([paid({ status: 'refunded', refunds: [{ ...p, at: new Date().toISOString() }] })]);
        expect(d.totalSales).toBe(0); expect(d.service.total).toBe(0); expect(d.cashTaken).toBe(0);
    });
    it('gives back an item\'s share, and never more than was paid', () => {
        let o = paid(); let given = 0;
        for (let i = 0; i < 4; i++) {
            const p = planRefund(o, { items: [{ line: 0, quantity: 1 }] }, true);
            expect(p.amount).toBe(500); expect(p.cash).toBe(550); given += p.cash; o = { ...o, refunds: [...(o.refunds || []), p] };
        }
        expect(given).toBe(2200); expect(serviceKept(o)).toBe(0);
    });
    it('to the penny in pounds', () => {
        let o = paid({ total: 12.99, service_charge: 1.62, cash_amount: 14.61, items: [{ name: 'A', price: 4.33, quantity: 3 }] }); let given = 0;
        for (let i = 0; i < 3; i++) { const p = planRefund(o, { items: [{ line: 0, quantity: 1 }] }); given += Math.round(p.cash * 100); o = { ...o, refunds: [...(o.refunds || []), p] }; }
        expect(given).toBe(1461);
    });
    it('leaves orders without one as they were', () => expect(planRefund(paid({ service_charge: undefined, cash_amount: 2000 }), { full: true })).toMatchObject({ service: 0, cash: 2000 }));
});
describe('receipts', () => {
    it('shows it above the total, and in it', () => {
        expect(receiptTotal(paid())).toEqual({ service: 200, label: 'Service charge 10%:', total: 2200 });
        expect(receiptTotal({ total: 12.99 })).toEqual({ service: 0, label: 'Service charge:', total: 12.99 });
        expect(receiptPaymentLines(paid())).toEqual([['Payment: Cash']]);
        expect(receiptPaymentLines({ total: 2000, service_charge: 200, service_charge_percent: 10, to_pay: 2200 }).at(-1)).toEqual(['TO PAY:', 2200, true]);
        expect(receiptPaymentLines(paid({ tip_amount: 100 })).slice(0, 2)).toEqual([['Tip:', 100], ['Total with tip:', 2300, true]]);
        const text = String.fromCharCode(...buildReceiptBytes({ ...paid(), items: [], subtotal: 2000 }, { name: 'Shop', country: 'LK' }, { printer_width: '80mm', command_set: 'esc_pos', template: 'detailed' }));
        expect(text).toMatch(/Subtotal: +Rs 2,000\.00[^]*Service charge 10%: +Rs 200\.00[^]*TOTAL: Rs 2,200\.00/);
        expect(paidByText(paid(), (n) => `Rs ${n}`)).toBe('Paid by Cash, including a Rs 200 service charge');
    });
    it('a tip alone reads as before', () => expect(receiptPaymentLines(paid({ service_charge: 0, tip_amount: 100 })).slice(0, 2)).toEqual([['Tip:', 100], ['Total with tip:', 2100, true]]));
});
