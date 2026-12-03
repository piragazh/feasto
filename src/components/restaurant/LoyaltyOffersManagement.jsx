import React, { useMemo, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Stamp, Plus, Edit, Pause, Info, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useMoney } from '@/lib/MoneyContext';

const EMPTY = {
    name: '', description: '', type: 'item_stamp', stamps_required: 5,
    qualifying_item_ids: [], qualifying_categories: [],
    min_spend: 0, cooldown_hours: 4, reward_type: 'free_item', reward_value: 0, reward_item_ids: [],
    is_active: true,
};

/**
 * Stamp-card offers for one restaurant (loyalty plan phase 3):
 *   "Buy 5 milkshakes, the 6th is free" (item stamps) and
 *   "Every 10th visit £5 off" (visits). Several can run at once.
 * Customers collect stamps automatically by phone number; staff apply a full
 * card at the till with one tap.
 */
export default function LoyaltyOffersManagement({ restaurantId }) {
    const { money, prefix } = useMoney();
    const queryClient = useQueryClient();
    const [editing, setEditing] = useState(null);
    const [saving, setSaving] = useState(false);

    const { data, isLoading } = useQuery({
        queryKey: ['loyalty-programs', restaurantId],
        queryFn: async () => {
            const res = await base44.functions.invoke('loyaltyPrograms', { action: 'list', restaurant_id: restaurantId });
            if (res?.data?.error) throw new Error(res.data.error);
            return res?.data || { programs: [] };
        },
        enabled: !!restaurantId,
    });
    const { data: menuItems = [] } = useQuery({
        queryKey: ['menu-items-loyalty', restaurantId],
        queryFn: () => base44.entities.MenuItem.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
    });
    const categories = useMemo(() => [...new Set(menuItems.map(m => m.category).filter(Boolean))].sort(), [menuItems]);
    const itemName = (id) => menuItems.find(m => m.id === id)?.name || 'Item';
    const programs = data?.programs || [];

    const rewardText = (p) => p.reward_type === 'free_item'
        ? `Free ${p.type === 'visit' ? (p.reward_item_ids || []).map(itemName).join(' or ') || 'item' : 'item'}${Number(p.reward_value) > 0 ? ` (up to ${money(p.reward_value)})` : ''}`
        : p.reward_type === 'fixed_discount' ? `${money(p.reward_value)} off` : `${p.reward_value}% off`;
    const earnText = (p) => p.type === 'visit'
        ? `${p.stamps_required} visits${Number(p.min_spend) > 0 ? ` of ${money(p.min_spend)}+` : ''}`
        : `${p.stamps_required} of ${[...(p.qualifying_item_ids || []).map(itemName), ...(p.qualifying_categories || [])].join(', ') || '-'}`;

    const save = async () => {
        setSaving(true);
        try {
            const res = await base44.functions.invoke('loyaltyPrograms', { action: 'save', restaurant_id: restaurantId, program: editing });
            if (res?.data?.error) throw new Error(res.data.error);
            toast.success('Offer saved');
            setEditing(null);
            queryClient.invalidateQueries({ queryKey: ['loyalty-programs', restaurantId] });
        } catch (e) {
            toast.error(e?.response?.data?.error || e?.message || 'Could not save');
        } finally {
            setSaving(false);
        }
    };

    const pause = async (p) => {
        if (!window.confirm(`Stop "${p.name}"? Customers keep their stamps, and they come back if you switch it on again.`)) return;
        try {
            const res = await base44.functions.invoke('loyaltyPrograms', { action: 'archive', restaurant_id: restaurantId, program_id: p.id });
            if (res?.data?.error) throw new Error(res.data.error);
            queryClient.invalidateQueries({ queryKey: ['loyalty-programs', restaurantId] });
        } catch (e) {
            toast.error(e?.message || 'Could not stop the offer');
        }
    };

    const toggleIn = (field, value) => setEditing(e => {
        const list = e[field] || [];
        return { ...e, [field]: list.includes(value) ? list.filter(x => x !== value) : [...list, value] };
    });

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
                <div>
                    <h2 className="text-xl font-bold flex items-center gap-2"><Stamp className="h-5 w-5" /> Loyalty stamp cards</h2>
                    <p className="text-sm text-gray-600">Customers collect stamps by phone number, online and in store. Staff apply a full card at the till.</p>
                </div>
                <Button onClick={() => setEditing({ ...EMPTY })}><Plus className="h-4 w-4 mr-1" /> New offer</Button>
            </div>

            {data && !data.enabled && (
                <div className="flex gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
                    <Info className="h-4 w-4 mt-0.5 shrink-0" />
                    The new loyalty isn't switched on for this restaurant yet, so offers won't earn stamps. Ask MealDrop to switch it on.
                </div>
            )}

            {isLoading ? (
                <div className="py-10 text-center text-gray-500"><Loader2 className="h-5 w-5 animate-spin inline" /></div>
            ) : programs.length === 0 ? (
                <Card><CardContent className="py-10 text-center text-gray-500">
                    No offers yet. Try "Buy 5 milkshakes, the 6th is free" or "Every 10th visit, {prefix}5 off".
                </CardContent></Card>
            ) : (
                <div className="grid md:grid-cols-2 gap-4">
                    {programs.map(p => (
                        <Card key={p.id} className={p.is_active === false ? 'opacity-60' : ''}>
                            <CardHeader className="pb-2">
                                <CardTitle className="text-base flex items-center justify-between gap-2">
                                    <span className="truncate">{p.name}</span>
                                    <Badge variant={p.is_active === false ? 'outline' : 'default'}>{p.is_active === false ? 'Stopped' : (p.type === 'visit' ? 'Visits' : 'Item stamps')}</Badge>
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-2 text-sm">
                                <p><span className="text-gray-500">Collect:</span> {earnText(p)}</p>
                                <p><span className="text-gray-500">Reward:</span> {rewardText(p)}</p>
                                {p.type === 'visit' && <p className="text-gray-500 text-xs">One visit per {p.cooldown_hours ?? 4} hours</p>}
                                <p className="text-xs text-gray-600">{p.customers} customers · {p.ready_now} rewards ready · {p.rewards_given} given</p>
                                <div className="flex gap-2 pt-1">
                                    <Button size="sm" variant="outline" onClick={() => setEditing({ ...EMPTY, ...p })}><Edit className="h-3.5 w-3.5 mr-1" /> Edit</Button>
                                    {p.is_active !== false && <Button size="sm" variant="outline" onClick={() => pause(p)}><Pause className="h-3.5 w-3.5 mr-1" /> Stop</Button>}
                                </div>
                            </CardContent>
                        </Card>
                    ))}
                </div>
            )}

            <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
                {editing && (
                    <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
                        <DialogHeader><DialogTitle>{editing.id ? 'Edit offer' : 'New offer'}</DialogTitle></DialogHeader>
                        <div className="space-y-4">
                            <div>
                                <Label>Name customers see</Label>
                                <Input value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} placeholder="Milkshake card" />
                            </div>
                            <div>
                                <Label>Short description</Label>
                                <Input value={editing.description || ''} onChange={e => setEditing({ ...editing, description: e.target.value })} placeholder="Buy 5 milkshakes, the 6th is free" />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <Label>Stamp for each</Label>
                                    <Select value={editing.type} onValueChange={v => setEditing({ ...editing, type: v })}>
                                        <SelectTrigger><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="item_stamp">Item bought</SelectItem>
                                            <SelectItem value="visit">Visit (order)</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div>
                                    <Label>Stamps needed</Label>
                                    <Input type="number" min={1} max={50} value={editing.stamps_required} onChange={e => setEditing({ ...editing, stamps_required: e.target.value })} />
                                </div>
                            </div>

                            {editing.type === 'item_stamp' ? (
                                <div className="space-y-2">
                                    <Label>Items that earn a stamp</Label>
                                    {categories.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5">
                                            {categories.map(c => (
                                                <button key={c} type="button" onClick={() => toggleIn('qualifying_categories', c)}
                                                    className={`px-2.5 py-1 rounded-full border text-xs ${(editing.qualifying_categories || []).includes(c) ? 'bg-orange-500 text-white border-orange-500' : 'bg-white'}`}>
                                                    All {c}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                    <div className="max-h-40 overflow-y-auto border rounded-lg p-2 space-y-1">
                                        {menuItems.map(m => (
                                            <label key={m.id} className="flex items-center gap-2 text-sm">
                                                <input type="checkbox" checked={(editing.qualifying_item_ids || []).includes(m.id)} onChange={() => toggleIn('qualifying_item_ids', m.id)} />
                                                {m.name} <span className="text-gray-400 text-xs">{m.category}</span>
                                            </label>
                                        ))}
                                    </div>
                                </div>
                            ) : (
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <Label>Minimum spend ({prefix.trim()})</Label>
                                        <Input type="number" min={0} step="0.01" value={editing.min_spend ?? 0} onChange={e => setEditing({ ...editing, min_spend: e.target.value })} />
                                    </div>
                                    <div>
                                        <Label>One visit per (hours)</Label>
                                        <Input type="number" min={0} max={168} value={editing.cooldown_hours ?? 4} onChange={e => setEditing({ ...editing, cooldown_hours: e.target.value })} />
                                    </div>
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <Label>Reward</Label>
                                    <Select value={editing.reward_type} onValueChange={v => setEditing({ ...editing, reward_type: v })}>
                                        <SelectTrigger><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="free_item">Free item</SelectItem>
                                            <SelectItem value="fixed_discount">Amount off</SelectItem>
                                            <SelectItem value="percentage_discount">Percent off</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div>
                                    <Label>{editing.reward_type === 'free_item' ? `Worth up to (${prefix.trim()}, 0 = any)` : editing.reward_type === 'fixed_discount' ? `Amount (${prefix.trim()})` : 'Percent'}</Label>
                                    <Input type="number" min={0} step="0.01" value={editing.reward_value ?? 0} onChange={e => setEditing({ ...editing, reward_value: e.target.value })} />
                                </div>
                            </div>
                            {editing.reward_type === 'free_item' && editing.type === 'item_stamp' && (
                                <p className="text-xs text-gray-600">The dearest earning item in the basket is free. That free item doesn't earn a stamp.</p>
                            )}
                            {editing.reward_type === 'free_item' && editing.type === 'visit' && (
                                <div className="space-y-1">
                                    <Label>Items the reward makes free</Label>
                                    <div className="max-h-32 overflow-y-auto border rounded-lg p-2 space-y-1">
                                        {menuItems.map(m => (
                                            <label key={m.id} className="flex items-center gap-2 text-sm">
                                                <input type="checkbox" checked={(editing.reward_item_ids || []).includes(m.id)} onChange={() => toggleIn('reward_item_ids', m.id)} />
                                                {m.name}
                                            </label>
                                        ))}
                                    </div>
                                </div>
                            )}
                            <div className="flex items-center justify-between">
                                <Label>Running</Label>
                                <Switch checked={editing.is_active !== false} onCheckedChange={v => setEditing({ ...editing, is_active: v })} />
                            </div>
                        </div>
                        <DialogFooter>
                            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                            <Button onClick={save} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}</Button>
                        </DialogFooter>
                    </DialogContent>
                )}
            </Dialog>
        </div>
    );
}
