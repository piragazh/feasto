// Till first: a sale is kept on the till the moment it is paid, New sale is ready at
// once, and the sale goes to the cloud behind it, however slow the internet is.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData, verifyStaffPin } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, act, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => {
  const m = await import('./mockbase44.js');
  const functions = { invoke: async (name, args) => { m.fx.calls.push(['invoke', name, args]); if (m.fx.down) throw new TypeError('Failed to fetch'); const h = m.fx.fn[name]; return { data: h ? await h(args) : { success: true } }; } };
  const entities = new Proxy({}, { get: (_, n) => { const e = m.base44.entities[n]; return { ...e, filter: (...a) => (m.fx.hang ? new Promise(() => {}) : e.filter(...a)) }; } });
  const base44 = { ...m.base44, functions, entities }; return { base44, default: base44 };
});
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text, opts) => { toasts.push({ kind, text: String(text), opts }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });
const printed = [];
vi.mock('@/lib/qzTrayService', () => ({ default: { isConnected: () => true, connect: async () => {}, getStatus: () => ({}), print: async (name, bytes) => { printed.push([name, String.fromCharCode(...bytes)]); }, subscribe: () => () => {}, onStatusChange: () => () => {}, listPrinters: async () => [] } }));

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 80) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 500)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const NEW = /^(New sale|New Order)$/;
const invoked = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name && !c[2]?.warmup).map(c => c[2]);
const said = (re) => toasts.filter(t => re.test(t.text));
const db = () => import('@/components/pos/POSOfflineDB.jsx');
const sync = async () => { const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); await act(async () => { await triggerSync('r1', { manual: true }); }); await flush(100, 2); };
const later = (ms) => { const real = Date.now; const at = real() + ms; const spy = vi.spyOn(Date, 'now').mockImplementation(() => at); return () => spy.mockRestore(); };
const refusal = (error, extra = {}) => Object.assign(new Error('Request failed with status code 409'), { status: 409, data: { error, ...extra } });
const priceUp = () => { throw refusal('The price for "Pepsi Can" has changed. Refresh the till and try again.', { stale_price: true }); };

let answer, tries;                                  // answer(): the slow server speaks at last
const slow = (h) => (a) => (a.warmup ? { ok: true } : new Promise((res, rej) => { tries++; answer = () => { try { res(h(a)); } catch (e) { rej(e); } }; }));
const setup = ({ restaurant = {}, fn = {} } = {}) => {
  tries = 0; answer = null; fx.down = false; fx.hang = false; fx.calls.length = 0; toasts.length = 0; printed.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' };
  fx.data = makeData(); const r = makeRestaurant(restaurant); fx.data.Restaurant = [r]; const rd = restaurantData(fx);
  fx.fn = {
    restaurantData: (a) => { if (a.action === 'write' && a.entity === 'RestaurantTable') fx.data.RestaurantTable = fx.data.RestaurantTable.map(t => (t.id === a.id ? { ...t, ...a.data } : t)); return rd(a); },
    posVerifyStaffPin: verifyStaffPin, posCashSession: () => ({ session: null }), posCreateOrder: (a) => (a.warmup ? {} : { order: { ...a, id: 'srv1' } }), syncOfflineOrder: (a) => ({ order: { ...a, id: 'srv2' }, needs_review: false }), posSettleTable: () => ({ success: true }), ...fn,
  };
  return r;
};
const pepsi = { id: 'a', menu_item_id: 'm3', name: 'Pepsi Can', price: 6.5, quantity: 1 };
const pay = async (opts = {}) => {
  const restaurant = setup(opts); const done = vi.fn(); const { default: P } = await import('@/components/pos/POSPayment.jsx');
  mount(<P cart={[pepsi]} cartTotal={6.5} onPaymentComplete={done} restaurantId="r1" restaurantName="Smoke" orderType="takeaway" posTheme="light" discount={null} restaurant={restaurant} terminal={1} {...(opts.props || {})} />, { restaurant, v2: opts.v2, staff: staff[0] });
  await flush(100, 2);
  if (opts.fn?.posValidateCoupon) { await tap(/^(Add )?Coupon$/, 100); const b = [...document.querySelectorAll('[role="dialog"] button')].filter(x => /^Apply$/.test(x.textContent.trim()) && !x.disabled).pop(); fireEvent.click(b); await flush(100, 2); }
  await tap(/^£10$/); await tap(/^Process/, 120); return done;
};
const state = async () => { const { refreshPending } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); let s; const { useOfflineSyncState } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); const See = () => { s = useOfflineSyncState(); return null; }; mount(<See />, {}); await act(async () => { await refreshPending('r1'); }); await flush(20, 1); return s; };

