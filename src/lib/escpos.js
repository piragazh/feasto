import { formatMoney } from './money.js';
import { PRINTER_TEXT_INIT, encodePrinterText, printerTextWidth } from './printer-text.js';
import { needsPicture, pictureColumns, pictureLine, VALUE_MARK } from './printer-picture.js';
import { getRestaurantTimeZone } from './region.js';
import { receiptPaymentLines, receiptTotal } from './receipt-payment.js';
/**
 * Client-side ESC/POS byte builders — ported from the networkPrint backend function.
 * Generates raw ESC/POS command bytes for thermal printers, used by QZ Tray
 * to print receipts and open cash drawers directly (no backend round-trip).
 */

const ESC = 0x1B;
const GS = 0x1D;

// ESC/POS cash drawer open command (works on both drawer pin 2 and pin 5)
// ESC p <pin> <on-time> <off-time>
// ESC p m t1 t2 - cash drawer kick-out pulse.
// m=0 selects drawer pin 2. t1/t2 are ON/OFF durations in 2ms units, so
// t1=0x64 (100) = a 200ms pulse.
//
// This was previously t1=0x19 (25) = a 50ms pulse, which is the value most
// ESC/POS examples use - but many drawer solenoids will not physically throw
// on a pulse that short and simply do nothing. Verified on real hardware:
// a 50ms pulse did not open the drawer on either pin, while a 200ms pulse
// opened it on both. 200ms is well within spec and safe for the solenoid.
export const CASH_DRAWER_CMD = [ESC, 0x70, 0x00, 0x64, 0x64];


function buildCommands(commandSet = 'esc_pos') {
    const sets = {
        esc_pos:       { init: [ESC,0x40], alignCenter: [ESC,0x61,0x01], alignLeft: [ESC,0x61,0x00], boldOn: [ESC,0x45,0x01], boldOff: [ESC,0x45,0x00], cut: [GS,0x56,0x41,0x00], doubleHeight: [ESC,0x21,0x10], normal: [ESC,0x21,0x00] },
        esc_pos_star:  { init: [ESC,0x40], alignCenter: [ESC,0x61,0x01], alignLeft: [ESC,0x61,0x00], boldOn: [ESC,0x45],      boldOff: [ESC,0x46],      cut: [ESC,0x64,0x03], doubleHeight: [ESC,0x21,0x10], normal: [ESC,0x21,0x00] },
        esc_bixolon:   { init: [ESC,0x40], alignCenter: [ESC,0x61,0x01], alignLeft: [ESC,0x61,0x00], boldOn: [ESC,0x45,0x01], boldOff: [ESC,0x45,0x00], cut: [GS,0x56,0x00],       doubleHeight: [GS,0x21,0x11],  normal: [GS,0x21,0x00] },
        epson_tm:      { init: [ESC,0x40], alignCenter: [ESC,0x61,0x01], alignLeft: [ESC,0x61,0x00], boldOn: [ESC,0x45,0x01], boldOff: [ESC,0x45,0x00], cut: [GS,0x56,0x41,0x03], doubleHeight: [ESC,0x21,0x30], normal: [ESC,0x21,0x00] },
    };
    return sets[commandSet] || sets.esc_pos;
}

function bytes(...args) {
    // Text goes to the printer as code page 437, one byte per character (see
    // printer-text.js) - UTF-8 printed "£" as two wrong characters.
    const arrays = args.map(a => (Array.isArray(a) ? new Uint8Array(a) : a instanceof Uint8Array ? a : encodePrinterText(a)));
    const total = arrays.reduce((n, a) => n + a.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) { out.set(a, offset); offset += a.length; }
    return out;
}

/**
 * add(...) for one job: text and commands to bytes, with any Tamil or Sinhala
 * line drawn as a picture in the weight, height and alignment in force.
 */
