import React, { useEffect, useMemo, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { Loader2, WifiOff } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { MoneyProvider } from '@/lib/MoneyContext';
import { PosDesignProvider } from '@/lib/PosDesignContext';
import { applyPaletteToDocument, DEFAULT_PALETTE } from '@/lib/posThemes';
import { PERMISSIONS, roleHasPermission } from '@/lib/posPermissions';
import { clearStaffSession, getStaffSessionToken } from '@/lib/posStaffSession';
import { syncMyAccessOnce } from '@/lib/staffAccess';
import { staffErrorMessage } from '@/lib/function-errors';
import { updateRecord, warmRestaurantData } from '@/lib/restaurantData';
import { warmPosBackend } from '@/lib/posWarmup';
import { playItemAdded, playItemRemoved, playSuccess, playError } from '@/lib/posSound';
import { SEATING_RESET, seatPatch } from '@/lib/pos-table-logic';
import { startSelection } from '@/lib/pos-item-options';
import {
    addToBasket, allergyFrom, allergyText, basketView, guestsText, menuByCategory, orderAllergy, orderItems, replaceLine, setLineQuantity,
} from '@/lib/waiter-logic';
import useStaffClock from '@/lib/useStaffClock';
import useRecheckPin from '@/lib/useRecheckPin';
import useReadyAlerts from '@/lib/useReadyAlerts';
import useWaiterBaskets from '@/lib/waiterBaskets';
import useWaiterFloor from '@/lib/useWaiterFloor';
import useWaiterNav from '@/lib/useWaiterNav';
import useWaiterStart from '@/lib/useWaiterStart';
import { forgetWaiter, recallWaiter, rememberWaiter } from '@/lib/waiterSignIn';
import { printForKitchen, sendWaiterOrder } from '@/lib/waiterSend';
import { getStuckTableOrders, resetTableOrderSyncAttempts } from '@/components/pos/POSOfflineDB';
import { triggerSync, useOfflineSyncState, useTillSync } from '@/components/pos/POSOfflineSyncBanner';
import POSStaffLogin from '@/components/pos/POSStaffLogin';
import WaiterAccount, { AccountButton, firstName, useScreenOn } from '@/components/waiter/WaiterAccount';
import WaiterDone from '@/components/waiter/WaiterDone';
import WaiterGuests from '@/components/waiter/WaiterGuests';
import WaiterItem from '@/components/waiter/WaiterItem';
import WaiterMenu from '@/components/waiter/WaiterMenu';
import WaiterReview from '@/components/waiter/WaiterReview';
import WaiterTable from '@/components/waiter/WaiterTable';
import WaiterTables from '@/components/waiter/WaiterTables';
import { MainButton, WaiterSheet } from '@/components/waiter/WaiterKit';

/**
 * Waiter app: orders at the table, on a phone. Opened at /WaiterApp?restaurantId=
 * (the QR code in POS Settings, Waiter phones).
 *
 * Made for someone on their first day: one question on each screen, words a guest
 * would use, and one main button at the bottom. It takes orders and brings food.
 * No payments, voids or discounts: a phone left on a table must not be able to
 * move money. Those stay at the till.
 *
 * The phone is signed in once with the restaurant's account; each waiter then
 * uses their own number and PIN, as at the till, and orders carry their name.
 */
const THEME = 'waiter_theme';
const readTheme = () => { try { return localStorage.getItem(THEME) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; } };
const UNDO_MS = 7000;

function Message({ icon: Icon, title, text, action, onAction, children }) {
    return (
        <div className="h-full flex flex-col items-center justify-center p-6 bg-pos-ground text-pos-text text-center">
            {Icon && <Icon className="h-14 w-14 mb-4 text-pos-muted" aria-hidden="true" />}
            <h1 className="text-3xl font-extrabold tracking-tight">{title}</h1>
            {text && <p className="mt-2 max-w-sm text-lg font-semibold text-pos-muted">{text}</p>}
            {children}
            {action && <div className="mt-6 w-full max-w-sm"><MainButton onClick={onAction}>{action}</MainButton></div>}
        </div>
    );
}

export default function WaiterApp() {
    // Keep this account's restaurant access list (used by the order access rule) up to date.
    useEffect(() => { syncMyAccessOnce(); }, []);
    const start = useWaiterStart();
    const { phase, restaurant } = start;
    const [theme, setTheme] = useState(readTheme);
    const flipTheme = () => { const next = theme === 'dark' ? 'light' : 'dark'; setTheme(next); try { localStorage.setItem(THEME, next); } catch { /* for now only */ } };

    // The till's new design, in the shop's colour, also for sheets drawn outside this page.
    useEffect(() => applyPaletteToDocument(restaurant?.pos_palette || DEFAULT_PALETTE), [restaurant?.pos_palette]);
    useEffect(() => {
        const html = document.documentElement;
        html.setAttribute('data-pos-v2', theme);
        html.setAttribute('data-waiter', '');
        html.classList.add('pos-active');
        return () => { html.removeAttribute('data-pos-v2'); html.removeAttribute('data-waiter'); html.classList.remove('pos-active'); };
    }, [theme]);
    useEffect(() => { document.title = restaurant?.name ? `${restaurant.name} waiter` : 'Waiter'; }, [restaurant?.name]);
    useEffect(() => { if (phase === 'signed-out') base44.auth.redirectToLogin(window.location.href); }, [phase]);

    let page;
    if (phase === 'ready') page = <SignedInPhone key={restaurant.id} restaurant={restaurant} staffList={start.staffList} theme={theme} onTheme={flipTheme} />;
    else if (phase === 'no-internet') page = <Message icon={WifiOff} title="No internet" text="This phone has not opened the waiter app before, so it needs the internet once. After that it can open without it." action="Try again" onAction={start.retry} />;
    else if (phase === 'no-access') page = <Message title="Wrong account" text="This phone is signed in with an account that does not belong to this restaurant. Sign in with the restaurant’s account." action="Sign in again" onAction={() => base44.auth.logout()} />;
    else if (phase === 'pos-off') page = <Message title="The till is switched off" text={`The waiter app is part of the till, and the till is not switched on for ${start.name}. Ask MealDrop to switch it on.`} action="Try again" onAction={start.retry} />;
    else if (phase === 'no-restaurant') page = <Message title="Which restaurant?" text="Open the waiter app with the QR code on the till: Settings, Waiter phones." action="Try again" onAction={start.retry} />;
    else if (phase === 'failed') page = <Message title="It did not open" text="Something went wrong on our side. Try again in a moment." action="Try again" onAction={start.retry} />;
    else if (phase === 'choose') page = <Message title="Which restaurant?"><div className="mt-6 w-full max-w-sm space-y-3">{start.choices.map((c) => <MainButton key={c.id} onClick={() => start.choose(c.id)}>{c.name}</MainButton>)}</div></Message>;
    else page = <div className="h-full flex items-center justify-center bg-pos-ground text-pos-muted" role="status" aria-label="Opening the waiter app"><Loader2 className="h-12 w-12 animate-spin" aria-hidden="true" /></div>;

    return (
        <MoneyProvider restaurant={restaurant}>
            <PosDesignProvider v2>
                <div data-pos-root data-pos-v2={theme} className="h-[100dvh] overflow-hidden bg-pos-ground text-pos-text">{page}</div>
                <Toaster position="top-center" richColors theme={theme} toastOptions={{ classNames: { title: 'text-base font-bold leading-snug', actionButton: 'text-base font-extrabold' } }} />
            </PosDesignProvider>
        </MoneyProvider>
    );
}

/** The restaurant is open on this phone: a waiter signs in, or carries on. */
function SignedInPhone({ restaurant, staffList, theme, onTheme }) {
    const restaurantId = restaurant.id;
    const needsSignIn = staffList.length > 0;
    const [staff, setStaff] = useState(() => recallWaiter(restaurantId, staffList));
    const { isOnline } = useOfflineSyncState();
    useTillSync(restaurantId);
    const clock = useStaffClock(restaurantId, staff);
    const mayOrder = (member) => roleHasPermission(restaurant.role_permissions, member?.role, PERMISSIONS.ORDER_CREATE);
    const startsShift = (member) => restaurant.pos_auto_clock_in !== false && mayOrder(member);
    const recheckPin = useRecheckPin({ restaurantId, staff, isOnline, onChecked: (member) => { rememberWaiter(restaurantId, member); if (startsShift(member)) clock.signIn(member, { hasPin: true }); } });

    const signIn = (member, { offlinePin } = {}) => {
        setStaff(member);
        rememberWaiter(restaurantId, member);
        if (offlinePin) recheckPin.remember(member, offlinePin);
        else if (startsShift(member)) clock.signIn(member, { hasPin: staffList.find((s) => s.id === member.id)?.has_pin !== false });
    };
    const signOut = () => {
        recheckPin.forget();
        forgetWaiter(restaurantId);
        clearStaffSession(restaurantId);
        setStaff(null);
    };

    if (needsSignIn && !staff) return <div className="h-full overflow-y-auto"><POSStaffLogin staffList={staffList} restaurant={restaurant} isDark={theme === 'dark'} onLogin={signIn} /></div>;
    if (needsSignIn && !mayOrder(staff)) {
        return <Message title={`Hello ${firstName(staff)}`} text="Your sign-in can’t take orders. Ask a manager to change your role, or let a waiter sign in." action="Sign out" onAction={signOut} />;
    }
    return <WaiterFloor restaurant={restaurant} staff={staff} clock={clock} theme={theme} onTheme={onTheme} onSignOut={signOut} />;
}

function WaiterFloor({ restaurant, staff, clock, theme, onTheme, onSignOut }) {
    const restaurantId = restaurant.id;
    const floor = useWaiterFloor({ restaurantId, restaurant, staff, on: true });
    const { parties, menuById } = floor;
    const { basketOf, change, clear, move, baskets } = useWaiterBaskets(restaurantId);
    const { screen, go, swap, back, restart } = useWaiterNav();
    const { isOnline, pendingCount, stuckCount, isSyncing } = useOfflineSyncState();
    const screenOn = useScreenOn();
    const [busy, setBusy] = useState('');
    const [problem, setProblem] = useState('');
    const [sending, setSending] = useState(null);      // the order on its way, still shown
    const [place, setPlace] = useState({ category: '', query: '' });
    const [done, setDone] = useState(null);
    useReadyAlerts(parties, staff, !floor.loading);

    // Awake before the first order, so it is not the slow one.
    useEffect(() => { warmRestaurantData(); }, []);
    useEffect(() => { if (screen.name === 'menu') warmPosBackend(); }, [screen.name]);
    // In use: the PIN is not asked for again (waiterSignIn).
    useEffect(() => { if (staff) rememberWaiter(restaurantId, staff); setProblem(''); }, [screen.name, staff, restaurantId]);

    const categories = useMemo(() => menuByCategory(restaurant, floor.menu), [restaurant, floor.menu]);
    // A table joined to another at the till becomes part of that one, with what was picked for it.
    const view = parties.find((v) => v.tables.some((t) => t.id === screen.tableId));
    const tableId = view?.id || screen.tableId;
    useEffect(() => {
        for (const v of parties) for (const t of v.tables.slice(1)) {
            const { lines, allergy: told } = basketOf(t.id);
            if (!lines.length && !told) continue;
            change(v.id, (b) => ({ lines: lines.reduce(addToBasket, b.lines), allergy: b.allergy || told }));
            clear(t.id);
        }
    }, [parties]); // eslint-disable-line react-hooks/exhaustive-deps
    const kept = basketOf(tableId);
    const basket = useMemo(() => basketView(kept.lines, menuById), [kept.lines, menuById]);
    // An allergy told on the first round still counts on the second.
    const allergy = kept.allergy || (view ? allergyFrom(orderAllergy(view.orders)) : { allergens: [], other: '' });
    const waiting = (id) => basketView(basketOf(id).lines, null).count;
    const unsentTables = parties.filter((v) => waiting(v.id) > 0).map((v) => v.title);
    const mayMove = !staff || roleHasPermission(restaurant.role_permissions, staff.role, PERMISSIONS.TABLE_MOVE);

    const at = (name, extra) => ({ name, tableId, ...extra });
    const sheet = (id) => go({ ...screen, sheet: id });
    const failed = (what) => (e) => { console.warn('[WAITER]', what, e?.message || e); playError(); toast.error(`${what} ${staffErrorMessage(e, 'Check the internet, then try again.')}`, { duration: 9000 }); };
    const changeParty = (v, patch) => Promise.all(v.tables.map((t) => floor.changeTable(t.id, patch)));

    // ── Tables ───────────────────────────────────────────────────────────────
    const cleaned = async (v) => {
        const before = v.tables.map((t) => t.status);
        toast.success(`${v.title} is free`, { duration: UNDO_MS, action: { label: 'Undo', onClick: () => v.tables.forEach((t, i) => floor.changeTable(t.id, { status: before[i] }).catch(failed('Not changed back.'))) } });
        clear(v.id);
        await changeParty(v, { status: 'available', current_order_id: null, assigned_server: '', ...SEATING_RESET }).catch(failed(`${v.title} was not changed.`));
    };
    const open = (v) => {
        if (v.state === 'closed') { toast.info(`${v.title} is not in use. The till can open it again.`); return; }
        if (v.state === 'clean') { cleaned(v); return; }
        if (v.state === 'booked') { go({ name: 'tables', tableId: v.id, sheet: 'booked' }); return; }
        go({ name: v.state === 'free' && !waiting(v.id) ? 'guests' : 'table', tableId: v.id });
    };
    const seat = (v, guests) => {
        const patch = { ...seatPatch({ partySize: guests || 1 }), party_size: guests, guest_name: v.table.guest_name || '', bill_requested_at: null, ...(staff?.full_name ? { assigned_server: staff.full_name } : {}) };
        floor.changeTable(v.id, patch).catch((e) => console.warn('[WAITER] not seated:', e?.message || e));   // sending the order marks it too
        clear(v.id);
        setPlace({ category: '', query: '' });
        restart({ name: 'menu', tableId: v.id });
    };
    const changeGuests = (v, guests) => { floor.changeTable(v.id, { party_size: guests }).catch(failed('The number of guests was not saved.')); back(); };

    const serve = async (v, all = false) => {
        const orders = v.orders.filter((o) => (all ? v.cooking : v.ready).some((l) => l.order.id === o.id));
        const what = all ? 'serve-all' : 'serve';
        setBusy(screen.name === 'tables' ? v.id : what);
        try {
            const undo = await floor.serve(orders, { all });
            playSuccess();
            toast.success(`${v.title}: served`, { duration: UNDO_MS, action: { label: 'Undo', onClick: () => undo().catch(failed('Not changed back.')) } });
        } catch (e) { failed('Not saved.')(e); } finally { setBusy(''); }
    };
    const startCooking = async (v, group) => {
        setBusy(`start:${group.course}`);
        const orders = [...new Set(group.lines.map((l) => l.order))];
        try {
            for (const order of orders) {
                const res = await base44.functions.invoke('posCourseUpdate', { action: 'fire', order_id: order.id, course: group.course, staff_session: getStaffSessionToken(restaurantId) });
                const data = res?.data ?? res;
                if (data?.error) throw new Error(data.error);
                printForKitchen({ ...order, items: group.lines.filter((l) => l.order.id === order.id).map((l) => l.item) }, restaurant, menuById, { starting: true }).then((e) => { if (e) toast.error('The kitchen’s paper ticket did not print. Tell the kitchen.', { duration: 12000 }); });
            }
            await floor.refresh();
            playSuccess();
            toast.success('The kitchen has been told to start');
        } catch (e) {
            // Said plainly: a waiter must never think food was started when it was not.
            playError();
            toast.error(`The kitchen was NOT told. ${staffErrorMessage(e, 'There is no internet. Go and tell them.')}`, { duration: 15000 });
        } finally { setBusy(''); }
    };
    const askBill = (v) => {
        const asked = !v.billAskedAt;
        floor.changeTable(v.id, { bill_requested_at: asked ? new Date().toISOString() : null })
            .then(() => { if (asked && !navigator.onLine) toast.warning('There is no internet, so the till can’t see this yet. Tell them yourself.', { duration: 10000 }); })
            .catch(failed('The till was not told.'));
        if (!asked) changeParty({ ...v, tables: v.tables.filter((t) => t.id !== v.id && t.bill_requested_at) }, { bill_requested_at: null }).catch(() => {});
        if (asked && navigator.onLine) toast.success('The till can see that this table wants the bill');
    };
    const moveTo = async (v, to) => {
        setBusy('move');
        const { table } = v;
        try {
            for (const o of v.orders) await updateRecord('Order', o.id, { table_id: to.table.id, table_number: to.table.table_number });
            await floor.changeTable(to.id, {
                status: 'occupied', current_order_id: table.current_order_id || v.orders[0]?.id || null, seated_at: table.seated_at || new Date().toISOString(), party_size: table.party_size ?? null,
                guest_name: table.guest_name || '', assigned_server: table.assigned_server || staff?.full_name || '', bill_requested_at: table.bill_requested_at || null,
            });
            await floor.changeTable(v.id, { status: 'available', current_order_id: null, assigned_server: '', ...SEATING_RESET });
            move(v.id, to.id);
            await floor.refresh();
            toast.success(`${v.title} is now ${to.title}`);
            restart({ name: 'table', tableId: to.id });
        } catch (e) { failed('Not moved.')(e); await floor.refresh(); } finally { setBusy(''); }
    };
    const dirty = (v) => {
        clear(v.id);
        // Anything still open here was paid at the counter (an unpaid bill stops this): it is finished now.
        Promise.all(v.orders.map((o) => updateRecord('Order', o.id, { status: 'delivered' })))
            .then(() => changeParty(v, { status: 'needs_cleaning', current_order_id: null, merged_with: [], ...SEATING_RESET }))
            .then(() => floor.refresh()).catch(failed('Not changed.'));
        toast.success(`${v.title} is marked for cleaning`);
        restart();
    };
    const emptied = (v) => { cleaned(v); restart(); };

    // ── The order ────────────────────────────────────────────────────────────
    const withLines = (fn) => change(tableId, (b) => ({ lines: fn(b.lines) }));
    const plain = (item) => ({ item_id: item.id, name: item.name, selection: startSelection(item), notes: [], allergy: [], allergyOther: '', typed: '', quantity: 1, later: false });
    const addOne = (item) => { playItemAdded(); withLines((lines) => addToBasket(lines, plain(item))); };
    const takeOne = (item) => {
        playItemRemoved();
        // The plain one first; what was asked for specially goes last.
        withLines((lines) => { const mine = lines.filter((l) => l.item_id === item.id); const last = mine.find((l) => !l.notes.length && !l.typed && !l.allergy.length && !l.allergyOther && !l.later) || mine.at(-1); return last ? setLineQuantity(lines, last.key, last.quantity - 1) : lines; });
    };
    const itemDone = (line) => {
        playItemAdded();
        withLines((lines) => (screen.lineKey ? replaceLine(lines, screen.lineKey, line) : addToBasket(lines, line)));
        back();
    };
    const send = async () => {
        if (busy) return;
        setBusy('send'); setProblem(''); setSending(basket);
        const items = orderItems(kept.lines, menuById);
        const taken = kept;
        // Off this phone's order pad as it goes: the copy waiting to be sent is the
        // only one, so a refresh halfway can't leave the same food here to send again.
        clear(view.id);
        let sent;
        try { sent = await sendWaiterOrder({ restaurantId, restaurant, table: view.table, items, notes: allergyText(allergy.allergens, allergy.other), staff }); }
        catch (e) { sent = { result: 'refused', message: staffErrorMessage(e, 'The order was not sent. Try again.') }; }
        setBusy(''); setSending(null);
        if (sent.result === 'refused') {
            change(view.id, () => taken);
            playError();
            setProblem(`Not sent. ${sent.message}`);
            floor.refetchMenu();
            return;
        }
        playSuccess();
        setDone({ kind: sent.result, order: sent.order, title: view.title });
        restart({ name: 'done', tableId: view.id });
        floor.refresh();
        sent.marked?.then(() => floor.refresh());
        printForKitchen(sent.order, restaurant, menuById).then((e) => { if (e) setDone((d) => d && { ...d, printProblem: e }); });
    };
    const resend = async () => {
        for (const o of await getStuckTableOrders(restaurantId)) await resetTableOrderSyncAttempts(o.offline_id);
        triggerSync(restaurantId, { manual: true });
    };

    // It went by itself while the waiter was still reading that it had not.
    useEffect(() => {
        if (done?.kind !== 'saved') return;
        const there = floor.orders.find((o) => !o.kept_on_till && o.offline_id === done.order.offline_id);
        if (there) { setDone((d) => ({ ...d, kind: 'sent', order: there })); playSuccess(); }
    }, [floor.orders, done]);

    // ── What is on the screen ────────────────────────────────────────────────
    const notice = !isOnline ? (
        <p role="status" className="rounded-2xl pos-tone-warning px-4 py-3 text-base font-bold leading-snug flex gap-3"><WifiOff className="h-6 w-6 flex-shrink-0" aria-hidden="true" />No internet. You can still take orders: they stay on this phone and go by themselves. Tell the kitchen yourself.</p>
    ) : stuckCount > 0 ? (
        <div role="alert" className="rounded-2xl pos-tone-danger px-4 py-3 text-base font-bold leading-snug"><p>{stuckCount === 1 ? 'One saved order was' : `${stuckCount} saved orders were`} not accepted. Show this to a manager.</p><button type="button" onClick={resend} className="mt-2 h-12 px-4 rounded-xl bg-red-700 text-white font-extrabold">Try again</button></div>
    ) : isSyncing && pendingCount > 0 ? (
        <p role="status" className="rounded-2xl pos-tone-info px-4 py-3 text-base font-bold flex gap-3"><Loader2 className="h-6 w-6 flex-shrink-0 animate-spin" aria-hidden="true" />Sending what was saved on this phone</p>
    ) : null;

    const tablesScreen = (
        <>
            <WaiterTables restaurant={restaurant} staff={staff} floor={floor} basketCount={waiting} notice={notice} serving={busy}
                account={<AccountButton staff={staff} onClick={() => go({ name: 'tables', sheet: 'account' })} />} onOpen={open} onServe={(v) => serve(v)} />
            <WaiterAccount open={screen.sheet === 'account'} onClose={back} staff={staff} clock={clock} dark={theme === 'dark'} onDark={onTheme} screenOn={screenOn}
                notSent={Object.keys(baskets).length && unsentTables.length ? `Food for ${unsentTables.join(' and ')} has not been sent to the kitchen.` : ''} onSignOut={() => { restart(); onSignOut(); }} />
            <WaiterSheet open={screen.sheet === 'booked' && !!view} title={`${view?.title || ''} is booked`} hint={view?.table.guest_name ? `For ${view.table.guest_name}.` : 'For guests who are on their way.'} onClose={back}
                footer={<MainButton onClick={() => swap({ name: 'guests', tableId: screen.tableId })}>They are here. Sit them down</MainButton>} />
        </>
    );
    if (screen.name === 'tables') return tablesScreen;
    if (screen.name === 'done') {
        if (!done) return tablesScreen;      // after a refresh: the order has gone, and shows on its table
        return <WaiterDone {...done} onTables={() => restart()} onStay={() => swap({ name: 'table', tableId: screen.tableId })} />;
    }
    if (!view) return floor.loading ? tablesScreen : <Message title="This table has changed" text="It was joined to another table, or taken away at the till." action="Back to tables" onAction={() => restart()} />;

    const sub = guestsText(view.guests);
    if (screen.name === 'guests') return <WaiterGuests view={view} changing={screen.changing} onBack={back} onChoose={(n) => (screen.changing ? changeGuests(view, n) : seat(view, n))} />;
    if (screen.name === 'item') {
        const line = kept.lines.find((l) => l.key === screen.lineKey);
        const item = menuById?.get(screen.itemId);
        if (!item || (screen.lineKey && !line)) return <Message title="No longer on the menu" text="It was taken off a moment ago." action="Back" onAction={back} />;
        return <WaiterItem key={`${screen.itemId}:${screen.lineKey || ''}`} item={item} line={line} tableTitle={view.title} tableAvoid={allergy.allergens} onDone={itemDone} onClose={back} />;
    }
    if (screen.name === 'review' && (basket.count > 0 || sending)) {
        return (
            <WaiterReview view={view} sub={sub} basket={sending || basket} allergy={allergy} sheet={screen.sheet === 'allergy'} onSheet={() => sheet('allergy')} onCloseSheet={back}
                onAllergy={(value) => change(view.id, () => ({ allergy: value }))} onQuantity={(l, n) => { (n > l.quantity ? playItemAdded : playItemRemoved)(); withLines((lines) => setLineQuantity(lines, l.key, n)); }}
                onOpenLine={(l) => { if (l.item) go(at('item', { itemId: l.item_id, lineKey: l.key })); }} onLater={(l) => withLines((lines) => { const { key, quantity, ...rest } = lines.find((x) => x.key === l.key); return replaceLine(lines, key, { ...rest, quantity, later: !l.later }); })}
                onBack={back} onAddMore={() => (screen.from === 'menu' ? back() : swap(at('menu')))} onSend={send} sending={!!sending} problem={problem} />
        );
    }
    if (screen.name === 'menu' || screen.name === 'review') {
        return (
            <WaiterMenu view={view} sub={sub} restaurant={restaurant} categories={categories} basket={basket} place={place} setPlace={setPlace} sheet={screen.sheet === 'kinds'} onSheet={() => sheet('kinds')} onCloseSheet={back}
                onBack={back} onOpen={(item) => go(at('item', { itemId: item.id }))} onAdd={addOne} onLess={takeOne} onReview={() => go(at('review', { from: 'menu' }))}
                loading={floor.menuLoading} failed={floor.menuFailed} onRetry={floor.refetchMenu} />
        );
    }
    return (
        <WaiterTable view={view} notSent={waiting(view.id)} notice={notice} busy={busy} sheet={screen.sheet} may={{ move: mayMove }} tables={parties} onSheet={(id) => (screen.sheet ? swap({ ...screen, sheet: id }) : sheet(id))} onCloseSheet={back} onBack={back}
            onServe={() => serve(view)} onServeAll={() => serve(view, true)} onStart={(g) => startCooking(view, g)} onAddFood={() => { setPlace({ category: '', query: '' }); go(at('menu')); }} onReview={() => go(at('review'))}
            onBill={() => askBill(view)} onGuests={() => swap({ name: 'guests', tableId: view.id, changing: true })} onMove={(to) => moveTo(view, to)} onClean={() => dirty(view)} onEmpty={() => emptied(view)} />
    );
}
