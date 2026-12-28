import React from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { KDS_DEFAULTS } from '@/lib/kds-settings';
import { tableLabel } from '@/lib/pos-table-logic';

const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

const TITLES = {
    allday: ['All day', 'Everything still to cook on New and Preparing tickets. Held courses are left out.'],
    recall: ['Recall', 'Tickets finished in the last two hours. Bring one back if it was bumped by mistake.'],
    scheduled: ['Pre-orders', 'Scheduled orders. Each one appears on the board when it is due in the kitchen.'],
    settings: ['Screen settings', 'These apply to this screen only.'],
};

/** The side panel: one at a time, chosen by `mode`. */
export default function KDSPanels({ mode, onClose, allDay, recall, recallLoading, onRecall, scheduled, settings, onSettings }) {
    const [title, description] = TITLES[mode] || ['', ''];
    return (
        <Sheet open={!!mode} onOpenChange={(open) => { if (!open) onClose(); }}>
            <SheetContent side="right" className="bg-gray-900 border-gray-800 text-white w-full sm:max-w-md overflow-y-auto">
                <SheetHeader className="text-left">
                    <SheetTitle className="text-white text-2xl">{title}</SheetTitle>
                    <SheetDescription className="text-gray-400">{description}</SheetDescription>
                </SheetHeader>
                <div className="mt-4">
                    {mode === 'allday' && <AllDay rows={allDay} />}
                    {mode === 'recall' && <Recall rows={recall} loading={recallLoading} onRecall={onRecall} />}
                    {mode === 'scheduled' && <Scheduled rows={scheduled} leadMins={settings.scheduledLeadMins} />}
                    {mode === 'settings' && <Settings settings={settings} onChange={onSettings} />}
                </div>
            </SheetContent>
        </Sheet>
    );
}

function Empty({ children }) {
    return <p className="text-gray-500 text-lg py-10 text-center">{children}</p>;
}

function AllDay({ rows }) {
    if (!rows.length) return <Empty>Nothing to cook.</Empty>;
    return (
        <ul className="divide-y divide-gray-800">
            {rows.map(r => (
                <li key={r.name} className="flex items-center gap-4 py-3">
                    <span className="text-orange-300 font-extrabold text-3xl tabular-nums w-16 text-right">{r.qty}</span>
                    <span className="text-white font-semibold text-xl">{r.name}</span>
                </li>
            ))}
        </ul>
    );
}

function Recall({ rows, loading, onRecall }) {
    if (loading) return <Empty>Loading…</Empty>;
    if (!rows.length) return <Empty>Nothing finished in the last two hours.</Empty>;
    return (
        <ul className="space-y-2">
            {rows.map(o => (
                <li key={o.id} className="flex items-center justify-between gap-3 bg-gray-800 rounded-xl px-3 py-2">
                    <div className="min-w-0">
                        <p className="text-white font-bold text-lg">{o.order_number || `#${String(o.id).slice(-6).toUpperCase()}`}
                            {o.table_number ? <span className="ml-2 text-teal-300 text-base">{tableLabel(o.table_number, true)}</span> : null}</p>
                        <p className="text-gray-400 text-sm truncate">
                            Bumped {hhmm(o.kitchen.bumped_at)} · {(o.items || []).reduce((n, i) => n + (Number(i.quantity) || 1), 0)} items
                        </p>
                    </div>
                    <Button onClick={() => onRecall(o)} className="h-11 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold shrink-0">
                        <RotateCcw className="h-4 w-4 mr-1" /> Recall
                    </Button>
                </li>
            ))}
        </ul>
    );
}

function Scheduled({ rows, leadMins }) {
    if (!rows.length) return <Empty>No pre-orders waiting.</Empty>;
    return (
        <ul className="space-y-2">
            {rows.map(o => (
                <li key={o.id} className="bg-gray-800 rounded-xl px-3 py-2">
                    <div className="flex items-center justify-between">
                        <p className="text-white font-bold text-lg">{o.order_number || `#${String(o.id).slice(-6).toUpperCase()}`}</p>
                        <p className="text-indigo-300 font-bold">for {hhmm(o.scheduled_for)}</p>
                    </div>
                    <p className="text-gray-400 text-sm">
                        On the board at {hhmm(Date.parse(o.scheduled_for) - leadMins * 60000)} · {(o.items || []).map(i => `${i.quantity || 1}× ${i.name}`).join(', ')}
                    </p>
                </li>
            ))}
        </ul>
    );
}

function Stepper({ label, hint, value, onChange, min, max, unit = 'min', offAtZero = false }) {
    return (
        <div className="flex items-center justify-between gap-3 py-3 border-b border-gray-800">
            <div>
                <p className="text-white font-semibold">{label}</p>
                {hint && <p className="text-gray-500 text-sm">{hint}</p>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
                <Button onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Less ${label}`}
                    className="h-11 w-11 rounded-xl bg-gray-800 hover:bg-gray-700 text-white p-0"><Minus className="h-4 w-4" /></Button>
                <span className="w-16 text-center text-white font-bold text-lg tabular-nums">{value === 0 && offAtZero ? 'Off' : `${value} ${unit}`}</span>
                <Button onClick={() => onChange(Math.min(max, value + 1))} aria-label={`More ${label}`}
                    className="h-11 w-11 rounded-xl bg-gray-800 hover:bg-gray-700 text-white p-0"><Plus className="h-4 w-4" /></Button>
            </div>
        </div>
    );
}

function Toggle({ label, hint, checked, onChange }) {
    return (
        <label className="flex items-center justify-between gap-3 py-3 border-b border-gray-800">
            <span>
                <span className="block text-white font-semibold">{label}</span>
                {hint && <span className="block text-gray-500 text-sm">{hint}</span>}
            </span>
            <Switch checked={checked} onCheckedChange={onChange} />
        </label>
    );
}

function Settings({ settings: s, onChange }) {
    const set = (k) => (v) => onChange({ ...s, [k]: v });
    return (
        <div>
            <Stepper label="Amber after" hint="Ticket turns amber" value={s.warnMins} onChange={set('warnMins')} min={1} max={120} />
            <Stepper label="Red after" hint="Ticket turns red - overdue" value={s.lateMins} onChange={set('lateMins')} min={2} max={180} />
            <Stepper label="Pre-orders appear" hint="Minutes before they are due" value={s.scheduledLeadMins} onChange={set('scheduledLeadMins')} min={0} max={180} />
            <Stepper label="Remind after" hint="Beep once a minute while a new ticket sits unstarted this long" value={s.remindMins} onChange={set('remindMins')} min={0} max={30} offAtZero />
            <Toggle label="Show Ready column" hint="Turn off on screens away from the pass" checked={s.showReady} onChange={set('showReady')} />
            <Toggle label="Sounds" checked={s.sound} onChange={set('sound')} />
            <Button onClick={() => onChange({ ...KDS_DEFAULTS })} className="mt-4 h-11 rounded-xl bg-gray-800 hover:bg-gray-700 text-white w-full">
                Back to defaults
            </Button>
        </div>
    );
}
