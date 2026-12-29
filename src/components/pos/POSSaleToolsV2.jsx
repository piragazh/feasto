import React from 'react';
import { Clock, Hash, PlusCircle, Users } from 'lucide-react';
import { POS_FOCUS } from '@/lib/posDesign';

/** A button beside the search: its name beside the icon, or in small under it where there is little room. */
export const TOOL = `${POS_FOCUS} h-12 min-w-[52px] px-1.5 xl:px-3 flex-shrink-0 rounded-xl flex flex-col xl:flex-row items-center justify-center gap-0.5 xl:gap-2 text-sm max-xl:text-[11px] leading-none font-bold whitespace-nowrap transition-colors`;

/** Quick Sale: the occasional tools, beside the search. */
export default function POSSaleToolsV2({ onTables, onLookup, onCustom, onHeld, heldCount }) {
    const tools = [
        onTables && ['Tables', Users, onTables],
        ['Item #', Hash, onLookup],
        ['Custom item', PlusCircle, onCustom, 0, 'Custom'],
        ['Held', Clock, onHeld, heldCount],
    ].filter(Boolean);
    return tools.map(([name, Icon, onClick, count, short = name]) => (
        <button key={name} type="button" onClick={onClick} title={name} aria-label={count ? `${name}, ${count}` : name}
            className={`${TOOL} relative bg-pos-surface border border-pos-line text-pos-text hover:bg-pos-line`}>
            <Icon className="h-5 w-5" aria-hidden="true" /><span className="xl:hidden">{short}</span><span className="hidden xl:inline">{name}</span>
            {count > 0 && <span className="absolute xl:static top-0.5 right-0.5 min-w-[20px] h-5 px-1 rounded-full bg-accent-700 text-white text-xs font-extrabold flex items-center justify-center">{count}</span>}
        </button>
    ));
}
