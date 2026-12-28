// The shop's and the customer's side of a delivery (28 Dec 2026).
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { fx } from './mockbase44.js';
import { makeRestaurant } from './fixtures.js';
import { problems, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
vi.mock('react-leaflet', () => ({ MapContainer: ({ children }) => <div data-map>{children}</div>, TileLayer: () => null, Marker: () => <i data-pin />, Polyline: () => null, Popup: () => null, Circle: () => null }));
vi.mock('@/lib/printUtils', async (orig) => ({ ...(await orig()), printKitchenTicket: vi.fn(async () => ({ printed: [], failed: [] })) }));
const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const button = (re) => [...document.querySelectorAll('button')].find(b => re.test(b.textContent));
const o = (id, over = {}) => ({ id: `0000000000000000000000${id}`, restaurant_id: 'r1', restaurant_name: 'Shop', status: 'preparing', order_type: 'delivery', order_source: 'online', items: [{ name: 'Wings', quantity: 1, price: 5 }], total: 5, subtotal: 5, payment_method: 'card', payment_status: 'payment_confirmed', delivery_address: `${id} High St`, driver_id: null, created_date: new Date().toISOString(), ...over });
const drivers = [{ id: 'd1', full_name: 'Sam Driver', phone: '07700900111', email: 's@x.com', vehicle_type: 'car', is_available: true, on_shift: true, rating: 5, payment_config: { r1: { hourly_rate: 0, per_mile_rate: 0, per_delivery_fee: 2 } } }];
beforeAll(installConsole);
beforeEach(() => { fx.calls.length = 0; fx.user = { id: 'u', role: 'user', email: 'm@x' }; fx.data = { Restaurant: [makeRestaurant()], Order: [] }; fx.fn = { manageDrivers: (a) => ({ success: true, drivers, driver: drivers[0], ...(a.action === 'list' ? {} : {}) }), assignOrderDriver: () => ({ success: true, driver_name: 'Sam Driver' }) }; vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('no network in this test'); }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); const bad = problems.splice(0).filter(p => !/QZTray/.test(p.msg)); expect(bad, JSON.stringify(bad)).toEqual([]); });
const show = async (node, restaurant = fx.data.Restaurant[0]) => { mount(<MemoryRouter>{node}</MemoryRouter>, { restaurant }); await flush(120, 4); };

