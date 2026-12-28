import React, { useEffect, useState } from 'react';
import { BellRing, LogOut, MapPin, MapPinOff, Moon, Smartphone, Sun } from 'lucide-react';
import { buzz } from '@/lib/useReadyAlerts';
import { ActionRow, MainButton, TAP, WaiterSheet, cx } from '@/components/waiter/WaiterKit';

const LOCATION = {
    ok: [MapPin, 'Location is on', 'Customers can see you coming, only while you have their food.'],
    waiting: [MapPin, 'Finding where you are', 'This can take a minute indoors.'],
    blocked: [MapPinOff, 'Location is off', 'Allow it for this page in the phone’s settings, then open the app again.'],
    off: [MapPin, 'Location is not used now', 'Only while you are at work or have food to deliver.'],
};

export default function DriverAccount({ open, onClose, driver, location, dark, onDark, screenOn, warning, onSignOut }) {
    const [asking, setAsking] = useState(false);
    const [keepOn, toggleKeepOn, canKeepOn] = screenOn;
    useEffect(() => { if (!open) setAsking(false); }, [open]);
    const [Icon, title, hint] = LOCATION[location.state];
    return (
        <WaiterSheet open={open} title={driver.full_name || 'Driver'} hint={driver.total_deliveries ? `${driver.total_deliveries} deliveries so far` : ''} onClose={onClose}
            footer={asking && (
                <>
                    <p role="alert" className="mb-3 rounded-2xl pos-tone-danger px-4 py-3 text-lg font-bold leading-snug">{warning}</p>
                    <div className="flex gap-3"><MainButton className="flex-1 text-lg" onClick={() => setAsking(false)}>Stay</MainButton><button type="button" onClick={onSignOut} className={cx(TAP, 'flex-1 h-16 rounded-2xl border-2 border-pos-line text-lg font-extrabold')}>Sign out</button></div>
                </>
            )}>
            <div className="space-y-3">
                <div className="min-h-[68px] rounded-2xl border border-pos-line px-4 py-3 flex items-center gap-4">
                    <span className={cx('h-11 w-11 flex-shrink-0 rounded-xl flex items-center justify-center', location.state === 'ok' ? 'pos-tone-success' : location.state === 'blocked' ? 'pos-tone-danger' : 'bg-pos-ground')}><Icon className="h-6 w-6" aria-hidden="true" /></span>
                    <p className="min-w-0"><span className="block text-lg font-extrabold leading-tight">{title}</span><span className="block text-base font-semibold text-pos-muted leading-snug">{hint}</span></p>
                </div>
                <ActionRow icon={BellRing} title="Try the buzz and the sound" hint="This is what a new order sounds like. If you hear nothing, turn the phone up." onClick={buzz} />
                {canKeepOn && <ActionRow icon={Smartphone} title={keepOn ? 'Screen stays on. Tap to stop' : 'Keep the screen on'} hint="A locked phone can’t tell you about new orders, or show customers where you are." onClick={toggleKeepOn} />}
                <ActionRow icon={dark ? Sun : Moon} title={dark ? 'Light screen' : 'Dark screen'} onClick={onDark} />
                <ActionRow danger icon={LogOut} title="Sign out" onClick={() => (warning ? setAsking(true) : onSignOut())} />
            </div>
        </WaiterSheet>
    );
}
