/**
 * Pictures for receipt printers: GS v 0, one bit per dot, which practically
 * every ESC/POS printer prints (printer-picture.js sends Tamil the same way).
 * Sent in short bands: cheap printers have little memory and garble tall ones.
 */
import QRCode from 'qrcode';

const BAND = 96;

/**
 * @param {(x: number, y: number) => boolean} black  is this dot printed?
 * @param {number} left  blank dots before it, to centre it (the printer's own
 *                       centring moves text on every model, pictures only on some)
 */
export function raster(width, height, black, left = 0) {
    const rowBytes = Math.ceil((left + width) / 8);
    const parts = [];
    for (let top = 0; top < height; top += BAND) {
        const rows = Math.min(BAND, height - top);
        const out = new Uint8Array(8 + rowBytes * rows);
        out.set([0x1D, 0x76, 0x30, 0x00, rowBytes & 0xFF, rowBytes >> 8, rows & 0xFF, rows >> 8]);
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < width; x++) {
                if (black(x, top + y)) out[8 + y * rowBytes + ((left + x) >> 3)] |= 0x80 >> ((left + x) & 7);
            }
        }
        parts.push(out);
    }
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((at, p) => { all.set(p, at); return at + p.length; }, 0);
    return all;
}

/** A QR code about 27 mm wide in the middle of the paper, or null if the text won't go in one. */
export function qrRaster(text, paperDots) {
    const value = String(text || '').trim();
    if (!value) return null;
    try {
        const { size, data } = QRCode.create(value, { errorCorrectionLevel: 'M' }).modules;
        const scale = Math.max(3, Math.floor(216 / size));
        const width = size * scale;
        if (width > paperDots) return null;
        return raster(width, width, (x, y) => !!data[Math.floor(y / scale) * size + Math.floor(x / scale)], Math.floor((paperDots - width) / 2));
    } catch { return null; }
}
