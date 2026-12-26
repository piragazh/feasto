#!/usr/bin/env node
/**
 * check-ready-print.mjs - runs the REAL networkPrint function: a ticket the till
 * has already drawn (Tamil, Sinhala) reaches the printer byte for byte, and a
 * cash sale printed through the print agent opens the drawer once, while fresh.
 */
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ready-print-'));
const src = fs.readFileSync(new URL('../base44/functions/networkPrint/entry.ts', import.meta.url), 'utf8');
fs.writeFileSync(path.join(dir, 'e.ts'), src.replace(/^import .*@base44\/sdk.*$/m, 'const createClientFromRequest = globalThis.__client;'));
execFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve('esbuild/package.json')), 'bin/esbuild'), [path.join(dir, 'e.ts'), '--bundle', '--format=esm', '--platform=neutral', '--external:npm:*', '--external:cloudflare:*', '--external:node:*', `--outfile=${path.join(dir, 'e.mjs')}`, '--log-level=error']);
const results = []; const ck = (l, ok, d = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${l} ${ok ? '' : d}`); };
const user = { id: 'u1', role: 'admin', email: 'a@b.c' };
const any = new Proxy(function () {}, { get: (_, k) => k === 'then' ? undefined : any, apply: async () => [] });
globalThis.__client = () => ({ auth: { me: async () => user, isAuthenticated: async () => true }, entities: any, asServiceRole: { entities: any, functions: any }, functions: any });
let handler; globalThis.Deno = { serve: (f) => { handler = f; }, env: { get: () => undefined }, connect: async () => { throw new Error('no network in this check'); } };
await import(path.join(dir, 'e.mjs'));
const raw = async (config, extra = {}) => {
  const r = await handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'build_raw', printer_ip: '192.168.1.50', printer_port: '9100', order: { order_number: 'P-1', items: [{ name: 'Tea', quantity: 1, price: 100 }], total: 100, subtotal: 100, payment_method: 'cash' }, restaurant: { name: 'Prince Hotel', country: 'LK' }, config, ...extra }) }));
  const j = await r.json(); return j.raw_base64 ? Buffer.from(j.raw_base64, 'base64') : j;
};
const PULSE = Buffer.from([0x1B, 0x70]); const drawn = Buffer.from([0x1B, 0x40, 0x1D, 0x76, 0x30, 0, 1, 0, 1, 0, 0xFF, 0x0A]);
const count = (b) => { let n = 0; for (let i = b.indexOf(PULSE); i >= 0; i = b.indexOf(PULSE, i + 1)) n++; return n; };
const plain = await raw({});
ck('an ordinary receipt is still built here', Buffer.isBuffer(plain) && plain.includes('Rs 100.00') && plain.includes('PRINCE HOTEL'), JSON.stringify(plain).slice(0, 300));
ck('... and does not touch the drawer', count(plain) === 0);
ck('a ticket drawn on the till goes out byte for byte', drawn.equals(await raw({ raw_base64: drawn.toString('base64') })));
for (const bad of ['%%%not base64%%%', 5, '', null, 'A'.repeat(2_000_001)]) { const b = await raw({ raw_base64: bad }); ck(`unusable ready-made bytes (${String(bad).slice(0, 12)}) fall back to the normal receipt`, Buffer.isBuffer(b) && b.includes('Rs 100.00')); }
const fresh = await raw({ drawer_until: Date.now() + 60_000 });
ck('a fresh cash sale opens the drawer, once, before the paper', count(fresh) === 1 && fresh.indexOf(PULSE) === 0 && fresh.includes('Rs 100.00'));
ck('... with a drawn ticket too', count(await raw({ raw_base64: drawn.toString('base64'), drawer_until: Date.now() + 60_000 })) === 1);
ck('a job that waited too long prints without opening the drawer', count(await raw({ drawer_until: Date.now() - 1 })) === 0);
const only = await raw({ drawer_only: true, drawer_until: Date.now() + 60_000 });
ck('open the drawer: a pulse and no receipt', count(only) === 1 && only.length < 12);
fs.rmSync(dir, { recursive: true, force: true });
const good = results.filter(Boolean).length; console.log(`${good}/${results.length} ready-made print checks correct`); process.exit(good === results.length ? 0 : 1);
