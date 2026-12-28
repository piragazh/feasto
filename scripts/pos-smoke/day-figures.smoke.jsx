import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const jobs = []; vi.mock('@/lib/printUtils', async (real) => ({ ...(await real()), resolvePosUtilityPrinter: () => ({ printer_width: '80mm', command_set: 'esc_pos' }), printRawBytesToPosPrinter: async (r, bytes) => { jobs.push(String.fromCharCode(...bytes)); return 'Test printer'; } }));

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const now = () => new Date(Math.max(new Date().setHours(0, 0, 1, 0), Date.now() - 1000)).toISOString();
const order = (id, o) => ({ id, restaurant_id: 'r1', order_number: id.toUpperCase(), items: [{ name: 'Tea', quantity: 1, price: o.total }], order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_status: 'payment_confirmed', payment_method: 'cash', created_date: now(), ...o });
// Cash £5; split £10 cash + £20 card; card £9 with a £1 card tip; cash £8 with a £2 cash tip; and two not paid yet.
const DAY = () => [
  order('a', { total: 5, cash_amount: 5, card_amount: 0 }), order('b', { total: 30, cash_amount: 10, card_amount: 20 }),
  order('c', { total: 9, payment_method: 'card', payment_status: 'paid_card', cash_amount: 0, card_amount: 10, tip_amount: 1, tip_method: 'card' }),
  order('d', { total: 8, order_type: 'dine_in', cash_amount: 10, card_amount: 0, tip_amount: 2, tip_method: 'cash' }),
  order('e', { total: 12.5, order_type: 'dine_in', status: 'preparing', payment_status: 'pending_payment' }),
  order('f', { total: 7, order_source: 'online', order_type: 'collection', payment_status: 'pending_payment' }),
];
const setup = () => { fx.data = makeData(); fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const r = makeRestaurant(); fx.data.Restaurant = [r]; fx.data.Order = DAY(); fx.fn = { restaurantData: restaurantData(fx) }; return r; };
const open = async (file, v2) => { const restaurant = setup(); const { default: C } = await ({ eod: () => import('@/components/pos/POSEndOfDay.jsx'), reports: () => import('@/components/pos/POSReports.jsx'), history: () => import('@/components/pos/POSOrderHistory.jsx'), tips: () => import('@/components/pos/POSTipReport.jsx'), exceptions: () => import('@/components/pos/POSExceptionsReport.jsx'), labour: () => import('@/components/pos/POSLabourReport.jsx') })[file](); const r = mount(<C restaurantId="r1" restaurant={restaurant} posTheme="dark" />, { restaurant, v2, staff: staff[3] }); await flush(150, 3); return r; };
const row = (re) => { const el = [...document.querySelectorAll('[data-pay]')].find(e => re.test(e.dataset.pay)); return el?.textContent.replace(/\s+/g, ' ').trim(); };

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; jobs.length = 0; });
afterEach(() => { onlineManager.setOnline(true); cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  it('End of day: split payments are shared out, tips are apart, and unpaid orders are not counted', async () => {
    setCase('eod'); await open('eod', v2);
    expect(row(/^cash$/)).toContain('£23.00'); expect(row(/^card$/)).toContain('£29.00');   // 5+10+8 and 20+9
    expect(shown()).toContain('£52.00');                                                     // sales, no tips, nothing unpaid
    expect(row(/^cash-tips$/)).toContain('£2.00'); expect(row(/^card-tips$/)).toContain('£1.00'); expect(row(/^cash-taken$/)).toContain('£25.00');
    expect(shown()).toMatch(/1 table bill .*£12\.50/); expect(shown()).toMatch(/1 (online )?order .*£7\.00/);
    expect(shown()).not.toContain('Expected in cash drawer');
  }, 30000);
  it('the printed Z-report says the same', async () => {
    setCase('z'); await open('eod', v2);
    fireEvent.click([...document.querySelectorAll('button')].find(b => /Print Z-Report/i.test(b.textContent))); await flush(150, 3);
    const z = jobs[0].replace(/\x9c/g, '£').replace(/ +/g, ' '); expect(z).toMatch(/CASH \(3\): £23\.00/); expect(z).toMatch(/CARD \(2\): £29\.00/); expect(z).toMatch(/Total Sales: £52\.00/);
    expect(z).toMatch(/1 split payment/i); expect(z).toMatch(/Cash tips: £2\.00/i); expect(z).toMatch(/Card tips: £1\.00/i); expect(z).toMatch(/Cash taken: £25\.00/i); expect(z).toMatch(/Table bills \(1\): £12\.50/i); expect(z).toMatch(/Other orders \(1\): £7\.00/i);
  }, 30000);
  it('Reports: the same cash and card, everywhere on the page', async () => {
    setCase('reports'); await open('reports', v2);
    expect(row(/^cash$/)).toContain('£23.00'); expect(row(/^card$/)).toContain('£29.00'); expect(shown()).toContain('£52.00');
  }, 30000);

  // ── No internet ─────────────────────────────────────────────────────────────
  for (const file of ['eod', 'reports', 'history']) it(`${file} with no internet says it needs it, and shows no zeros`, async () => {
    setCase(`${file} offline`); onlineManager.setOnline(false); await open(file, v2);
    expect(shown()).toMatch(/No internet/); expect(shown()).not.toMatch(/£0\.00|No orders|Nothing was taken/);
    onlineManager.setOnline(true); await flush(200, 3); expect(shown()).not.toMatch(/No internet/); expect(shown()).toContain('£');
  }, 30000);
  for (const file of ['tips', 'exceptions', 'labour']) it(`${file} report with no internet does not say there were none`, async () => {
    setCase(`${file} offline`); onlineManager.setOnline(false); await open(file, v2);
    expect(shown()).not.toMatch(/£0\.00|No tips recorded|No exceptions|No staff yet/);
  }, 30000);
  it('losing the connection with the figures on screen: they stay, with the time they are from', async () => {
    setCase('stale'); await open('eod', v2); onlineManager.setOnline(false); fireEvent.click(document.querySelector('[aria-label="Load again"]')); await flush(80, 2);
    expect(shown()).toMatch(/No internet.*from \d\d:\d\d/); expect(row(/^cash$/)).toContain('£23.00');
    expect([...document.querySelectorAll('button')].find(b => /Print Z-Report/i.test(b.textContent)).disabled).toBe(true);
  }, 30000);
});
