/**
 * Tamil and Sinhala on thermal receipts.
 *
 * Receipt printers draw text from their own small character table, which has no
 * Tamil or Sinhala: every letter came out as "?". Lines holding either script
 * are drawn on the till with its own fonts and sent as a one-line picture
 * (GS v 0), which practically every ESC/POS printer can print. Every other line
 * still goes as plain text, byte for byte as before.
 *
 * Needs a browser. Where there is no canvas (server functions, tests) nothing
 * counts as a picture and the text is sent the old way.
 */

const SCRIPTS = /[\u0B80-\u0BFF\u0D80-\u0DFF]/;     // Tamil, Sinhala
const DOTS = 12;                                    // printer dots per text column
const SIZE = 25;
const FONTS = '"Noto Sans Tamil","Noto Sans Sinhala","Nirmala UI","Iskoola Pota",Latha,sans-serif';
/** Splits a line into a left part and a right-aligned value (a price). */
export const VALUE_MARK = '\u0001';

let makeCanvas = null;
let checked = false;

function browserCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
}
/** Tests only: supply a canvas factory, or null to go back to the browser's. */
export function setCanvasFactory(fn) { makeCanvas = fn; checked = !!fn; }

function canDraw() {
    if (checked) return !!makeCanvas;
    checked = true;
    try {
        if (typeof OffscreenCanvas === 'undefined' && typeof document === 'undefined') return false;
        if (browserCanvas(8, 8).getContext('2d')?.measureText('அ')?.width > 0) makeCanvas = browserCanvas;
    } catch { /* no canvas on this device */ }
    return !!makeCanvas;
}

/** Must this text be drawn? Cheap for everything that is not Tamil or Sinhala. */
export const needsPicture = (text) => SCRIPTS.test(String(text ?? '')) && canDraw();

const fontOf = (bold) => `${bold ? 'bold ' : ''}${SIZE}px ${FONTS}`;
let ruler = null;
function widthOf(text, bold) {
    ruler = ruler || makeCanvas(8, 8).getContext('2d');
    ruler.font = fontOf(bold);
    return ruler.measureText(text).width;
}

/** Width in text columns, so wrapping and price columns still line up. Bold, the wider case. */
export const pictureColumns = (text) => Math.ceil(widthOf(String(text), true) / DOTS);

/**
 * One line of text as printer bytes: GS v 0, one bit per dot.
 * tall doubles the height only, like the printer's own double-height text.
 */
export function pictureLine(text, { columns = 48, bold = false, tall = false, center = false } = {}) {
    const width = columns * DOTS;
    const stretch = tall ? 1.7 : 1;
    const height = Math.round(SIZE * 1.5 * stretch);
    const ctx = makeCanvas(width, height).getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#000';
    ctx.font = fontOf(bold);
    ctx.textBaseline = 'alphabetic';
    const [left, right] = String(text).split(VALUE_MARK);
    const draw = (t, x, room) => {
        const squeeze = Math.min(1, room / Math.max(1, ctx.measureText(t).width));
        ctx.setTransform(squeeze, 0, 0, stretch, x, 0);
        ctx.fillText(t, 0, SIZE * 1.1);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
    };
    const rightWidth = right ? ctx.measureText(right).width : 0;
    const room = width - (right ? rightWidth + DOTS : 0);
    const leftWidth = Math.min(room, ctx.measureText(left).width);
    draw(left, center && !right ? Math.max(0, (width - leftWidth) / 2) : 0, room);
    if (right) draw(right, width - rightWidth, rightWidth);

    const { data } = ctx.getImageData(0, 0, width, height);
    const rowBytes = width / 8;
    const out = new Uint8Array(8 + rowBytes * height);
    out.set([0x1D, 0x76, 0x30, 0x00, rowBytes & 0xFF, rowBytes >> 8, height & 0xFF, height >> 8]);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const p = (y * width + x) * 4;
            if (data[p] + data[p + 1] + data[p + 2] < 420) out[8 + y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
        }
    }
    return out;
}
