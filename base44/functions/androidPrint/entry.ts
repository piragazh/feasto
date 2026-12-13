import { createClientFromRequest } from 'npm:@base44/sdk@0.8.25';

/**
 * androidPrint — backend function that acts as a relay to the Android PrintService app.
 *
 * The Android app runs an HTTP server on the local tablet (default: http://<tablet-ip>:8080).
 * This function:
 *   1. Accepts a print request from the web frontend (with order/config data).
 *   2. Generates ESC/POS bytes via the same helpers used in networkPrint.
 *   3. Base64-encodes them.
 *   4. POSTs to the Android app's /print endpoint on the local network.
 *
 * The Android app then relays the bytes to the physical printer via TCP, Bluetooth, or USB.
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
const CASH_DRAWER_CMD = [ESC, 0x70, 0x00, 0x64, 0x64];

// region-clock:start
// SYNC RULE: server copy of getRestaurantTimeZone (src/lib/region.js).
// Every copy must be identical to scripts/region-clock.snippet.js;
// scripts/check-region.mjs enforces it and compares it with region.js.
const REGION_CLOCK = { GB: 'Europe/London', LK: 'Asia/Colombo' };
function regionClockTz(restaurant) {
    const tz = typeof restaurant?.timezone === 'string' ? restaurant.timezone.trim() : '';
    if (tz && tz.toUpperCase() !== 'UTC') {
        try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return tz; } catch (_) { /* fall through */ }
    }
    const c = typeof restaurant?.country === 'string' ? restaurant.country.trim().toUpperCase() : '';
    return REGION_CLOCK[c] || 'Europe/London';
}
// region-clock:end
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

function buildCommands(commandSet = 'esc_pos') {
    const sets = {
        esc_pos:     { init: [ESC,0x40, 0x1C,0x2E, 0x1B,0x74,0x00], alignCenter: [ESC,0x61,0x01], alignLeft: [ESC,0x61,0x00], boldOn: [ESC,0x45,0x01], boldOff: [ESC,0x45,0x00], cut: [GS,0x56,0x41,0x00], doubleHeight: [ESC,0x21,0x10], normal: [ESC,0x21,0x00] },
        esc_pos_star: { init: [ESC,0x40, 0x1C,0x2E, 0x1B,0x74,0x00], alignCenter: [ESC,0x61,0x01], alignLeft: [ESC,0x61,0x00], boldOn: [ESC,0x45],      boldOff: [ESC,0x46],      cut: [ESC,0x64,0x03], doubleHeight: [ESC,0x21,0x10], normal: [ESC,0x21,0x00] },
        esc_bixolon: { init: [ESC,0x40, 0x1C,0x2E, 0x1B,0x74,0x00], alignCenter: [ESC,0x61,0x01], alignLeft: [ESC,0x61,0x00], boldOn: [ESC,0x45,0x01], boldOff: [ESC,0x45,0x00], cut: [GS,0x56,0x00],       doubleHeight: [GS,0x21,0x11],  normal: [GS,0x21,0x00] },
        epson_tm:    { init: [ESC,0x40, 0x1C,0x2E, 0x1B,0x74,0x00], alignCenter: [ESC,0x61,0x01], alignLeft: [ESC,0x61,0x00], boldOn: [ESC,0x45,0x01], boldOff: [ESC,0x45,0x00], cut: [GS,0x56,0x41,0x03], doubleHeight: [ESC,0x21,0x30], normal: [ESC,0x21,0x00] },
    };
    return sets[commandSet] || sets.esc_pos;
}

// ── PRINTER TEXT (shared - keep identical in every copy) ─────────────────────
// FS . = leave Chinese/Kanji mode; ESC t 0 = code page 437.
const PRINTER_TEXT_INIT = [0x1C, 0x2E, 0x1B, 0x74, 0x00];

