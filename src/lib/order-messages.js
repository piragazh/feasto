/**
 * Customer <-> restaurant messages about an order (Message table), as the till shows them.
 * Pure rules, tested in __tests__/order-messages.test.js.
 */

/** Notes the server writes into the chat ("Restaurant ACCEPTED order via WhatsApp"): not a reply. */
export const isSystemNote = (m) => m?.sender_type === 'restaurant'
    && /^Restaurant (ACCEPTED|REJECTED) order via /i.test(String(m?.message || ''));

export const isUnread = (m) => m?.sender_type === 'customer' && !m?.is_read;

/** Same short number the customer is given: C-602118, or #31f5f7. */
export const orderLabel = (order, orderId = order?.id) =>
    order?.order_number || `#${String(orderId || '').slice(-6)}`;

/** Saved dates carry no zone mark; they are UTC. */
export function messageTime(m) {
    const s = String(m?.created_date || '');
    const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : `${s}Z`);
    return Number.isFinite(t) ? t : 0;
}

/**
 * One conversation per order, newest first. Orders where the customer never wrote and
 * staff never wrote (only server notes) are left out.
 * needsReply: the last person to write was the customer.
 */
export function conversations(messages) {
    const byOrder = new Map();
    for (const m of messages || []) {
        if (!m?.order_id) continue;
        if (!byOrder.has(m.order_id)) byOrder.set(m.order_id, []);
        byOrder.get(m.order_id).push(m);
    }
    const out = [];
    for (const [orderId, list] of byOrder) {
        const sorted = [...list].sort((a, b) => messageTime(a) - messageTime(b));
        const said = sorted.filter((m) => !isSystemNote(m));
        if (!said.length) continue;
        const last = said[said.length - 1];
        out.push({
            orderId, messages: sorted, last, lastAt: messageTime(last),
            unread: sorted.filter(isUnread).length, needsReply: last.sender_type === 'customer',
        });
    }
    return out.sort((a, b) => b.lastAt - a.lastAt);
}

/** A till opened in the morning must not ring for last week's messages; the badge still counts them. */
export const ALERT_MAX_AGE_MS = 60 * 60 * 1000;

/** Unread messages the till should ring for: recent, and not already dismissed on this till. */
export const toAlert = (unread, dismissed, now = Date.now()) =>
    (unread || []).filter((m) => isUnread(m) && !dismissed.has(m.id) && now - messageTime(m) < ALERT_MAX_AGE_MS)
        .sort((a, b) => messageTime(b) - messageTime(a));
