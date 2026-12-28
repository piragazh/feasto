import { groupByCourse, minutesSinceFired } from '@/lib/pos-course-logic';
import { allergenDisplay, STATE as ALLERGEN_STATE } from '@/lib/allergen-logic';
import { itemModifiers, itemNote, mentionsAllergy, isHeldItem, actionLabel, ticketStart } from '@/lib/kds-board';
import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Flame, Clock, Bike, ShoppingBag, Utensils, CheckCircle2, ChevronDown, ChevronUp, AlertTriangle, CalendarClock, Pencil, Ban } from 'lucide-react';
import { tableLabel } from '@/lib/pos-table-logic';

const ORDER_TYPES = {
    delivery:   { icon: Bike,        label: 'Delivery',   color: 'bg-purple-500/20 text-purple-300 border-purple-500/30' },
    collection: { icon: ShoppingBag, label: 'Collection', color: 'bg-blue-500/20 text-blue-300 border-blue-500/30' },
    takeaway:   { icon: ShoppingBag, label: 'Takeaway',   color: 'bg-orange-500/20 text-orange-300 border-orange-500/30' },
    dine_in:    { icon: Utensils,    label: 'Dine In',    color: 'bg-teal-500/20 text-teal-300 border-teal-500/30' },
};

const PLATFORMS = {
    uber_eats: { label: 'Uber Eats', color: 'bg-emerald-500 text-black' },
    deliveroo: { label: 'Deliveroo', color: 'bg-cyan-400 text-black' },
    just_eat:  { label: 'Just Eat',  color: 'bg-orange-500 text-black' },
    justeat:   { label: 'Just Eat',  color: 'bg-orange-500 text-black' },
};

/** Where the order came from, as the kitchen would say it. */
function sourceBadge(order) {
    if (order.order_source === 'third_party') {
        return PLATFORMS[order.third_party_platform] || { label: 'Delivery app', color: 'bg-gray-200 text-black' };
    }
    if (order.ai_channel === 'phone') return { label: 'Phone', color: 'bg-indigo-500/30 text-indigo-200' };
    if (order.ai_channel === 'whatsapp') return { label: 'WhatsApp', color: 'bg-green-500/30 text-green-200' };
    if (order.order_source === 'kiosk') return { label: 'Kiosk', color: 'bg-pink-500/30 text-pink-200' };
    if (order.order_source === 'pos') return { label: 'Till', color: 'bg-gray-600/60 text-gray-200' };
    return { label: 'Online', color: 'bg-sky-500/30 text-sky-200' };
}

const TONES = {
    remove: 'text-red-300 font-bold',
    add: 'text-green-300 font-semibold',
    normal: 'text-gray-300',
};

const URGENCY = {
    fresh: { card: 'bg-gray-800 border-gray-700', timer: 'text-green-400', items: 'bg-gray-900/60' },
    warn:  { card: 'bg-gray-800 border-amber-500', timer: 'text-amber-300', items: 'bg-gray-900/60' },
    late:  { card: 'bg-red-950 border-red-500 shadow-lg shadow-red-500/20', timer: 'text-red-300', items: 'bg-red-900/40' },
};

const ACTION_COLORS = {
    new: 'bg-blue-600 hover:bg-blue-500 text-white',
    preparing: 'bg-green-600 hover:bg-green-500 text-white',
    ready: 'bg-gray-200 hover:bg-white text-gray-950',
};

