import React, { useEffect, useState } from 'react';
import { BellRing, Clock, LogOut, Moon, Smartphone, Sun } from 'lucide-react';
import { buzz } from '@/lib/useReadyAlerts';
import { ROLE_LABELS } from '@/lib/posPermissions';
import { clockTime } from '@/lib/staffClock';
import { ActionRow, MainButton, TAP, WaiterSheet, cx } from './WaiterKit';

const KEEP_ON = 'waiter_keep_screen_on';
const wantsOn = () => { try { return localStorage.getItem(KEEP_ON) === '1'; } catch { return false; } };

/** Off unless the waiter asks: a lit phone in a pocket taps by itself. */
export function useScreenOn() {
    const [on, setOn] = useState(wantsOn);
    useEffect(() => {
        if (!on || !navigator.wakeLock) return undefined;
        let lock = null, stopped = false;
        const hold = async () => {
            if (document.visibilityState !== 'visible') return;
            try { lock = await navigator.wakeLock.request('screen'); if (stopped) lock.release(); } catch { /* low battery: the phone decides */ }
        };
        hold();
        document.addEventListener('visibilitychange', hold);
        return () => { stopped = true; document.removeEventListener('visibilitychange', hold); lock?.release?.().catch?.(() => {}); };
    }, [on]);
    const change = () => { try { localStorage.setItem(KEEP_ON, on ? '0' : '1'); } catch { /* for now only */ } setOn(!on); };
    return [on, change, !!globalThis.navigator?.wakeLock];
}

export const firstName = (staff) => String(staff?.full_name || 'Waiter').trim().split(/\s+/)[0];

export function AccountButton({ staff, onClick }) {
    return (
        <button type="button" onClick={onClick} aria-label={`${firstName(staff)}, your settings`} className={cx(TAP, 'h-12 pl-1.5 pr-4 flex-shrink-0 rounded-full border border-pos-line bg-pos-surface flex items-center gap-2 text-base font-extrabold')}>
            <span aria-hidden="true" className="h-9 w-9 rounded-full bg-accent-500 text-white flex items-center justify-center">{firstName(staff).charAt(0).toUpperCase()}</span>
            <span className="max-w-[110px] truncate">{firstName(staff)}</span>
        </button>
    );
}

export default function WaiterAccount({ open, onClose, staff, clock, dark, onDark, screenOn, notSent, onSignOut }) {
    const [asking, setAsking] = useState(false);
    const [keepOn, toggleKeepOn, canKeepOn] = screenOn;
    useEffect(() => { if (!open) setAsking(false); }, [open]);
    const since = clock.entry?.clock_in ? clockTime(clock.entry.clock_in) : '';
    return (
        <WaiterSheet open={open} title={staff?.full_name || 'Waiter'} hint={[ROLE_LABELS[staff?.role], since && `at work since ${since}`].filter(Boolean).join(', ')} onClose={onClose}
            footer={asking && (
                <>
                    <p role="alert" className="mb-3 rounded-2xl pos-tone-danger px-4 py-3 text-lg font-bold leading-snug">{notSent}</p>
                    <div className="flex gap-3"><MainButton className="flex-1 text-lg" onClick={() => setAsking(false)}>Stay</MainButton><button type="button" onClick={onSignOut} className={cx(TAP, 'flex-1 h-16 rounded-2xl border-2 border-pos-line text-lg font-extrabold')}>Sign out</button></div>
                </>
            )}>
            <div className="space-y-3">
                <ActionRow icon={BellRing} title="Try the buzz and the sound" hint="This is what happens when food is ready. If you hear nothing, turn the phone up." onClick={buzz} />
                {canKeepOn && <ActionRow icon={Smartphone} title={keepOn ? 'Screen stays on. Tap to stop' : 'Keep the screen on'} hint="A locked phone can’t tell you that food is ready." onClick={toggleKeepOn} />}
                <ActionRow icon={dark ? Sun : Moon} title={dark ? 'Light screen' : 'Dark screen'} onClick={onDark} />
                {clock.entry && <ActionRow icon={Clock} title="Clock out" hint="Ends your shift." onClick={() => clock.act('clock_out')} />}
                {staff && <ActionRow danger icon={LogOut} title="Sign out" hint="So someone else can use this phone." onClick={() => (notSent ? setAsking(true) : onSignOut())} />}
            </div>
        </WaiterSheet>
    );
}