beforeAll(() => { installConsole(); Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !fx.down }); });
beforeEach(() => { problems.length = 0; globalThis.fetch = async () => { if (fx.down) throw new TypeError('Failed to fetch'); return new Response(''); }; });
afterEach(async () => {
  vi.restoreAllMocks(); vi.useRealTimers(); cleanup(); localStorage.clear(); sessionStorage.clear(); const d = await db();
  for (const o of await d.getAllPendingUnsynced()) await d.discardPendingOrder(o.offline_id);
  for (const p of await d.getPendingSettlements()) await d.discardPendingSettlement(p.offline_id);
  for (const o of await d.getAllPendingTableOrders()) await d.discardPendingTableOrder(o.offline_id);
  for (const k of ['table_changes:r1', 'open_orders:r1', 'till_start']) await d.deleteDeviceNote(k);
});

for (const v2 of [true, false]) describe(`a counter sale, ${v2 ? 'new' : 'classic'} design`, () => {
  it('New sale is ready while the server is still thinking, and the sale is on the till before it is sent', async () => {
    setCase('ready'); const d = await db(); let keptWhenSent;
    const done = await pay({ v2, fn: { posCreateOrder: slow((a) => ({ order: { ...a, id: 'n1' } })) } });
    [keptWhenSent] = await d.getAllPendingUnsynced();
    expect(keptWhenSent).toMatchObject({ offline_id: invoked('posCreateOrder')[0].offline_id, card_amount: 0, terminal: 1, offline_staff_id: 's1', total: 6.5 });
    expect(shown()).toContain('£3.50'); await tap(NEW); expect(done).toHaveBeenCalledTimes(1);
    await act(async () => { answer(); }); await flush(100, 2);
    expect(await d.getAllPendingUnsynced()).toEqual([]); expect(invoked('posCreateOrder')).toHaveLength(1); expect(invoked('syncOfflineOrder')).toHaveLength(0);
    expect(said(/sync|offline|NOT saved/i)).toEqual([]);
  }, 30000);

  it('no change to give and nothing to reprint: straight to the next sale', async () => {
    setCase('exact'); const restaurant = setup({ restaurant: { printer_config: { centralized_printers: [] } }, fn: { posCreateOrder: slow((a) => ({ order: a })) } }); const done = vi.fn();
    const { default: P } = await import('@/components/pos/POSPayment.jsx');
    mount(<P cart={[pepsi]} cartTotal={6.5} onPaymentComplete={done} restaurantId="r1" restaurantName="Smoke" orderType="takeaway" posTheme="light" discount={null} restaurant={restaurant} terminal={1} />, { restaurant, v2 });
    await flush(100, 2); await tap(v2 ? /^Exact/ : /^Exact Cash/); await tap(/^Process/, 120);
    expect(done).toHaveBeenCalledTimes(1); expect(said(/Payment complete/)).toHaveLength(1);
  }, 30000);

  it('a coupon still waits for the cloud, which may say no', async () => {
    setCase('coupon'); const d = await db(); let no = true; const coupon = { posGetCoupons: () => ({ coupons: [{ id: 'c1', code: 'ONE', discount_type: 'fixed', discount_value: 1 }] }), posValidateCoupon: () => ({ valid: true, coupon_code: 'ONE', discount_amount: 1 }) };
    await pay({ v2, fn: { ...coupon, posCreateOrder: slow((a) => { if (no) throw refusal('This coupon has been used up.'); return { order: a }; }) } });
    expect(button(NEW)).toBeFalsy(); expect(await d.getAllPendingUnsynced()).toHaveLength(1);      // kept all the same: a power cut now loses nothing
    await act(async () => { answer(); }); await flush(100, 2);
    expect(document.querySelector('[data-not-saved]').textContent).toContain('This coupon has been used up.'); expect(await d.getAllPendingUnsynced()).toEqual([]);
    no = false; await tap(/^Try again$/, 120); await act(async () => { answer(); }); await flush(100, 2);
    const [a, b] = invoked('posCreateOrder'); expect(b.offline_id).toBe(a.offline_id); await tap(NEW); expect(await d.getAllPendingUnsynced()).toEqual([]);
  }, 30000);
});

