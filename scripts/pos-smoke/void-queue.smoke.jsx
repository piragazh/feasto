import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });
const qz = { status: { connected: false, connecting: false }, subs: new Set() };
vi.mock('@/lib/qzTrayService', () => ({ default: { getStatus: () => qz.status, subscribe: (f) => { qz.subs.add(f); return () => qz.subs.delete(f); }, connect: async () => false } }));

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 500)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const manager = staff.find(s => s.role === 'manager');
const order = (o = {}) => ({ id: 'o1', restaurant_id: 'r1', order_number: 'C-100266', order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_method: 'cash', payment_status: 'payment_confirmed', items: [{ name: 'Tea', quantity: 1, price: 30 }], subtotal: 30, total: 30, cash_amount: 30, card_amount: 0, created_date: new Date().toISOString(), ...o });
const setup = (o, over) => { fx.data = makeData(); fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const r = makeRestaurant(over); fx.data.Restaurant = [r]; fx.data.Order = o ? [o] : []; fx.fn = { restaurantData: restaurantData(fx), posVoidOrder: () => ({ success: true }) }; return r; };
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  const voidIt = async (o, answer) => {
    const restaurant = setup(o); if (answer) fx.fn.posVoidOrder = () => answer; const { default: V } = await import('@/components/pos/VoidOrderDialog.jsx'); mount(<V order={o} open onClose={() => {}} onUpdate={() => {}} isDark />, { restaurant, v2, staff: manager }); await flush(80, 2); const before = shown();
    if (v2) await tap(/^Operator error$/); else { fireEvent.change(document.querySelector('select'), { target: { value: 'operator_error' } }); await flush(30, 1); }
    await tap(/^Void Order$/i, 120); return before;
  };
  it('voiding a cash sale says how much to give back, before and after', async () => {
    setCase('cash'); expect(await voidIt(order())).toMatch(/give £30\.00 back in cash/i); const said = toasts.at(-1); expect(said.text).toMatch(/Give £30\.00 back in cash/i); expect(said.opts.duration).toBeGreaterThanOrEqual(12000);
  }, 30000);
  it('a split: cash and card, each its own way', async () => { setCase('split'); expect(await voidIt(order({ cash_amount: 10, card_amount: 20 }))).toMatch(/£10\.00 back in cash.*£20\.00.*card machine/i); expect(toasts.at(-1).text).toMatch(/£10\.00.*£20\.00/); }, 30000);
  it('nothing paid yet: nothing said about money back', async () => { setCase('unpaid'); expect(await voidIt(order({ order_type: 'dine_in', payment_status: 'pending_payment' }))).not.toMatch(/back in cash|card machine/i); expect(toasts.at(-1).text).toBe('Order voided'); }, 30000);

  it('the printer button stays the same width while it tries to connect', async () => {
    setCase('qz'); const restaurant = setup(null, { printer_config: { centralized_printers: [{ enabled: true, connection_type: 'qz_tray', qz_printer_name: 'EPSON', role: 'receipt' }] } }); const { default: S } = await import('@/components/pos/POSPrinterStatus.jsx'); qz.status = { connected: false, connecting: false };
    mount(<S restaurant={restaurant} isDark />, { restaurant, v2, staff: manager }); await flush(30, 1); const pill = () => document.querySelector('[data-printer-status]'); const width = () => pill().className.split(/\s+/).filter(c => /^(w|min-w|max-w)-/.test(c)).join(' '); const off = width(); expect(off).toMatch(/w-/);
    await act(async () => { qz.status = { connected: false, connecting: true }; qz.subs.forEach(f => f(qz.status)); }); expect(pill().textContent).toMatch(/Connecting/); expect(width()).toBe(off);
  }, 30000);
});

it('Orders board: the number has a line to itself, never cut short', async () => {
  setCase('number'); const o = order({ guest_name: 'Somebody With A Long Name' }); const restaurant = setup(o); const { default: Q } = await import('@/components/pos/POSOrderQueue.jsx'); mount(<Q restaurantId="r1" posTheme="dark" restaurant={restaurant} activeStaffMember={manager} terminal={1} />, { restaurant, v2: true, staff: manager }); await flush(200, 3);
  const num = [...document.querySelectorAll('article p')].find(p => p.textContent === '#C-100266'); expect(num).toBeTruthy(); expect(num.className).not.toMatch(/truncate/); expect(num.className).toMatch(/whitespace-nowrap/);
}, 30000);
it('messages sit under the top bar and never take a tap', () => {
  const css = fs.readFileSync('src/index.css', 'utf8'); expect(css).toMatch(/html\.pos-active \[data-sonner-toaster\]\[data-y-position="top"\]\s*\{[^}]*top:/); expect(css).toMatch(/html\.pos-active \[data-sonner-toast\][^{]*\{[^}]*pointer-events:\s*none/);
});
