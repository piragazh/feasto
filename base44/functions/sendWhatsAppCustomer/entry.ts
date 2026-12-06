import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';

// region-mirror:start
// SYNC RULE: server copy of the phone rules in src/lib/region.js + src/lib/phone.js
// (functions cannot import src/). Every copy must be identical to
// scripts/region-mirror.snippet.js; scripts/check-region.mjs enforces it and
// runs this code against src/lib/phone.js.
const REGION_PHONE = {
    GB: { dialCode: '44', trunkPrefix: '0', mobileNational: /^7\d{9}$/ },
    LK: { dialCode: '94', trunkPrefix: '0', mobileNational: /^7\d{8}$/ },
};
function regionCountry(code) {
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    return REGION_PHONE[c] ? c : 'GB';
}
function regionMobileE164(raw, country) {
    const r = REGION_PHONE[regionCountry(country)];
    const text = String(raw ?? '').trim();
    let digits = text.replace(/\D/g, '');
    if (!digits) return null;
    let international = text.startsWith('+');
    if (digits.startsWith('00')) { digits = digits.slice(2); international = true; }
    let n;
    if (international) n = digits.startsWith(r.dialCode) ? digits.slice(r.dialCode.length) : '';
    else if (digits.startsWith(r.dialCode) && r.mobileNational.test(digits.slice(r.dialCode.length))) n = digits.slice(r.dialCode.length);
    else if (r.trunkPrefix && digits.startsWith(r.trunkPrefix)) n = digits.slice(r.trunkPrefix.length);
    else n = digits;
    return r.mobileNational.test(n) ? `+${r.dialCode}${n}` : null;
}
// A country's own sender setting. GB keeps the original secret names; other
// countries add _<CODE> (HTTPSMS_FROM_LK, TWILIO_PHONE_NUMBER_LK, ...).
function regionEnv(name, country) {
    const c = regionCountry(country);
    return Deno.env.get(c === 'GB' ? name : `${name}_${c}`) || '';
}
// The country of the restaurant a message is for: from the restaurant, else
// from the order's restaurant, else GB. Any lookup problem means GB, which is
// exactly how every message was handled before region support.
async function restaurantCountryFor(base44, restaurantId, orderId) {
    try {
        let id = restaurantId;
        if (!id && orderId) {
            const orders = await base44.asServiceRole.entities.Order.filter({ id: orderId });
            id = orders?.[0]?.restaurant_id;
        }
        if (!id) return 'GB';
        const rows = await base44.asServiceRole.entities.Restaurant.filter({ id });
        return regionCountry(rows?.[0]?.country);
    } catch (_) {
        return 'GB';
    }
}
// region-mirror:end

// meta-alerts:start
// MealDrop's WhatsApp alerts number on Meta's Cloud API (+44 7471 413139).
// Same block in sendWhatsAppCustomer and sendWhatsAppOrder - keep them identical.
// Needs secrets WHATSAPP_ALERTS_TOKEN (System User token) and
// WHATSAPP_ALERTS_PHONE_NUMBER_ID. Without them nothing changes: Twilio sends as before.
const META_GRAPH = `https://graph.facebook.com/${Deno.env.get('WHATSAPP_GRAPH_VERSION') || 'v23.0'}`;
function metaAlertsConfig() {
    const token = Deno.env.get('WHATSAPP_ALERTS_TOKEN');
    const phoneId = Deno.env.get('WHATSAPP_ALERTS_PHONE_NUMBER_ID');
    return token && phoneId ? { token, phoneId } : null;
}
// WhatsApp rejects template values containing newlines, tabs or 4+ spaces in a row.
function metaParam(v) {
    return String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 1000) || '-';
}
// definite=false means the result is unknown (network error, 429, 5xx): the message may
// have gone out, so callers must NOT fall back to Twilio (that would send it twice).
async function sendMetaTemplate(cfg, to, name, params, quickReplyPayloads = []) {
    const components = [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: metaParam(p) })) }];
    quickReplyPayloads.forEach((payload, index) => components.push({
        type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }],
    }));
    try {
        const res = await fetch(`${META_GRAPH}/${cfg.phoneId}/messages`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                messaging_product: 'whatsapp', recipient_type: 'individual', to: String(to).replace(/\D/g, ''), type: 'template',
                template: { name, language: { code: Deno.env.get('WHATSAPP_ALERTS_TEMPLATE_LANG') || 'en_GB' }, components },
            }),
        });
        const data = await res.json().catch(() => ({}));
        const id = data?.messages?.[0]?.id;
        if (res.ok && id) return { ok: true, id };
        const error = `Meta ${data?.error?.code || res.status}: ${data?.error?.message || 'send failed'}`.slice(0, 300);
        return { ok: false, definite: !(res.ok || res.status === 429 || res.status >= 500), error };
    } catch (e) {
        return { ok: false, definite: false, error: `Meta network error: ${e.message}` };
    }
}
// meta-alerts:end