describe('what goes on behind it', () => {
  it('the sync leaves a sale alone while it is being sent', async () => {
    setCase('once'); await pay({ v2: true, fn: { posCreateOrder: slow((a) => ({ order: a })) } });
    await sync(); await sync(); expect(invoked('syncOfflineOrder')).toHaveLength(0); expect(tries).toBe(1);
    await act(async () => { answer(); }); await flush(100, 2); await sync(); expect(invoked('syncOfflineOrder')).toHaveLength(0);
  }, 30000);

  it('no connection behind it: kept, and synced once under the same id when it is back', async () => {
    setCase('drop'); const d = await db(); const done = await pay({ v2: true, fn: { posCreateOrder: (a) => { if (a.warmup) return {}; throw new TypeError('Failed to fetch'); } } });
    await tap(NEW); expect(done).toHaveBeenCalledTimes(1); expect(await d.getAllPendingUnsynced()).toHaveLength(1);
    await sync(); const [s, ...more] = invoked('syncOfflineOrder'); expect(more).toEqual([]);
    expect(s.offline_id).toBe(invoked('posCreateOrder')[0].offline_id); expect(s.created_at).toBeTruthy(); expect('sending_until' in s).toBe(false); expect(await d.getAllPendingUnsynced()).toEqual([]);
  }, 30000);

  it('a connection that hangs: given 20 seconds and a little more, then the sync has it', async () => {
    setCase('hangs'); const d = await db(); vi.useFakeTimers({ shouldAdvanceTime: true });
    await pay({ v2: true, fn: { posCreateOrder: slow((a) => ({ order: a })) } }); expect(button(NEW)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(20500); }); await sync();
    expect(invoked('syncOfflineOrder')).toHaveLength(0);                                    // the server may still be writing it
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); }); await sync();
    expect(invoked('syncOfflineOrder').map(s => s.offline_id)).toEqual([invoked('posCreateOrder')[0].offline_id]); expect(await d.getAllPendingUnsynced()).toEqual([]);
  }, 60000);

  it('the power goes while it is being sent: it is still on the till, and goes by itself afterwards', async () => {
    setCase('power'); const d = await db(); await pay({ v2: true, fn: { posCreateOrder: slow((a) => ({ order: a })) } }); cleanup();   // never answers
    const back = later(26000); await sync(); back();
    expect(invoked('syncOfflineOrder').map(s => s.offline_id)).toEqual([invoked('posCreateOrder')[0].offline_id]); expect(await d.getAllPendingUnsynced()).toEqual([]);
  }, 30000);

  it('a price changed meanwhile: the sale stays as charged, the cashier is told, and it is sent for a manager to check', async () => {
    setCase('price'); const { onTillSent } = await import('@/lib/tillFirst'); const heard = []; const stop = onTillSent((r) => heard.push(r));
    const done = await pay({ v2: true, fn: { posCreateOrder: (a) => (a.warmup ? {} : priceUp()) } }); stop();
    expect(document.querySelector('[data-not-saved]')).toBeNull(); expect(shown()).toContain('£3.50'); await tap(NEW); expect(done).toHaveBeenCalledTimes(1);
    const [note] = said(/Pepsi Can/); expect(note.text).toMatch(/P-\d{3}/); expect(note.text).toMatch(/saved as charged/); expect(note.text).not.toMatch(/try again|NOT saved/i); expect(heard).toMatchObject([{ menuChanged: true }]);
    await sync(); expect(invoked('syncOfflineOrder')[0]).toMatchObject({ items: [{ price: 6.5 }], total: 6.5 });
  }, 30000);

  it('a till that keeps nothing (a private window) waits for the answer, as before', async () => {
    setCase('private'); const { IDBObjectStore } = globalThis; const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('no storage'); });
    await pay({ v2: true, fn: { posCreateOrder: slow((a) => ({ order: a })) } }); expect(button(NEW)).toBeFalsy();
    await act(async () => { answer(); }); await flush(100, 2); expect(button(NEW)).toBeTruthy(); spy.mockRestore();
  }, 30000);

  it('counts: quiet while a sale is on its way, but the end of the day still knows about it', async () => {
    setCase('counts'); await pay({ v2: true, fn: { posCreateOrder: slow((a) => ({ order: a })) } });
    expect(await state()).toMatchObject({ pendingCount: 0, sendingCount: 0, unsentCount: 1 });
    const back = later(4000); expect(await state()).toMatchObject({ pendingCount: 0, sendingCount: 1, unsentCount: 1 }); back();      // slow enough to mention
    const back2 = later(26000); expect(await state()).toMatchObject({ pendingCount: 1, sendingCount: 0, unsentCount: 1 }); back2();
    await act(async () => { answer(); }); await flush(100, 2); expect(await state()).toMatchObject({ pendingCount: 0, sendingCount: 0, unsentCount: 0 });
  }, 30000);

  for (const [name, opts, colour] of [['new design', { v2: true }, /pos-tone-warning/], ['classic, light', { v2: false }, /text-amber-900/]]) it(`the menu does not jump for a sale that goes at the second try; after a minute a strip says so (${name})`, async () => {
    setCase('strip'); await pay({ v2: opts.v2, fn: { posCreateOrder: (a) => { if (a.warmup) return {}; throw new TypeError('Failed to fetch'); } } }); cleanup(); fx.fn.syncOfflineOrder = () => { throw new TypeError('Failed to fetch'); };
    const { default: Strip, refreshPending } = await import('@/components/pos/POSOfflineSyncBanner.jsx'); mount(<Strip restaurantId="r1" isDark={false} />, { restaurant: fx.data.Restaurant[0], v2: opts.v2 }); await act(async () => { await refreshPending('r1'); }); await flush(30, 1);
    expect(shown()).toBe(''); const back = later(61000); await act(async () => { await refreshPending('r1'); }); await flush(30, 1);
    expect(shown()).toContain('1 change on this till not in the cloud yet. The till keeps trying by itself.'); expect(document.querySelector('[role="status"]').className).toMatch(colour); back();
  }, 30000);

  it('a phone order to pay later is on the Orders board at once', async () => {
    setCase('later'); const restaurant = setup({ fn: { posCreateOrder: slow((a) => ({ order: a })) } }); const { onTillTables } = await import('@/lib/tillTables'); let held; const stop = onTillTables((h) => { held = h; });
    const { default: P } = await import('@/components/pos/POSPayment.jsx'); const done = vi.fn();
    mount(<P cart={[pepsi]} cartTotal={6.5} onPaymentComplete={done} restaurantId="r1" restaurantName="Smoke" orderType="phone_collection" phoneDetails={{ name: 'Kala', phone: '07700900123' }} posTheme="light" discount={null} restaurant={restaurant} terminal={1} />, { restaurant, v2: true, staff: staff[0] });
    await flush(100, 2); await tap(/^Pay on collection$/); await tap(/^Save order, pay late/, 150); stop();
    expect(held?.phone).toHaveLength(1);
  }, 30000);
});

