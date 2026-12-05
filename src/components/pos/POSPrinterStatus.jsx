import React, { useState, useEffect, useCallback } from 'react';
import { Circle, RefreshCw, CheckCircle2, AlertCircle, DoorOpen, Printer } from 'lucide-react';
import { toast } from 'sonner';
import qzTrayService from '@/lib/qzTrayService';
import { openCashDrawer } from '@/lib/printUtils';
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

function Pill({ t, tone, icon: Icon, spin, label, title, onClick }) {
    const color = tone === 'ok' ? 'text-green-400' : tone === 'busy' ? 'text-amber-400' : tone === 'bad' ? 'text-red-400' : 'text-gray-400';
    const Tag = onClick ? 'button' : 'div';
    return (
        <Tag
            type={onClick ? 'button' : undefined}
            onClick={onClick}
            title={title}
            className={`flex items-center gap-1.5 border rounded-xl px-2.5 py-1.5 ${t.pill} ${onClick ? 'min-h-11' : ''}`}
        >
            <Icon className={`h-3.5 w-3.5 ${color} ${spin ? 'animate-spin' : ''}`} />
            <span className={`text-xs font-semibold max-w-[9rem] truncate ${color}`}>{label}</span>
        </Tag>
    );
}

function DrawerButton({ restaurant, t, isDark }) {
    const [opening, setOpening] = useState(false);
    const open = async () => {
        setOpening(true);
        try {
            await openCashDrawer(restaurant);
            toast.success('Cash drawer opened');
        } catch (e) {
            toast.error('Could not open drawer: ' + (e?.message || 'printer not connected'));
        } finally {
            setOpening(false);
        }
    };
    return (
        <button
            onClick={open}
            disabled={opening}
            aria-label="Open cash drawer"
            title="Open Cash Drawer"
            className={`flex items-center justify-center w-11 h-11 rounded-xl border transition-all ${t.pill} ${isDark ? 'hover:bg-white/10' : 'hover:bg-gray-200'}`}
        >
            <DoorOpen className={`h-4 w-4 ${opening ? 'animate-pulse text-amber-400' : isDark ? 'text-gray-400' : 'text-gray-600'}`} />
        </button>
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
    if (status.connected) pill = <Pill t={t} tone="ok" icon={CheckCircle2} label="QZ" title="QZ Tray connected — local printing active" />;
    else if (status.connecting) pill = <Pill t={t} tone="busy" icon={RefreshCw} spin label="Connecting…" title="Connecting to QZ Tray…" />;
    else pill = <Pill t={t} tone="off" icon={Circle} label="QZ Off" title={(status.lastError || 'QZ Tray offline') + ' — tap to reconnect'} onClick={reconnect} />;

    return (
        <div className="flex items-center gap-1.5">
            {pill}
            {status.connected && <DrawerButton restaurant={restaurant} t={t} isDark={isDark} />}
        </div>
    );
}

export default function POSPrinterStatus({ restaurant, isDark }) {
    const t = isDark
        ? { pill: 'bg-white/5 border-white/[0.08]' }
        : { pill: 'bg-gray-100 border-gray-200' };

    if (isNativePrintApp()) return <NativeAppStatus restaurant={restaurant} t={t} isDark={isDark} />;
    if (hasQzPrinter(restaurant)) return <QzStatus restaurant={restaurant} t={t} isDark={isDark} />;
    return <Printer className="hidden" aria-hidden="true" />;
}
