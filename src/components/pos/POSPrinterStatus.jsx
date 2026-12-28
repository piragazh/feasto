import React, { useState, useEffect, useCallback } from 'react';
import { Circle, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import qzTrayService from '@/lib/qzTrayService';
import POSNoSaleButton from './POSNoSaleButton';
import { isNativePrintApp, whenNativePrintReady, listNativePrinters, nativeOpenSettings } from '@/lib/nativePrint';

/**
 * POS header printer status + Open Cash Drawer button. Shows the print path
 * THIS device actually uses:
 *   - MealDrop POS Android app → the app's printer (tap to open app printer settings)
 *   - Browser with a QZ Tray printer set up → QZ Tray connection status
 *   - Anything else → nothing (no pointless "QZ Off" on devices that never use it)
 */

function hasQzPrinter(restaurant) {
    const printers = restaurant?.printer_config?.centralized_printers || [];
    return printers.some(p => p.enabled !== false && p.connection_type === 'qz_tray' && p.qz_printer_name);
}

// width: one width for every state. "QZ Off" and "Connecting…" take turns every few
// seconds on a till without QZ running, and each change pushed the tabs beside it about.
const PILL_TONES = {
    dark: { ok: 'text-green-400', busy: 'text-amber-400', bad: 'text-red-400', idle: 'text-gray-400' },
    light: { ok: 'text-green-800', busy: 'text-amber-800', bad: 'text-red-700', idle: 'text-gray-600' },
};

function Pill({ t, tone, icon: Icon, spin, label, title, onClick, width = '' }) {
    const tones = PILL_TONES[t.mode] || PILL_TONES.dark;
    const color = tones[tone] || tones.idle;
    const Tag = onClick ? 'button' : 'div';
    return (
        <Tag
            type={onClick ? 'button' : undefined}
            onClick={onClick}
            title={title}
            data-printer-status=""
            className={`flex items-center justify-center gap-1.5 border rounded-xl px-2.5 py-1.5 min-h-11 ${width} ${t.pill}`}
        >
            <Icon className={`h-3.5 w-3.5 ${color} ${spin ? 'animate-spin' : ''}`} />
            <span className={`text-xs font-semibold max-w-[9rem] truncate ${color}`}>{label}</span>
        </Tag>
    );
}

// The top-bar drawer button is a No Sale: same confirmation, permission check
// and audit record as the cart's No Sale button (it used to open the drawer
// silently, with nothing recorded).
function DrawerButton({ restaurant, t, isDark }) {
    return (
        <POSNoSaleButton
            restaurant={restaurant}
            isDark={isDark}
            variant="icon"
            iconClassName={`${t.pill} ${isDark ? 'hover:bg-white/10' : 'hover:bg-gray-200'}`}
        />
    );
}

function NativeAppStatus({ restaurant, t, isDark }) {
    const [state, setState] = useState({ loading: true, printers: [], error: null });

    const refresh = useCallback(async (fresh = false) => {
        const b = await whenNativePrintReady();
        if (!b) { setState({ loading: false, printers: [], error: 'Printer service not available' }); return; }
        try {
            const printers = await listNativePrinters({ fresh });
            setState({ loading: false, printers, error: null });
        } catch (e) {
            setState({ loading: false, printers: [], error: e?.message || 'Could not read printers' });
        }
    }, []);

    useEffect(() => {
        refresh(true);
        // Coming back from the app's own Settings screen: re-read the printer list.
        const onVisible = () => { if (document.visibilityState === 'visible') refresh(true); };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [refresh]);

    const openSettings = async () => {
        try { await nativeOpenSettings(); } catch (e) { toast.error(e?.message || 'Could not open app settings'); }
    };

    const def = state.printers.find(p => p.isDefault) || state.printers[0];
    let pill;
    if (state.loading) pill = <Pill t={t} tone="busy" icon={RefreshCw} spin label="Printer…" title="Checking the app printer" />;
    else if (state.error) pill = <Pill t={t} tone="bad" icon={AlertCircle} label="Printer error" title={state.error} onClick={openSettings} />;
    else if (!def) pill = <Pill t={t} tone="bad" icon={AlertCircle} label="Add printer" title="No printer set up in the MealDrop POS app - tap to open its settings" onClick={openSettings} />;
    else pill = (
        <Pill
            t={t}
            tone="ok"
            icon={CheckCircle2}
            label={def.name || 'Printer'}
            title={`Printing through the MealDrop POS app (${state.printers.length} printer${state.printers.length === 1 ? '' : 's'}). Tap for app printer settings.`}
            onClick={openSettings}
        />
    );

    return (
        <div className="flex items-center gap-1.5">
            {pill}
            {def && <DrawerButton restaurant={restaurant} t={t} isDark={isDark} />}
        </div>
    );
}

function QzStatus({ restaurant, t, isDark }) {
    const [status, setStatus] = useState(qzTrayService.getStatus());

    useEffect(() => {
        const unsub = qzTrayService.subscribe(setStatus);
        qzTrayService.connect();
        return unsub;
    }, []);

    const reconnect = async () => {
        const ok = await qzTrayService.connect({ manual: true });
        if (!ok) toast.error(qzTrayService.getStatus().lastError || 'QZ Tray did not connect', { duration: 8000 });
    };

    let pill;
    if (status.connected) pill = <Pill t={t} tone="ok" width="w-[122px]" icon={CheckCircle2} label="QZ" title="QZ Tray connected — local printing active" />;
    else if (status.connecting) pill = <Pill t={t} tone="busy" width="w-[122px]" icon={RefreshCw} spin label="Connecting…" title="Connecting to QZ Tray…" />;
    else pill = <Pill t={t} tone="off" width="w-[122px]" icon={Circle} label="QZ Off" title={(status.lastError || 'QZ Tray offline') + ' — tap to reconnect'} onClick={reconnect} />;

    return (
        <div className="flex items-center gap-1.5">
            {pill}
            {status.connected && <DrawerButton restaurant={restaurant} t={t} isDark={isDark} />}
        </div>
    );
}

export default function POSPrinterStatus({ restaurant, isDark }) {
    const t = isDark
        ? { mode: 'dark', pill: 'bg-white/5 border-white/[0.08]' }
        : { mode: 'light', pill: 'bg-gray-100 border-gray-200' };

    if (isNativePrintApp()) return <NativeAppStatus restaurant={restaurant} t={t} isDark={isDark} />;
    if (hasQzPrinter(restaurant)) return <QzStatus restaurant={restaurant} t={t} isDark={isDark} />;
    return null;
}
