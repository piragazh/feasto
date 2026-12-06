/**
 * notifyReport — message report for Super Admin (6 Dec 2026)
 * ==========================================================
 * POST { action: 'report', from?: 'YYYY-MM-DD', to?: 'YYYY-MM-DD' }
 *   Per restaurant and in total: messages by channel (SMS / WhatsApp) and provider
 *   (httpSMS, Twilio, Meta), how many were delivered / failed / fallbacks, and an
 *   ESTIMATED cost from the rates below. Also returns the httpSMS phone health.
 * POST { action: 'set_rates', rates: { httpsms, twilio_sms, twilio_whatsapp, whatsapp_meta } }
 *   Pence per message, kept in SystemSettings 'message_cost_pence'.
 * Super Admin only.
 *
 * Accepted = sent, delivered, or still pending/uncertain at the provider (those are usually
 * charged). Failed / expired / simulated are not counted as cost.
 */
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

const RATES_KEY = 'message_cost_pence';
// twilio_sms matches the CRM's default SMS rate. The others start at 0 until set on the report.
const DEFAULT_RATES = { httpsms: 0, twilio_sms: 4, twilio_whatsapp: 0, whatsapp_meta: 0 };
const ACCEPTED = ['sent', 'delivered', 'pending', 'uncertain'];
const MAX_ROWS = 10000;

function channelOf(r) {
    if (r.channel) return r.channel;
    if (r.provider === 'whatsapp_meta') return 'whatsapp';
    if (String(r.idempotency_key || '').startsWith('wa_')) return 'whatsapp';
    if (/whatsapp/i.test(String(r.error_details || ''))) return 'whatsapp';
    return 'sms';
}
function lane(r) {
    const ch = channelOf(r);
    if (r.provider === 'whatsapp_meta') return 'whatsapp_meta';
    if (r.provider === 'httpsms') return 'httpsms';
    if (r.provider === 'twilio' || (!r.provider && r.status !== 'simulated')) return ch === 'whatsapp' ? 'twilio_whatsapp' : 'twilio_sms';
    return 'none';
}
function emptyRow(id, name) {
    return {
        restaurant_id: id, restaurant_name: name, total: 0, sms: 0, whatsapp: 0,
        httpsms: 0, twilio_sms: 0, twilio_whatsapp: 0, whatsapp_meta: 0,
        delivered: 0, failed: 0, fallbacks: 0, cost_pence: 0,
    };
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);
        let user = null;
        try { user = await base44.auth.me(); } catch (_) { user = null; }
        if (user?.role !== 'admin') return Response.json({ error: 'Super Admin only' }, { status: 403 });

        const db = base44.asServiceRole.entities;
        const body = await req.json().catch(() => ({}));

        const rateRow = (await db.SystemSettings.filter({ setting_key: RATES_KEY }).catch(() => []))[0];
        let rates = { ...DEFAULT_RATES };
        try { rates = { ...rates, ...JSON.parse(rateRow?.setting_value || '{}') }; } catch (_) { /* defaults */ }

        if (body.action === 'set_rates') {
            const next = {};
            for (const k of Object.keys(DEFAULT_RATES)) next[k] = Math.max(0, Number(body.rates?.[k]) || 0);
            const value = JSON.stringify(next);
            if (rateRow) await db.SystemSettings.update(rateRow.id, { setting_value: value });
            else await db.SystemSettings.create({ setting_key: RATES_KEY, setting_value: value, description: 'Estimated pence per message for the Messages report (notifyReport).' });
            return Response.json({ success: true, rates: next });
        }

        const today = new Date();
        const from = body.from ? new Date(`${body.from}T00:00:00Z`) : new Date(today.getTime() - 30 * 86400000);
        const to = body.to ? new Date(`${body.to}T23:59:59Z`) : today;
        const iso = (d) => d.toISOString().replace('Z', '');

        const rows = [];
        for (let skip = 0; skip < MAX_ROWS; skip += 500) {
            const page = await db.SmsLog.filter({ created_date: { $gte: iso(from), $lte: iso(to) } }, '-created_date', 500, skip);
            rows.push(...page);
            if (page.length < 500) break;
        }

        const byRestaurant = new Map();
        const total = emptyRow(null, 'All restaurants');
        for (const r of rows) {
            const key = r.restaurant_id || '_none';
            if (!byRestaurant.has(key)) byRestaurant.set(key, emptyRow(r.restaurant_id || null, r.restaurant_name || 'No restaurant'));
            const row = byRestaurant.get(key);
            const l = lane(r);
            const accepted = ACCEPTED.includes(r.status);
            for (const t of [row, total]) {
                t.total++;
                t[channelOf(r)]++;
                if (accepted && t[l] !== undefined) t[l]++;
                if (r.status === 'delivered') t.delivered++;
                if (['failed', 'expired'].includes(r.status)) t.failed++;
                if (r.is_fallback) t.fallbacks++;
                if (accepted) t.cost_pence += Number(rates[l]) || 0;
            }
        }

        const healthRow = (await db.SystemSettings.filter({ setting_key: 'httpsms_health' }).catch(() => []))[0];
        let httpsms = null;
        try { httpsms = JSON.parse(healthRow?.setting_value || 'null'); } catch (_) { httpsms = null; }

        return Response.json({
            success: true,
            from: from.toISOString(), to: to.toISOString(),
            rows_read: rows.length, truncated: rows.length >= MAX_ROWS,
            rates, httpsms,
            total,
            restaurants: [...byRestaurant.values()].sort((a, b) => b.total - a.total),
        });
    } catch (e) {
        console.error('[notifyReport]', e?.message || e);
        return Response.json({ error: e?.message || 'report failed' }, { status: 500 });
    }
});
