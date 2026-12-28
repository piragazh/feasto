import React from 'react';

/** On a table's tile: a waiter's phone said this table wants to pay. */
export default function WantsBill({ small = false }) {
    return <span className={`inline-block rounded-full bg-purple-700 text-white font-extrabold whitespace-nowrap ${small ? 'px-1.5 py-0.5 text-[11px] leading-none' : 'px-2.5 py-1 text-sm leading-tight'}`}>Wants the bill</span>;
}
