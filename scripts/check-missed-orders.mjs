#!/usr/bin/env node
/**
 * check-missed-orders.mjs - an order nobody accepts is noticed (26 Dec 2026).
 * Runs the real notifyHealthSweep and sendWhatsAppOrder with a pretend clock,
 * database, WhatsApp and Twilio, stepping every 5 minutes as the workflow does.
 */
import fs from 'node:fs';
const { transformSync } = await import('esbuild');
const REAL = console.log; console.log = console.warn = console.error = () => {};
const results = []; const ck = (l, ok, d) => { results.push(!!ok); if (!ok || process.argv.includes('-v')) REAL(`  ${ok ? '✓' : '✗ WRONG'}  ${l}${ok ? '' : ` ${JSON.stringify(d)}`}`); };
const KEY = 'server-key', MIN = 60000, T0 = Date.UTC(2026, 11, 26, 16, 3, 33), OWNER = '+447700900999';
const dir = process.env.FUNCTIONS_DIR || new URL('../base44/functions', import.meta.url).pathname;
const file = (n) => process.env.FUNCTIONS_DIR ? `${dir}/${n === 'notifyHealthSweep' ? 'sweep' : 'wa'}.ts` : `${dir}/${n}/entry.ts`;
const shop = (over = {}) => ({ id: 'r1', name: 'Tilbury Chicken', country: null, timezone: 'UTC', alert_phone: '07700900111', whatsapp_alerts_enabled: true, ...over });
const order = (over = {}) => ({ id: '6b2fe5555c1ee91c58b6380f', order_number: null, restaurant_id: 'r1', phone: '07700900222', status: 'pending', order_source: 'online', order_type: 'delivery', total: 22.75, payment_method: 'card', payment_status: 'payment_confirmed',
    created_date: new Date(T0).toISOString().replace('Z', '000'), items: [{ name: 'Popcorn Meal', quantity: 2, price: 5.79 }], delivery_address: '6 Milton Road, RM17 5EZ', ...over });
function world(orders, shops = [shop()], opt = {}) {
    const clock = { t: T0 };
    class FakeDate extends Date { constructor(...a) { a.length ? super(...a) : super(clock.t); } static now() { return clock.t; } }
    const db = { Order: orders, Restaurant: shops, SmsLog: [], SystemSettings: [], Notification: [], User: [{ role: 'admin', email: 'owner@x' }] };
    const w = { clock, db, meta: [], twilio: [], sms: [], opt, reads: 0, writes: 0, env: { AI_CORE_API_KEY: KEY, WHATSAPP_ALERTS_TOKEN: 't', WHATSAPP_ALERTS_PHONE_NUMBER_ID: '1', TWILIO_ACCOUNT_SID: 'AC', TWILIO_AUTH_TOKEN: 'x', TWILIO_PHONE_NUMBER: '+44700', TWILIO_WHATSAPP_CONTENT_SID: 'HX', MISSED_ORDER_ALERT_PHONE: OWNER, ...(opt.env || {}) } };
    const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
    const fetch = async (u, o) => {
        if (/graph\.facebook/.test(u)) { const b = JSON.parse(o.body); if (w.opt.metaDown) return json({ error: { code: 131, message: 'no' } }, 400); if (w.opt.metaUnknown) return json({}, 503); w.meta.push(b); return json({ messages: [{ id: `w${w.meta.length}` }] }); }
        if (/twilio/.test(u)) { const b = Object.fromEntries(o.body); if (w.opt.twilioDown) return json({ code: 21, message: 'no' }, 400); w.twilio.push(b); return json({ sid: `S${w.twilio.length}` }); }
        if (w.opt.httpsmsDown) throw new Error('down'); return json({ data: [{ timestamp: new Date(clock.t).toISOString() }] });
    };
    const same = (r, q) => Object.entries(q).every(([k, v]) => r[k] === v);
    const entities = new Proxy({}, { get: (_, n) => ({
        filter: async (q) => { w.reads++; if (w.opt.breakOrders && n === 'Order' && q.status) throw new Error('db'); return (db[n] || []).filter((r) => same(r, q)).map((r) => structuredClone(r)); },
        create: async (d) => { w.writes++; const r = { id: `${n}${(db[n] ||= []).length + 1}`, ...structuredClone(d) }; db[n].push(r); return r; },
        update: async (id, d) => { w.writes++; Object.assign(db[n].find((r) => r.id === id) || {}, d); return {}; },
        updateMany: async (q, d) => { w.writes++; const rows = (db[n] || []).filter((r) => same(r, q)); rows.forEach((r) => Object.assign(r, d.$set)); return { updated: rows.length }; } }) });
    const h = {};
    const invoke = async (fn, b) => { if (fn === 'sendSMS') { if (w.opt.smsDown) return { data: { success: false } }; w.sms.push(b); return { data: { success: true } }; }
        if (w.opt.oldSender && fn === 'sendWhatsAppOrder') return { data: { success: true, duplicate: true, message: 'Restaurant already alerted for this order' } };
        const r = await h[fn](new Request('http://x', { method: 'POST', body: JSON.stringify(b) })); const data = await r.json(); if (!r.ok) throw Object.assign(new Error('http'), { response: { data } }); return { data }; };
    const client = { auth: { me: async () => { throw new Error('none'); } }, asServiceRole: { entities, functions: { invoke } } };
    for (const n of ['notifyHealthSweep', 'sendWhatsAppOrder']) { const src = fs.readFileSync(file(n), 'utf8').split('\n').filter((l) => !/^import /.test(l)).join('\n');
        new Function('Deno', 'createClientFromRequest', 'twilio', 'fetch', 'Date', transformSync(src, { loader: 'ts' }).code)({ serve: (f) => { h[n] = f; }, env: { get: (k) => w.env[k] } }, () => client, () => ({ messages: { create: async () => { throw Object.assign(new Error('refused'), { code: 1 }); } } }), fetch, FakeDate); }
    w.sweep = async () => (await h.notifyHealthSweep(new Request('http://x', { method: 'POST', body: '{}' }))).json();
    w.call = invoke;
    /** Every 5 minutes from `from` to `to`, minutes after T0. */
    w.run = async (to, from = 2) => { for (let m = from; m <= to; m += 5) { clock.t = T0 + m * MIN; w.last = await w.sweep(); if (w.first === undefined && w.meta.length) w.first = m; if (w.told === undefined && w.twilio.length) w.told = m; } return w; };
    return w;
}
const params = (b) => b.template.components[0].parameters.map((p) => p.text);
const buttons = (b) => b.template.components.filter((c) => c.type === 'button').map((c) => c.parameters[0].payload).join();

