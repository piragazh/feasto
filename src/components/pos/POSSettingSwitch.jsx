import React from 'react';
import { Switch } from '@/components/ui/switch';

/** One on / off setting on the POS Settings screen: name, what it does, switch. */
export default function POSSettingSwitch({ id, title, hint, checked, onChange, disabled = false }) {
    return (
        <div className="flex items-start justify-between gap-6">
            <div>
                <label htmlFor={id} className="text-base font-bold text-gray-900 cursor-pointer">{title}</label>
                <p className="text-sm text-gray-600 mt-0.5 max-w-xl">{hint}</p>
            </div>
            <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-1" />
        </div>
    );
}
