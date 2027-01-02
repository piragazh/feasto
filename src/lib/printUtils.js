/**
 * Centralized print utility — the SINGLE dispatch point for printing an
 * order receipt / kitchen ticket, regardless of where the order came from
 * (POS, kiosk, online) or which app screen configured the printer.
 *
 * Data model: restaurant.printer_config.centralized_printers[] is the one
 * source of truth for printer configuration. Every printer entry has:
 *   - connection_type: 'android_app' | 'qz_tray' | 'network' | 'bluetooth'
 *                      ('usb' is a legacy value - only the Android app can print over USB)
 *   - role:            'receipt' | 'kitchen' (no prices) | 'parcel' (only orders ticked for it)
 *   - assigned_channels: any of 'online_order' | 'pos_order' | 'kiosk_order'
 * Who gets what: printer-routing.js. How it looks: ticket-look.js, ticket-bytes.js.
 * See CentralizedPrinterSettings.jsx for the settings UI that manages this
 * array (used both from the Restaurant Dashboard "Printers" tab and from
 * POS Settings — there is only one printer list, not two).
 *
 * Unlike the old "try printers one at a time, stop at first success" logic,
 * printWithCentralizedConfig() BROADCASTS to every enabled printer assigned
 * to the resolved channel — so a receipt printer and a kitchen printer can
 * both be assigned to 'pos_order' and both get a copy automatically.
 *
 * Different printers print at the same time, so one that is switched off does not
 * hold up the kitchen's ticket; two tickets for the same printer wait their turn.
 *
 * A kitchen printer can be tied to one kitchen station (station_id, the stations
 * the kitchen screens use): it then prints only the lines that station makes.
 *
 * WHICH DEVICE IS PRINTING decides the route, not just the saved type:
 *   - Inside the MealDrop POS Android app (window.MealDropPrint), every job
 *     goes to the app's own printers. QZ Tray / Web Bluetooth do not exist
 *     there. A printer entry is matched to an app printer by the app printer
 *     picked in Settings, then by IP, then by name, else the app's default.
 *     Exception: a Network printer the app does not know about keeps going
 *     to the print-agent queue, so a kitchen printer handled elsewhere still
 *     gets its ticket.
 *   - In a normal browser (Windows POS PC, dashboard), the saved type is
 *     used: QZ Tray, Network (agent queue) or Bluetooth.
 */
import { printerManager } from '@/components/restaurant/PrinterService';
import { base44 } from '@/api/base44Client';
import { getCachedMenuItems } from '@/components/pos/POSOfflineDB';
import { orderAllergenSummary } from '@/lib/allergen-logic';
import qzTrayService from '@/lib/qzTrayService';
import { buildCashDrawerBytes } from '@/lib/escpos';
import { isNativePrintApp, resolveNativeTarget, nativePrintRaw, nativeOpenDrawer } from '@/lib/nativePrint';
import { PARCEL, printerRole, printersFor } from '@/lib/printer-routing';
import { printedLook } from '@/lib/ticket-look';
import { ticketBytes } from '@/lib/ticket-bytes';
import { kitchenStage } from '@/lib/kds-board';
import { lineStations, normaliseStations } from '@/lib/kds-stations';

// Only two physical Bluetooth radios/services exist in this app (Web Bluetooth
// has no concept of "N devices" beyond what we've wired up). A printer's
// *position among bluetooth-type printers* (not its raw position in the full
// list) determines which slot it gets — this fixes the earlier bug where a
// network printer occupying an earlier array index could push a real
// bluetooth printer past the 2 available hardware slots.
const BT_SLOTS = [printerManager.printerA, printerManager.printerB];

/**
 * Build the per-printer receipt config. Merges defaults → legacy global
 * fields (for restaurants that haven't migrated yet) → per-printer fields.
 * Passes `role` through so byte-builders can render a prices-free kitchen
 * ticket instead of a customer receipt.
 */
