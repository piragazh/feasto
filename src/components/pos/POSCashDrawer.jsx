import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { toast } from 'sonner';
import { Wallet, ArrowDownCircle, ArrowUpCircle, Lock, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { countTotal } from '@/lib/pos-cash-logic';
import { getCashDenominations, getMoneyLimits } from '@/lib/region';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { useOfflineSyncState } from './POSOfflineSyncBanner';
import { usePosStaff } from '@/lib/PosStaffContext';
import { roleHasPermission } from '@/lib/posPermissions';
import { staffErrorMessage } from '@/lib/function-errors';
import ManagerOverrideDialog from './ManagerOverrideDialog';

/**
 * Cash drawer for one till.
 *
 * THE COUNT IS BLIND
 *   While the drawer is open this screen never has the expected figure - the
 *   server strips it from every response until the count is submitted. That is
 *   deliberate: if the person counting can see the target, a short drawer gets
 *   "counted" up to match, and the variance report measures how well staff hide
 *   shortfalls rather than whether there are any.
 *
 * COUNT BY DENOMINATION
 *   Offered because it is how cash is actually counted, and because it is
 *   summed in whole pence - adding seven 5p coins in floating point gives
 *   0.35000000000000003, which would report a phantom 1p variance.
 */

function DenominationCounter({ counts, onChange, t }) {
    const { prefix, country } = useMoney();
    // The restaurant's own notes and coins (UK: £50 … 1p, as before; Sri Lanka: Rs 5000 … Rs 1).
    return (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {getCashDenominations(country).map(d => {
                const label = d >= 1 ? `${prefix}${d}` : `${Math.round(d * 100)}p`;
                return (
                    <label key={d} className={`flex flex-col gap-1 p-2 rounded-xl border ${t.box}`}>
                        <span className={`${t.sub} text-[11px] font-semibold`}>{label}</span>
                        <input
                            type="number" inputMode="numeric" min="0" step="1"
                            value={counts[String(d)] ?? ''}
                            onChange={e => onChange({ ...counts, [String(d)]: e.target.value })}
                            aria-label={`Number of ${label}`}
                            className={`h-11 w-full rounded-xl px-2 text-base font-bold tabular-nums ${t.input}`}
                        />
                    </label>
                );
            })}
        </div>
    );
}

/** When the drawer was opened. A drawer left open for days says which day, not just a time. */
const openedLabel = (at) => {
    const d = new Date(at);
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
};

export default function POSCashDrawer({ restaurantId, terminal = 1, posTheme = 'dark' }) {
    const { money, prefix, country } = useMoney();
    const isDark = posTheme === 'dark';
    const v2 = usePosV2();
    const tClassic = {
        panel: isDark ? 'bg-[#151720] border-white/[0.06]' : 'bg-white border-gray-200',
        box:   isDark ? 'border-white/10 bg-black/20' : 'border-gray-200 bg-gray-50',
        input: isDark ? 'bg-[#0f1117] border border-white/10 text-white' : 'bg-white border border-gray-300 text-gray-900',
        text:  isDark ? 'text-white' : 'text-gray-900',
        sub:   isDark ? 'text-gray-400' : 'text-gray-500',
        btn:   isDark ? 'bg-white/5 hover:bg-white/10 text-gray-200 border border-white/10' : 'bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-200',
    };
    const t = v2 ? { ...tClassic, panel: 'bg-pos-surface border-pos-line', box: 'border-pos-line bg-pos-ground', input: 'border bg-pos-ground border-pos-line text-pos-text placeholder:text-pos-muted', text: 'text-pos-text', sub: 'text-pos-muted', btn: 'bg-pos-raised hover:bg-pos-line text-pos-text border border-pos-line font-bold' } : tClassic;
    const qc = useQueryClient();
    // Everything the cloud does not have yet, the sale of a second ago included.
    const { unsentCount } = useOfflineSyncState();
    const [busy, setBusy] = useState(false);
    const [counts, setCounts] = useState({});
    const [mode, setMode] = useState(null);         // null | 'paid_in' | 'paid_out' | 'close'
    const [amount, setAmount] = useState('');
    const [reason, setReason] = useState('');
    const [result, setResult] = useState(null);     // the closed session, revealed after count
    const [signOffNote, setSignOffNote] = useState('');
    const [askManager, setAskManager] = useState(false);
    const { activeStaffMember, restaurant } = usePosStaff();

    const call = async (action, extra = {}) => {
        const res = await base44.functions.invoke('posCashSession', {
            action, restaurant_id: restaurantId, terminal,
            staff_session: getStaffSessionToken(restaurantId),
            ...extra,
        });
        const data = res?.data ?? res;
        if (data?.error) throw new Error(data.error);
        return data;
    };

    const { data, isLoading, isError } = useQuery({
        queryKey: ['cash-session', restaurantId, terminal],
        queryFn: () => call('status'),
        enabled: !!restaurantId,
    });
    const session = data?.session || null;

    const run = async (fn) => {
        setBusy(true);
        try { await fn(); }
        // The server's own reason ("A different manager must..."), not "status code 403".
        catch (e) { toast.error(staffErrorMessage(e, 'That did not go through. Check the connection and try again.'), { duration: 8000 }); }
        finally { setBusy(false); }
    };

    const counted = countTotal(counts, getCashDenominations(country));
    const awaiting = data?.awaiting_sign_off || [];

    // A difference is signed off by a manager who did not do the count: whoever is
    // signed in if that is them, otherwise with their number and PIN on this screen.
    // It used to need them to sign in, which took the count off the screen.
    const ownCount = !!result?.closed_by_staff_id && result.closed_by_staff_id === activeStaffMember?.id;
    const canSignOff = !activeStaffMember || (roleHasPermission(restaurant?.role_permissions, activeStaffMember.role, 'eod.run') && !(result?.own ?? ownCount));
    const signOff = (override) => run(async () => {
        const d = await call('sign_off', { session_id: result.id, note: signOffNote, ...(override ? { override } : {}) });
        setResult(d.session);
        setSignOffNote('');
        toast.success('Difference signed off');
        qc.invalidateQueries({ queryKey: ['cash-session', restaurantId, terminal] });
    });

    // ── Revealed result after a count ────────────────────────────────────────
    if (result) {
        const v = Number(result.variance || 0);
        const tone = v === 0 ? 'text-green-400' : Math.abs(v) <= getMoneyLimits(country).cashSignOffTolerance ? 'text-amber-300' : 'text-red-400';
        return (
            <div className={`${t.panel} border rounded-2xl p-5 space-y-4`}>
                <h3 className={`${t.text} text-lg font-bold flex items-center gap-2`}>
                    <Lock className="h-5 w-5" /> Till {result.terminal || terminal} closed{result.closed_by_name ? `, counted by ${result.closed_by_name}` : ''}
                </h3>
                <div className="grid grid-cols-3 gap-3">
                    {[['Counted', result.counted_cash], ['Expected', result.expected_cash]].map(([l, n]) => (
                        <div key={l} className={`p-3 rounded-xl border ${t.box}`}>
                            <p className={`${t.sub} text-xs font-semibold uppercase`}>{l}</p>
                            <p className={`${t.text} text-2xl font-bold tabular-nums`}>{money(Number(n || 0))}</p>
                        </div>
                    ))}
                    <div className={`p-3 rounded-xl border ${t.box}`}>
                        <p className={`${t.sub} text-xs font-semibold uppercase`}>{v < 0 ? 'Short' : v > 0 ? 'Over' : 'Exact'}</p>
                        <p className={`${tone} text-2xl font-bold tabular-nums`}>{money(Math.abs(v))}</p>
                    </div>
                </div>
                {result.opening_float !== undefined && <p className={`${t.sub} text-xs`}>
                    Float {money(Number(result.opening_float || 0))} + cash taken, tips included {money(Number(result.cash_sales || 0))}
                    {result.cash_refunds > 0 && <> − cash refunds {money(Number(result.cash_refunds))}</>}
                    {' '}+ paid in {money(Number(result.paid_in || 0))} − paid out {money(Number(result.paid_out || 0))}
                </p>}
                {result.legacy_split_count > 0 && (
                    <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200 text-xs flex gap-2">
                        <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                        {result.legacy_split_count} split payment(s) from before cash amounts were recorded couldn&rsquo;t be
                        counted, so the expected figure is incomplete. Don&rsquo;t treat this variance as reliable on its own.
                    </div>
                )}
                {result.needs_sign_off ? (
                    <div className="space-y-2">
                        <p className="text-red-400 text-sm font-semibold">This difference needs a manager to sign it off.</p>
                        <textarea
                            value={signOffNote} onChange={e => setSignOffNote(e.target.value)}
                            placeholder={`What explains it? e.g. change given wrongly on a ${prefix}${getCashDenominations(country)[0]} note`}
                            className={`w-full min-h-[80px] rounded-xl p-3 text-sm ${t.input}`}
                        />
                        <button
                            disabled={busy || !signOffNote.trim()}
                            onClick={() => (canSignOff ? signOff() : setAskManager(true))}
                            className="h-12 w-full rounded-xl bg-accent-500 hover:bg-accent-600 text-white font-bold disabled:opacity-40">
                            {canSignOff ? 'Sign off' : 'Manager sign-off'}
                        </button>
                        <p className={`${t.sub} text-xs`}>
                            {canSignOff ? 'Your name goes on it.' : 'A manager enters their staff number and PIN here. It cannot be the person who did the count.'}
                            {' '}It can wait: managers see it on this screen until it is signed.
                        </p>
                        <ManagerOverrideDialog
                            open={askManager} onClose={() => setAskManager(false)} onAuthorized={(token) => signOff(token)}
                            permission="eod.run" permissionLabel="sign off a cash difference" restaurantId={restaurantId} actingStaff={activeStaffMember}
                            context={`Cash difference of ${money(Math.abs(v))} on till ${result.terminal || terminal}`} amount={v} terminal={String(result.terminal || terminal)} isDark={isDark}
                        />
                    </div>
                ) : result.signed_off_by_name ? (
                    <p className="text-green-400 text-sm flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4" /> Signed off by {result.signed_off_by_name}
                    </p>
                ) : null}
                <button onClick={() => { setResult(null); setCounts({}); setSignOffNote(''); qc.invalidateQueries({ queryKey: ['cash-session', restaurantId, terminal] }); }}
                    className={`h-12 w-full rounded-xl font-semibold ${t.btn}`}>
                    Done
                </button>
            </div>
        );
    }

    if (isLoading) {
        return <div className={`${t.panel} border rounded-2xl p-8 flex justify-center ${t.sub}`}><Loader2 className="h-5 w-5 animate-spin" /></div>;
    }
    if (isError) {
        return (
            <div className="p-4 rounded-2xl border border-red-500/30 bg-red-500/10 text-red-300 text-sm">
                Could not load the cash drawer for till {terminal}.
            </div>
        );
    }

    // Counts a manager still has to sign, whoever counted and on whichever till.
    const waiting = awaiting.length > 0 && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
            <p className="text-amber-500 text-sm font-bold flex items-center gap-2"><AlertTriangle className="h-4 w-4 flex-shrink-0" /> Waiting for a manager to sign off</p>
            {awaiting.map(c => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3">
                    <p className={`${t.text} text-sm font-semibold`}>
                        Till {c.terminal} was {money(Math.abs(Number(c.variance || 0)))} {Number(c.variance) < 0 ? 'short' : 'over'}
                        <span className={`${t.sub} font-normal`}> · counted by {c.closed_by_name || 'nobody signed in'}, {openedLabel(c.closed_at)}</span>
                    </p>
                    {c.own
                        ? <span className={`${t.sub} text-sm`}>Your count: another manager signs it</span>
                        : <button onClick={() => { setSignOffNote(''); setResult({ ...c, needs_sign_off: true }); }} className={`h-11 px-4 rounded-xl text-sm font-bold ${t.btn}`}>Sign off</button>}
                </div>
            ))}
        </div>
    );

    // ── No open session: open the till ───────────────────────────────────────
    if (!session) {
        return (
            <div className={`${t.panel} border rounded-2xl p-5 space-y-4`}>
                {waiting}
                <h3 className={`${t.text} text-lg font-bold flex items-center gap-2`}>
                    <Wallet className="h-5 w-5" /> Open till {terminal}
                </h3>
                <p className={`${t.sub} text-sm`}>Count the float into the drawer.</p>
                <DenominationCounter counts={counts} onChange={setCounts} t={t} />
                <div className="flex items-center justify-between">
                    <span className={`${t.sub} text-sm`}>Float</span>
                    <span className={`${t.text} text-3xl font-bold tabular-nums`}>{money(counted)}</span>
                </div>
                <button
                    disabled={busy}
                    onClick={() => run(async () => {
                        await call('open', { opening_float: counted });
                        setCounts({});
                        qc.invalidateQueries({ queryKey: ['cash-session', restaurantId, terminal] });
                        toast.success(`Till ${terminal} opened`);
                    })}
                    className="h-14 w-full rounded-xl bg-accent-500 hover:bg-accent-600 text-white font-bold text-base disabled:opacity-40">
                    Open till with {money(counted)}
                </button>
            </div>
        );
    }

    // ── Open session ─────────────────────────────────────────────────────────
    return (
        <div className={`${t.panel} border rounded-2xl p-5 space-y-4`}>
            {waiting}
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h3 className={`${t.text} text-lg font-bold flex items-center gap-2`}>
                        <Wallet className="h-5 w-5" /> Till {terminal} open
                    </h3>
                    <p className={`${t.sub} text-xs`}>
                        Since {openedLabel(session.opened_at)}
                        {session.opened_by_name ? ` by ${session.opened_by_name}` : ''} · float {money(Number(session.opening_float || 0))}
                    </p>
                </div>
            </div>

            {(session.movements || []).length > 0 && (
                <ul className="space-y-1.5">
                    {session.movements.map((m, i) => (
                        <li key={i} className={`flex justify-between text-sm p-2 rounded-xl border ${t.box}`}>
                            <span className={t.text}>
                                {m.type === 'paid_in' ? '↓ In' : '↑ Out'} · {m.reason}
                                <span className={`${t.sub} text-xs`}> · {m.staff_name}</span>
                            </span>
                            <span className={`${t.text} tabular-nums font-semibold`}>{money(Number(m.amount))}</span>
                        </li>
                    ))}
                </ul>
            )}

            {!mode && (
                <div className="grid grid-cols-3 gap-2">
                    <button onClick={() => setMode('paid_in')} className={`h-14 rounded-xl text-sm font-semibold flex flex-col items-center justify-center gap-0.5 ${t.btn}`}>
                        <ArrowDownCircle className="h-5 w-5" /> Paid in
                    </button>
                    <button onClick={() => setMode('paid_out')} className={`h-14 rounded-xl text-sm font-semibold flex flex-col items-center justify-center gap-0.5 ${t.btn}`}>
                        <ArrowUpCircle className="h-5 w-5" /> Paid out
                    </button>
                    <button onClick={() => setMode('close')} className="h-14 rounded-xl text-sm font-bold bg-accent-500 hover:bg-accent-600 text-white flex flex-col items-center justify-center gap-0.5">
                        <Lock className="h-5 w-5" /> Close till
                    </button>
                </div>
            )}

            {(mode === 'paid_in' || mode === 'paid_out') && (
                <div className="space-y-2">
                    <p className={`${t.text} font-semibold`}>{mode === 'paid_in' ? 'Cash added to the drawer' : 'Cash taken from the drawer'}</p>
                    <input type="number" inputMode="decimal" min="0" step="0.01" value={amount}
                        onChange={e => setAmount(e.target.value)} placeholder={`Amount ${prefix}`}
                        aria-label="Amount" className={`h-12 w-full rounded-xl px-3 text-lg font-bold ${t.input}`} />
                    <input value={reason} onChange={e => setReason(e.target.value)}
                        placeholder={mode === 'paid_in' ? 'e.g. change top-up from the safe' : 'e.g. cash tips paid to staff'}
                        aria-label="Reason" className={`h-12 w-full rounded-xl px-3 ${t.input}`} />
                    <p className={`${t.sub} text-[11px]`}>A reason is required &mdash; an unexplained movement is what a variance report looks for.</p>
                    <div className="grid grid-cols-2 gap-2">
                        <button onClick={() => { setMode(null); setAmount(''); setReason(''); }} className={`h-12 rounded-xl font-semibold ${t.btn}`}>Cancel</button>
                        <button disabled={busy || !(Number(amount) > 0) || !reason.trim()}
                            onClick={() => run(async () => {
                                await call('movement', { type: mode, amount: Number(amount), reason });
                                setMode(null); setAmount(''); setReason('');
                                qc.invalidateQueries({ queryKey: ['cash-session', restaurantId, terminal] });
                                toast.success('Recorded');
                            })}
                            className="h-12 rounded-xl font-bold bg-accent-500 hover:bg-accent-600 text-white disabled:opacity-40">
                            Record
                        </button>
                    </div>
                </div>
            )}

            {mode === 'close' && (
                <div className="space-y-3">
                    <p className={`${t.text} font-semibold`}>Count everything in the drawer</p>
                    <p className={`${t.sub} text-xs`}>
                        You won&rsquo;t see what&rsquo;s expected until you submit. Count what&rsquo;s actually there.
                    </p>
                    {unsentCount > 0 && (
                        <div role="status" className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-500 text-sm font-semibold flex gap-2">
                            <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                            {unsentCount} change{unsentCount !== 1 ? 's on this till have' : ' on this till has'} not synced yet. Let {unsentCount !== 1 ? 'them' : 'it'} sync first, or that cash will show as over.
                        </div>
                    )}
                    <DenominationCounter counts={counts} onChange={setCounts} t={t} />
                    <div className="flex items-center justify-between">
                        <span className={`${t.sub} text-sm`}>Counted</span>
                        <span className={`${t.text} text-3xl font-bold tabular-nums`}>{money(counted)}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <button onClick={() => { setMode(null); setCounts({}); }} className={`h-12 rounded-xl font-semibold ${t.btn}`}>Cancel</button>
                        <button disabled={busy}
                            onClick={() => run(async () => {
                                const d = await call('close', { counted_cash: counted, counted_denominations: counts });
                                setMode(null);
                                setResult(d.session);
                            })}
                            className="h-12 rounded-xl font-bold bg-accent-500 hover:bg-accent-600 text-white disabled:opacity-40">
                            Submit count
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
