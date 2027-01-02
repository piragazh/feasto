/**
 * MealDrop POS Android app — native print bridge.
 *
 * The Android app (uk.co.mealdrop.pos, a WebView shell) adds
 * window.MealDropPrint to the POS page and talks to Bluetooth / network (TCP
 * 9100) / USB printers that are set up inside the app itself. On that device
 * the app is the ONLY print path that works: QZ Tray does not exist on
 * Android, Web Bluetooth is not available in a WebView, and the cloud cannot
 * reach a printer on the shop's private network.
 *
 * Bridge contract (MealdropPOS/README.md, app 1.1.0):
 *   MealDropPrint.printers()               -> [{ id, name, type, address, port, isDefault }]
 *   MealDropPrint.printRaw(bytes|base64, printerIdOrName?)   ('' = app's default printer)
 *   MealDropPrint.openDrawer(printerIdOrName?)
 *   MealDropPrint.openSettings()
 * Every call returns a Promise that rejects with a readable message.
 *
 * window.MealDropAndroid (the raw message channel) exists from the start of
 * the page load; window.MealDropPrint is added once the page has finished
 * loading and announces itself with the 'mealdropprintready' event. So the
 * raw channel is what tells us "we are inside the app", and whenReady() waits
 * the short moment until the friendly API is there.
 */

const READY_TIMEOUT_MS = 5000;
const CALL_TIMEOUT_MS = 25000;
const PRINTER_CACHE_MS = 30000;

/** True when this page is running inside the MealDrop POS Android app. */
export function isNativePrintApp() {
    return typeof window !== 'undefined' && !!(window.MealDropPrint || window.MealDropAndroid);
}

/** Resolves to the bridge once it is ready, or null if this is not the app. */
export function whenNativePrintReady(timeoutMs = READY_TIMEOUT_MS) {
    if (typeof window === 'undefined') return Promise.resolve(null);
    if (window.MealDropPrint) return Promise.resolve(window.MealDropPrint);
    if (!window.MealDropAndroid) return Promise.resolve(null);
    return new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            window.removeEventListener('mealdropprintready', done);
            resolve(window.MealDropPrint || null);
        };
        const timer = setTimeout(done, timeoutMs);
        window.addEventListener('mealdropprintready', done);
    });
}

async function bridge() {
    const b = await whenNativePrintReady();
    if (!b) {
        throw new Error(isNativePrintApp()
            ? 'The MealDrop POS app printer service did not start. Update "Android System WebView" from the Play Store, then reopen the app.'
            : 'Not running inside the MealDrop POS app');
    }
    return b;
}

function withTimeout(promise, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out — check the printer is on and has paper`)), CALL_TIMEOUT_MS);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

let printerCache = { at: 0, list: null };

/** Printers set up in the Android app. Cached briefly; pass { fresh: true } to re-read. */
export async function listNativePrinters({ fresh = false } = {}) {
    if (!fresh && printerCache.list && Date.now() - printerCache.at < PRINTER_CACHE_MS) {
        return printerCache.list;
    }
    const b = await bridge();
    const list = await withTimeout(b.printers(), 'Reading the app printers');
    printerCache = { at: Date.now(), list: Array.isArray(list) ? list : [] };
    return printerCache.list;
}

/**
 * Which app printer a MealDrop printer entry should go to on this device.
 * Order: the app printer picked in Settings → one with the same IP → one with
 * the same name → the app's default printer.
 *
 * The one picked in Settings is known by the id ONE tablet gave it. A second
 * tablet, or the app set up again, has other ids: the job went to an id the app
 * had never heard of and failed. Now the IP and the name are tried, and
 * `missing` says that the picked printer is not on this tablet.
 *
 * @returns {Promise<{ target: string, label: string, matched: boolean, key: string, missing?: boolean }>}
 *   target '' means "the app's default printer". key: the actual machine, so two
 *   entries that end up at the same one are never printed on top of each other.
 */
export async function resolveNativeTarget(printerConfig) {
    const explicit = (printerConfig?.android_printer_id || '').trim();
    let list = [], read = true;
    try { list = await listNativePrinters(); } catch { read = false; /* fall through to default */ }
    const found = (p) => ({ target: p.id, label: p.name || p.address || p.id, matched: true, key: p.id });

    if (explicit) {
        const p = list.find(x => x.id === explicit || (x.name || '').toLowerCase() === explicit.toLowerCase());
        if (p) return { ...found(p), target: explicit };
        if (!read || list.length === 0) return { target: explicit, label: explicit, matched: true, key: explicit };
    }

    const ip = (printerConfig?.network_ip || '').trim();
    if (ip) {
        const port = String(printerConfig?.network_port || '9100');
        const p = list.find(x => x.address === ip && (!x.port || String(x.port) === port))
            || list.find(x => x.address === ip);
        if (p) return found(p);
    }

    const name = (printerConfig?.name || '').trim().toLowerCase();
    if (name) {
        const p = list.find(x => (x.name || '').trim().toLowerCase() === name);
        if (p) return found(p);
    }

    const def = list.find(x => x.isDefault) || list[0];
    return { target: '', label: def?.name || 'app default printer', matched: false, key: def?.id || '', ...(explicit ? { missing: true } : {}) };
}

/** Send ready-made ESC/POS bytes to an app printer ('' = default). */
export async function nativePrintRaw(bytes, target = '') {
    const b = await bridge();
    return withTimeout(b.printRaw(bytes, target || ''), 'Printing');
}

/** Kick the cash drawer wired to an app printer ('' = default). */
export async function nativeOpenDrawer(target = '') {
    const b = await bridge();
    return withTimeout(b.openDrawer(target || ''), 'Opening the cash drawer');
}

/** Open the app's own printer settings screen (PIN protected in the app). */
export async function nativeOpenSettings() {
    const b = await bridge();
    if (typeof b.openSettings !== 'function') throw new Error('Update the MealDrop POS app to open its settings from here');
    printerCache = { at: 0, list: null };
    return b.openSettings();
}