function formatElapsed(mins) {
    if (mins < 1) return '0m';
    if (mins < 60) return `${mins}m`;
    return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export default function KDSOrderCard({
    order, stage, now, settings, menuById, showUnconfirmedAllergens,
    doneLines = {}, onToggleLine, onAction, busy, selected, updated, voided, onDismissVoid,
    stationProgress = null, otherStationLines = 0,
}) {
    const [expanded, setExpanded] = useState(true);
    const items = order?.items || [];
    const courseGroups = groupByCourse(items);
    // One course is worth a heading too when it is being held.
    const coursed = courseGroups.length > 1 || items.some(i => isHeldItem(order, i));
    const allHeld = coursed && items.every(i => isHeldItem(order, i));

    // Ready tickets time how long food has waited on the pass; the others how
    // long since the kitchen got the ticket (a pre-order or newly fired course
    // starts its own clock).
    const readyAt = Date.parse(order?.kitchen?.ready_at || '') || 0;
    const startMs = stage === 'ready' && readyAt ? readyAt : ticketStart(order, settings.scheduledLeadMins);
    const mins = Math.max(0, Math.floor((now - startMs) / 60000));
    const urgency = stage === 'ready' || voided ? URGENCY.fresh
        : mins >= settings.lateMins ? URGENCY.late
        : mins >= settings.warnMins ? URGENCY.warn
        : URGENCY.fresh;

    const type = ORDER_TYPES[order.order_type] || ORDER_TYPES.takeaway;
    const TypeIcon = type.icon;
    const source = sourceBadge(order);
    const orderNum = order.order_number || `#${String(order.id).slice(-6).toUpperCase()}`;
    const customer = order.order_type !== 'dine_in' && order.guest_name && order.guest_name !== 'null' ? order.guest_name : null;
    const notAccepted = order.status === 'pending' && ['online', 'third_party'].includes(order.order_source);
    const allergyNote = mentionsAllergy(order.notes);

    // Allergens from the menu. Declared allergens are facts and always shown;
    // the "not confirmed" list follows the restaurant's allergen-warning setting,
    // the same switch that controls the printed kitchen ticket.
    const unconfirmed = [];
    const allergensOf = (item) => {
        const m = menuById?.get(item?.menu_item_id);
        if (!m) return [];
        const d = allergenDisplay(m);
        if (d.state === ALLERGEN_STATE.NOT_PROVIDED) { unconfirmed.push(item.name); return []; }
        return d.labels;
    };

    // Courses that have gone out are one quiet line at the bottom, not cooked again.
    const served = items.filter(i => i.__served);
    const visibleItems = (coursed ? courseGroups.flatMap(g => g.items) : items).filter(i => !i.__served);
    const lineKey = (idx) => `${order.id}:${idx}`;

    return (
        <div className={`relative rounded-xl border-2 overflow-hidden transition-colors ${urgency.card} ${selected ? 'ring-4 ring-white/80' : ''}`}
            data-order-id={order.id}>
            {voided && (
                <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-2 font-extrabold text-lg uppercase tracking-wide">
                    <Ban className="h-5 w-5" /> Cancelled — stop
                </div>
            )}

            {/* Header */}
            <div className="px-4 pt-3 pb-2">
                <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        {urgency === URGENCY.late && <Flame className="h-5 w-5 text-red-400 shrink-0" />}
                        {stage === 'ready' && <CheckCircle2 className="h-5 w-5 text-green-400 shrink-0" />}
                        <span className={`text-white font-extrabold text-2xl tracking-wide ${voided ? 'line-through opacity-60' : ''}`}>{orderNum}</span>
                        {order.table_number && (
                            <span className="bg-teal-500/20 text-teal-200 border border-teal-500/40 rounded-xl px-2 py-0.5 text-base font-bold">
                                {tableLabel(order.table_number, true)}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                        <div className={`flex items-center gap-1 font-mono font-bold text-xl tabular-nums ${urgency.timer}`}
                            title={stage === 'ready' ? 'Waiting on the pass' : 'Time since the kitchen got it'}>
                            <Clock className="h-5 w-5" />
                            {formatElapsed(mins)}
                        </div>
                        <button
                            onClick={() => setExpanded(e => !e)} aria-label={expanded ? 'Hide items' : 'Show items'} aria-expanded={expanded}
                            className="pos-icon-btn text-gray-500 hover:text-gray-300 h-11 w-11 flex items-center justify-center"
                        >
                            {expanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                        </button>
                    </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap mt-1">
                    <span className={`rounded-xl px-2 py-0.5 text-xs font-bold ${source.color}`}>{source.label}</span>
                    <span className={`rounded-xl border px-2 py-0.5 text-xs font-semibold inline-flex items-center ${type.color}`}>
                        <TypeIcon className="h-3.5 w-3.5 mr-1" />{type.label}
                    </span>
                    {customer && <span className="text-gray-300 text-sm font-semibold truncate max-w-[12rem]">{customer}</span>}
                    {notAccepted && (
                        <span className="rounded-xl px-2 py-0.5 text-xs font-bold bg-amber-500 text-black" title="Not yet accepted on the till - starting it here accepts it">
                            Not accepted
                        </span>
                    )}
                    {order.is_scheduled && order.scheduled_for && (
                        <span className="rounded-xl px-2 py-0.5 text-xs font-bold bg-indigo-500/30 text-indigo-200 inline-flex items-center gap-1">
                            <CalendarClock className="h-3.5 w-3.5" /> For {hhmm(order.scheduled_for)}
                        </span>
                    )}
                    {updated && !voided && (
                        <span className="rounded-xl px-2 py-0.5 text-xs font-extrabold bg-yellow-400 text-black inline-flex items-center gap-1 animate-pulse">
                            <Pencil className="h-3.5 w-3.5" /> Changed
                        </span>
                    )}
                    {otherStationLines > 0 && (
                        <span className="rounded-xl px-2 py-0.5 text-xs font-semibold bg-gray-700 text-gray-300" title="Lines on this order made at other stations">
                            +{otherStationLines} at other stations
                        </span>
                    )}
                </div>
                {/* Expo: where each station is with its part of the ticket. */}
                {stationProgress && stationProgress.length > 1 && (
                    <div className="flex items-center gap-1.5 flex-wrap mt-1.5" aria-label="Station progress">
                        {stationProgress.map(st => (
                            <span key={st.id} className={`rounded-xl px-2 py-0.5 text-xs font-bold ${
                                st.stage === 'ready' || st.stage === 'bumped' ? 'bg-green-500/25 text-green-200'
                                : st.stage === 'preparing' ? 'bg-blue-500/25 text-blue-200' : 'bg-gray-700 text-gray-300'}`}>
                                {st.stage === 'ready' || st.stage === 'bumped' ? '✓ ' : st.stage === 'preparing' ? '… ' : ''}{st.name}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            {urgency === URGENCY.late && <div className="h-1 bg-red-500" />}

            {/* Allergy note goes ABOVE the items: it changes how they are made. */}
            {order.notes && allergyNote && (
                <div className="mx-3 mb-2 px-3 py-2 bg-red-600 rounded-xl text-white">
                    <p className="text-sm font-extrabold uppercase flex items-center gap-1"><AlertTriangle className="h-4 w-4" /> Allergy</p>
                    <p className="text-base font-semibold">{order.notes}</p>
                </div>
            )}

            {expanded && (
                <div className={`mx-3 mb-3 rounded-xl overflow-hidden ${urgency.items}`}>
                    {/* Courses. A HELD course is shown, clearly marked, rather than
                        hidden: the kitchen needs to know it exists and is coming,
                        and a waiter who thinks it was sent must be able to see
                        that it wasn't. Orders with no courses set behave exactly
                        as before - everything lands in one unlabelled group. */}
                    {coursed && courseGroups.filter(g => !g.items.every(i => i.__served)).map(group => (
                        <div key={group.course} className={`px-3 py-1.5 flex items-center justify-between border-b ${
                            group.fired ? 'bg-gray-800/60 border-gray-700/50' : 'bg-amber-900/40 border-amber-700/50'
                        }`}>
                            <span className="text-xs font-bold uppercase tracking-wide text-gray-300">
                                {group.label}
                                <span className="ml-2 font-normal text-gray-500">{group.items.length} item{group.items.length === 1 ? '' : 's'}</span>
                            </span>
                            {group.fired ? (
                                <span className="text-[11px] text-gray-400 tabular-nums">
                                    fired{minutesSinceFired(group) !== null ? ` ${minutesSinceFired(group)}m ago` : ''}
                                </span>
                            ) : (
                                <span className="text-[11px] font-bold text-amber-300">
                                    {group.partial ? 'PART-FIRED — DO NOT START' : 'HELD — DO NOT START'}
                                </span>
                            )}
                        </div>
                    ))}
                    {visibleItems.map((item, idx) => {
                        const realIdx = items.indexOf(item);
                        const done = !!doneLines[lineKey(realIdx)];
                        const held = isHeldItem(order, item);
                        const mods = itemModifiers(item);
                        const note = itemNote(item);
                        const allergens = allergensOf(item);
                        const qty = Number(item.quantity) || 1;
                        return (
                            <button type="button" key={realIdx}
                                onClick={() => onToggleLine?.(lineKey(realIdx))}
                                aria-pressed={done}
                                aria-label={`${qty} ${item.name}${done ? ', done' : ''}. Tap to ${done ? 'un-mark' : 'mark done'}.`}
                                className={`w-full text-left px-3 py-2.5 ${idx < visibleItems.length - 1 ? 'border-b border-gray-700/50' : ''} ${done ? 'opacity-40' : ''} ${held ? 'opacity-60' : ''}`}>
                                <div className="flex items-start gap-2">
                                    <span className={`font-extrabold text-xl leading-none mt-0.5 w-10 shrink-0 ${qty > 1 ? 'text-orange-300' : 'text-orange-400'}`}>
                                        {qty}×
                                    </span>
                                    <div className="flex-1 min-w-0">
                                        <p className={`text-white font-bold text-lg leading-snug ${done ? 'line-through' : ''}`}>
                                            {item.name}
                                            {/* Seat, so the pass knows who gets what. */}
                                            {Number(item.seat) > 0 && (
                                                <span className="ml-2 text-xs font-bold text-gray-400">seat {item.seat}</span>
                                            )}
                                            {/* A held line must never look ready to cook. */}
                                            {held && <span className="ml-2 text-[11px] font-bold text-amber-300 uppercase">held</span>}
                                        </p>
                                        {mods.length > 0 && (
                                            <div className="mt-0.5 space-y-0.5">
                                                {mods.map((m, i) => (
                                                    <p key={i} className={`text-sm leading-snug ${TONES[m.tone]}`}>
                                                        {m.tone === 'remove' ? '✕ ' : m.tone === 'add' ? '+ ' : '• '}
                                                        {m.label ? <span className="opacity-70">{m.label}: </span> : null}{m.text}
                                                    </p>
                                                ))}
                                            </div>
                                        )}
                                        {note && (
                                            <p className={`mt-1 text-sm font-semibold rounded-xl px-2 py-1 ${mentionsAllergy(note) ? 'bg-red-600 text-white' : 'bg-yellow-900/40 text-yellow-200'}`}>
                                                {mentionsAllergy(note) ? '⚠ ' : '📝 '}{note}
                                            </p>
                                        )}
                                        {allergens.length > 0 && (
                                            <div className="mt-1 flex flex-wrap gap-1">
                                                {allergens.map(a => (
                                                    <span key={a} className="text-[11px] font-bold uppercase rounded-full px-2 py-0.5 bg-red-500/20 text-red-200 border border-red-500/40">{a}</span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                    {done && <CheckCircle2 className="h-5 w-5 text-green-400 shrink-0 mt-0.5" />}
                                </div>
                            </button>
                        );
                    })}
                    {served.length > 0 && (
                        <p data-served="" className="px-3 py-2 border-t border-gray-700/50 text-sm font-semibold text-gray-400 flex items-start gap-1.5">
                            <CheckCircle2 className="h-4 w-4 text-green-400 shrink-0 mt-0.5" aria-hidden="true" />
                            <span>Already out: {served.map(i => `${Number(i.quantity) || 1}× ${i.name}`).join(', ')}</span>
                        </p>
                    )}
                </div>
            )}

            {/* Order notes that are not about allergies */}
            {order.notes && !allergyNote && expanded && (
                <div className="mx-3 mb-3 px-3 py-2 bg-yellow-900/30 border border-yellow-700/30 rounded-xl">
                    <p className="text-yellow-200 text-base font-semibold">📝 {order.notes}</p>
                </div>
            )}

            {expanded && showUnconfirmedAllergens && unconfirmed.length > 0 && (
                <p className="mx-3 mb-3 text-xs text-amber-300">
                    ⚠ Allergens not confirmed for: {[...new Set(unconfirmed)].join(', ')} — check before serving.
                </p>
            )}

            {/* Action */}
            <div className="px-3 pb-3">
                {voided ? (
                    <Button onClick={onDismissVoid}
                        className={`pos-action w-full font-bold text-base h-11 rounded-xl bg-red-600 hover:bg-red-500 text-white`}>
                        Seen — remove
                    </Button>
                ) : (
                    <Button
                        onClick={() => onAction?.(order)}
                        disabled={busy || (stage === 'new' && allHeld)}
                        title={stage === 'new' && allHeld ? 'Every course is held - nothing to start yet' : ''}
                        className={`pos-action w-full font-bold text-base h-11 rounded-xl ${ACTION_COLORS[stage]}`}
                    >
                        {busy ? '…' : stage === 'new' && allHeld ? 'Held — waiting to fire' : actionLabel(order, stage)}
                    </Button>
                )}
                {stage === 'ready' && readyAt > 0 && !voided && (
                    <p className="text-center text-green-400 text-sm font-semibold mt-1">✓ Ready since {hhmm(readyAt)}</p>
                )}
            </div>
        </div>
    );
}
