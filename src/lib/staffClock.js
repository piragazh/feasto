/**
 * What the till says about someone's shift. Pure, so the words are unit tested;
 * the calls are in useStaffClock.js and the rules in functions/posTimeClock.
 */
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'You';
export const clockTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const clockDay = (iso) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');

function since(iso, now) {
    const mins = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60000));
    return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}

/** entry: the open shift, null when there is none, undefined when not known (loading, offline). */
export function clockLabel(entry, now = new Date()) {
    if (entry === undefined) return { state: 'unknown', text: 'Clock not checked' };
    if (!entry) return { state: 'out', text: 'Not clocked in' };
    if (entry.on_break_since) return { state: 'break', text: `On break · ${since(entry.on_break_since, now)}` };
    return { state: 'in', text: `Clocked in · ${since(entry.clock_in, now)}` };
}

/** The message after signing in, from posTimeClock's answer. null = nothing worth saying. */
export function signInNotice(result, fullName) {
    const name = firstName(fullName);
    if (result?.forgotten) {
        return { tone: 'warning', text: `${name}, your shift on ${clockDay(result.forgotten.clock_in)} was never clocked out. Ask a manager to add the finish time in Reports.` };
    }
    if (result?.clocked_out_at) {
        return { tone: 'info', offerClockIn: true, text: `${name}, you clocked out at ${clockTime(result.clocked_out_at)}. Starting another shift?` };
    }
    if (result?.already || !result?.entry) return null;
    return { tone: 'success', text: `${name} clocked in at ${clockTime(result.entry.clock_in)}` };
}
export const clockedOutText = (entry, fullName) => `${firstName(fullName)} clocked out at ${clockTime(entry?.clock_out || new Date())}`;
export const clockedInText = (entry, fullName) => signInNotice({ entry }, fullName).text;
/** Why signing in did not start the shift by itself. */
export function notClockedInText(reason, fullName) {
    const name = firstName(fullName);
    if (reason === 'no_pin') return `${name} is not clocked in. With no PIN set, the till asks first.`;
    return `${name} is not clocked in: the time clock could not be reached. Tap your name to try again.`;
}
