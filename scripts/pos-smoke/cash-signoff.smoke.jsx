import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent } from '@testing-library/react';
import { fx } from './mockbase44.js';
import { makeRestaurant, makeData, staff, restaurantData } from './fixtures.js';
import { problems, setCase, installConsole, mount, flush, cleanup } from './harness.jsx';
vi.mock('@/api/base44Client', async () => { const m = await import('./mockbase44.js'); return { base44: m.base44, default: m.base44 }; });
const toasts = []; vi.mock('sonner', () => { const t = (kind) => (text) => { toasts.push({ kind, text: String(text) }); }; const toast = Object.assign(t('plain'), Object.fromEntries(['success', 'error', 'warning', 'info', 'message'].map(k => [k, t(k)]))); return { toast, Toaster: () => null }; });

const shown = () => document.body.textContent.replace(/\s+/g, ' ');
const button = (re) => [...document.querySelectorAll('button')].filter(b => re.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()) && !b.disabled).pop();
const tap = async (re, ms = 60) => { const b = button(re); expect(b, `button ${re} in: ${shown().slice(0, 500)}`).toBeTruthy(); fireEvent.click(b); await flush(ms, 2); };
const sent = (name) => fx.calls.filter(c => c[0] === 'invoke' && c[1] === name).map(c => c[2]);
const refusal = (error, status = 403) => Object.assign(new Error(`Request failed with status code ${status}`), { status, data: { error } });
const by = (role) => staff.find(s => s.role === role);
const openTill = { id: 'c1', status: 'open', terminal: 1, opened_at: new Date().toISOString(), opened_by_name: 'Alice', opening_float: 100, movements: [] };
const closed = { ...openTill, status: 'closed', needs_sign_off: true, variance: -20, counted_cash: 80, expected_cash: 100, cash_sales: 0, paid_in: 0, paid_out: 0 };
let answer;
const mountDrawer = async (role, v2, status) => {
  fx.data = makeData(); fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'user', email: 'o@x' }; const restaurant = makeRestaurant(); fx.data.Restaurant = [restaurant];
  answer = { status: () => status, close: () => ({ session: closed, needs_sign_off: true }), sign_off: (a) => { if (!a.override && role !== 'manager') throw refusal('A manager must sign off this variance.'); return { session: { ...closed, needs_sign_off: false, signed_off_by_name: 'Mo Manager' } }; } };
  fx.fn = { restaurantData: restaurantData(fx), posCashSession: (a) => answer[a.action](a), posAuthorizeAction: (a) => { if (a.pin !== '1111') throw refusal('Incorrect staff number or PIN', 401); return { authorized: true, override: 'signed-token', approver: { id: 's4', name: 'Mo Manager' } }; } };
  const { default: D } = await import('@/components/pos/POSCashDrawer.jsx'); mount(<D restaurantId="r1" terminal={1} posTheme="dark" />, { restaurant, v2, staff: by(role) }); await flush(150, 3);
};
const digits = async (n) => { for (const d of n) await tap(new RegExp(`^${d}$`), 10); };
beforeAll(() => installConsole());
beforeEach(() => { problems.length = 0; });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); expect(problems.filter(p => p.kind !== 'console.error')).toEqual([]); });

