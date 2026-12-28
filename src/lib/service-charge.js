/**
 * src/lib/service-charge.js
 * =========================
 * A percentage added to a dine-in bill at the tables the owner chose (an A/C or
 * family area). Asked for by Krishna Bhavan, Dec 2026.
 *
 * It is kept BESIDE the order's total, like a tip: total stays the food, so sales,
 * commission and loyalty are not touched, and End of day can show it on its own.
 * cash_amount and card_amount include it, because it is money handed over.
 *
 * SYNC RULE: everything between the markers is copied, letter for letter, into
 * functions/posSettleTable, which works the charge out again itself
 * (scripts/check-table-settlement.mjs compares them).
 */
import { refundedSoFar } from './pos-refund-logic.js';

// service-charge:start
const MAX_SERVICE_CHARGE = 25;
/** A percentage that makes sense, or 0. */
const chargeRate = (v) => { const n = Math.round(Number(v) * 100) / 100; return n > 0 && n <= MAX_SERVICE_CHARGE ? n : 0; };
/** This table's percentage: its own, else the shop's. 0 where it is switched off. */
const tableChargeRate = (table, restaurant) => (table?.service_charge === true ? chargeRate(table.service_charge_percent) || chargeRate(restaurant?.service_charge_percent) : 0);
/** One bill, one rate: for tables joined together, the highest of them. */
const partyChargeRate = (tables, restaurant) => (tables || []).reduce((most, t) => Math.max(most, tableChargeRate(t, restaurant)), 0);
/** On the food, after any discount. whole: whole rupees, where there are no small coins. */
function serviceChargeOn(food, percent, whole = false) {
    const p = Math.max(0, Math.round((Number(food) || 0) * 100)) * chargeRate(percent) / 100;
    return whole ? Math.round(Math.round(p) / 100) : Math.round(p) / 100;
}
// service-charge:end

export { MAX_SERVICE_CHARGE, chargeRate, tableChargeRate, partyChargeRate, serviceChargeOn };

const r2 = (n) => Math.round(n * 100) / 100;

/** What the guests hand over for this food: { food, percent, service, total }. */
export function billWithService(food, tables, restaurant, whole = false) {
    const percent = partyChargeRate(tables, restaurant);
    const service = serviceChargeOn(food, percent, whole);
    return { food, percent, service, total: r2(Number(food || 0) + service) };
}

/** "10%", "12.5%" */
export const percentText = (percent) => `${Number(percent)}%`;

/** The service charge kept on an order, less any of it given back. */
export const serviceKept = (order) => r2(Number(order?.service_charge || 0) - refundedSoFar(order).service);
