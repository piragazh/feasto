/**
 * One ticket, ready for a printer. Every way of printing uses this (Android app,
 * QZ Tray, network, Bluetooth), so a layout looks the same on all of them. The
 * network route used to let the server lay the ticket out again, and Bluetooth
 * had a third copy: each ignored different settings.
 */
import { buildReceiptBytes } from '@/lib/escpos';
import { logoBytes } from '@/lib/printer-logo';
import { printedLook } from '@/lib/ticket-look';

export const paperDots = (config) => (config?.printer_width === '58mm' ? 384 : 576);

export async function ticketBytes(order, restaurant, config) {
    const look = { ...config, ...printedLook(config) };
    const wantsLogo = look.show_logo && !['kitchen', 'parcel'].includes(look.role);
    const logo = wantsLogo ? await logoBytes(restaurant?.logo_url, paperDots(look)).catch(() => null) : null;
    return buildReceiptBytes(order, restaurant, look, false, { logo });
}
