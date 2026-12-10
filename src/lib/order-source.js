/**
 * Where an order came from, as one key - for the Orders board filter and the
 * reports. One rule, so the filter and the source badge never disagree.
 *
 *   pos        walk-in rung on the till
 *   phone      phone order keyed by staff (or taken by the AI phone agent)
 *   qr         customer ordered from the table QR code
 *   kiosk      self-service kiosk
 *   whatsapp   AI agent on WhatsApp / web chat
 *   online     MealDrop website / app
 *   uber_eats, deliveroo, just_eat   marketplace orders
 */
export const ORDER_SOURCES = [
    { key: 'pos', label: 'Walk-in' },
    { key: 'phone', label: 'Phone' },
    { key: 'qr', label: 'Table QR' },
    { key: 'kiosk', label: 'Kiosk' },
    { key: 'online', label: 'Online' },
    { key: 'whatsapp', label: 'WhatsApp / chat' },
    { key: 'uber_eats', label: 'Uber Eats' },
    { key: 'deliveroo', label: 'Deliveroo' },
    { key: 'just_eat', label: 'Just Eat' },
];

const LABEL = Object.fromEntries(ORDER_SOURCES.map(s => [s.key, s.label]));

export function orderSourceKey(order) {
    if (!order) return 'online';
    const src = order.order_source;
    if (src === 'third_party') {
        const p = order.third_party_platform;
        return ['uber_eats', 'deliveroo', 'just_eat'].includes(p) ? p : 'uber_eats';
    }
    if (src === 'kiosk') return 'kiosk';
    if (src === 'qr') return 'qr';
    if (order.ai_channel === 'phone') return 'phone';
    if (order.ai_channel === 'whatsapp' || order.ai_channel === 'web_chat') return 'whatsapp';
    // The till writes a phone order as collection / delivery (walk-ins are
    // takeaway or dine-in), so those two types on a POS order mean phone.
    if (src === 'pos') return ['collection', 'delivery', 'phone'].includes(order.order_type) ? 'phone' : 'pos';
    if (order.order_type === 'phone') return 'phone';
    return 'online';
}

export const orderSourceLabel = (keyOrOrder) =>
    LABEL[typeof keyOrOrder === 'string' ? keyOrOrder : orderSourceKey(keyOrOrder)] || 'Online';

/** [{ key, label, count }] for the sources present in `orders`, in the fixed order. */
export function sourceCounts(orders) {
    const counts = {};
    for (const o of orders || []) {
        const k = orderSourceKey(o);
        counts[k] = (counts[k] || 0) + 1;
    }
    return ORDER_SOURCES.filter(s => counts[s.key]).map(s => ({ ...s, count: counts[s.key] }));
}
