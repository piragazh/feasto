import React from 'react';
import { Settings, Users } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { POS_FOCUS } from '@/lib/posDesign';
import { tableTint } from '@/lib/posTileColors';
import WantsBill from './WantsBill';

/** One table on the sales screen's table view: its state by colour, and what it owes. */
export default function POSTableTileV2({ table, orderCount, total, joinedTo = '', billAsked = false, onPay, onActions }) {
    const { money } = useMoney();
    const owes = orderCount > 0;
    return (
        <div className={`${tableTint(table.status, owes || undefined)} relative rounded-2xl text-pos-text`}>
            <button type="button" onClick={onPay} disabled={!owes} className={`${POS_FOCUS} w-full h-full rounded-2xl p-3 flex flex-col items-center justify-center gap-1 text-center`}>
                <span className="text-2xl font-extrabold leading-tight line-clamp-2">{table.table_number}</span>
                {joinedTo && <span className="text-sm font-bold pos-tile-ink line-clamp-1">with {joinedTo}</span>}
                {table.assigned_server && <span className="flex items-center gap-1 text-sm font-semibold text-pos-muted"><Users className="h-4 w-4" aria-hidden="true" />{table.assigned_server}</span>}
                {owes
                    ? <>{billAsked ? <WantsBill /> : <span className="text-sm font-bold pos-tile-ink">{orderCount} {orderCount === 1 ? 'order' : 'orders'}</span>}<span className="text-2xl font-extrabold tabular-nums">{money(total)}</span></>
                    : <span className="text-base font-bold pos-tile-ink capitalize">{(table.status || 'available').replace('_', ' ')}</span>}
            </button>
            <button type="button" onClick={onActions} aria-label={`Actions for ${table.table_number}`}
                className={`${POS_FOCUS} absolute top-2 right-2 w-11 h-11 rounded-xl bg-pos-surface text-pos-muted hover:text-pos-text flex items-center justify-center`}><Settings className="h-5 w-5" aria-hidden="true" /></button>
        </div>
    );
}
