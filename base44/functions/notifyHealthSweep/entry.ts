/**
 * notifyHealthSweep — notification safety net (Phase 2, 6 Dec 2026). Runs every 5 minutes.
 * =====================================================================================
 * 0. Orders nobody has accepted (26 Dec 2026)
 *    A paid order waited 5 hours at Tilbury Chicken: the shop got one WhatsApp message and
 *    nothing else told anyone. An order still waiting after 10 minutes sends the shop a
 *    second alert; after 15 minutes MealDrop is texted (MISSED_ORDER_ALERT_PHONE) and told
 *    in the app. Each happens once per order. This runs first and on its own, so a fault in
 *    the text checks below can never stop it.
 *
 * 1. httpSMS phone health
 *    Reads the phone's latest heartbeat from httpSMS (GET /v1/heartbeats?owner=HTTPSMS_FROM).
 *    No heartbeat for 15 minutes = offline. The state is kept in SystemSettings
 *    ('httpsms_health'); sendSMS reads it and goes straight to Twilio while the phone is
 *    offline, instead of queueing texts that only fall back once httpSMS expires them.
 *    Going offline / coming back online alerts Super Admin (in-app, plus an SMS to
 *    ADMIN_ALERT_PHONE if that secret is set) - once per change, not every run.
 *
 * 2. Stuck httpSMS texts
 *    Texts httpSMS accepted ('pending' / 'uncertain') with no outcome after 20 minutes, while
 *    the phone is offline, are claimed atomically (status -> expired, fallback_status ->
 *    pending, the same claim the httpSMS webhook uses, so only one of them can send) and
 *    sent by Twilio. Only texts from the last 45 minutes: older ones are history, not news.
 *    While the phone is online nothing is swept - the webhook reports those texts.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const LOG = '[notifyHealthSweep]';
// The phone checks in roughly every 15-30 min (seen 6 Dec: 14 and 27 min gaps), so 15 min
// flapped offline/online all evening. 45 min = a real outage.
const OFFLINE_AFTER_MIN = 45;
const STUCK_AFTER_MIN = 20;
// Order updates go stale fast: a text older than this is no longer worth sending late.
// (Was 3 h; the first run on 6 Dec re-sent 4 texts up to ~45 min old.)
const SWEEP_WINDOW_H = 0.75;
const HEALTH_KEY = 'httpsms_health';

function regionTwilioFrom(country) {
    const c = String(country || '').trim().toUpperCase();
    if (!c || c === 'GB') return Deno.env.get('TWILIO_PHONE_NUMBER') || '';
    return Deno.env.get(`TWILIO_PHONE_NUMBER_${c}`) || Deno.env.get('TWILIO_PHONE_NUMBER') || '';
}

async function twilioSend(to, body, from) {
    const sid = Deno.env.get('TWILIO_ACCOUNT_SID');
    const token = Deno.env.get('TWILIO_AUTH_TOKEN');
    if (!sid || !token || !from) return { ok: false, error: 'Twilio not configured', notConfigured: true };
    try {
        const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
            method: 'POST',
            headers: { Authorization: `Basic ${btoa(`${sid}:${token}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ To: to, From: from, Body: body }),
        });
        const d = await r.json().catch(() => ({}));
        return r.ok && d.sid ? { ok: true, id: d.sid } : { ok: false, error: `Twilio ${d.code || r.status}: ${d.message || ''}`.slice(0, 300) };
    } catch (e) {
        return { ok: false, error: `Twilio network error: ${e.message}` };
    }
}

async function latestHeartbeat() {
    const key = Deno.env.get('HTTPSMS_API_KEY');
    const owner = Deno.env.get('HTTPSMS_FROM');
    if (!key || !owner) return { configured: false };
    try {
        const r = await fetch(`https://api.httpsms.com/v1/heartbeats?owner=${encodeURIComponent(owner)}&limit=1&skip=0`, {
            headers: { 'x-api-key': key, Accept: 'application/json' },
        });
        if (!r.ok) return { configured: true, error: `HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}` };
        const d = await r.json();
        const hb = (d?.data || [])[0];
        return { configured: true, owner, at: hb?.timestamp || hb?.created_at || null };
    } catch (e) {
        return { configured: true, error: e.message };
    }
}

async function tellAdminsInApp(base44, title, message) {
    const db = base44.asServiceRole.entities;
    try {
        const admins = await db.User.filter({ role: 'admin' });
        for (const a of admins) {
            if (!a.email) continue;
            await db.Notification.create({ user_email: a.email, title, message, type: 'system_alert', is_read: false }).catch(() => {});
        }
    } catch (e) { console.warn(`${LOG} in-app alert failed:`, e?.message); }
}

async function alertAdmins(base44, title, message) {
    await tellAdminsInApp(base44, title, message);
    const phone = Deno.env.get('ADMIN_ALERT_PHONE');
    if (phone) {
        // Straight to Twilio: the alert is usually ABOUT httpSMS being down.
        const res = await twilioSend(phone, `MealDrop: ${title}. ${message}`.slice(0, 320), regionTwilioFrom('GB'));
        if (!res.ok) console.warn(`${LOG} admin SMS failed:`, res.error);
    }
}

// region-clock:start
// SYNC RULE: server copy of getRestaurantTimeZone (src/lib/region.js).
// Every copy must be identical to scripts/region-clock.snippet.js;
// scripts/check-region.mjs enforces it and compares it with region.js.
const REGION_CLOCK = { GB: 'Europe/London', LK: 'Asia/Colombo' };
function regionClockTz(restaurant) {
    const tz = typeof restaurant?.timezone === 'string' ? restaurant.timezone.trim() : '';
    if (tz && tz.toUpperCase() !== 'UTC') {
        try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return tz; } catch (_) { /* fall through */ }
    }
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return REGION_CLOCK[c] || 'Europe/London';
}
// region-clock:end
// region-money:start
// SYNC RULE: server copy of formatMoney (src/lib/money.js). Every copy must be
// identical to scripts/region-money.snippet.js; scripts/check-region.mjs
// enforces it and compares the answers with money.js. GB text is exactly the
// old `£${x.toFixed(2)}`; other countries: "Rs 1,250.00".
const REGION_MONEY = { GB: { symbol: '£', locale: 'en-GB', decimals: 2 }, LK: { symbol: 'Rs', locale: 'en-LK', decimals: 2 } };
function regionMoney(amount, restaurantOrCountry) {
    const raw = typeof restaurantOrCountry === 'string' ? restaurantOrCountry : restaurantOrCountry?.country;
    const c = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    const r = REGION_MONEY[c] || REGION_MONEY.GB;
    if (r === REGION_MONEY.GB) return amount === null || amount === undefined ? '£' : `£${amount.toFixed(2)}`;
    if (amount === null || amount === undefined) return r.symbol;
    const n = Number(amount);
    const text = Number.isFinite(n) ? n.toLocaleString(r.locale, { minimumFractionDigits: r.decimals, maximumFractionDigits: r.decimals }) : String(amount);
    return `${r.symbol} ${text}`;
}
// region-money:end

