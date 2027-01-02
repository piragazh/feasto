/**
 * src/lib/ticket-look.js
 * How a printer's tickets look: layout, text size, logo.
 *
 * Until Jan 2027 the Printers screen offered six receipt templates, three text
 * sizes and a logo, and the printers used none of them: every receipt came out
 * the same apart from "Compact" and "Minimal". Now they print. A shop that had
 * picked "Detailed, Large, with logo" (Tilbury) never saw it on paper, so its
 * receipts must not change overnight by themselves: a printer saved before this
 * keeps printing what it always printed, and the Printers screen shows exactly
 * that, until somebody saves it again (layout: 2).
 */
export const RECEIPT_TEMPLATES = ['standard', 'detailed', 'itemized', 'minimal', 'compact'];
export const TEXT_SIZES = ['small', 'medium', 'large'];
export const LAYOUT = 2;

/** { layout, template, font_size, show_logo } as this printer really prints. */
export function printedLook(saved = {}) {
    const template = RECEIPT_TEMPLATES.includes(saved?.template) ? saved.template : 'standard';
    if (saved?.layout !== LAYOUT) {
        return { layout: LAYOUT, template: ['compact', 'minimal'].includes(template) ? template : 'standard', font_size: 'medium', show_logo: false };
    }
    return {
        layout: LAYOUT,
        template,
        font_size: TEXT_SIZES.includes(saved.font_size) ? saved.font_size : 'medium',
        show_logo: saved.show_logo === true,
    };
}
