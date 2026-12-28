import { it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });
const t = (m) => new Date(Date.now() - m * 60000).toISOString();

it('mains fired after the starters went out: the ticket is the mains, with the starters as already out', async () => {
  setCase('courses'); fx.data = makeData(); fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const restaurant = makeRestaurant(); fx.data.Restaurant = [restaurant]; fx.fn = { restaurantData: restaurantData(fx) };
  const starters = t(30), mains = t(1);
  fx.data.Order = [{ id: 'o9', restaurant_id: 'r1', order_number: 'P-009', order_source: 'pos', order_type: 'dine_in', table_id: 't1', table_number: 'Table 1', status: 'preparing', payment_status: 'pending_payment', total: 20, created_date: t(31), kitchen: { stage: 'bumped', cycle: starters, bumped_at: t(15) },
    items: [{ name: 'Samosa', course: 'starters', quantity: 2, fired: true, fired_at: starters }, { name: 'Lamb', course: 'mains', quantity: 1, fired: true, fired_at: mains }, { name: 'Kulfi', course: 'desserts', quantity: 1 }] }];
  const { default: KDS } = await import('@/components/kds/KitchenDisplaySystem.jsx'); mount(<KDS restaurant={restaurant} />, { restaurant }); await flush(200, 3);
  const card = document.querySelector('[data-order-id="o9"]'); expect(card).toBeTruthy(); const lines = [...card.querySelectorAll('button[aria-pressed]')].map(b => b.getAttribute('aria-label'));
  expect(lines.some(l => /Lamb/.test(l))).toBe(true); expect(lines.some(l => /Samosa/.test(l))).toBe(false); expect(card.querySelector('[data-served]').textContent).toBe('Already out: 2× Samosa'); expect(card.textContent).not.toMatch(/Starters\d/);
}, 30000);
