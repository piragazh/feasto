/**
 * The shop's logo on its receipts.
 *
 * Turned into printer dots once, then kept on this device: the next receipt
 * must not wait for a picture to download, and a till with no internet still
 * prints it. A logo that can't be read is left out; a receipt never waits more
 * than a moment for one and never fails because of it.
 */
import { raster } from '@/lib/printer-raster';

const KEY = 'mealdrop.printer.logo';
const WAIT_MS = 1500;
const kept = new Map();      // "url|dots" -> Uint8Array | null
const loading = new Map();

const text = (b) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Shades of grey as a printer can show them: dots closer together where it is darker (Floyd-Steinberg). */
export function dither(grey, width, height) {
    const g = Float32Array.from(grey), black = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x, on = g[i] < 128, err = g[i] - (on ? 0 : 255);
            black[i] = on ? 1 : 0;
            if (x + 1 < width) g[i + 1] += err * 7 / 16;
            if (y + 1 < height) {
                if (x > 0) g[i + width - 1] += err * 3 / 16;
                g[i + width] += err * 5 / 16;
                if (x + 1 < width) g[i + width + 1] += err / 16;
            }
        }
    }
    return black;
}

async function draw(url, paperDots) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('logo not loaded')); img.src = url; });
    const scale = Math.min((paperDots * 0.55) / img.width, 170 / img.height);
    const width = Math.max(1, Math.round(img.width * scale)), height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';                       // a see-through logo is printed on white paper
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    const grey = Array.from({ length: width * height }, (_, i) => data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11);
    const black = dither(grey, width, height);
    return raster(width, height, (x, y) => black[y * width + x] === 1, Math.floor((paperDots - width) / 2));
}

/** The logo as printer bytes, or null. Resolves within a second and a half whatever happens. */
export async function logoBytes(url, paperDots) {
    if (!url || typeof document === 'undefined') return null;
    const key = `${url}|${paperDots}`;
    if (kept.has(key)) return kept.get(key);
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (saved?.key === key) { kept.set(key, bytes(saved.data)); return kept.get(key); }
    } catch { /* read it again */ }
    if (!loading.has(key)) {
        loading.set(key, draw(url, paperDots).then((b) => {
            kept.set(key, b);
            try { localStorage.setItem(KEY, JSON.stringify({ key, data: text(b) })); } catch { /* kept until the till is closed */ }
            return b;
        }).catch(() => { loading.delete(key); return null; }));
    }
    return Promise.race([loading.get(key), new Promise((resolve) => setTimeout(() => resolve(null), WAIT_MS))]);
}