function buildPerPrinterConfig(globalCfg, printerConfig) {
    const legacy = {
        printer_width: globalCfg.printer_width,
        command_set: globalCfg.command_set,
        template: globalCfg.template,
        show_order_number: globalCfg.show_order_number,
        show_customer_details: globalCfg.show_customer_details,
        header_text: globalCfg.header_text,
        footer_text: globalCfg.footer_text,
    };
    return {
        printer_width: printerConfig.printer_width || legacy.printer_width || '80mm',
        command_set: printerConfig.command_set || legacy.command_set || 'esc_pos',
        ...printedLook({ ...printerConfig, template: printerConfig.template || legacy.template }),
        show_order_number: printerConfig.show_order_number !== undefined ? printerConfig.show_order_number : (legacy.show_order_number !== false),
        show_customer_details: printerConfig.show_customer_details !== undefined ? printerConfig.show_customer_details : (legacy.show_customer_details !== false),
        header_text: printerConfig.header_text !== undefined ? printerConfig.header_text : (legacy.header_text || ''),
        footer_text: printerConfig.footer_text !== undefined ? printerConfig.footer_text : (legacy.footer_text || ''),
        qr_text: printerConfig.qr_text || '',
        qr_label: printerConfig.qr_label || '',
        bluetooth_printer: printerConfig.bluetooth_printer || null,
        show_cash_details: printerConfig.show_cash_details !== undefined ? printerConfig.show_cash_details : (globalCfg.show_cash_details !== false),
        // Honour the "Allergen Warnings" option, which nothing read before.
        show_allergens: printerConfig.custom_show_allergens !== undefined
            ? printerConfig.custom_show_allergens
            : (globalCfg.custom_show_allergens === true),
        role: printerRole(printerConfig),
        ...(printerConfig.role === 'kitchen' && printerConfig.station_id ? { station_id: printerConfig.station_id } : {}),
    };
}

let menuCache = { id: null, at: 0, byId: null };
/** The menu by item id, for the categories stations go by. Null when it can't be read. */
async function menuFor(restaurantId) {
    if (menuCache.id === restaurantId && Date.now() - menuCache.at < 10 * 60 * 1000) return menuCache.byId;
    let rows = null;
    try { rows = await base44.entities.MenuItem.filter({ restaurant_id: restaurantId }); }
    catch { try { rows = await getCachedMenuItems(restaurantId); } catch { rows = null; } }
    if (!rows?.length) return null;
    menuCache = { id: restaurantId, at: Date.now(), byId: new Map(rows.map(m => [m.id, m])) };
    return menuCache.byId;
}

/**
 * The order as this printer should print it: every line, or for a kitchen
 * printer tied to a station only that station's lines (null = nothing for it).
 * If a line's category can't be worked out the whole ticket prints: too much on
 * a ticket is a nuisance, a missing dish is not cooked.
 */
export async function orderForPrinter(order, restaurant, printerConfig) {
    if (printerConfig?.role !== 'kitchen' || !printerConfig.station_id) return order;
    const stations = normaliseStations(restaurant?.kds_stations);
    if (!stations.some(s => s.id === printerConfig.station_id)) return order;
    const lines = order?.items || [];
    const byId = lines.every(i => i?.category) ? null : await menuFor(restaurant?.id);
    if (!byId && lines.some(i => !i?.category)) return order;
    const items = lines.filter(i => lineStations(i, order, stations, byId).includes(printerConfig.station_id));
    return items.length ? { ...order, items } : null;
}

/**
 * What the server and the print agent need to build a receipt. The country and
 * time zone decide its currency and clock: without them a Sri Lankan receipt
 * sent to a network printer came out in £ and UK time.
 */
export function restaurantPayload(restaurant) {
    return {
        name: restaurant?.name || '',
        address: restaurant?.address || '',
        phone: restaurant?.phone || '',
        logo_url: restaurant?.logo_url || '',
        country: restaurant?.country || null,
        timezone: restaurant?.timezone || null,
        vat_number: restaurant?.vat_number || null,
    };
}

