/**
 * What the driver did, kept on the phone until the server has it.
 *
 * A doorstep is where the signal goes. The old app sent "Delivered" once, and with no
 * signal it showed an error and forgot the photo. Each step is now written here first
 * and sent by itself: straight away, when the signal is back, or when the app is opened
 * again. The server knows a step it has already had, so sending twice does no harm.
 */
import { base44 } from '@/api/base44Client';
import { readDeviceNote, saveDeviceNote } from '@/components/pos/POSOfflineDB';
import { SAVE_TIMEOUT_MS, isConnectionProblem, withTimeout } from '@/lib/tillOffline';
import { isServerFault } from '@/lib/networkStatus';
import { staffErrorMessage } from '@/lib/function-errors';

const NOTE = 'driver_outbox';
const UPLOAD_TIMEOUT_MS = 45000;
const RETRY_MS = 8000;

let items = [];             // [{ id, driverId, action, orderIds, body, photo?, label, at }]
let owner = null;           // the driver this phone is signed in as
let sending = false;
let stuck = false;          // the last try did not get through
const listeners = new Set();
const tell = (event) => listeners.forEach((fn) => fn(event));
const keep = () => saveDeviceNote(NOTE, items).catch(() => { /* a private window: it is still sent while the app is open */ });

export const unsentNow = () => ({ items: items.filter((i) => i.driverId === owner), stuck });
export function onOutbox(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Read what was left from last time, and start sending it. */
export async function openOutbox(driverId) {
    owner = driverId;
    const kept = await readDeviceNote(NOTE).catch(() => null);
    const have = new Set(items.map((i) => i.id));
    items = [...(Array.isArray(kept) ? kept : []).filter((i) => !have.has(i.id)), ...items];
    tell({ type: 'changed' });
    return flushOutbox();
}

/** @returns once it is safe on the phone; sending carries on by itself. */
export async function addStep({ action, orderIds, body = {}, photo = null, label }) {
    const at = new Date().toISOString();
    items = [...items, { id: `${action}:${orderIds.join('+')}:${Date.now()}`, driverId: owner, action, orderIds, body: { ...body, at }, photo, label, at }];
    tell({ type: 'changed' });
    await keep();
    flushOutbox();
}

function toFile(dataUrl) {
    const [head, data] = dataUrl.split(',');
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const type = /data:([^;]+)/.exec(head)?.[1] || 'image/jpeg';
    return new File([bytes], `delivery.${type.split('/')[1]}`, { type });
}

async function send(item) {
    let proofUrl = item.proofUrl;
    if (item.photo && !proofUrl) {
        const { file_url } = await withTimeout(base44.integrations.Core.UploadFile({ file: toFile(item.photo) }), UPLOAD_TIMEOUT_MS);
        proofUrl = file_url;
        items = items.map((i) => (i.id === item.id ? { ...i, proofUrl, photo: null } : i));       // not uploaded twice
        await keep();
    }
    const ids = item.action === 'pickUp' ? { orderIds: item.orderIds } : { orderId: item.orderIds[0] };
    const res = await withTimeout(base44.functions.invoke('driverAction', { action: item.action, ...ids, ...item.body, ...(proofUrl ? { proofUrl } : {}) }), SAVE_TIMEOUT_MS);
    const data = res?.data ?? res;
    if (data?.success === false) throw Object.assign(new Error(data.error || 'Not saved'), { status: 400, data });
    return data;
}

/** Oldest first, one at a time: an order is collected before it is delivered. */
export async function flushOutbox() {
    if (sending) return;
    sending = true;
    try {
        for (;;) {
            const item = items.find((i) => i.driverId === owner);
            if (!item) { stuck = false; break; }
            try {
                const data = await send(item);
                items = items.filter((i) => i.id !== item.id);
                stuck = false;
                await keep();
                tell({ type: 'sent', item, data });
            } catch (e) {
                const signedOut = [401].includes(e?.status || e?.response?.status);
                if (isConnectionProblem(e) || isServerFault(e) || signedOut || navigator.onLine === false) {
                    stuck = true;
                    tell({ type: 'changed' });
                    break;                                          // kept, and tried again
                }
                items = items.filter((i) => i.id !== item.id);      // the server said no: trying again won't help
                await keep();
                tell({ type: 'refused', item, message: staffErrorMessage(e, 'The shop’s system did not accept it.') });
            }
        }
    } finally { sending = false; }
}

/** Keep trying while the app is open. */
export function keepSending() {
    const go = () => { if (items.length) flushOutbox(); };
    const awake = () => { if (document.visibilityState === 'visible') go(); };
    const timer = setInterval(go, RETRY_MS);
    window.addEventListener('online', go);
    document.addEventListener('visibilitychange', awake);
    return () => { clearInterval(timer); window.removeEventListener('online', go); document.removeEventListener('visibilitychange', awake); };
}

/** Tests only: a phone that was closed and opened again. */
export function forgetInMemory() { items = []; owner = null; sending = false; stuck = false; listeners.clear(); }