const CP437 = {
    '£': 0x9C, '¥': 0x9D, '¢': 0x9B, '°': 0xF8, '±': 0xF1, '½': 0xAB, '¼': 0xAC, '·': 0xFA, '²': 0xFD,
    'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ä': 0x84, 'à': 0x85, 'å': 0x86, 'ç': 0x87, 'ê': 0x88,
    'ë': 0x89, 'è': 0x8A, 'ï': 0x8B, 'î': 0x8C, 'ì': 0x8D, 'Ä': 0x8E, 'Å': 0x8F, 'É': 0x90, 'æ': 0x91,
    'Æ': 0x92, 'ô': 0x93, 'ö': 0x94, 'ò': 0x95, 'û': 0x96, 'ù': 0x97, 'ÿ': 0x98, 'Ö': 0x99, 'Ü': 0x9A,
    'á': 0xA0, 'í': 0xA1, 'ó': 0xA2, 'ú': 0xA3, 'ñ': 0xA4, 'Ñ': 0xA5, 'ß': 0xE1, '¿': 0xA8, '¡': 0xAD,
};
// Characters with no place in code page 437, written the way a person would.
const PRINTER_SUBS = {
    '€': 'EUR', '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '−': '-',
    '…': '...', '•': '*', '×': 'x', '✓': 'v', '✔': 'v', '→': '->', ' ': ' ', '​': '',
    '₹': 'Rs', '₨': 'Rs',
};

/** One character -> the bytes the printer should get (1 byte, or an ASCII spelling). */
function printerChar(ch) {
    const code = ch.codePointAt(0);
    if (code === 0x0A || code === 0x0D || code === 0x09 || (code >= 0x20 && code < 0x7F)) return [code];
    if (CP437[ch] != null) return [CP437[ch]];
    if (PRINTER_SUBS[ch] != null) return Array.from(PRINTER_SUBS[ch], c => c.charCodeAt(0));
    // é written as e + accent, etc: keep the letter, drop the accent.
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base && base !== ch && base.length === 1 && base.charCodeAt(0) < 0x7F) return [base.charCodeAt(0)];
    if (code < 0x20) return [];                 // other control characters: drop
    return code > 0xFFFF ? [] : [0x3F];         // emoji: drop; anything else: "?"
}

/** A string as printer bytes (code page 437). */
function encodePrinterText(str) {
    const out = [];
    for (const ch of String(str ?? '')) for (const b of printerChar(ch)) out.push(b);
    return new Uint8Array(out);
}

/** Printed width of a string, in characters - what padding must count. */
function printerTextWidth(str) {
    return encodePrinterText(str).length;
}
// ── END PRINTER TEXT ─────────────────────────────────────────────────────────

// Receipt text is printed as code page 437 (one byte per character), not
// UTF-8 - see the PRINTER TEXT block. Widths are counted the same way.
const encoder = { encode: (s) => encodePrinterText(s) };

function bytes(...args) {
    const arrays = args.map(a => Array.isArray(a) ? new Uint8Array(a) : encoder.encode(a));
    const total = arrays.reduce((n, a) => n + a.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) { out.set(a, offset); offset += a.length; }
    return out;
}

function buildCashDrawerBytes() {
    return new Uint8Array(CASH_DRAWER_CMD);
}

