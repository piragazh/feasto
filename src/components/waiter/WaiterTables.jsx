import React, { useState } from 'react';
import { Armchair, CalendarCheck, Clock, ConciergeBell, CookingPot, ReceiptText, RefreshCw, Sparkles, Utensils, WifiOff } from 'lucide-react';
import { PosEmpty } from '@/components/pos/POSUIKit';
import { percentText } from '@/lib/service-charge';
import { gather, isMine, minutesText } from '@/lib/waiter-logic';
import { Chip, TAP, WaiterScreen, cx } from './WaiterKit';

// A colour, a word and a picture for each: nobody has to know what a colour means.
const LOOK = {
    free: {}, closed: { tint: 'grey' },
    seated: { icon: Armchair }, cooking: { tint: 'blue', icon: CookingPot }, later: { tint: 'amber', icon: Clock }, ready: { tint: 'green', icon: ConciergeBell, strong: true },
    eating: { tint: 'grey', icon: Utensils }, bill: { tint: 'purple', icon: ReceiptText, strong: true }, clean: { tint: 'amber', icon: Sparkles }, booked: { tint: 'teal', icon: CalendarCheck },
    unsent: { tint: 'red', icon: WifiOff, strong: true },
};

/** small: three across, for a floor of more than twelve tables, so most are in sight without scrolling. */
function TableTile({ view, notSent, small, onOpen }) {
    const { tint, icon: Icon, strong } = LOOK[view.state];
    const short = view.name.length <= 3;
    return (
        <button type="button" onClick={onOpen} data-table-tile={view.name} data-state={view.state}
            aria-label={`${view.title}. ${view.word}. ${[view.detail, view.servicePercent > 0 && `${percentText(view.servicePercent)} service charge`, notSent && `${notSent} not sent yet`].filter(Boolean).join('. ')}`}
            className={cx(TAP, small ? 'min-h-[128px] p-3' : 'min-h-[150px] p-4', 'min-w-0 rounded-2xl border-2 flex flex-col text-left', tint ? `pos-tint-${tint} pos-tile-tint` : 'bg-pos-surface', !strong && 'border-pos-line')}
            style={strong ? { borderColor: 'rgb(var(--tile-ink))' } : undefined}>
            <span className="flex items-start justify-between gap-2">
                <span className={cx('font-extrabold leading-tight tracking-tight line-clamp-3', 'min-w-0 break-words', small ? (short ? 'text-3xl' : 'text-base') : short ? 'text-4xl' : 'text-2xl')}>{view.name}</span>
                {Icon && (short || !small) && <Icon className={cx(small ? 'h-6 w-6' : 'h-7 w-7', 'flex-shrink-0', tint && 'pos-tile-ink')} aria-hidden="true" />}
            </span>
            <span className="mt-auto pt-3">
                <span className={cx('block font-extrabold leading-tight', small ? 'text-base' : 'text-lg', tint && 'pos-tile-ink')}>{view.word}</span>
                {notSent
                    ? <span className="mt-1 inline-block rounded-xl px-2 py-1 text-sm font-extrabold bg-red-700 text-white">{notSent} not sent{small ? '' : ' yet'}</span>
                    : <span className={cx('block font-semibold leading-snug', small ? 'text-sm' : 'text-base')}>{view.detail || '\u00a0'}</span>}
                {view.servicePercent > 0 && <span className={cx('block font-bold leading-snug', small ? 'text-xs' : 'text-sm', tint ? 'pos-tile-ink' : 'text-pos-muted')}>+{percentText(view.servicePercent)} service</span>}
            </span>
        </button>
    );
}

/** Food waiting in the kitchen, above everything else. */
function ReadyStrip({ view, onServe, onOpen, busy }) {
    return (
        <div role="status" className="rounded-2xl bg-green-700 text-white p-3 pl-4 flex items-center gap-3">
            <button type="button" onClick={onOpen} className={cx(TAP, 'flex-1 min-w-0 min-h-[52px] flex items-center gap-3 text-left rounded-xl')}>
                <ConciergeBell className="h-7 w-7 flex-shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                    <span className="block text-lg font-extrabold leading-tight">{view.title}: food is ready</span>
                    <span className="block text-base font-semibold leading-snug truncate">{gather(view.ready).map((l) => `${l.quantity} ${l.name}`).join(', ')}</span>
                    <span className="block text-sm font-semibold">{view.readyMinutes > 0 ? `Waiting ${minutesText(view.readyMinutes)} in the kitchen` : 'Ready now'}</span>
                </span>
            </button>
            <button type="button" onClick={onServe} disabled={busy} className={cx(TAP, 'h-14 px-5 flex-shrink-0 rounded-xl bg-white text-green-800 text-lg font-extrabold disabled:opacity-60')} data-keep-white="">Served</button>
        </div>
    );
}

export default function WaiterTables({ restaurant, staff, floor, basketCount, account, notice, onOpen, onServe, serving }) {
    const [filter, setFilter] = useState('all');
    const mine = floor.parties.filter((v) => isMine(v, staff));
    const free = floor.parties.filter((v) => v.state === 'free');
    const many = floor.parties.length > 12;
    const shown = { all: floor.parties, mine, free }[filter];
    const ready = floor.parties.filter((v) => v.ready.length)
        .sort((a, b) => Number(isMine(b, staff)) - Number(isMine(a, staff)) || b.readyMinutes - a.readyMinutes);
    return (
        <WaiterScreen title="Tables" sub={restaurant.name} right={account}>
            <div className="space-y-4">
                {notice}
                {ready.map((v) => <ReadyStrip key={v.id} view={v} busy={serving === v.id} onOpen={() => onOpen(v)} onServe={() => onServe(v)} />)}
                {floor.parties.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto -mx-4 px-4 py-1" role="group" aria-label="Which tables">
                        {[['all', 'All', floor.parties.length], ...(staff ? [['mine', 'My tables', mine.length]] : []), ['free', 'Free', free.length]].map(([id, label, n]) => (
                            <Chip key={id} on={filter === id} onClick={() => setFilter(id)}>{label} {n}</Chip>
                        ))}
                    </div>
                )}
                {floor.failed && !floor.parties.length ? (
                    <PosEmpty icon={RefreshCw} title="The tables did not load" hint="Check the phone has internet, then try again."
                        action={<Chip onClick={() => floor.refresh()}>Try again</Chip>} />
                ) : floor.loading && !floor.parties.length ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3" aria-label="Loading the tables">{[1, 2, 3, 4].map((i) => <div key={i} className="min-h-[150px] rounded-2xl bg-pos-surface border-2 border-pos-line animate-pulse" />)}</div>
                ) : !floor.parties.length ? (
                    <PosEmpty icon={Armchair} title="No tables yet" hint="The owner adds them in Restaurant Settings, POS Configuration, Table Layout." />
                ) : !shown.length ? (
                    <PosEmpty icon={Armchair} title={filter === 'mine' ? 'You have no tables yet' : 'No free tables'} hint={filter === 'mine' ? 'A table becomes yours when you seat it or send its order.' : 'A table is free again when it has been paid and cleaned.'} />
                ) : (
                    <div className={cx('grid', many ? 'grid-cols-2 min-[360px]:grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2' : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3')}>
                        {shown.map((v) => <TableTile key={v.id} view={v} small={many} notSent={basketCount(v.id)} onOpen={() => onOpen(v)} />)}
                    </div>
                )}
            </div>
        </WaiterScreen>
    );
}
