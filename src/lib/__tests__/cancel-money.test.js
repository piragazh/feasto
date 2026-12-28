import { describe, expect, it } from 'vitest';
import { giveBackText, refundsItself, tellsCustomer } from '../cancel-money.js';
const money = (n) => `£${n.toFixed(2)}`;
const o = (x) => ({ order_source: 'pos', payment_method: 'card', payment_status: 'paid_card', total: 12, ...x });
describe('cancelling an order that is paid', () => {
    it('card machine: says how much to refund there', () => { expect(giveBackText(o({ cash_amount: 0, card_amount: 12 }), money)).toBe('Refund £12.00 on your card machine.'); expect(giveBackText(o({ order_source: 'kiosk', payment_intent_id: 'terminal-778' }), money)).toBe('Refund £12.00 on your card machine.'); expect(refundsItself(o({ order_source: 'kiosk', payment_intent_id: 'terminal-778' }))).toBe(false); });
    it('cash, and part cash part card', () => { expect(giveBackText(o({ payment_method: 'cash', payment_status: 'payment_confirmed' }), money)).toBe('Give £12.00 back in cash.'); expect(giveBackText(o({ cash_amount: 5, card_amount: 7 }), money)).toBe('Give £5.00 back in cash. Refund £7.00 on your card machine.'); });
    it('not what was given back already', () => expect(giveBackText(o({ cash_amount: 0, card_amount: 12, refunds: [{ amount: 4, tip: 0, cash: 0, card: 4 }] }), money)).toBe('Refund £8.00 on your card machine.'));
    it('nothing for online, unpaid or Uber Eats orders', () => { expect(giveBackText(o({ order_source: 'online', payment_intent_id: 'pi_1', payment_status: 'payment_confirmed' }), money)).toBe(''); expect(giveBackText(o({ payment_method: 'cash', payment_status: 'pending_payment' }), money)).toBe(''); expect(giveBackText(o({ order_source: 'third_party' }), money)).toBe(''); expect(giveBackText(null, money)).toBe(''); });
    it('knows who is refunded, and told, by us', () => { expect(refundsItself(o({ payment_method: 'apple_pay', payment_intent_id: 'pi_1' }))).toBe(true); expect(tellsCustomer(o({ order_source: 'online' }))).toBe(true); expect(tellsCustomer(o())).toBe(false); });
});