function buildReceiptBytes(order, restaurant, config, openCashDrawer = false) {
    const cmd = buildCommands(config.command_set);
    const lineWidth = (config.printer_width === '58mm') ? 32 : 48;
    const chunks = [];
    const add = (...parts) => chunks.push(bytes(...parts));

    add(cmd.init);
    add(cmd.alignCenter, cmd.boldOn);
    add(`${restaurant?.name || 'ORDER'}\n`);
    add(cmd.boldOff, cmd.normal);

    if (restaurant?.address && config.template !== 'compact') {
        add(`${restaurant.address}\n`);
    }
    add(cmd.alignLeft);
    add('================================\n');

    if (config.header_text) {
        add(`${config.header_text}\n`);
        add('================================\n');
    }

    if (config.show_order_number !== false) {
        add(cmd.boldOn, cmd.alignCenter);
        const orderNum = order.order_number || `#${(order.id || '').slice(-6)}`;
        add(`ORDER ${orderNum}\n`);
        add(cmd.normal, cmd.boldOff, cmd.alignLeft);
    }

    if (config.template !== 'compact') {
        const _dt = new Date(order.created_date || Date.now());
        // Printed on the restaurant's own clock (UK unless its country says otherwise).
        const _tz = regionClockTz(restaurant);
        const _timeStr = _dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: _tz });
        const _dateStr = _dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: _tz });
        add(`${_timeStr}  ${_dateStr}\n`);
    }
    const orderTypeLabel = order.order_type
        ? order.order_type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
        : (order.order_source === 'pos' ? 'POS' : 'Delivery');
    add(`Type: ${orderTypeLabel}\n`);
    add('--------------------------------\n');

    if (config.show_customer_details !== false && config.template !== 'compact') {
        add(cmd.boldOn, 'Customer:\n', cmd.boldOff);
        const customerName = order.guest_name || order.created_by || 'N/A';
        add(`${customerName}\n`);
        if (order.phone) add(`Tel: ${order.phone}\n`);
        if (order.delivery_address) add(`${order.delivery_address}\n`);
        add('--------------------------------\n');
    }

    for (const item of (order.items || [])) {
        const itemName = `${item.quantity}x ${item.name}`;
        const price = `${regionMoney(((item.price || 0) * item.quantity), restaurant)}`;
        // Use byte lengths — £ is 2 bytes in UTF-8 but 1 JS char, causing price to wrap
        const itemBytes = encoder.encode(itemName).length;
        const priceBytes = encoder.encode(price).length;
        if (itemBytes + priceBytes + 1 <= lineWidth) {
            const padding = lineWidth - itemBytes - priceBytes;
            add(`${itemName}${' '.repeat(padding)}${price}\n`);
        } else {
            // Name too long — truncate and put price on same line
            const maxNameBytes = lineWidth - priceBytes - 1;
            let truncated = itemName;
            while (encoder.encode(truncated).length > maxNameBytes) truncated = truncated.slice(0, -1);
            const padding = lineWidth - encoder.encode(truncated).length - priceBytes;
            add(`${truncated}${' '.repeat(Math.max(1, padding))}${price}\n`);
        }
        if (item.customizations && config.template === 'detailed') {
            for (const [k, v] of Object.entries(item.customizations)) {
                if (typeof v !== 'object') add(`  ${k}: ${v}\n`);
            }
        }
    }

    add('================================\n');
    const totalStr = `${regionMoney((order.total || 0), restaurant)}`;
    add(cmd.boldOn);
    const totalBytes = encoder.encode(totalStr).length;
    add(`TOTAL:${' '.repeat(Math.max(1, lineWidth - 6 - totalBytes))}${totalStr}\n`);
    add(cmd.normal, cmd.boldOff);

    if (order.notes) {
        add('--------------------------------\n');
        add(`Notes: ${order.notes}\n`);
    }

    if (config.footer_text) {
        add('================================\n');
        add(cmd.alignCenter, `${config.footer_text}\n`, cmd.alignLeft);
    }

    add('================================\n');
    add(cmd.alignCenter, 'Thank you!\n\n\n');
    add(cmd.cut);
    if (openCashDrawer) chunks.push(new Uint8Array(CASH_DRAWER_CMD));

    const total_len = chunks.reduce((n, c) => n + c.length, 0);
    const buf = new Uint8Array(total_len);
    let offset = 0;
    for (const c of chunks) { buf.set(c, offset); offset += c.length; }
    return buf;
}