/**
 * Put the cash-drawer kick IN FRONT of the receipt, as one print job.
 *
 * A cash sale used to send the receipt, wait for it to finish, then open a
 * second connection to the printer just for the drawer pulse. Many network
 * thermal printers hold or refuse a second connection while still printing the
 * first, so the drawer opened seconds after the receipt. Sending the pulse
 * first, in the same job, opens the drawer as the receipt starts printing.
 */
function withDrawerFirst(receiptBytes) {
    const drawer = buildCashDrawerBytes();
    const out = new Uint8Array(drawer.length + receiptBytes.length);
    out.set(drawer, 0);
    out.set(receiptBytes, drawer.length);
    return out;
}

function toBase64(data) {
    let s = '';
    for (let i = 0; i < data.length; i++) s += String.fromCharCode(data[i]);
    return btoa(s);
}

/** Which of the 2 Bluetooth hardware slots (if any) a bluetooth-type printer maps to. */
function resolveBtService(printers, printerConfig) {
    const btPrinters = printers.filter(p => (p.connection_type || 'bluetooth') === 'bluetooth');
    const btIndex = btPrinters.indexOf(printerConfig);
    if (btIndex === -1 || btIndex >= BT_SLOTS.length) return null;
    return BT_SLOTS[btIndex];
}

/** This printer's copy as printer bytes, with the drawer kick in front of it when asked. */
async function copyFor(order, restaurant, printerConfig, globalCfg, openCashDrawer = false) {
    const ticket = await ticketBytes(order, restaurant, buildPerPrinterConfig(globalCfg, printerConfig));
    return openCashDrawer ? withDrawerFirst(ticket) : ticket;
}

async function printViaQz(order, restaurant, printerConfig, globalCfg, openCashDrawer = false) {
    if (!printerConfig.qz_printer_name) throw new Error('QZ Tray printer name not set for this printer');
    if (!qzTrayService.isConnected()) {
        await qzTrayService.connect();
    }
    if (!qzTrayService.isConnected()) {
        throw new Error(qzTrayService.getStatus().lastError || 'QZ Tray is not connected');
    }
    await qzTrayService.print(printerConfig.qz_printer_name, await copyFor(order, restaurant, printerConfig, globalCfg, openCashDrawer));
}

async function printViaBluetooth(order, restaurant, printerConfig, globalCfg, printers) {
    const service = resolveBtService(printers, printerConfig);
    if (!service) throw new Error('No Bluetooth hardware slot available (max 2 Bluetooth printers) — switch this printer to Network or QZ Tray');
    if (!printerConfig.bluetooth_printer?.id) throw new Error('No Bluetooth printer paired for this slot');
    if (!service.isConnected()) await service.tryAutoConnect().catch(() => {});
    if (!service.isConnected()) throw new Error('Bluetooth printer not connected on this device');
    const cfg = buildPerPrinterConfig(globalCfg, printerConfig);
    await service.printReceipt(order, restaurant, cfg);
}

/**
 * Network printers are almost never directly reachable from the cloud (they
 * sit behind a router on a private IP) — see NetworkPrinterManager's own UI
 * copy for the full explanation. So the reliable, primary path here is the
 * print-job queue: the Android Print Agent
 * (tablet) running inside the restaurant polls this queue and delivers the
 * job to the printer over the LAN. We still attempt a quick direct send
 * first in case the printer genuinely is cloud-reachable (rare, e.g. port
 * forwarded), but we never block success on that — we always fall through
 * to the queue rather than surfacing a failure the agent could have handled.
 */
