import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { base44 } from '@/api/base44Client';
import { useBrandAccent } from '@/lib/useBrandAccent';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Plus, Minus, X, CheckCircle, Search } from 'lucide-react';
import { sellsAt, inHours, restaurantTz } from '@/lib/item-availability';
import { formatMoney } from '@/lib/money';
import { optionPrice } from '@/lib/item-pricing';
import { wholeMoney } from '@/lib/region';
import { percentText, serviceChargeOn, tableChargeRate } from '@/lib/service-charge';
import TableItemOptions from '@/components/tableorder/TableItemOptions';

// tableCreateOrder charges the POS price when set (dine-in is served in store),
// so the menu and cart must show that price, not the online one.
const tablePrice = (item) => Number(item?.pos_price != null ? item.pos_price : item?.price) || 0;
const hasOptions = (item) => (item?.customization_options || []).some(g => (g?.options || []).length > 0);
// Price shown on the menu: an item priced by a required size (base £0, "3 wings
// £1.80 / 6 wings £3.79") reads "from £1.80" instead of "£0.00".
const fromPrice = (item) => {
    const base = tablePrice(item);
    const sizes = (item?.customization_options || []).filter(g => g.required && g.type === 'single' && (g.options || []).length);
    const extra = sizes.reduce((s, g) => s + Math.min(...g.options.map(optionPrice)), 0);
    return { amount: Math.round((base + extra) * 100) / 100, from: sizes.some(g => new Set(g.options.map(optionPrice)).size > 1) };
};
// What was chosen, as one line under the item in the cart.
const choiceSummary = (customizations) => Object.values(customizations || {})
    .flatMap(v => (Array.isArray(v) ? v : [v])).map(v => String(v).trim()).filter(Boolean).join(', ');

// ─── Standalone QR Ordering Page ───────────────────────────────────────────────
// Completely independent from the MealDrop ordering flow.
// Accessed via: /TableOrder?restaurant_id=...&table_id=...
// ───────────────────────────────────────────────────────────────────────────────

