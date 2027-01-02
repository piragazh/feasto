import { describe, expect, it } from 'vitest';
import { hasParcelPrinter, parcelTickedFor, printersFor, samePrinterAs } from '../printer-routing.js';

const P = (name, over = {}) => ({ name, enabled: true, role: 'receipt', assigned_channels: ['pos_order'], connection_type: 'android_app', ...over });
const names = (list) => list.map((p) => p.name);
const front = P('Front'), kitchen = P('Kitchen', { role: 'kitchen', assigned_channels: ['pos_order', 'online_order'] }), parcel = P('Parcel', { role: 'parcel', assigned_channels: ['pos_order', 'online_order', 'kiosk_order'] });

describe('which printers get a ticket', () => {
    it('an ordinary sale: receipt and kitchen, never the parcel counter, even if an order type was left on it', () => { expect(names(printersFor([parcel, front, kitchen], 'pos_order'))).toEqual(['Front', 'Kitchen']); });
    it('only the parcel counter when that is asked for', () => { expect(names(printersFor([front, kitchen, parcel], 'pos_order', 'parcel'))).toEqual(['Parcel']); });
    it('the parcel printer is never a stand-in for another', () => {
        expect(printersFor([parcel], 'pos_order')).toEqual([]); expect(printersFor([parcel], 'pos_order', 'receipt')).toEqual([]);
        expect(names(printersFor([parcel, front], 'online_order'))).toEqual(['Front']);
    });
    it('a kitchen ticket never goes to another kind of printer; kiosk orders go where online ones do', () => {
        expect(printersFor([front], 'pos_order', 'kitchen')).toEqual([]); expect(names(printersFor([front, kitchen, parcel], 'kiosk_order'))).toEqual(['Kitchen']);
    });
    it('a printer that is switched off gets nothing', () => { expect(hasParcelPrinter({ printer_config: { centralized_printers: [{ ...parcel, enabled: false }] } })).toBe(false); });
    it('the tick is off unless the shop has it on for that kind of order', () => {
        const shop = (parcel_auto) => ({ printer_config: { centralized_printers: [front, { ...parcel, parcel_auto }] } });
        expect(parcelTickedFor(shop(undefined), 'takeaway')).toBe(false); expect(parcelTickedFor(shop(['collection']), 'phone_collection')).toBe(true); expect(parcelTickedFor(shop(['collection']), 'takeaway')).toBe(false); expect(parcelTickedFor({}, 'takeaway')).toBe(false);
    });
    it('notices two entries for one machine', () => {
        expect(samePrinterAs([front, parcel], 1)).toEqual(['Front']);
        expect(samePrinterAs([front, { ...parcel, android_printer_id: 'p2' }], 1)).toEqual([]);
        const n = (ip) => P(ip, { connection_type: 'network', network_ip: ip }); expect(samePrinterAs([n('10.0.0.5'), n('10.0.0.6')], 0)).toEqual([]); expect(samePrinterAs([n(''), n('')], 0)).toEqual([]);
    });
});
