import React from 'react';

/** The small red count beside a menu entry that needs attention. */
export default function DashboardCount({ value }) {
    if (!value) return null;
    return (
        <span className="h-5 min-w-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-semibold leading-none tabular-nums inline-flex items-center justify-center flex-shrink-0">
            {value > 99 ? '99+' : value}
        </span>
    );
}
