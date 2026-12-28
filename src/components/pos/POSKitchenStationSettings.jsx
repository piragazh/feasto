import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { normaliseStations, MAX_STATIONS } from '@/lib/kds-stations';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ChefHat, Plus, Trash2, ExternalLink, Info, Star } from 'lucide-react';
import { toast } from 'sonner';
import { staffErrorMessage } from '@/lib/function-errors';

const ORDER_TYPES = [
    { key: 'dine_in', label: 'Dine in' },
    { key: 'takeaway', label: 'Takeaway' },
    { key: 'collection', label: 'Collection' },
    { key: 'delivery', label: 'Delivery' },
];
const PRESETS = [
    { name: 'Kitchen', categories: [], order_types: [] },
    { name: 'Parcel counter', categories: [], order_types: ['takeaway', 'collection', 'delivery'] },
    { name: 'Cocktail bar', categories: [], order_types: [] },
];

/**
 * Kitchen stations - several kitchen displays, each showing only what it makes.
 *
 *  - Kitchen: no categories = everything not claimed by another station.
 *  - Cocktail bar: tick the drink categories; those lines go only to the bar.
 *  - Parcel counter: no categories, order types Takeaway / Collection /
 *    Delivery = every line of those orders, to pack (the kitchen still cooks).
 * Each kitchen screen then picks its station from its header (or opens the
 * link below). Rules: src/lib/kds-stations.js.
 */
