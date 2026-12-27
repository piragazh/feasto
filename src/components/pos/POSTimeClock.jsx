import React, { useState, useEffect } from 'react';
import { Clock, Coffee, LogIn, LogOut, Loader2 } from 'lucide-react';
import { usePosV2 } from '@/lib/PosDesignContext';
import { clockLabel } from '@/lib/staffClock';

/**
 * Time clock for the staff member currently signed in to the till.
 *
 * It acts on WHOEVER IS SIGNED IN - there is no "choose a name" option. That is
 * the point: to clock someone in, they sign in with their own PIN, which is what
 * stops a colleague clocking in a friend who is still on their way.
 */
export default function POSTimeClock({ clock, activeStaffMember, posTheme = 'dark' }) {
    const isDark = posTheme === 'dark';
    const v2 = usePosV2();
    const tClassic = {
        panel: isDark ? 'bg-[#151720] border-white/[0.06]' : 'bg-white border-gray-200',
        text:  isDark ? 'text-white' : 'text-gray-900',
        sub:   isDark ? 'text-gray-400' : 'text-gray-500',
        btn:   isDark ? 'bg-white/5 hover:bg-white/10 text-gray-200 border border-white/10' : 'bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-200',
    };
    const t = v2 ? { ...tClassic, panel: 'bg-pos-surface border-pos-line', text: 'text-pos-text', sub: 'text-pos-muted', btn: 'bg-pos-raised hover:bg-pos-line text-pos-text border border-pos-line font-bold' } : tClassic;
    const [busy, setBusy] = useState(false);
    const [, forceTick] = useState(0);

    // Keep the running shift length current without refetching.
    useEffect(() => {
        const id = setInterval(() => forceTick(n => n + 1), 30000);
        return () => clearInterval(id);
    }, []);

    const { entry, isLoading } = clock;

    if (!activeStaffMember) {
        return (
            <div className={`${t.panel} border rounded-2xl p-4 flex items-center gap-3`}>
                <Clock className={`h-5 w-5 ${t.sub}`} />
                <p className={`${t.sub} text-sm`}>Sign in with your staff number and PIN to clock in or out.</p>
            </div>
        );
    }

    const act = async (action) => {
        setBusy(true);
        await clock.act(action);
        setBusy(false);
    };

    return (
        <div className={`${t.panel} border rounded-2xl p-4 space-y-3`}>
            <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                    <Clock className="h-5 w-5 text-accent-400 flex-shrink-0" />
                    <div className="min-w-0">
                        <p className={`${t.text} font-bold truncate`}>{activeStaffMember.full_name}</p>
                        <p className={`${t.sub} text-xs`}>
                            {isLoading ? 'Checking…' : clockLabel(entry).text}
                        </p>
                    </div>
                </div>
                {busy && <Loader2 className={`h-5 w-5 animate-spin ${t.sub}`} />}
            </div>

            {!isLoading && !entry && (
                <button disabled={busy} onClick={() => act('clock_in')}
                    className="h-14 w-full rounded-xl bg-accent-500 hover:bg-accent-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-40">
                    <LogIn className="h-5 w-5" /> Clock in
                </button>
            )}

            {!isLoading && entry && (
                <div className="grid grid-cols-2 gap-2">
                    {entry.on_break_since ? (
                        <button disabled={busy} onClick={() => act('break_end')}
                            className={`h-14 rounded-xl font-semibold flex items-center justify-center gap-2 disabled:opacity-40 ${t.btn}`}>
                            <Coffee className="h-5 w-5" /> End break
                        </button>
                    ) : (
                        <button disabled={busy} onClick={() => act('break_start')}
                            className={`h-14 rounded-xl font-semibold flex items-center justify-center gap-2 disabled:opacity-40 ${t.btn}`}>
                            <Coffee className="h-5 w-5" /> Start break
                        </button>
                    )}
                    <button disabled={busy} onClick={() => act('clock_out')}
                        className="h-14 rounded-xl bg-accent-500 hover:bg-accent-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-40">
                        <LogOut className="h-5 w-5" /> Clock out
                    </button>
                </div>
            )}
        </div>
    );
}
