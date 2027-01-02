import React, { useEffect, useRef } from 'react';
import { paperDots, ticketBytes } from '@/lib/ticket-bytes';
import { drawTicket, sampleOrder } from '@/lib/ticket-preview';

/**
 * A sample ticket as THIS printer prints it, with the settings on the screen:
 * read back from the very bytes the printer gets (src/lib/ticket-preview.js).
 */
export default function TicketPreview({ printer, restaurant }) {
    const canvasRef = useRef(null);
    const look = JSON.stringify([printer, restaurant?.name, restaurant?.address, restaurant?.phone, restaurant?.vat_number, restaurant?.logo_url]);
    useEffect(() => {
        let gone = false;
        const draw = () => {
            const config = { ...printer, show_allergens: printer.custom_show_allergens === true };
            const order = { ...sampleOrder({ country: restaurant?.country, parcel: printer.role === 'parcel' }), ...(config.show_allergens ? { _allergenSummary: { labels: ['Milk'], unconfirmedItems: [] } } : {}) };
            return ticketBytes(order, restaurant, config).then((bytes) => { if (!gone && canvasRef.current) drawTicket(canvasRef.current, bytes, paperDots(config)); });
        };
        // The logo may still be on its way: once more when it has had time to arrive.
        draw().catch(() => {});
        const later = printer.show_logo ? setTimeout(() => draw().catch(() => {}), 2500) : null;
        return () => { gone = true; clearTimeout(later); };
    }, [look]); // eslint-disable-line react-hooks/exhaustive-deps
    return (
        <figure className="rounded-xl bg-gray-200 p-3">
            <canvas ref={canvasRef} role="img" aria-label="Sample ticket as it prints"
                className="block mx-auto max-w-full h-auto shadow-md rounded-sm" style={{ width: printer.printer_width === '58mm' ? 230 : 320 }} />
            <figcaption className="mt-2 text-center text-xs text-gray-600">This is how it prints</figcaption>
        </figure>
    );
}
