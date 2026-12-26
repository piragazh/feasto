import React from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import OptionGroupEditor from './OptionGroupEditor';
import { SECONDARY } from './fieldStyles';

const clone = (value) => JSON.parse(JSON.stringify(value));

/** Every option group on the item. Groups are replaced, never edited in place. */
export default function OptionGroups({ groups, onChange, copiedGroup, onCopyGroup, ...sources }) {
    // Function updates: two changes in one tick must both land.
    const patch = (i, change) => onChange(prev => prev.map((g, j) => (j === i ? { ...g, ...change } : g)));
    const move = (i, by) => onChange(prev => {
        const next = [...prev];
        if (!next[i + by]) return prev;
        [next[i], next[i + by]] = [next[i + by], next[i]];
        return next;
    });
    return (
        <>
            {groups.map((group, i) => (
                <OptionGroupEditor
                    key={i} group={group} index={i} total={groups.length} {...sources}
                    onChange={(change) => patch(i, change)}
                    onRemove={() => onChange(prev => prev.filter((_, j) => j !== i))}
                    onMove={(by) => move(i, by)}
                    onCopy={() => { onCopyGroup(clone(group)); toast.success('Group copied'); }}
                    canPaste={!!copiedGroup}
                    onPaste={() => { onChange(prev => prev.map((g, j) => (j === i ? clone(copiedGroup) : g))); toast.success('Group pasted'); }}
                />
            ))}
            <Button type="button" variant="outline" className={`${SECONDARY} ${groups.length ? '' : 'w-full border-dashed h-14'}`}
                onClick={() => onChange(prev => [...prev, { name: '', type: 'single', required: false, max_quantity: 1, options: [{ label: '', price: 0 }] }])}>
                <Plus /> Add option group
            </Button>
        </>
    );
}
