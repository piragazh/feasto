import React, { useEffect, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { Bike, CalendarCheck, Loader2, WifiOff } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { MoneyProvider } from '@/lib/MoneyContext';
import { PosDesignProvider } from '@/lib/PosDesignContext';
import { applyPaletteToDocument, DEFAULT_PALETTE } from '@/lib/posThemes';
import { playSuccess } from '@/lib/posSound';
import useDriverStart, { forgetDriver } from '@/lib/useDriverStart';
import useDriverWork from '@/lib/useDriverWork';
import useDriverLocation from '@/lib/useDriverLocation';
import useDriverNav from '@/lib/useDriverNav';
import { orderNumber } from '@/lib/driver-logic';
import { MainButton, TAP, cx } from '@/components/waiter/WaiterKit';
import { AccountButton, useScreenOn } from '@/components/waiter/WaiterAccount';
import DriverAccount from '@/components/driver/DriverAccount';
import DriverChat from '@/components/driver/DriverChat';
import { DeliverSheet, ProblemSheet } from '@/components/driver/DriverFinish';
import DriverOrders from '@/components/driver/DriverOrders';
import DriverStop from '@/components/driver/DriverStop';
import DriverToday from '@/components/driver/DriverToday';

/**
 * Driver app: take an order, collect it, deliver it. On the driver's own phone, at /DriverApp.
 *
 * Made like the waiter app, from the till's new design: one next step on each screen,
 * one big button at the bottom, plain words, readable outdoors and one-handed.
 * What a driver does is kept on the phone until the server has it (driverOutbox.js).
 */
const THEME = 'driver_theme';
const readTheme = () => {
    try { const kept = localStorage.getItem(THEME); if (kept) return kept === 'dark' ? 'dark' : 'light'; } catch { /* the phone decides */ }
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
};

function Message({ icon: Icon, title, text, action, onAction, other, onOther }) {
    return (
        <div className="h-full flex flex-col items-center justify-center p-6 bg-pos-ground text-pos-text text-center">
            {Icon && <Icon className="h-14 w-14 mb-4 text-pos-muted" aria-hidden="true" />}
            <h1 className="text-3xl font-extrabold tracking-tight">{title}</h1>
            <p className="mt-2 max-w-sm text-lg font-semibold text-pos-muted break-words">{text}</p>
            <div className="mt-6 w-full max-w-sm space-y-3">
                <MainButton onClick={onAction}>{action}</MainButton>
                {other && <button type="button" onClick={onOther} className={cx(TAP, 'w-full h-14 rounded-2xl border-2 border-pos-line text-lg font-extrabold')}>{other}</button>}
            </div>
        </div>
    );
}

const signIn = () => base44.auth.redirectToLogin(window.location.href);
const signOut = async () => { await forgetDriver(); base44.auth.logout(window.location.href); };

export default function DriverApp() {
    const start = useDriverStart();
    const { phase, shops } = start;
    const [theme, setTheme] = useState(readTheme);
    const flipTheme = () => { const next = theme === 'dark' ? 'light' : 'dark'; setTheme(next); try { localStorage.setItem(THEME, next); } catch { /* for now only */ } };

    const palette = shops?.length === 1 ? shops[0].pos_palette : null;
    useEffect(() => applyPaletteToDocument(palette || DEFAULT_PALETTE), [palette]);
    useEffect(() => {
        const html = document.documentElement;
        html.setAttribute('data-pos-v2', theme);
        html.setAttribute('data-waiter', '');            // messages sit over the title, as in the waiter app
        html.classList.add('pos-active');
        return () => { html.removeAttribute('data-pos-v2'); html.removeAttribute('data-waiter'); html.classList.remove('pos-active'); };
    }, [theme]);
    useEffect(() => { document.title = 'MealDrop driver'; }, []);

    let page;
    if (phase === 'ready') page = <OnThePhone start={start} dark={theme === 'dark'} onDark={flipTheme} />;
    else if (phase === 'signed-out') page = <Message icon={Bike} title="MealDrop driver" text="Sign in with the email address the restaurant added you with." action="Sign in" onAction={signIn} />;
    else if (phase === 'not-driver') page = <Message icon={Bike} title="Not a driver yet" text={`You are signed in as ${start.email}, and no restaurant has added that address as a driver. Ask them to add it, or sign in with another one.`} action="Try again" onAction={start.retry} other="Use another account" onOther={signOut} />;
    else if (phase === 'no-shop') page = <Message icon={Bike} title="No restaurant" text="You are not on any restaurant’s list of drivers at the moment. Ask them to add you again." action="Try again" onAction={start.retry} other="Use another account" onOther={signOut} />;
    else if (phase === 'no-internet') page = <Message icon={WifiOff} title="No internet" text="This phone has not opened the driver app before, so it needs the internet once. After that it can open without it." action="Try again" onAction={start.retry} />;
    else if (phase === 'failed') page = <Message title="It did not open" text="Something went wrong on our side. Try again in a moment." action="Try again" onAction={start.retry} />;
    else page = <div className="h-full flex items-center justify-center bg-pos-ground text-pos-muted" role="status" aria-label="Opening the driver app"><Loader2 className="h-12 w-12 animate-spin" aria-hidden="true" /></div>;

    return (
        <MoneyProvider country={shops?.[0]?.country}>
            <PosDesignProvider v2>
                <div data-pos-root data-pos-v2={theme} className="h-[100dvh] overflow-hidden bg-pos-ground text-pos-text">{page}</div>
                <Toaster position="top-center" richColors theme={theme} toastOptions={{ classNames: { title: 'text-base font-bold leading-snug', actionButton: 'text-base font-extrabold' } }} />
            </PosDesignProvider>
        </MoneyProvider>
    );
}

function Tabs({ value, onChange, count }) {
    const tab = (name, Icon, label, n) => (
        <button type="button" aria-current={value === name ? 'page' : undefined} onClick={() => onChange(name)} className={cx(TAP, 'flex-1 h-14 rounded-2xl flex items-center justify-center gap-2 text-base font-extrabold', value === name ? 'bg-pos-ground text-pos-text' : 'text-pos-muted')}>
            <Icon className="h-6 w-6" aria-hidden="true" />{label}
            {n > 0 && <span className="min-w-[24px] h-6 px-1.5 rounded-full bg-accent-500 text-white text-sm font-extrabold inline-flex items-center justify-center">{n}</span>}
        </button>
    );
    return <nav aria-label="Driver app" className="flex gap-2 pt-3 first:pt-0">{tab('orders', Bike, 'Orders', count)}{tab('today', CalendarCheck, 'Today', 0)}</nav>;
}

/** Signed in, and drives for at least one shop. */
function OnThePhone({ start, dark, onDark }) {
    const { shops } = start;
    const work = useDriverWork({ driver: start.driver, shops });
    const { driver, jobs, stops, atWork, shopOf, unsent } = work;
    const location = useDriverLocation({ on: atWork || jobs.length > 0, carrying: stops.length > 0 });
    const screenOn = useScreenOn();
    const { step, go, swap, back, home } = useDriverNav();
    const [chatWith, setChatWith] = useState('customer');

    const order = jobs.find((o) => o.id === step.id) || null;
    // The order left the list while its page was open (cancelled, given away): back to the orders.
    useEffect(() => { if (step.id && !order && !work.loading) home(); }, [step.id, order, work.loading, home]);
    const chat = (about, who) => { setChatWith(who); go({ ...step, id: about.id, sheet: 'chat' }); };

    const finish = (result) => {
        const next = stops.find((o) => o.id !== order.id);
        work.deliver(order, result);
        playSuccess();
        toast.success(next ? `${orderNumber(order)} done. Next: ${next.delivery_address}` : `${orderNumber(order)} done. That was the last one.`, { duration: 5000 });
        home();
    };
    const bringBack = (why) => { work.bringBack(order, why); toast(`Take ${orderNumber(order)} back to ${shopOf(order)?.name || 'the shop'}.`, { duration: 10000 }); home(); };

    const account = <AccountButton staff={driver} onClick={() => go({ ...step, sheet: 'account' })} />;
    const tabs = <Tabs value={step.name === 'today' ? 'today' : 'orders'} onChange={(name) => swap({ name })} count={stops.length || work.collecting.length || work.waiting.length} />;
    const warning = unsent.items.length ? `${unsent.items.length === 1 ? 'One thing you did has' : `${unsent.items.length} things you did have`} not reached the shop yet. Stay signed in until they have.`
        : jobs.length ? `You still have ${jobs.length} order${jobs.length === 1 ? '' : 's'}.` : '';

    let screen;
    if (step.name === 'stop' && order) {
        screen = <DriverStop order={order} n={stops.indexOf(order) + 1} total={stops.length} shop={shopOf(order)} manyShops={shops.length > 1} work={work} onBack={back}
            onDeliver={() => go({ ...step, sheet: 'deliver' })} onProblem={() => go({ ...step, sheet: 'problem' })} onChat={(who) => chat(order, who)} />;
    } else if (step.name === 'today') screen = <DriverToday work={work} account={account} tabs={tabs} />;
    else screen = <DriverOrders work={work} shops={shops} location={location} account={account} tabs={tabs} onOpenStop={(o) => go({ name: 'stop', id: o.id })} onChat={chat} />;

    return (
        <>
            {screen}
            <DeliverSheet open={step.sheet === 'deliver' && !!order} order={order} onClose={back} onDone={finish} />
            <ProblemSheet open={step.sheet === 'problem' && !!order} order={order} onClose={back} onDone={bringBack} />
            <DriverChat open={step.sheet === 'chat' && !!order} order={order} who={chatWith} driverId={driver.id} shopName={shopOf(order)?.name} onWho={setChatWith} onClose={back} onRead={work.readNotes} onSeen={work.sawMessages} />
            <DriverAccount open={step.sheet === 'account'} onClose={back} driver={driver} location={location} dark={dark} onDark={onDark} screenOn={screenOn} warning={warning} onSignOut={signOut} />
        </>
    );
}