// ── 0. Orders nobody has accepted ───────────────────────────────────────────
const SHOP_AFTER_MIN = 10;
const OWNER_AFTER_MIN = 15;
const STOP_AFTER_MIN = 180;          // older than this is history: never text about last week's order
const SCHEDULED_LEAD_MIN = 60;       // an order for later only becomes urgent an hour before it is due
const MAX_TRIES = 3;
const MISSED_KEY = 'missed_order_alerts';
// Keep in step with sendWhatsAppOrder: these are already in the shop's hands.
const NOT_FOR_ACCEPTING = ['pos', 'third_party', 'kiosk', 'qr'];

const asUtcMs = (v) => Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(String(v ?? '')) ? v : `${v}Z`);
function zoneOffsetMs(t, timeZone) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
    const g = (k) => Number(parts.find((p) => p.type === k).value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - t;
}
/** When a scheduled order is due. Saved without a zone: it is the shop's own clock. */
function dueMs(order, restaurant) {
    const v = String(order.scheduled_for || '');
    if (!order.is_scheduled || !v) return NaN;
    if (/(?:Z|[+-]\d\d:?\d\d)$/i.test(v)) return Date.parse(v);
    const wall = Date.parse(`${v}Z`);
    if (!Number.isFinite(wall)) return NaN;
    const tz = regionClockTz(restaurant);
    const t = wall - zoneOffsetMs(wall, tz);
    return wall - zoneOffsetMs(t, tz);
}
/** The moment the shop should have started answering. */
function waitingSince(order, restaurant) {
    const placed = asUtcMs(order.created_date);
    const due = dueMs(order, restaurant);
    return Number.isFinite(due) ? Math.max(placed, due - SCHEDULED_LEAD_MIN * 60000) : placed;
}

