import React, { useEffect, useRef } from 'react';

/** Jump list for the form: a column on wide screens, a strip you can swipe on a phone. */
export default function SectionNav({ sections, active, onJump }) {
    const activeRef = useRef(null);
    useEffect(() => { activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [active]);
    return (
        <nav aria-label="Form sections" className="flex md:flex-col gap-1 overflow-x-auto md:overflow-visible px-3 py-2 md:p-4 md:w-52 flex-shrink-0 border-b md:border-b-0 md:border-r border-pos-line bg-pos-raised [scrollbar-width:none]">
            {sections.map(({ id, title, note, warn }) => (
                <button key={id} type="button" ref={active === id ? activeRef : undefined} aria-current={active === id ? 'true' : undefined} onClick={() => onJump(id)}
                    className={`min-h-[40px] [@media(pointer:coarse)]:min-h-[44px] px-3 flex-shrink-0 rounded-lg text-sm text-left whitespace-nowrap flex items-center justify-between gap-3 transition-colors ${
                        active === id ? 'bg-white text-pos-text font-semibold shadow-[inset_0_0_0_1px_rgb(var(--pos-line))]' : 'text-pos-muted hover:text-pos-text hover:bg-white'
                    }`}>
                    {title}
                    {note != null && <span className={`text-xs font-medium tabular-nums ${warn ? 'text-amber-800' : 'text-pos-muted'}`}>{note}</span>}
                </button>
            ))}
        </nav>
    );
}