async function printViaNetwork(order, restaurant, printerConfig, globalCfg, { openCashDrawer = false, drawerOnly = false } = {}) {
    if (!printerConfig.network_ip) throw new Error('Printer IP not configured');
    const cfg = buildPerPrinterConfig(globalCfg, printerConfig);
    // Laid out here, like every other route. The server and the print agent have an
    // older layout of their own (no text size, logo, parcel ticket), and print "?"
    // for Tamil and Sinhala, which are drawn with this device's fonts.
    if (!drawerOnly) cfg.raw_base64 = toBase64(await ticketBytes(order, restaurant, cfg));

    try {
        const res = await base44.functions.invoke('networkPrint', {
            action: drawerOnly ? 'print_raw_base64' : 'print_receipt',
            ...(drawerOnly ? { data_base64: toBase64(buildCashDrawerBytes()) } : {}),
            printer_ip: printerConfig.network_ip,
            printer_port: String(printerConfig.network_port || '9100'),
            open_cash_drawer: openCashDrawer,
            order,
            restaurant: restaurantPayload(restaurant),
            config: cfg,
        });
        if (res.data?.success) return 'network';
    } catch (e) {
        // Expected for LAN-only printers — fall through to the agent queue.
    }

    const queued = await base44.functions.invoke('managePrintQueue', {
        action: 'enqueue',
        restaurant_id: restaurant?.id,
        print_action: 'print_receipt',
        printer_ip: printerConfig.network_ip,
        printer_port: String(printerConfig.network_port || '9100'),
        open_cash_drawer: openCashDrawer,
        command_set: cfg.command_set,
        printer_width: cfg.printer_width,
        template: cfg.template,
        order_data: order,
        restaurant_data: restaurantPayload(restaurant),
        // The agent's copy opens the drawer too, but only for the next two minutes:
        // a job that waited for the agent must not open it later.
        config: {
            ...cfg,
            ...(openCashDrawer ? { drawer_until: Date.now() + 2 * 60 * 1000 } : {}),
            ...(drawerOnly ? { drawer_only: true } : {}),
        },
    });
    if (!queued?.data) throw new Error('Could not reach the printer directly and could not queue the job for an agent either — check your connection');
    return 'agent_queue';
}

/** Where this printer's copy goes from this device, and which machine that is. */
async function wayTo(printerConfig, printers, globalCfg, restaurant) {
    const role = printerRole(printerConfig);
    const type = printerConfig.connection_type || 'bluetooth';
    const network = (copy, kick) => printViaNetwork(copy, restaurant, printerConfig, globalCfg, { openCashDrawer: kick });
    const ip = `ip:${printerConfig.network_ip}:${printerConfig.network_port || 9100}`;

    if (isNativePrintApp()) {
        const to = await resolveNativeTarget(printerConfig);
        // A Network printer the app does not know: the print agent has it.
        if (!to.matched && type === 'network' && printerConfig.network_ip) return { machine: ip, print: network };
        // A receipt may come out of the app's default printer. A parcel or kitchen ticket
        // that did would lie at the wrong counter with nobody the wiser.
        if (!to.matched && (role === PARCEL || (role === 'kitchen' && to.missing))) {
            throw new Error(role === PARCEL && !to.missing
                ? 'its printer is not chosen yet. Settings > Printing on this tablet, "Printer in the app"'
                : 'it is not one of the printers in the app on this tablet. Settings > Printing, "Printer in the app"');
        }
        return {
            machine: `app:${to.key}`, label: to.label,
            print: async (copy, kick) => { await nativePrintRaw(await copyFor(copy, restaurant, printerConfig, globalCfg, kick), to.target); return 'android_app'; },
        };
    }
    if (type === 'qz_tray') return { machine: `qz:${printerConfig.qz_printer_name}`, print: async (copy, kick) => { await printViaQz(copy, restaurant, printerConfig, globalCfg, kick); return 'qz_tray'; } };
    // Bluetooth receipts can't carry the pulse; the caller kicks it separately.
    if (type === 'bluetooth') return { machine: `bt:${printerConfig.bluetooth_printer?.id}`, noKick: true, print: async (copy) => { await printViaBluetooth(copy, restaurant, printerConfig, globalCfg, printers); return 'bluetooth'; } };
    if (type === 'network') return { machine: ip, print: network };
    if (type === 'android_app' || type === 'usb') throw new Error('This printer is connected to the MealDrop POS Android app — it prints from that tablet only.');
    throw new Error(`Unknown connection type: ${type}`);
}

