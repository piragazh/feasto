#!/usr/bin/env node
/**
 * check-sms-codes.mjs - a guest's sign-in code goes by Twilio straight away (it must arrive
 * in seconds); every other text still tries the httpSMS phone first, as before.
 * Runs the real sendSMS with a fake SDK and a fake fetch that records which provider was called.
 */
import { build } from 'esbuild';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV = { AI_CORE_API_KEY: 'core-key-1234567890', HTTPSMS_API_KEY: 'h', HTTPSMS_FROM: '+447471413139', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_PHONE_NUMBER: '+447000000000' };
globalThis.Deno ||= { env: { get: (k) => ENV[k] } };
const calls = [];
globalThis.fetch = async (url) => {
    const host = new URL(url).host; calls.push(host);
    if (host.includes('httpsms')) return new Response(JSON.stringify({ status: 'success', data: { id: 'h1', status: 'pending' } }), { status: 200 });
    return new Response(JSON.stringify({ sid: 'SM1', status: 'queued' }), { status: 201 });
};
const out = path.join(os.tmpdir(), `sms-${process.pid}.mjs`);
await build({
    entryPoints: [path.join(root, 'base44/functions/sendSMS/entry.ts')], bundle: true, format: 'esm', platform: 'node', logLevel: 'error', outfile: out,
    plugins: [{ name: 'fake-sdk', setup(b) {
        b.onResolve({ filter: /^npm:@base44\/sdk/ }, () => ({ path: 'sdk', namespace: 'fake' }));
        b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export const createClientFromRequest = () => globalThis.__client;' }));
    } }],
});
let h; globalThis.Deno.serve = (x) => { h = x; };
await import(pathToFileURL(out).href);
const health = [{ setting_key: 'httpsms_health', setting_value: JSON.stringify({ online: true, checked_at: new Date().toISOString() }) }];
const T = (name) => ({ filter: async (q) => (name === 'SystemSettings' ? health : name === 'Restaurant' ? [{ id: 'r1', country: 'GB' }] : []), create: async (d) => d, update: async () => ({}) });
globalThis.__client = { auth: { me: async () => { throw new Error('401'); } }, asServiceRole: { entities: new Proxy({}, { get: (_, k) => T(k) }) } };
const send = async (smsType) => { calls.length = 0; const r = await h(new Request('http://x', { method: 'POST', body: JSON.stringify({ to: '07700900123', message: `test ${smsType} ${Math.random()}`, restaurantId: 'r1', smsType, dedupeKey: `t_${Math.random()}`, aiCoreKey: ENV.AI_CORE_API_KEY }) })); return { status: r.status, calls: [...calls] }; };

const checks = []; const ck = (n, ok, d = '') => { checks.push(!!ok); console.log(`  ${ok ? '✓' : '✗'}  ${n}${d ? '  ' + d : ''}`); };
const code = await send('guest_order_code');
ck('a guest sign-in code goes straight to Twilio', code.status === 200 && code.calls.length === 1 && code.calls[0].includes('twilio'), code.calls.join(','));
const note = await send('customer_notification');
ck('other texts still try the httpSMS phone first', note.status === 200 && note.calls[0]?.includes('httpsms'), note.calls.join(','));
const good = checks.filter(Boolean).length;
console.log(`\n  ${good}/${checks.length} correct`);
process.exit(good === checks.length ? 0 : 1);
