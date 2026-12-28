/**
 * Opening the driver app: who is this, and which shops do they drive for.
 * The old app showed "Loading driver app..." for ever to anyone who was signed out,
 * offline, or not a driver. Every answer now has its own screen, and with no internet
 * it opens from the copy on the phone.
 */
import { useCallback, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { deleteDeviceNote, readDeviceNote, saveDeviceNote } from '@/components/pos/POSOfflineDB';
import { MAX_AGE_MS, START_TIMEOUT_MS, isConnectionProblem, keepTillPageOnDevice, withTimeout } from '@/lib/tillOffline';

const NOTE = 'driver_start';
const RETRY_MS = 20000;
const recall = async () => { const kept = await readDeviceNote(NOTE).catch(() => null); return kept && Date.now() - kept.saved_at < MAX_AGE_MS ? kept : null; };
export const forgetDriver = () => deleteDeviceNote(NOTE).catch(() => {});

export const askMe = async () => { const r = await base44.functions.invoke('driverAction', { action: 'me' }); return (r?.data ?? r)?.driver || null; };

async function readAll() {
    const user = await base44.auth.me();
    if (!user) return { phase: 'signed-out' };
    // This also gives the account its access to the orders, so it comes before reading any.
    const driver = await askMe();
    if (!driver) return { phase: 'not-driver', email: user.email };
    if (!driver.restaurant_ids?.length) return { phase: 'no-shop', email: user.email };
    const rows = await base44.entities.Restaurant.filter({ id: { $in: driver.restaurant_ids } });
    const shops = rows.map((r) => ({ id: r.id, name: r.name, address: r.address, phone: r.phone, latitude: r.latitude, longitude: r.longitude, country: r.country, timezone: r.timezone, pos_palette: r.pos_palette }));
    saveDeviceNote(NOTE, { driver, shops, saved_at: Date.now() }).catch(() => {});
    keepTillPageOnDevice();
    return { phase: 'ready', driver, shops };
}

export default function useDriverStart() {
    const [start, setStart] = useState({ phase: 'loading' });
    const open = useCallback(async () => {
        setStart({ phase: 'loading' });
        const kept = await recall();
        try {
            const next = await (kept ? withTimeout(readAll(), START_TIMEOUT_MS) : readAll());
            if (next.phase !== 'ready') await forgetDriver();
            setStart(next);
        } catch (e) {
            const status = e?.status || e?.response?.status;
            if ([401, 403].includes(status)) { await forgetDriver(); setStart({ phase: 'signed-out' }); }
            else if (isConnectionProblem(e)) setStart(kept ? { phase: 'ready', driver: kept.driver, shops: kept.shops, fromPhone: true } : { phase: 'no-internet' });
            else { console.warn('[DRIVER] could not start:', e?.message || e); setStart({ phase: 'failed' }); }
        }
    }, []);
    useEffect(() => { open(); }, [open]);

    // Opened from the phone's copy: read the real thing as soon as the server answers.
    useEffect(() => {
        if (!start.fromPhone) return undefined;
        const read = () => readAll().then((next) => { if (next.phase === 'ready') setStart(next); }).catch(() => { /* still no internet */ });
        const timer = setInterval(read, RETRY_MS);
        window.addEventListener('online', read);
        return () => { clearInterval(timer); window.removeEventListener('online', read); };
    }, [start.fromPhone]);
    return { ...start, retry: open };
}
