import React, { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { INPUT } from './fieldStyles';

/** Must the customer choose, and how many may they pick? (max_quantity 0 = no limit) */
export default function GroupRules({ group, onChange }) {
    const id = useId();
    const unlimited = group.max_quantity === 0;
    return (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 min-h-[44px]">
            <div className="flex items-center gap-2.5">
                <Switch id={`${id}-req`} checked={group.required} onCheckedChange={(required) => onChange({ required })} />
                <label htmlFor={`${id}-req`} className="text-sm text-pos-text">Customer must choose</label>
            </div>
            {group.type !== 'single' && (
                <>
                    {!unlimited && (
                        <div className="flex items-center gap-2.5">
                            <label htmlFor={`${id}-max`} className="text-sm text-pos-text">Up to</label>
                            <Input
                                id={`${id}-max`} type="number" min="1"
                                value={group.max_quantity || 1}
                                onChange={(e) => onChange({ max_quantity: parseInt(e.target.value) || 1 })}
                                onWheel={(e) => e.currentTarget.blur()}
                                className={`${INPUT} w-20`}
                            />
                        </div>
                    )}
                    <div className="flex items-center gap-2.5">
                        <Switch id={`${id}-nomax`} checked={unlimited} onCheckedChange={(on) => onChange({ max_quantity: on ? 0 : 1 })} />
                        <label htmlFor={`${id}-nomax`} className="text-sm text-pos-text">No limit</label>
                    </div>
                </>
            )}
        </div>
    );
}
