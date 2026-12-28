#!/usr/bin/env node
/**
 * check-cash-parity.mjs - the cash drawer arithmetic in posCashSession must
 * behave IDENTICALLY to the tested src/lib/pos-cash-logic.js.
 *
 * A variance report is an accusation. If the server copy drifts - off by tips,
 * change, or a split - it blames staff for money that was never missing. The
 * Vitest suite only covers the src/ copy, so this executes both side by side.
 */
import fs from 'node:fs';
import * as tested from '../src/lib/pos-cash-logic.js';

const src = fs.readFileSync(new URL('../base44/functions/posCashSession/entry.ts', import.meta.url), 'utf8');
const start = src.indexOf("const REVENUE_STATUSES");
const end = src.indexOf('async function verifyStaffSession');
if (start < 0 || end < 0) { console.error('posCashSession: cash logic mirror missing'); process.exit(1); }
const mirrored = new Function('const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;\n' +
  src.slice(start, end) + '\nreturn { cashTakenForOrder, paidAt, expectedCash };')();

const statuses = ['collected', 'delivered', 'confirmed', 'cancelled', 'refunded', 'pending'];
const orders = [];
for (const status of statuses) {
  orders.push({ status, cash_amount: 13.49 });
  orders.push({ status, cash_amount: 10, card_amount: 20, total: 30 });
  orders.push({ status, cash_amount: 0, card_amount: 25 });
  orders.push({ status, cash_amount: 45 });
  orders.push({ status, payment_method: 'cash', total: 12, tip_amount: 1 });
  orders.push({ status, payment_method: 'cash', total: 30, notes: 'cash: £10.00, card: £20.00' });
  orders.push({ status, payment_method: 'card', total: 30 });
  orders.push({ status, cash_amount: null, payment_method: 'cash', total: 7.77 });
  orders.push({ status, cash_amount: 33.33 });
  for (const payment_status of [undefined, 'pending_payment', 'failed_payment', 'payment_confirmed', 'paid_card']) {
    orders.push({ status, order_type: 'dine_in', payment_status, payment_method: 'cash', total: 21 });
    orders.push({ status, order_type: 'dine_in', payment_status, payment_method: 'card', cash_amount: 0, card_amount: 21, total: 21,
      created_date: '2026-12-26T09:00:00', payment_confirmed_at: '2026-12-26T18:00:00.000Z' });
    for (const order_source of ['online', 'kiosk', 'qr', 'pos']) orders.push({ status, order_source, order_type: 'collection', payment_status, payment_method: 'cash', total: 11 });
    for (const pay_on of ['collection', 'delivery']) orders.push({ status, pay_on, order_source: 'pos', order_type: pay_on, payment_status, payment_method: 'cash', total: 17 });
    orders.push({ status, order_source: 'pos', payment_status, payment_method: 'cash', total: 8, refunds: [{ id: 'r', cash: 3, card: 0, amount: 3 }] });
    orders.push({ status, order_type: 'collection', payment_status, payment_method: 'cash', total: 9, created_date: '2026-12-26T09:00:00', payment_confirmed_at: '2026-12-26T18:00:00.000Z' });
  }
}

let checks = 0, mismatches = 0;
for (const o of orders) {
  checks++;
  const a = JSON.stringify(tested.cashTakenForOrder(o)), b = JSON.stringify(mirrored.cashTakenForOrder(o));
  if (a !== b) { mismatches++; console.log('  MISMATCH cashTakenForOrder', JSON.stringify(o), a, b); }
  if (tested.paidAt(o) !== mirrored.paidAt(o)) { mismatches++; console.log('  MISMATCH paidAt', JSON.stringify(o)); }
}
const movementSets = [[], [{ type: 'paid_in', amount: 50 }], [{ type: 'paid_out', amount: -10 }],
  [{ type: 'paid_in', amount: 20 }, { type: 'paid_out', amount: 7.5 }], [{ type: 'bogus', amount: 99 }]];
for (const float of [0, 100, 150.5])
  for (const movements of movementSets)
    for (let n = 0; n <= orders.length; n += 9) {
      checks++;
      const input = { openingFloat: float, orders: orders.slice(0, n), movements, ...(n % 2 ? { refunds: [{ cash: 4.99, card: 2 }, { cash: 0, card: 5 }, {}] } : {}) };
      const a = JSON.stringify(tested.expectedCash(input)), b = JSON.stringify(mirrored.expectedCash(input));
      if (a !== b) { mismatches++; console.log('  MISMATCH expectedCash float', float, 'n', n, a, b); }
    }
console.log(`${checks} cash comparisons: ${mismatches} mismatches`);
process.exit(mismatches ? 1 : 0);
