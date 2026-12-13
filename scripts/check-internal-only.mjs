#!/usr/bin/env node
/**
 * check-internal-only.mjs - functions that move money or create paid orders must only
 * answer the Stripe webhook (internal key) or an admin. Runs the real functions with a
 * fake SDK and a fake Stripe.
 */
import { build } from 'esbuild';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'internal-test-key-0123456789';
globalThis.Deno ||= { env: { get: (k) => (k === 'AI_CORE_API_KEY' ? KEY : k === 'STRIPE_SECRET_KEY' ? 'sk_test_x' : undefined) } };
const refunds = [];
globalThis.__FakeStripe = class { constructor() { this.refunds = { create: async (a) => { refunds.push(a); return { id: 're_1', status: 'succeeded', amount: 100 }; } }; } };

async function load(fn) {
    const out = path.join(os.tmpdir(), `io-${fn}-${process.pid}.mjs`);
    await build({
        entryPoints: [path.join(root, `base44/functions/${fn}/entry.ts`)],
        bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
        plugins: [{ name: 'fakes', setup(b) {
            b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'sdk', namespace: 'fake' }));
            b.onResolve({ filter: /^npm:stripe/ }, () => ({ path: 'stripe', namespace: 'fake' }));
            b.onLoad({ filter: /^sdk$/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' }));
            b.onLoad({ filter: /^stripe$/, namespace: 'fake' }, () => ({ contents: 'export default globalThis.__FakeStripe;' }));
        } }],
    });
    let h; globalThis.Deno.serve = (x) => { h = x; };
    await import(pathToFileURL(out).href);
    return async (body) => { const r = await h(new Request('http://x', { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, body: await r.json().catch(() => ({})) }; };
}
const created = [];
const T = () => ({ filter: async () => [], create: async (d) => { created.push(d); return { id: 'o1', ...d }; }, update: async () => ({}) });
const entities = new Proxy({}, { get: () => T() });
const as = (user) => { globalThis.__client = { auth: { me: async () => { if (!user) throw new Error('401'); return user; } }, asServiceRole: { entities }, entities }; };

const checks = []; const ck = (n, ok) => { checks.push(!!ok); console.log(`  ${ok ? '✓' : '✗'}  ${n}`); };
const refund = await load('refundWithRetry');
const create = await load('createIdempotentOrder');
const cases = [['anonymous', null, {}], ['signed-in customer', { email: 'c@x.test', role: 'user' }, {}], ['wrong key', null, { internalKey: 'x'.repeat(KEY.length) }]];
for (const [who, user, extra] of cases) {
    as(user);
    const r = await refund({ paymentIntentId: 'pi_victim', reason: 'x', ...extra });
    ck(`refund refused for ${who}`, r.status === 403 && refunds.length === 0);
    const c = await create({ paymentIntentId: 'pi_fake', paymentIntentMetadata: { restaurant_id: 'r1' }, ...extra });
    ck(`paid-order creation refused for ${who}`, c.status === 403 && created.length === 0);
}
as(null);
ck('the Stripe webhook (internal key) can refund', (await refund({ paymentIntentId: 'pi_1', reason: 'webhook', internalKey: KEY })).status === 200 && refunds.length === 1);
ck('the Stripe webhook (internal key) passes the paid-order check', (await create({ internalKey: KEY })).status === 400);
as({ email: 'owner@md.test', role: 'admin' });
ck('an admin can still refund', (await refund({ paymentIntentId: 'pi_2', reason: 'admin' })).status === 200 && refunds.length === 2);
const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
