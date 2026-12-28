import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); const functions = { invoke: async (name, args) => { m.fx.calls.push(['invoke', name, args]); const h = m.fx.fn[name]; return { data: h ? await h(args) : { success: true } }; } }; const base44 = { ...m.base44, functions }; return { base44, default: base44 }; });
vi.mock('sonner', () => { const f = () => {}; const toast = Object.assign(f, { success: f, error: f, warning: f, info: f, message: f }); return { toast, Toaster: () => null }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 500)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const sent = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name && !c[2]?.warmup).map(c => c[2]);
const printer = { centralized_printers: [{ name: 'Front', enabled: true, role: 'receipt', connection_type: 'network', network_ip: '10.0.0.5', assigned_channels: ['pos_order'] }, { name: 'Kitchen', enabled: true, role: 'kitchen', connection_type: 'network', network_ip: '10.0.0.6', assigned_channels: ['pos_order'] }] };
const pay = async (v2, props = {}) => {
  fx.data = makeData(); fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const restaurant = makeRestaurant({ printer_config: printer, tips_on_takeaway: true }); fx.data.Restaurant = [restaurant];
  fx.fn = { restaurantData: restaurantData(fx), posCreateOrder: (a) => ({ order: { id: 'n1', ...a } }), networkPrint: () => ({ success: true }) };
  const { default: P } = await import('@/components/pos/POSPayment.jsx');
  mount(<P cart={[{ id: 'a', menu_item_id: 'm3', name: 'Family Box', price: 30, quantity: 1 }]} cartTotal={30} onPaymentComplete={() => {}} restaurantId="r1" restaurantName="Smoke" orderType="takeaway" posTheme="light" discount={null} restaurant={restaurant} terminal={1} {...props} />, { restaurant, v2, staff: staff[0] }); await flush(120, 2);
};
const type = async (amount) => { for (const d of String(amount)) await tap(new RegExp(`^${d === '.' ? '\\.' : d}$`), 5); };

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  const receipts = async () => { const { buildReceiptBytes } = await import('@/lib/escpos'); return sent('networkPrint').filter(j => j.order).map(j => ({ role: j.config?.role, text: String.fromCharCode(...buildReceiptBytes(j.order, j.restaurant, j.config)).replace(/\x9c/g, '£').replace(/ +/g, ' ') })); };
  const cashPart = async (amount) => { await tap(v2 ? /^Other amount/ : /^Other Amount/); await type(amount); await tap(v2 ? /^Done$/ : /^OK$/); await tap(/^(Accept|Yes|Process|Continue|Take|Record|Add).*/, 100); };
  it('part cash, part card: the receipt has both parts, and nobody gets a money note', async () => {
    setCase('split'); await pay(v2); await cashPart(1000); expect(shown()).toContain('£20.00');
    await tap(/^Card$/); await tap(/^Charge £20\.00/); await tap(/^(Process|Confirm|Yes|Card approved|Approved|Record).*/, 200);
    const [sale] = sent('posCreateOrder'); expect(sale).toMatchObject({ card_amount: 20, payment_method: 'cash' }); expect(sale.notes).toBeUndefined();
    expect(shown()).toMatch(/Payment complete£30\.00 · Paid £20\.00 card \+ £10\.00 cash/i);   // the screen said "Cash" for the lot
    const all = await receipts(); expect(all.length).toBe(2);
    const front = all.find(r => r.role !== 'kitchen').text; expect(front).toContain('Paid by card: £20.00'); expect(front).toMatch(/(Paid in cash|Cash Tendered): £10\.00/); expect(front).not.toContain('NOTES'); expect(front).not.toContain('Payment: Cash');
    expect(all.find(r => r.role === 'kitchen').text).not.toMatch(/NOTES|£/);
  }, 30000);
  it('change goes on its own line, never in the notes', async () => {
    setCase('change'); await pay(v2); await tap(/^£40$/); await tap(/^Process/, 150);
    const all = await receipts(); expect(all[0].text).toMatch(/Cash Tendered: £40\.00\n.*Change Due: £10\.00/s); for (const r of all) expect(r.text).not.toContain('NOTES');
  }, 30000);
  it('a tip prints, with the total including it', async () => {
    setCase('tip'); await pay(v2); await tap(/^10%/); await tap(/^Card$/); await tap(/^Charge £33\.00/); await tap(/^(Process|Confirm|Yes|Card approved|Approved|Record).*/, 200);
    const front = (await receipts()).find(r => r.role !== 'kitchen').text; expect(front).toContain('TOTAL: £30.00'); expect(front).toContain('Tip: £3.00'); expect(front).toContain('Total with tip: £33.00'); expect(front).toContain('Payment: Card');
    expect(shown()).toMatch(/Payment complete£33\.00 · Paid by Card, including a £3\.00 tip/i);
  }, 30000);
  it('the bill printed before paying asks for the money instead of saying it was paid', async () => {
    setCase('bill'); await pay(v2); await tap(/^Print bill$/, 120); const all = await receipts(); expect(all.length).toBe(1);
    expect(all[0].text).toContain('TO PAY: £30.00'); expect(all[0].text).not.toContain('Payment:');
  }, 30000);
  it('two cards are a card sale', async () => {
    if (!v2) return; setCase('two cards'); await pay(v2);
    for (const _ of [0, 1]) { await tap(/^Card$/); if (_ === 0) { await tap(/^Part amount$/); await type(2000); await tap(/^Done$/); } else await tap(/^Charge £10\.00/); await tap(/^(Process|Confirm|Yes|Card approved|Approved|Record).*/, 150); }
    expect(sent('posCreateOrder')[0]).toMatchObject({ card_amount: 30, payment_method: 'card' });
  }, 30000);
});