function writer(chunks, cmd, columns) {
    let bold = false, tall = false, center = false;
    return (...parts) => {
        const pictures = parts.some(p => typeof p === 'string' && needsPicture(p));
        for (const part of parts) {
            if (part === cmd.boldOn) bold = true;
            else if (part === cmd.boldOff) bold = false;
            else if (part === cmd.doubleHeight) tall = true;
            else if (part === cmd.normal) tall = false;
            else if (part === cmd.alignCenter) center = true;
            else if (part === cmd.alignLeft) center = false;
            if (!pictures) continue;
            if (typeof part !== 'string') { chunks.push(bytes(part)); continue; }
            for (const l of (part.match(/[^\n]*\n|[^\n]+/g) || [])) {
                chunks.push(needsPicture(l) ? pictureLine(l.replace(/\n$/, ''), { columns, bold, tall, center }) : bytes(l));
            }
        }
        if (!pictures) chunks.push(bytes(...parts));
    };
}

// Printed width: one column per character as the printer gets it.
function byteLen(str) {
    return needsPicture(str) ? pictureColumns(str) : printerTextWidth(str);
}

function rPad(label, value, lineWidth) {
    if (needsPicture(label) || needsPicture(value)) return `${label}${VALUE_MARK}${value}`;
    const pad = Math.max(1, lineWidth - byteLen(label) - byteLen(value));
    return `${label}${' '.repeat(pad)}${value}`;
}

