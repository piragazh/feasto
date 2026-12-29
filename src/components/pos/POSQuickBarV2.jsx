import React from 'react';
import { Clock, Hash, PauseCircle, PlusCircle, Users, Zap } from 'lucide-react';
import { useMoney } from '@/lib/MoneyContext';
import { POS_FOCUS } from '@/lib/posDesign';

const BUTTON = `${POS_FOCUS} h-12 px-3.5 flex-shrink-0 rounded-xl flex items-center gap-2 text-sm font-bold whitespace-nowrap transition-colors disabled:opacity-40`;
const PLAIN = `${BUTTON} bg-pos-surface border border-pos-line text-pos-text hover:bg-pos-line`;

/** Occasional tools on the left; buttons that ring a sale apart on the right. salesOnly: just those. */
export default function POSQuickBarV2({ className = '', salesOnly = false, showTables, onTables, onLookup, onCustom, onHold, canHold, onHeld, heldCount, quickSaleItems, menuItems, onQuickSale }) {
    const { money } = useMoney();
    return (
        <div className={`${className} flex items-center gap-2 overflow-x-auto scrollbar-hide flex-shrink-0`}>
            {!salesOnly && <>{showTables && <button type="button" onClick={onTables} className={PLAIN}><Users className="h-5 w-5" />Tables</button>}
            <button type="button" onClick={onLookup} className={PLAIN}><Hash className="h-5 w-5" />Item #</button>
            <button type="button" onClick={onCustom} className={PLAIN}><PlusCircle className="h-5 w-5" />Custom item</button>
            <button type="button" onClick={onHold} disabled={!canHold} className={PLAIN}><PauseCircle className="h-5 w-5" />Hold</button>
            <button type="button" onClick={onHeld} className={PLAIN}><Clock className="h-5 w-5" />Held
                {heldCount > 0 && <span className="min-w-[22px] h-[22px] px-1 rounded-full bg-accent-700 text-white text-xs font-extrabold flex items-center justify-center">{heldCount}</span>}
            </button></>}
            {quickSaleItems.length > 0 && <span className="flex-1" />}
            {quickSaleItems.map(quick => {
                const item = menuItems.find(m => m.id === quick.menu_item_id);
                return (
                    <button key={quick.menu_item_id} type="button" onClick={() => onQuickSale(quick)} title={`Quick sale: ${item.name}. Adds the item and opens payment`}
                        className={`${BUTTON} bg-green-800 hover:bg-green-900 text-white`}>
                        <Zap className="h-4 w-4" /><span className="max-w-[110px] truncate">{quick.label || item.name}</span>
                        <span className="tabular-nums">{money(Number(item.pos_price != null ? item.pos_price : item.price))}</span>
                    </button>
                );
            })}
        </div>
    );
}
