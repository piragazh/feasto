/**
 * src/lib/ticket-preview.js
 * A ticket on screen exactly as the printer prints it: read back from the bytes
 * the printer is sent, not drawn a second time from the order. The old pictures
 * in the template picker were made up, and no printer printed them.
 *
 * readTicket() is plain data, drawTicket() puts it on a canvas.
 */
import { printedChar } from './printer-text.js';

/**
 * @returns {Array<{ type: 'text', text, bold, tall, wide, small, center } | { type: 'picture', rowBytes, height, data } | { type: 'cut' }>}
 */
export function readTicket(bytes) {
    const out = [];
    let text = '', bold = false, tall = false, wide = false, small = false, center = false;
    // The line's own look is the one in force at its first letter.
    let look = null;
    const end = () => { out.push({ type: 'text', text, ...(look || { bold, tall, wide, small, center }) }); text = ''; look = null; };
    for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i], n = bytes[i + 1], a = bytes[i + 2];
        if (b === 0x1B) {
            if (n === 0x40) { bold = tall = wide = small = center = false; i += 1; }
            else if (n === 0x61) { center = a === 1; i += 2; }
            else if (n === 0x45) { bold = a === 1; i += 2; }
            else if (n === 0x4D) { small = a === 1; i += 2; }
            else if (n === 0x21) { small = !!(a & 1); tall = !!(a & 0x10); wide = !!(a & 0x20); i += 2; }
            else if (n === 0x70) i += 4;
            else i += 2;                                   // ESC t n, ESC d n
        } else if (b === 0x1C) i += 1;                      // FS .
        else if (b === 0x1D && n === 0x21) { tall = !!(a & 0x0F); wide = !!(a & 0xF0); i += 2; }
        else if (b === 0x1D && n === 0x56) { out.push({ type: 'cut' }); i += a === 0x41 ? 3 : 2; }
        else if (b === 0x1D && n === 0x76) {
            const rowBytes = bytes[i + 4] | (bytes[i + 5] << 8), height = bytes[i + 6] | (bytes[i + 7] << 8);
            out.push({ type: 'picture', rowBytes, height, data: bytes.slice(i + 8, i + 8 + rowBytes * height) });
            i += 7 + rowBytes * height;
        } else if (b === 0x0A) {
            // A picture is a line of its own: the line feed after it prints nothing.
            if (text || out[out.length - 1]?.type !== 'picture') end();
        } else { if (!look) look = { bold, tall, wide, small, center }; text += printedChar(b); }
    }
    if (text) end();
    return out;
}

/** Letters as the printer spaces them: 12 dots wide, or 9 for the small ones. */
const cell = (l) => (l.small ? 9 : 12) * (l.wide ? 2 : 1);

/** The lines as they come out: one longer than the paper runs on to the next. */
export function laidOut(lines, paperDots) {
    return lines.flatMap((l) => {
        if (l.type !== 'text') return [l];
        const fits = Math.floor(paperDots / cell(l)), rows = [];
        for (let at = 0; at < Math.max(1, l.text.length); at += fits) rows.push({ ...l, text: l.text.slice(at, at + fits) });
        return rows;
    });
}

const rowHeight = (l) => (l.type === 'picture' ? l.height : l.type === 'cut' ? 0 : l.tall ? 54 : l.small ? 24 : 30);

/** Draw it. The canvas gets one pixel per printer dot; size it on screen with CSS. */
export function drawTicket(canvas, bytes, paperDots) {
    const rows = laidOut(readTicket(bytes), paperDots).filter((l) => l.type !== 'cut');
    while (rows.length && rows[rows.length - 1].type === 'text' && !rows[rows.length - 1].text.trim()) rows.pop();
    const margin = 24;
    canvas.width = paperDots + margin * 2;
    canvas.height = Math.max(60, rows.reduce((h, l) => h + rowHeight(l), margin * 2));
    const ctx = canvas.getContext('2d');
    if (!ctx) return rows;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#111';
    ctx.textBaseline = 'alphabetic';
    let y = margin;
    for (const l of rows) {
        if (l.type === 'picture') {
            for (let r = 0; r < l.height; r++) for (let x = 0; x < l.rowBytes * 8; x++) {
                if (l.data[r * l.rowBytes + (x >> 3)] & (0x80 >> (x & 7))) ctx.fillRect(margin + x, y + r, 1, 1);
            }
        } else {
            const step = cell(l), left = l.center ? Math.max(0, (paperDots - l.text.length * step) / 2) : 0;
            ctx.font = `${l.bold ? 'bold ' : ''}${l.small ? 17 : 21}px "Courier New", Courier, monospace`;
            for (let i = 0; i < l.text.length; i++) {
                ctx.setTransform(l.wide ? 2 : 1, 0, 0, l.tall ? 2 : 1, margin + left + i * step, y);
                ctx.fillText(l.text[i], 0, l.small ? 17 : 21);
            }
            ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
        y += rowHeight(l);
    }
    return rows;
}

/** An order with one of everything a ticket can show, for the picture and the test print. */
export function sampleOrder({ country, parcel = false } = {}) {
    const whole = country === 'LK';
    const p = (pounds, rupees) => (whole ? rupees : pounds);
    const items = [
        { name: whole ? 'Masala Dosai' : 'Chicken Burger', quantity: 2, price: p(4.5, 450), customizations: { Extra: whole ? 'Sambar' : 'Cheese' } },
        { name: whole ? 'Kothu Roti' : 'Large Fries', quantity: 1, price: p(2.5, 850), specialInstructions: 'No onions' },
        { name: whole ? 'Plain Tea' : 'Orange Juice', quantity: 1, price: p(1.5, 100) },
    ];
    const total = items.reduce((n, i) => n + i.price * i.quantity, 0), given = p(20, 2000);
    return {
        id: 'sample000123', order_number: 'P-123', order_type: 'takeaway', order_source: 'pos', created_date: new Date().toISOString(),
        items, subtotal: total, total, payment_method: 'cash', cash_amount: total, cash_tendered: given, change_due: given - total,
        ...(parcel ? { guest_name: 'Name' } : {}),
    };
}