export default function TableOrder() {
    const urlParams = new URLSearchParams(window.location.search);
    const restaurantId = urlParams.get('restaurant_id');
    const tableId = urlParams.get('table_id');

    const [step, setStep] = useState('loading'); // loading | error | menu | cart | confirm | success
    const [restaurant, setRestaurant] = useState(null);
    useBrandAccent(restaurant);
    const [table, setTable] = useState(null);
    const [menuItems, setMenuItems] = useState([]);
    const [categories, setCategories] = useState([]);
    const [activeCategory, setActiveCategory] = useState('all');
    const [cart, setCart] = useState([]);
    const [search, setSearch] = useState('');
    const [notes, setNotes] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [orderId, setOrderId] = useState(null);
    const [errorMsg, setErrorMsg] = useState('');
    const [picking, setPicking] = useState(null); // item whose options are being chosen

    useEffect(() => {
        if (!restaurantId || !tableId) {
            setErrorMsg('Invalid QR code. Please ask a member of staff for help.');
            setStep('error');
            return;
        }
        loadData();
    }, []);

    const loadData = async () => {
        try {
            // Also checked server-side in tableCreateOrder - this is only so a
            // customer is told up front rather than after building a whole cart.
            const [restaurants, items, tables] = await Promise.all([
                base44.entities.Restaurant.filter({ id: restaurantId }),
                base44.entities.MenuItem.filter({ restaurant_id: restaurantId, is_available: true }),
                // The table list is closed to visitors: the server returns this table's number and state.
                base44.functions.invoke('restaurantData', { action: 'table_info', restaurant_id: restaurantId, table_id: tableId })
                    .then(r => { const t = (r?.data ?? r)?.table; return t ? [t] : []; }).catch(() => []),
            ]);

            const r = restaurants?.[0];
            const t = tables?.[0];

            if (!r) { setErrorMsg('Restaurant not found.'); setStep('error'); return; }
            if (!t) { setErrorMsg('Table not found. Please ask staff for assistance.'); setStep('error'); return; }
            if (r.qr_ordering_enabled === false) {
                setErrorMsg('Table ordering isn\u2019t available right now. Please order with a member of staff.');
                setStep('error');
                return;
            }

            setRestaurant(r);
            setTable(t);
            // QR sells 'both' items only - POS-only items were listed here and then
            // refused by tableCreateOrder. Same rule as the server.
            const sellable = (items || []).filter(i => sellsAt(i, 'qr'));
            setMenuItems(sellable);

            // Build categories
            const cats = ['all', ...new Set(sellable.map(i => i.category).filter(Boolean))];
            setCategories(cats);

            setStep('menu');
        } catch (e) {
            setErrorMsg('Could not load the menu. Please try again or ask staff.');
            setStep('error');
        }
    };

    // Cart lines: one per item AND choice set, so "3 wings" and "6 wings" are
    // separate lines with their own price.
    const addLine = useCallback((item, { customizations = {}, itemQuantities = {}, unit, qty = 1 } = {}) => {
        const key = `${item.id}|${JSON.stringify(customizations)}`;
        setCart(prev => {
            const existing = prev.find(c => c.key === key);
            if (existing) return prev.map(c => c.key === key ? { ...c, qty: c.qty + qty } : c);
            return [...prev, { key, id: item.id, name: item.name, price: unit ?? tablePrice(item), qty, customizations, itemQuantities, summary: choiceSummary(customizations) }];
        });
    }, []);

    const addToCart = useCallback((item) => {
        if (hasOptions(item)) { setPicking(item); return; }
        addLine(item);
    }, [addLine]);

    const changeLine = useCallback((key, delta) => {
        setCart(prev => prev.flatMap(c => {
            if (c.key !== key) return [c];
            const qty = c.qty + delta;
            return qty <= 0 ? [] : [{ ...c, qty }];
        }));
    }, []);

    /** Menu "-" for a plain item; items with options are changed in the cart. */
    const removeFromCart = useCallback((itemId) => {
        const line = [...cart].reverse().find(c => c.id === itemId);
        if (line) changeLine(line.key, -1);
    }, [cart, changeLine]);

    const getQty = (itemId) => cart.filter(c => c.id === itemId).reduce((s, c) => s + c.qty, 0);

    const cartTotal = cart.reduce((s, c) => s + c.price * c.qty, 0);
    const cartCount = cart.reduce((s, c) => s + c.qty, 0);

    // Items outside their time windows are hidden, re-checked every minute.
    // tableCreateOrder enforces the same.
    const [qrNow, setQrNow] = useState(() => new Date());
    useEffect(() => {
        const t = setInterval(() => setQrNow(new Date()), 60 * 1000);
        return () => clearInterval(t);
    }, []);
    // Item times run on the restaurant's own clock (UK unless its country says otherwise).
    const qrTz = restaurantTz(restaurant);
    const inHoursItems = useMemo(() => menuItems.filter(i => inHours(i, qrNow, qrTz)), [menuItems, qrNow, qrTz]);

    const filteredItems = inHoursItems.filter(item => {
        const matchCat = activeCategory === 'all' || item.category === activeCategory;
        const matchSearch = !search || item.name.toLowerCase().includes(search.toLowerCase()) || item.description?.toLowerCase().includes(search.toLowerCase());
        return matchCat && matchSearch;
    });

    const placeOrder = async () => {
        if (cart.length === 0) return;
        setSubmitting(true);
        try {
            setErrorMsg('');
            const orderItems = cart.map(c => ({
                menu_item_id: c.id,
                name: c.name,
                price: c.price,
                quantity: c.qty,
                customizations: c.customizations || {},
                itemQuantities: c.itemQuantities || {},
            }));

            // SECURITY: No direct entity write. This page is public and
            // unauthenticated, so client-supplied prices cannot be trusted -
            // tableCreateOrder recomputes every price from the live menu,
            // verifies the table belongs to this restaurant, and refuses to
            // mark anything as paid. See base44/functions/tableCreateOrder.
            const response = await base44.functions.invoke('tableCreateOrder', {
                restaurant_id: restaurantId,
                table_id: tableId,
                items: orderItems,
                notes,
            });
            const result = response?.data ?? response;
            if (!result?.success) {
                setErrorMsg(result?.error || 'Could not place your order. Please ask a member of staff.');
                setSubmitting(false);
                return;
            }
            const order = result.order;

            setOrderId(order.id);
            setStep('success');
        } catch (e) {
            // Use the page's own error UI rather than a native alert(): on a
            // customer's phone a browser dialog is jarring and, in some in-app
            // browsers, suppressed entirely - leaving no feedback at all.
            setErrorMsg('Could not place your order. Please try again or ask a member of staff.');
        } finally {
            setSubmitting(false);
        }
    };

    // ── Loading ──
    // Prices in this restaurant's currency (src/lib/money.js); UK shops show £ as before.
    const money = (amount) => formatMoney(amount, restaurant);
    // Said on the menu, before anything is ordered; staff add it when the guests pay.
    const serviceRate = tableChargeRate(table, restaurant);
    const serviceNote = serviceRate > 0 && `A ${percentText(serviceRate)} service charge is added to the bill at this table.`;
    if (step === 'loading') return (
        <div className="min-h-screen bg-orange-50 flex items-center justify-center">
            <div className="text-center">
                <div className="w-16 h-16 border-4 border-orange-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
                <p className="text-gray-600 font-medium">Loading menu…</p>
            </div>
        </div>
    );

    // ── Error ──
    if (step === 'error') return (
        <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
            <div className="text-center max-w-sm">
                <div className="text-5xl mb-4">❌</div>
                <h2 className="text-xl font-bold text-gray-800 mb-2">Something went wrong</h2>
                <p className="text-gray-500">{errorMsg}</p>
            </div>
        </div>
    );

    // ── Success ──
    if (step === 'success') return (
        <div className="min-h-screen bg-green-50 flex items-center justify-center p-6">
            <div className="text-center max-w-sm">
                <CheckCircle className="w-20 h-20 text-green-500 mx-auto mb-4" />
                <h2 className="text-2xl font-bold text-gray-800 mb-2">Order Placed!</h2>
                <p className="text-gray-500 mb-1">
                    Your order has been sent to the kitchen for <strong>{table?.table_number}</strong>.
                </p>
                <p className="text-gray-400 text-sm mb-6">Staff will bring your food shortly.</p>
                <div className="bg-white rounded-2xl border border-green-200 p-4 text-left space-y-2 mb-6">
                    {cart.map(c => (
                        <div key={c.key} className="flex justify-between text-sm">
                            <span>{c.qty}× {c.name}{c.summary ? <span className="block text-xs text-gray-500">{c.summary}</span> : null}</span>
                            <span className="text-gray-500">{money((c.price * c.qty))}</span>
                        </div>
                    ))}
                    <div className="border-t pt-2 flex justify-between font-semibold">
                        <span>Total</span>
                        <span>{money(cartTotal)}</span>
                    </div>
                </div>
                <Button
                    className="w-full bg-orange-500 hover:bg-orange-600"
                    onClick={() => { setCart([]); setNotes(''); setStep('menu'); }}
                >
                    Order More Items
                </Button>
            </div>
        </div>
    );

    // ── Cart / Confirm ──
    if (step === 'cart') return (
        <div className="min-h-screen bg-gray-50 flex flex-col">
            {/* Header */}
            <div className="bg-white border-b px-4 py-4 flex items-center gap-3 sticky top-0 z-10">
                <button onClick={() => setStep('menu')} className="p-2 rounded-full hover:bg-gray-100">
                    <X className="h-5 w-5" />
                </button>
                <div>
                    <h1 className="font-bold text-lg text-gray-900">Your Order</h1>
                    <p className="text-xs text-gray-500">{table?.table_number} · {restaurant?.name}</p>
                </div>
            </div>

            <div className="flex-1 p-4 space-y-3 overflow-y-auto">
                {cart.map(c => (
                    <div key={c.key} className="bg-white rounded-xl border border-gray-200 p-4 flex items-center gap-3">
                        <div className="flex-1 min-w-0">
                            <p className="font-semibold text-gray-900">{c.name}</p>
                            {c.summary && <p className="text-xs text-gray-600 mt-0.5">{c.summary}</p>}
                            <p className="text-sm text-gray-500">{money(c.price)} each</p>
                        </div>
                        <div className="flex items-center gap-2">
                            <button onClick={() => changeLine(c.key, -1)} className="w-8 h-8 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center hover:bg-orange-200">
                                <Minus className="h-4 w-4" />
                            </button>
                            <span className="w-6 text-center font-semibold">{c.qty}</span>
                            <button onClick={() => changeLine(c.key, 1)} className="w-8 h-8 rounded-full bg-orange-500 text-white flex items-center justify-center hover:bg-orange-600">
                                <Plus className="h-4 w-4" />
                            </button>
                        </div>
                        <p className="w-16 text-right font-semibold text-gray-900">{money((c.price * c.qty))}</p>
                    </div>
                ))}

                <div className="bg-white rounded-xl border border-gray-200 p-4">
                    <label className="text-sm font-medium text-gray-700 block mb-2">Special requests / allergies</label>
                    <textarea
                        className="w-full border border-gray-200 rounded-lg p-3 text-sm resize-none h-24 focus:outline-none focus:ring-2 focus:ring-orange-400"
                        placeholder="e.g. No onions, extra sauce, nut allergy…"
                        value={notes}
                        onChange={e => setNotes(e.target.value)}
                    />
                </div>
            </div>

            {/* Footer */}
            <div className="bg-white border-t p-4 safe-area-bottom">
                {/* Inline failure message. Switching to the full error screen
                    would discard the customer's cart, so problems are surfaced
                    here where they can simply retry. */}
                {errorMsg && (
                    <div className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
                        {errorMsg}
                    </div>
                )}
                <div className="flex justify-between mb-3">
                    <span className="text-gray-600">Total</span>
                    <span className="text-xl font-bold text-gray-900">{money(cartTotal)}</span>
                </div>
                {serviceNote && <p role="note" className="-mt-1 mb-3 text-sm text-gray-600">{serviceNote} That is {money(serviceChargeOn(cartTotal, serviceRate, wholeMoney(restaurant)))} on this order.</p>}
                <Button
                    className="w-full bg-orange-500 hover:bg-orange-600 h-14 text-lg font-semibold"
                    onClick={placeOrder}
                    disabled={submitting}
                >
                    {submitting ? 'Placing Order…' : 'Place Order'}
                </Button>
                <p className="text-xs text-center text-gray-400 mt-2">Payment will be handled by staff at the table</p>
            </div>
        </div>
    );

    // ── Menu ──
    return (
        <div className="min-h-screen bg-gray-50 flex flex-col">
            {/* Header */}
            <div className="bg-white border-b sticky top-0 z-10">
                <div className="px-4 pt-4 pb-3">
                    <div className="flex items-center justify-between mb-1">
                        {restaurant?.logo_url ? (
                            <img src={restaurant.logo_url} alt={restaurant.name} className="h-10 w-10 rounded-xl object-cover" />
                        ) : (
                            <span className="text-2xl">🍽️</span>
                        )}
                        <Badge className="bg-orange-100 text-orange-700 border-0">📍 {table?.table_number}</Badge>
                    </div>
                    <h1 className="text-xl font-bold text-gray-900">{restaurant?.name}</h1>
                    <p className="text-sm text-gray-500">Dine-in menu · Pay at table</p>
                    {serviceNote && <p role="note" className="mt-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm font-medium text-amber-900">{serviceNote}</p>}

                    {/* Search */}
                    <div className="relative mt-3">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <input
                            className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-gray-50"
                            placeholder="Search menu…"
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                        />
                    </div>
                </div>

                {/* Category tabs */}
                <div className="flex gap-2 px-4 pb-3 overflow-x-auto scrollbar-hide">
                    {categories.map(cat => (
                        <button
                            key={cat}
                            onClick={() => setActiveCategory(cat)}
                            className={`flex-shrink-0 px-4 py-1.5 rounded-full text-sm font-medium transition-colors capitalize ${
                                activeCategory === cat
                                    ? 'bg-orange-500 text-white'
                                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                        >
                            {cat === 'all' ? 'All' : cat}
                        </button>
                    ))}
                </div>
            </div>

            {/* Menu Items */}
            <div className="flex-1 p-4 pb-32 space-y-3">
                {filteredItems.length === 0 && (
                    <div className="text-center py-16 text-gray-400">
                        <p className="text-lg">No items found</p>
                    </div>
                )}
                {filteredItems.map(item => (
                    <div key={item.id} className="bg-white rounded-2xl border border-gray-200 overflow-hidden flex">
                        {item.image_url && (
                            <img src={item.image_url} alt={item.name} className="w-24 h-24 object-cover flex-shrink-0" />
                        )}
                        <div className="flex-1 p-3 flex flex-col justify-between min-w-0">
                            <div>
                                <div className="flex items-center gap-1 flex-wrap mb-0.5">
                                    {item.is_popular && <span className="text-[10px] bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded-full font-medium">Popular</span>}
                                    {item.is_vegetarian && <span className="text-[10px] bg-green-100 text-green-600 px-1.5 py-0.5 rounded-full font-medium">Veg</span>}
                                    {item.is_spicy && <span className="text-[10px] bg-red-100 text-red-600 px-1.5 py-0.5 rounded-full font-medium">🌶 Spicy</span>}
                                </div>
                                <p className="font-semibold text-gray-900 text-sm leading-tight">{item.name}</p>
                                {item.description && <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{item.description}</p>}
                            </div>
                            <div className="flex items-center justify-between mt-2">
                                <span className="font-bold text-gray-900">{(() => { const fp = fromPrice(item); return `${fp.from ? 'from ' : ''}${money(fp.amount)}`; })()}</span>
                                {getQty(item.id) === 0 || hasOptions(item) ? (
                                    <span className="flex items-center gap-2">
                                        {getQty(item.id) > 0 && <span className="text-xs font-bold text-orange-600">{getQty(item.id)} in order</span>}
                                        <button
                                            onClick={() => addToCart(item)}
                                            aria-label={`Add ${item.name}`}
                                            className="w-8 h-8 rounded-full bg-orange-500 text-white flex items-center justify-center hover:bg-orange-600 flex-shrink-0"
                                        >
                                            <Plus className="h-4 w-4" />
                                        </button>
                                    </span>
                                ) : (
                                    <div className="flex items-center gap-2">
                                        <button onClick={() => removeFromCart(item.id)} className="w-7 h-7 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center hover:bg-orange-200">
                                            <Minus className="h-3.5 w-3.5" />
                                        </button>
                                        <span className="w-5 text-center text-sm font-bold">{getQty(item.id)}</span>
                                        <button onClick={() => addToCart(item)} className="w-7 h-7 rounded-full bg-orange-500 text-white flex items-center justify-center hover:bg-orange-600">
                                            <Plus className="h-3.5 w-3.5" />
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            {picking && (
                <TableItemOptions
                    item={picking}
                    money={money}
                    onClose={() => setPicking(null)}
                    onAdd={(sel) => { addLine(picking, sel); setPicking(null); }}
                />
            )}

            {/* Floating Cart Button */}
            {cartCount > 0 && (
                <div className="fixed bottom-6 left-4 right-4 z-20">
                    <button
                        onClick={() => setStep('cart')}
                        className="w-full bg-orange-500 hover:bg-orange-600 text-white rounded-2xl p-4 flex items-center justify-between shadow-xl shadow-orange-200 transition-all active:scale-[0.98]"
                    >
                        <span className="bg-orange-600 text-white text-sm font-bold w-7 h-7 rounded-full flex items-center justify-center">
                            {cartCount}
                        </span>
                        <span className="font-semibold text-lg">View Order</span>
                        <span className="font-bold text-lg">{money(cartTotal)}</span>
                    </button>
                </div>
            )}
        </div>
    );
}