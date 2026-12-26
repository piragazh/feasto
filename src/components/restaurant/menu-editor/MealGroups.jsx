import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import GroupRules from './GroupRules';
import LoadOptions from './LoadOptions';
import OptionRows from './OptionRows';
import { INPUT, SECONDARY, SELECT } from './fieldStyles';

/** What a customer picks once they have chosen "Meal": the drink, the side and so on. */
export default function MealGroups({ groups = [], onChange, ...sources }) {
    const patch = (i, change) => onChange(groups.map((g, j) => (j === i ? { ...g, ...change } : g)));
    return (
        <div className="rounded-lg bg-pos-ground p-3 sm:p-4">
            <p className="text-sm font-semibold text-pos-text">What comes with the meal</p>
            <p className="text-xs text-pos-muted mt-0.5">Shown only when the customer picks &ldquo;Meal&rdquo;.</p>
            <div className="space-y-3 mt-3">
                {groups.map((group, i) => (
                    <div key={i} className="rounded-lg border border-pos-line bg-white p-3 sm:p-4 space-y-3">
                        <div className="grid grid-cols-[1fr_44px] sm:grid-cols-[1fr_170px_44px] gap-2">
                            <Input aria-label="Meal choice name" placeholder="e.g. Choose a drink" value={group.name}
                                onChange={(e) => patch(i, { name: e.target.value })} className={INPUT} />
                            <Button type="button" size="icon" variant="ghost" aria-label="Remove this meal choice"
                                onClick={() => onChange(groups.filter((_, j) => j !== i))}
                                className="sm:order-last text-pos-muted hover:text-red-700 hover:bg-red-50">
                                <Trash2 />
                            </Button>
                            <select aria-label="How many can be chosen" value={group.type} onChange={(e) => patch(i, { type: e.target.value })} className={`${SELECT} col-span-2 sm:col-span-1`}>
                                <option value="single">Choose one</option>
                                <option value="multiple">Choose several</option>
                            </select>
                        </div>
                        <GroupRules group={group} onChange={(change) => patch(i, change)} />
                        <LoadOptions {...sources} onLoad={(options) => patch(i, { options })} />
                        <OptionRows withPosPrice={false} placeholder="Choice, e.g. Pepsi" options={group.options || []} onChange={(options) => patch(i, { options })} />
                    </div>
                ))}
            </div>
            <Button type="button" variant="outline" className={`${SECONDARY} mt-3`}
                onClick={() => onChange([...groups, { name: '', type: 'single', required: false, options: [{ label: '', price: 0 }] }])}>
                <Plus /> Add a meal choice
            </Button>
        </div>
    );
}