// ── Orders sent to a table ───────────────────────────────────────────────────
const kitchen = { printer_config: { centralized_printers: [{ name: 'Kitchen', connection_type: 'qz_tray', qz_printer_name: 'KITCHEN', role: 'kitchen', station_id: 'kitchen', assigned_channels: ['pos_order'], enabled: true }] } };
const meal = { id: 'c1', menu_item_id: 'm2', name: 'Smash Box Meal', price: 9.99, quantity: 1, customizations: {} };
const table2 = () => fx.data.RestaurantTable[1];
const toTable = async (opts = {}) => {
  const restaurant = setup({ restaurant: kitchen, ...opts }); const cleared = vi.fn(); const { default: E } = await import('@/components/pos/POSOrderEntry.jsx');
  mount(<E restaurantId="r1" cart={[meal]} terminal={1} onAddItem={() => {}} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={cleared} onReplaceItem={() => {}} cartTotal={9.99} orderType="dine_in" setOrderType={() => {}} posTheme="light" restaurant={restaurant} discount={null} onApplyDiscount={() => {}} onRemoveDiscount={() => {}} pendingTable={table2()} />, { restaurant, v2: opts.v2 ?? true, staff: staff[0] });
  await flush(200, 3); await tap(/send|add to .*2/i, 400); return cleared;
};
const kept = async () => (await db()).getAllPendingTableOrders();

