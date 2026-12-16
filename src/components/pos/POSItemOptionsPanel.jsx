import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { useMoney } from '@/lib/MoneyContext';
import { menuThumb } from '@/lib/menuImages';
import { POS_FOCUS } from '@/lib/posDesign';
import {
    chosenLabels, confirmItem, firstMissing, groupTitle, missingPrompt, selectionPrice,
    selectionSummary, startSelection, toggleChoice, visibleGroups,
} from '@/lib/pos-item-options';
import OnScreenKeyboard from './OnScreenKeyboard';
import POSCategoryIcon from './POSCategoryIcon';
import POSOptionGroup from './POSOptionGroup';

/**
 * Item options in the new POS design. Opens over the menu, not in a pop-up, so
 * the order stays in view. Mount it with a key per item or cart line: it starts
 * from that line's choices when editing. Rules live in src/lib/pos-item-options.js.
 */
export default function POSItemOptionsPanel({ item, editing = null, color, icon, isDark, onClose, onConfirm }) {
    const { money } = useMoney();
    const [selection, setSelection] = useState(() => startSelection(item, editing || {}));
    const [note, setNote] = useState(editing?.specialInstructions || '');
    const [showKeyboard, setShowKeyboard] = useState(false);
    const missing = firstMissing(item, selection);

    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const toggle = (entry, opt) => {
        const result = toggleChoice(selection, entry, opt);
        if (result.limit) toast.error(`You can only select up to ${result.limit} for ${groupTitle(entry.group)}`);
        else setSelection(result.selection);
    };
    const confirm = () => {
        if (missing) toast.error(missingPrompt(missing));
        else onConfirm(confirmItem(item, selection, note));
    };

    return (
        <section aria-label={`Options for ${item.name}`} className={`pos-tint-${color} h-full min-h-0 flex flex-col overflow-hidden rounded-2xl border border-pos-line bg-pos-surface text-pos-text`}>
            <div className="pos-tile-tint flex-shrink-0 flex items-center gap-4 p-3">
                {item.image_url
                    ? <img src={menuThumb(item.image_url)} alt="" className="w-28 h-20 flex-shrink-0 object-cover rounded-xl" />
                    : <span className="w-20 h-20 flex-shrink-0 flex items-center justify-center"><POSCategoryIcon image={icon} className="w-16 h-16" /></span>}
                <div className="flex-1 min-w-0">
                    <h2 className="text-2xl font-extrabold leading-tight">{item.name}</h2>
                    <p aria-live="polite" className="text-base font-semibold leading-snug mt-1 line-clamp-2">{selectionSummary(item, selection) || 'Nothing added yet'}</p>
                </div>
                <button type="button" onClick={onClose} aria-label="Close options" className={`${POS_FOCUS} w-12 h-12 flex-shrink-0 rounded-xl bg-pos-surface flex items-center justify-center`}><X className="h-6 w-6" /></button>
            </div>

            <div className={`flex-1 min-h-0 overflow-y-auto p-4 flex flex-wrap content-start gap-x-7 gap-y-5 ${showKeyboard ? 'pb-80' : ''}`}>
                {visibleGroups(item, selection.isMeal).map((entry, index) => (
                    <POSOptionGroup key={`${entry.meal}-${entry.group.name}-${index}`} group={entry.group} chosen={chosenLabels(selection, entry)} onToggle={(opt) => toggle(entry, opt)} />
                ))}
            </div>

            <div className="flex-shrink-0 flex flex-wrap gap-2.5 p-3.5 border-t border-pos-line bg-pos-raised">
                <Input aria-label="Note for the kitchen" placeholder="Note for the kitchen" value={note} onChange={(e) => setNote(e.target.value)} onFocus={() => setShowKeyboard(true)}
                    className="flex-1 basis-40 h-14 rounded-xl text-base md:text-base bg-pos-surface border-pos-line text-pos-text" />
                <button type="button" onClick={onClose} className={`${POS_FOCUS} h-14 px-6 rounded-xl border border-pos-line bg-pos-surface hover:bg-pos-ground text-base font-bold`}>Cancel</button>
                <button type="button" onClick={confirm} aria-disabled={!!missing}
                    className={`${POS_FOCUS} h-14 px-6 min-w-[260px] rounded-xl text-lg font-extrabold tabular-nums ${missing ? 'bg-pos-line text-pos-text' : 'bg-accent-700 hover:bg-accent-800 text-white'}`}>
                    {missing ? missingPrompt(missing) : `${editing ? 'Update item' : 'Add to order'} ${money(selectionPrice(item, selection))}`}
                </button>
            </div>

            {showKeyboard && (
                <OnScreenKeyboard isDark={isDark} onKeyPress={(key) => setNote(n => n + key)} onBackspace={() => setNote(n => n.slice(0, -1))} onSpace={() => setNote(n => `${n} `)} onClose={() => setShowKeyboard(false)} />
            )}
        </section>
    );
}
