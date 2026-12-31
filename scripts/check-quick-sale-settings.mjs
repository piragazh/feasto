#!/usr/bin/env node
/**
 * check-quick-sale-settings.mjs - runs the real updateRestaurantSettings function
 * against an in-memory database: the Quick Sale layout and its popular items are
 * saved clean, for the person's own restaurant only.
 */
import { build } from 'esbuild';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.Deno ||= { env: { get: () => undefined } };
const out = path.join(os.tmpdir(), `qs-${process.pid}.mjs`);
await build({
    entryPoints: [path.join(root, 'base44/functions/updateRestaurantSettings/entry.ts')], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
    plugins: [{ name: 'fake-sdk', setup(b) {
        b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'fake-sdk', namespace: 'fake' }));
        b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' }));
    } }],
});
let handler; globalThis.Deno.serve = (h) => { handler = h; }; await import(pathToFileURL(out).href);
const log = console.log; for (const k of ['log', 'warn', 'error']) console[k] = () => {};

let saved;
const table = (rows) => ({ filter: async () => rows, create: async (d) => d, update: async (id, d) => { saved = { id, ...d }; return saved; } });
const send = async (updates, { restaurant = 'r1', user = { email: 'm@x', role: 'user' } } = {}) => {
    saved = null;
    const entities = new Proxy({ Restaurant: table([{ id: restaurant }]), RestaurantManager: table([{ user_email: 'm@x', is_active: true, restaurant_ids: ['r1'] }]) }, { get: (t, n) => t[n] || table([]) });
    globalThis.__client = { auth: { me: async () => user }, entities, asServiceRole: { entities } };
    const res = await handler(new Request('http://x', { method: 'POST', body: JSON.stringify({ restaurant_id: restaurant, updates }) }));
    return { status: res.status, body: await res.json() };
};

const checks = []; const check = (name, ok) => { checks.push(!!ok); log(`  ${ok ? '✓' : '✗'} ${name}`); };
let r = await send({ pos_layout: 'quick_sale' }); check('the layout is saved', r.status === 200 && saved?.pos_layout === 'quick_sale');
r = await send({ pos_popular_items: ['a1', 'b2'] }); check('the chosen items are saved in their order', r.status === 200 && saved?.pos_popular_items?.join() === 'a1,b2');
r = await send({ pos_popular_items: Array.from({ length: 50 }, (_, i) => `i${i}`) }); check('30 at most', saved?.pos_popular_items?.length === 30);
r = await send({ pos_popular_items: ['a1', 'a1', 7, null, { $ne: 1 }, '<b>', 'x'.repeat(99), 'b2'] }); check('once each, and only real ids', saved?.pos_popular_items?.join() === 'a1,b2');
r = await send({ pos_popular_items: [] }); check('none is allowed: all automatic', r.status === 200 && saved?.pos_popular_items?.length === 0);
r = await send({ pos_popular_items: 'a1' }); check('anything but a list is refused', r.status === 400 && !saved);
r = await send({ pos_popular_items: ['a1'] }, { restaurant: 'r2' }); check('another restaurant is refused', r.status === 403 && !saved);
r = await send({ pos_popular_items: ['a1'] }, { user: null }); check('a stranger is refused', r.status === 401 && !saved);
r = await send({ cashier_discount_percent: 0 }); check('the discount without a manager: 0 = always asked', r.status === 200 && saved?.cashier_discount_percent === 0);
r = await send({ cashier_discount_percent: '15' }); check('or a whole percent', r.status === 200 && saved?.cashier_discount_percent === 15);
for (const bad of [-1, 101, 'x', null, '']) { r = await send({ cashier_discount_percent: bad }); check(`but not ${JSON.stringify(bad)}`, r.status === 400 && !saved); }
const good = checks.filter(Boolean).length; log(`\n  ${good}/${checks.length} correct`); process.exit(good === checks.length ? 0 : 1);
