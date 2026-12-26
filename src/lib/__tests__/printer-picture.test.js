import { describe, it, expect, afterEach } from 'vitest';
import { buildReceiptBytes, buildReportBytes } from '../escpos.js';
import { needsPicture, setCanvasFactory } from '../printer-picture.js';

// A canvas that inks a solid block where each piece of text would go: enough to
// see where text lands and that the bytes are well formed.
const fakeCanvas = (w, h) => {
    const px = new Uint8ClampedArray(w * h * 4).fill(255);
    let tx = 0, sx = 1, sy = 1;
    const ctx = {
        measureText: (t) => ({ width: [...String(t)].length * 14 }),
        setTransform: (a, b, c, d, e) => { sx = a; sy = d; tx = e; }, fillRect() {},
        fillText: (t) => { const x1 = Math.min(w, Math.round(tx + [...String(t)].length * 14 * sx)); for (let y = 5; y < Math.min(h, 25 * sy); y++) for (let x = Math.round(tx); x < x1; x++) px[(y * w + x) * 4] = px[(y * w + x) * 4 + 1] = px[(y * w + x) * 4 + 2] = 0; },
        getImageData: () => ({ data: px }),
    };
    return { getContext: () => ctx };
};
const shop = { name: 'Prince Hotel', country: 'LK', address: 'Vavuniya' };
const cfg = { printer_width: '80mm', command_set: 'esc_pos', template: 'detailed', footer_text: 'நன்றி' };
const order = (name) => ({ order_number: 'P-001', order_type: 'takeaway', created_date: '2026-12-26T02:00:00Z', subtotal: 1250, total: 1250, payment_method: 'cash', items: [{ name, quantity: 1, price: 1250, customizations: {} }] });
const text = (b) => String.fromCharCode(...b);
/** The pictures in a job, and the job with them cut out. */
const pictures = (b) => {
    const found = []; let rest = '';
    for (let i = 0; i < b.length;) {
        if (b[i] === 0x1D && b[i + 1] === 0x76 && b[i + 2] === 0x30) {
            const row = b[i + 4] + b[i + 5] * 256, h = b[i + 6] + b[i + 7] * 256;
            found.push({ row, h, data: b.slice(i + 8, i + 8 + row * h) }); i += 8 + row * h;
        } else rest += String.fromCharCode(b[i++]);
    }
    return { found, rest };
};

describe('Tamil and Sinhala receipts', () => {
    afterEach(() => setCanvasFactory(null));

    it('draws those lines and leaves every other line as text', () => {
        setCanvasFactory(fakeCanvas);
        const { found, rest } = pictures(buildReceiptBytes(order('மசாலா தோசை'), shop, cfg));
        expect(found).toHaveLength(2);                                     // the item and the footer
        expect(found.every((p) => p.row === 72 && p.data.length === p.row * p.h)).toBe(true);   // 576 dots
        expect(rest).toContain('PRINCE HOTEL'); expect(rest).toContain('TOTAL: Rs 1,250.00'); expect(rest).not.toContain('?');
        const row = found[0].data.slice(10 * 72, 11 * 72);
        expect(row[0]).toBe(0xFF); expect(row[71]).toBe(0xFF); expect(row[45]).toBe(0);          // name left, price against the right edge
    });
    it('58mm paper: 384 dots', () => {
        setCanvasFactory(fakeCanvas);
        expect(pictures(buildReceiptBytes(order('මසාලා'), shop, { ...cfg, printer_width: '58mm' })).found[0].row).toBe(48);
    });
    it('kitchen tickets and sales reports draw them too', () => {
        setCanvasFactory(fakeCanvas);
        expect(pictures(buildReceiptBytes(order('தோசை'), shop, { ...cfg, role: 'kitchen' })).found).toHaveLength(1);
        expect(pictures(buildReportBytes(shop, { menuItemsData: [{ name: 'தோசை', count: 2, revenue: 600 }] }, cfg)).found).toHaveLength(1);
    });
    it('REGRESSION GUARD: English receipts are byte for byte the same with or without a canvas', () => {
        const uk = { name: 'Tilbury Chicken', vat_number: 'GB1' }, o = order('Café £5 “special” 🌶');
        const plain = text(buildReceiptBytes(o, uk, { ...cfg, footer_text: "Thanks" }));
        setCanvasFactory(fakeCanvas);
        expect(text(buildReceiptBytes(o, uk, { ...cfg, footer_text: "Thanks" }))).toBe(plain);
        expect(needsPicture('Café £5 “special” 🌶 中文')).toBe(false);
    });
    it('with no canvas (a server) the text still goes out', () => {
        expect(needsPicture('தோசை')).toBe(false);
        expect(text(buildReceiptBytes(order('தோசை'), shop, cfg))).toContain('Rs 1,250.00');
    });
    it("prints the shop's own time", () => {
        expect(text(buildReceiptBytes(order('Tea'), shop, { ...cfg, footer_text: '' }))).toContain('Time: 07:30  Date: 26 Dec');
        expect(text(buildReceiptBytes(order('Tea'), { name: 'UK' }, { ...cfg, footer_text: '' }))).toContain('Time: 02:00  Date: 26 Dec');
    });
});
