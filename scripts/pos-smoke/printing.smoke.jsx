// Several printers on a tablet, the parcel counter's ticket, a kitchen with no screen, and the Printers screen.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
import { readTicket } from '@/lib/ticket-preview';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re) => [...document.querySelectorAll('button,[role=menuitem]')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 600)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const tick = () => [...document.querySelectorAll('[role=checkbox]')].filter(b => /Parcel ticket/.test(b.textContent)).pop();
const manager = staff.find(s => s.role === 'manager');

// The MealDrop POS app, with its printers. down: ids that do not answer.
const app = { printers: [], jobs: [], down: new Set(), slow: {}, drawer: [] };
const text = (b) => readTicket(b).filter(l => l.type === 'text').map(l => l.text).join('\n');
const printedOn = (id) => app.jobs.filter(j => (j.to || app.printers.find(p => p.isDefault)?.id) === id).map(j => text(j.bytes));
const installApp = (printers) => {
  Object.assign(app, { printers, jobs: [], down: new Set(), slow: {}, drawer: [] });
  window.MealDropPrint = {
    printers: async () => app.printers, openSettings: async () => {}, openDrawer: async (to) => { app.drawer.push(to); },
    printRaw: async (bytes, to) => { const id = to || app.printers.find(p => p.isDefault)?.id; if (app.slow[id]) await new Promise(r => setTimeout(r, app.slow[id])); if (!app.printers.some(p => p.id === id)) throw new Error('Printer not found'); if (app.down.has(id)) throw new Error('No answer from the printer'); app.jobs.push({ to, bytes, at: Date.now() }); },
  };
};
const FRONT = { id: 'a1', name: 'Front', address: '192.168.1.10', port: 9100, type: 'network', isDefault: true };
const KITCHEN = { id: 'a2', name: 'Cook', address: '192.168.1.11', port: 9100, type: 'network' };
const PARCEL = { id: 'a3', name: 'Counter', address: '192.168.1.12', port: 9100, type: 'network' };
const printer = (name, role, over = {}) => ({ name, role, enabled: true, connection_type: 'android_app', assigned_channels: role === 'parcel' ? [] : ['pos_order'], printer_width: '80mm', layout: 2, ...over });
const three = (parcel = {}) => [printer('Receipts', 'receipt', { android_printer_id: 'a1' }), printer('Kitchen', 'kitchen', { android_printer_id: 'a2' }), printer('Parcels', 'parcel', { android_printer_id: 'a3', ...parcel })];
const setup = (printers, over = {}) => {
  fx.data = makeData(); fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' };
  const restaurant = makeRestaurant({ kds_stations: [], printer_config: { centralized_printers: printers }, ...over }); fx.data.Restaurant = [restaurant];
  const base = restaurantData(fx);
  fx.fn = { restaurantData: (a) => { if (a.action === 'write' && a.op === 'update') Object.assign((fx.data[a.entity] || []).find(r => r.id === a.id) || {}, a.data); return base(a); }, posCreateOrder: (a) => ({ order: { id: 'n1', ...a } }), posVoidOrder: () => ({ success: true }), updateRestaurantSettings: (a) => { Object.assign(restaurant, a.updates); return { success: true, updated_fields: Object.keys(a.updates), stripped_fields: [] }; } };
  return restaurant;
};
const writes = () => fx.calls.filter(c => c[0] === 'invoke' && c[1] === 'restaurantData' && c[2].action === 'write' && c[2].entity === 'Order').map(c => c[2]);
const pay = async (v2, restaurant, props = {}) => {
  const { default: P } = await import('@/components/pos/POSPayment.jsx');
  mount(<P cart={[{ id: 'a', menu_item_id: 'm3', name: 'Family Box', price: 30, quantity: 1 }]} cartTotal={30} onPaymentComplete={() => {}} restaurantId="r1" restaurantName="Smoke" orderType="takeaway" posTheme="light" discount={null} restaurant={restaurant} terminal={1} {...props} />, { restaurant, v2, staff: manager }); await flush(120, 2);
};
const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
const sale = (o) => ({ id: 's1', restaurant_id: 'r1', order_number: 'P-010', order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_status: 'payment_confirmed', payment_method: 'cash', items: [{ menu_item_id: 'm3', name: 'Tea', quantity: 2, price: 5 }], subtotal: 10, total: 10, cash_amount: 10, created_date: ago(12), ...o });
const board = async (v2, restaurant) => { const { default: Q } = await import('@/components/pos/POSOrderQueue.jsx'); mount(<Q restaurantId="r1" restaurant={restaurant} posTheme="light" activeStaffMember={manager} terminal={1} />, { restaurant, v2, staff: manager }); await flush(150, 2); };

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; installApp([FRONT, KITCHEN, PARCEL]); });
afterEach(async () => { const n = await import('@/lib/nativePrint'); await n.listNativePrinters({ fresh: true }).catch(() => {}); cleanup(); delete window.MealDropPrint; localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });
const freshApp = async (printers) => { installApp(printers); const n = await import('@/lib/nativePrint'); await n.listNativePrinters({ fresh: true }); };

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  it('not ticked: receipt and kitchen print, the parcel counter gets nothing', async () => {
    setCase('not ticked'); await freshApp([FRONT, KITCHEN, PARCEL]); await pay(v2, setup(three())); expect(tick().getAttribute('aria-checked')).toBe('false');
    await tap(/^£40$/); await tap(/^Process/, 200);
    expect(printedOn('a1')).toHaveLength(1); expect(printedOn('a2')).toHaveLength(1); expect(printedOn('a3')).toHaveLength(0);
    expect(printedOn('a1')[0]).toMatch(/TOTAL: £30\.00[\s\S]*Change Due: +£10\.00/); expect(printedOn('a2')[0]).toMatch(/KITCHEN TICKET/); expect(toasts.filter(t => t.kind === 'error')).toEqual([]);
  }, 30000);
  it('ticked: the parcel counter gets its ticket too, once, and it says paid', async () => {
    setCase('ticked'); await freshApp([FRONT, KITCHEN, PARCEL]); await pay(v2, setup(three())); fireEvent.click(tick()); await flush(30, 1); expect(tick().getAttribute('aria-checked')).toBe('true');
    await tap(/^£40$/); await tap(/^Process/, 200);
    expect(printedOn('a3')).toHaveLength(1); expect(printedOn('a3')[0]).toMatch(/PARCEL[\s\S]*TAKEAWAY[\s\S]*\[ \] 1x Family Box[\s\S]*PAID/); expect(printedOn('a1')).toHaveLength(1); expect(printedOn('a2')).toHaveLength(1);
  }, 30000);
  it('can be ticked in the cash question as well, where a quick sale lands at once', async () => {
    setCase('quick'); await freshApp([FRONT, KITCHEN, PARCEL]); await pay(v2, setup(three()), { quickSale: true }); const d = document.querySelector('[role=alertdialog]'); expect(d).toBeTruthy(); const t = [...d.querySelectorAll('[role=checkbox]')].pop(); expect(t).toBeTruthy(); fireEvent.click(t); await flush(30, 1);
    await tap(/^Process/, 200); expect(printedOn('a3')).toHaveLength(1);
  }, 30000);
  it('ticked already for the kinds of order the shop chose, and can be taken off', async () => {
    setCase('auto'); await freshApp([FRONT, KITCHEN, PARCEL]); await pay(v2, setup(three({ parcel_auto: ['takeaway'] }))); expect(tick().getAttribute('aria-checked')).toBe('true'); fireEvent.click(tick()); await flush(30, 1);
    await tap(/^£40$/); await tap(/^Process/, 200); expect(printedOn('a3')).toHaveLength(0);
  }, 30000);
  it('no tick without a parcel printer, and not on a table\'s bill', async () => {
    setCase('none'); await freshApp([FRONT, KITCHEN]); await pay(v2, setup(three().slice(0, 2))); expect(tick()).toBeUndefined(); cleanup();
    await pay(v2, setup(three()), { skipOrderCreation: true, existingOrderIds: ['o2'], orderType: 'dine_in', onSettleBill: async () => ({}) }); expect(tick()).toBeUndefined();
  }, 30000);
  it('REGRESSION GUARD: the kitchen\'s printer is off: the cashier is told, and prints just that one again', async () => {
    setCase('kitchen off'); await freshApp([FRONT, KITCHEN, PARCEL]); await pay(v2, setup(three())); app.down.add('a2'); await tap(/^£40$/); await tap(/^Process/, 250);
    const said = toasts.find(t => t.kind === 'error'); expect(said.text).toMatch(/kitchen ticket did not print.*No answer.*Tell the kitchen/); expect(said.opts.action.label).toBe('Print again');
    app.down.clear(); await act(async () => { await said.opts.action.onClick(); }); expect(printedOn('a2')).toHaveLength(1); expect(printedOn('a1')).toHaveLength(1); expect(toasts.at(-1).text).toBe('Printed via Cook');
  }, 30000);

  it('a kitchen with no screen: paid orders are cooking, with the time left and one button', async () => {
    setCase('board'); await freshApp([FRONT, KITCHEN, PARCEL]); const r = setup(three(), { kitchen_auto_minutes: 30 }); fx.data.Order = [sale()]; await board(v2, r);
    expect(shown()).toMatch(/Cooking/); expect(shown()).toMatch(/Done in 18 min/); expect(button(/^(Start preparing|Mark ready)$/i)).toBeUndefined(); if (v2) expect(shown()).not.toMatch(/Accepted/);
    await tap(/^Done now$/, 150); expect(writes()).toHaveLength(1); expect(writes()[0]).toMatchObject({ id: 's1', data: { status: 'collected', kitchen: { stage: 'bumped' } } }); expect(toasts.at(-1).text).toBe('P-010 is done');
  }, 30000);
  it('switched off: the board is as it was', async () => {
    setCase('board off'); const r = setup(three()); fx.data.Order = [sale()]; await board(v2, r); expect(shown()).not.toMatch(/Done in|Cooking/); expect(button(/^Start preparing$/i)).toBeTruthy(); await tap(/^Start preparing$/i, 100); expect(writes()[0].data).toEqual({ status: 'preparing' });
  }, 30000);
  it('a served table says so, and is paid on the Tables screen', async () => {
    setCase('served'); const r = setup(three(), { kitchen_auto_minutes: 30 }); fx.data.Order = [sale({ order_type: 'dine_in', table_id: 't1', table_number: '1', status: 'ready_for_collection', payment_status: 'pending_payment', kitchen: { stage: 'bumped', bumped_by: 'timer' } })]; await board(v2, r);
    expect(shown()).toMatch(/Served, still to pay/); expect(button(/^(Mark )?Collected$/)).toBeUndefined();
  }, 30000);
  it('Print on the board: the customer\'s copy, not a second order for the kitchen; the others by name', async () => {
    setCase('reprint'); await freshApp([FRONT, KITCHEN, PARCEL]); const r = setup(three()); fx.data.Order = [sale()]; await board(v2, r); await tap(/^Print$/, 150); expect(printedOn('a1')).toHaveLength(1); expect(printedOn('a2')).toHaveLength(0);
    const from = async (re) => { if (v2) { const m = button(/^More/); m.focus(); fireEvent.keyDown(m, { key: 'Enter' }); await flush(80, 1); } await tap(re, 150); };
    await from(/^Parcel ticket$/); expect(printedOn('a3')).toHaveLength(1); await from(/^Kitchen ticket again$/); expect(printedOn('a2')[0]).toMatch(/COPY/); expect(printedOn('a1')).toHaveLength(1);
  }, 30000);
  it('a voided order tells a kitchen that works from paper', async () => {
    setCase('void'); await freshApp([FRONT, KITCHEN, PARCEL]); const r = setup(three()); const o = sale({ status: 'preparing' }); const { default: V } = await import('@/components/pos/VoidOrderDialog.jsx'); mount(<V order={o} open onClose={() => {}} onUpdate={() => {}} isDark restaurant={r} />, { restaurant: r, v2, staff: manager }); await flush(80, 2);
    if (v2) await tap(/^Operator error$/); else { fireEvent.change(document.querySelector('select'), { target: { value: 'operator_error' } }); await flush(30, 1); } await tap(/^Void Order$/i, 200);
    expect(printedOn('a2')).toHaveLength(1); expect(printedOn('a2')[0]).toMatch(/CANCELLED\nORDER P-010/); expect(printedOn('a1')).toHaveLength(0);
  }, 30000);
});

