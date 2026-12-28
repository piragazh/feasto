/**
 * What staff must do about the money when they cancel an order, in plain words.
 * The till's Void box has said this since 9 Dec; the dashboard only said "customer
 * notified", so a card taken on the shop's own machine was never given back.
 */
import { moneyToGiveBack } from './pos-cash-logic.js';
import { refundedSoFar } from './pos-refund-logic.js';

/** "Refund £12.00 on your card machine." '' when there is nothing to hand back. */
export function giveBackText(order, money) {
    const had = moneyToGiveBack(order), given = refundedSoFar(order);
    const left = (kind) => Math.max(0, Math.round((had[kind] - given[kind]) * 100) / 100);
    const cash = left('cash'), card = left('card');
    return [cash > 0 && `Give ${money(cash)} back in cash.`, card > 0 && `Refund ${money(card)} on your card machine.`].filter(Boolean).join(' ');
}

/** Paid through MealDrop online: the server refunds it. A card machine's own reference is not one. */
export const refundsItself = (order) => String(order?.payment_intent_id || '').startsWith('pi_') && ['card', 'apple_pay', 'google_pay'].includes(order?.payment_method);

/** The same list as SILENT_SOURCES in notifyDispatch: these customers get no message from us. */
export const tellsCustomer = (order) => !['pos', 'third_party'].includes(order?.order_source);
