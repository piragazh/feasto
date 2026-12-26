import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const rang = vi.fn();
vi.mock('@/lib/posSound', async (real) => ({ ...(await real()), playAlert: () => rang(), getSoundSettings: () => ({ enabled: true, volume: 1 }), primeAudioOnFirstGesture: () => () => {} }));

const DAY = 86400000;
const order = (id, ago, over = {}) => ({ id, order_number: `C-${id}`, restaurant_id: 'r1', order_source: 'online', order_type: 'collection', status: 'pending', payment_status: 'pending_payment', payment_method: 'cash', total: 9.99, items: [], created_date: new Date(Date.now() - ago).toISOString(), ...over });
const banner = () => document.querySelector('[role="alert"],[role="status"][data-old-orders]');
const count = vi.fn(), queue = vi.fn();
const poll = async () => { fireEvent(window, new Event('focus')); await flush(80, 2); };
const open = async (orders) => {
  fx.data = makeData(); fx.user = { id: 'u1', role: 'admin', email: 'o@x' }; fx.fn = {}; const restaurant = makeRestaurant(); fx.data.Restaurant = [restaurant]; fx.data.Order = orders;
  fx.data.SystemSettings = [];
  const { default: A } = await import('@/components/pos/POSNewOrderAlert.jsx');
  mount(<A restaurantId="r1" onGoToQueue={queue} onCountChange={count} />, { restaurant, staff: staff[0] }); await flush(80, 2); await poll();
};
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; rang.mockClear(); count.mockClear(); queue.mockClear(); });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); });

describe('new order alert', () => {
  it('an order nobody accepted days ago is shown, and does not ring', async () => {
    setCase('old'); await open([order('715772', 12 * DAY)]);
    expect(rang).not.toHaveBeenCalled();
    expect(banner().textContent).toContain('Old order not accepted'); expect(banner().textContent).toContain('#C-715772');
    expect(banner().textContent).not.toMatch(/new/i);
    expect(count).toHaveBeenLastCalledWith(1);                    // still on the Queue badge
    if (process.env.DUMP) fs.writeFileSync(`${process.env.DUMP}/old.html`, banner().outerHTML);
    fireEvent.click([...document.querySelectorAll('button')].find(b => /Queue/.test(b.textContent))); expect(queue).toHaveBeenCalled();
    fireEvent.click(document.querySelector('button[aria-label^="Dismiss"]')); await flush(30, 1); await poll();
    expect(banner()).toBeNull();
  });
  it('an old order that is already paid says so, and is the one shown', async () => {
    setCase('paid'); await open([order('20', 3 * DAY), order('21', 30 * DAY, { payment_method: 'card', payment_status: 'payment_confirmed' })]);
    expect(rang).not.toHaveBeenCalled(); expect(banner().textContent).toContain('2 old orders not accepted');
    expect(banner().textContent).toContain('#C-21'); expect(banner().textContent).toContain('already paid'); cleanup();
    await open([order('20', 3 * DAY)]); expect(banner().textContent).not.toContain('already paid');
  });
  it('a new order rings and is called new', async () => {
    setCase('new'); await open([order('1', 60000)]);
    expect(rang).toHaveBeenCalledTimes(1); expect(banner().textContent).toContain('New online order');
    if (process.env.DUMP) fs.writeFileSync(`${process.env.DUMP}/new-order.html`, banner().outerHTML);
  });
  it('a new order beside an old one: rings for the new one only', async () => {
    setCase('both'); await open([order('2', 60000), order('3', 9 * DAY)]);
    expect(rang).toHaveBeenCalledTimes(1);
    expect(banner().textContent).toContain('New online order'); expect(banner().textContent).toContain('#C-2');
    expect(banner().textContent).not.toContain('more)'); expect(count).toHaveBeenLastCalledWith(2);
    fx.data.Order = fx.data.Order.filter(o => o.id !== '2'); await poll();      // accepted
    expect(banner().textContent).toContain('Old order not accepted'); expect(rang).toHaveBeenCalledTimes(1);
  });
  it('a new order arriving while only an old one is waiting starts the bell', async () => {
    setCase('arrives'); await open([order('4', 9 * DAY)]); expect(rang).not.toHaveBeenCalled();
    fx.data.Order = [order('5', 1000), ...fx.data.Order]; await poll();
    expect(rang).toHaveBeenCalledTimes(1); expect(banner().textContent).toContain('New online order');
  });
  it('a scheduled order placed days ago and due today rings', async () => {
    setCase('scheduled'); const d = new Date(Date.now() + 1800000); const p = (n) => String(n).padStart(2, '0');
    await open([order('6', 5 * DAY, { is_scheduled: true, scheduled_for: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}` })]);
    expect(rang).toHaveBeenCalledTimes(1); expect(banner().textContent).toContain('New online order');
  });
  it('kiosk customers waiting to pay ring as before; several old orders are counted', async () => {
    setCase('kiosk'); await open([order('7', 60000, { order_source: 'kiosk', order_number: 'K-003' })]);
    expect(rang).toHaveBeenCalledTimes(1); expect(banner().textContent).toContain('customer paying at counter'); cleanup(); rang.mockClear();
    await open([order('8', 3 * DAY), order('9', 4 * DAY)]);
    expect(rang).not.toHaveBeenCalled(); expect(banner().textContent).toContain('2 old orders not accepted');
  });
});