describe('several printers in the app', () => {
  const send = async (r, opts) => { const { printWithCentralizedConfig } = await import('@/lib/printUtils'); return printWithCentralizedConfig({ id: 'x', order_number: 'P-1', items: [{ name: 'Tea', quantity: 1, price: 2 }], total: 2, subtotal: 2 }, r, 'pos_order', undefined, opts); };
  it('REGRESSION GUARD: a receipt printer that hangs does not hold up the kitchen', async () => {
    setCase('slow'); await freshApp([FRONT, KITCHEN, PARCEL]); app.slow.a1 = 700; const t0 = Date.now(); await send(setup(three())); const k = app.jobs.find(j => j.to === 'a2'); expect(k.at - t0).toBeLessThan(400); expect(app.jobs).toHaveLength(2);
  });
  it('two tickets for one machine go one after the other; the drawer opens once, with the receipt', async () => {
    setCase('same'); await freshApp([FRONT]); const r = setup([printer('Receipts', 'receipt'), printer('Kitchen', 'kitchen')]); const res = await send(r, { openCashDrawer: true }); expect(res.printed.map(p => p.role)).toEqual(['receipt', 'kitchen']); expect(res.drawerOpened).toBe(true); expect([...app.jobs[0].bytes.slice(0, 2)]).toEqual([0x1B, 0x70]); expect([...app.jobs[1].bytes.slice(0, 2)]).toEqual([0x1B, 0x40]);
  });
  it('a parcel printer with no printer chosen does not print on the receipt printer', async () => {
    setCase('unset'); await freshApp([FRONT, KITCHEN]); const res = await send(setup(three({ android_printer_id: '' })), { parcel: true }); expect(res.printed).toHaveLength(2); expect(res.failed[0]).toMatchObject({ role: 'parcel', index: 2 }); expect(res.failed[0].error).toMatch(/not chosen yet/); expect(printedOn('a1')).toHaveLength(1);
  });
  it('REGRESSION GUARD: a second tablet, where the printers have other ids, finds them by IP or name', async () => {
    setCase('ids'); await freshApp([{ ...FRONT, id: 'z1' }, { ...KITCHEN, id: 'z2' }, { ...PARCEL, id: 'z3', name: 'Parcels' }]); const list = three(); list[1].network_ip = '192.168.1.11'; const res = await send(setup(list), { parcel: true }); expect(res.failed).toEqual([]); expect([printedOn('z1').length, printedOn('z2').length, printedOn('z3').length]).toEqual([1, 1, 1]);
  });
  it('a kitchen printer that is not on this tablet is an error, not a ticket at the wrong counter', async () => {
    setCase('gone'); await freshApp([FRONT]); const res = await send(setup(three().slice(0, 2))); expect(res.printed.map(p => p.role)).toEqual(['receipt']); expect(res.failed[0].error).toMatch(/not one of the printers/); expect(printedOn('a1')).toHaveLength(1);
  });
  it('nothing set up at all: the receipt still prints on the app\'s printer', async () => { setCase('bare'); await freshApp([FRONT]); const res = await send(setup([])); expect(res.printed).toHaveLength(1); expect(printedOn('a1')[0]).toMatch(/TOTAL/); });
  it('a computer sends a network printer the finished ticket, so the layout is the same there', async () => {
    setCase('network'); delete window.MealDropPrint; const r = setup([printer('Net', 'receipt', { connection_type: 'network', network_ip: '10.0.0.9', template: 'itemized', font_size: 'large' })]); fx.fn.networkPrint = () => ({ success: true }); await send(r); const job = fx.calls.find(c => c[1] === 'networkPrint')[2]; const bytes = Uint8Array.from(atob(job.config.raw_base64), c => c.charCodeAt(0)); expect(readTicket(bytes).find(l => /1x Tea/.test(l.text))).toMatchObject({ wide: true });
  });
});

