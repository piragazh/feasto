import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildReceiptBytes } from '../escpos.js';
import { RECEIPT_TEMPLATES, printedLook } from '../ticket-look.js';
import { laidOut, readTicket, sampleOrder } from '../ticket-preview.js';
import { raster, qrRaster } from '../printer-raster.js';
import { dither } from '../printer-logo.js';
import { ORDERS, SAVED, SHOP } from './ticket-fixtures.js';

const sha = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const print = (order, over = {}, shop = SHOP, extra) => buildReceiptBytes(order, shop, { printer_width: '80mm', command_set: 'esc_pos', role: 'receipt', show_order_number: true, layout: 2, ...over }, false, extra);
const lines = (b) => readTicket(b).filter((l) => l.type === 'text');
const text = (b) => lines(b).map((l) => l.text).join('\n');

describe('a printer saved before the layouts printed', () => {
    it('REGRESSION GUARD: Tilbury\'s receipts come out byte for byte as before, though "Detailed, Large, logo" was ticked', () => {
        const look = { ...SAVED, ...printedLook(SAVED) };
        expect(look).toMatchObject({ template: 'standard', font_size: 'medium', show_logo: false });
        expect(ORDERS.map((o) => sha(buildReceiptBytes(o, SHOP, look)))).toEqual(['cfba268fa6aa0605', 'f6dc316412c57933', '730e70334b29b9df', '62a46544297135f7']);
    });
    it('keeps what it chose once it is saved again, and doing it twice changes nothing', () => {
        const saved = { ...SAVED, layout: 2 };
        expect(printedLook(saved)).toEqual({ layout: 2, template: 'detailed', font_size: 'large', show_logo: true });
        expect(printedLook(printedLook(SAVED))).toEqual(printedLook(SAVED));
    });
    it('Compact and Minimal did print, so they stay; the old Custom is Standard', () => {
        expect(printedLook({ template: 'compact' }).template).toBe('compact');
        expect(printedLook({ template: 'custom', layout: 2 }).template).toBe('standard');
    });
});

describe('every choice on the Printers screen changes the paper', () => {
    const order = sampleOrder();
    it('the five layouts are five different receipts, each with the number, the items and the total', () => {
        const all = RECEIPT_TEMPLATES.map((template) => print(order, { template }));
        expect(new Set(all.map(sha)).size).toBe(5);
        for (const b of all) { expect(text(b)).toMatch(/ORDER P-123/); expect(text(b)).toMatch(/2x Chicken Burger/); expect(text(b)).toMatch(/TOTAL: £13\.00/); expect(text(b)).toMatch(/No onions/); }
    });
    it('detailed has the price of each and the number of items', () => { expect(text(print(order, { template: 'detailed' }))).toMatch(/2 x £4\.50 each[\s\S]*Number of items: +4/); });
    it('compact and minimal use much less paper', () => {
        const long = lines(print(order, { template: 'standard' })).length;
        for (const template of ['compact', 'minimal']) expect(lines(print(order, { template })).length).toBeLessThan(long * 0.65);
    });
    it('minimal still says when money is owed, and what was taken off', () => {
        const t = text(print({ ...ORDERS[3], discount: 1 }, { template: 'minimal' })); expect(t).toMatch(/TO PAY ON COLLECTION: +£5\.00/); expect(t).toMatch(/Discount: +-£1\.00/);
    });
    it('large: food and totals in tall letters; small: more letters to a line', () => {
        const line = (b, re) => lines(b).find((l) => re.test(l.text));
        expect(line(print(order, { font_size: 'large' }), /Chicken Burger/)).toMatchObject({ tall: true, wide: false, bold: true });
        expect(line(print(order, { font_size: 'medium' }), /Chicken Burger/).tall).toBe(false);
        const small = line(print(order, { font_size: 'small' }), /Chicken Burger/); expect(small.small).toBe(true); expect(small.text.length).toBe(64);
    });
    it('nothing runs over the edge of the paper, in any layout, size, width or make of printer', () => {
        const long = { ...order, items: [...order.items, { name: 'Naga spicy Wrap meal with everything on it and a good deal more besides', quantity: 12, price: 123.45, customizations: { Extra: ['Cheese', 'Bacon', 'Onion rings'] }, specialInstructions: 'Cut in four, sauce on the side, and no salt at all please' }] };
        for (const role of ['receipt', 'kitchen', 'parcel']) for (const template of RECEIPT_TEMPLATES) for (const font_size of ['small', 'medium', 'large']) for (const printer_width of ['80mm', '58mm']) for (const command_set of ['esc_pos', 'epson_tm', 'esc_bixolon']) {
            const b = print(long, { role, template, font_size, printer_width, command_set }, { name: 'Shop' });
            const items = lines(b).filter((l) => /Naga|Burger|besides|£|Cut in/.test(l.text) && !/TOTAL/.test(l.text));
            for (const l of items) expect(laidOut([l], printer_width === '58mm' ? 384 : 576), `${role} ${template} ${font_size} ${printer_width} ${command_set}: ${l.text}`).toHaveLength(1);
        }
    });
    it('the logo, a QR code and the words at the bottom', () => {
        const logo = raster(16, 10, () => true, 280), b = print(order, { qr_text: 'https://mealdrop.co.uk/x', qr_label: 'Order online', footer_text: 'Wi-Fi: guest\nSee you soon' }, SHOP, { logo });
        const pics = readTicket(b).filter((l) => l.type === 'picture'); expect(pics.length).toBeGreaterThanOrEqual(3); expect(pics[0].height).toBe(10);
        expect(text(b)).toMatch(/Order online[\s\S]*Wi-Fi: guest\nSee you soon/);
        expect(qrRaster('', 576)).toBeNull(); expect(qrRaster('x'.repeat(4000), 576)).toBeNull();
    });
    it('a picture is sent in bands a cheap printer can hold', () => { expect(readTicket(raster(100, 250, () => true)).map((p) => p.height)).toEqual([96, 96, 58]); });
    it('grey in a logo becomes dots, not a black block or nothing', () => { const d = dither(new Array(400).fill(128), 20, 20); const on = d.reduce((a, b) => a + b, 0); expect(on).toBeGreaterThan(150); expect(on).toBeLessThan(250); });
});