// Approved Meta templates on the alerts number, by order status (same variables as TEMPLATE_MAP).
const META_STATUS_TEMPLATES = {
    received: 'mealdrop_order_received',      // {{1}} order number, {{2}} restaurant - sent by notifyDispatch on a new order
    confirmed: 'mealdrop_order_confirmed',
    preparing: 'mealdrop_order_preparing',
    out_for_delivery: 'mealdrop_order_out_for_delivery',
    delivered: 'mealdrop_order_delivered',
    ready_for_collection: 'mealdrop_order_ready',
    cancelled: 'mealdrop_order_cancelled',
};

/**
 * Sends a WhatsApp message to a customer for order status updates.
 * Primary: Meta Cloud API from the MealDrop alerts number (META_STATUS_TEMPLATES).
 * Fallback: Twilio Content Templates, only when Meta definitely refused the message.
 * Uses Twilio Content Templates to ensure delivery for business-initiated messages.
 *
 * Template map:
 *   confirmed          → TWILIO_WA_CONFIRMED_SID          vars: {{1}}=orderNumber
 *   preparing          → TWILIO_WA_PREPARING_SID           vars: {{1}}=orderNumber
 *   out_for_delivery   → TWILIO_WA_OUT_FOR_DELIVERY_SID    vars: {{1}}=orderNumber
 *   delivered          → TWILIO_WA_DELIVERED_SID           vars: {{1}}=orderNumber, {{2}}=restaurantName
 *   ready_for_collection → TWILIO_WA_READY_FOR_COLLECTION_SID vars: {{1}}=orderNumber, {{2}}=restaurantName
 *   cancelled          → TWILIO_WA_CANCELLED_SID           vars: {{1}}=orderNumber, {{2}}=rejectionReason
 */