/**
 * Print an order to every enabled printer assigned to the given channel —
 * e.g. a receipt printer AND a kitchen printer both assigned to 'pos_order'
 * will both receive a copy of the same order.
 *
 * Inside the Android app with no printer set up on the web side at all, the
 * receipt still prints on the app's default printer: the tablet works out of the box.
 *
 * @param {object}   order
 * @param {object}   restaurant
 * @param {string}   channel          - 'pos_order' | 'kiosk_order' | 'online_order'
 * @param {function} [browserFallback] - called only if NOTHING printed successfully
 * @param {{openCashDrawer?: boolean, role?: 'receipt'|'kitchen'|'parcel', parcel?: boolean, only?: number[]}} [options]
 *   role: only the printers with that role (a table's bill must not send the kitchen a second ticket).
 *   parcel: the parcel counter gets its ticket as well.
 *   only: just these printers, by their place in the list (a second try for the ones that failed).
 *   openCashDrawer: kick the drawer in the
 *   same job as the first receipt (QZ Tray, Android app, network). Check `drawerOpened`
 *   in the result - Bluetooth, or a sale where nothing printed, needs openCashDrawer().
 * @returns {{printed: Array<{name:string,role:string,method:string}>, failed: Array<{name:string,role:string,error:string,index:number}>, usedFallback: boolean, drawerOpened: boolean}}
 */
export async function printWithCentralizedConfig(order, restaurant, channel, browserFallback, { openCashDrawer = false, role: onlyRole = null, parcel = false, only = null } = {}) {
    // Work out the order's allergens for any printer that wants them. Best
    // effort: if the menu can't be read (offline, for instance) the ticket says
    // the information was UNAVAILABLE rather than printing nothing, because a
    // silent gap looks identical to "no allergens".
    try {
        const wantsAllergens = (restaurant?.printer_config?.centralized_printers || [])
            .some(p => p?.custom_show_allergens) || restaurant?.printer_config?.custom_show_allergens === true;
        if (wantsAllergens && !order._allergenSummary) {
            try {
                const menu = await base44.entities.MenuItem.filter({ restaurant_id: restaurant.id });
                const byId = new Map((menu || []).map(m => [m.id, m]));
                order = { ...order, _allergenSummary: orderAllergenSummary(order.items || [], byId) };
            } catch {
                order = { ...order, _allergenSummary: { labels: [], unconfirmedItems: [], unavailable: true } };
            }
        }
    } catch { /* never block printing an order over allergen lookup */ }

    const globalCfg = restaurant?.printer_config || {};
    const printers = globalCfg.centralized_printers || [];
    let targets = only ? printers.filter((_, i) => only.includes(i)) : printersFor(printers, channel, onlyRole);
    if (!targets.length && !only && isNativePrintApp() && !['kitchen', PARCEL].includes(onlyRole)) targets = [{ name: 'Receipt', role: 'receipt', layout: 0 }];
    else if (!printers.length) console.warn('[printUtils] No printers configured (printer_config.centralized_printers is empty)');
    if (parcel && !only) targets = [...targets, ...printersFor(printers, channel, PARCEL).filter(p => !targets.includes(p))];

    const tickets = [];           // one per printer, in the order of the list
    const queues = new Map();     // machine -> its tickets, one after another
    const sent = new Set();       // one copy per machine per role (no duplicate receipts)
    let drawerOpened = false, kicked = !openCashDrawer;
    const failed = (ticket, e) => {
        console.warn(`[printUtils] ${ticket.name} (${ticket.role}) failed:`, e?.message || e);
        ticket.error = e?.message || String(e);
    };
    for (const printerConfig of targets) {
        const ticket = { name: printerConfig.name || 'Printer', role: printerRole(printerConfig), index: printers.indexOf(printerConfig) };
        try {
            const way = await wayTo(printerConfig, printers, globalCfg, restaurant);
            const station = (ticket.role === 'kitchen' && printerConfig.station_id) || '';
            const same = `${way.machine}|${ticket.role}|${station}`;
            if (isNativePrintApp() && sent.has(same)) continue;
            const copy = await orderForPrinter(order, restaurant, printerConfig);
            if (!copy) continue;   // nothing on this order for that station
            sent.add(same);
            // The drawer is wired to the receipt printer: kick it once, with the first receipt.
            const kick = !kicked && ticket.role === 'receipt' && !way.noKick;
            if (kick) kicked = true;
            if (way.label) ticket.name = way.label;
            const print = async () => {
                try {
                    ticket.method = await way.print(copy, kick);
                    if (kick) drawerOpened = true;
                } catch (e) { failed(ticket, e); }
            };
            queues.set(way.machine, [...(queues.get(way.machine) || []), print]);
        } catch (e) { failed(ticket, e); }
        tickets.push(ticket);
    }
    await Promise.all([...queues.values()].map(async (jobs) => { for (const job of jobs) await job(); }));

    const result = {
        printed: tickets.filter(t => t.method).map(({ name, role, method }) => ({ name, role, method })),
        failed: tickets.filter(t => t.error).map(({ name, role, error, index }) => ({ name, role, error, index })),
    };
    if (result.printed.length === 0) {
        if (browserFallback) browserFallback();
        return { ...result, usedFallback: true, drawerOpened: false };
    }
    return { ...result, usedFallback: false, drawerOpened };
}

