/**
 * Text for thermal receipt printers.
 *
 * Receipt text was sent as UTF-8, which these printers don't speak: "£" is two
 * bytes in UTF-8 (C2 A3) and the printer drew each as its own character from
 * its code page - "┬ú3.70" instead of "£3.70" (seen on Tilbury's receipts,
 * Dec 2026). Every character is now sent as ONE byte from code page 437, the
 * ESC/POS default, which has £ (9C) and the common accented letters. The
 * printer is told to use that page at the start of every job, and to leave
 * Chinese / Kanji mode, which some cheap printers start in.
 *
 * Copied VERBATIM (between the markers) into the server printing functions
 * networkPrint and androidPrint; scripts/check-printer-text.mjs compares them.
 */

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
    // ASCII and control bytes pass through as they are: ESC/POS commands built
    // as strings (ESC @, GS V ...) must reach the printer unchanged.
    if (code < 0x7F) return [code];
    if (CP437[ch] != null) return [CP437[ch]];
    if (PRINTER_SUBS[ch] != null) return Array.from(PRINTER_SUBS[ch], c => c.charCodeAt(0));
    // é written as e + accent, etc: keep the letter, drop the accent.
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base && base !== ch && base.length === 1 && base.charCodeAt(0) < 0x7F) return [base.charCodeAt(0)];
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

export { PRINTER_TEXT_INIT, encodePrinterText, printerTextWidth };

const FROM_CP437 = new Map(Object.entries(CP437).map(([ch, code]) => [code, ch]));
/** A printer byte as the character it prints, for a ticket shown on screen. */
export const printedChar = (code) => (code < 0x7F ? String.fromCharCode(code) : FROM_CP437.get(code) || '?');
