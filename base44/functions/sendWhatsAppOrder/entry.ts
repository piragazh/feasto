import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import twilio from 'npm:twilio@4.10.0';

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

// The approved template has no address line, so a delivery's address goes on its
// "Order type:" line: "delivery to 8 Boscombe Av, RM17 6AX, Thurrock". The country is
// left off, as every address ends with it.
function orderTypeLine(order) {
    const type = String(order.order_type || 'delivery').replace(/_/g, ' ');
    const address = String(order.delivery_address || '').replace(/\s+/g, ' ').trim()
        .replace(/,\s*United Kingdom$/i, '').replace(/,\s*England(?=,|$)/i, '').trim();
    return type === 'delivery' && address ? `delivery to ${address.slice(0, 250)}` : type;
}

function paymentLabelFor(method) {
    return method === 'cash' ? 'Cash'
        : method === 'card' ? 'Card'
        : method === 'apple_pay' ? 'Apple Pay'
        : method === 'google_pay' ? 'Google Pay'
        : (method || 'Unknown');
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);

        // Support both direct call with order_id and automation payload (event + data)
        const body = await req.json();
        // Workflows send the order two ways: those created before Sep 2026 send
        // { event: { entity_id } }, newer ones send { entity_id, data } at the top level.
        // Reading only event.entity_id made every newer workflow fail ("Order ID
        // required") - stock never deducted, Uber never told. Accept both, and a
        // direct call's orderId / order_id.
        const order_id = body.orderId || body.order_id || body.entity_id || body.event?.entity_id || body.data?.id;
        const restaurant_phone = body.restaurant_phone; // optional override

        if (!order_id) {
            return Response.json({ error: 'Missing order_id' }, { status: 400 });
        }

        // Fetch order details
        const orders = await base44.asServiceRole.entities.Order.filter({ id: order_id });
        if (!orders?.length) {
            return Response.json({ error: 'Order not found' }, { status: 404 });
        }

        const order = orders[0];

        // ── Who may trigger this (6 Dec 2026; it had no check at all) ──
        // Server key, Super Admin or a manager of the restaurant: always. Otherwise only the
        // Order.create workflow, i.e. a just-created order (< 30 min) - and one alert per order.
        let trusted = false;
        const internalKey = Deno.env.get('AI_CORE_API_KEY');
        if (internalKey && typeof body.aiCoreKey === 'string' && body.aiCoreKey.length === internalKey.length) {
            let diff = 0;
            for (let i = 0; i < internalKey.length; i++) diff |= body.aiCoreKey.charCodeAt(i) ^ internalKey.charCodeAt(i);
            trusted = diff === 0;
        }
        if (!trusted) {
            let user = null;
            try { user = await base44.auth.me(); } catch (_) { user = null; }
            if (user?.role === 'admin') trusted = true;
            else if (user) {
                const managers = await base44.asServiceRole.entities.RestaurantManager.filter({ user_email: user.email, is_active: true }).catch(() => []);
                trusted = managers.some((m) => m.restaurant_ids?.includes(order.restaurant_id));
            }
        }
        if (!trusted && Date.now() - new Date(order.created_date).getTime() > 30 * 60 * 1000) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }
        if (restaurant_phone && !trusted) {
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        // Only orders the restaurant still has to accept. Till (POS / offline sync) and
        // Uber Eats / marketplace orders are already in the restaurant's hands; kiosk and table QR
        // customers are in the shop (owner decision, 22 Dec 2026).
        if (['pos', 'third_party', 'kiosk', 'qr'].includes(order.order_source) || order.status !== 'pending') {
            return Response.json({ success: false, skipped: true, message: `No alert for ${order.order_source || 'this'} order in status ${order.status}` });
        }

        // The second alert, for an order still waiting after 10 minutes (notifyHealthSweep).
        // Server callers only: anyone else gets the ordinary first alert, once.
        const reminder = trusted && body.reminder === true;

        // One alert per order (workflow retries, double triggers), and one reminder
        const alertKey = `${reminder ? 'wa_remind' : 'wa_alert'}_${order.id}`;
        const already = await base44.asServiceRole.entities.SmsLog.filter({ idempotency_key: alertKey }, '-created_date', 5).catch(() => []);
        if (already.some((r) => ['pending', 'sent', 'delivered', 'uncertain'].includes(r.status))) {
            return Response.json({ success: true, duplicate: true, reminder, message: `Restaurant already ${reminder ? 'reminded about' : 'alerted for'} this order` });
        }

        // Validate order has required fields
        if (!order.total || !order.items?.length) {
            return Response.json({ error: 'Order missing required fields' }, { status: 400 });
        }

        // Get restaurant details (first: amounts are shown in its currency)
        let restaurant_data = null;
        if (order.restaurant_id) {
            const restaurants = await base44.asServiceRole.entities.Restaurant.filter({ id: order.restaurant_id });
            restaurant_data = restaurants.length > 0 ? restaurants[0] : null;
        }

        // Format order details for WhatsApp message
        const itemsList = order.items
            .map(item => `• ${item.quantity}x ${item.name} - ${regionMoney((item.price * item.quantity), restaurant_data)}`)
            .join('\n');

        const orderLabel = order.order_number || order.id.slice(-6);
        const customerName = order.guest_name || order.created_by || 'Customer';
        // The approved template is "new order" with five values; the first one carries the reminder.
        const headline = reminder ? `${orderLabel} - REMINDER: still not accepted` : orderLabel;
        const messageBody = `${reminder ? `⏰ *REMINDER: Order #${orderLabel} is still not accepted*` : `🍽️ *New Order #${orderLabel}*`}\n\nCustomer: ${customerName}\nPhone: ${order.phone || 'N/A'}\nAddress: ${order.delivery_address || 'Collection'}\n\n*Items:*\n${itemsList}\n\n*Subtotal:* ${regionMoney((order.subtotal || 0), restaurant_data)}\n*Delivery:* ${regionMoney((order.delivery_fee || 0), restaurant_data)}\n*Total:* ${regionMoney(order.total, restaurant_data)}\n\nType: ${order.order_type}\nPayment: ${order.payment_method}`;

        // Check if WhatsApp alerts are enabled for this restaurant
        if (!restaurant_data?.whatsapp_alerts_enabled) {
            return Response.json({ success: false, message: 'WhatsApp alerts not enabled for this restaurant' });
        }

        // Get phone number for WhatsApp
        let toPhone = restaurant_phone || restaurant_data?.alert_phone;
        if (!toPhone) {
            return Response.json({ success: false, message: 'No WhatsApp phone configured for this restaurant' });
        }

        // The restaurant's country decides the number format (region mirror
        // above). UK restaurants keep the original rule unchanged.
        const country = regionCountry(restaurant_data?.country);
        const isUk = country === 'GB';
        if (isUk) {
            // Normalize phone number (ensure it starts with country code)
            if (toPhone.startsWith('07')) {
                toPhone = '+44' + toPhone.slice(1);
            } else if (!toPhone.startsWith('+')) {
                toPhone = '+' + toPhone;
            }
        } else {
            const e164 = regionMobileE164(toPhone, country);
            if (!e164) {
                return Response.json({ success: false, message: `Restaurant WhatsApp number is not a valid mobile for ${country}` });
            }
            toPhone = e164;
        }

        // ── Primary: MealDrop alerts number on Meta (template mealdrop_new_order) ──
        // Accept / Reject quick-reply buttons carry the order id; whatsappWebhook handles the tap.
        const metaCfg = metaAlertsConfig();
        let metaFailure = null;
        if (metaCfg) {
            const meta = await sendMetaTemplate(metaCfg, toPhone, 'mealdrop_new_order', [
                headline,
                order.items.map(item => `${item.quantity}x ${item.name}`).join(', '),
                regionMoney((order.total || 0), restaurant_data),
                orderTypeLine(order),
                paymentLabelFor(order.payment_method),
            ], [`ACCEPT:${order.id}`, `REJECT:${order.id}`]);
            if (meta.ok || !meta.definite) {
                await base44.asServiceRole.entities.SmsLog.create({ channel: 'whatsapp',
                    restaurant_id: order.restaurant_id,
                    restaurant_name: restaurant_data?.name || null,
                    to: toPhone,
                    message: messageBody,
                    order_id: order_id,
                    status: meta.ok ? 'sent' : 'uncertain',
                    provider: 'whatsapp_meta',
                    provider_message_id: meta.id || null,
                    message_sid: meta.id || null,
                    error_details: meta.ok ? 'WhatsApp template mealdrop_new_order' : meta.error,
                    type: 'restaurant_alert',
                    idempotency_key: alertKey,
                });
                if (meta.ok) return Response.json({ success: true, reminder, provider: 'whatsapp_meta', message_id: meta.id, message: 'Order sent to restaurant WhatsApp' });
                return Response.json({ success: false, uncertain: true, reminder, error: meta.error }, { status: 502 });
            }
            metaFailure = meta.error;
            console.warn(`[sendWhatsAppOrder] Meta refused (${meta.error}) - falling back to Twilio`);
        }

        // Initialize Twilio client (fallback)
        const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
        const authToken = Deno.env.get('TWILIO_AUTH_TOKEN');
        // Main (UK) WhatsApp number for every country unless it has its own.
        const twilioPhoneNumber = isUk
            ? Deno.env.get('TWILIO_PHONE_NUMBER')
            : (regionEnv('TWILIO_WHATSAPP_NUMBER', country) || Deno.env.get('TWILIO_PHONE_NUMBER'));

        if (!accountSid || !authToken || !twilioPhoneNumber) {
            await base44.asServiceRole.entities.SmsLog.create({ channel: 'whatsapp',
                restaurant_id: order.restaurant_id,
                restaurant_name: restaurant_data?.name || null,
                to: toPhone,
                message: messageBody,
                order_id: order_id,
                status: 'simulated',
                type: 'restaurant_alert',
            });
            return Response.json({ success: true, message: 'Twilio not configured', simulated: true });
        }

        const client = twilio(accountSid, authToken);

        // Check for optional Content Template SID (required for business-initiated WhatsApp messages)
        const contentSid = Deno.env.get('TWILIO_WHATSAPP_CONTENT_SID');

        const msgParams = {
            from: `whatsapp:${twilioPhoneNumber}`,
            to: `whatsapp:${toPhone}`,
        };

        if (contentSid) {
            // Use approved Twilio Content Template
            const itemsList = order.items
                .map(item => `${item.quantity}x ${item.name}`)
                .join('\n');
            const paymentLabel = order.payment_method === 'cash' ? 'Cash' : 
                                 order.payment_method === 'card' ? 'Card' :
                                 order.payment_method === 'apple_pay' ? 'Apple Pay' :
                                 order.payment_method === 'google_pay' ? 'Google Pay' :
                                 (order.payment_method || 'Unknown');
            msgParams.contentSid = contentSid;
            msgParams.contentVariables = JSON.stringify({
                "1": headline,
                "2": itemsList,
                "3": (order.total || 0).toFixed(2),
                "4": orderTypeLine(order),
                "5": paymentLabel,
            });
        } else {
            // Free-form message — only works within a 24h customer-initiated window
            // or on Twilio Sandbox. Will fail for business-initiated messages on production.
            msgParams.body = messageBody + '\n\n✅ Reply "ACCEPT" to confirm\n❌ Reply "REJECT" to decline';
        }

        let message;
        try {
            message = await client.messages.create(msgParams);
        } catch (twilioError) {
            const errMsg = twilioError?.message || String(twilioError);
            console.error('[WhatsApp] Twilio send failed:', errMsg, '| Code:', twilioError?.code);
            // Log failure
            await base44.asServiceRole.entities.SmsLog.create({ channel: 'whatsapp',
                restaurant_id: order.restaurant_id,
                restaurant_name: restaurant_data?.name || null,
                to: toPhone,
                message: messageBody,
                order_id: order_id,
                status: 'failed',
                error_details: `Twilio error ${twilioError?.code}: ${errMsg}`,
                type: 'restaurant_alert',
                provider: 'twilio',
                is_fallback: !!metaFailure,
                ...(metaFailure ? { failure_reason: metaFailure } : {}),
            });
            return Response.json({ success: false, error: errMsg, code: twilioError?.code }, { status: 500 });
        }

        // Log the WhatsApp message
        await base44.asServiceRole.entities.SmsLog.create({ channel: 'whatsapp',
            restaurant_id: order.restaurant_id,
            restaurant_name: restaurant_data?.name || null,
            to: toPhone,
            message: messageBody,
            order_id: order_id,
            status: 'sent',
            message_sid: message.sid,
            type: 'restaurant_alert',
            idempotency_key: alertKey,
            provider: 'twilio',
            is_fallback: !!metaFailure,
            ...(metaFailure ? { failure_reason: metaFailure } : {}),
        });

        return Response.json({ 
            success: true, reminder, 
            message_sid: message.sid,
            message: 'Order sent to restaurant WhatsApp'
        });
    } catch (error) {
        console.error('WhatsApp send error:', error);
        return Response.json({ error: error.message }, { status: 500 });
    }
});