for (const v2 of [true, false]) describe(`${v2 ? 'new' : 'classic'} design`, () => {
  it("REGRESSION: a short drawer can be signed off by a manager on the cashier's screen", async () => {
    setCase('override'); await mountDrawer('cashier', v2, { session: openTill, awaiting_sign_off: [] }); await tap(/^Close till$/); await tap(/^Submit count$/, 120); expect(shown()).toContain('£20.00');
    fireEvent.change(document.querySelector('textarea'), { target: { value: 'wrong change' } }); await flush(20, 1); await tap(/^Manager sign-off$/, 100);
    await digits('104'); await tap(/^Next$/); await digits('1111'); await flush(200, 2);
    expect(sent('posAuthorizeAction')[0]).toMatchObject({ permission: 'eod.run', staff_number: '104' }); expect(sent('posCashSession').filter(a => a.action === 'sign_off').at(-1)).toMatchObject({ action: 'sign_off', session_id: 'c1', note: 'wrong change', override: 'signed-token' }); expect(shown()).toContain('Signed off by Mo Manager');
  }, 30000);
  it('a wrong PIN says so, instead of "Could not check that"', async () => {
    setCase('wrong pin'); await mountDrawer('cashier', v2, { session: openTill }); await tap(/^Close till$/); await tap(/^Submit count$/, 120); fireEvent.change(document.querySelector('textarea'), { target: { value: 'x' } }); await flush(20, 1); await tap(/^Manager sign-off$/, 100);
    await digits('104'); await tap(/^Next$/); await digits('2222'); await flush(200, 2); expect(shown()).toContain('Incorrect staff number or PIN'); expect(sent('posCashSession').filter(a => a.action === 'sign_off')).toEqual([]);
  }, 30000);
  it("the cashier's own number is refused, and the pad asks for another number, not the same person's PIN again", async () => {
    setCase('own number'); await mountDrawer('cashier', v2, { session: openTill }); const yes = fx.fn.posAuthorizeAction; fx.fn.posAuthorizeAction = (a) => { if (a.staff_number !== '104') throw refusal('Alice Cashier is not permitted to authorise this either.', 403); return yes(a); };
    await tap(/^Close till$/); await tap(/^Submit count$/, 120); fireEvent.change(document.querySelector('textarea'), { target: { value: 'x' } }); await flush(20, 1); await tap(/^Manager sign-off$/, 100);
    await digits('101'); await tap(/^Next$/); await digits('1111'); await flush(200, 2); expect(shown()).toContain('not permitted to authorise this either');
    await digits('105'); await tap(/^Next$/); fireEvent.click(document.querySelector('[aria-label="Delete last digit"]')); await flush(20, 1);   // a mistyped number can be gone back to
    fireEvent.click(document.querySelector('[aria-label="Delete last digit"]')); await flush(20, 1); await digits('4'); await tap(/^Next$/); await digits('1111'); await flush(200, 2); expect(shown()).toContain('Signed off by Mo Manager');
  }, 30000);
  it('a manager signing in later sees what is waiting, and can sign it', async () => {
    setCase('later'); await mountDrawer('manager', v2, { session: null, awaiting_sign_off: [{ id: 'c1', terminal: 1, closed_at: new Date().toISOString(), closed_by_name: 'Alice', own: false, counted_cash: 80, expected_cash: 100, variance: -20 }] });
    expect(shown()).toMatch(/Till 1 .*£20\.00 short/); expect(shown()).toContain('Alice'); expect(shown()).toContain('Open till 1');
    await tap(/^Sign off$/, 100); fireEvent.change(document.querySelector('textarea'), { target: { value: 'counted again' } }); await flush(20, 1); await tap(/^Sign off$/, 150);
    expect(sent('posCashSession').filter(a => a.action === 'sign_off').at(-1)).toMatchObject({ action: 'sign_off', session_id: 'c1', note: 'counted again' }); expect(sent('posAuthorizeAction')).toEqual([]);
  }, 30000);
  it('a refusal shows the reason the server gave, not a status code', async () => {
    setCase('reason'); await mountDrawer('cashier', v2, { session: null }); answer.open = () => { throw refusal('Till 1 already has an open cash session. Close it first.', 409); };
    await tap(/^Open till with/, 120); expect(toasts.at(-1)).toMatchObject({ kind: 'error', text: 'Till 1 already has an open cash session. Close it first.' });
  }, 30000);
});

