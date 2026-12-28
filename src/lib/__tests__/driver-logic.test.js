import { describe, it, expect } from 'vitest';
import { agoText, daySummary, dayStart, directionsUrl, distanceText, earlierDays, estimateArrival, finishBlock, foodState, kmBetween, orderNumber, stopOrder, telUrl, toCollect, withUnsent, worthSending } from '../driver-logic.js';

const at = (n, e = 0) => ({ delivery_coordinates: { lat: 51.5 + n, lng: 0.1 + e } });
describe('money at the door', () => {
    it('cash not taken yet is collected; anything paid is not', () => {
        expect(toCollect({ payment_method: 'cash', payment_status: 'pending_payment', total: 12.5 })).toEqual({ kind: 'cash', amount: 12.5 });
        expect(toCollect({ payment_method: 'cash', total: 12.5 }).kind).toBe('cash');
        expect(toCollect({ payment_method: 'cash', payment_status: 'payment_confirmed', total: 12.5 }).kind).toBe('paid');
        expect(toCollect({ payment_method: 'card', payment_status: 'paid_card', total: 9 }).kind).toBe('paid');
        expect(toCollect({ payment_method: 'card', payment_status: 'pending_payment', total: 9 }).kind).toBe('ask');
    });
    it('can only finish with what is needed', () => {
        const paid = { kind: 'paid' }, cash = { kind: 'cash', amount: 5 };
        expect(finishBlock({ how: '', money: paid })).toBe('how');
        expect(finishBlock({ how: 'handed', money: paid })).toBe('');
        expect(finishBlock({ how: 'left', money: paid })).toBe('photo');
        expect(finishBlock({ how: 'left', money: paid, photo: 'x' })).toBe('');
        expect(finishBlock({ how: 'handed', money: cash })).toBe('cash');
        expect(finishBlock({ how: 'handed', money: cash, cashTaken: true })).toBe('');
        expect(finishBlock({ how: 'left', money: cash, photo: 'x', cashTaken: true })).toBe('cash-needs-person');
    });
});
describe('the stops', () => {
    const shop = { lat: 51.5, lng: 0.1 };
    const orders = [{ id: 'far', ...at(0.05) }, { id: 'near', ...at(0.01) }, { id: 'none' }, { id: 'mid', ...at(0.03) }];
    it('nearest first, then on from there, unknown places last', () => expect(stopOrder(orders, shop).map(o => o.id)).toEqual(['near', 'mid', 'far', 'none']));
    it('keeps its order as stops are finished', () => expect(stopOrder(orders.filter(o => o.id !== 'near'), shop).map(o => o.id)).toEqual(['mid', 'far', 'none']));
    it('works with no places at all, oldest first', () => expect(stopOrder([{ id: 'b', created_date: '2' }, { id: 'a', created_date: '1' }], { lat: NaN, lng: NaN }).map(o => o.id)).toEqual(['a', 'b']));
    it('goes to the address, not the middle of the postcode', () => {
        expect(new URL(directionsUrl([{ delivery_address: '12, High St,  RM18 8AB', ...at(1) }])).searchParams.get('destination')).toBe('12, High St, RM18 8AB');
        expect(new URL(directionsUrl([{ delivery_address: '', ...at(0) }])).searchParams.get('destination')).toBe('51.5,0.1');
        expect(directionsUrl([{}])).toBe(null);
        const u = new URL(directionsUrl(['1 First Rd', '2 Second Rd', '3 Third Rd'].map(delivery_address => ({ delivery_address })))).searchParams;
        expect([u.get('waypoints'), u.get('destination')]).toEqual(['1 First Rd|2 Second Rd', '3 Third Rd']);
    });
    it('what is waiting to be sent counts as done', () => {
        const jobs = [{ id: '1', status: 'preparing' }, { id: '2', status: 'out_for_delivery' }, { id: '3', status: 'out_for_delivery' }];
        const sent = [{ action: 'pickUp', orderIds: ['1'] }, { action: 'completeDelivery', orderIds: ['2'] }, { action: 'couldNotDeliver', orderIds: ['3'] }];
        expect(withUnsent(jobs, sent)).toEqual([{ id: '1', status: 'out_for_delivery' }]); expect(withUnsent(jobs, [])).toEqual(jobs);
    });
});
describe('the day', () => {
    const now = new Date(2026, 11, 28, 1, 30);           // half past one at night
    const o = (h, extra) => ({ actual_delivery_time: new Date(2026, 11, 27, h).toISOString(), restaurant_id: 'r1', total: 10, payment_method: 'card', ...extra });
    it('runs until four in the morning', () => expect(dayStart(now)).toEqual(new Date(2026, 11, 27, 4)));
    it('counts deliveries, cash and pay', () => expect(daySummary([o(19, { payment_method: 'cash' }), o(25), o(3)], { payment_config: { r1: { per_delivery_fee: 2.5 } } }, now)).toMatchObject({ count: 2, cash: 10, cashCount: 1, pay: 5 }));
    it('never makes pay up', () => expect(daySummary([o(19, { delivery_fee: 3 })], { payment_config: {} }, now).pay).toBe(0));
    it('lists earlier days', () => expect(earlierDays([o(3), o(2), o(19)], now).map(d => d.count)).toEqual([2]));
});
describe('small things', () => {
    it('the number on the bag', () => { expect(orderNumber({ order_number: 'P-012' })).toBe('P-012'); expect(orderNumber({ id: '69c58c613e579a4e02ff270d' })).toBe('#FF270D'); });
    it('distances in the shop\'s unit', () => { expect(distanceText(3.2, 'GB')).toBe('2.0 miles'); expect(distanceText(1.6, 'GB')).toBe('1.0 mile'); expect(distanceText(0.1, 'GB')).toBe('very close'); expect(distanceText(3.24, 'LK')).toBe('3.2 km'); expect(distanceText(0.42, 'LK')).toBe('400 m'); expect(distanceText(null)).toBe(''); });
    it('the food', () => { expect(foodState({ status: 'preparing', kitchen: { stage: 'ready' } })).toBe('ready'); expect(foodState({ status: 'preparing', kitchen: { stage: 'started' } })).toBe('cooking'); expect(foodState({ status: 'preparing' })).toBe('cooking'); expect(foodState({ status: 'preparing', kitchen: null })).toBe('cooking'); });
    it('phone links', () => { expect(telUrl('+44 (0)7700 900-123')).toBe('tel:+4407700900123'); expect(telUrl('')).toBe(null); });
    it('how long ago', () => { const t = Date.now(); expect(agoText(t - 5000, t)).toBe('just now'); expect(agoText(t - 12 * 60000, t)).toBe('12 min ago'); expect(agoText(t - 75 * 60000, t)).toBe('1 h 15 min ago'); });
});
describe('location', () => {
    const p = { lat: 51.5, lng: 0.1 }, moved = { lat: 51.501, lng: 0.1 }, t = 1e12;
    it('on the road: every 20 seconds, only when moving', () => {
        expect(worthSending(p, null, true, t)).toBe(true); expect(worthSending(moved, { ...p, at: t - 10000 }, true, t)).toBe(false); expect(worthSending(moved, { ...p, at: t - 21000 }, true, t)).toBe(true);
        expect(worthSending(p, { ...p, at: t - 60000 }, true, t)).toBe(false); expect(worthSending(p, { ...p, at: t - 121000 }, true, t)).toBe(true);      // still here: it must not look old
    });
    it('with nothing in the bag: rarely', () => { expect(worthSending(moved, { ...p, at: t - 60000 }, false, t)).toBe(false); expect(worthSending(p, { ...p, at: t - 3600e3 }, false, t)).toBe(false); });
    it('about how long, by vehicle, and nothing when unknown', () => {
        const to = { lat: 51.53, lng: 0.1 }; expect(Math.round(kmBetween(p, to) * 10)).toBe(33);
        expect(estimateArrival(p, to, 'bike').eta).toBeGreaterThan(estimateArrival(p, to, 'car').eta); expect(estimateArrival(undefined, to)).toEqual({ eta: null, distance: null }); expect(estimateArrival(p, p, 'car').eta).toBe(1);
    });
});