const TEMPLATE_MAP = {
    // No Twilio template for 'received': if Meta refuses it, Twilio sends the text free-form.
    received:              { sid: 'TWILIO_WA_RECEIVED_SID',              vars: (o, r) => ({ "1": o, "2": r }) },
    confirmed:             { sid: 'TWILIO_WA_CONFIRMED_SID',             vars: (o, r) => ({ "1": o }) },
    preparing:             { sid: 'TWILIO_WA_PREPARING_SID',             vars: (o, r) => ({ "1": o }) },
    out_for_delivery:      { sid: 'TWILIO_WA_OUT_FOR_DELIVERY_SID',      vars: (o, r) => ({ "1": o }) },
    delivered:             { sid: 'TWILIO_WA_DELIVERED_SID',             vars: (o, r) => ({ "1": o, "2": r }) },
    ready_for_collection:  { sid: 'TWILIO_WA_READY_FOR_COLLECTION_SID',  vars: (o, r) => ({ "1": o, "2": r }) },
    cancelled:             { sid: 'TWILIO_WA_CANCELLED_SID',             vars: (o, r, reason) => ({ "1": o, "2": reason || 'No reason provided' }) },
};

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);

        const { to, message, orderId, restaurantId, restaurantName, status, orderNumber, rejectionReason, aiCoreKey } = await req.json();

        // Auth (6 Dec 2026 - being signed in is no longer enough): server functions with the
        // internal key, Super Admin, an active manager of this restaurant / order, or the
        // phone on a just-placed order (checked below).
        let isAuthorized = false;
        const internalKey = Deno.env.get('AI_CORE_API_KEY');
        if (internalKey && typeof aiCoreKey === 'string' && aiCoreKey.length === internalKey.length) {
            let diff = 0;
            for (let i = 0; i < internalKey.length; i++) diff |= aiCoreKey.charCodeAt(i) ^ internalKey.charCodeAt(i);
            if (diff === 0) isAuthorized = true;
        }
        if (!isAuthorized) {
            let user = null;
            try { user = await base44.auth.me(); } catch (_) { user = null; }
            if (user?.role === 'admin') isAuthorized = true;
            else if (user) {
                try {
                    let rid = restaurantId || null;
                    if (!rid && orderId) rid = (await base44.asServiceRole.entities.Order.filter({ id: orderId }))?.[0]?.restaurant_id || null;
                    if (rid) {
                        const managers = await base44.asServiceRole.entities.RestaurantManager.filter({ user_email: user.email, is_active: true });
                        isAuthorized = managers.some((m) => m.restaurant_ids?.includes(rid));
                    }
                } catch (e) { console.error('[sendWhatsAppCustomer] manager check failed:', e?.message); }
            }
        }

        if (!isAuthorized && orderId && to) {
            try {
                const orders = await base44.asServiceRole.entities.Order.filter({ id: orderId });
                if (orders.length > 0) {
                    const order = orders[0];
                    const orderAge = Date.now() - new Date(order.created_date).getTime();
                    const normalize = (p) => (p || '').replace(/\D/g, '');
                    if (orderAge < 10 * 60 * 1000 && normalize(to) === normalize(order.phone)) {
                        isAuthorized = true;
                    }
                }
            } catch (_) {}
        }

        if (!isAuthorized) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        if (!to) {
            return Response.json({ error: 'Missing required field: to' }, { status: 400 });
        }

        // The restaurant's country decides the number format (region mirror
        // above). UK restaurants, and any message whose restaurant can't be
        // found, use the original UK rules below unchanged.
        const country = await restaurantCountryFor(base44, restaurantId, orderId);
        const isUk = country === 'GB';

        let cleanPhone;
        if (isUk) {
            // Format UK phone number to E.164
            cleanPhone = to.replace(/[\s\-\(\)]/g, '');
            if (cleanPhone.startsWith('00')) cleanPhone = '+' + cleanPhone.slice(2);
            else if (cleanPhone.startsWith('0')) cleanPhone = '+44' + cleanPhone.slice(1);
            else if (cleanPhone.startsWith('44') && !cleanPhone.startsWith('+')) cleanPhone = '+' + cleanPhone;
            else if (cleanPhone.startsWith('7')) cleanPhone = '+44' + cleanPhone;
            else if (!cleanPhone.startsWith('+')) cleanPhone = '+44' + cleanPhone;

            if (!cleanPhone.match(/^\+447\d{9}$/)) {
                return Response.json({ error: 'Invalid UK mobile number', received: to }, { status: 400 });
            }
        } else {
            cleanPhone = regionMobileE164(to, country);
            if (!cleanPhone) {
                return Response.json({ error: `Invalid mobile number for this restaurant's country (${country})`, received: to }, { status: 400 });
            }
        }

        const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
        const authToken = Deno.env.get('TWILIO_AUTH_TOKEN');
        // WhatsApp is sent from the main (UK) WhatsApp number for every country,
        // unless a country has its own: TWILIO_WHATSAPP_NUMBER_<CODE>.
        const twilioPhone = isUk
            ? Deno.env.get('TWILIO_PHONE_NUMBER')
            : (regionEnv('TWILIO_WHATSAPP_NUMBER', country) || Deno.env.get('TWILIO_PHONE_NUMBER'));

        // Resolve template for this status
        const template = status ? TEMPLATE_MAP[status] : null;
        const contentSid = template ? Deno.env.get(template.sid) : null;
        const orderLabel = orderNumber || (orderId ? `#${orderId.slice(-6)}` : 'your order');
        const restaurant = restaurantName || 'the restaurant';
        const contentVariables = template ? JSON.stringify(template.vars(orderLabel, restaurant, rejectionReason)) : null;

        // Fallback message body (used for simulation logs or if no template)
        const messageBody = message || `Order ${orderLabel} status: ${status || 'updated'}`;

        // ── Duplicate guard: one WhatsApp per order + status + number within 10 minutes ──
        const idempotencyKey = orderId && status ? `wa_${orderId}_${status}_${cleanPhone.replace(/\D/g, '')}` : null;
        if (idempotencyKey) {
            try {
                const prior = await base44.asServiceRole.entities.SmsLog.filter({ idempotency_key: idempotencyKey }, '-created_date', 5);
                const recent = (prior || []).find((r) => ['pending', 'sent', 'delivered', 'uncertain'].includes(r.status)
                    && Date.now() - new Date(r.created_date).getTime() < 10 * 60 * 1000);
                if (recent) {
                    console.log(`[sendWhatsAppCustomer] duplicate suppressed (${idempotencyKey})`);
                    return Response.json({ success: true, duplicate: true, provider: recent.provider });
                }
            } catch (e) { console.warn('[sendWhatsAppCustomer] duplicate check failed (sending anyway):', e?.message); }
        }

        // ── Primary: MealDrop alerts number on Meta ──
        const metaCfg = metaAlertsConfig();
        const metaTemplate = status ? META_STATUS_TEMPLATES[status] : null;
        let metaFailure = null;
        if (metaCfg && metaTemplate && template) {
            const vars = Object.values(template.vars(orderLabel, restaurant, rejectionReason));
            const meta = await sendMetaTemplate(metaCfg, cleanPhone, metaTemplate, vars);
            if (meta.ok || !meta.definite) {
                await base44.asServiceRole.entities.SmsLog.create({ channel: 'whatsapp',
                    restaurant_id: restaurantId || null,
                    restaurant_name: restaurantName || null,
                    to: cleanPhone,
                    message: messageBody,
                    order_id: orderId || null,
                    status: meta.ok ? 'sent' : 'uncertain',
                    provider: 'whatsapp_meta',
                    provider_message_id: meta.id || null,
                    message_sid: meta.id || null,
                    error_details: meta.ok ? `WhatsApp template ${metaTemplate}` : meta.error,
                    type: 'customer_notification',
                    idempotency_key: idempotencyKey,
                });
                if (meta.ok) return Response.json({ success: true, provider: 'whatsapp_meta', messageId: meta.id });
                return Response.json({ success: false, uncertain: true, error: meta.error }, { status: 502 });
            }
            metaFailure = meta.error;
            console.warn(`[sendWhatsAppCustomer] Meta refused (${meta.error}) - falling back to Twilio`);
        }

        if (!accountSid || !authToken || !twilioPhone) {
            await base44.asServiceRole.entities.SmsLog.create({ channel: 'whatsapp',
                restaurant_id: restaurantId || null,
                restaurant_name: restaurantName || null,
                to: cleanPhone,
                message: messageBody,
                order_id: orderId || null,
                status: 'simulated',
                type: 'customer_notification',
                error_details: `WhatsApp via Twilio (simulated - no credentials) | template: ${contentSid || 'none'}`
            });
            return Response.json({ success: true, simulated: true });
        }

        const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
        const auth = btoa(`${accountSid}:${authToken}`);

        const params = {
            To: `whatsapp:${cleanPhone}`,
            From: `whatsapp:${twilioPhone}`,
        };

        if (contentSid && contentVariables) {
            params.ContentSid = contentSid;
            params.ContentVariables = contentVariables;
        } else {
            // Free-form fallback (only works within 24h customer-initiated window)
            params.Body = messageBody;
        }

        const response = await fetch(twilioUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Basic ${auth}`,
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams(params)
        });

        const result = await response.json();

        if (!response.ok) {
            console.error('Twilio WhatsApp error:', result);
            await base44.asServiceRole.entities.SmsLog.create({ channel: 'whatsapp',
                restaurant_id: restaurantId || null,
                restaurant_name: restaurantName || null,
                to: cleanPhone,
                message: messageBody,
                order_id: orderId || null,
                status: 'failed',
                error_details: JSON.stringify(result),
                type: 'customer_notification',
                provider: 'twilio',
                is_fallback: !!metaFailure,
                ...(metaFailure ? { failure_reason: metaFailure } : {}),
                idempotency_key: idempotencyKey,
            });
            return Response.json({ error: 'Failed to send WhatsApp message', details: result }, { status: 500 });
        }

        const maskedPhone = cleanPhone.replace(/\d(?=\d{3})/g, '*');
        console.log(`✅ WhatsApp sent to ${maskedPhone}, SID: ${result.sid}, template: ${contentSid || 'free-form'}`);

        await base44.asServiceRole.entities.SmsLog.create({ channel: 'whatsapp',
            restaurant_id: restaurantId || null,
            restaurant_name: restaurantName || null,
            to: cleanPhone,
            message: messageBody,
            order_id: orderId || null,
            status: 'sent',
            message_sid: result.sid,
            type: 'customer_notification',
            provider: 'twilio',
            is_fallback: !!metaFailure,
            ...(metaFailure ? { failure_reason: metaFailure } : {}),
            idempotency_key: idempotencyKey,
        });

        return Response.json({ success: true, messageSid: result.sid });

    } catch (error) {
        console.error('sendWhatsAppCustomer error:', error);
        return Response.json({ error: error.message || 'Failed to send WhatsApp message' }, { status: 500 });
    }
});