// ── Staff numbers and PINs (28 Dec 2026) ─────────────────────────────────────
for (const v2 of [true, false]) describe(`staff, ${v2 ? 'new' : 'classic'} design`, () => {
  const base = () => { fx.data = makeData(); fx.calls.length = 0; toasts.length = 0; fx.user = { id: 'u1', role: 'user', email: 'o@x' }; const restaurant = makeRestaurant(); fx.data.Restaurant = [restaurant]; fx.data.StaffMember = [{ ...by('cashier'), staff_number: '101' }, { ...by('manager'), staff_number: '104' }]; fx.fn = { restaurantData: restaurantData(fx) }; return restaurant; };
  const manage = async () => { const restaurant = base(); const { default: M } = await import('@/components/pos/POSStaffManager.jsx'); mount(<M restaurantId="r1" posTheme="dark" canManage />, { restaurant, v2, staff: by('manager') }); await flush(150, 2); await tap(/^Add$/, 80); };
  const field = (re) => [...document.querySelectorAll('[role="dialog"] input')].find(i => re.test(i.closest('div').textContent) || re.test(i.getAttribute('aria-label') || ''));
  it('a new person gets the next free number to start with, and only digits go in', async () => {
    setCase('number'); await manage(); const n = field(/Staff number/i); expect(n.value).toBe('105'); fireEvent.change(n, { target: { value: 'S1x06' } }); expect(field(/Staff number/i).value).toBe('106');
  }, 30000);
  it('a manager is not saved without a PIN, and the form says so', async () => {
    setCase('manager pin'); await manage(); fireEvent.change(field(/Full name/i), { target: { value: 'Moe' } }); fireEvent.change(document.querySelector('[role="dialog"] select'), { target: { value: 'manager' } }); await flush(30, 1);
    expect(shown()).toMatch(/a manager needs one/i); await tap(/^Add Staff$/i, 80); expect(sent('restaurantData').filter(a => a.op === 'create')).toEqual([]); expect(toasts.at(-1).text).toMatch(/PIN/);
  }, 30000);
  it("the server's no is final: a PIN that was changed, or a lock-out, is not got round with the copy kept for outages", async () => {
    setCase('old pin'); const restaurant = base(); const inn = vi.fn(); const s = { ...by('cashier'), staff_number: '101', has_pin: true, is_active: true, restaurant_id: 'r1' }; const d = await import('@/components/pos/POSOfflineDB');
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${s.id}:1111:r1`)); await d.cacheStaffPin(s.id, 'r1', [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''), s);
    const { default: L } = await import('@/components/pos/POSStaffLogin.jsx'); fx.fn.posVerifyStaffPin = () => { throw refusal('Too many incorrect attempts. Try again in 12 minutes.', 429); };
    mount(<L staffList={[s]} restaurant={restaurant} isDark onLogin={inn} />, { restaurant, v2 }); await flush(60, 1); await digits('101'); await tap(/^Next$/, 60); await digits('1111'); await flush(200, 2); expect(inn).not.toHaveBeenCalled(); expect(shown()).toContain('Too many incorrect attempts');
    fx.fn.posVerifyStaffPin = () => { throw new TypeError('Failed to fetch'); }; cleanup(); mount(<L staffList={[s]} restaurant={restaurant} isDark onLogin={inn} />, { restaurant, v2 }); await flush(60, 1); await digits('101'); await tap(/^Next$/, 60); await digits('1111'); await flush(200, 2); expect(inn).toHaveBeenCalledTimes(1);   // a real outage still lets them in
  }, 30000);
  it('signing in: someone with no PIN is not asked for one', async () => {
    setCase('no pin'); const restaurant = base(); const inn = vi.fn(); const list = [{ ...by('waiter'), id: 's9', staff_number: '109', has_pin: false, is_active: true, restaurant_id: 'r1' }, { ...by('cashier'), staff_number: '101', has_pin: true, is_active: true }];
    fx.fn.posVerifyStaffPin = (a) => (a.staff_id === 's9' && !a.pin ? { valid: true, staff: list[0], session: 'x' } : (() => { throw refusal('PIN required', 400); })());
    const { default: L } = await import('@/components/pos/POSStaffLogin.jsx'); mount(<L staffList={list} restaurant={restaurant} isDark onLogin={inn} />, { restaurant, v2 }); await flush(60, 1);
    await digits('109'); await tap(/^Next$/, 120); expect(inn).toHaveBeenCalledTimes(1); cleanup();
    mount(<L staffList={list} restaurant={restaurant} isDark onLogin={inn} />, { restaurant, v2 }); await flush(60, 1); await digits('101'); await tap(/^Next$/, 80); expect(shown()).toContain('PIN'); expect(inn).toHaveBeenCalledTimes(1);
  }, 30000);
});
