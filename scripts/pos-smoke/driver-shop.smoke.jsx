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
describe('the driver screens', () => {
  it('Driver Tracking and Batching list deliveries only', async () => {
    fx.data.Order = [o('21'), o('22', { order_type: 'dine_in', delivery_address: 'TABLE 5' }), o('23', { driver_id: 'd1', driver_name: 'Sam' }), o('24', { status: 'out_for_delivery', driver_id: 'd1', delivery_problem: { reason: 'Wrong address' } })];
    const { default: T } = await import('@/components/restaurant/DriverTracking.jsx'); await show(<T restaurantId="r1" />); expect(shown()).toContain('21 High St'); expect(shown()).not.toContain('TABLE 5'); expect(shown()).toContain('Sam is collecting it'); expect(shown()).toContain('Not delivered: Wrong address');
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
