import { describe, it, expect } from 'vitest';
import { readTillOption, writeTillOption, TILL_OPTION_EVENT } from '../tillOptions.js';
import { shouldPublish } from '../customerDisplayState.js';
import { signInNotice, clockLabel } from '../staffClock.js';

function memoryStorage(init = {}) {
    const m = new Map(Object.entries(init));
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

describe('options for this till only', () => {
    it('are off until someone turns them on, each on its own', () => {
        const st = memoryStorage();
        expect(readTillOption('flipLayout', st)).toBe(false);
        writeTillOption('flipLayout', true, st, null);
        expect(readTillOption('flipLayout', st)).toBe(true);
        expect(readTillOption('backToCategories', st)).toBe(false);
        writeTillOption('flipLayout', false, st, null);
        expect(readTillOption('flipLayout', st)).toBe(false);
    });
    it('tell the open sales screen straight away', () => {
        const events = [];
        writeTillOption('backToCategories', true, memoryStorage(), { dispatchEvent: e => events.push(e.type) });
        expect(events).toEqual([TILL_OPTION_EVENT]);
    });
    it('blocked storage means off, never a crash', () => {
        const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
        expect(readTillOption('flipLayout', broken)).toBe(false);
        expect(writeTillOption('flipLayout', true, broken, null)).toBe(false);
    });
});

describe('the customer screen keeps the change up', () => {
    const paid = { status: 'paid', change: 3.5, ts: 1000 };
    it('clearing the till for the next sale does not wipe it for five seconds', () => {
        expect(shouldPublish({ status: 'idle' }, paid, 1000 + 4900)).toBe(false);
        expect(shouldPublish({ status: 'idle' }, paid, 1000 + 5000)).toBe(true);
    });
    it('the next order shows at once', () => {
        expect(shouldPublish({ status: 'order' }, paid, 1100)).toBe(true);
    });
    it('anything else on the screen can be cleared', () => {
        expect(shouldPublish({ status: 'idle' }, { status: 'order', ts: 1000 }, 1001)).toBe(true);
        expect(shouldPublish({ status: 'idle' }, null, 1001)).toBe(true);
    });
});

describe('what the till says after signing in', () => {
    const at = (h, m = 0) => new Date(2026, 11, 27, h, m).toISOString();
    it('a new shift: says so, with the time', () => {
        expect(signInNotice({ entry: { clock_in: at(17, 2) } }, 'Kabil Kumar')).toMatchObject({ tone: 'success', text: 'Kabil clocked in at 17:02' });
    });
    it('the same shift: says nothing', () => {
        expect(signInNotice({ entry: { clock_in: at(17, 2) }, already: true }, 'Kabil')).toBe(null);
    });
    it('just finished: offers a new shift instead of starting one', () => {
        const n = signInNotice({ entry: null, clocked_out_at: at(22, 4) }, 'Kabil');
        expect(n.text).toContain('clocked out at 22:04'); expect(n.offerClockIn).toBe(true);
    });
    it('a shift nobody finished: named, so a manager can fix it', () => {
        const n = signInNotice({ entry: { clock_in: at(17, 2) }, forgotten: { clock_in: new Date(2026, 11, 26, 16, 58).toISOString() } }, 'Kabil');
        expect(n.tone).toBe('warning'); expect(n.text).toContain('Sat 26 Dec'); expect(n.text).toContain('manager');
    });
});

describe('the clock in words', () => {
    const now = new Date('2026-12-27T20:12:00Z');
    it('says where someone stands', () => {
        expect(clockLabel(undefined, now)).toEqual({ state: 'unknown', text: 'Clock not checked' });
        expect(clockLabel(null, now)).toEqual({ state: 'out', text: 'Not clocked in' });
        expect(clockLabel({ clock_in: '2026-12-27T17:02:00Z' }, now)).toEqual({ state: 'in', text: 'Clocked in · 3h 10m' });
        expect(clockLabel({ clock_in: '2026-12-27T17:02:00Z', on_break_since: '2026-12-27T20:00:00Z' }, now)).toEqual({ state: 'break', text: 'On break · 0h 12m' });
    });
});
