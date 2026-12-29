import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { useMoney } from '@/lib/MoneyContext';
import { menuThumb } from '@/lib/menuImages';
import { POS_FOCUS } from '@/lib/posDesign';
import {
    chosenLabels, confirmItem, firstMissing, groupTitle, missingPrompt, moveMark, selectionPrice,
    selectionSummary, startMark, startSelection, takeChoice, toggleChoice, visibleGroups,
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
 *
 * keys: a till with "Type item numbers" on. Arrows move the mark, Enter takes it and
 * goes on (adding the item after the last question), 1-9 move the mark or tick an extra,
 * Space ticks, Backspace goes back. typed: the item was rung in by number, so the first
 * choice is marked already.
 */
export default function POSItemOptionsPanel({ item, editing = null, color, icon, isDark, layout = 'classic', keys = false, typed = false, onClose, onConfirm }) {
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
    // The keyboard's mark: which question, which choice. None until a key is pressed.
    const root = useRef(null);
    const markOn = (index, list = groups, chosen = selection) => ({ group: index, choice: startMark(chosen, list[index]) });
    const [marked, setMarked] = useState(() => (keys && typed && groups.length ? markOn(0) : null));
    // A question opened by tapping its step takes the mark with it.
    const mark = marked && (oneAtATime ? marked.group !== at : marked.group >= groups.length) ? markOn(at) : marked;

    useEffect(() => {
        const onEscape = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onEscape);
        return () => window.removeEventListener('keydown', onEscape);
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

    // ── The same, from the keyboard ────────────────────────────────────────────
    const moveTo = (index, list, chosen) => { clearTimeout(advance.current); setMarked(markOn(index, list, chosen)); setStep(index); };
    /** This question is answered: the next one, or the item goes in. */
    const goOn = (from, chosen) => {
        const list = visibleGroups(item, chosen.isMeal);
        if (from + 1 < list.length) { moveTo(from + 1, list, chosen); return; }
        const left = firstMissing(item, chosen);
        if (left) { toast.error(missingPrompt(left)); moveTo(list.findIndex(g => g.group === left.group), list, chosen); return; }
        onConfirm(confirmItem(item, chosen, note));
    };
    const pick = (group, choice, { tick = false, stay = false } = {}) => {
        const entry = groups[group];
        const result = tick ? toggleChoice(selection, entry, entry.group.options[choice]) : takeChoice(selection, entry, choice);
        if (result.limit) { toast.error(`You can only select up to ${result.limit} for ${groupTitle(entry.group)}`); return; }
        setSelection(result.selection);
        if (stay) setMarked({ group, choice }); else goOn(group, result.selection);
    };
    const onKeys = (e) => {
        if (!keys || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !groups.length) return;
        const typing = /^(input|textarea|select)$/i.test(e.target?.tagName || '');
        const over = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some(d => !d.contains(root.current));
        if (over || (typing && e.key !== 'Enter')) return;
        const now = mark || markOn(oneAtATime ? at : 0);
        const entry = groups[now.group];
        const many = entry.group.type === 'multiple';
        const digit = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
        if (e.key === 'Enter') {
            if (!e.repeat) { if (typing || !mark) main(); else pick(now.group, now.choice); }
        } else if (/^Arrow/.test(e.key)) {
            const places = [...(root.current?.querySelectorAll(`[data-question="${now.group}"] [data-choice]`) || [])].map(b => { const r = b.getBoundingClientRect(); return { top: Math.round(r.top), left: r.left }; });
            const lowest = entry.group.required ? 0 : -1;
            setMarked(mark ? { ...now, choice: moveMark(e.key, now.choice, places, lowest) } : { ...now, choice: Math.max(now.choice, 0) });
        } else if (digit >= 0 && digit < entry.group.options.length) {
            // One rule everywhere: a number, then Enter. If the number alone added the item, that Enter would open the payment.
            if (many) pick(now.group, digit, { tick: true, stay: true }); else setMarked({ ...now, choice: digit });
        }
        else if (e.key === ' ' && now.choice >= 0) pick(now.group, now.choice, { tick: true, stay: true });
        else if (e.key === 'Backspace' && now.group > 0) moveTo(now.group - 1, groups, selection);
        else if (!/^( |Backspace)$/.test(e.key)) return;
        e.preventDefault();
        document.activeElement?.blur?.();   // a tapped button must not also take this key
    };
    const latestKeys = useRef(onKeys);
    latestKeys.current = onKeys;
    useEffect(() => {
        const onKey = (e) => latestKeys.current(e);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
    useEffect(() => { root.current?.querySelector('[data-marked]')?.scrollIntoView?.({ block: 'nearest' }); }, [mark?.group, mark?.choice]);
    const markedName = mark && groups[mark.group]?.group.options[mark.choice]?.label;

    return (
        <section ref={root} aria-label={`Options for ${item.name}`} data-osk-lift="" className={`pos-tint-${color} min-h-0 flex flex-col overflow-hidden bg-pos-surface text-pos-text ${layout === 'fullscreen' ? 'fixed inset-0 z-50' : 'h-full rounded-2xl border border-pos-line'}`}>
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
                {markedName && <p className="sr-only" role="status">{groupTitle(groups[mark.group].group)}: {markedName}</p>}
                {(oneAtATime ? [here] : groups).map((entry, index) => (
                    <POSOptionGroup key={`${entry.meal}-${entry.group.name}-${oneAtATime ? at : index}`} group={entry.group} question={oneAtATime ? at : index} marked={mark?.group === (oneAtATime ? at : index) ? mark.choice : null} chosen={chosenLabels(selection, entry)} onToggle={(opt) => toggle(entry, opt)} large={large} />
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