function wrapText(text, lineWidth) {
    const words = text.split(' ');
    const lines = [];
    let current = '';
    for (const word of words) {
        const candidate = current + (current ? ' ' : '') + word;
        if (byteLen(candidate) <= lineWidth) {
            current = candidate;
        } else {
            if (current) lines.push(current);
            if (byteLen(word) > lineWidth) {
                // Hard-break long words by byte width (handles multibyte £ etc.)
                let i = 0;
                while (i < word.length) {
                    let chunk = '';
                    while (i < word.length && byteLen(chunk + word[i]) <= lineWidth) {
                        chunk += word[i];
                        i++;
                    }
                    if (chunk) lines.push(chunk);
                    else i++; // safety: skip a char that exceeds lineWidth alone
                }
                current = '';
            } else {
                current = word;
            }
        }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [''];
}

function formatCustomizations(item) {
    const lines = [];
    if (!item.customizations || typeof item.customizations !== 'object') return lines;
    for (const [key, val] of Object.entries(item.customizations)) {
        let displayVal = '';
        if (key.includes('meal_customizations') && typeof val === 'object' && !Array.isArray(val)) {
            for (const [mKey, mVal] of Object.entries(val)) {
                const v = Array.isArray(mVal) ? mVal.join(', ') : String(mVal);
                if (v) lines.push(`  + ${mKey.replace(/_/g, ' ')}: ${v}`);
            }
            continue;
        }
        if (Array.isArray(val)) {
            displayVal = val.join(', ');
        } else if (typeof val === 'object' && val !== null) {
            displayVal = val.selection ? String(val.selection) : JSON.stringify(val);
        } else {
            displayVal = String(val);
        }
        if (displayVal && displayVal !== 'null') {
            // Menu option names often end in a colon ("Chicken Pieces:"), which
            // printed as "Chicken Pieces::". A meal choice ("<group>_meal_Drink")
            // is labelled by the choice; an unnamed group prints just the pick.
            const meal = /^(.*)_meal_(.+)$/.exec(key);
            const label = (meal ? meal[2] : key).replace(/_/g, ' ').replace(/\s*:+\s*$/, '').trim()
                .replace(/\b\w/g, c => c.toUpperCase());
            lines.push(label ? `  + ${label}: ${displayVal.trim()}` : `  + ${displayVal.trim()}`);
        }
    }
    return lines;
}

/**
 * Build full receipt ESC/POS bytes.
 * @param {object} order      - Order data
 * @param {object} restaurant - Restaurant data
 * @param {object} config     - Receipt config (printer_width, command_set, template, etc.)
 * @param {boolean} openCashDrawer - Append cash drawer open command after cut
 * @returns {Uint8Array} Raw ESC/POS bytes
 */
export function buildReceiptBytes(order, restaurant, config, openCashDrawer = false) {
    const cmd = buildCommands(config.command_set);
    const W = (config.printer_width === '58mm') ? 32 : 48;
    const isCompact = config.template === 'compact';
    const isMinimal = config.template === 'minimal';
    // Kitchen tickets are item-focused and never show prices/totals/payment —
    // kitchen staff don't need customer-facing money details, just what to make.
    const isKitchen = config.role === 'kitchen';
    const chunks = [];
    const add = writer(chunks, cmd, W);
    const line = (char = '-') => add(`${char.repeat(W)}\n`);
    const blank = () => add('\n');

    add(cmd.init, PRINTER_TEXT_INIT);
    add(cmd.alignCenter, cmd.boldOn, cmd.doubleHeight);
    add(`${(restaurant?.name || 'ORDER').toUpperCase()}\n`);
    add(cmd.normal, cmd.boldOff);

    if (restaurant?.address && restaurant.address !== 'null' && !isCompact) {
        add(`${restaurant.address}\n`);
    }
    if (restaurant?.phone && restaurant.phone !== 'null' && !isCompact) {
        add(`Tel: ${restaurant.phone}\n`);
    }
    // A VAT-registered business must show its VAT number on a VAT receipt.
    // Printed whenever the restaurant has one set (POS Settings, Receipt details).
    if (restaurant?.vat_number && !isKitchen) {
        add(`VAT No: ${String(restaurant.vat_number).slice(0, 24)}\n`);
    }
    if (config.header_text) {
        blank();
        add(`${config.header_text}\n`);
    }

    if (config.show_order_number !== false) {
        line('=');
        add(cmd.boldOn, cmd.doubleHeight, cmd.alignCenter);
        const orderNum = order.order_number || `#${(order.id || '').slice(-6)}`;
        add(`ORDER ${orderNum}\n`);
        add(cmd.normal, cmd.boldOff, cmd.alignLeft);
    }

    if (isKitchen) {
        add(cmd.alignCenter, cmd.boldOn);
        add('*** KITCHEN TICKET ***\n');
        add(cmd.boldOff, cmd.alignLeft);
    }

    line('=');

    const orderTypeLabel = order.order_type
        ? order.order_type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
        : (order.order_source === 'pos' ? 'POS' : order.order_source === 'kiosk' ? 'Kiosk' : 'Delivery');

    add(cmd.boldOn);
    add(`>>> ${orderTypeLabel.toUpperCase()} <<<\n`);
    add(cmd.boldOff);

    if (!isCompact) {
        const dt = new Date(order.created_date || Date.now());
        // The restaurant's own clock, as the server's copies print it.
        const timeZone = getRestaurantTimeZone(restaurant);
        const timeStr = dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone });
        const dateStr = dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone });
        add(`Time: ${timeStr}  Date: ${dateStr}\n`);
    }

    if (order.table_number) {
        add(cmd.boldOn);
        add(`TABLE: ${order.table_number}\n`);
        add(cmd.boldOff);
    }

    if (config.show_customer_details !== false && !isCompact) {
        line('-');
        const customerName = (order.guest_name && order.guest_name !== 'null')
            ? order.guest_name
            : (order.customer_email && !order.customer_email.includes('@base44') && order.customer_email !== 'null')
                ? order.customer_email
                : null;
        if (customerName) {
            add(cmd.boldOn, `${customerName}\n`, cmd.boldOff);
        }
        if (order.phone && order.phone !== 'null') add(`Tel: ${order.phone}\n`);
        if (order.delivery_address && order.delivery_address !== 'null' && order.order_type === 'delivery') {
            const addrLines = wrapText(`Addr: ${order.delivery_address}`, W);
            for (const l of addrLines) add(`${l}\n`);
        }
    }

    if (order.notes) {
        line('*');
        add(cmd.boldOn, `!! NOTES: ${order.notes}\n`, cmd.boldOff);
        line('*');
    }

    line('=');
    add(cmd.boldOn, `ITEMS (${(order.items || []).length})\n`, cmd.boldOff);
    line('-');

    const items = order.items || [];
    items.forEach((item, idx) => {
        const qty = item.quantity || 1;
        const itemLabel = `${idx + 1}. ${qty}x ${item.name}`;

        if (isKitchen) {
            // Kitchen tickets: no price, larger text — this is what to make, not what it costs.
            add(cmd.boldOn, cmd.doubleHeight);
            const nameLines = wrapText(itemLabel, W);
            for (const nl of nameLines) add(`${nl}\n`);
            add(cmd.normal, cmd.boldOff);
        } else {
            const itemPrice = `${formatMoney(((item.price || 0) * qty), restaurant)}`;
            add(cmd.boldOn);
            if (byteLen(itemLabel) + byteLen(itemPrice) + 1 <= W) {
                add(`${rPad(itemLabel, itemPrice, W)}\n`);
            } else {
                const nameLines = wrapText(itemLabel, W);
                for (const nl of nameLines) add(`${nl}\n`);
                add(`${' '.repeat(Math.max(0, W - byteLen(itemPrice)))}${itemPrice}\n`);
            }
            add(cmd.boldOff);
        }

        const custLines = formatCustomizations(item);
        for (const cl of custLines) add(`${cl}\n`);

        // The till's per-item instructions ("no onions", "well done"). They were
        // saved on the order but never printed, so the kitchen never saw them.
        const itemNote = typeof item.specialInstructions === 'string' ? item.specialInstructions.trim() : '';
        if (itemNote) {
            add(cmd.boldOn);
            for (const nl of wrapText(`  >> ${itemNote}`, W)) add(`${nl}\n`);
            add(cmd.boldOff);
        }

        if (idx < items.length - 1) blank();
    });

    line('=');

    // ── Allergens ──────────────────────────────────────────────────────────
    // The "Allergen Warnings" printer option previously did nothing at all, so
    // an owner could switch it on and believe tickets carried allergen
    // information. Items nobody has confirmed are listed SEPARATELY: their
    // absence from "CONTAINS" must never be read as meaning they are safe.
    const allergens = order._allergenSummary;
    if (config.show_allergens && allergens) {
        if (allergens.labels?.length) {
            add(cmd.boldOn);
            add(`ALLERGENS: ${allergens.labels.join(', ').toUpperCase()}\n`);
            add(cmd.boldOff);
        }
        if (allergens.unconfirmedItems?.length) {
            add(cmd.boldOn);
            add('ALLERGENS NOT CONFIRMED:\n');
            add(cmd.boldOff);
            allergens.unconfirmedItems.forEach(n => add(`  ${n}\n`));
            add('  Check before serving.\n');
        }
        if (allergens.unavailable) {
            add(cmd.boldOn, 'ALLERGEN INFO UNAVAILABLE\n', cmd.boldOff);
            add('  Could not be checked - ask the manager.\n');
        }
        if (allergens.labels?.length || allergens.unconfirmedItems?.length || allergens.unavailable) line('=');
    }

    if (!isKitchen) {
        if (!isCompact && !isMinimal) {
            const sub = `${formatMoney((order.subtotal || 0), restaurant)}`;
            add(`${rPad('Subtotal:', sub, W)}\n`);
            if ((order.delivery_fee || 0) > 0) {
                const fee = `${formatMoney(order.delivery_fee, restaurant)}`;
                add(`${rPad('Delivery:', fee, W)}\n`);
            }
            if ((order.discount || 0) > 0) {
                const disc = `-${formatMoney(order.discount, restaurant)}`;
                add(`${rPad('Discount:', disc, W)}\n`);
            }
            line('-');
        }

        const pay = receiptTotal(order);
        if (pay.service > 0) add(`${rPad(pay.label, formatMoney(pay.service, restaurant), W)}\n`);
        add(cmd.boldOn, cmd.doubleHeight, cmd.alignCenter);
        add(`TOTAL: ${formatMoney(pay.total, restaurant)}\n`);
        add(cmd.normal, cmd.boldOff, cmd.alignLeft);

        if (!isMinimal) {
            // How it was paid: both parts of a split, the tip, the change (receipt-payment.js).
            for (const [label, amount, bold] of receiptPaymentLines(order, config.show_cash_details !== false)) {
                if (label === '---') { line('-'); continue; }
                if (bold) add(cmd.boldOn);
                add(amount == null ? `${label}\n` : `${rPad(label, formatMoney(amount, restaurant), W)}\n`);
                if (bold) add(cmd.boldOff);
            }
        }
    }

    if (config.footer_text && !isKitchen) {
        line('=');
        add(cmd.alignCenter, `${config.footer_text}\n`, cmd.alignLeft);
    }

    line('=');
    add(cmd.alignCenter, 'Thank you!\n\n\n', cmd.cut);
    if (openCashDrawer) add(new Uint8Array(CASH_DRAWER_CMD));

    const total_len = chunks.reduce((n, c) => n + c.length, 0);
    const buf = new Uint8Array(total_len);
    let offset = 0;
    for (const c of chunks) { buf.set(c, offset); offset += c.length; }
    return buf;
}

