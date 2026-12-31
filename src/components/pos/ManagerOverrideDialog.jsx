import React, { useState, useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { ShieldCheck, X, Delete } from 'lucide-react';
import { usePosV2 } from '@/lib/PosDesignContext';
import { usePosStaff } from '@/lib/PosStaffContext';
import { staffErrorMessage } from '@/lib/function-errors';
import { askTill, rememberPin } from '@/lib/tillApproval';
import { useCloudCheck } from '@/lib/useCloudCheck';
import CloudCheckNote from './CloudCheckNote';
import { forgetStaffPin } from './POSOfflineDB';

/**
 * Manager override prompt.
 *
 * Shown when a staff member attempts something their role doesn't allow. Rather
 * than blocking, the POS asks someone with the permission to authorise. Both
 * identities are recorded server-side.
 *
 * Blocking outright would be worse than useless during service: staff work
 * around it by borrowing a manager's PIN, which destroys attribution completely.
 * This way the action still happens, and the audit trail stays honest.
 *
 * Keypad rather than a text field — this is used on a touch terminal, often in a
 * hurry, and a numeric pad is faster and less error-prone than a keyboard.
 *
 * onTill: what is approved ('discount') is decided on this till (src/lib/tillApproval.js):
 * the PIN is checked here, at once and with no internet. The cloud is told straight after,
 * and onDoubt(approver) is called if it does not accept that PIN any more. It is only
 * waited for when this till does not know the person, with a way on if no answer comes
 * (onLeft: they carried on without it).
 */
export default function ManagerOverrideDialog({
    open,
    onClose,
    onAuthorized,
    permission,
    permissionLabel,
    restaurantId,
    actingStaff,
    context,
    orderId,
    amount,
    terminal,
    isDark = true,
    onTill = null,
    onDoubt,
    onLeft,
}) {
    const { staffList, restaurant } = usePosStaff();
    const cloud = useCloudCheck();
    const [step, setStep] = useState('number');   // 'number' | 'pin'
    const [staffNumber, setStaffNumber] = useState('');
    const [pin, setPin] = useState('');
    const [error, setError] = useState('');
    const [checking, setChecking] = useState(false);
    const submittedRef = useRef(false);
    const v2 = usePosV2();

    useEffect(() => {
        if (open) {
            setStep('number');
            setStaffNumber('');
            setPin('');
            setError('');
            setChecking(false);
            submittedRef.current = false;
        }
    }, [open]);

    if (!open) return null;

    const value = step === 'number' ? staffNumber : pin;
    const setValue = step === 'number' ? setStaffNumber : setPin;

    const press = (digit) => {
        setError('');
        if (value.length >= 6) return;
        const next = value + digit;
        setValue(next);
        // Auto-submit at 4 digits on the PIN step - the common case, and it saves
        // a tap during service.
        if (step === 'pin' && next.length === 4) {
            setTimeout(() => submit(next), 80);
        }
    };

    const backspace = () => {
        setError('');
        // Nothing of the PIN left to delete: back to a staff number that was mistyped.
        if (step === 'pin' && !pin) setStep('number');
        else setValue(value.slice(0, -1));
    };

    const askCloud = (pinValue) => base44.functions.invoke('posAuthorizeAction', {
        restaurant_id: restaurantId,
        permission,
        staff_number: staffNumber,
        pin: pinValue,
        acting_staff_id: actingStaff?.id,
        acting_staff_name: actingStaff?.full_name,
        acting_staff_role: actingStaff?.role,
        context,
        order_id: orderId,
        amount,
        terminal,
    }).then((res) => res?.data ?? res);

    const tryAgain = (message, { otherPerson = false } = {}) => {
        setError(message);
        setPin('');
        if (otherPerson) { setStep('number'); setStaffNumber(''); }
        setChecking(false);
        submittedRef.current = false;
    };
    const refusedBy = (e) => tryAgain(staffErrorMessage(e, 'Could not check that. Try again.'), { otherPerson: (e?.status ?? e?.response?.status) === 403 });

    const decideHere = async (pinValue) => {
        const here = await askTill({ restaurant, staffList, staffNumber, pin: pinValue, permission });
        const { person } = here;
        if (here.answer === 'yes') {
            // Not waited for. Only a clear no about this person counts: no answer, or an
            // account that has been signed out, says nothing about the PIN.
            if (navigator.onLine) {
                askCloud(pinValue).then((d) => d, (e) => e?.data ?? e?.response?.data).then((data) => {
                    if (data?.authorized !== false) return;
                    forgetStaffPin(person.id).catch(() => {});
                    onDoubt?.({ id: person.id, name: person.full_name });
                });
            }
            onAuthorized?.(null, { id: person.id, name: person.full_name, role: person.role });
            onClose?.();
            return;
        }
        if (here.answer === 'not_allowed') { tryAgain(`${person.full_name} can\u2019t approve this. Ask a manager.`, { otherPerson: true }); return; }
        if (here.answer === 'locked') { tryAgain('Too many wrong PINs. Wait 15 minutes, or ask another manager.', { otherPerson: true }); return; }
        if (!navigator.onLine) {
            if (here.answer === 'wrong') tryAgain('Incorrect staff number or PIN');
            else tryAgain('No internet, and this person has not signed in on this till before, so their PIN can\u2019t be checked. Ask a manager who has.', { otherPerson: true });
            return;
        }
        cloud.start({
            what: onTill,
            ask: () => askCloud(pinValue),
            got: (data) => {
                if (!data?.authorized) { tryAgain(data?.error || 'Not authorised'); return; }
                rememberPin({ restaurant, staffList, staffId: data.approver?.id, pin: pinValue });
                onAuthorized?.(data.override, data.approver);
                onClose?.();
            },
            refused: refusedBy,
            left: () => (onLeft || onClose)?.(),
        });
    };

    const submit = async (pinValue = pin) => {
        if (step === 'number') {
            if (staffNumber.length < 3) { setError('Enter a staff number'); return; }
            setStep('pin');
            setError('');
            return;
        }
        if (submittedRef.current) return;
        submittedRef.current = true;
        setChecking(true);
        if (onTill) { await decideHere(pinValue); return; }
        try {
            const data = await askCloud(pinValue);
            if (data?.authorized) {
                onAuthorized?.(data.override, data.approver);
                onClose?.();
            } else tryAgain(data?.error || 'Not authorised');
        } catch (e) {
            // Right PIN, wrong person (403): it is another number that is needed.
            refusedBy(e);
        } finally {
            setChecking(false);
        }
    };

    // New POS design: the same 64px keys as the payment keypad, on the till's tokens.
    const panel = v2 ? 'pos-sheet bg-pos-surface border-pos-line' : isDark ? 'bg-[#151720] border-white/10' : 'bg-white border-gray-200';
    const text = v2 ? 'text-pos-text' : isDark ? 'text-white' : 'text-gray-900';
    const sub = v2 ? 'text-pos-muted' : isDark ? 'text-gray-400' : 'text-gray-500';
    const keyCls = v2
        ? 'bg-pos-surface hover:bg-pos-ground active:bg-pos-line text-pos-text border border-pos-line shadow-sm'
        : isDark
            ? 'bg-white/5 hover:bg-white/10 active:bg-white/20 text-white border border-white/10'
            : 'bg-gray-50 hover:bg-gray-100 active:bg-gray-200 text-gray-900 border border-gray-200';
    const keyH = v2 ? 'h-16 text-2xl' : 'h-14 text-xl';

    return (
        <div className="fixed inset-0 z-[250] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
            <div className={`${panel} border rounded-2xl w-full ${v2 ? 'max-w-md p-6' : 'max-w-sm p-5'} shadow-2xl`}>
                <div className="flex items-start justify-between mb-1">
                    <div className="flex items-center gap-2">
                        <ShieldCheck className={v2 ? 'h-6 w-6 text-amber-500' : 'h-5 w-5 text-amber-400'} />
                        <h3 className={`${text} ${v2 ? 'font-extrabold text-xl' : 'font-bold text-base'}`}>Authorisation required</h3>
                    </div>
                    <button onClick={onClose} aria-label="Cancel" className={`${sub} hover:${text} h-11 w-11 flex items-center justify-center`}>
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <p className={`${sub} ${v2 ? 'text-sm font-semibold' : 'text-xs'} mb-1`}>
                    {actingStaff?.full_name || 'This user'} can&rsquo;t {permissionLabel || 'do this'}.
                </p>
                <p className={`${sub} ${v2 ? 'text-sm' : 'text-xs'} mb-4`}>
                    Ask a manager to enter their staff number and PIN. Both names are recorded.
                </p>

                <div className={`mb-3 ${v2 ? 'h-16 bg-pos-ground border-pos-line' : `h-14 ${isDark ? 'bg-black/30 border-white/10' : 'bg-gray-50 border-gray-200'}`} rounded-xl border flex items-center justify-center gap-2`}>
                    {step === 'number' ? (
                        <span className={`${text} text-2xl font-mono font-bold tracking-widest`}>
                            {staffNumber || <span className={sub}>Staff number</span>}
                        </span>
                    ) : (
                        <span className={`${text} text-2xl font-bold tracking-widest`}>
                            {'●'.repeat(pin.length) || <span className={`${sub} text-base font-normal`}>PIN</span>}
                        </span>
                    )}
                </div>

                {error && (
                    <p className={v2 ? 'pos-tone-danger rounded-xl px-3 py-2 text-sm font-bold text-center mb-3' : 'text-red-400 text-xs text-center mb-3'} role="alert">{error}</p>
                )}

                {cloud.state && cloud.state.phase !== 'checking' ? <CloudCheckNote check={cloud} isDark={isDark} /> : (
                <div className={`grid grid-cols-3 ${v2 ? 'gap-2.5' : 'gap-2'}`}>
                    {[1,2,3,4,5,6,7,8,9].map(d => (
                        <button key={d} onClick={() => press(String(d))} disabled={checking}
                            className={`${keyH} rounded-xl font-bold ${keyCls} disabled:opacity-40`}>
                            {d}
                        </button>
                    ))}
                    <button onClick={backspace} disabled={checking}
                        className={`${keyH} rounded-xl flex items-center justify-center ${keyCls} disabled:opacity-40`} aria-label="Delete last digit">
                        <Delete className="h-5 w-5" />
                    </button>
                    <button onClick={() => press('0')} disabled={checking}
                        className={`${keyH} rounded-xl font-bold ${keyCls} disabled:opacity-40`}>
                        0
                    </button>
                    <button onClick={() => submit()} disabled={checking || value.length === 0}
                        className={`${v2 ? 'h-16 text-lg font-extrabold' : 'h-14 text-sm font-bold'} rounded-xl bg-accent-500 hover:bg-accent-600 active:bg-accent-700 text-white disabled:opacity-40`}>
                        {checking ? '…' : step === 'number' ? 'Next' : 'OK'}
                    </button>
                </div>
                )}
            </div>
        </div>
    );
}
