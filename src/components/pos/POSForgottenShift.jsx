import React, { useState } from 'react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { getStaffSessionToken } from '@/lib/posStaffSession';
import { staffErrorMessage } from '@/lib/function-errors';

/** A date in the shape a datetime-local input takes, in this device's time. */
const forInput = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

/**
 * A manager adds the finish time to a shift nobody clocked out of. Until then it
 * is left out of pay. The server keeps the original times, records who changed
 * them and why, and refuses anyone correcting their own.
 */
export default function POSForgottenShift({ entry, restaurantId, t, onSaved }) {
    const [open, setOpen] = useState(false);
    const [finish, setFinish] = useState('');
    const [breakMins, setBreakMins] = useState(String(entry.break_minutes || 0));
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);

    const save = async () => {
        const end = finish ? new Date(finish) : null;
        if (!end || end <= new Date(entry.clock_in) || end > new Date()) { toast.error('Enter when they finished: after they clocked in, and not in the future.'); return; }
        if (!reason.trim()) { toast.error('Say why, for the timesheet record.'); return; }
        setSaving(true);
        try {
            const res = await base44.functions.invoke('posTimeClock', {
                action: 'correct', restaurant_id: restaurantId, staff_session: getStaffSessionToken(restaurantId),
                entry_id: entry.id, clock_out: end.toISOString(), break_minutes: Math.max(0, Math.floor(Number(breakMins) || 0)), reason: reason.trim(),
            });
            if (res?.data?.error) throw new Error(res.data.error);
            toast.success(`Finish time added for ${entry.staff_name}`);
            setOpen(false);
            onSaved();
        } catch (e) {
            toast.error(staffErrorMessage(e, 'Could not save the finish time. Try again.'));
        } finally {
            setSaving(false);
        }
    };

    if (!open) return <button type="button" onClick={() => setOpen(true)} className={`h-11 px-4 mt-2 rounded-xl text-sm font-bold ${t.chip}`}>Add finish time</button>;
    const field = `h-11 rounded-xl px-3 text-sm ${t.input}`;
    return (
        <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1"><span>Finished at</span>
                <input type="datetime-local" aria-label="Finished at" value={finish} min={forInput(entry.clock_in)} max={forInput(new Date())} onChange={e => setFinish(e.target.value)} className={field} /></label>
            <label className="flex flex-col gap-1"><span>Break, minutes</span>
                <input type="number" min="0" aria-label="Break, minutes" value={breakMins} onChange={e => setBreakMins(e.target.value)} className={`${field} w-28`} /></label>
            <label className="flex flex-col gap-1 flex-1 min-w-[180px]"><span>Reason</span>
                <input type="text" aria-label="Reason" value={reason} placeholder="Forgot to clock out" onChange={e => setReason(e.target.value)} className={field} /></label>
            <button type="button" disabled={saving} onClick={save} className="h-11 px-5 rounded-xl bg-accent-500 hover:bg-accent-600 text-white text-sm font-bold disabled:opacity-40">Save</button>
            <button type="button" onClick={() => setOpen(false)} className={`h-11 px-4 rounded-xl text-sm font-bold ${t.chip}`}>Cancel</button>
        </div>
    );
}
