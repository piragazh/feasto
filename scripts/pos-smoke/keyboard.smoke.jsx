import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const label = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test(label(b)) && !b.disabled).pop();
const tap = async (re, ms = 30) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 400)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 1); };
const setup = (over = {}) => { fx.data = makeData(); fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; const r = makeRestaurant(over); fx.data.Restaurant = [r]; fx.fn = { restaurantData: restaurantData(fx) }; return r; };
const loggedOut = () => fx.calls.some(c => c[0] === 'logout');
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(document.documentElement.dataset.osk).toBeUndefined(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  const custom = async (over) => { const restaurant = setup({ custom_pos_items: [{ name: 'Bag', price: 0.1, category: 'General' }], ...over }); const add = vi.fn(); const { default: C } = await import('@/components/pos/CustomItemDialog.jsx');
    mount(<C open onClose={() => {}} onAdd={add} restaurantId="r1" posTheme="dark" />, { restaurant, v2, staff: staff[0] }); await flush(120, 2); return add; };
  const price = () => [...document.querySelectorAll('input')].pop();

  it('REGRESSION: a custom item can be priced in pence (1 5 0 was £150)', async () => {
    setCase('pence'); const add = await custom(); fireEvent.change(document.querySelector('input'), { target: { value: 'Delivery' } }); fireEvent.focus(price()); await flush(30, 1);
    for (const k of ['1', '\\.', '5', '0']) await tap(new RegExp(`^${k}$`), 5);
    expect(price().value).toBe('1.50'); await tap(/^Done$/); await tap(/^Add to cart$/i); expect(add).toHaveBeenCalledWith(expect.objectContaining({ name: 'Delivery', price: 1.5 }));
  }, 30000);
  it('typing over a quick item\'s price starts a new one', async () => {
    setCase('replace'); await custom(); await tap(/^Bag/); expect(price().value).toBe('0.10'); fireEvent.focus(price()); await flush(30, 1);
    await tap(/^2$/, 5); await tap(/^5$/, 5); expect(price().value).toBe('25');
  }, 30000);
  it('rupees: no point on the price keys', async () => {
    setCase('lk'); const restaurant = setup({ country: 'LK' }); const { default: C } = await import('@/components/pos/CustomItemDialog.jsx'); mount(<C open onClose={() => {}} onAdd={() => {}} restaurantId="r1" />, { restaurant, v2, staff: staff[0] }); await flush(120, 2);
    fireEvent.focus(price()); await flush(30, 1); expect(button(/^\.$/)).toBeFalsy(); expect(button(/^7$/)).toBeTruthy();
  }, 30000);
  it('the keyboard is laid over the page itself, and tells the page how much room is left', async () => {
    setCase('room'); await custom(); fireEvent.focus(document.querySelector('input')); await flush(60, 1);
    const kb = document.querySelector('[data-osk-keys]'); expect(kb.parentElement).toBe(document.body); expect(document.documentElement.dataset.osk).toBe(''); expect(document.documentElement.style.getPropertyValue('--osk-h')).toMatch(/px$/);
    expect(document.querySelector('[role="dialog"]').className).not.toContain('pb-80');
  }, 30000);

  for (const where of ['kitchen page', 'till']) it(`the kitchen screen asks before signing out (${where})`, async () => {
    setCase('kds'); const restaurant = setup(); const { default: KDS } = await import('@/components/kds/KitchenDisplaySystem.jsx'); const own = vi.fn();
    mount(<KDS restaurant={restaurant} {...(where === 'till' ? { onSignOut: own } : {})} />, { restaurant, v2 }); await flush(200, 2);
    await tap(/^Sign out$/); expect(loggedOut()).toBe(false);
    if (where === 'till') { expect(own).toHaveBeenCalledTimes(1); return; }           // the till's own question
    expect(shown()).toMatch(/email and password/); await tap(/^Stay signed in$/); expect(loggedOut()).toBe(false);
    await tap(/^Sign out$/); await tap(/^Sign out$/); expect(loggedOut()).toBe(true);
  }, 30000);
});
