import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Star } from 'lucide-react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { staffErrorMessage } from '@/lib/function-errors';
import { POPULAR_LIMIT } from '@/lib/pos-popular';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';

/** Quick Sale layout: the items that always stand on its first screen. Best sellers fill the rest. */
export default function POSPopularItems({ restaurantId, restaurant }) {
    const queryClient = useQueryClient();
    const [open, setOpen] = useState(false);
    const [chosen, setChosen] = useState(new Set());
    const { data: items = [], isLoading } = useQuery({
        queryKey: ['popular-items-menu', restaurantId],
        queryFn: async () => (await base44.entities.MenuItem.filter({ restaurant_id: restaurantId, is_available: true })).filter(i => i.availability_channel !== 'online_only'),
        enabled: open && !!restaurantId,
    });
    const names = [...new Set([...(restaurant?.menu_categories || []), ...items.map(i => i.category || 'Without a category')])];
    const groups = names.map(name => [name, items.filter(i => (i.category || 'Without a category') === name)]).filter(([, list]) => list.length);
    // Only what is still on the menu counts, and it is kept in menu order.
    const now = groups.flatMap(([, list]) => list).filter(i => chosen.has(i.id)).map(i => i.id);
    const full = now.length >= POPULAR_LIMIT;

    const save = useMutation({
        mutationFn: () => saveRestaurantSettings(restaurantId, { pos_popular_items: now }),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['restaurant', restaurantId] });
            toast.success('Popular items saved');
            setOpen(false);
        },
        onError: (e) => toast.error(`Could not save: ${staffErrorMessage(e, 'try again')}`),
    });
    const show = () => { setChosen(new Set(restaurant?.pos_popular_items || [])); setOpen(true); };
    const toggle = (id) => setChosen(was => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });
    const always = restaurant?.pos_popular_items?.length || 0;

    return (
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 flex flex-wrap items-center gap-3">
            <Star className="h-5 w-5 text-gray-600" aria-hidden="true" />
            <div className="flex-1 min-w-[220px]">
                <p className="text-sm font-semibold text-gray-900">Popular items: {always ? `${always} always shown` : 'automatic'}</p>
                <p className="text-sm text-gray-600">Quick Sale opens on {POPULAR_LIMIT} items. Your best sellers fill the places you leave free, looked at once a week.</p>
            </div>
            <Button type="button" variant="outline" className="h-11" onClick={show}>Choose popular items</Button>

            <Dialog open={open} onOpenChange={(next) => { if (!save.isPending) setOpen(next); }}>
                <DialogContent className="max-w-2xl max-h-[90dvh] p-0 gap-0 flex flex-col bg-white text-gray-900">
                    <DialogHeader className="p-5 pb-3 text-left">
                        <DialogTitle className="text-xl font-bold">Choose popular items</DialogTitle>
                        <DialogDescription className="text-sm text-gray-600">Tick what should always be on the first screen. {now.length} of {POPULAR_LIMIT} chosen{full ? ': untick one to choose another' : ''}.</DialogDescription>
                    </DialogHeader>
                    <div className="flex-1 min-h-0 overflow-y-auto border-y border-gray-200 px-5 pb-3">
                        {isLoading && <p role="status" className="py-8 text-center text-sm text-gray-600">Loading the menu</p>}
                        {groups.map(([name, list]) => (
                            <section key={name} aria-label={name}>
                                <h3 className="pt-4 pb-1 text-sm font-bold">{name}</h3>
                                <div className="grid sm:grid-cols-2 gap-x-4">
                                    {list.map(item => (
                                        <label key={item.id} className="min-h-[44px] flex items-center gap-3 text-sm font-medium cursor-pointer">
                                            <input type="checkbox" aria-label={item.name} checked={chosen.has(item.id)} disabled={save.isPending || (full && !chosen.has(item.id))} onChange={() => toggle(item.id)} className="!h-6 !w-6 !min-h-0 !min-w-0 accent-green-700 flex-shrink-0" />
                                            {item.name}
                                        </label>
                                    ))}
                                </div>
                            </section>
                        ))}
                    </div>
                    <div className="p-4 flex justify-end gap-2">
                        <Button type="button" variant="outline" className="h-11" disabled={save.isPending} onClick={() => setOpen(false)}>Cancel</Button>
                        <Button type="button" className="h-11 bg-accent-700 hover:bg-accent-800 text-white" disabled={save.isPending || isLoading} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}Save</Button>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
