#!/usr/bin/env node
/**
 * check-order-alerts.mjs - what WhatsApp is really asked to send (23 Dec 2026):
 *   - customers get the short order number, never the internal 24-character id
 *   - the restaurant's new-order alert carries a delivery's address
 * Runs the real functions with a fake database and a fake Meta.
 */
import fs from 'node:fs';
const { transformSync } = await import('esbuild');
const REAL = console.log; console.log = console.warn = console.error = () => {};
const results = []; const ck = (l, ok, d) => { results.push(!!ok); REAL(`  ${ok ? '✓' : '✗ WRONG'}  ${l}${ok ? '' : ` ${JSON.stringify(d)}`}`); };
const KEY = 'server-key';
const load = (name, ctx) => { const src = fs.readFileSync(new URL(`../base44/functions/${name}/entry.ts`, import.meta.url), 'utf8').split('\n').filter((l) => !/^import /.test(l)).join('\n');
    let h; new Function('Deno', 'createClientFromRequest', 'twilio', 'fetch', transformSync(src, { loader: 'ts' }).code)({ serve: (f) => { h = f; }, env: { get: (k) => ctx.env[k] } }, () => ctx.client, () => ({ messages: { create: async (p) => { ctx.twilio.push(p); return { sid: 'SM1' }; } } }), ctx.fetch); return h; };
function world(order, { metaRefuses = false } = {}) {
    const db = { Order: [order], SmsLog: [], Restaurant: [{ id: 'r1', name: 'PK STORE', country: 'GB', alert_phone: '07700900111', whatsapp_alerts_enabled: true,
        whatsapp_notification_settings: { enabled: true, confirmed: true, preparing: true, out_for_delivery: true, delivered: true, ready_for_collection: true } }] };
    const ctx = { meta: [], twilio: [], pending: [], env: { AI_CORE_API_KEY: KEY, WHATSAPP_ALERTS_TOKEN: 't', WHATSAPP_ALERTS_PHONE_NUMBER_ID: '1', TWILIO_ACCOUNT_SID: 'AC', TWILIO_AUTH_TOKEN: 'x', TWILIO_PHONE_NUMBER: '+44700', TWILIO_WHATSAPP_CONTENT_SID: 'HX' } };
    ctx.fetch = async (_u, o) => { ctx.meta.push(JSON.parse(o.body)); return new Response(JSON.stringify(metaRefuses ? { error: { code: 1, message: 'no' } } : { messages: [{ id: 'w1' }] }), { status: metaRefuses ? 400 : 200 }); };
    const entities = new Proxy({}, { get: (_, n) => ({ filter: async (q) => (db[n] || []).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)), create: async (d) => { (db[n] ||= []).push(d); return d; }, update: async () => ({}) }) });
    const h = {};
    const invoke = (fn, b) => { const p = (async () => { const r = await h[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(b) })); return { data: await r.json() }; })(); ctx.pending.push(p); return p; };
    ctx.client = { auth: { me: async () => { throw new Error('none'); } }, functions: { invoke }, asServiceRole: { entities, functions: { invoke } } };
    for (const f of ['sendNotificationFromTemplate', 'sendWhatsAppCustomer', 'sendWhatsAppOrder']) h[f] = load(f, ctx);
    return { ...ctx, ctx, run: async (fn, b) => { await invoke(fn, { ...b, aiCoreKey: KEY }); while (ctx.pending.length) await ctx.pending.shift(); } };
}
const ID = '6b2af27072fb194b5d31f5f7';
const base = { id: ID, order_number: null, restaurant_id: 'r1', phone: '07700900222', status: 'pending', order_source: 'online', order_type: 'delivery', total: 20.9, payment_method: 'cash', created_date: new Date().toISOString(),
    items: [{ name: '12 Chicken Pieces', quantity: 1, price: 20.9 }], delivery_address: '8 boscombe av, RM17 6AX, Thurrock, Essex, England, United Kingdom' };
const params = (b) => b.template.components[0].parameters.map((p) => p.text);

for (const st of ['confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled']) {
    const w = world({ ...base, status: st }); await w.run('sendNotificationFromTemplate', { restaurantId: 'r1', orderId: ID, newStatus: st });
    ck(`customer "${st}": says #31f5f7`, w.meta.length === 1 && params(w.meta[0])[0] === '#31f5f7' && !JSON.stringify(w.meta).includes(ID), w.meta);
}
{ const w = world({ ...base, order_number: 'C-602118', status: 'confirmed' }); await w.run('sendNotificationFromTemplate', { restaurantId: 'r1', orderId: ID, newStatus: 'confirmed' }); ck('collection keeps its own number, C-602118', params(w.meta[0] || { template: { components: [{ parameters: [] }] } })[0] === 'C-602118', w.meta); }
const typeLine = async (o, opt) => { const w = world({ ...base, ...o }, opt); await w.run('sendWhatsAppOrder', { order_id: ID }); return { w, text: w.meta[0] && params(w.meta[0])[3], all: w.meta[0] && params(w.meta[0]) }; };
{ const { text, all, w } = await typeLine({}); ck('restaurant alert, delivery: address on the order type line', text === 'delivery to 8 boscombe av, RM17 6AX, Thurrock, Essex', text);
  ck('...still exactly five values, with Accept and Reject for this order', all.length === 5 && w.meta[0].template.components.filter((c) => c.type === 'button').map((c) => c.parameters[0].payload).join() === `ACCEPT:${ID},REJECT:${ID}`, w.meta); }
{ const { text } = await typeLine({ delivery_address: 'Flat 5 Armada House. 65 Montreal road,\nRM18 8XU, Thurrock, England, United Kingdom' }); ck('an address over two lines is put on one', text === 'delivery to Flat 5 Armada House. 65 Montreal road, RM18 8XU, Thurrock', text); }
{ const { text } = await typeLine({ delivery_address: '49, Furness Close, Thurrock, Essex, England, RM16 4JB, United Kingdom' }); ck('postcode after "England" is kept', text === 'delivery to 49, Furness Close, Thurrock, Essex, RM16 4JB', text); }
{ const { text } = await typeLine({ delivery_address: '2 New England Road, RM17 6AX' }); ck('a street called New England is not touched', text === 'delivery to 2 New England Road, RM17 6AX', text); }
{ const { text } = await typeLine({ order_type: 'collection' }); ck('collection: no address', text === 'collection', text); }
{ const { text } = await typeLine({ delivery_address: '' }); ck('delivery with no address saved: still sends', text === 'delivery', text); }
{ const { w } = await typeLine({}, { metaRefuses: true }); ck('backup sender (Twilio) carries the address too', JSON.parse(w.twilio[0]?.contentVariables || '{}')['4'] === 'delivery to 8 boscombe av, RM17 6AX, Thurrock, Essex', w.twilio); }
const good = results.filter(Boolean).length; REAL(`\n  ${good}/${results.length} correct`); process.exit(good === results.length ? 0 : 1);
