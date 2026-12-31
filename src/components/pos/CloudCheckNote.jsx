import React from 'react';
import { AlertTriangle, Loader2, WifiOff } from 'lucide-react';
import { usePosV2 } from '@/lib/PosDesignContext';

/**
 * The way on when the cloud does not answer about a coupon, a reward or a manager's PIN
 * (useCloudCheck). Shown in that window, and only when there is a choice to make.
 */
export default function CloudCheckNote({ check, isDark = false }) {
    const v2 = usePosV2();
    if (!check.state || check.state.phase === 'checking') return null;
    const { what, phase, offline } = check.state;
    const failed = phase === 'failed';
    const title = failed ? (offline ? `No internet. The ${what} can\u2019t be checked` : `The ${what} could not be checked`)
        : `Still no answer about the ${what}`;
    const text = failed ? 'Try again, or carry on without it.' : 'The internet is slow. Wait a little longer, or carry on without it.';
    const Icon = failed ? (offline ? WifiOff : AlertTriangle) : Loader2;

    const card = v2 ? 'bg-pos-surface border-pos-line text-pos-text' : isDark ? 'bg-[#1a1d27] border-white/[0.12] text-white' : 'bg-white border-gray-300 text-gray-900';
    const muted = v2 ? 'text-pos-muted' : isDark ? 'text-gray-300' : 'text-gray-600';
    return (
        <div data-checking="" role="alert" className={`border rounded-2xl p-4 ${card}`}>
            <p className="flex items-center gap-2.5 text-xl font-extrabold leading-tight">
                <Icon className={`h-6 w-6 flex-shrink-0 ${failed ? '' : 'animate-spin'}`} aria-hidden="true" />{title}
            </p>
            <p className={`mt-2 text-base font-medium ${muted}`}>{text}</p>
            <div className="mt-5 grid gap-3">
                {failed && <button type="button" onClick={check.retry} className="min-h-[56px] px-5 rounded-xl border-2 border-current text-lg font-bold">Try again</button>}
                <button type="button" onClick={check.leave} className="min-h-[56px] px-5 rounded-xl bg-accent-700 hover:bg-accent-800 text-white text-lg font-bold">Carry on without the {what}</button>
            </div>
        </div>
    );
}
