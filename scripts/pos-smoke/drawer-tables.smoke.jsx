import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData, verifyStaffPin } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const setup = (session) => { fx.data = makeData(); fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const r = makeRestaurant(); fx.data.Restaurant = [r];
  fx.fn = { restaurantData: restaurantData(fx), posVerifyStaffPin: verifyStaffPin, posCashSession: () => ({ session }) }; return r; };
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });

for (const v2 of [false, true]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  const open = async (opened_at) => {
    const restaurant = setup({ id: 'c1', status: 'open', terminal: 1, opened_at, opened_by_name: 'test', opening_float: 403, movements: [] });
    const { default: D } = await import('@/components/pos/POSCashDrawer.jsx');
    mount(<D restaurantId="r1" terminal={1} posTheme="dark" />, { restaurant, v2, staff: staff[0] }); await flush(150, 3);
  };
  it('a drawer opened today shows the time only', async () => {
    setCase('today'); const d = new Date(); await open(d.toISOString());
    expect(shown()).toContain(`Since ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} by test`);
  });
  it('a drawer opened on another day says which day', async () => {
    setCase('days ago'); const d = new Date(Date.now() - 8 * 86400000); await open(d.toISOString());
    expect(shown()).toContain(`Since ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} by test`);
  });
  it('floor plan: the settings button is clear of the table name', async () => {
    setCase('cog'); const restaurant = setup(null); const { default: T } = await import('@/components/pos/POSTablesView.jsx');
    const at = (i) => ({ x: 30 + (i % 3) * 170, y: 30 + Math.floor(i / 3) * 150 });
    fx.data.RestaurantTable = ['available', 'occupied', 'needs_cleaning', 'occupied'].map((status, i) => ({ id: `t${i + 1}`, restaurant_id: 'r1', table_number: `Table ${i + 1}`, capacity: 4, shape: 'square', status, position: at(i), is_active: true, ...(i === 3 ? { seated_at: new Date(Date.now() - 688000000).toISOString(), covers: 2 } : {}) }));
    fx.data.Order = [{ id: 'a', restaurant_id: 'r1', order_type: 'dine_in', status: 'preparing', payment_status: 'pending_payment', payment_method: 'cash', table_id: 't2', total: 10.99, items: [], created_date: new Date().toISOString() }];
    const r = mount(<T restaurantId="r1" posTheme={v2 ? 'light' : 'dark'} restaurant={restaurant} onStartOrder={() => {}} />, { restaurant, v2, staff: staff[3] }); await flush(200, 3);
    const cogs = [...document.querySelectorAll('button[aria-label^="Actions for"]')]; expect(cogs.length).toBe(4);
    if (process.env.DUMP) fs.writeFileSync(`${process.env.DUMP}/${v2 ? 'new' : 'classic'}.html`, r.container.innerHTML);
    for (const c of cogs) { const k = c.className.split(/\s+/); expect(k).toContain('-bottom-4'); expect(k.some(x => /^-?top-/.test(x))).toBe(false); }
  });
});
