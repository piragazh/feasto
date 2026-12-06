/**
 * handleHttpsmsWebhook — HTTPSMS asynchronous webhook processor
 * =================================================================
 * Receives HTTPSMS webhook events (CloudEvents format) and:
 *   1. Verifies the JWT Bearer token (HS256) in the Authorization header.
 *   2. Matches the event to an existing SmsLog via request_id or provider_message_id.
 *   3. Updates the SmsLog status for success events (sent / delivered).
 *   4. For failure events (failed / expired), atomically claims the fallback
 *      and sends via Twilio exactly once — using trusted SmsLog data, never
 *      webhook payload data.
 *
 * Webhook URL: https://mealdrop.base44.app/functions/handleHttpsmsWebhook
 *
 * Security: HTTPSMS signs every webhook with a JWT (HS256) using the signing
 * key configured in the HTTPSMS dashboard. We verify this before any processing.
 * The destination number and message body always come from the trusted SmsLog
 * record, never from the webhook payload.
 *
 * Events handled (official HTTPSMS event names):
 *   - message.phone.sent      → status = sent
 *   - message.phone.delivered → status = delivered (+ delivered_at)
 *   - message.send.failed     → status = failed + atomic Twilio fallback
 *   - message.send.expired    → status = expired + atomic Twilio fallback
 *
 * Atomic fallback protection:
 *   updateMany({ id, status: 'pending' }, { $set: { status: failed, fallback_status: 'pending' } })
 *   Only the request that gets updated=1 may call Twilio. Duplicate/concurrent
 *   webhooks get updated=0 (status already transitioned) → no duplicate SMS.
 */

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

