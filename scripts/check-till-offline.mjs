#!/usr/bin/env node
/**
 * check-till-offline.mjs - runs the REAL public/sw.js: the till's page opens from
 * the device when there is no connection, the network always wins when there is
 * one, and no other never-cache page or API call is ever answered from a copy.
 */
import fs from 'node:fs';
const src = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://mealdrop.co.uk';
const results = []; const ck = (l, ok, d = '') => { results.push(!!ok); if (!ok || process.argv.includes('-v')) console.log(`  ${ok ? '✓' : '✗ WRONG'}  ${l} ${ok ? '' : d}`); };

function world() {
  const stores = new Map(), on = {}, timers = [];
  const keyOf = (k) => new URL(typeof k === 'string' ? k : k.url, ORIGIN).href;
  const open = async (n) => { if (!stores.has(n)) stores.set(n, new Map()); const m = stores.get(n); return {
    match: async (k) => m.get(keyOf(k))?.clone(), put: async (k, r) => { m.set(keyOf(k), r); }, delete: async (k) => m.delete(keyOf(k)), keys: async () => [...m.keys()].map((url) => ({ url })),
    add: async (k) => { const r = await w.fetch(k); if (!r.ok) throw new Error('bad'); m.set(keyOf(k), r); } }; };
  const w = { net: async () => new Response('page v1', { status: 200, headers: { 'Content-Type': 'text/html' } }), asked: [], stores };
  w.fetch = async (r) => { const url = keyOf(r); w.asked.push(url); return w.net(url); };
  const self = { location: { origin: ORIGIN }, addEventListener: (t, f) => { (on[t] ||= []).push(f); }, skipWaiting() {}, clients: { claim: async () => {}, matchAll: async () => [] } };
  new Function('self', 'caches', 'fetch', 'setTimeout', src)(self, { open, keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n), match: async (k) => { for (const n of stores.keys()) { const r = await (await open(n)).match(k); if (r) return r; } } }, w.fetch, (f, ms) => { timers.push([f, ms]); return 1; });
  w.fireTimers = () => timers.splice(0).forEach(([f]) => f());
  w.get = async (path, { mode = 'navigate', waitForNet = true } = {}) => { let answer = null; const waits = [];
    const request = { url: ORIGIN + path, method: 'GET', mode, destination: mode === 'navigate' ? 'document' : '', headers: new Headers() };
    for (const f of on.fetch) f({ request, respondWith: (p) => { answer = p; }, waitUntil: (p) => waits.push(p) });
    if (!answer) return null; if (!waitForNet) { await new Promise((r) => setTimeout(r, 5)); w.fireTimers(); }
    const r = await answer.catch(() => 'network error'); if (waitForNet) await Promise.all(waits); return r === 'network error' ? r : r.text(); };
  w.message = async (data) => { const waits = []; for (const f of on.message) f({ data, waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  return w;
}
const down = async () => { throw new TypeError('Failed to fetch'); };
const w = world();
ck('first visit with no connection: nothing to open from', await (async () => { const a = world(); a.net = down; return (await a.get('/POSDashboard')) === 'network error'; })());
ck('online: the page comes from the network', (await w.get('/POSDashboard?restaurant_id=r1')) === 'page v1');
w.net = async () => new Response('page v2', { status: 200, headers: { 'Content-Type': 'text/html' } });
ck('a new version is picked up at once', (await w.get('/POSDashboard')) === 'page v2');
w.net = down;
ck('no connection: the latest page opens from the device', (await w.get('/POSDashboard?restaurant_id=r1')) === 'page v2');
ck('... in any letter case', (await w.get('/posdashboard')) === 'page v2');
w.net = async () => new Response('bad gateway', { status: 502, headers: { 'Content-Type': 'text/html' } });
ck('a server fault opens the kept page, and does not replace it', (await w.get('/POSDashboard')) === 'page v2' && (w.net = down, await w.get('/POSDashboard')) === 'page v2');
w.net = async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
await w.get('/POSDashboard'); w.net = down;
ck('only a web page is ever kept as the page', (await w.get('/POSDashboard')) === 'page v2');
w.net = () => new Promise(() => {});
ck('a connection going nowhere gives way to the kept page', (await w.get('/POSDashboard', { waitForNet: false })) === 'page v2');
w.net = down;
for (const p of ['/Checkout', '/AdminDashboard', '/SuperAdmin', '/RestaurantDashboard', '/KioskDashboard', '/POSDashboardX', '/api/apps/x/entities/Order']) ck(`${p} is still left to the network`, (await w.get(p)) === null);
ck('data requests from the till are never answered from a copy', (await w.get('/POSDashboard', { mode: 'cors' })) === null);
w.net = async (u) => new Response(`code ${u}`, { status: 200, headers: { 'Content-Type': u.endsWith('.js') ? 'text/javascript' : 'text/html' } });
await w.message({ type: 'KEEP_TILL', urls: [`${ORIGIN}/assets/POS-a1.js`, 'https://evil.example/assets/x.js', `${ORIGIN}/api/secret`, 7] });
w.net = down;
ck('the code the open till names is kept too', (await w.get('/assets/POS-a1.js', { mode: 'no-cors' })) === `code ${ORIGIN}/assets/POS-a1.js`);
ck('nothing from another site or the API is', ![...w.stores.values()].some((m) => [...m.keys()].some((k) => /evil|api/.test(k))));
const good = results.filter(Boolean).length; console.log(`${good}/${results.length} till-offline page checks correct`); process.exit(good === results.length ? 0 : 1);