const TICKET_OF = { kitchen: 'The kitchen ticket', parcel: 'The parcel ticket', receipt: 'The receipt' };
/**
 * What to tell the cashier when some tickets printed and others did not. The
 * receipt printing used to count as success: a kitchen printer out of paper
 * went unnoticed until the customer asked where the food was. '' = nothing to say.
 */
export function missedTicketText(result, { receipts = false } = {}) {
    const missed = (result?.failed || []).filter(f => receipts || f.role !== 'receipt');
    if (!missed.length) return '';
    const first = missed[0], others = missed.length - 1;
    return `${TICKET_OF[first.role] || 'A ticket'} did not print${others ? `, and ${others} more` : ''}: ${first.error}.${missed.some(f => f.role === 'kitchen') ? ' Tell the kitchen.' : ''}`;
}

/** Print again, only on the printers that failed. */
export const printMissed = (order, restaurant, channel, result) =>
    printWithCentralizedConfig(order, restaurant, channel, undefined, { only: (result?.failed || []).map(f => f.index).filter(i => i >= 0) });

/** Is a kitchen printer set up for orders sent from the till? */
export function hasKitchenPrinter(restaurant) {
    const printers = restaurant?.printer_config?.centralized_printers || [];
    return printersFor(printers, 'pos_order', 'kitchen').length > 0;
}

/**
 * The kitchen's copy of an order just sent to a table. Sending to a table used
 * to print nothing, so a kitchen without a screen never saw the order. Does
 * nothing where no kitchen printer is set up; never throws.
 */
export async function printKitchenTicket(order, restaurant) {
    if (!hasKitchenPrinter(restaurant)) return { printed: [], failed: [] };
    try {
        return await printWithCentralizedConfig(order, restaurant, 'pos_order', undefined, { role: 'kitchen' });
    } catch (e) {
        return { printed: [], failed: [{ name: 'Kitchen printer', role: 'kitchen', error: e?.message || String(e) }] };
    }
}

/**
 * Tell a kitchen that works from paper that an order is off, or has changed. Its
 * screen shows that by itself; a printed ticket just lay there and was cooked.
 * banner: 'CANCELLED' | 'CHANGED'. Nothing where there is no kitchen printer, or
 * where the kitchen has finished with the order.
 */