const orderName = (o) => o.order_number || `#${String(o.id).slice(-6)}`;
const paymentWords = (o) => (!['cash', 'pay_at_counter'].includes(o.payment_method) && ['payment_confirmed', 'paid_card'].includes(o.payment_status) ? 'PAID by card' : 'not paid yet');
function howLong(order, restaurant, waited) {
    const due = dueMs(order, restaurant);
    if (!Number.isFinite(due)) return `waiting ${waited} min`;
    return `due ${new Intl.DateTimeFormat('en-GB', { timeZone: regionClockTz(restaurant), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(due))}`;
}
function ownerText(list) {
    const shop = (x) => String(x.restaurant?.name || x.order.restaurant_name || 'A restaurant').trim();
    const money = (x) => regionMoney(Number(x.order.total) || 0, x.restaurant);
    if (list.length === 1) {
        const x = list[0];
        const phone = x.restaurant?.phone || x.restaurant?.alert_phone;
        return `MealDrop: ${shop(x)} has not accepted order ${orderName(x.order)}. ${money(x)} ${String(x.order.order_type || 'order').replace(/_/g, ' ')}, ${paymentWords(x.order)}, ${howLong(x.order, x.restaurant, x.waited)}. `
            + (phone ? `Shop: ${phone}.` : 'No phone number is set for this shop.')
            + (x.shop === 'failed' ? ' The reminder to the shop failed.' : x.shop === 'none' ? ' It gets no order alerts.' : '');
    }
    const shown = list.slice(0, 4).map((x) => `${shop(x)} ${orderName(x.order)} ${money(x)} ${paymentWords(x.order) === 'PAID by card' ? 'PAID' : 'unpaid'}, ${howLong(x.order, x.restaurant, x.waited)}`);
    return `MealDrop: ${list.length} orders not accepted. ${shown.join('; ')}${list.length > 4 ? `; and ${list.length - 4} more` : ''}.`;
}

/** Second alert to the shop, on the channel it already uses. 'sent' | 'none' | 'gone' | 'failed' */
async function remindShop(base44, order, restaurant) {
    const aiCoreKey = Deno.env.get('AI_CORE_API_KEY') || '';
    if (!restaurant?.alert_phone || !(restaurant.whatsapp_alerts_enabled || restaurant.sms_alerts_enabled)) return 'none';
    const read = async (fn, payload) => {
        try { const res = await base44.asServiceRole.functions.invoke(fn, { ...payload, aiCoreKey }); return res?.data ?? res; }
        catch (e) { return e?.response?.data || e?.data || { error: e?.message || String(e) }; }
    };
    const res = restaurant.whatsapp_alerts_enabled
        ? await read('sendWhatsAppOrder', { order_id: order.id, reminder: true })
        : await read('sendSMS', {
            to: restaurant.alert_phone, orderId: order.id, restaurantId: restaurant.id, restaurantName: restaurant.name, smsType: 'restaurant_alert',
            message: `REMINDER: order ${orderName(order)} is still not accepted. ${regionMoney(Number(order.total) || 0, restaurant)} ${order.order_type || ''}, ${paymentWords(order)}. Open your MealDrop dashboard to accept it.`,
        });
    if (res?.skipped) return 'gone';                         // accepted or rejected in the meantime
    // WhatsApp must say it was the REMINDER: an older copy of the sender answers "already
    // alerted" with success, and counting that would hide that nothing was sent.
    const reminded = !restaurant.whatsapp_alerts_enabled || res?.reminder === true;
    if (reminded && (res?.success || res?.uncertain)) return 'sent';   // unknown outcome: never risk sending it twice
    console.error(`${LOG} shop reminder failed for ${orderName(order)}:`, JSON.stringify(res).slice(0, 300));
    return 'failed';
}

