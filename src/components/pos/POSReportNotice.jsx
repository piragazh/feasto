import React, { useEffect } from 'react';
import { AlertTriangle, Loader2, WifiOff } from 'lucide-react';
import { useOfflineSyncState } from './POSOfflineSyncBanner';

/**
 * Can this report show anything true right now?
 * With no internet react-query waits without an error, so a report with nothing
 * loaded looked like a day with no sales: "£0.00", "Nothing was taken".
 *  - offline: no internet and nothing loaded - show no figures at all;
 *  - staleAt: no internet, but figures from this time are on the screen.
 */
export function useReportConnection(query) {
    const { isOnline } = useOfflineSyncState();
    const noInternet = !isOnline || query.isPaused;
    const loaded = query.data !== undefined;
    // A load that failed on a dead connection is not tried again by itself.
    const { isError, refetch } = query;
    useEffect(() => { if (isOnline && isError) refetch(); }, [isOnline]); // eslint-disable-line react-hooks/exhaustive-deps
    return { offline: noInternet && !loaded && !isError, staleAt: noInternet && loaded ? query.dataUpdatedAt : null };
}

const hhmm = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Above a report: still adding up, no internet, or could not load. A failed load used to look like a day with no sales. */
export default function POSReportNotice({ loading = false, error = null, onRetry, offline = false, staleAt = null }) {
    if (offline) return (
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-4 text-amber-500">
            <WifiOff className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
            <div>
                <p className="text-base font-bold">No internet, so the sales can&apos;t be shown yet</p>
                <p className="mt-1 text-sm font-semibold">They come back by themselves when the connection does. Sales taken meanwhile are kept on this till and added then.</p>
            </div>
        </div>
    );
    if (staleAt) return (
        <p role="status" className="flex items-center gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-500">
            <WifiOff className="h-5 w-5 flex-shrink-0" aria-hidden="true" /> No internet. These figures are from {hhmm(staleAt)}: sales since then are not in them.
        </p>
    );
    if (error) return (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-500">
            <AlertTriangle className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
            <span className="flex-1 min-w-[200px]">
                {/^Too many/.test(error.message || '') ? error.message : 'The orders could not be loaded, so these figures are not complete. Check the connection and try again.'}
            </span>
            {onRetry && <button type="button" onClick={() => onRetry()} className="h-11 px-4 rounded-xl border border-red-500/40 font-bold">Try again</button>}
        </div>
    );
    if (loading) return (
        <p role="status" className="flex items-center gap-2 text-sm font-semibold text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Adding up the orders…
        </p>
    );
    return null;
}
