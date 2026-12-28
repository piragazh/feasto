#!/usr/bin/env node
/**
 * check-staff-signin.mjs - signing in and approving by staff number, through the
 * REAL posVerifyStaffPin and posAuthorizeAction against an in-memory database.
 *
 * Two people could be given the same number, and the second was then signed in as
 * the first (28 Dec 2026). New duplicates are refused when staff are saved
 * (check-restaurant-data.mjs); this is for any that already exist.
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.crypto ||= webcrypto;
const handlers = {};
let loading;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? 'test-secret' : undefined) }, serve: (h) => { handlers[loading] = h; } };
for (const fn of ['posVerifyStaffPin', 'posAuthorizeAction']) {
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
const table = (name) => ({
    filter: async (q = {}) => structuredClone((db[name] ||= []).filter((r) => Object.entries(q).every(([k, v]) => (r[k] ?? null) === (v ?? null)))),
    create: async (d) => { const r = { id: `${name}${(db[name] ||= []).length + 1}`, ...d }; db[name].push(r); return structuredClone(r); },
    update: async (id, d) => Object.assign(db[name].find((x) => x.id === id), structuredClone(d)),
});
const P = { a: '4821', b: '7350', other: '9999' };   // made up for this check
const reset = (staff) => {
    db = { Restaurant: [{ id: 'r', country: 'GB' }], RestaurantManager: [{ user_email: 'till@x', is_active: true, restaurant_ids: ['r'] }], PosAuditLog: [], StaffMember: staff.map((s, i) => ({ id: `s${i + 1}`, restaurant_id: 'r', is_active: true, staff_number: '101', role: 'cashier', ...s })) };
    const entities = new Proxy({}, { get: (_, n) => table(n) });
    globalThis.__client = { auth: { me: async () => ({ email: 'till@x', role: 'user' }) }, entities, asServiceRole: { entities } };
};
const run = async (fn, body) => { const r = await handlers[fn](new Request('http://x', { method: 'POST', body: JSON.stringify({ restaurant_id: 'r', ...body }) })); return { http: r.status, ...(await r.json()) }; };
const signIn = (pin) => run('posVerifyStaffPin', { staff_number: '101', pin });
const quiet = [console.log, console.warn, console.error]; const say = console.log; if (!process.argv.includes('-v')) console.warn = console.error = () => {};

const two = [{ full_name: 'Alice', pin: P.a }, { full_name: 'Bob', pin: P.b, role: 'manager' }];
reset(two); let r = await signIn(P.b);
ck('REGRESSION GUARD: with one number between two people, the PIN decides who it is', r.valid && r.staff.full_name === 'Bob', JSON.stringify(r));
reset(two); r = await signIn(P.a); ck('either of them', r.valid && r.staff.full_name === 'Alice');
reset(two); r = await signIn(P.other); ck('and a wrong PIN is still wrong', r.http === 401 && !r.valid);
reset([{ full_name: 'Alice', pin: P.a }, { full_name: 'Bob', pin: P.a }]); r = await signIn(P.a);
ck('the same number AND the same PIN: nobody is guessed', !r.valid && r.http === 409 && /same number/i.test(r.error), JSON.stringify(r));
reset([{ full_name: 'Gone', pin: P.a, is_active: false }, { full_name: 'Bob', pin: P.b }]); r = await signIn(P.b);
ck('someone who has left does not get in the way of their old number', r.valid && r.staff.full_name === 'Bob', JSON.stringify(r));
reset([{ full_name: 'Alice', pin: P.a }]); r = await signIn(P.a); ck('one person with one number: as before', r.valid && r.staff.full_name === 'Alice' && r.session);
reset([{ full_name: 'Una' }]); r = await run('posVerifyStaffPin', { staff_number: '101' }); ck('nobody is asked for a PIN they do not have', r.valid && r.staff.full_name === 'Una');
reset([{ full_name: 'Alice', pin: P.a }]); r = await run('posVerifyStaffPin', { staff_number: '101' }); ck('but one who has a PIN is', !r.valid && r.http === 400);
reset(two); r = await run('posAuthorizeAction', { permission: 'order.void', staff_number: '101', pin: P.b });
ck('a manager can approve with a number they share', r.authorized && r.approver.name === 'Bob', JSON.stringify(r));

[console.log, console.warn, console.error] = quiet;
const good = results.filter(Boolean).length;
say(`${good}/${results.length} staff sign-in checks correct`);
process.exit(good === results.length ? 0 : 1);