{ const w = await world([order()]).run(177); const o = order();
  ck('the Tilbury order: shop reminded once, 10-15 min after it was placed', w.meta.length === 1 && w.first >= 10 && w.first < 15, [w.meta.length, w.first]);
  ck('... you are texted once, 15-20 min after', w.twilio.length === 1 && w.told >= 15 && w.told < 20, [w.twilio.length, w.told]);
  ck('... the reminder says so, and still has Accept and Reject for this order', params(w.meta[0])[0] === 'b6380f - REMINDER: still not accepted' && buttons(w.meta[0]) === `ACCEPT:${o.id},REJECT:${o.id}` && w.meta[0].to === '447700900111', w.meta);
  ck('... the text names the shop, order, money and wait', w.twilio[0].To === OWNER && w.twilio[0].Body === `MealDrop: Tilbury Chicken has not accepted order #b6380f. £22.75 delivery, PAID by card, waiting ${w.told} min. Shop: 07700900111.`, w.twilio);
  ck('... and it shows in the app, and in the message log', w.db.Notification.length === 1 && w.db.Notification[0].message === w.twilio[0].Body && w.db.SmsLog.filter((r) => r.type === 'other').length === 1 && w.db.SmsLog.filter((r) => r.type === 'restaurant_alert').length === 1, w.db.Notification);
  ck('nothing about customers is in the reply anyone can ask for', !/Milton|0770|22\.75|b6380f/.test(JSON.stringify(w.last)), w.last); }
{ const w = world([order()]); await w.run(7); ck('under 10 minutes: nothing', !w.meta.length && !w.twilio.length, w.meta);
  await w.run(12, 12); w.db.Order[0].status = 'confirmed'; await w.run(60, 17); ck('accepted after the reminder: you are not texted', w.meta.length === 1 && !w.twilio.length, w.twilio); }
{ const w = world([]); await w.run(2); const r0 = w.reads; w.reads = 0; w.writes = 0; await w.sweep(); ck('no orders waiting: one extra read, no extra writes', w.reads <= 2 && w.writes === 1, [r0, w.reads, w.writes]); }
for (const [src, want] of [['pos', 0], ['third_party', 0], ['kiosk', 0], ['qr', 0], [null, 1], ['ai_phone', 1], ['whatsapp', 1]]) { const w = await world([order({ order_source: src })]).run(40); ck(`order from ${src}: ${want ? 'watched' : 'left alone'}`, w.meta.length === want && w.twilio.length === want, [w.meta.length, w.twilio.length]); }
{ const w = await world([order({ created_date: new Date(T0 - 34 * 86400000).toISOString() }), order({ id: 'x'.repeat(18) + 'yyyyyy', created_date: new Date(T0 - 181 * MIN).toISOString() })]).run(60); ck("last month's order and one over 3 hours old: silent", !w.meta.length && !w.twilio.length, w.twilio); }
{ const w = await world([order({ payment_status: 'failed_payment' })]).run(60); ck('payment failed: nothing to accept', !w.meta.length && !w.twilio.length); }
{ const w = await world([order({ payment_method: 'cash', payment_status: 'payment_confirmed', order_type: 'collection', order_number: 'C-602118' })]).run(40); ck('cash is never called paid', w.twilio[0]?.Body.includes('order C-602118. £22.75 collection, not paid yet, waiting'), w.twilio); }
{ const w = await world([order()], [shop({ alert_phone: null, whatsapp_alerts_enabled: false })]).run(60); ck('shop with no alert number: you are still texted, and told why', !w.meta.length && w.twilio.length === 1 && w.twilio[0].Body.endsWith('No phone number is set for this shop. It gets no order alerts.'), w.twilio); }
{ const w = await world([order()], [shop({ whatsapp_alerts_enabled: false, sms_alerts_enabled: true })]).run(60); ck('shop on SMS alerts: reminded by SMS, once', w.sms.length === 1 && /^REMINDER: order #b6380f is still not accepted\. £22\.75 delivery, PAID by card/.test(w.sms[0].message) && w.sms[0].aiCoreKey === KEY && !w.meta.length, w.sms); }
{ const w = world([order()], undefined, { metaDown: true }); await w.run(22); ck('WhatsApp refuses: tried again, and your text says it failed', !w.meta.length && w.twilio[0]?.Body.endsWith('The reminder to the shop failed.'), w.twilio);
  await w.run(90, 27); ck('... at most three tries', Object.values(JSON.parse(w.db.SystemSettings.find((r) => r.setting_key === 'missed_order_alerts').setting_value))[0].shop_tries === 3 && w.twilio.length === 1, w.db.SystemSettings); }
{ const w = world([order()], undefined, { metaDown: true }); await w.run(12); w.opt.metaDown = false; await w.run(40, 17); ck('WhatsApp back 5 minutes later: the shop is reminded then', w.meta.length === 1 && w.first === 17, [w.meta.length, w.first]); }
{ const w = await world([order()], undefined, { metaUnknown: true }).run(60); ck('WhatsApp outcome unknown: not sent twice', w.db.SmsLog.filter((r) => r.status === 'uncertain').length === 1, w.db.SmsLog); }
{ const w = world([order()], undefined, { twilioDown: true }); await w.run(17); w.opt.twilioDown = false; await w.run(60, 22); ck('your text fails: tried again 5 minutes later, then once only', w.twilio.length === 1 && w.told === 22, [w.twilio.length, w.told]); }
{ const w = await world([order()], undefined, { env: { MISSED_ORDER_ALERT_PHONE: undefined } }).run(60); ck('no number set: told in the app only, once', !w.twilio.length && w.db.Notification.length === 1 && w.meta.length === 1, w.db.Notification); }
{ const w = await world([order()], undefined, { httpsmsDown: true }).run(60); ck('the text checks being down does not stop it', w.meta.length === 1 && w.twilio.length === 1); }
{ const w = await world([order()], undefined, { breakOrders: true }).run(20); ck('and a fault in this does not stop the text checks', w.last.success === true && w.last.missed.error === true && w.last.httpsms.online === true, w.last); }
{ const w = world([order()]); await w.run(12); w.clock.t = T0 + 17 * MIN; await Promise.all([w.sweep(), w.sweep(), w.sweep()]); ck('three runs at the same moment: one text', w.twilio.length === 1 && w.meta.length === 1, w.twilio);
  const v = world([order()]); v.clock.t = T0 + 17 * MIN; v.db.SystemSettings.push({ id: 's1', setting_key: 'missed_order_alerts', setting_value: '{}' }); await Promise.all([v.sweep(), v.sweep(), v.sweep()]); ck('... and one reminder', v.meta.length === 1 && v.twilio.length === 1, [v.meta.length, v.twilio.length]); }
{ const w = world([order()]); w.db.SystemSettings.push({ id: 's1', setting_key: 'missed_order_alerts', setting_value: JSON.stringify({ [order().id]: { shop: 'sending', shop_tries: 1, owner: 'sending', owner_tries: 1, at: new Date(T0 + 15 * MIN).toISOString() } }) }); await w.run(17, 17); ck('a run that died part-way: left alone while it may still be working', !w.meta.length && !w.twilio.length); await w.run(60, 22); ck('... then picked up', w.meta.length === 1 && w.twilio.length === 1); }
{ const many = Array.from({ length: 6 }, (_, i) => order({ id: `aaaaaaaaaaaaaaaaaa00000${i}`, created_date: new Date(T0 + i * 1000).toISOString() })); const w = await world(many).run(60); ck('six orders at a closed shop: six reminders, ONE text', w.meta.length === 6 && w.twilio.length === 1 && /^MealDrop: 6 orders not accepted\. .*; and 2 more\.$/.test(w.twilio[0].Body) && w.twilio[0].Body.length <= 480, w.twilio); }
{ const w = await world([order()], [shop({ name: 'Metro’s Greys(S)' })]).run(20); ck("curly apostrophe sent as a plain one", w.twilio[0]?.Body.includes("Metro's Greys(S)"), w.twilio); }
{ const w = world([order()], undefined, { oldSender: true }); await w.run(12); ck('the sender only says "already alerted": NOT counted as a reminder (seen live 26 Dec)', w.last.missed.shop_reminded === 0 && !w.meta.length, w.last); w.opt.oldSender = false; await w.run(40, 17); ck('... and it is sent 5 minutes later', w.meta.length === 1 && w.first === 17, [w.meta.length, w.first]); }
// Scheduled orders: placed at 16:03 for later.
const sched = async (scheduled_for, s, to = 600) => world([order({ is_scheduled: true, scheduled_for })], [s || shop()]).run(to);
{ const w = await sched('2026-12-26T20:00'); ck('for 20:00: silent until 19:00, shop from 19:10, you from 19:15', w.first >= 187 && w.first < 193 && w.told >= 192 && w.told < 198 && w.meta.length === 1 && w.twilio.length === 1, [w.first, w.told]); ck('... the text says when it is due', w.twilio[0]?.Body.includes(', due 20:00.'), w.twilio); }
{ const w = await sched('2026-12-26T16:30'); ck('due within the hour: counts from when it was placed', w.first === 12 && w.told === 17, [w.first, w.told]); }
{ const w = await sched('2026-12-27T01:30', shop({ country: 'LK', timezone: 'Asia/Colombo', alert_phone: '0771234567' })); ck("Sri Lanka: 01:30 is the shop's clock (20:00 UTC), and rupees", w.first >= 187 && w.first < 193 && w.twilio[0]?.Body.includes('due 01:30') && w.twilio[0].Body.includes('Rs 22.75'), [w.first, w.twilio]); }
{ const w = await sched('soon'); ck('no usable time: counts from when it was placed', w.first === 12 && w.told === 17, [w.first, w.told]); }
// The reminder itself
{ const w = world([order()]); const r = await w.call('sendWhatsAppOrder', { order_id: order().id }); const again = await w.call('sendWhatsAppOrder', { order_id: order().id }); ck('the first alert is unchanged, once', r.data.success && again.data.duplicate && params(w.meta[0])[0] === 'b6380f' && w.meta.length === 1 && w.db.SmsLog[0].message.startsWith('🍽️ *New Order #b6380f*'), w.meta);
  const outsider = await w.call('sendWhatsAppOrder', { order_id: order().id, reminder: true }); ck('a stranger asking for a reminder gets nothing', outsider.data.duplicate && w.meta.length === 1, outsider);
  await w.call('sendWhatsAppOrder', { order_id: order().id, reminder: true, aiCoreKey: KEY }); const twice = await w.call('sendWhatsAppOrder', { order_id: order().id, reminder: true, aiCoreKey: KEY }); ck('a real reminder goes after the first alert, once', w.meta.length === 2 && twice.data.duplicate, w.meta); }
const good = results.filter(Boolean).length; REAL(`${good}/${results.length} missed-order checks correct`); process.exit(good === results.length ? 0 : 1);
