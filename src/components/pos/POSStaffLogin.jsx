import React, { useState } from 'react';
import { UtensilsCrossed, Delete } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { cacheStaffPin, getCachedStaffPin } from './POSOfflineDB';
import { clearStaffSession, saveStaffSession } from '@/lib/posStaffSession';
import { usePosV2 } from '@/lib/PosDesignContext';
import { isNetworkError, isServerFault } from '@/lib/networkStatus';
import { staffErrorMessage } from '@/lib/function-errors';
import { withTimeout } from '@/lib/tillOffline';

/**
 * The server checks the PIN. On a connection that is up but going nowhere the
 * request hung for minutes with the keypad locked; after 15 seconds it counts as
 * offline and the PIN is checked on this till.
 */
const askServer = (payload) => withTimeout(base44.functions.invoke('posVerifyStaffPin', payload), 15000);

/** The server answered, and the answer was no. Only when it did not answer may the copy kept for outages decide. */
const saidNo = (e) => !isNetworkError(e) && !isServerFault(e);

async function computePinHash(staffId, pin, restaurantId) {
    const data = new TextEncoder().encode(`${staffId}:${pin}:${restaurantId}`);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

const ROLES = {
    waiter:        { label: 'Waiter',        color: 'bg-blue-500' },
    cashier:       { label: 'Cashier',       color: 'bg-green-500' },
    kitchen_staff: { label: 'Kitchen Staff', color: 'bg-accent-500' },
    manager:       { label: 'Manager',       color: 'bg-purple-500' },
};

function PinPad({ onDigit, onBackspace, onSubmit, pin, isDark }) {
    const v2 = usePosV2();
    const t = {
        btn:    v2 ? 'bg-pos-surface hover:bg-pos-raised border border-pos-line text-pos-text shadow-sm' : isDark ? 'bg-white/5 hover:bg-white/10 border border-white/[0.08] text-white' : 'bg-gray-100 hover:bg-gray-200 border border-gray-200 text-gray-900',
        submit: 'bg-accent-500 hover:bg-accent-600 text-white border border-accent-500',
        del:    isDark ? 'bg-white/5 hover:bg-red-500/20 border border-white/[0.08] text-gray-400 hover:text-red-400' : 'bg-gray-100 hover:bg-red-50 border border-gray-200 text-gray-500 hover:text-red-500',
    };
    const digits = ['1','2','3','4','5','6','7','8','9'];
    return (
        <div className={`space-y-2 w-full ${v2 ? 'max-w-[280px]' : 'max-w-[200px]'}`}>
            {/* PIN dots */}
            <div className="flex justify-center gap-3 mb-4">
                {[0,1,2,3].map(i => (
                    <div key={i} className={`w-4 h-4 rounded-full border-2 transition-all ${
                        i < pin.length
                            ? 'bg-accent-500 border-accent-500 scale-110'
                            : isDark ? 'border-gray-600' : 'border-gray-300'
                    }`} />
                ))}
            </div>
            {/* Grid */}
            <div className="grid grid-cols-3 gap-2">
                {digits.map(d => (
                    <button key={d} onClick={() => onDigit(d)} disabled={pin.length >= 4}
                        className={`${v2 ? 'h-16 text-2xl' : 'h-14 text-xl'} rounded-xl font-bold transition-all active:scale-95 ${t.btn}`}>
                        {d}
                    </button>
                ))}
                <button onClick={onBackspace}
                    className={`${v2 ? 'h-16' : 'h-14'} rounded-xl flex items-center justify-center transition-all active:scale-95 ${t.del}`} aria-label="Delete last digit">
                    <Delete className="h-5 w-5" />
                </button>
                <button onClick={() => onDigit('0')} disabled={pin.length >= 4}
                    className={`${v2 ? 'h-16 text-2xl' : 'h-14 text-xl'} rounded-xl font-bold transition-all active:scale-95 ${t.btn}`}>
                    0
                </button>
                <button onClick={onSubmit} disabled={pin.length < 4}
                    className={`${v2 ? 'h-16 text-xl' : 'h-14 text-base'} rounded-xl font-bold transition-all active:scale-95 disabled:opacity-30 ${t.submit}`}>
                    ✓
                </button>
            </div>
        </div>
    );
}

/**
 * Staff sign-in. Once a restaurant has staff, signing in is required: there is
 * no "continue as manager" any more - it skipped the PIN entirely and every
 * action after it ran with no permission check and no name on it. A forgotten
 * PIN is reset by a manager on the POS Staff screen; if no manager can sign
 * in, the owner adds one in Restaurant Dashboard → Staff (behind the restaurant
 * account's own login; a new member with no PIN can sign in), so nobody is
 * locked out.
 */
export default function POSStaffLogin({ staffList, restaurant, isDark, onLogin }) {
    /**
     * Login mode.
     *
     * 'number' (default) — staff type their number then their PIN. Nothing on
     *   screen identifies who works here until both are correct, and it scales
     *   past the dozen or so people a name grid can show.
     * 'list' — the original name grid. Kept for very small teams where picking a
     *   face is genuinely faster, and as a fallback if someone forgets a number.
     */
    const [mode, setMode] = useState('number');
    const v2 = usePosV2();
    const [staffNumber, setStaffNumber] = useState('');
    const [numberStep, setNumberStep] = useState('number');   // 'number' | 'pin'
    const [selected, setSelected] = useState(null);
    const [pin, setPin] = useState('');
    const [error, setError] = useState('');
    const [verifying, setVerifying] = useState(false);

    const activeStaff = staffList.filter(s => s.is_active);

    /**
     * Picking a name from the list. The server decides whether a PIN is
     * needed: the list used to log anyone straight in when the record's old
     * plaintext `pin` field was empty - and that field is cleared for everyone
     * once their PIN is moved to the secure hash, so after the migration the
     * list let anyone in as anyone, manager included, with no PIN at all.
     *
     * Staff with no PIN set at all are still let in (and the server records
     * it); everyone else gets the PIN pad.
     */
    const handleSelect = async (staff) => {
        setPin('');
        setError('');
        if (verifying) return;
        setVerifying(true);
        try {
            const result = await askServer({ staff_id: staff.id });
            const data = result?.data ?? result;
            if (data?.valid) {
                saveStaffSession(data.staff?.restaurant_id || staff.restaurant_id, data.session, data.session_expires, data.staff);
                onLogin(data.staff || staff);
                return;
            }
        } catch (err) {
            // "PIN required" (400), locked, or offline: the PIN pad handles all
            // three - online it verifies with the server, offline with the cache.
            // The one exception: offline, a staff member with no PIN at all has
            // nothing to type, so they are let in as before (nothing to verify).
            // has_pin comes from the server's staff list (restaurantData).
            if (isNetworkError(err) && staff.has_pin === false) {
                onLogin(staff);
                return;
            }
        } finally {
            setVerifying(false);
        }
        setSelected(staff);
    };

    const handleDigit = (d) => {
        if (pin.length < 4) {
            const next = pin + d;
            setPin(next);
            setError('');
            // Auto-submit when 4 digits entered
            if (next.length === 4) {
                setTimeout(() => verifyPin(next), 100);
            }
        }
    };

    const handleBackspace = () => {
        setPin(p => p.slice(0, -1));
        setError('');
    };

    /**
     * Verify by staff NUMBER.
     *
     * Deliberately does not look the number up in the local staff list first -
     * that list is fetched to the browser and doing so would confirm whether a
     * number exists before a PIN is entered. The server answers with a single
     * vague failure for both a wrong number and a wrong PIN.
     */
    const verifyByNumber = async (pinValue) => {
        setVerifying(true);
        setError('');
        try {
            const result = await askServer({
                staff_number: staffNumber,
                restaurant_id: restaurant?.id,
                pin: pinValue,
                terminal: typeof window !== 'undefined' ? window.location.search : undefined,
            });
            const data = result?.data ?? result;
            if (data?.valid) {
                if (data.pin_hash && data.staff) {
                    await cacheStaffPin(data.staff.id, data.staff.restaurant_id, data.pin_hash, data.staff);
                }
                saveStaffSession(data.staff?.restaurant_id || restaurant?.id, data.session, data.session_expires, data.staff);
                onLogin(data.staff);
            } else {
                setError(data?.error || 'Incorrect staff number or PIN');
                setPin('');
                if (data?.locked) { setNumberStep('number'); setStaffNumber(''); }
            }
        } catch (e) {
            // A wrong PIN arrives here too: a PIN that had been changed, or a locked-out
            // person, was then let in with the old one kept on this till.
            if (saidNo(e)) {
                setError(staffErrorMessage(e, 'Incorrect staff number or PIN'));
                setPin('');
                if (e?.data?.locked) { setNumberStep('number'); setStaffNumber(''); }
                return;
            }
            // Offline: fall back to the cached hash for this staff number. The
            // cache is keyed by staff id, so we resolve the number locally here -
            // acceptable offline, where the alternative is nobody can log in.
            try {
                const match = (staffList || []).find(
                    st => String(st.staff_number || '').trim() === staffNumber.trim() && st.is_active !== false,
                );
                if (!match) { setError('Incorrect staff number or PIN'); setPin(''); return; }
                const cached = await getCachedStaffPin(match.id);
                if (!cached) {
                    setError('Offline — this staff member must log in online once on this terminal first.');
                    setPin('');
                    return;
                }
                const entered = await computePinHash(match.id, pinValue, match.restaurant_id);
                if (entered === cached.pin_hash) {
                    clearStaffSession(match.restaurant_id);   // never someone else's
                    onLogin(cached.staff_info, { offlinePin: pinValue });
                } else {
                    setError('Incorrect staff number or PIN');
                    setPin('');
                }
            } catch {
                setError('Could not verify — try again');
                setPin('');
            }
        } finally {
            setVerifying(false);
        }
    };

    const verifyPin = async (p = pin) => {
        if (!selected || verifying) return;
        setVerifying(true);
        setError('');

        // Offline fallback: verify against cached PIN hash
        if (!navigator.onLine) {
            try {
                const cached = await getCachedStaffPin(selected.id);
                if (!cached) {
                    setError('Offline — must log in online at least once on this terminal.');
                    setPin('');
                    return;
                }
                const enteredHash = await computePinHash(selected.id, p, selected.restaurant_id);
                if (enteredHash === cached.pin_hash) {
                    clearStaffSession(selected.restaurant_id);
                    onLogin(cached.staff_info, { offlinePin: p });
                } else {
                    setError('Incorrect PIN. Try again.');
                    setPin('');
                }
            } catch (e) {
                setError('Offline PIN verification failed.');
                setPin('');
            } finally {
                setVerifying(false);
            }
            return;
        }

        try {
            const result = await askServer({
                staff_id: selected.id,
                pin: p,
            });
            if (result?.data?.valid) {
                // Cache PIN hash for offline login on this terminal
                if (result.data.pin_hash) {
                    await cacheStaffPin(selected.id, selected.restaurant_id, result.data.pin_hash, result.data.staff);
                }
                // Keep the signed session so privileged actions can prove who is
                // acting without re-prompting for a PIN every time.
                saveStaffSession(
                    result.data.staff?.restaurant_id || selected.restaurant_id,
                    result.data.session,
                    result.data.session_expires,
                    result.data.staff,
                );
                onLogin(result.data.staff);
            } else {
                setError(result?.data?.error || 'Incorrect PIN. Try again.');
                setPin('');
            }
        } catch (e) {
            if (saidNo(e)) { setError(staffErrorMessage(e, 'Incorrect PIN. Try again.')); setPin(''); return; }
            // Network failure mid-request — try offline cache as fallback
            try {
                const cached = await getCachedStaffPin(selected.id);
                if (cached) {
                    const enteredHash = await computePinHash(selected.id, p, selected.restaurant_id);
                    if (enteredHash === cached.pin_hash) {
                        clearStaffSession(selected.restaurant_id);
                        onLogin(cached.staff_info, { offlinePin: p });
                        return;
                    }
                }
            } catch (_) { /* fall through to error */ }
            setError('Verification failed. Please try again.');
            setPin('');
        } finally {
            setVerifying(false);
        }
    };

    // New POS design: the till's tokens, the keypad on a card with 72px keys,
    // and the secondary choices as real buttons rather than 13px links.
    const tV2 = {
        bg: 'bg-pos-ground', card: 'bg-pos-surface border-pos-line', text: 'text-pos-text', sub: 'text-pos-muted',
        staffCard: 'bg-pos-surface border-pos-line hover:border-accent-500/60 text-pos-text shadow-sm',
        staffCardSelected: 'border-accent-500 bg-accent-500/10',
        skip: 'h-12 px-4 rounded-xl border border-pos-line bg-pos-surface hover:bg-pos-raised text-pos-text !text-sm font-bold !no-underline',
        key: 'bg-pos-surface hover:bg-pos-raised active:bg-pos-line border border-pos-line text-pos-text shadow-sm',
    };
    const t = v2 ? tV2 : {
        bg:      isDark ? 'bg-[#0c0e16]' : 'bg-gray-50',
        card:    isDark ? 'bg-[#151720] border-white/[0.08]' : 'bg-white border-gray-200',
        text:    isDark ? 'text-white' : 'text-gray-900',
        sub:     isDark ? 'text-gray-400' : 'text-gray-500',
        staffCard: isDark
            ? 'bg-[#1a1d27] border-white/[0.06] hover:border-accent-500/50 text-white'
            : 'bg-white border-gray-200 hover:border-accent-400 text-gray-900',
        staffCardSelected: 'border-accent-500 bg-accent-500/10',
        skip:    isDark ? 'text-gray-600 hover:text-gray-400' : 'text-gray-400 hover:text-gray-600',
        // Keypad keys for the staff-number login. Large and high-contrast: this
        // is tapped dozens of times a shift, often in a hurry.
        key:     isDark
            ? 'bg-white/5 hover:bg-white/10 active:bg-white/20 border border-white/10 text-white'
            : 'bg-gray-50 hover:bg-gray-100 active:bg-gray-200 border border-gray-200 text-gray-900',
    };

    return (
        <div className={`min-h-screen ${t.bg} flex flex-col items-center justify-center p-6`}>
            {/* Header */}
            <div className="text-center mb-8">
                {restaurant?.logo_url ? (
                    <img src={restaurant.logo_url} alt={restaurant.name} className="w-16 h-16 rounded-2xl object-cover mx-auto mb-3" />
                ) : (
                    <div className="w-16 h-16 bg-accent-500 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-lg shadow-accent-500/30">
                        <UtensilsCrossed className="h-8 w-8 text-white" />
                    </div>
                )}
                <h1 className={`${t.text} ${v2 ? 'text-3xl font-extrabold tracking-tight' : 'text-2xl font-bold'}`}>{restaurant?.name || 'POS'}</h1>
                <p className={`${t.sub} ${v2 ? 'text-base font-semibold' : 'text-sm'} mt-1`}>
                    {selected ? `Enter PIN for ${selected.full_name}` : 'Who\'s working today?'}
                </p>
            </div>

            {mode === 'number' && !selected ? (
                /* ── Staff number + PIN ────────────────────────────────────────
                   Default because it reveals nothing before authentication and
                   works with any number of staff. */
                <div className={v2 ? 'w-full max-w-sm bg-pos-surface border border-pos-line rounded-2xl p-5 shadow-sm' : 'w-full max-w-xs'}>
                    <div className={`mb-4 h-16 rounded-2xl border flex items-center justify-center ${v2 ? 'bg-pos-ground border-pos-line' : isDark ? 'bg-black/30 border-white/10' : 'bg-gray-50 border-gray-200'}`}>
                        {numberStep === 'number' ? (
                            <span className={`${t.text} text-3xl font-mono font-bold tracking-widest`}>
                                {staffNumber || <span className={`${t.sub} text-base font-sans font-normal tracking-normal`}>Staff number</span>}
                            </span>
                        ) : (
                            <span className={`${t.text} text-3xl font-bold tracking-widest`}>
                                {'●'.repeat(pin.length) || <span className={`${t.sub} text-base font-normal tracking-normal`}>PIN</span>}
                            </span>
                        )}
                    </div>

                    {error && <p className={v2 ? 'pos-tone-danger rounded-xl px-3 py-2 text-sm font-bold text-center mb-3' : 'text-red-400 text-sm text-center mb-3'} role="alert">{error}</p>}

                    <div className="grid grid-cols-3 gap-2">
                        {[1,2,3,4,5,6,7,8,9].map(d => (
                            <button
                                key={d}
                                disabled={verifying}
                                onClick={() => {
                                    setError('');
                                    if (numberStep === 'number') {
                                        if (staffNumber.length < 6) setStaffNumber(staffNumber + d);
                                    } else {
                                        const next = pin + d;
                                        if (next.length <= 6) {
                                            setPin(next);
                                            // 4 digits is the common case - submit without an extra tap.
                                            if (next.length === 4) setTimeout(() => verifyByNumber(next), 80);
                                        }
                                    }
                                }}
                                className={`${v2 ? 'h-[72px] text-3xl' : 'h-16 text-2xl'} rounded-2xl font-bold ${t.key} disabled:opacity-40`}
                            >
                                {d}
                            </button>
                        ))}
                        <button
                            disabled={verifying}
                            onClick={() => {
                                setError('');
                                if (numberStep === 'number') setStaffNumber(staffNumber.slice(0, -1));
                                else if (pin.length > 0) setPin(pin.slice(0, -1));
                                else { setNumberStep('number'); }
                            }}
                            className={`${v2 ? 'h-[72px]' : 'h-16'} rounded-2xl flex items-center justify-center ${t.key} disabled:opacity-40`}
                            aria-label="Delete last digit"
                        >
                            <Delete className="h-6 w-6" />
                        </button>
                        <button
                            disabled={verifying}
                            onClick={() => {
                                setError('');
                                if (numberStep === 'number') { if (staffNumber.length < 6) setStaffNumber(staffNumber + '0'); }
                                else if (pin.length < 6) {
                                    setPin(pin + '0');
                                    if (pin.length === 3) setTimeout(() => verifyByNumber(pin + '0'), 80);
                                }
                            }}
                            className={`${v2 ? 'h-[72px] text-3xl' : 'h-16 text-2xl'} rounded-2xl font-bold ${t.key} disabled:opacity-40`}
                        >
                            0
                        </button>
                        <button
                            disabled={verifying || (numberStep === 'number' ? staffNumber.length < 3 : pin.length === 0)}
                            onClick={() => {
                                if (numberStep === 'number') {
                                    // Someone with no PIN was asked for one, and any four digits did.
                                    // Their number is all they have, so it is all they are asked for.
                                    const open = (staffList || []).find(s => String(s.staff_number || '').trim() === staffNumber && s.is_active !== false && s.has_pin === false);
                                    if (open) handleSelect(open);
                                    else { setNumberStep('pin'); setError(''); }
                                }
                                else verifyByNumber(pin);
                            }}
                            className={`${v2 ? 'h-[72px] text-xl font-extrabold' : 'h-16 text-base font-bold'} rounded-2xl bg-accent-500 hover:bg-accent-600 active:bg-accent-700 text-white disabled:opacity-40`}
                        >
                            {verifying ? '…' : numberStep === 'number' ? 'Next' : 'Enter'}
                        </button>
                    </div>

                    <div className={`flex items-center justify-center mt-5 ${v2 ? 'gap-2 flex-wrap' : 'gap-4'}`}>
                        <button
                            onClick={() => { setMode('list'); setError(''); setPin(''); setStaffNumber(''); setNumberStep('number'); }}
                            className={`text-xs underline ${t.skip}`}
                        >
                            Pick from a list instead
                        </button>
                    </div>
                    <p className={`${t.sub} text-xs text-center mt-3`}>
                        Forgotten your number or PIN? A manager can reset it on the POS Staff screen. The owner can add a manager in Restaurant Dashboard → Staff.
                    </p>
                </div>
            ) : !selected ? (
                /* Staff picker */
                <div className="w-full max-w-2xl">
                    {activeStaff.length === 0 ? (
                        <div className="text-center py-12">
                            <p className={`${t.sub} text-sm`}>No active staff members found. A manager can add staff in Restaurant Dashboard → Staff.</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                            {activeStaff.map(s => {
                                const roleInfo = ROLES[s.role] || { label: s.role, color: 'bg-gray-500' };
                                const initials = s.full_name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
                                return (
                                    <button key={s.id} onClick={() => handleSelect(s)}
                                        className={`${t.staffCard} border rounded-2xl p-4 flex flex-col items-center gap-3 transition-all active:scale-95`}>
                                        <div className={`w-14 h-14 ${roleInfo.color} rounded-2xl flex items-center justify-center text-white text-xl font-bold shadow-lg`}>
                                            {initials}
                                        </div>
                                        <div className="text-center">
                                            <p className={`${v2 ? 'font-extrabold text-base' : 'font-semibold text-sm'} leading-tight`}>{s.full_name.split(' ')[0]}</p>
                                            {s.staff_number && (
                                                <p className={`${t.sub} text-[11px] font-mono mt-0.5`}>{s.staff_number}</p>
                                            )}
                                            <p className={`text-[11px] mt-1 ${t.sub}`}>{roleInfo.label}</p>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                    <div className="text-center mt-6">
                        <button onClick={() => { setMode('number'); setError(''); }} className={`text-xs underline ${t.skip}`}>
                            Use my staff number instead
                        </button>
                    </div>
                </div>
            ) : (
                /* PIN entry */
                <div className={`${t.card} border rounded-2xl p-6 flex flex-col items-center gap-4 w-full ${v2 ? 'max-w-sm shadow-sm' : 'max-w-xs'}`}>
                    {/* Selected staff avatar */}
                    <div className="flex flex-col items-center gap-2">
                        <div className={`w-16 h-16 ${ROLES[selected.role]?.color || 'bg-gray-500'} rounded-2xl flex items-center justify-center text-white text-2xl font-bold shadow-lg`}>
                            {selected.full_name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                        </div>
                        <p className={`${t.text} font-bold`}>{selected.full_name}</p>
                        {selected.staff_number && (
                            <p className={`${t.sub} text-xs font-mono`}>{selected.staff_number}</p>
                        )}
                    </div>

                    {/* Always the PIN pad. Staff with no PIN at all were already let
                        in by the server when their name was tapped (handleSelect);
                        anyone who reaches this screen needs one. The old "No PIN
                        set - tap to continue" button trusted the record's legacy
                        plaintext field, which is empty for everyone after the PIN
                        migration - one tap logged in as anyone. */}
                    <PinPad pin={pin} onDigit={handleDigit} onBackspace={handleBackspace} onSubmit={() => verifyPin()} isDark={isDark} />

                    {error && (
                        <p className="text-red-400 text-xs text-center font-medium">{error}</p>
                    )}

                    <button onClick={() => setSelected(null)} className={`text-xs ${t.skip} transition-colors`}>
                        ← Back
                    </button>
                </div>
            )}
        </div>
    );
}