export async function printKitchenNotice(order, restaurant, banner) {
    if (!order || order.status === 'pending' || kitchenStage(order) === 'ready') return { printed: [], failed: [] };
    return printKitchenTicket({ ...order, id: `${order.id}:${banner}:${Date.now()}`, ticket_banner: banner }, restaurant);
}

/**
 * Open the cash drawer by sending the ESC/POS drawer-open command to the
 * first available printer assigned to 'pos_order'. Inside the Android app the
 * app opens the drawer wired to its printer; in a browser it prefers QZ Tray,
 * then Bluetooth, then Network.
 */
export async function openCashDrawer(restaurant) {
    const globalCfg = restaurant?.printer_config || {};
    // The parcel counter's printer has no drawer.
    const all = globalCfg.centralized_printers || [];
    const printers = all.filter(p => printerRole(p) !== PARCEL);
    const candidates = printers.filter(p => p.enabled !== false && (p.assigned_channels || []).includes('pos_order'));
    const toTry = candidates.length > 0 ? candidates : printers.filter(p => p.enabled !== false);

    if (isNativePrintApp()) {
        const receiptFirst = toTry.find(p => (p.role || 'receipt') === 'receipt') || toTry[0];
        const { target } = receiptFirst ? await resolveNativeTarget(receiptFirst) : { target: '' };
        await nativeOpenDrawer(target);
        return true;
    }

    // Prefer QZ Tray if any candidate uses it — instant, no LAN round-trip.
    const ordered = [...toTry].sort((a, b) => {
        const rank = t => (t === 'qz_tray' ? 0 : t === 'bluetooth' ? 1 : 2);
        return rank(a.connection_type || 'bluetooth') - rank(b.connection_type || 'bluetooth');
    });

    // A no-sale drawer open must send ONLY the kick-out pulse. Routing it
    // through the receipt builder (as this used to for QZ Tray) prints a blank
    // dummy receipt on every cash sale - wasted paper on every transaction.
    const drawerBytes = buildCashDrawerBytes();
    let lastError = null;

    for (const printerConfig of ordered) {
        const type = printerConfig.connection_type || 'bluetooth';
        try {
            if (type === 'qz_tray') {
                if (!printerConfig.qz_printer_name) continue;
                if (!qzTrayService.isConnected()) await qzTrayService.connect();
                if (!qzTrayService.isConnected()) throw new Error(qzTrayService.getStatus().lastError || 'QZ Tray is not connected');
                await qzTrayService.print(printerConfig.qz_printer_name, drawerBytes);
                return true;
            } else if (type === 'bluetooth') {
                const service = resolveBtService(all, printerConfig);
                if (!service) continue;
                if (!service.isConnected()) await service.tryAutoConnect().catch(() => {});
                if (!service.isConnected()) continue;
                await service.sendCommand(drawerBytes);
                return true;
            } else if (type === 'network') {
                // Drawer kick only — no receipt content, so an empty order placeholder is enough
                await printViaNetwork({}, restaurant, printerConfig, globalCfg, { openCashDrawer: true, drawerOnly: true });
                return true;
            }
        } catch (e) {
            lastError = e;
        }
    }

    throw new Error(lastError?.message || 'No connected printer found to open cash drawer');
}

/**
 * Which printer channel an existing order belongs to — same rule as the
 * Restaurant Dashboard's Live Orders: kiosk → kiosk_order, till / dine-in →
 * pos_order, everything else (online delivery / collection, phone, QR) →
 * online_order.
 */
export function orderPrintChannel(order) {
    if (order?.order_source === 'kiosk') return 'kiosk_order';
    if (order?.order_source === 'pos' || order?.order_type === 'dine_in') return 'pos_order';
    return 'online_order';
}

