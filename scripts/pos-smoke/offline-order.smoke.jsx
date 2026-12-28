// Sales taken with no connection keep their place once they sync: sent oldest
// first, and shown on the Orders board by when they were taken.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });

const setup = () => { fx.data = makeData(); fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const r = makeRestaurant(); fx.data.Restaurant = [r]; fx.fn = { restaurantData: restaurantData(fx) }; return r; };
const sent = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name).map(c => c[2].order_number);
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { vi.useRealTimers(); cleanup(); localStorage.clear(); sessionStorage.clear(); });

// The real keys of the four Krishna Bhavan sales, 27 Dec: sorted by key they come out 2, 4, 1, 3.
const KEYS = { 'P-001': 'offline_db3ff763', 'P-002': 'offline_76660126', 'P-003': 'offline_f30513c5', 'P-004': 'offline_c4442762' };
const takeAll = async (save) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  let at = Date.parse('2026-12-27T20:01:00Z');
  for (const [order_number, key] of Object.entries(KEYS)) { vi.setSystemTime(at += 20000); await save({ order_number, restaurant_id: 'r1', offline_id: key, items: [], total: 100 }); }
  vi.useRealTimers();
};

describe('a till coming back online', () => {
  it('sends its counter sales in the order they were taken', async () => {
    setCase('counter'); setup(); fx.fn.syncOfflineOrder = (a) => ({ order: { id: a.offline_id } });
    const db = await import('@/components/pos/POSOfflineDB.jsx'); const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx');
    await takeAll(db.savePendingOrder);
    await triggerSync('r1', { manual: true });
    expect(sent('syncOfflineOrder')).toEqual(['P-001', 'P-002', 'P-003', 'P-004']);
    expect(await db.getPendingOrders('r1')).toHaveLength(0);
  });
  it('sends its table orders in the order they were taken', async () => {
    setCase('tables'); setup(); fx.fn.posCreateOrder = (a) => ({ order: { id: a.offline_id } });
    const db = await import('@/components/pos/POSOfflineDB.jsx'); const { triggerSync } = await import('@/components/pos/POSOfflineSyncBanner.jsx');
    await takeAll((o) => db.savePendingTableOrder(o, 't1', '1'));
    await triggerSync('r1', { manual: true });
    expect(sent('posCreateOrder')).toEqual(['P-001', 'P-002', 'P-003', 'P-004']);
  });
});

for (const v2 of [true, false]) it(`Orders board, ${v2 ? 'new' : 'classic'} design: newest sale first, with the time it was taken`, async () => {
  setCase(`board ${v2}`); const restaurant = setup(); const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const sale = (n, taken, created, offline = true) => ({ id: `id${n}`, order_number: n, restaurant_id: 'r1', order_source: 'pos', order_type: 'takeaway', status: 'confirmed', payment_status: 'payment_confirmed', payment_method: 'cash', total: 100, items: [{ name: 'Tea', quantity: 1, price: 100 }], created_date: ago(created), ...(offline ? { offline_created: true, offline_created_at: ago(taken) } : {}) });
  // Synced in this order just now; P2-001 is from a till that stayed online.
  fx.data.Order = [sale('P-002', 40, 1.4), sale('P-004', 20, 1.3), sale('P-001', 50, 1.2), sale('P-003', 30, 1.1), sale('P2-001', 0, 35, false)];
  const { default: Q } = await import('@/components/pos/POSOrderQueue.jsx');
  mount(<Q restaurantId="r1" restaurant={restaurant} posTheme="light" activeStaffMember={staff[0]} />, { restaurant, staff: staff[0], v2 }); await flush(150, 3);
  const text = document.body.textContent;
  expect(text.match(/#P2?-00\d/g)).toEqual(['#P-004', '#P-003', '#P2-001', '#P-002', '#P-001']);
  const first = new Date(fx.data.Order.find((o) => o.order_number === 'P-001').offline_created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (v2) expect(text).toMatch(/#P-001\D{0,40}50 min/); else expect(text.slice(text.indexOf('#P-001'))).toContain(first);
});