for (const v2 of [true, false]) it(`an order for a table, ${v2 ? 'new' : 'classic'} design: the kitchen ticket prints and the cart is free before the cloud answers`, async () => {
  setCase('table'); const cleared = await toTable({ v2, fn: { posCreateOrder: slow((a) => ({ order: { ...a, id: 'srvT' } })) } });
  expect(cleared).toHaveBeenCalledTimes(1); expect(printed.map(p => p[0])).toEqual(['KITCHEN']); expect(printed[0][1]).toMatch(/P-\d{3}/); expect(said(/Order added to/)).toHaveLength(1);
  const [o] = await kept(); expect(o).toMatchObject({ table_id: 't2', offline_staff_id: 's1', offline_id: invoked('posCreateOrder')[0].offline_id });
  await sync(); expect(tries).toBe(1);
  await act(async () => { answer(); }); await flush(150, 2);
  expect(await kept()).toEqual([]); expect(table2()).toMatchObject({ status: 'occupied', current_order_id: 'srvT' }); expect(printed).toHaveLength(1); expect(said(/sync|offline|Failed/i)).toEqual([]);
}, 40000);

describe('an order for a table, behind the screen', () => {
  it('the next order can be sent at once, though the list of tables is slow to come back', async () => {
    setCase('table next'); await toTable({ fn: { posCreateOrder: slow((a) => ({ order: a })) } });
    const again = async () => { await tap(/^Select Table/, 150); const t = [...document.querySelectorAll('[role="dialog"] *')].filter(e => /^(Table )?2\b/.test(e.textContent.trim()) && e.closest('button, [class*="cursor-pointer"]')).pop(); expect(t, shown().slice(-400)).toBeTruthy(); fireEvent.click(t); await flush(150, 2); await tap(/send|add to .*2/i, 300); };
    fx.hang = true; await again(); await again(); fx.hang = false;
    expect(await kept()).toHaveLength(3); expect(new Set((await kept()).map(o => o.order_number)).size).toBe(3);
  }, 40000);

  it('no connection: it stays on the table and goes when the internet is back', async () => {
    setCase('table drop'); await toTable({ fn: { posCreateOrder: (a) => { if (a.warmup) return {}; throw new TypeError('Failed to fetch'); } } });
    const [o] = await kept(); expect(o.sending_until).toBeFalsy(); fx.fn.posCreateOrder = (a) => ({ order: { ...a, id: 'srvT' } }); await sync();
    expect(invoked('posCreateOrder').pop()).toMatchObject({ offline_id: o.offline_id, offline_created_at: o.created_at }); expect(await kept()).toEqual([]);
  }, 40000);

  it('sold out or a new price: the food is on its way, so it is kept, and the cashier is told', async () => {
    setCase('table refused'); await toTable({ fn: { posCreateOrder: (a) => { if (a.warmup || a.offline_created_at) return { order: { ...a, id: 'srvT' } }; throw refusal('"Smash Box Meal" isn\'t available at this time.', { unavailable: true }); } } });
    const [note] = said(/Smash Box Meal/); expect(note.text).toMatch(/P-\d{3}/); expect(note.text).toMatch(/kitchen/i); expect(said(/Failed/)).toEqual([]);
    await sync(); expect(await kept()).toEqual([]); expect(invoked('posCreateOrder').pop().offline_created_at).toBeTruthy();
  }, 40000);

  it('it cannot be changed in the seconds it is being sent', async () => {
    setCase('table change'); const d = await db(); await toTable({ fn: { posCreateOrder: slow((a) => ({ order: a })) } }); const [o] = await kept();
    await expect(d.changePendingTableOrder(o.offline_id, { items: [] })).rejects.toThrow(/being sent now/);
  }, 40000);

  it('paid before it has reached the cloud: the payment follows it, and the table is not taken back', async () => {
    setCase('table paid'); await toTable({ fn: { posCreateOrder: slow((a) => ({ order: { ...a, id: 'srvT' } })) } }); const [o] = await kept(); const { settleTableBill } = await import('@/lib/settleTable');
    const r = await settleTableBill({ restaurantId: 'r1', table: table2(), terminal: 1, payment: { settlement_id: 'offline_pay_1', order_ids: [o.offline_id], bill_total: 9.99, total: 9.99, card_amount: 0 } });
    expect(r).toMatchObject({ offline: true, waiting: true }); expect(invoked('posSettleTable')).toEqual([]);
    await act(async () => { answer(); }); await flush(150, 2); await sync();
    expect(invoked('posSettleTable').map(s => s.settlement_id)).toEqual(['offline_pay_1']); expect(table2().status).toBe('needs_cleaning'); expect(await kept()).toEqual([]);
  }, 40000);
});

