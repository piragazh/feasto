#!/usr/bin/env node
/**
 * check-cash-session.mjs - opening, closing and signing off a cash drawer,
 * through the REAL posCashSession and posAuthorizeAction functions against an
 * in-memory database.
 *
 * A shortage needs a different manager to sign it off. That manager could not:
 * signing in as them lost the count from the screen, and nothing ever showed it
 * again (28 Dec 2026).
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto, createHmac } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.crypto ||= webcrypto;
const SECRET = 'test-secret';
const handlers = {};
let loading;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? SECRET : undefined) }, serve: (h) => { handlers[loading] = h; } };
for (const fn of ['posCashSession', 'posAuthorizeAction']) {
    loading = fn;
    const out = path.join(os.tmpdir(), `${fn}-${process.pid}.mjs`);
    await build({
        entryPoints: [path.join(root, `base44/functions/${fn}/entry.ts`)], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
        plugins: [{ name: 'fake', setup(b) {
            b.onResolve({ filter: /^npm:/ }, () => ({ path: 'sdk', namespace: 'fake' }));
            b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client; export default class {}' }));
        } }],
    });
    await import(pathToFileURL(out).href);
    fs.rmSync(out, { force: true });
}
const results = [];
const ck = (name, ok, extra = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${name}${ok ? '' : `  ${extra}`}`); };
let db;
const fits = (v, q) => (q && typeof q === 'object' ? Object.entries(q).every(([op, x]) => (op === '$in' ? x.includes(v) : true)) : (v ?? null) === (q ?? null));
const table = (name) => ({
    filter: async (q = {}, sort, limit) => structuredClone((db[name] ||= []).filter((r) => Object.entries(q).every(([k, v]) => fits(r[k], v))).slice(0, limit || 5000)),
    create: async (d) => { const r = JSON.parse(JSON.stringify({ id: `${name}${(db[name] ||= []).length + 1}`, created_date: new Date().toISOString(), ...d })); db[name].push(r); return structuredClone(r); },
    update: async (id, d) => { const r = db[name].find((x) => x.id === id); Object.assign(r, structuredClone(d)); return structuredClone(r); },
});
const STAFF = [{ id: 'cash', full_name: 'Alice', role: 'cashier', staff_number: '101' }, { id: 'mo', full_name: 'Mo', role: 'manager', staff_number: '104' }, { id: 'sue', full_name: 'Sue', role: 'manager', staff_number: '105' }];
const session = (id) => { const s = STAFF.find(x => x.id === id); const body = Buffer.from(JSON.stringify({ staff_id: s.id, staff_name: s.full_name, role: s.role, restaurant_id: 'r', exp: new Date(Date.now() + 3600e3).toISOString() })).toString('base64'); return `${body}.${createHmac('sha256', SECRET).update(body).digest('hex')}`; };
const run = async (fn, body) => { const r = await handlers[fn](new Request('http://x', { method: 'POST', body: JSON.stringify({ restaurant_id: 'r', ...body }) })); return { http: r.status, ...(await r.json()) }; };
const drawer = (action, staff, extra = {}) => run('posCashSession', { action, terminal: 1, ...(staff ? { staff_session: session(staff) } : {}), ...extra });
const override = async (no, permission = 'eod.run') => (await run('posAuthorizeAction', { permission, staff_number: no, pin: '1111', acting_staff_id: 'cash', acting_staff_name: 'Alice', acting_staff_role: 'cashier' })).override;
const reset = () => {
    db = { Restaurant: [{ id: 'r', name: 'Shop', country: 'GB' }], RestaurantManager: [{ user_email: 'till@x', is_active: true, restaurant_ids: ['r'] }], StaffMember: STAFF.map(s => ({ ...s, restaurant_id: 'r', pin: '1111', is_active: true })), CashSession: [], PosAuditLog: [], Order: [] };
    const entities = new Proxy({}, { get: (_, n) => table(n) });
    globalThis.__client = { auth: { me: async () => ({ email: 'till@x', full_name: 'Shop Owner', role: 'user' }) }, entities, asServiceRole: { entities } };
};
const short = async (who = 'cash') => { reset(); await drawer('open', who, { opening_float: 100 }); return (await drawer('close', who, { counted_cash: 80 })).session; };
const quiet = [console.warn, console.error]; if (!process.argv.includes('-v')) console.warn = console.error = () => {};

let s = await short(), r;
ck('£20 short needs a sign-off', s.needs_sign_off === true && s.variance === -20);
r = await drawer('sign_off', 'cash', { session_id: s.id, note: 'gave wrong change' });
ck('a cashier alone cannot give it', r.http === 403 && db.CashSession[0].needs_sign_off === true);
r = await drawer('sign_off', 'cash', { session_id: s.id, note: 'gave wrong change', override: await override('104') });
ck("REGRESSION GUARD: a manager can sign it off on the cashier's screen, with their own number and PIN", r.http === 200 && r.session.signed_off_by_name === 'Mo' && r.session.needs_sign_off === false, JSON.stringify(r));
ck('and it is logged as the manager, with the cashier who asked', db.PosAuditLog.some(a => a.action === 'cash.sign_off' && a.authorised_by_name === 'Mo' && a.staff_name === 'Alice'), JSON.stringify(db.PosAuditLog.at(-1)));

s = await short('mo'); r = await drawer('sign_off', 'mo', { session_id: s.id, note: 'x' });
ck('not on your own count', r.http === 403 && /different manager/.test(r.error));
r = await drawer('sign_off', 'mo', { session_id: s.id, note: 'x', override: await override('104') });
ck('nor by typing your own PIN again', r.http === 403 && /different manager/.test(r.error), JSON.stringify(r));
r = await drawer('sign_off', 'mo', { session_id: s.id, note: 'x', override: await override('105') });
ck('another manager can', r.http === 200 && r.session.signed_off_by_name === 'Sue');
s = await short(); r = await drawer('sign_off', 'cash', { session_id: s.id, note: 'x', override: await override('104', 'order.void') });
ck('a PIN given for something else does not count', r.http === 403);
s = await short(); r = await drawer('sign_off', 'cash', { session_id: s.id, note: 'x', override: await override('101') });
ck('nor does another cashier', r.http === 403);

s = await short(); r = await drawer('status', 'mo');
ck('a manager who signs in later is shown what is waiting', r.awaiting_sign_off?.length === 1 && r.awaiting_sign_off[0].variance === -20 && r.awaiting_sign_off[0].closed_by_name === 'Alice', JSON.stringify(r));
r = await drawer('status', 'cash');
ck('a cashier is not', !r.awaiting_sign_off?.length);
await drawer('sign_off', 'mo', { session_id: s.id, note: 'x' }); r = await drawer('status', 'mo');
ck('and it goes once it is signed', !r.awaiting_sign_off?.length);

reset(); await drawer('open', null, { opening_float: 100 }); s = (await drawer('close', null, { counted_cash: 80 })).session; r = await drawer('sign_off', null, { session_id: s.id, note: 'x' });
ck('a shop with no staff sign-in: the account holder signs their own drawer off', r.http === 200 && r.session.signed_off_by_name === 'Shop Owner', JSON.stringify(r));
s = await short(); r = await drawer('sign_off', null, { session_id: s.id, note: 'x' });
ck('but never a count somebody signed in for', r.http === 403);
reset(); await drawer('open', 'cash', { opening_float: 100 }); r = await drawer('status', 'mo');
ck('an open drawer still never shows what is expected', r.session && !('expected_cash' in r.session) && !('variance' in r.session));

// An online cash order placed yesterday and collected during this session: its cash is in this drawer.
reset(); await drawer('open', 'cash', { opening_float: 100 }); (db.Order ||= []).push({ id: 'web', restaurant_id: 'r', order_source: 'online', order_type: 'collection', status: 'collected', payment_method: 'cash', payment_status: 'payment_confirmed', total: 12, created_date: new Date(Date.now() - 86400000).toISOString(), payment_confirmed_at: new Date().toISOString() });
r = await drawer('close', 'cash', { counted_cash: 112 }); ck('an online cash order handed over now is counted in this drawer, whenever it was placed', r.session?.expected_cash === 112 && r.session?.variance === 0, JSON.stringify(r));

// Refunds given from this drawer come out of it, whenever the sale was made.
{ const given = (over = {}) => ({ id: 'r', at: 'now', terminal: 1, cash: 5, card: 0, amount: 5, tip: 0, ...over }); const old = '2026-12-01T09:00:00Z';
  const sold = (id, refunds, over = {}) => ({ id, restaurant_id: 'r', order_source: 'pos', order_type: 'takeaway', status: 'collected', payment_method: 'cash', payment_status: 'payment_confirmed', total: 20, cash_amount: 20, card_amount: 0, terminal: 1, created_date: old, till_refunded: true, last_refund_at: refunds[0].at, refunds, ...over });
  const count = async (...orders) => { reset(); await drawer('open', 'cash', { opening_float: 100 }); // 'now' is during the shift: after the drawer was opened, not a millisecond before.
    const now = new Date().toISOString(); for (const o of orders) { if (o.created_date === 'now') o.created_date = now; for (const x of o.refunds) if (x.at === 'now') x.at = now; }
    (db.Order ||= []).push(...orders); return (await drawer('close', 'cash', { counted_cash: 100 })).session; };
  s = await count(sold('a', [given()])); ck('a refund on an old sale comes out of the drawer it was given from', s.expected_cash === 95 && s.cash_refunds === 5 && s.cash_sales === 0, JSON.stringify(s));
  s = await count(sold('a', [given({ cash: 20, amount: 20 })], { status: 'refunded', created_date: 'now' })); ck('sold and refunded in the same shift: nothing either way', s.expected_cash === 100 && s.cash_sales === 20 && s.cash_refunds === 20, JSON.stringify(s));
  s = await count(sold('a', [given({ terminal: 2 })]), sold('b', [given({ at: '2026-12-02T09:00:00Z' })]), sold('c', [given({ cash: 0, card: 5 })])); ck("not another till's, an earlier day's, or one on the card machine", s.expected_cash === 100 && s.cash_refunds === 0, JSON.stringify(s)); }

[console.warn, console.error] = quiet;
const good = results.filter(Boolean).length;
console.log(`${good}/${results.length} cash drawer checks correct`);
process.exit(good === results.length ? 0 : 1);
