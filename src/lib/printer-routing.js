/**
 * src/lib/printer-routing.js
 * Which printers get a ticket. Rules only, no printing (printUtils.js prints).
 *
 * Three kinds of printer (printer_config.centralized_printers[].role):
 *   receipt  the customer's copy. Every order of the types it is set to.
 *   kitchen  what to make, no prices. The same orders.
 *   parcel   the parcel counter. ONLY an order somebody ticked "Parcel ticket"
 *            for on the payment screen (or asks for on the Orders board). It is
 *            never a stand-in for another printer, and no order type feeds it.
 */
export const PARCEL = 'parcel';
/** Order types a parcel printer can have ticked already. */
export const PARCEL_TYPES = [
    { id: 'takeaway', label: 'Takeaway' },
    { id: 'collection', label: 'Phone collection' },
    { id: 'delivery', label: 'Delivery' },
];

export const printerRole = (p) => (['kitchen', PARCEL].includes(p?.role) ? p.role : 'receipt');
const on = (p) => !!p && p.enabled !== false;
const takes = (p, channel) => (p.assigned_channels || []).includes(channel);

/** Kiosk orders go where online orders go, unless a printer is set to kiosk orders. */
export function resolveChannel(channel, printers) {
    return channel === 'kiosk_order' && !printers.some((p) => printerRole(p) !== PARCEL && takes(p, 'kiosk_order')) ? 'online_order' : channel;
}

/**
 * Printers for this order: those set to its type, else the first one switched on.
 * role: only printers of that kind. A kitchen or parcel ticket never goes to another kind.
 */
export function printersFor(printers, channel, role = null) {
    const all = printers || [];
    if (role === PARCEL) return all.filter((p) => on(p) && printerRole(p) === PARCEL);
    const usual = all.filter((p) => on(p) && printerRole(p) !== PARCEL);
    const set = usual.filter((p) => takes(p, resolveChannel(channel, all)));
    if (role === 'kitchen') return set.filter((p) => printerRole(p) === 'kitchen');
    const list = set.length > 0 ? set : usual.slice(0, 1);
    return role ? list.filter((p) => printerRole(p) === role) : list;
}

const printersOf = (restaurant) => restaurant?.printer_config?.centralized_printers || [];
export const hasParcelPrinter = (restaurant) => printersFor(printersOf(restaurant), null, PARCEL).length > 0;

/** Is "Parcel ticket" ticked already for this kind of order? Not unless the shop asked for it. */
export function parcelTickedFor(restaurant, orderType) {
    const type = { phone_collection: 'collection', phone_delivery: 'delivery' }[orderType] || orderType;
    return printersFor(printersOf(restaurant), null, PARCEL).some((p) => (p.parcel_auto || []).includes(type));
}

/** What tells one printer from another in the settings. '' = not picked yet. */
export function printerAddress(p) {
    switch (p?.connection_type || 'bluetooth') {
        case 'android_app': return `app:${(p.android_printer_id || '').trim() || 'default'}`;
        case 'qz_tray': return p.qz_printer_name ? `qz:${p.qz_printer_name}` : '';
        case 'network': return p.network_ip ? `ip:${p.network_ip.trim()}:${p.network_port || 9100}` : '';
        default: return p?.bluetooth_printer?.id ? `bt:${p.bluetooth_printer.id}` : '';
    }
}

/** Names of the other printers in the list that are really the same machine. */
export function samePrinterAs(printers, index) {
    const mine = printerAddress(printers[index]);
    if (!mine || !on(printers[index])) return [];
    return printers.filter((p, i) => i !== index && on(p) && printerAddress(p) === mine).map((p) => p.name || 'Unnamed');
}
