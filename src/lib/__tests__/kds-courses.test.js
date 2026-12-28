import { describe, it, expect } from 'vitest';
import { kitchenAction, kitchenStage, isServedLine, allDaySummary } from '../kds-board.js';
import { normaliseStations, stationAction, isOnStationBoard, involvedStations } from '../kds-stations.js';
import { fireCourse } from '../pos-course-logic.js';

const at = (m) => new Date(Date.UTC(2026, 11, 28, 12, m));
const line = (name, course, extra = {}) => ({ name, course, quantity: 1, price: 5, ...extra });
const fresh = () => ({ id: 'o', order_source: 'pos', order_type: 'dine_in', table_id: 't1', status: 'confirmed', payment_status: 'pending_payment', items: [line('Samosa', 'starters', { category: 'Cold' }), line('Lamb', 'mains', { category: 'Hot' }), line('Kulfi', 'desserts', { category: 'Cold' })] });
const fire = (o, course, m) => ({ ...o, items: fireCourse(o.items, course, at(m)) });
const act = (o, action, m) => ({ ...o, ...kitchenAction(o, action, { now: at(m) }).update });
const served = (o) => o.items.filter(i => isServedLine(o, i)).map(i => i.name);

describe('firing the next course', () => {
    const starters = fire(fresh(), 'starters', 0);
    it('nothing is out while the first course is being made', () => { expect(served(starters)).toEqual([]); expect(served(act(starters, 'start', 1))).toEqual([]); });
    it('REGRESSION: starters already sent are marked so when the mains come through', () => {
        const mains = fire(act(act(act(starters, 'start', 1), 'ready', 5), 'bump', 8), 'mains', 20);
        expect(kitchenStage(mains)).toBe('new'); expect(served(mains)).toEqual(['Samosa']); expect(allDaySummary([mains])).toEqual([{ name: 'Lamb', qty: 1 }]);
    });
    it('and they stay marked while the mains are cooked, sent, and the desserts follow', () => {
        let o = fire(act(act(starters, 'ready', 5), 'bump', 8), 'mains', 20); o = act(o, 'start', 21); expect(served(o)).toEqual(['Samosa']); o = act(o, 'ready', 30); expect(served(o)).toEqual(['Samosa']); o = act(o, 'bump', 32);
        o = fire(o, 'desserts', 45); expect(served(o)).toEqual(['Samosa', 'Lamb']); expect(allDaySummary([o])).toEqual([{ name: 'Kulfi', qty: 1 }]);
        expect(served(act(o, 'recall', 46))).toEqual(['Samosa', 'Lamb']);
    });
    it('starters still cooking when the mains are fired are NOT marked: they have to be made', () => {
        const mains = fire(act(starters, 'start', 1), 'mains', 4); expect(served(mains)).toEqual([]); expect(allDaySummary([mains]).map(x => x.name).sort()).toEqual(['Lamb', 'Samosa']);
    });
    it('an order with no courses is untouched', () => { const o = { ...fresh(), items: [line('Tea'), line('Cake')] }; expect(served(act(o, 'bump', 3))).toEqual([]); });
});

describe('with a screen per station', () => {
    const stations = normaliseStations([{ name: 'Cold', categories: ['Cold'] }, { name: 'Hot', categories: ['Hot'] }]); const sAct = (o, id, action, m) => ({ ...o, ...stationAction(o, id, action, stations, null, { now: at(m) }).update });
    it('the starters station is not sent the ticket again for the mains', () => {
        let o = fire(fresh(), 'starters', 0); o = sAct(sAct(sAct(o, 'cold', 'start', 1), 'cold', 'ready', 5), 'cold', 'bump', 8); o = fire(o, 'mains', 20);
        expect(involvedStations(o, stations, null)).toEqual(['hot']); expect(isOnStationBoard(o, 'cold', stations, null)).toBe(false); expect(isOnStationBoard(o, 'hot', stations, null)).toBe(true);
        o = sAct(sAct(o, 'hot', 'ready', 25), 'hot', 'bump', 27); expect(o.kitchen.stage).toBe('bumped'); o = fire(o, 'desserts', 40); expect(involvedStations(o, stations, null)).toEqual(['cold']); expect(isOnStationBoard(o, 'cold', stations, null)).toBe(true);
    });
});