// ── A table's bill ───────────────────────────────────────────────────────────
describe("a table's bill", () => {
  const settle = async (fn) => {
    setup({ fn: { posSettleTable: fn } }); const { settleTableBill } = await import('@/lib/settleTable'); const at = Date.now();
    const run = settleTableBill({ restaurantId: 'r1', table: table2(), terminal: 1, staffId: 's1', payment: { settlement_id: 'offline_pay_2', order_ids: ['o2'], bill_total: 20, total: 20, card_amount: 0 } });
    run.catch(() => {}); return { run, took: () => Date.now() - at };
  };
  const bills = async () => (await db()).getPendingSettlements('r1');
  it('is on the till before it is sent, and off it again once the cloud has it', async () => {
    setCase('bill'); const { run } = await settle(slow(() => ({ success: true }))); await flush(100, 2); expect(await bills()).toHaveLength(1); await sync(); expect(tries).toBe(1);
    answer(); expect(await run).toMatchObject({ offline: false }); await flush(50, 1); expect(await bills()).toEqual([]);
  }, 30000);
  it('a slow connection holds the till for three seconds, not twenty', async () => {
    setCase('bill slow'); const { run, took } = await settle(slow(() => ({ success: true }))); expect(await run).toMatchObject({ offline: false }); expect(took()).toBeGreaterThan(2500); expect(took()).toBeLessThan(4500);
    expect(await bills()).toHaveLength(1); await act(async () => { answer(); }); await flush(100, 2); expect(await bills()).toEqual([]); expect(invoked('posSettleTable')).toHaveLength(1);
  }, 30000);
  it('the bill changed on a waiter\'s phone: refused on the spot, as before', async () => {
    setCase('bill refused'); const { run } = await settle(() => { throw refusal("This table's bill has changed. Go back to the table and take payment again.", { code: 'BILL_CHANGED' }); });
    await expect(run).rejects.toMatchObject({ code: 'BILL_CHANGED' }); expect(await bills()).toEqual([]);
  }, 30000);
  it('refused after the till moved on: nobody can miss it, and it waits under Review', async () => {
    setCase('bill late no'); const { run } = await settle(slow(() => { throw refusal("This table's bill has changed.", { code: 'BILL_CHANGED' }); })); await run; await act(async () => { answer(); }); await flush(100, 2);
    const d = await db(); expect(await d.getStuckSettlements('r1')).toHaveLength(1); const [loud] = toasts.filter(t => t.kind === 'error'); expect(loud.text).toMatch(/Table 2/); expect(loud.text).toMatch(/Review/); expect(loud.opts.duration).toBe(Infinity);
  }, 30000);
  it('no answer at all: kept, and sent once by the sync', async () => {
    setCase('bill drop'); const { run } = await settle(() => { throw new TypeError('Failed to fetch'); }); expect(await run).toMatchObject({ offline: true }); expect(await bills()).toHaveLength(1);
    fx.fn.posSettleTable = () => ({ success: true }); await sync(); expect(await bills()).toEqual([]); expect(new Set(invoked('posSettleTable').map(s => s.settlement_id)).size).toBe(1);
  }, 30000);
});
