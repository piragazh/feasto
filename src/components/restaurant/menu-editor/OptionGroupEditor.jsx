import React from 'react';
import { ArrowDown, ArrowUp, Clipboard, Copy, MoreHorizontal, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import GroupRules from './GroupRules';
import LoadOptions from './LoadOptions';
import MealGroups from './MealGroups';
import OptionRows from './OptionRows';
import { INPUT, SELECT } from './fieldStyles';

/** One option group on a menu item: "Choose a drink", "Extras", or a meal upgrade. */
export default function OptionGroupEditor({ group, index, total, onChange, onRemove, onMove, onCopy, onPaste, canPaste, ...sources }) {
    const isMeal = group.type === 'meal_upgrade';
    const changeType = (type) => onChange(type === 'meal_upgrade'
        ? { type, options: [{ label: 'On its Own', price: 0 }, { label: 'Meal', price: 0 }], meal_customizations: [] }
        : { type });

    return (
        <div className="rounded-xl border border-pos-line p-3 sm:p-4 space-y-4">
            <div className="grid grid-cols-[1fr_44px] sm:grid-cols-[1fr_190px_44px] gap-2">
                <Input aria-label="Option group name" placeholder="Group name, e.g. Choose a drink" value={group.name}
                    onChange={(e) => onChange({ name: e.target.value })} className={`${INPUT} font-semibold`} />
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button type="button" size="icon" variant="ghost" aria-label={`More actions for ${group.name || 'this group'}`} className="sm:order-last text-pos-muted">
                            <MoreHorizontal />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuItem disabled={index === 0} onSelect={() => onMove(-1)}><ArrowUp /> Move up</DropdownMenuItem>
                        <DropdownMenuItem disabled={index === total - 1} onSelect={() => onMove(1)}><ArrowDown /> Move down</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={onCopy}><Copy /> Copy group</DropdownMenuItem>
                        <DropdownMenuItem disabled={!canPaste} onSelect={onPaste}><Clipboard /> Replace with copied group</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={onRemove} className="text-red-700 focus:text-red-700 focus:bg-red-50"><Trash2 /> Remove group</DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
                <select aria-label="Type of group" value={group.type} onChange={(e) => changeType(e.target.value)} className={`${SELECT} col-span-2 sm:col-span-1`}>
                    <option value="single">Choose one</option>
                    <option value="multiple">Choose several</option>
                    <option value="meal_upgrade">Meal upgrade</option>
                </select>
            </div>

            <GroupRules group={group} onChange={onChange} />
            {!isMeal && <LoadOptions {...sources} onLoad={(options) => onChange({ options })} />}
            <OptionRows canAdd={!isMeal} options={group.options || []} onChange={(options) => onChange({ options })} />
            {isMeal && <MealGroups {...sources} groups={group.meal_customizations || []} onChange={(meal_customizations) => onChange({ meal_customizations })} />}
        </div>
    );
}