describe('the clock on the till', () => {
  it('finishes what is due, leaves the rest, and reads each order again first', async () => {
    setCase('clock'); const r = setup([], { kitchen_auto_minutes: 30 }); fx.data.Order = [sale({ id: 'due', created_date: ago(31) }), sale({ id: 'early', created_date: ago(10) }), sale({ id: 'web', order_source: 'online', created_date: ago(50) }), sale({ id: 'gone', created_date: ago(40) })];
    const { finishDueOrders } = await import('@/lib/useAutoKitchen'); const { base44 } = await import('@/api/base44Client'); const real = base44.entities; const filter = real.Order.filter;
    const list = JSON.parse(JSON.stringify(fx.data.Order)); fx.data.Order.find(o => o.id === 'gone').status = 'cancelled'; let first = true;
    const spy = vi.spyOn(base44, 'entities', 'get').mockReturnValue({ ...{}, Order: { filter: async (...a) => { if (first) { first = false; return list; } return filter(...a); } } });
    expect(await finishDueOrders(r)).toBe(1); spy.mockRestore(); expect(writes().map(w => w.id)).toEqual(['due']); expect(await finishDueOrders(r)).toBe(0);
  });
  it('the second till waits a little, so the first has done it', async () => { setCase('two tills'); const r = setup([], { kitchen_auto_minutes: 30 }); fx.data.Order = [sale({ created_date: new Date(Date.now() - 30 * 60000 - 10000).toISOString() })]; const { finishDueOrders } = await import('@/lib/useAutoKitchen'); expect(await finishDueOrders(r, { terminal: 2 })).toBe(0); expect(await finishDueOrders(r, { terminal: 1 })).toBe(1); });
  it('the setting: on at 30 minutes, another time, and it warns when the kitchen has no printer', async () => {
    setCase('setting'); const r = setup([]); const { default: S } = await import('@/components/pos/POSAutoKitchenSettings.jsx'); const saved = []; mount(<S restaurantId="r1" restaurant={r} onSaved={(p) => saved.push(p)} />, { restaurant: r }); await flush(50, 1);
    fireEvent.click(document.getElementById('auto-kitchen')); await flush(80, 2); expect(saved.at(-1)).toEqual({ kitchen_auto_minutes: 30 }); expect(shown()).toMatch(/No kitchen printer is set up/); await tap(/^45 min$/); expect(saved.at(-1)).toEqual({ kitchen_auto_minutes: 45 }); fireEvent.click(document.getElementById('auto-kitchen')); await flush(80, 2); expect(saved.at(-1)).toEqual({ kitchen_auto_minutes: 0 });
  });
});