describe('Live Orders', () => {
  const open = async (...orders) => { fx.data.Order = orders; const { default: C } = await import('@/components/restaurant/LiveOrders.jsx'); await show(<C restaurantId="r1" />); };
  it('says who is collecting an order, and can give it to someone else', async () => {
    await open(o('11', { driver_id: 'd1', driver_name: 'Sam' })); expect(shown()).toContain('Sam is collecting this'); fireEvent.click(button(/^Give to someone else$/)); await flush(60, 2);
    expect(fx.calls.find(c => c[1] === 'manageDrivers' && c[2].action === 'takeOffDriver')[2]).toMatchObject({ orderId: o('11').id, restaurantId: 'r1' });
  });
  it('says why food is coming back, and offers to send it again', async () => {
    await open(o('12', { status: 'out_for_delivery', delivery_problem: { reason: 'Nobody answers', note: 'Rang twice', driver_name: 'Sam Driver' } }));
    expect(shown()).toContain('Sam Driver could not deliver this and is bringing it back: Nobody answers. Rang twice'); expect(shown()).toContain('Send it out again with');
  });
  it('does not ask for the drivers when nothing needs one', async () => {
    await open(o('13', { order_type: 'collection' })); expect(fx.calls.filter(c => c[1] === 'manageDrivers').length).toBe(0); cleanup(); await open(o('14')); expect(fx.calls.filter(c => c[1] === 'manageDrivers').length).toBe(1);
  });
});
describe('food that comes back', () => {
  const open = async (over = {}, all = drivers) => { fx.fn.manageDrivers = () => ({ success: true, drivers: all }); fx.data.Order = [o('51', { order_number: 'P-051', status: 'out_for_delivery', delivery_problem: { reason: 'Nobody answers', driver_name: 'Sam Driver' }, payment_intent_id: 'pi_1', ...over })]; const { default: C } = await import('@/components/restaurant/LiveOrders.jsx'); await show(<C restaurantId="r1" />); };
  it('has no empty map, and can be cancelled with the real reason', async () => {
    await open(); expect(shown()).not.toContain('Live Driver Location'); expect(shown()).toContain('Coming back'); expect(shown()).not.toContain('On its way'); expect(shown()).toContain('P-051'); fireEvent.click(button(/^Cancel this order$/)); await flush(80, 2);
    expect(shown()).toContain('Cancel order #P-051'); expect(shown()).toContain('The refund goes back to the customer by itself'); expect(shown()).not.toContain('card machine'); expect(shown()).not.toContain('too busy');
    fireEvent.click([...document.querySelectorAll('[role=dialog] button')].find(b => /reject|cancel order|refund/i.test(b.textContent) && !/^Cancel$/.test(b.textContent.trim()))); await flush(80, 2);
    expect(fx.calls.find(c => c[1] === 'rejectOrderWithRefund')[2]).toMatchObject({ order_id: o('51').id, rejection_reason: 'We could not deliver your order: nobody answers' });
  });
  it('paid on the card machine: says to refund it there, before and after', async () => {
    await open({ order_source: 'pos', payment_intent_id: null, payment_status: 'paid_card', cash_amount: 0, card_amount: 5 }); fireEvent.click(button(/^Cancel this order$/)); await flush(80, 2);
    expect(shown()).toContain('This order is paid. Refund £5.00 on your card machine.'); expect(shown()).toContain('tell them yourself'); expect(shown()).not.toContain('by itself');
    fx.fn.rejectOrderWithRefund = () => ({ success: true, refunded: false, refund_on_card_machine: true }); fireEvent.click(button(/^\s*Cancel order\s*$/)); await flush(80, 2); expect(fx.calls.some(c => c[1] === 'rejectOrderWithRefund')).toBe(true);
  });
  it('an Uber Eats order is not refunded by the shop', async () => {
    await open({ order_source: 'third_party', payment_intent_id: null, payment_status: 'paid_card' }); fireEvent.click(button(/^Cancel this order$/)); await flush(80, 2); expect(shown()).toContain('Cancel order #P-051'); expect(shown()).not.toMatch(/card machine|by itself/);
  });
  it('says so when no driver is free', async () => { await open({}, [{ ...drivers[0], is_available: false }]); expect(shown()).toContain('No driver is free to take it out again'); });
});
describe('who gets a driver', () => {
  it('deliveries only: not a takeaway', async () => {
    fx.data.Order = [o('61', { order_type: 'takeaway', order_source: 'pos' }), o('62')]; const { default: C } = await import('@/components/restaurant/LiveOrders.jsx'); await show(<C restaurantId="r1" />);
    expect([...document.querySelectorAll('[role=combobox]')].filter(b => /Assign Driver/.test(b.textContent)).length).toBe(1);
  });
});
describe('a driver calls the shop', () => {
  const note = (over = {}) => ({ id: 'm1', order_id: o('71').id, order_label: 'P-071', restaurant_id: 'r1', driver_id: 'd1', driver_name: 'Sam', sender_type: 'driver', kind: 'message', message: 'The customer is not answering', is_read: false, created_date: new Date().toISOString(), ...over });
  const open = async (notes, onOpenOrder) => { fx.data.DriverMessage = notes; const { default: C } = await import('@/components/driver/DriverCalls.jsx'); await show(<C restaurantId="r1" onOpenOrder={onOpenOrder} />); };
  const asked = (action) => fx.calls.filter(c => c[1] === 'manageDrivers' && c[2].action === action).map(c => c[2]);
  it('is quiet when nobody asks, and runs nothing on the server', async () => { await open([]); expect(document.querySelector('[role=alert]')).toBeFalsy(); expect(fx.calls.filter(c => c[0] === 'invoke').length).toBe(0); });
  it('shows who, about what, and sends the answer in one tap', async () => {
    await open([note()]); expect(shown()).toContain('Sam asks about P-071'); expect(shown()).toContain('The customer is not answering');
    fireEvent.click(button(/^Answer$/)); await flush(30, 1); fx.data.DriverMessage = []; fireEvent.click(button(/^Leave it at the door$/)); await flush(80, 2);
    expect(asked('sendMessage')[0]).toMatchObject({ restaurantId: 'r1', driverId: 'd1', orderId: o('71').id, message: 'Leave it at the door' }); expect(document.querySelector('[role=alert]')).toBeFalsy();
  });
  it('goes away on Seen, even before the list is read again, and shows the next one', async () => {
    await open([note(), note({ id: 'm0', order_id: 'zz', order_label: 'P-072', message: 'I am outside the shop', created_date: new Date(Date.now() - 60000).toISOString() })]); expect(shown()).toContain('(+1 more)');
    fireEvent.click(button(/^Seen$/)); await flush(80, 2); expect(asked('readMessages')[0].orderId).toBe(o('71').id); expect(shown()).toContain('I am outside the shop'); expect(shown()).not.toContain('P-071');
  });
  it('food coming back: opens the order, no answer to send', async () => {
    const seen = []; await open([note({ kind: 'not_delivered', message: 'Could not deliver: Nobody answers. The food is coming back.' })], (id) => seen.push(id)); expect(shown()).toContain('Sam is bringing P-071 back'); expect(button(/^Answer$/)).toBeFalsy();
    fireEvent.click(button(/^See the order$/)); await flush(60, 2); expect(seen).toEqual([o('71').id]); expect(asked('readMessages').length).toBe(1);
  });
  it('leaves old questions alone', async () => { await open([note({ created_date: new Date(Date.now() - 5 * 3600e3).toISOString() })]); expect(document.querySelector('[role=alert]')).toBeFalsy(); });
  it('stays up when the server did not get it', async () => { await open([note()]); fx.fn.manageDrivers = () => ({ success: false, error: 'No' }); fireEvent.click(button(/^Seen$/)); await flush(60, 2); expect(shown()).toContain('Sam asks about P-071'); });
});
describe('the driver screens', () => {
  it('Driver Tracking and Batching list deliveries only', async () => {
    fx.data.Order = [o('21'), o('22', { order_type: 'dine_in', delivery_address: 'TABLE 5' }), o('23', { driver_id: 'd1', driver_name: 'Sam' }), o('24', { status: 'out_for_delivery', driver_id: 'd1', delivery_problem: { reason: 'Wrong address' } })];
    const { default: T } = await import('@/components/restaurant/DriverTracking.jsx'); await show(<T restaurantId="r1" />); expect(shown()).toContain('21 High St'); expect(shown()).not.toContain('TABLE 5'); expect(shown()).toContain('Sam is collecting it'); expect(shown()).toContain('Not delivered: Wrong address');
    fx.data.DriverMessage = [{ id: 'm1', order_id: o('24').id, restaurant_id: 'r1', driver_id: 'd1', sender_type: 'driver', message: 'At the door', is_read: false, created_date: new Date().toISOString() }]; cleanup(); await show(<T restaurantId="r1" />); fireEvent.click(button(/New message/)); await flush(80, 2);
    expect(shown()).toContain('At the door'); expect(fx.calls.some(c => c[1] === 'manageDrivers' && c[2].action === 'messages')).toBe(false); expect(fx.calls.find(c => c[1] === 'manageDrivers' && c[2].action === 'readMessages')[2].orderId).toBe(o('24').id);
    const box = document.querySelector('[role=dialog] textarea'); fireEvent.change(box, { target: { value: 'OK' } }); fireEvent.keyDown(box, { key: 'Enter' }); await flush(60, 2); expect(fx.calls.find(c => c[1] === 'manageDrivers' && c[2].action === 'sendMessage')[2].message).toBe('OK');
    cleanup(); const { default: B } = await import('@/components/restaurant/OrderBatching.jsx'); await show(<B restaurantId="r1" />); expect(shown()).toContain('21 High St'); expect(shown()).not.toContain('TABLE 5');
  });
  it('a pay rate of 0 stays 0 when the driver is edited', async () => {
    const { default: M } = await import('@/components/restaurant/DriverManagement.jsx'); await show(<M restaurantId="r1" />); expect(shown()).toContain('Free'); fireEvent.click(button(/^\s*Edit/)); await flush(60, 2);
    fireEvent.click(button(/^Update Driver$/)); await flush(80, 2); expect(fx.calls.find(c => c[1] === 'manageDrivers' && c[2].action === 'updateDriver')[2].data).toMatchObject({ hourly_rate: 0, per_mile_rate: 0, per_delivery_fee: 2, is_available: true });
  });
  it('past orders show how it was delivered, with the photo', async () => {
    fx.data.Order = [o('31', { status: 'delivered', driver_id: 'd1', driver_name: 'Sam', delivered_how: 'left', delivery_note: 'In the porch', actual_delivery_time: new Date().toISOString(), proof_of_delivery: 'https://f.test/p.jpg' })];
    const { default: P } = await import('@/components/restaurant/PastOrders.jsx'); await show(<P restaurantId="r1" />); expect(shown()).toContain('Sam, left there (in the porch)'); expect(document.querySelector('a[href="https://f.test/p.jpg"]')).toBeTruthy();
  });
});
describe('the customer', () => {
  const track = async (driver) => { fx.fn.getOrderDriver = () => ({ success: true, driver }); const { default: L } = await import('@/components/tracking/LiveDriverTracking.jsx'); await show(<L order={o('41', { status: 'out_for_delivery', driver_id: 'd1', delivery_coordinates: { lat: 51.5, lng: 0.1 } })} country="GB" />); };
  it('sees about how long, in miles, without any outside service', async () => {
    await track({ full_name: 'Sam', vehicle_type: 'car', rating: 5, current_location: { lat: 51.53, lng: 0.1 } }); expect(shown()).toMatch(/Arriving inabout 10 mins/); expect(shown()).toMatch(/2\.7 miles/); expect(shown()).not.toMatch(/traffic/i); expect(globalThis.fetch).not.toHaveBeenCalled(); expect(document.querySelector('[data-map]')).toBeTruthy();
  });
  it('is not shown a map when the driver\'s place is not known', async () => { await track({ full_name: 'Sam', vehicle_type: 'car', current_location: null }); expect(shown()).toContain('Sam is on the way'); expect(document.querySelector('[data-map]')).toBeFalsy(); });
});