export function buildTestBytes(printerName, commandSet = 'esc_pos', printerWidth = '80mm') {
    const cmd = buildCommands(commandSet);
    const W = (printerWidth === '58mm') ? 32 : 48;
    const now = new Date().toLocaleString();
    const chunks = [];
    const add = writer(chunks, cmd, W);
    const sep = () => add(`${'='.repeat(W)}\n`);

    add(cmd.init, PRINTER_TEXT_INIT, cmd.alignCenter, cmd.boldOn, cmd.doubleHeight);
    add('PRINTER TEST\n');
    add(cmd.normal, cmd.boldOff);
    sep();
    add(cmd.alignLeft);
    add(`Printer:  ${printerName || 'Printer'}\n`);
    add(`Time:     ${now}\n`);
    add(`Command:  ${commandSet}\n`);
    sep();
    add(cmd.boldOn, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcd\n', cmd.boldOff);
    add('1234567890 !@#$%^&*()_+-=[]{}|\n');
    sep();
    add(cmd.alignCenter, 'QZ Tray printer test OK!\n\n\n', cmd.cut);

    const total_len = chunks.reduce((n, c) => n + c.length, 0);
    const buf = new Uint8Array(total_len);
    let offset = 0;
    for (const c of chunks) { buf.set(c, offset); offset += c.length; }
    return buf;
}

export function buildCashDrawerBytes() {
    return new Uint8Array(CASH_DRAWER_CMD);
}

/**
 * Build EOD (End of Day) report ESC/POS bytes.
 * @param {object} restaurant - Restaurant data
 * @param {object} stats - EOD stats { orderCount, totalSales, avgOrder, totalDiscount, byMethod, cashTotal, cancelled }
 * @param {string} reportDate - Formatted date string
 * @param {object} config - Printer config (command_set, printer_width)
 * @returns {Uint8Array} Raw ESC/POS bytes
 */
export function buildEODBytes(restaurant, stats, reportDate, config = {}) {
    const cmd = buildCommands(config.command_set);
    const W = (config.printer_width === '58mm') ? 32 : 48;
    const chunks = [];
    const add = writer(chunks, cmd, W);
    const line = (char = '-') => add(`${char.repeat(W)}\n`);
    const rPadLine = (label, value) => add(`${rPad(label, value, W)}\n`);

    add(cmd.init, PRINTER_TEXT_INIT);
    add(cmd.alignCenter, cmd.boldOn, cmd.doubleHeight);
    add(`${(restaurant?.name || 'RESTAURANT').toUpperCase()}\n`);
    add(cmd.normal, cmd.boldOff);
    add('END OF DAY REPORT\n');
    add(`${reportDate}\n`);
    add(`Printed: ${new Date().toLocaleString('en-GB')}\n`);
    add(cmd.alignLeft);
    line('=');

    add(cmd.boldOn, 'SALES SUMMARY\n', cmd.boldOff);
    rPadLine('Total Orders:', String(stats.orderCount || 0));
    rPadLine('Total Sales:', `${formatMoney((stats.totalSales || 0), restaurant)}`);
    rPadLine('Avg Order:', `${formatMoney((stats.avgOrder || 0), restaurant)}`);
    if (stats.totalDiscount > 0) rPadLine('Discounts Given:', `-${formatMoney((stats.totalDiscount || 0), restaurant)}`);
    line('-');

    // stats is dayTakings() (src/lib/day-takings.js): the figures on the screen.
    const cash = (n) => formatMoney(n || 0, restaurant);
    add(cmd.boldOn, 'PAYMENT BREAKDOWN\n', cmd.boldOff);
    for (const [method, data] of Object.entries(stats.byMethod || {})) {
        rPadLine(`${method.replace(/_/g, ' ').toUpperCase()} (${data.count}):`, cash(data.total));
    }
    if (stats.refunds?.count > 0) {
        rPadLine(`Refunds given (${stats.refunds.count}):`, `-${cash(stats.refunds.total)}`);
        add('  Taken off the figures above\n');
    }
    if (stats.splitCount > 0) add(`${stats.splitCount} split payment${stats.splitCount !== 1 ? 's' : ''}: each part counted where paid\n`);
    if (stats.tips?.total > 0) {
        add('Tips, not in sales:\n');
        if (stats.tips.cash > 0) rPadLine('  Cash tips:', cash(stats.tips.cash));
        if (stats.tips.card > 0) rPadLine('  Card tips:', cash(stats.tips.card));
    }
    if (stats.service?.total > 0) {
        add('Service charge, not in sales:\n');
        if (stats.service.cash > 0) rPadLine('  Paid in cash:', cash(stats.service.cash));
        if (stats.service.card > 0) rPadLine('  Paid by card:', cash(stats.service.card));
    }
    line('-');

    add(cmd.boldOn, 'CASH SUMMARY\n', cmd.boldOff);
    rPadLine('Cash sales:', cash(stats.cashTotal));
    if (stats.tips?.cash > 0) rPadLine('Cash tips:', cash(stats.tips.cash));
    if (stats.service?.cash > 0) rPadLine('Service charge:', cash(stats.service.cash));
    rPadLine('Cash taken:', cash(stats.cashTaken));
    line('-');

    if (stats.unpaid?.count > 0) {
        add(cmd.boldOn, 'NOT PAID YET (not counted)\n', cmd.boldOff);
        if (stats.unpaid.tables.count > 0) rPadLine(`Table bills (${stats.unpaid.tables.count}):`, cash(stats.unpaid.tables.total));
        if (stats.unpaid.others.count > 0) rPadLine(`Other orders (${stats.unpaid.others.count}):`, cash(stats.unpaid.others.total));
        line('-');
    }

    if (stats.refunds?.count > 0) {
        add(cmd.boldOn, `REFUNDS (${stats.refunds.count})\n`, cmd.boldOff);
        for (const r of stats.refunds.list) {
            const num = r.order?.order_number || `#${(r.order?.id || '').slice(-6)}`;
            rPadLine(`  ${num} ${r.staff_name || ''}`.slice(0, W - 14), `-${cash(Number(r.cash || 0) + Number(r.card || 0))}`);
        }
    }
    add(cmd.boldOn, `CANCELLED (${(stats.cancelled || []).length})\n`, cmd.boldOff);
    if (!stats.cancelled || stats.cancelled.length === 0) {
        add('  None\n');
    } else {
        for (const o of stats.cancelled) {
            const num = o.order_number || `#${(o.id || '').slice(-6)}`;
            add(`  ${num}  ${formatMoney((o.total || 0), restaurant)}\n`);
        }
    }
    line('=');
    add(cmd.alignCenter, '--- End of Day Complete ---\n\n\n', cmd.cut);

    const total_len = chunks.reduce((n, c) => n + c.length, 0);
    const buf = new Uint8Array(total_len);
    let offset = 0;
    for (const c of chunks) { buf.set(c, offset); offset += c.length; }
    return buf;
}

/**
 * Build Sales Report ESC/POS bytes.
 * @param {object} restaurant - Restaurant data
 * @param {object} reportData - { reportLabel, filteredOrders, totalRevenue, cashRevenue, cardRevenue, averageOrder, peakHour, orderTypeData, menuItemsData, salesData }
 * @param {object} config - Printer config (command_set, printer_width)
 * @returns {Uint8Array} Raw ESC/POS bytes
 */
export function buildReportBytes(restaurant, reportData, config = {}) {
    const cmd = buildCommands(config.command_set);
    const W = (config.printer_width === '58mm') ? 32 : 48;
    const chunks = [];
    const add = writer(chunks, cmd, W);
    const line = (char = '-') => add(`${char.repeat(W)}\n`);
    const rPadLine = (label, value) => add(`${rPad(label, value, W)}\n`);
    const pad = (left, right) => rPad(left, right, W);

    add(cmd.init, PRINTER_TEXT_INIT);
    add(cmd.alignCenter, cmd.boldOn, cmd.doubleHeight);
    add(`${(restaurant?.name || 'POS REPORT').toUpperCase()}\n`);
    add(cmd.normal, cmd.boldOff);
    add('POS SALES REPORT\n');
    add(`${reportData.reportLabel || ''}\n`);
    add(`Printed: ${new Date().toLocaleString('en-GB')}\n`);
    add(cmd.alignLeft);
    line('=');

    add(cmd.boldOn, 'SUMMARY\n', cmd.boldOff);
    line('-');
    rPadLine('Total Orders:', String(reportData.filteredOrders?.length || 0));
    rPadLine('Total Revenue:', `${formatMoney((reportData.totalRevenue || 0), restaurant)}`);
    if (reportData.refunds?.total > 0) rPadLine('Refunds, taken off:', `${formatMoney(reportData.refunds.total, restaurant)}`);
    rPadLine('Cash:', `${formatMoney((reportData.cashRevenue || 0), restaurant)}`);
    rPadLine('Card:', `${formatMoney((reportData.cardRevenue || 0), restaurant)}`);
    rPadLine('Avg Order:', `${formatMoney((reportData.averageOrder || 0), restaurant)}`);
    rPadLine('Peak Hour:', String(reportData.peakHour || 'N/A'));

    if (reportData.orderTypeData?.length > 0) {
        line('=');
        add(cmd.boldOn, 'ORDER TYPES\n', cmd.boldOff);
        line('-');
        for (const ot of reportData.orderTypeData) {
            rPadLine(`${ot.name.replace(/_/g, ' ').toUpperCase()}:`, String(ot.value));
        }
    }

    if (reportData.menuItemsData?.length > 0) {
        line('=');
        add(cmd.boldOn, 'TOP ITEMS\n', cmd.boldOff);
        line('-');
        for (const item of reportData.menuItemsData.slice(0, 8)) {
            const short = item.name.length > W - 12 ? item.name.slice(0, W - 14) + '..' : item.name;
            add(`${pad(short, `x${item.count} ${formatMoney((item.revenue || 0), restaurant)}`)}\n`);
        }
    }

    if (reportData.salesData?.length > 1) {
        line('=');
        add(cmd.boldOn, 'DAILY BREAKDOWN\n', cmd.boldOff);
        line('-');
        for (const d of reportData.salesData) {
            rPadLine(d.date, `${formatMoney((d.total || 0), restaurant)}`);
        }
    }

    line('=');
    add(cmd.alignCenter, '--- End of Report ---\n\n\n', cmd.cut);

    const total_len = chunks.reduce((n, c) => n + c.length, 0);
    const buf = new Uint8Array(total_len);
    let offset = 0;
    for (const c of chunks) { buf.set(c, offset); offset += c.length; }
    return buf;
}