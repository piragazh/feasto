/**
 * Lifts the white drawing out of a category icon.
 *
 * The menu's AI icons are a white drawing on a flat colour square. In the new
 * POS design the drawing takes the category's own colour, so only its shape is
 * wanted. Anything else - a photo, an illustration - returns null and is shown
 * as the picture it is.
 */
const SIZE = 160;
const STORE = 'mealdrop.pos.glyph.v2:';
const memory = new Map();

/** Pure: RGBA pixels of a square image to a coverage mask (0-255), or null. */
export function maskFromPixels(data, size) {
    const total = size * size;
    const bins = new Map();
    for (let i = 0; i < total; i += 1) {
        const p = i * 4;
        if (data[p + 3] < 250) return null; // already has its own transparency
        if (Math.min(data[p], data[p + 1], data[p + 2]) > 225) continue;
        const key = (data[p] >> 4) * 256 + (data[p + 1] >> 4) * 16 + (data[p + 2] >> 4);
        const bin = bins.get(key) || [0, 0, 0, 0];
        bin[0] += 1; bin[1] += data[p]; bin[2] += data[p + 1]; bin[3] += data[p + 2];
        bins.set(key, bin);
    }
    const top = [...bins.values()].sort((a, b) => b[0] - a[0])[0];
    if (!top || top[0] < total * 0.04) return null;
    // A slightly noisy flat colour falls into several bins, so count what is near it.
    const bg = [top[1] / top[0], top[2] / top[0], top[3] / top[0]];
    let near = 0;
    for (let i = 0; i < total; i += 1) {
        if ([0, 1, 2].every(k => Math.abs(data[i * 4 + k] - bg[k]) < 26)) near += 1;
    }
    if (near < total * 0.2) return null;
    const c = bg.indexOf(Math.min(...bg));
    const span = 235 - bg[c];
    if (span < 60) return null; // too pale to tell from white

    const mask = new Uint8ClampedArray(total);
    let off = 0;
    for (let i = 0; i < total; i += 1) {
        const p = i * 4;
        const a = Math.min(1, Math.max(0, (data[p + c] - bg[c] - 20) / (span - 20)));
        // Every pixel of a flat icon lies between its background and white.
        const miss = [0, 1, 2].reduce((m, k) => Math.max(m, Math.abs(bg[k] + (245 - bg[k]) * a - data[p + k])), 0);
        if (miss > 48) off += 1;
        mask[i] = a * 255;
    }
    if (off > total * 0.04) return null;

    // White that reaches the edge is the frame round the square, not the drawing.
    const queue = [];
    const visit = (i) => { if (mask[i] > 20) { mask[i] = 0; queue.push(i); } };
    for (let i = 0; i < size; i += 1) { visit(i); visit(total - 1 - i); visit(i * size); visit(i * size + size - 1); }
    while (queue.length) {
        const i = queue.pop();
        const x = i % size;
        if (x > 0) visit(i - 1);
        if (x < size - 1) visit(i + 1);
        if (i >= size) visit(i - size);
        if (i < total - size) visit(i + size);
    }
    const covered = mask.reduce((n, v) => n + (v > 127 ? 1 : 0), 0);
    return covered < total * 0.02 || covered > total * 0.7 ? null : mask;
}

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
    });
}

function canvasOf(size) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return canvas;
}

/** Draw the mask as a transparent PNG, cropped to the drawing and centred. */
function maskToPng(mask) {
    let x0 = SIZE; let y0 = SIZE; let x1 = 0; let y1 = 0;
    const canvas = canvasOf(SIZE);
    const ctx = canvas.getContext('2d');
    const out = ctx.createImageData(SIZE, SIZE);
    mask.forEach((v, i) => {
        out.data[i * 4 + 3] = v;
        if (v < 60) return;
        const x = i % SIZE; const y = Math.floor(i / SIZE);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    });
    ctx.putImageData(out, 0, 0);
    const side = Math.max(x1 - x0, y1 - y0) + 3;
    const cropped = canvasOf(SIZE);
    cropped.getContext('2d').drawImage(canvas, (x0 + x1 - side) / 2, (y0 + y1 - side) / 2, side, side, 0, 0, SIZE, SIZE);
    return cropped.toDataURL('image/png');
}

/** The icon's shape as a PNG data URL, or null to show the picture itself. */
export async function iconGlyph(url) {
    if (memory.has(url)) return memory.get(url);
    try {
        const stored = localStorage.getItem(STORE + url);
        if (stored !== null) { memory.set(url, stored || null); return stored || null; }
    } catch { /* storage blocked: work it out again */ }
    try {
        const img = await loadImage(url);
        const canvas = canvasOf(SIZE);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, SIZE, SIZE);
        const mask = maskFromPixels(ctx.getImageData(0, 0, SIZE, SIZE).data, SIZE);
        const png = mask ? maskToPng(mask) : null;
        memory.set(url, png);
        try { localStorage.setItem(STORE + url, png || ''); } catch { /* full: memory is enough */ }
        return png;
    } catch {
        return null; // offline or blocked: try again next time, show the picture now
    }
}