// ── Base64URL decode ───────────────────────────────────────────────────
function base64UrlToBytes(str) {
    let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

// ── JWT verification (HS256) per HTTPSMS docs ──────────────────────────
// HTTPSMS sends a JWT Bearer token signed with HS256 using the webhook
// signing key. We verify the HMAC-SHA256 signature using Web Crypto API.
async function verifyHttpsmsJwt(token, signingKey) {
    const parts = token.split('.');
    if (parts.length !== 3) return false;

    const [headerB64, payloadB64, signatureB64] = parts;
    const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signature = base64UrlToBytes(signatureB64);

    try {
        const key = await crypto.subtle.importKey(
            'raw',
            new TextEncoder().encode(signingKey),
            { name: 'HMAC', hash: 'SHA-256' },
            false,
            ['verify']
        );
        return await crypto.subtle.verify('HMAC', key, signature, signedData);
    } catch (e) {
        console.error('[HTTPSMS-WEBHOOK] JWT verify error:', e?.message);
        return false;
    }
}

// ── Twilio fallback (inline — same logic as sendSMS sendViaTwilio) ─────
// SECURITY: `to` and `message` come from the trusted SmsLog, NOT the webhook.
// from: the Twilio number for the message's country (see the caller).
async function sendViaTwilioFallback({ to, message, from }) {
    const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
    const authToken = Deno.env.get('TWILIO_AUTH_TOKEN');
    const twilioPhone = from;

    if (!accountSid || !authToken || !twilioPhone) {
        return { success: false, error: 'Twilio not configured', notConfigured: true };
    }

    try {
        const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
        const auth = btoa(`${accountSid}:${authToken}`);

        const response = await fetch(twilioUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Basic ${auth}`,
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
                To: to,
                From: twilioPhone,
                Body: message,
            }),
        });

        if (!response.ok) {
            const error = await response.text();
            return { success: false, error: `Twilio HTTP ${response.status}: ${error.slice(0, 500)}` };
        }

        const result = await response.json();
        return { success: true, provider_message_id: result.sid };
    } catch (e) {
        return { success: false, error: `Twilio network error: ${e.message}` };
    }
}

// ── Find SmsLog by request_id or provider_message_id ───────────────────
async function findSmsLog(base44, requestId, providerMessageId) {
    // httpSMS's own message id first: it is unique per text. (Until 6 Dec 2026 this
    // matched request_id first, but every status text for an order shared one
    // request_id, so events landed on the wrong row - 198 texts never left 'pending'
    // and a failed later text could miss its Twilio fallback.)
    if (providerMessageId) {
        const logs = await base44.asServiceRole.entities.SmsLog.filter({
            provider_message_id: providerMessageId,
            provider: 'httpsms',
        });
        if (logs && logs.length > 0) return logs[0];
    }

    // Fallback: request_id (our idempotency key). If old rows share it, take the
    // newest one still waiting for an outcome, else the newest.
    if (requestId) {
        const logs = await base44.asServiceRole.entities.SmsLog.filter({
            request_id: requestId,
            provider: 'httpsms',
        }, '-created_date', 20);
        if (logs && logs.length > 0) {
            return logs.find((l) => ['pending', 'uncertain'].includes(l.status)) || logs[0];
        }
    }

    return null;
}

// ── Atomic fallback claim ──────────────────────────────────────────────
// Atomically transitions the SmsLog from a non-terminal state to
// failed/expired + fallback_status=pending. Only one concurrent request
// can succeed (updated=1); duplicates get updated=0.
async function claimFallback(base44, smsLogId, failureStatus, failureReason) {
    // Try from 'pending' status (HTTPSMS accepted, awaiting webhook)
    let result = await base44.asServiceRole.entities.SmsLog.updateMany(
        { id: smsLogId, status: 'pending' },
        { $set: { status: failureStatus, fallback_status: 'pending', failure_reason: failureReason } }
    );
    if (result && result.updated > 0) return true;

    // Try from 'uncertain' status (ambiguous HTTPSMS response, now confirmed failed)
    result = await base44.asServiceRole.entities.SmsLog.updateMany(
        { id: smsLogId, status: 'uncertain' },
        { $set: { status: failureStatus, fallback_status: 'pending', failure_reason: failureReason } }
    );
    return result && result.updated > 0;
}

// ── Create a separate SmsLog entry for the Twilio fallback attempt ─────
async function logTwilioFallbackAttempt(base44, original, twilioResult, failureReason) {
    try {
        await base44.asServiceRole.entities.SmsLog.create({ channel: 'sms',
            restaurant_id: original.restaurant_id || null,
            restaurant_name: original.restaurant_name || null,
            to: original.to,
            message: original.message,
            order_id: original.order_id || null,
            status: twilioResult.success ? 'sent' : (twilioResult.notConfigured ? 'simulated' : 'failed'),
            type: original.type || 'customer_notification',
            provider: twilioResult.notConfigured ? 'none' : 'twilio',
            provider_message_id: twilioResult.provider_message_id || null,
            message_sid: twilioResult.provider_message_id || null,
            is_fallback: true,
            error_details: twilioResult.success ? null : twilioResult.error,
            failure_reason: twilioResult.success ? `Fallback after ${failureReason}` : twilioResult.error,
            idempotency_key: original.idempotency_key || null,
            fallback_status: twilioResult.success ? 'sent' : (twilioResult.notConfigured ? 'skipped' : 'failed'),
        });
    } catch (e) {
        console.error('[HTTPSMS-WEBHOOK] Failed to log Twilio fallback attempt:', e?.message);
    }
}

// ── Inbound opt-out (STOP replies) ─────────────────────────────────────
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'OPTOUT', 'OPT OUT']);

function normalisePhone(raw) {
    let p = String(raw || '').replace(/[^\d+]/g, '');
    if (p.startsWith('00')) p = '+' + p.slice(2);
    if (!p.startsWith('+')) {
        if (p.startsWith('07') && p.length === 11) p = '+44' + p.slice(1);
        else if (p.startsWith('7') && p.length === 10) p = '+44' + p;
        else if (p.startsWith('44') && p.length === 12) p = '+' + p;
        else return null;
    }
    return /^\+\d{8,15}$/.test(p) ? p : null;
}

async function sha256Hex(s) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function handleInboundStop(base44, data) {
    const word = String(data?.content || '').trim().toUpperCase().replace(/[^A-Z ]/g, '');
    if (!STOP_WORDS.has(word)) return { stop: false };
    const phone = normalisePhone(data?.contact);
    if (!phone) return { stop: true, recorded: false };
    const key_hash = await sha256Hex(phone);
    for (const channel of ['sms', 'whatsapp']) {
        const existing = await base44.asServiceRole.entities.Suppression.filter({ key_hash, channel });
        if (existing.length) continue;
        await base44.asServiceRole.entities.Suppression.create({
            key_hash, key_type: 'phone', key_hint: `${phone.slice(0, 5)}*****${phone.slice(-4)}`,
            channel, scope: 'global', reason: 'stop_reply', source_ref: data?.id || 'httpsms',
        });
    }
    // Record the withdrawal in the CRM consent ledger for every restaurant profile with this phone.
    try {
        const profiles = await base44.asServiceRole.entities.CustomerProfile.filter({ phone_e164: phone });
        const at = new Date().toISOString();
        for (const p of profiles) {
            for (const channel of ['sms', 'whatsapp']) {
                await base44.asServiceRole.entities.ConsentRecord.create({
                    contact_id: p.contact_id || null, profile_id: p.id, restaurant_id: p.restaurant_id, scope: p.restaurant_id,
                    channel, action: 'withdraw', method: 'stop_reply', source_ref: data?.id || 'httpsms', at,
                });
            }
            await base44.asServiceRole.entities.CustomerProfile.update(p.id, {
                consent: { ...(p.consent || {}), sms: false, whatsapp: false }, consent_updated_at: at,
            });
        }
    } catch (e) {
        console.warn('[HTTPSMS-WEBHOOK] consent ledger update failed (suppression still recorded):', e?.message);
    }
    console.log(`[HTTPSMS-WEBHOOK] STOP received — suppressed ${phone.slice(0, 5)}*****${phone.slice(-4)}`);
    return { stop: true, recorded: true };
}

// ── CRM: mirror delivery status onto the marketing MessageJob ──────────────
// Marketing SMS are logged with request_id = MessageJob.idempotency_key. Best effort only.
async function syncMessageJob(base44, smsLog, patch) {
    if (!smsLog?.request_id || smsLog.type !== 'promotional') return;
    try {
        const jobs = await base44.asServiceRole.entities.MessageJob.filter({ idempotency_key: smsLog.request_id });
        const job = jobs?.[0];
        if (!job || job.status === 'converted') return;
        await base44.asServiceRole.entities.MessageJob.update(job.id, patch);
    } catch (e) {
        console.warn('[HTTPSMS-WEBHOOK] MessageJob sync failed:', e?.message);
    }
}

// ── Main handler ───────────────────────────────────────────────────────
Deno.serve(async (req) => {
    try {
        // ── Step 1: Verify webhook signing key is configured ──
        const signingKey = Deno.env.get('HTTPSMS_WEBHOOK_SIGNING_KEY');
        if (!signingKey) {
            console.error('[HTTPSMS-WEBHOOK] FATAL: HTTPSMS_WEBHOOK_SIGNING_KEY not configured');
            return Response.json({ error: 'Webhook not configured' }, { status: 500 });
        }

        // ── Step 2: Verify JWT signature ──
        const authHeader = req.headers.get('Authorization');
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            console.warn('[HTTPSMS-WEBHOOK] Missing or invalid Authorization header');
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const token = authHeader.slice(7);
        const isValid = await verifyHttpsmsJwt(token, signingKey);
        if (!isValid) {
            console.warn('[HTTPSMS-WEBHOOK] Invalid JWT signature — rejecting webhook');
            return Response.json({ error: 'Invalid webhook signature' }, { status: 401 });
        }

        // ── Step 3: Parse event ──
        const eventType = req.headers.get('X-Event-Type') || null;
        const body = await req.json();
        const eventTypeFinal = eventType || body?.type;

        if (!eventTypeFinal) {
            return Response.json({ error: 'Missing event type' }, { status: 400 });
        }

        const data = body?.data || {};
        const requestId = data.request_id || null;
        // message.send.expired uses data.message_id; all others use data.id
        const providerMessageId = data.id || data.message_id || null;
        const eventTimestamp = data.timestamp || null;
        const errorMessage = data.error_message || null;

        console.log(`[HTTPSMS-WEBHOOK] Event: ${eventTypeFinal} | request_id: ${requestId} | msg_id: ${providerMessageId}`);

        const base44 = createClientFromRequest(req);

        // ── Inbound messages: honour STOP replies, ignore everything else ──
        if (eventTypeFinal === 'message.phone.received') {
            const result = await handleInboundStop(base44, data);
            return Response.json({ received: true, ...result });
        }

        // ── Step 4: Find related SmsLog ──
        const smsLog = await findSmsLog(base44, requestId, providerMessageId);

        if (!smsLog) {
            // Unknown message — return 200 to stop HTTPSMS retries (can't process)
            console.warn(`[HTTPSMS-WEBHOOK] No SmsLog found — ignoring event ${eventTypeFinal}`);
            return Response.json({ received: true, matched: false });
        }

        // ══ SUCCESS EVENTS ═══════════════════════════════════════════════

        if (eventTypeFinal === 'message.phone.sent') {
            if (['pending', 'uncertain'].includes(smsLog.status)) {
                await base44.asServiceRole.entities.SmsLog.update(smsLog.id, {
                    status: 'sent',
                });
                console.log(`[HTTPSMS-WEBHOOK] SmsLog ${smsLog.id} → sent`);
            }
            await syncMessageJob(base44, smsLog, { status: 'sent' });
            return Response.json({ received: true, status: 'sent' });
        }

        if (eventTypeFinal === 'message.phone.delivered') {
            if (['pending', 'uncertain', 'sent'].includes(smsLog.status)) {
                await base44.asServiceRole.entities.SmsLog.update(smsLog.id, {
                    status: 'delivered',
                    delivered_at: eventTimestamp || new Date().toISOString(),
                });
                console.log(`[HTTPSMS-WEBHOOK] SmsLog ${smsLog.id} → delivered`);
            }
            await syncMessageJob(base44, smsLog, { status: 'delivered', delivered_at: eventTimestamp || new Date().toISOString() });
            return Response.json({ received: true, status: 'delivered' });
        }

        // ══ FAILURE EVENTS (trigger atomic Twilio fallback) ═══════════════

        if (eventTypeFinal === 'message.send.failed' || eventTypeFinal === 'message.send.expired') {
            const failureStatus = eventTypeFinal === 'message.send.expired' ? 'expired' : 'failed';
            const failureReason = errorMessage || `HTTPSMS event: ${eventTypeFinal}`;

            // ── ATOMIC FALLBACK CLAIM ──
            // Only one request can transition status from pending/uncertain to failed/expired.
            // Duplicate/concurrent webhooks get updated=0 → no duplicate Twilio send.
            const claimed = await claimFallback(base44, smsLog.id, failureStatus, failureReason);

            if (!claimed) {
                // Either already in terminal success (sent/delivered) or
                // fallback already claimed by a previous webhook delivery.
                console.log(`[HTTPSMS-WEBHOOK] SmsLog ${smsLog.id} fallback not claimed (status=${smsLog.status}) — skipping Twilio`);
                return Response.json({ received: true, fallback: false, reason: 'already_processed_or_terminal' });
            }

            console.log(`[HTTPSMS-WEBHOOK] SmsLog ${smsLog.id} fallback claimed — calling Twilio`);

            // ── Send via Twilio using TRUSTED SmsLog data ──
            // SECURITY: to and message come from the stored SmsLog, not the webhook payload.
            // Sender for the restaurant's country (region mirror above): GB keeps
            // TWILIO_PHONE_NUMBER; others use TWILIO_PHONE_NUMBER_<CODE>, else the main number.
            const fallbackCountry = await restaurantCountryFor(base44, smsLog.restaurant_id, smsLog.order_id);
            const fallbackFrom = fallbackCountry === 'GB'
                ? Deno.env.get('TWILIO_PHONE_NUMBER')
                : (regionEnv('TWILIO_PHONE_NUMBER', fallbackCountry) || Deno.env.get('TWILIO_PHONE_NUMBER'));
            const twilioResult = await sendViaTwilioFallback({
                to: smsLog.to,
                message: smsLog.message,
                from: fallbackFrom,
            });

            // ── Update original SmsLog fallback_status ──
            const newFallbackStatus = twilioResult.success ? 'sent' : (twilioResult.notConfigured ? 'skipped' : 'failed');
            await base44.asServiceRole.entities.SmsLog.update(smsLog.id, {
                fallback_status: newFallbackStatus,
            });

            // ── Create separate SmsLog for the Twilio attempt ──
            await logTwilioFallbackAttempt(base44, smsLog, twilioResult, failureReason);

            await syncMessageJob(base44, smsLog, twilioResult.success
                ? { status: 'sent', provider: 'twilio', provider_message_id: twilioResult.provider_message_id, error: `httpSMS ${failureStatus}; sent by Twilio` }
                : { status: 'failed', error: `${failureReason}; Twilio: ${twilioResult.error || 'not sent'}` });

            if (twilioResult.success) {
                console.log(`[HTTPSMS-WEBHOOK] Twilio fallback sent for SmsLog ${smsLog.id}, SID: ${twilioResult.provider_message_id}`);
            } else {
                console.error(`[HTTPSMS-WEBHOOK] Twilio fallback failed for SmsLog ${smsLog.id}: ${twilioResult.error}`);
            }

            return Response.json({ received: true, fallback: true, twilioSuccess: twilioResult.success });
        }

        // ── Unhandled event type — acknowledge to stop retries ──
        console.log(`[HTTPSMS-WEBHOOK] Unhandled event type: ${eventTypeFinal}`);
        return Response.json({ received: true, unhandled: eventTypeFinal });

    } catch (error) {
        console.error('[HTTPSMS-WEBHOOK] Error:', error?.message || error);
        // Return 500 to trigger HTTPSMS retry (4 retries with 1s delay)
        return Response.json({ error: error?.message || 'Internal error' }, { status: 500 });
    }
});