/**
 * notifyHealthSweep — notification safety net (Phase 2, 6 Dec 2026). Runs every 5 minutes.
 * =====================================================================================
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

async function alertAdmins(base44, title, message) {
    const db = base44.asServiceRole.entities;
    try {
        const admins = await db.User.filter({ role: 'admin' });
        for (const a of admins) {
            if (!a.email) continue;
            await db.Notification.create({ user_email: a.email, title, message, type: 'system_alert', is_read: false }).catch(() => {});
        }
    } catch (e) { console.warn(`${LOG} in-app alert failed:`, e?.message); }
    const phone = Deno.env.get('ADMIN_ALERT_PHONE');
    if (phone) {
        // Straight to Twilio: the alert is usually ABOUT httpSMS being down.
        const res = await twilioSend(phone, `MealDrop: ${title}. ${message}`.slice(0, 320), regionTwilioFrom('GB'));
        if (!res.ok) console.warn(`${LOG} admin SMS failed:`, res.error);
    }
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        const db = base44.asServiceRole.entities;
        const now = Date.now();
        const out = {};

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
