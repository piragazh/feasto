#!/usr/bin/env node
/**
 * check-time-clock.mjs - clocking in and out (posTimeClock).
 *
 * Runs the REAL function against an in-memory database. These are pay records,
 * and signing in to a till now starts a shift by itself, so what must hold is:
 * one sign-in never makes two shifts, a clock-out someone forgot never swallows
 * the next day's shift, and popping back in after finishing is not a new shift.
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webcrypto, createHmac } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { FORGOTTEN_CLOCK_OUT_HOURS } from '../src/lib/pos-labour-logic.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.crypto ||= webcrypto;
const SECRET = 'test-secret';
let handler;
globalThis.Deno = { env: { get: (k) => (k === 'STAFF_SESSION_SECRET' ? SECRET : undefined) }, serve: (h) => { handler = h; } };
const file = path.join(root, 'base44/functions/posTimeClock/entry.ts');
const out = path.join(os.tmpdir(), `clock-${process.pid}.mjs`);
await build({
    entryPoints: [file], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
    plugins: [{ name: 'fake', setup(b) {
        b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'sdk', namespace: 'fake' }));
        b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' }));
    } }],
});
await import(pathToFileURL(out).href);
fs.rmSync(out, { force: true });

const results = [];
const ck = (name, ok, extra = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${name}${ok ? '' : `  ${JSON.stringify(extra)}`}`); };

let db;
const table = (name) => ({
    filter: async (q = {}, sort, limit) => {
        let rows = structuredClone((db[name] || []).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)));
        if (sort) { const desc = sort.startsWith('-'), k = sort.replace(/^-/, ''); rows.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (desc ? -1 : 1)); }
        return limit ? rows.slice(0, limit) : rows;
    },
    create: async (d) => { const r = { id: `n${db[name].length}`, ...d }; db[name].push(r); return r; },
    update: async (id, d) => { const r = db[name].find((x) => x.id === id); Object.assign(r, structuredClone(d)); return structuredClone(r); },
});
globalThis.__client = {
    auth: { me: async () => ({ email: 'o@x', role: 'admin' }) },
    asServiceRole: { entities: new Proxy({}, { get: (_, n) => table(n) }) },
};
const token = (staff_id, role = 'cashier') => {
    const body = Buffer.from(JSON.stringify({ staff_id, staff_name: staff_id, role, restaurant_id: 'r1', exp: new Date(Date.now() + 3600e3).toISOString() })).toString('base64');
    return `${body}.${createHmac('sha256', SECRET).update(body).digest('hex')}`;
};
const call = async (action, extra = {}, who = 'sam') => {
    const res = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify({ action, restaurant_id: 'r1', staff_session: who && token(who, extra.role), ...extra }) }));
    return { status: res.status, ...(await res.json()) };
};
const ago = (hours) => new Date(Date.now() - hours * 3600e3).toISOString();
const shift = (over) => ({ restaurant_id: 'r1', staff_id: 'sam', staff_name: 'sam', break_minutes: 0, status: 'open', ...over });
const reset = (entries = []) => { db = { TimeEntry: entries.map((e, i) => shift({ id: `e${i}`, ...e })), PosAuditLog: [], Restaurant: [{ id: 'r1' }], RestaurantManager: [] }; };
const mine = () => db.TimeEntry.filter((e) => e.staff_id === 'sam');

// ── Signing in ────────────────────────────────────────────────────────────────
reset();
let r = await call('clock_in', { auto: true });
ck('signing in starts a shift', r.status === 200 && r.entry?.status === 'open' && mine().length === 1, r);
r = await call('clock_in', { auto: true });
ck('signing in again on the same shift changes nothing', r.status === 200 && r.already === true && r.entry?.id === mine()[0].id && mine().length === 1, r);
r = await call('clock_in');
ck('pressing Clock in twice still says so', r.status === 409 && mine().length === 1, r);

// ── A clock-out somebody forgot ───────────────────────────────────────────────
reset([{ clock_in: ago(26) }]);
r = await call('clock_in', { auto: true });
ck("yesterday's forgotten shift does not swallow today's", r.status === 200 && !r.already && mine().length === 2 && r.entry?.id !== 'e0', r);
ck('and the till is told which shift was never finished', r.forgotten?.clock_in === db.TimeEntry[0].clock_in, r);
ck('which stays open, with no made-up finish time', db.TimeEntry[0].status === 'open' && !db.TimeEntry[0].clock_out);
r = await call('status');
ck("the clock shows today's shift, not yesterday's", r.entry?.id === mine()[1]?.id, r);
r = await call('clock_out');
ck("clocking out closes today's shift only", r.entry?.id === mine()[1]?.id && mine()[1]?.status === 'closed' && db.TimeEntry[0].status === 'open', r);

reset([{ clock_in: ago(26) }]);
r = await call('status');
ck('a forgotten shift alone is not "clocked in"', r.entry === null && r.forgotten?.id === 'e0', r);
r = await call('clock_out');
ck('and cannot be closed as a 26 hour shift', r.status === 409 && db.TimeEntry[0].status === 'open', r);
reset([{ clock_in: ago(FORGOTTEN_CLOCK_OUT_HOURS - 0.1) }]);
r = await call('clock_in', { auto: true });
ck('a long shift under the limit is still the same shift', r.already === true && mine().length === 1, r);
reset([{ clock_in: ago(FORGOTTEN_CLOCK_OUT_HOURS + 0.1) }]);
r = await call('clock_in', { auto: true });
ck('the limit is the one the labour report uses', !r.already && mine().length === 2, r);

// ── Back in just after finishing ──────────────────────────────────────────────
reset([{ clock_in: ago(8), clock_out: ago(0.1), status: 'closed' }]);
r = await call('clock_in', { auto: true });
ck('signing in minutes after clocking out is not a new shift', r.status === 200 && r.entry === null && r.clocked_out_at === db.TimeEntry[0].clock_out && mine().length === 1, r);
r = await call('clock_in');
ck('but they can start one themselves', r.status === 200 && r.entry?.status === 'open' && mine().length === 2, r);
reset([{ clock_in: ago(8), clock_out: ago(3), status: 'closed' }]);
r = await call('clock_in', { auto: true });
ck('the evening half of a split shift starts by itself', r.entry?.status === 'open' && mine().length === 2, r);

// ── Who ───────────────────────────────────────────────────────────────────────
reset([{ staff_id: 'ana', clock_in: ago(1) }]);
r = await call('clock_in', { auto: true });
ck("someone else's shift is not theirs", !r.already && mine().length === 1, r);
r = await call('clock_in', { auto: true }, null);
ck('no signed session, no clock-in', r.status === 401, r);
r = await call('clock_in', { auto: true, staff_id: 'ana' });
ck('a name in the request is ignored', r.entry?.staff_id === 'sam', r);

// ── Breaks, and a manager adding a forgotten finish time ──────────────────────
reset([{ clock_in: ago(2) }]);
await call('break_start'); db.TimeEntry[0].on_break_since = ago(0.5);
r = await call('clock_out');
ck('a running break is taken off when they clock out', r.entry?.break_minutes === 30 && !r.entry?.on_break_since, r);
reset([{ clock_in: ago(26) }]);
const finish = ago(18);
r = await call('correct', { entry_id: 'e0', clock_out: finish, reason: 'Forgot', role: 'manager' }, 'mo');
ck('a manager can add the finish time', r.status === 200 && db.TimeEntry[0].status === 'closed' && db.TimeEntry[0].clock_out === finish && db.TimeEntry[0].edited_by_name === 'mo', r);

const bad = results.filter((x) => !x).length;
console.log(`time clock: ${results.length} checks, ${bad} wrong`);
process.exit(bad ? 1 : 0);