describe('the Printers screen', () => {
  const open = async (printers) => { const r = setup(printers); const { default: C } = await import('@/components/restaurant/CentralizedPrinterSettings.jsx'); mount(<C restaurantId="r1" />, { restaurant: r }); await flush(150, 2); return r; };
  const saved = () => fx.calls.filter(c => c[1] === 'updateRestaurantSettings').at(-1)?.[2].updates.printer_config;
  it('an old printer shows what it really prints, with nothing to save', async () => {
    setCase('old'); await freshApp([FRONT, KITCHEN, PARCEL]); await open([{ name: 'Old', role: 'receipt', enabled: true, connection_type: 'android_app', assigned_channels: ['pos_order'], template: 'detailed', font_size: 'large', show_logo: true }]); expect(shown()).toMatch(/Standard, medium/); expect(shown()).not.toMatch(/unsaved changes/);
    await tap(/^What the ticket looks like/); await tap(/^Detailed/); await tap(/^large$/); await tap(/^Save changes$/, 120); expect(saved().centralized_printers[0]).toMatchObject({ layout: 2, template: 'detailed', font_size: 'large', show_logo: false }); expect(saved()).toMatchObject({ layout: 2, template: 'detailed' });
  }, 30000);
  it('adding the parcel counter: its own printer, no order types, the ticks', async () => {
    setCase('add parcel'); await freshApp([FRONT, KITCHEN, PARCEL]); await open(three().slice(0, 1)); await tap(/^Add Printer$/); await tap(/^Parcel counter/); expect(shown()).toMatch(/Prints only when Parcel ticket is ticked/); expect(shown()).toMatch(/Choose the parcel counter/);
    const pick = [...document.querySelectorAll('select')].filter(s => [...s.options].some(o => o.value === 'a3')).pop(); fireEvent.change(pick, { target: { value: 'a1' } }); await flush(40, 1); expect(shown()).toMatch(/Prints on the same machine as Receipts/); fireEvent.change(pick, { target: { value: 'a3' } }); await flush(40, 1); expect(shown()).not.toMatch(/Prints on the same machine/);
    await tap(/^Takeaway$/); await tap(/^Save changes$/, 120); expect(saved().centralized_printers[1]).toMatchObject({ role: 'parcel', android_printer_id: 'a3', parcel_auto: ['takeaway'] }); await tap(/^Test$/, 120); expect(printedOn('a3')[0]).toMatch(/PARCEL[\s\S]*ORDER TEST/);
  }, 30000);
});
