import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Coffee, LogIn, LogOut } from 'lucide-react';
import { usePosV2 } from '@/lib/PosDesignContext';
import { staffInitials } from '@/lib/posDesignV2';
import { clockLabel } from '@/lib/staffClock';
import { POS_FOCUS } from '@/lib/posDesign';

const BUTTON = `${POS_FOCUS} rounded-xl flex items-center justify-center gap-2.5 transition-colors disabled:opacity-40`;

/**
 * Opened by the signed-in name in the top bar. It used to sign the person out at
 * once, so a stray tap mid-order put the till back on the PIN screen. Now it says
 * who is on the till and whether they are clocked in, and leaving is a choice.
 */
export default function POSStaffSheet({ staff, clock, hasOrder = false, isDark, onSwitch, onClose }) {
    const v2 = usePosV2();
    const [busy, setBusy] = useState(false);
    const [, tick] = useState(0);
    useEffect(() => { const id = setInterval(() => tick(n => n + 1), 30000); return () => clearInterval(id); }, []);
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const t = v2 ? {
        panel: 'pos-sheet bg-pos-surface border-pos-line text-pos-text', sub: 'text-pos-muted',
        plain: 'bg-pos-surface border border-pos-line text-pos-text hover:bg-pos-ground',
        in: 'pos-tone-success', break: 'pos-tone-warning', out: 'pos-tone-neutral', unknown: 'pos-tone-neutral',
    } : isDark ? {
        panel: 'bg-[#151720] border-white/[0.08] text-white', sub: 'text-gray-400',
        plain: 'bg-white/5 border border-white/10 text-gray-200 hover:bg-white/10',
        in: 'bg-green-500/15 text-green-300', break: 'bg-amber-500/15 text-amber-300', out: 'bg-white/5 text-gray-300', unknown: 'bg-white/5 text-gray-300',
    } : {
        panel: 'bg-white border-gray-200 text-gray-900', sub: 'text-gray-600',
        plain: 'bg-white border border-gray-200 text-gray-800 hover:bg-gray-50',
        in: 'bg-green-50 text-green-800', break: 'bg-amber-50 text-amber-800', out: 'bg-gray-100 text-gray-700', unknown: 'bg-gray-100 text-gray-700',
    };
    const status = clockLabel(clock.isLoading ? undefined : clock.entry);
    const working = status.state === 'in' || status.state === 'break';
    const act = async (action, after) => {
        setBusy(true);
        const ok = await clock.act(action);
        if (ok && after) after(); else setBusy(false);
    };

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="pos-staff-name">
            <div className={`${t.panel} border rounded-2xl w-full max-w-md p-6 shadow-2xl`} onClick={e => e.stopPropagation()}>
                <div className="flex items-center gap-4">
                    <span className="w-14 h-14 flex-shrink-0 rounded-full bg-accent-700 text-white text-xl font-bold flex items-center justify-center" aria-hidden="true">{staffInitials(staff.full_name)}</span>
                    <div className="min-w-0">
                        <h2 id="pos-staff-name" className="text-xl font-bold leading-tight truncate">{staff.full_name}</h2>
                        <p className={`${t.sub} text-sm font-medium`}>Signed in on this till</p>
                    </div>
                </div>

                <div className={`${t[status.state]} mt-5 rounded-xl px-4 min-h-[48px] py-2 flex items-center text-base font-bold tabular-nums`} role="status">{status.text}</div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                    {working ? (<>
                        <button type="button" disabled={busy} onClick={() => act(status.state === 'break' ? 'break_end' : 'break_start')} className={`${BUTTON} ${t.plain} h-14 text-base font-bold`}>
                            <Coffee className="h-5 w-5" aria-hidden="true" />{status.state === 'break' ? 'End break' : 'Start break'}
                        </button>
                        <button type="button" disabled={busy} onClick={() => act('clock_out', onSwitch)} className={`${BUTTON} ${t.plain} h-14 text-base font-bold`}>
                            <LogOut className="h-5 w-5" aria-hidden="true" />Clock out
                        </button>
                    </>) : (
                        <button type="button" disabled={busy || clock.isLoading} onClick={() => act('clock_in')} className={`${BUTTON} ${t.plain} col-span-2 h-14 text-base font-bold`}>
                            <LogIn className="h-5 w-5" aria-hidden="true" />Clock in
                        </button>
                    )}
                </div>

                <button type="button" disabled={busy} onClick={onSwitch} className={`${BUTTON} mt-6 w-full h-16 bg-accent-500 hover:bg-accent-600 text-white text-lg font-bold`}>
                    <ArrowLeftRight className="h-6 w-6" aria-hidden="true" />Switch staff
                </button>
                <p className={`${t.sub} mt-2 text-sm font-medium text-center`}>
                    {[working && 'You stay clocked in.', hasOrder && 'The order on screen is kept.'].filter(Boolean).join(' ') || 'Goes to the PIN screen.'}
                </p>
                <button type="button" onClick={onClose} className={`${BUTTON} mt-4 w-full h-14 text-base font-bold ${t.plain}`}>Stay signed in</button>
            </div>
        </div>
    );
}
