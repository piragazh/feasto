import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData, verifyStaffPin } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });

const line = (id, name, price, quantity = 1) => ({ id: `${id}_1`, menu_item_id: id, name, price, quantity, customizations: {} });
const shown = () => document.body.textContent.replace(/\s+/g, ' ');

beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });

for (const v2 of [false, true]) describe(`quick sale, ${v2 ? 'new' : 'classic'} design`, () => {
  for (const [label, before, due] of [['an empty order', [], '6.99'], ['an order that already has items', [line('x1', 'sample 4', 2, 2)], '10.99']]) {
    it(`${label}: offers the whole amount as exact cash`, async () => {
      setCase(label); fx.data = makeData(); fx.calls.length = 0; fx.user = { id: 'u1', role: 'admin', email: 'o@x' };
      const item = { ...fx.data.MenuItem[0], id: 'q1', name: 'Quick Pizza', price: 6.99, pos_price: null, is_available: true };
      fx.data.MenuItem = [item, ...fx.data.MenuItem];
      const restaurant = makeRestaurant({ quick_sale_items: [{ menu_item_id: 'q1', label: '' }] }); fx.data.Restaurant = [restaurant];
      fx.fn = { restaurantData: restaurantData(fx), posVerifyStaffPin: verifyStaffPin };
      const { default: Entry } = await import('@/components/pos/POSOrderEntry.jsx');
      const Till = () => {
        const [cart, setCart] = React.useState(before);
        const total = cart.reduce((s, i) => s + i.price * i.quantity, 0);
        return <Entry restaurantId="r1" restaurant={restaurant} cart={cart} cartTotal={total} orderType="takeaway" setOrderType={() => {}} posTheme="dark" newDesign={v2} terminal={1}
          onAddItem={(i) => setCart(c => [...c, { ...i, id: `${i.id}_2`, menu_item_id: i.id }])} onRemoveItem={() => {}} onUpdateQuantity={() => {}} onClearCart={() => setCart([])} discount={null} onApplyDiscount={() => {}} onRemoveDiscount={() => {}} />;
      };
      mount(<Till />, { restaurant, v2, staff: staff[0] }); await flush(150, 3);
      const quick = [...document.querySelectorAll('button')].filter(b => b.textContent.includes('Quick Pizza') && b.textContent.includes('6.99')).pop();
      expect(quick, 'quick sale button').toBeTruthy();
      fireEvent.click(quick); await flush(150, 3);
      const process = [...document.querySelectorAll('button')].find(b => /^Process/.test(b.textContent.trim()));
      expect(process, shown().slice(0, 300)).toBeTruthy();
      expect(process.textContent).toContain(due);
    }, 30000);
  }
});
