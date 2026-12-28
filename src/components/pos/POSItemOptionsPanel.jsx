import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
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
import POSOptionSteps from './POSOptionSteps';

const ADVANCE_MS = 200;   // long enough to see the choice fill in

/**
 * Item options in the new POS design. Opens over the menu, not in a pop-up, so
 * the order stays in view. Mount it with a key per item or cart line: it starts
 * from that line's choices when editing. Rules live in src/lib/pos-item-options.js.
 *
 * layout is the restaurant's choice in Item Customisation Style:
 *   classic     every question at once
 *   grid        every question at once, larger tiles
 *   stepped     one question at a time
 *   fullscreen  one question at a time, over the whole screen
 */
export default function POSItemOptionsPanel({ item, editing = null, color, icon, isDark, layout = 'classic', onClose, onConfirm }) {
    const { money } = useMoney();
    const [selection, setSelection] = useState(() => startSelection(item, editing || {}));
    const [note, setNote] = useState(editing?.specialInstructions || '');
    const [showKeyboard, setShowKeyboard] = useState(false);
    const [step, setStep] = useState(0);
    const advance = useRef(null);
    const oneAtATime = layout === 'stepped' || layout === 'fullscreen';
    const large = layout !== 'classic';
    const groups = visibleGroups(item, selection.isMeal);
    const at = Math.min(step, groups.length - 1);
    const lastStep = !oneAtATime || at === groups.length - 1;
    // Mid-way, the button is about this question; at the end, about all of them.
    const here = groups[at];
    const hereMissing = here?.group.required && chosenLabels(selection, here).length === 0 ? here : null;
    const missing = lastStep ? firstMissing(item, selection) : hereMissing;

    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    useEffect(() => () => clearTimeout(advance.current), []);

    const goTo = (next) => { clearTimeout(advance.current); setStep(next); };
    const toggle = (entry, opt) => {
        const result = toggleChoice(selection, entry, opt);
        if (result.limit) { toast.error(`You can only select up to ${result.limit} for ${groupTitle(entry.group)}`); return; }
        setSelection(result.selection);
        // One answer is all this question takes: move on by itself.
        const last = at === visibleGroups(item, result.selection.isMeal).length - 1;
        if (oneAtATime && entry.group.type !== 'multiple' && !last && chosenLabels(result.selection, entry).length > 0) {
            clearTimeout(advance.current);
            advance.current = setTimeout(() => setStep(at + 1), ADVANCE_MS);
        }
    };
    const main = () => {
        if (missing) {
            toast.error(missingPrompt(missing));
            if (oneAtATime) goTo(groups.findIndex(g => g.group === missing.group));
        } else if (!lastStep) goTo(at + 1);
        else onConfirm(confirmItem(item, selection, note));
    };

    return (
        <section aria-label={`Options for ${item.name}`} data-osk-lift="" className={`pos-tint-${color} min-h-0 flex flex-col overflow-hidden bg-pos-surface text-pos-text ${layout === 'fullscreen' ? 'fixed inset-0 z-50' : 'h-full rounded-2xl border border-pos-line'}`}>
            <div className="pos-tile-tint flex-shrink-0 flex items-center gap-4 p-3">
                {/* Smaller while the keyboard is up: the note and the buttons come first. */}
                {showKeyboard ? null : item.image_url
                    ? <img src={menuThumb(item.image_url)} alt="" className="w-28 h-20 flex-shrink-0 object-cover rounded-xl" />
                    : <span className="w-20 h-20 flex-shrink-0 flex items-center justify-center"><POSCategoryIcon image={icon} className="w-16 h-16" /></span>}
                <div className="flex-1 min-w-0">
                    <h2 className="text-2xl font-extrabold leading-tight">{item.name}</h2>
                    <p aria-live="polite" className={`text-base font-semibold leading-snug mt-1 ${showKeyboard ? 'line-clamp-1' : 'line-clamp-2'}`}>{selectionSummary(item, selection) || 'Nothing added yet'}</p>
                </div>
                {!lastStep && <span className="text-2xl font-extrabold tabular-nums">{money(selectionPrice(item, selection))}</span>}
                <button type="button" onClick={onClose} aria-label="Close options" className={`${POS_FOCUS} w-12 h-12 flex-shrink-0 rounded-xl bg-pos-surface flex items-center justify-center`}><X className="h-6 w-6" /></button>
            </div>

            {oneAtATime && groups.length > 1 && <POSOptionSteps groups={groups} selection={selection} current={at} onStep={goTo} />}

            <div className={`flex-1 min-h-0 overflow-y-auto p-4 flex flex-wrap content-start gap-x-7 gap-y-5`}>
                {(oneAtATime ? [here] : groups).map((entry, index) => (
                    <POSOptionGroup key={`${entry.meal}-${entry.group.name}-${oneAtATime ? at : index}`} group={entry.group} chosen={chosenLabels(selection, entry)} onToggle={(opt) => toggle(entry, opt)} large={large} />
                ))}
            </div>

            <div className="flex-shrink-0 flex flex-wrap gap-2.5 p-3.5 border-t border-pos-line bg-pos-raised">
                <Input aria-label="Note for the kitchen" placeholder="Note for the kitchen" value={note} onChange={(e) => setNote(e.target.value)} onFocus={() => setShowKeyboard(true)}
                    className="flex-1 basis-40 h-14 rounded-xl text-base md:text-base bg-pos-surface border-pos-line text-pos-text" />
                <button type="button" onClick={oneAtATime && at > 0 ? () => goTo(at - 1) : onClose} className={`${POS_FOCUS} h-14 px-6 rounded-xl border border-pos-line bg-pos-surface hover:bg-pos-ground text-base font-bold`}>{oneAtATime && at > 0 ? 'Back' : 'Cancel'}</button>
                <button type="button" onClick={main} aria-disabled={!!missing}
                    className={`${POS_FOCUS} h-14 px-6 min-w-[260px] rounded-xl text-lg font-extrabold tabular-nums flex items-center justify-center gap-2 ${missing ? 'bg-pos-line text-pos-text' : 'bg-accent-700 hover:bg-accent-800 text-white'}`}>
                    {missing ? missingPrompt(missing) : lastStep ? `${editing ? 'Update item' : 'Add to order'} ${money(selectionPrice(item, selection))}` : <>Next<ChevronRight className="h-5 w-5" aria-hidden="true" /></>}
                </button>
            </div>

            {showKeyboard && (
                <OnScreenKeyboard isDark={isDark} onKeyPress={(key) => setNote(n => n + key)} onBackspace={() => setNote(n => n.slice(0, -1))} onSpace={() => setNote(n => `${n} `)} onClose={() => setShowKeyboard(false)} />
            )}
        </section>
    );
}