/**
 * Print (or reprint) the ticket for an existing order from any screen — POS
 * queue, order history, Live Orders. Routes exactly like an automatic print,
 * so on the Android POS app it goes to the app's printer.
 */
export function printOrderTicket(order, restaurant, options) {
    return printWithCentralizedConfig(order, restaurant, orderPrintChannel(order), undefined, options);
}

/**
 * Returns true if any enabled printer is assigned to the given channel.
 */
export function hasPrinterForChannel(restaurant, channel) {
    const cfg = restaurant?.printer_config || {};
    const printers = cfg.centralized_printers || [];
    return printers.some(p => p.enabled !== false && printerRole(p) !== PARCEL && (p.assigned_channels || []).includes(channel));
}

/**
 * Resolve the printer that should be used for POS-only utility print jobs
 * that aren't a per-order receipt — End of Day reports, shift reports, etc.
 * Prefers a 'receipt'-role printer assigned to pos_order; falls back to any
 * enabled pos_order printer. Used by POSEndOfDay.jsx and POSReports.jsx so
 * they read the SAME printer list as real order receipts do, instead of
 * their own separate (and easily out-of-sync) legacy fields.
 *
 * @returns {object|null} the printer config entry, or null if none configured
 */
export function resolvePosUtilityPrinter(restaurant) {
    const cfg = restaurant?.printer_config || {};
    const printers = cfg.centralized_printers || [];
    const posPrinters = printers.filter(p => p.enabled !== false && printerRole(p) !== PARCEL && (p.assigned_channels || []).includes('pos_order'));
    if (posPrinters.length === 0) {
        // Inside the Android app the app's default printer is always available.
        return isNativePrintApp() ? { name: 'App printer', role: 'receipt', connection_type: 'android_app' } : null;
    }
    return posPrinters.find(p => (p.role || 'receipt') === 'receipt') || posPrinters[0];
}

/**
 * Print arbitrary pre-built ESC/POS bytes (used by EOD/shift reports, which
 * build their own report layout) to the resolved POS utility printer.
 * Routes through the Android app (on the tablet), QZ Tray or Bluetooth —
 * reports are a POS-only concern and are not queued to a network agent.
 *
 * @param {object} restaurant
 * @param {Uint8Array} bytes
 * @returns {Promise<string>} the name of the printer used
 */
export async function printRawBytesToPosPrinter(restaurant, bytes) {
    const printer = resolvePosUtilityPrinter(restaurant);
    if (!printer) throw new Error('No POS printer configured. Set one up in Settings > Printing.');

    if (isNativePrintApp()) {
        const resolved = await resolveNativeTarget(printer);
        await nativePrintRaw(bytes, resolved.target);
        return resolved.label || printer.name || 'App printer';
    }

    const type = printer.connection_type || 'bluetooth';
    if (type === 'qz_tray') {
        if (!printer.qz_printer_name) throw new Error('QZ Tray printer name not set');
        if (!qzTrayService.isConnected()) await qzTrayService.connect();
        if (!qzTrayService.isConnected()) throw new Error(qzTrayService.getStatus().lastError || 'QZ Tray is not connected');
        await qzTrayService.print(printer.qz_printer_name, bytes);
        return printer.name || 'QZ Tray printer';
    }
    if (type === 'bluetooth') {
        const list = (restaurant?.printer_config?.centralized_printers) || [];
        const service = resolveBtService(list, printer);
        if (!service) throw new Error('No Bluetooth hardware slot available for this printer');
        if (!printer.bluetooth_printer?.id) throw new Error('No Bluetooth printer paired');
        if (!service.isConnected()) await service.tryAutoConnect().catch(() => {});
        if (!service.isConnected()) throw new Error('Bluetooth printer not connected');
        await service.sendCommand(bytes);
        return printer.name || 'Bluetooth printer';
    }
    throw new Error(`Reports print from the POS device only (Android app, QZ Tray or Bluetooth) — this printer is set to "${type}". Print from the till, or use Export CSV instead.`);
}