function buildTestBytes(commandSet) {
    const cmd = buildCommands(commandSet);
    const now = new Date().toLocaleString();
    const chunks = [];
    const add = (...parts) => chunks.push(bytes(...parts));

    add(cmd.init, cmd.alignCenter, cmd.boldOn, cmd.doubleHeight);
    add('ANDROID PRINT TEST\n');
    add(cmd.normal, cmd.boldOff);
    add('================================\n');
    add(cmd.alignLeft);
    add(`Time:    ${now}\n`);
    add(`Mode:    Android PrintService\n`);
    add('================================\n');
    add(cmd.boldOn, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ\n', cmd.boldOff);
    add('1234567890 !@#$%^&*()_+-=[]\n');
    add('================================\n');
    add(cmd.alignCenter, 'Android bridge connected!\n\n\n');
    add(cmd.cut);

    const total_len = chunks.reduce((n, c) => n + c.length, 0);
    const buf = new Uint8Array(total_len);
    let offset = 0;
    for (const c of chunks) { buf.set(c, offset); offset += c.length; }
    return buf;
}

Deno.serve(async (req) => {
    try {
        const base44 = createClientFromRequest(req);

        // Parse body FIRST so api_key in body is available for auth
        const body = await req.json();

        // Allow API key auth (Android agents) OR user session (dashboard)
        const apiKey = req.headers.get('x-api-key') || body.api_key;
        const validApiKey = Deno.env.get('ANDROID_APP_API_KEY');
        const hasValidApiKey = validApiKey && apiKey === validApiKey;

        if (!hasValidApiKey) {
            const user = await base44.auth.me().catch(() => null);
            if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const {
            action,            // 'test' | 'print_receipt' | 'ping'
            tablet_ip,         // IP address of the Android tablet on the LAN
            tablet_port,       // Port the Android HTTP server is listening on (default: 8080)
            printer_ip,        // Forwarded to Android app — the actual printer IP
            printer_port,      // Forwarded to Android app — the printer port (default: 9100)
            command_set,
            order,
            restaurant,
            config,
            open_cash_drawer,  // boolean — if true, appends ESC/POS cash drawer open command after cut
        } = body;

        if (!tablet_ip) {
            return Response.json({ error: 'tablet_ip is required' }, { status: 400 });
        }

        const androidPort = parseInt(String(tablet_port || '').trim()) || 8080;
        const androidBaseUrl = `http://${String(tablet_ip).trim()}:${androidPort}`;

        // ── PING: just check if the Android app is reachable ──────────────
        if (action === 'ping') {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 5000);
            try {
                const res = await fetch(`${androidBaseUrl}/ping`, { signal: controller.signal });
                clearTimeout(timer);
                const text = await res.text().catch(() => '');
                return Response.json({ success: true, message: `Android PrintService is reachable at ${androidBaseUrl}`, response: text });
            } catch (e) {
                clearTimeout(timer);
                return Response.json({ success: false, message: `Cannot reach Android PrintService at ${androidBaseUrl} — ${e.message}` });
            }
        }

        // ── Build ESC/POS bytes ────────────────────────────────────────────
        let rawBytes;
        if (action === 'test') {
            rawBytes = buildTestBytes(command_set || 'esc_pos');
        } else if (action === 'print_receipt') {
            if (!order) return Response.json({ error: 'order is required for print_receipt' }, { status: 400 });
            const mergedConfig = {
                printer_width: '80mm',
                command_set: 'esc_pos',
                template: 'standard',
                show_order_number: true,
                show_customer_details: true,
                header_text: '',
                footer_text: '',
                ...(config || {}),
            };
            rawBytes = buildReceiptBytes(order, restaurant || {}, mergedConfig, !!open_cash_drawer);
        } else {
            return Response.json({ error: 'action must be: test, print_receipt, ping' }, { status: 400 });
        }

        // ── Base64-encode and POST to Android app ─────────────────────────
        // Use loop instead of spread to avoid stack overflow on large receipts
        let _binary = '';
        for (let i = 0; i < rawBytes.length; i++) _binary += String.fromCharCode(rawBytes[i]);
        const base64Data = btoa(_binary);

        const payload = {
            base64EscPosData: base64Data,
            printerIp: printer_ip || null,
            printerPort: printer_port || '9100',
        };

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);

        let androidRes;
        try {
            androidRes = await fetch(`${androidBaseUrl}/print`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: controller.signal,
            });
        } catch (e) {
            clearTimeout(timer);
            return Response.json({
                error: `Could not reach Android PrintService at ${androidBaseUrl}. Make sure the app is running on the tablet and both devices are on the same Wi-Fi network. Details: ${e.message}`
            }, { status: 502 });
        }
        clearTimeout(timer);

        const responseText = await androidRes.text().catch(() => '');
        let responseData = {};
        try { responseData = JSON.parse(responseText); } catch { responseData = { raw: responseText }; }

        if (!androidRes.ok) {
            return Response.json({ error: `Android PrintService returned ${androidRes.status}`, details: responseData }, { status: 502 });
        }

        return Response.json({
            success: true,
            message: `Print job sent to Android PrintService at ${androidBaseUrl}`,
            android_response: responseData,
            bytes_sent: rawBytes.length,
        });

    } catch (error) {
        return Response.json({ error: error.message }, { status: 500 });
    }
});