async function missedOrders(base44, now) {
    const db = base44.asServiceRole.entities;
    const out = { waiting: 0, shop_reminded: 0, owner_told: 0 };
    const pending = (await db.Order.filter({ status: 'pending' }, '-created_date', 200))
        .filter((o) => !NOT_FOR_ACCEPTING.includes(o.order_source) && !['failed_payment', 'cancelled_payment'].includes(o.payment_status)
            && (o.is_scheduled || now - asUtcMs(o.created_date) >= SHOP_AFTER_MIN * 60000));
    if (!pending.length) return out;                         // the usual case: one read, nothing else

    const shops = new Map();
    const late = [];
    for (const order of pending) {
        if (!order.is_scheduled && now - asUtcMs(order.created_date) > STOP_AFTER_MIN * 60000) continue;
        if (!shops.has(order.restaurant_id)) shops.set(order.restaurant_id, (await db.Restaurant.filter({ id: order.restaurant_id }).catch(() => []))[0] || null);
        const restaurant = shops.get(order.restaurant_id);
        const waited = Math.floor((now - waitingSince(order, restaurant)) / 60000);
        if (waited >= SHOP_AFTER_MIN && waited <= STOP_AFTER_MIN) late.push({ order, restaurant, waited });
    }
    out.waiting = late.length;
    if (!late.length) return out;

    const row = (await db.SystemSettings.filter({ setting_key: MISSED_KEY }))[0];
    let done = {};
    try { done = JSON.parse(row?.setting_value || '{}') || {}; } catch (_) { done = {}; }
    const at = new Date(now).toISOString();
    const next = Object.fromEntries(Object.entries(done).filter(([, d]) => now - Date.parse(d?.at) < 12 * 3600000));
    const todo = [];
    for (const x of late) {
        const d = { ...(next[x.order.id] || {}) };
        // 'sending' that never became an outcome: that run died part-way, so try again.
        const open = (v) => !v || (v === 'sending' && now - Date.parse(d.at) > 4 * 60000);
        x.remind = open(d.shop) && (d.shop_tries || 0) < MAX_TRIES;
        x.tell = x.waited >= OWNER_AFTER_MIN && open(d.owner) && (d.owner_tries || 0) < MAX_TRIES;
        if (!x.remind && !x.tell) continue;
        x.shop = d.shop || null;
        if (x.remind) { d.shop = 'sending'; d.shop_tries = (d.shop_tries || 0) + 1; }
        if (x.tell) { d.owner = 'sending'; d.owner_tries = (d.owner_tries || 0) + 1; }
        next[x.order.id] = { ...d, at };
        todo.push(x);
    }
    if (!todo.length) return out;

    // Written down BEFORE anything is sent, and only if nobody else changed it since it was
    // read: two runs at once can never both send.
    let saved = JSON.stringify(next);
    if (row) {
        const claim = await db.SystemSettings.updateMany({ id: row.id, setting_value: row.setting_value }, { $set: { setting_value: saved } });
        if (!(claim?.updated > 0)) { console.log(`${LOG} missed orders: another run has it`); return out; }
    }
    const id = row?.id || (await db.SystemSettings.create({ setting_key: MISSED_KEY, setting_value: saved, description: 'Which waiting orders the shop and MealDrop have been warned about. Written by notifyHealthSweep.' }))?.id;

    for (const x of todo.filter((t) => t.remind)) {
        x.shop = await remindShop(base44, x.order, x.restaurant);
        next[x.order.id].shop = x.shop === 'failed' ? null : x.shop;
        if (x.shop === 'sent') out.shop_reminded++;
    }
    const tell = todo.filter((t) => t.tell && t.shop !== 'gone');
    if (tell.length) {
        // Plain quotes: one curly apostrophe in a shop's name more than doubles the price of a text.
        const text = ownerText(tell).replace(/[\u2018\u2019]/g, "'").slice(0, 480);
        await tellAdminsInApp(base44, tell.length === 1 ? 'Order not accepted' : `${tell.length} orders not accepted`, text);
        const phone = Deno.env.get('MISSED_ORDER_ALERT_PHONE');
        // Straight to Twilio, like the other admin texts: this one must not wait in a queue.
        const res = phone ? await twilioSend(phone, text, regionTwilioFrom('GB')) : { ok: true, inAppOnly: true };
        if (!phone) console.warn(`${LOG} MISSED_ORDER_ALERT_PHONE is not set - told in the app only`);
        else await db.SmsLog.create({ channel: 'sms', restaurant_id: tell[0].order.restaurant_id || null, restaurant_name: tell[0].restaurant?.name || null, to: phone, message: text,
            order_id: tell[0].order.id, status: res.ok ? 'sent' : 'failed', type: 'other', provider: 'twilio', provider_message_id: res.id || null, message_sid: res.id || null,
            failure_reason: res.ok ? null : res.error, idempotency_key: `missed_owner_${tell[0].order.id}_${next[tell[0].order.id].owner_tries}` }).catch((e) => console.error(`${LOG} log failed:`, e?.message));
        for (const x of tell) next[x.order.id].owner = res.ok ? 'sent' : null;
        if (res.ok) out.owner_told = tell.length; else console.error(`${LOG} missed-order text failed:`, res.error);
    }
    for (const x of todo.filter((t) => t.tell && t.shop === 'gone')) next[x.order.id].owner = 'gone';
    // What failed is left open, so the next run tries it again.
    if (id) await db.SystemSettings.updateMany({ id, setting_value: saved }, { $set: { setting_value: JSON.stringify(next) } }).catch((e) => console.error(`${LOG} missed orders: could not save the outcome:`, e?.message));
    return out;
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const db = base44.asServiceRole.entities;
        const now = Date.now();
        const out = {};

        // ── 0. Orders nobody has accepted ──
        try { out.missed = await missedOrders(base44, now); }
        catch (e) { out.missed = { error: true }; console.error(`${LOG} missed orders failed:`, e?.message || e); }

        // ── 1. httpSMS health ──
        const hb = await latestHeartbeat();
        const settingRow = (await db.SystemSettings.filter({ setting_key: HEALTH_KEY }).catch(() => []))[0];
        let prev = {};
        try { prev = JSON.parse(settingRow?.setting_value || '{}'); } catch (_) { prev = {}; }

        let online = prev.online ?? true;
        if (hb.configured && !hb.error) {
            const ageMin = hb.at ? (now - new Date(hb.at).getTime()) / 60000 : Infinity;
            online = ageMin <= OFFLINE_AFTER_MIN;
        } // a failed lookup keeps the previous state rather than guessing

        const state = {
            online, owner: hb.owner || prev.owner || null, last_heartbeat: hb.at || prev.last_heartbeat || null,
            checked_at: new Date(now).toISOString(), lookup_error: hb.error || null,
            changed_at: online !== (prev.online ?? true) ? new Date(now).toISOString() : (prev.changed_at || null),
        };
        const value = JSON.stringify(state);
        if (settingRow) await db.SystemSettings.update(settingRow.id, { setting_value: value });
        else await db.SystemSettings.create({ setting_key: HEALTH_KEY, setting_value: value, description: 'httpSMS phone health, written every 5 min by notifyHealthSweep. sendSMS skips httpSMS while online=false.' });

        if (hb.configured && !hb.error && online !== (prev.online ?? true)) {
            await alertAdmins(base44,
                online ? 'httpSMS phone back online' : 'httpSMS phone offline',
                online
                    ? `${state.owner} is sending texts again.`
                    : `No heartbeat from ${state.owner} since ${state.last_heartbeat || 'ever'}. Texts are going through Twilio until it is back.`);
        }
        out.httpsms = state;

        // ── 2. Stuck httpSMS texts (only while the phone is offline) ──
        out.swept = 0;
        if (!online) {
            const since = new Date(now - SWEEP_WINDOW_H * 3600 * 1000).toISOString().replace('Z', '');
            const rows = [];
            for (const status of ['pending', 'uncertain']) {
                rows.push(...await db.SmsLog.filter({ provider: 'httpsms', status, created_date: { $gte: since } }, '-created_date', 100).catch(() => []));
            }
            for (const row of rows) {
                if (now - new Date(row.created_date).getTime() < STUCK_AFTER_MIN * 60000) continue;
                if (row.fallback_status && row.fallback_status !== 'none') continue;
                // Atomic claim - the same one handleHttpsmsWebhook uses
                const claim = await db.SmsLog.updateMany(
                    { id: row.id, status: row.status },
                    { $set: { status: 'expired', fallback_status: 'pending', failure_reason: `No outcome after ${STUCK_AFTER_MIN} min while the httpSMS phone was offline` } },
                ).catch(() => null);
                if (!claim || !(claim.updated > 0)) continue;

                let country = 'GB';
                try {
                    const rid = row.restaurant_id || (await db.Order.filter({ id: row.order_id }).catch(() => []))[0]?.restaurant_id;
                    if (rid) country = (await db.Restaurant.filter({ id: rid }).catch(() => []))[0]?.country || 'GB';
                } catch (_) { /* GB */ }
                const res = await twilioSend(row.to, row.message, regionTwilioFrom(country));
                await db.SmsLog.update(row.id, { fallback_status: res.ok ? 'sent' : (res.notConfigured ? 'skipped' : 'failed') }).catch(() => {});
                await db.SmsLog.create({ channel: 'sms',
                    restaurant_id: row.restaurant_id || null, restaurant_name: row.restaurant_name || null,
                    to: row.to, message: row.message, order_id: row.order_id || null,
                    status: res.ok ? 'sent' : (res.notConfigured ? 'simulated' : 'failed'),
                    type: row.type || 'customer_notification', provider: res.notConfigured ? 'none' : 'twilio',
                    provider_message_id: res.id || null, message_sid: res.id || null, is_fallback: true,
                    failure_reason: res.ok ? 'Swept: httpSMS phone offline' : res.error,
                    idempotency_key: row.idempotency_key || null,
                    fallback_status: res.ok ? 'sent' : 'failed',
                }).catch((e) => console.error(`${LOG} log failed:`, e?.message));
                out.swept++;
            }
        }

        console.log(`${LOG} ${JSON.stringify(out).slice(0, 500)}`);
        return Response.json({ success: true, ...out });
    } catch (e) {
        console.error(`${LOG} error:`, e?.message || e);
        return Response.json({ error: e?.message || 'sweep failed' }, { status: 500 });
    }
});