export default function POSKitchenStationSettings({ restaurantId, restaurant }) {
    const [stations, setStations] = useState([]);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);

    const { data: menuItems = [] } = useQuery({
        queryKey: ['kds-station-menu', restaurantId],
        queryFn: () => base44.entities.MenuItem.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
    });
    const categories = useMemo(() => [...new Set(menuItems.map(m => String(m.category || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [menuItems]);

    useEffect(() => {
        setStations(normaliseStations(restaurant?.kds_stations));
        setDirty(false);
    }, [restaurant?.kds_stations]);

    const edit = (next) => { setStations(next); setDirty(true); };
    const patch = (i, p) => edit(stations.map((s, j) => (j === i ? { ...s, ...p } : s)));
    const toggleIn = (arr, v) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);

    const add = (preset) => {
        if (stations.length >= MAX_STATIONS) { toast.error(`Up to ${MAX_STATIONS} stations`); return; }
        const taken = new Set(stations.map(s => s.name.toLowerCase()));
        let name = preset?.name || 'New station';
        let n = 2;
        while (taken.has(name.toLowerCase())) name = `${preset?.name || 'Station'} ${n++}`;
        edit([...stations, { id: '', name, categories: preset?.categories || [], order_types: preset?.order_types || [], is_default: stations.length === 0 }]);
    };

    const save = async () => {
        const clean = normaliseStations(stations);
        if (stations.some(s => !String(s.name || '').trim())) { toast.error('Give every station a name'); return; }
        setSaving(true);
        try {
            await saveRestaurantSettings(restaurantId, { kds_stations: clean });
            setStations(clean);
            setDirty(false);
            toast.success(clean.length ? `${clean.length} kitchen station${clean.length !== 1 ? 's' : ''} saved - screens pick it up within a few minutes, or on refresh` : 'Kitchen stations removed - every screen shows all orders');
        } catch (e) {
            toast.error('Could not save: ' + staffErrorMessage(e, 'try again'));
        } finally {
            setSaving(false);
        }
    };

    // Categories claimed by a category station; the rest fall to the catch-all.
    const claimed = new Set(stations.flatMap(s => s.categories));
    const unclaimed = categories.filter(c => !claimed.has(c));
    const hasCatchAll = stations.some(s => !s.categories.length && !s.order_types.length);
    const defaultName = (stations.find(s => s.is_default) || stations[0])?.name;
    const screenUrl = (id) => `${window.location.origin}/KitchenDisplay?restaurant_id=${encodeURIComponent(restaurantId)}&station=${encodeURIComponent(id)}`;

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><ChefHat className="h-5 w-5" /> Kitchen Stations</CardTitle>
                <CardDescription>
                    Run several kitchen screens - e.g. Kitchen, Parcel counter, Cocktail bar. Each screen shows only the items its station makes,
                    and an order is ready when every station has finished its part. With no stations, every screen shows everything (as now).
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {stations.length === 0 && (
                    <p className="text-sm text-muted-foreground">No stations yet. Start with one of these:</p>
                )}

                {stations.map((st, i) => (
                    <div key={i} className="rounded-xl border p-4 space-y-3">
                        <div className="flex items-center gap-2 flex-wrap">
                            <Input value={st.name} onChange={(e) => patch(i, { name: e.target.value })} placeholder="Station name" className="h-11 max-w-xs text-base font-semibold" aria-label="Station name" />
                            <Button type="button" variant={st.is_default ? 'default' : 'outline'} className="h-11"
                                onClick={() => edit(stations.map((s, j) => ({ ...s, is_default: j === i })))}
                                title="Gets any line no other station claims">
                                <Star className="h-4 w-4 mr-1.5" />{st.is_default ? 'Default station' : 'Make default'}
                            </Button>
                            {st.id && (
                                <a href={screenUrl(st.id)} target="_blank" rel="noreferrer" className="h-11 px-3 rounded-xl border text-sm font-medium inline-flex items-center gap-1.5 hover:bg-muted">
                                    <ExternalLink className="h-4 w-4" /> Open screen
                                </a>
                            )}
                            <Button type="button" variant="ghost" className="h-11 w-11 p-0 ml-auto text-red-600" aria-label={`Remove ${st.name}`}
                                onClick={() => edit(stations.filter((_, j) => j !== i))}>
                                <Trash2 className="h-5 w-5" />
                            </Button>
                        </div>

                        <div>
                            <p className="text-sm font-semibold mb-1.5">Menu categories it makes <span className="font-normal text-muted-foreground">- none ticked = everything not claimed elsewhere</span></p>
                            <div className="flex flex-wrap gap-2">
                                {categories.length === 0 && <span className="text-sm text-muted-foreground">No menu categories yet</span>}
                                {categories.map(c => {
                                    const on = st.categories.includes(c);
                                    return (
                                        <button key={c} type="button" aria-pressed={on} onClick={() => patch(i, { categories: toggleIn(st.categories, c) })}
                                            className={`h-11 px-3 rounded-xl border-2 text-sm font-semibold capitalize ${on ? 'border-accent-500 bg-accent-500/15' : 'border-border hover:border-accent-500/60'}`}>
                                            {c}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div>
                            <p className="text-sm font-semibold mb-1.5">Order types <span className="font-normal text-muted-foreground">- none ticked = all</span></p>
                            <div className="flex flex-wrap gap-2">
                                {ORDER_TYPES.map(t => {
                                    const on = st.order_types.includes(t.key);
                                    return (
                                        <button key={t.key} type="button" aria-pressed={on} onClick={() => patch(i, { order_types: toggleIn(st.order_types, t.key) })}
                                            className={`h-11 px-3 rounded-xl border-2 text-sm font-semibold ${on ? 'border-accent-500 bg-accent-500/15' : 'border-border hover:border-accent-500/60'}`}>
                                            {t.label}
                                        </button>
                                    );
                                })}
                            </div>
                            {!st.categories.length && st.order_types.length > 0 && (
                                <p className="text-xs text-muted-foreground mt-1.5">Gets every line of these orders as well as the station that makes it - for packing / handing over.</p>
                            )}
                        </div>
                    </div>
                ))}

                <div className="flex flex-wrap gap-2">
                    {PRESETS.filter(p => !stations.some(s => s.name.toLowerCase() === p.name.toLowerCase())).map(p => (
                        <Button key={p.name} type="button" variant="outline" className="h-11" onClick={() => add(p)}><Plus className="h-4 w-4 mr-1.5" />{p.name}</Button>
                    ))}
                    <Button type="button" variant="outline" className="h-11" onClick={() => add(null)}><Plus className="h-4 w-4 mr-1.5" />Other station</Button>
                    <Button type="button" className="h-11 ml-auto" disabled={saving || !dirty} onClick={save}>{saving ? 'Saving…' : 'Save stations'}</Button>
                </div>

                {stations.length > 0 && unclaimed.length > 0 && !hasCatchAll && (
                    <p className="text-sm flex items-start gap-2 rounded-xl border border-amber-400 bg-amber-50 text-amber-900 p-3">
                        <Info className="h-4 w-4 mt-0.5 flex-shrink-0" />
                        Not claimed by any station, so these go to {defaultName || 'the default station'}: {unclaimed.join(', ')}.
                    </p>
                )}
            </CardContent>
        </Card>
    );
}