describe('kitchen and parcel tickets', () => {
    const order = { ...sampleOrder(), guest_name: 'Sam', phone: '07123', notes: 'Nut allergy', table_number: 'Table 4' };
    it('have no prices, and the table and number in double size', () => {
        const b = print(order, { role: 'kitchen' }); expect(text(b)).not.toMatch(/£|TOTAL|Tel:/); expect(text(b)).toMatch(/KITCHEN TICKET[\s\S]*TABLE 4\nORDER P-123[\s\S]*NOTES: Nut allergy[\s\S]*2x Chicken Burger\n {4}\+ Extra: Cheese[\s\S]*>> No onions/);
        expect(lines(b).find((l) => l.text === 'TABLE 4')).toMatchObject({ tall: true, wide: true, center: true });
    });
    it('the parcel ticket: who it is for, boxes to tick, paid or what to take', () => {
        const paid = text(print(order, { role: 'parcel' })); expect(paid).toMatch(/PARCEL[\s\S]*Sam\nTel: 07123[\s\S]*\[ \] 2x Chicken Burger[\s\S]*4 items\nPAID/); expect(paid).not.toMatch(/£/);
        expect(text(print({ ...order, pay_on: 'collection', payment_status: 'pending_payment' }, { role: 'parcel' }))).toMatch(/TO PAY: £13\.00/);
        expect(text(print({ ...order, payment_status: 'payment_confirmed' }, { role: 'parcel' }))).toMatch(/PAID/);
    });
    it('say CANCELLED or CHANGED in the biggest letters', () => { expect(lines(print({ ...order, ticket_banner: 'CANCELLED' }, { role: 'kitchen' })).find((l) => l.text === 'CANCELLED').wide).toBe(true); });
    it('an order for later says when it is wanted, on the shop\'s clock', () => { expect(text(print({ ...order, is_scheduled: true, scheduled_for: '2027-01-02T13:00:00Z' }, { role: 'kitchen' }, { name: 'KB', country: 'LK', timezone: 'Asia/Colombo' }))).toMatch(/WANTED FOR 18:30, 02 Jan/); });
});
