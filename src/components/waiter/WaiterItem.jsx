import React, { useRef, useState } from 'react';
import { Check, Info, TriangleAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { useMoney } from '@/lib/MoneyContext';
import { optionPrice } from '@/lib/item-pricing';
import { chosenLabels, firstMissing, groupTitle, missingPrompt, selectionPrice, startSelection, toggleChoice, visibleGroups } from '@/lib/pos-item-options';
import { STATE, allergenDisplay } from '@/lib/allergen-logic';
import { ALLERGY_WORDS, allergyClash, quickNotes } from '@/lib/waiter-logic';
import AllergyPicker from './AllergyPicker';
import { Chip, MainButton, SquareButton, Stepper, TAP, WaiterScreen, cx } from './WaiterKit';

function Choices({ entry, chosen, onToggle, missing, boxRef }) {
    const { money } = useMoney();
    const { group } = entry;
    const many = group.type === 'multiple';
    const hint = many && group.max_quantity ? `Up to ${group.max_quantity}` : group.required ? 'Choose one' : 'If they want';
    return (
        <section ref={boxRef} role="group" aria-label={groupTitle(group)} className={cx('scroll-mt-3 rounded-2xl', missing && 'pos-tone-danger p-3 -mx-3')}>
            <h2 className="text-xl font-extrabold leading-tight flex items-baseline justify-between gap-3">{groupTitle(group)}<span className={cx('text-base font-bold', !missing && 'text-pos-muted')}>{many && group.required ? 'Choose at least one' : hint}</span></h2>
            <div className="mt-2 grid gap-2">
                {group.options.map((opt) => {
                    const on = chosen.includes(opt.label);
                    const price = optionPrice(opt);
                    return (
                        <button key={opt.label} type="button" aria-pressed={on} onClick={() => onToggle(opt)}
                            className={cx(TAP, 'min-h-[60px] rounded-2xl border-2 px-4 py-2 flex items-center gap-3 text-left text-lg font-bold text-pos-text', on ? 'border-accent-500 bg-accent-500/10' : 'border-pos-line bg-pos-surface')}>
                            <span aria-hidden="true" className={cx('h-8 w-8 flex-shrink-0 border-2 flex items-center justify-center', many ? 'rounded-xl' : 'rounded-full', on ? 'bg-accent-500 border-transparent text-white' : 'border-pos-muted')}>{on && <Check className="h-5 w-5" strokeWidth={3} />}</span>
                            <span className="flex-1 min-w-0 break-words leading-tight">{opt.label}</span>
                            {price !== 0 && <span className="flex-shrink-0">{price > 0 ? '+' : '−'}{money(Math.abs(price))}</span>}
                        </button>
                    );
                })}
            </div>
        </section>
    );
}

/** Whether this dish is safe for what was chosen, from the menu's own allergens. Never guesses. */
function AllergenNote({ item, avoid, tableAvoid }) {
    const info = allergenDisplay(item);
    const clash = allergyClash(item, avoid);
    const tableClash = allergyClash(item, tableAvoid);
    const box = 'rounded-2xl p-4 flex gap-3 text-base font-bold leading-snug';
    const has = (list) => `This has ${list.map((a) => ALLERGY_WORDS[a]).join(' and ')} in it.`;
    if (clash.length) return <p role="alert" className={cx(box, 'bg-red-700 text-white')}><TriangleAlert className="h-6 w-6 flex-shrink-0" aria-hidden="true" />{has(clash)} Do not give it to this guest.</p>;
    if (tableClash.length) return <p role="alert" className={cx(box, 'bg-red-700 text-white')}><TriangleAlert className="h-6 w-6 flex-shrink-0" aria-hidden="true" />{has(tableClash)} Someone at this table can&apos;t have that.</p>;
    if (info.state === STATE.NOT_PROVIDED) return <p className={cx(box, 'pos-tone-warning')}><TriangleAlert className="h-6 w-6 flex-shrink-0" aria-hidden="true" />Allergens for this item are not confirmed. Ask the kitchen before you answer a guest.</p>;
    return <p className={cx(box, 'bg-pos-ground')}><Info className="h-6 w-6 flex-shrink-0" aria-hidden="true" />{info.message}</p>;
}

/** "Choose Size" is the menu's heading; on a button it is "Choose size". */
const asAsked = (prompt) => prompt.replace(/^Choose [A-Z](?=[a-z])/, (m) => m.slice(0, -1) + m.slice(-1).toLowerCase());

/** One dish: its choices, what to tell the kitchen, how many. line: being changed, from the order. */
export default function WaiterItem({ item, line, tableTitle, tableAvoid, onDone, onClose }) {
    const { money } = useMoney();
    const [selection, setSelection] = useState(() => startSelection(item, { customizations: line?.selection?.picks, mealCustomizations: line?.selection?.mealPicks, isMeal: line?.selection?.isMeal }));
    const [notes, setNotes] = useState(line?.notes || []);
    const [typed, setTyped] = useState(line?.typed || '');
    const [typing, setTyping] = useState(!!line?.typed);
    const [allergy, setAllergy] = useState({ allergens: line?.allergy || [], other: line?.allergyOther || '' });
    const [askAllergy, setAskAllergy] = useState((line?.allergy || []).length > 0 || !!line?.allergyOther);
    const [quantity, setQuantity] = useState(line?.quantity || 1);
    const [showMissing, setShowMissing] = useState(false);
    const missingBox = useRef(null);
    const missing = firstMissing(item, selection);
    const quick = [...new Set([...quickNotes(item), ...notes])];

    const toggle = (entry, opt) => {
        const { selection: next, limit } = toggleChoice(selection, entry, opt);
        if (limit) { toast.info(`Only ${limit} can be chosen. Take one off first.`); return; }
        setSelection(next);
        setShowMissing(false);
    };
    const add = () => {
        if (missing) { setShowMissing(true); missingBox.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }); return; }
        const other = askAllergy ? allergy.other.trim() : '';
        onDone({
            item_id: item.id, name: item.name, price: selectionPrice(item, selection), selection, notes, typed: typing ? typed.trim() : '',
            allergy: askAllergy ? allergy.allergens : [], allergyOther: other, quantity, later: !!line?.later,
        });
    };

    return (
        <WaiterScreen plain title={item.name} sub={`For ${tableTitle}`} right={<SquareButton label="Close" icon={X} onClick={onClose} className="bg-pos-ground border-transparent" />}
            footer={(
                <div className="flex items-center gap-3">
                    <Stepper large bin={false} name={item.name} quantity={quantity} onChange={(n) => setQuantity(Math.max(1, Math.min(99, n)))} />
                    <MainButton onClick={add} className={cx('flex-1 px-3 whitespace-normal leading-tight', missing && 'text-lg')}>
                        {missing ? asAsked(missingPrompt(missing)) : `${line ? 'Save' : 'Add'}, ${money(selectionPrice(item, selection) * quantity)}`}
                    </MainButton>
                </div>
            )}>
            <div className="mx-auto max-w-xl pt-5 space-y-7">
                {visibleGroups(item, selection.isMeal).map((entry) => {
                    const lacking = missing && entry.group === missing.group && entry.meal === missing.meal;
                    return <Choices key={`${entry.meal ? 'm:' : ''}${entry.group.name}`} entry={entry} chosen={chosenLabels(selection, entry)} onToggle={(opt) => toggle(entry, opt)} missing={lacking && showMissing} boxRef={lacking ? missingBox : undefined} />;
                })}
                <section>
                    <h2 className="text-xl font-extrabold leading-tight">Anything to tell the kitchen?</h2>
                    <div className="mt-3 flex flex-wrap gap-2">
                        {quick.map((n) => <Chip key={n} on={notes.includes(n)} onClick={() => setNotes(notes.includes(n) ? notes.filter((x) => x !== n) : [...notes, n])}>{n}</Chip>)}
                        <Chip danger on={askAllergy} onClick={() => setAskAllergy(!askAllergy)}>Allergy</Chip>
                        <Chip on={typing} onClick={() => setTyping(!typing)}>Type a note</Chip>
                    </div>
                    {askAllergy && (
                        <div className="mt-4 rounded-2xl border-2 border-red-700 p-4">
                            <h3 className="mb-3 text-lg font-extrabold">What can&apos;t they have?</h3>
                            <AllergyPicker value={allergy} onChange={setAllergy} />
                        </div>
                    )}
                    {typing && (
                        <textarea value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus={!line} rows={2} maxLength={140} placeholder="For example: well done" aria-label="Note for the kitchen"
                            className="mt-4 w-full rounded-2xl border-2 border-pos-line bg-pos-surface p-4 text-lg font-semibold text-pos-text placeholder:text-pos-muted focus:outline-none focus:border-accent-500" />
                    )}
                </section>
                <AllergenNote item={item} avoid={askAllergy ? allergy.allergens : []} tableAvoid={tableAvoid} />
            </div>
        </WaiterScreen>
    );
}
