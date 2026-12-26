import React from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';

/** Above a report: still adding up, or could not. A failed load used to look like a day with no sales. */
export default function POSReportNotice({ loading = false, error = null, onRetry }) {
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
