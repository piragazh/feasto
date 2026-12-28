import React, { useMemo, useState } from 'react';
import { Minus, Plus, Scissors } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { POS_FOCUS } from '@/lib/posDesign';
import { getRegion } from '@/lib/region';
import { serviceChargeOn } from '@/lib/service-charge';
import { billUnits, evenShares, itemShares } from '@/lib/split-bill';

const MAX_PEOPLE = 20;
const r2 = (n) => Math.round(n * 100) / 100;

/**
 * What each person owes, equally or by item.
 *
 * It is a CALCULATOR: it takes no money and saves nothing. The one on the Orders
 * board wrote "BILL SPLIT: ..." into the order's notes, which the kitchen printed.
 * Each share is taken as a part payment on the payment screen, which records it,
 * opens the drawer and prints.
 */
export default function SplitBillDialog({ open, onClose, orders = [], serviceRate = 0, title = '', country, isDark = true }) {
    const v2 = usePosV2();
    const { money } = useMoney();
    const { wholeMoney } = getRegion(country);
    const [byItem, setByItem] = useState(false);
    const [people, setPeople] = useState(2);
    const [person, setPerson] = useState(0);
    const [owner, setOwner] = useState({});   // item key → person

    const food = r2(orders.reduce((sum, o) => sum + Number(o.total || 0), 0));
    const service = serviceChargeOn(food, serviceRate, wholeMoney);
    const total = r2(food + service);
    const units = useMemo(() => billUnits(orders), [orders]);
    const itemsTotal = units.reduce((sum, u) => sum + u.price, 0);
    const left = units.filter((u) => owner[u.key] === undefined);
    const shares = byItem
        ? itemShares(total, Array.from({ length: people }, (_, i) => units.reduce((sum, u) => (owner[u.key] === i ? sum + u.price : sum), 0)), itemsTotal)
        : evenShares(total, people, wholeMoney);

    const changePeople = (n) => {
        const next = Math.min(MAX_PEOPLE, Math.max(2, n));
        setPeople(next);
        setPerson((p) => Math.min(p, next - 1));
        // Whoever was taken off the list gives their items back.
        setOwner((o) => Object.fromEntries(Object.entries(o).filter(([, p]) => p < next)));
    };
    const give = (key) => setOwner((o) => {
        const { [key]: was, ...rest } = o;
        return was === person ? rest : { ...rest, [key]: person };
    });

    const c = v2
        ? { sheet: 'pos-sheet bg-pos-surface border-pos-line text-pos-text', soft: 'bg-pos-ground border-pos-line', muted: 'text-pos-muted', on: 'bg-accent-500 border-accent-500 text-white', off: 'bg-pos-surface border-pos-line text-pos-text hover:bg-pos-ground' }
        : isDark
            ? { sheet: 'bg-[#151720] border-white/[0.08] text-white', soft: 'bg-white/5 border-white/[0.08]', muted: 'text-gray-400', on: 'bg-accent-500 border-accent-500 text-white', off: 'bg-white/5 border-white/[0.08] text-white hover:bg-white/10' }
            : { sheet: 'bg-white border-gray-200 text-gray-900', soft: 'bg-gray-50 border-gray-200', muted: 'text-gray-600', on: 'bg-accent-500 border-accent-500 text-white', off: 'bg-white border-gray-200 text-gray-900 hover:bg-gray-100' };
    const key = `${POS_FOCUS} rounded-xl border transition-colors`;

    return (
        <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
            <DialogContent className={`${c.sheet} max-w-2xl p-6 max-h-[92dvh] flex flex-col gap-4 overflow-hidden`}>
                <DialogHeader>
                    <DialogTitle className="text-xl font-extrabold flex items-center gap-2"><Scissors className="h-5 w-5" aria-hidden="true" />Split bill {title}</DialogTitle>
                    <DialogDescription className={`${c.muted} text-sm font-medium`}>What each person owes{service > 0 ? `, with the ${money(service)} service charge` : ''}. Take each share as a part payment on the payment screen.</DialogDescription>
                </DialogHeader>

                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex gap-2" role="group" aria-label="How to split">
                        {[[false, 'Equally'], [true, 'By item']].map(([value, label]) => (
                            <button key={label} type="button" aria-pressed={byItem === value} onClick={() => setByItem(value)} className={`${key} h-12 px-5 text-base font-bold ${byItem === value ? c.on : c.off}`}>{label}</button>
                        ))}
                    </div>
                    <div className="flex items-center gap-2 ml-auto">
                        <button type="button" aria-label="One person fewer" disabled={people <= 2} onClick={() => changePeople(people - 1)} className={`${key} h-12 w-12 flex items-center justify-center disabled:opacity-40 ${c.off}`}><Minus className="h-5 w-5" aria-hidden="true" /></button>
                        <span className="min-w-[84px] text-center text-base font-extrabold tabular-nums">{people} people</span>
                        <button type="button" aria-label="One more person" disabled={people >= MAX_PEOPLE} onClick={() => changePeople(people + 1)} className={`${key} h-12 w-12 flex items-center justify-center disabled:opacity-40 ${c.off}`}><Plus className="h-5 w-5" aria-hidden="true" /></button>
                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 auto-rows-max gap-2">
                        {shares.map((amount, i) => {
                            const Tag = byItem ? 'button' : 'div';
                            return (
                                <Tag key={i} {...(byItem ? { type: 'button', 'aria-pressed': person === i, onClick: () => setPerson(i) } : {})}
                                    className={`${byItem ? key : 'rounded-xl border'} px-4 py-3 text-left ${byItem && person === i ? c.on : c.soft}`}>
                                    <span className={`block text-sm font-bold ${byItem && person === i ? '' : c.muted}`}>Person {i + 1}</span>
                                    <span className="block text-2xl font-extrabold tabular-nums">{money(amount)}</span>
                                </Tag>
                            );
                        })}
                    </div>
                    {byItem && (
                        <div>
                            <p role="status" className={`text-sm font-bold mb-2 ${left.length ? c.muted : v2 ? 'pos-tone-text-success' : 'text-green-500'}`}>
                                {left.length ? `${left.length} ${left.length === 1 ? 'item' : 'items'} still to give out. Tap what Person ${person + 1} had.` : 'All given out'}
                            </p>
                            <div className="grid sm:grid-cols-2 auto-rows-max gap-2">
                                {units.map((u) => {
                                    const whose = owner[u.key];
                                    return (
                                        <button key={u.key} type="button" aria-pressed={whose === person} onClick={() => give(u.key)}
                                            className={`${key} min-h-[52px] px-4 py-2 flex items-center gap-3 text-left ${whose === person ? c.on : c.off} ${whose !== undefined && whose !== person ? 'opacity-60' : ''}`}>
                                            <span className="flex-1 min-w-0 text-sm font-bold leading-tight">{u.name}{whose !== undefined && <span className="block text-xs font-semibold">Person {whose + 1}</span>}</span>
                                            <span className="text-sm font-bold tabular-nums whitespace-nowrap">{money(u.price)}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                <div className="flex items-center gap-4">
                    <p className="flex-1"><span className={`block text-sm font-bold ${c.muted}`}>Bill</span><span className="text-2xl font-extrabold tabular-nums">{money(total)}</span></p>
                    <button type="button" onClick={onClose} className={`${key} h-14 px-10 text-lg font-extrabold ${c.on}`}>Done</button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
