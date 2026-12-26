import React, { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import DashboardCount from './DashboardCount';

const ROW = 'relative w-full flex items-center gap-3 rounded-lg text-left transition-colors min-h-[40px] [@media(pointer:coarse)]:min-h-[44px]';
const CURRENT = 'bg-white/10 text-white font-semibold before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-full before:bg-orange-500';
const IDLE = 'text-slate-300 hover:bg-white/5 hover:text-white';

const countOf = (section) => section.items.reduce((sum, item) => sum + (item.badge || 0), 0);

/** Narrow sidebar: icons only. A section with several screens opens them beside its icon. */
function CollapsedSection({ section, isActive, activeTab, onNavigate }) {
    const Icon = section.icon;
    const count = countOf(section);
    const single = section.items.length === 1;
    const button = (
        <button
            type="button"
            title={section.label}
            aria-label={count ? `${section.label}, ${count} need attention` : section.label}
            onClick={single ? () => onNavigate(section.id, section.items[0].id) : undefined}
            className={`${ROW} justify-center ${isActive ? CURRENT : IDLE}`}
        >
            <Icon className="h-5 w-5" />
            {count > 0 && <span className="absolute top-1.5 right-2 h-2 w-2 rounded-full bg-red-500" />}
        </button>
    );
    if (single) return button;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="start" className="w-56">
                <DropdownMenuLabel>{section.label}</DropdownMenuLabel>
                {section.items.map(item => (
                    <DropdownMenuItem key={item.id} onSelect={() => onNavigate(section.id, item.id)}
                        className={`gap-2.5 ${isActive && activeTab === item.id ? 'font-semibold bg-accent' : ''}`}>
                        <item.icon className="h-4 w-4 text-muted-foreground" />
                        <span className="flex-1">{item.label}</span>
                        <DashboardCount value={item.badge} />
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

export default function SidebarNav({ sections, activeSection, activeTab, onNavigate, collapsed }) {
    const [open, setOpen] = useState({ [activeSection]: true });

    // A button elsewhere (the "new orders" chip, say) can change the screen: show where you landed.
    useEffect(() => { setOpen({ [activeSection]: true }); }, [activeSection]);

    if (collapsed) {
        return (
            <nav aria-label="Dashboard" className="flex flex-col gap-1 px-2 py-3 overflow-y-auto flex-1">
                {sections.map(section => (
                    <CollapsedSection key={section.id} section={section} isActive={section.id === activeSection} activeTab={activeTab} onNavigate={onNavigate} />
                ))}
            </nav>
        );
    }

    return (
        <nav aria-label="Dashboard" className="flex flex-col gap-0.5 px-3 py-3 overflow-y-auto flex-1">
            {sections.map(section => {
                const Icon = section.icon;
                const isActive = section.id === activeSection;
                const single = section.items.length === 1;
                const isOpen = !single && !!open[section.id];
                return (
                    <div key={section.id}>
                        <button
                            type="button"
                            aria-expanded={single ? undefined : isOpen}
                            aria-current={single && isActive ? 'page' : undefined}
                            onClick={() => (single
                                ? onNavigate(section.id, section.items[0].id)
                                : setOpen(prev => ({ ...prev, [section.id]: !prev[section.id] })))}
                            className={`${ROW} px-3 text-sm ${single && isActive ? CURRENT : isActive ? 'text-white font-semibold hover:bg-white/5' : IDLE}`}
                        >
                            <Icon className={`h-[18px] w-[18px] flex-shrink-0 ${isActive ? 'text-orange-400' : 'text-slate-400'}`} />
                            <span className="flex-1 truncate">{section.label}</span>
                            {!isOpen && <DashboardCount value={countOf(section)} />}
                            {!single && <ChevronDown className={`h-4 w-4 flex-shrink-0 text-slate-500 transition-transform ${isOpen ? '' : '-rotate-90'}`} />}
                        </button>
                        {isOpen && (
                            <div className="flex flex-col gap-0.5 mt-0.5 mb-2">
                                {section.items.map(item => {
                                    const current = isActive && activeTab === item.id;
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            aria-current={current ? 'page' : undefined}
                                            onClick={() => onNavigate(section.id, item.id)}
                                            className={`${ROW} pl-[42px] pr-3 text-[13px] !min-h-[36px] [@media(pointer:coarse)]:!min-h-[44px] ${current ? CURRENT : IDLE}`}
                                        >
                                            <span className="flex-1 truncate">{item.label}</span>
                                            <DashboardCount value={item.badge} />
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                );
            })}
        </nav>
    );
}
