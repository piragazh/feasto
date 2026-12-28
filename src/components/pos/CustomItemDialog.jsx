import React, { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { base44 } from '@/api/base44Client';
import { useQuery } from '@tanstack/react-query';
import OnScreenKeyboard from './OnScreenKeyboard';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';
import { getRegion } from '@/lib/region';
import { typePrice, cleanPrice } from '@/lib/price-typing';

export default function CustomItemDialog({ open, onClose, onAdd, restaurantId, posTheme = 'dark' }) {
    const { prefix, symbol, country } = useMoney();
    const { wholeMoney } = getRegion(country);
    const startOver = useRef(false);   // the next price key replaces a price already there
    const isDark = posTheme === 'dark';
    const v2 = usePosV2();
    const [itemName, setItemName] = useState('');
    const [itemPrice, setItemPrice] = useState('');
    const [showKeyboard, setShowKeyboard] = useState(false);
    const [activeInput, setActiveInput] = useState(null);
    const [activeTab, setActiveTab] = useState(null);

    const { data: restaurant } = useQuery({
        queryKey: ['restaurant', restaurantId],
        queryFn: async () => {
            const restaurants = await base44.entities.Restaurant.filter({ id: restaurantId });
            return restaurants[0];
        },
        enabled: !!restaurantId,
    });

    const allItems = restaurant?.custom_pos_items || [];

    // Group items by category
    const grouped = allItems.reduce((acc, item) => {
        const cat = item.category || 'General';
        if (!acc[cat]) acc[cat] = [];
        acc[cat].push(item);
        return acc;
    }, {});
    const categories = Object.keys(grouped);
    const currentTab = activeTab && grouped[activeTab] ? activeTab : categories[0] || null;
    const quickItems = currentTab ? grouped[currentTab] : allItems;

    const handleAdd = () => {
        const price = parseFloat(itemPrice);
        if (!itemName.trim() || !itemPrice || isNaN(price) || price <= 0) {
            return;
        }

        const customItem = {
            id: `custom-${Date.now()}`,
            menu_item_id: `custom-${Date.now()}`,
            name: itemName.trim(),
            price: price,
            quantity: 1,
            customizations: {},
            isCustomItem: true
        };

        onAdd(customItem);
        setItemName('');
        setItemPrice('');
        onClose();
    };

    // New POS design: the till's tokens; quick items as tiles, 56px fields and actions.
    const dlg = v2 ? 'pos-sheet bg-pos-surface border-pos-line text-pos-text p-6' : isDark ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200 text-gray-900';
    const labelCls = v2 ? 'text-pos-muted text-sm font-bold' : isDark ? 'text-white' : 'text-gray-900';
    const inputCls = v2 ? 'bg-pos-ground border-pos-line text-pos-text !h-14 !text-xl font-bold rounded-xl' : isDark ? 'bg-gray-700 border-gray-600 text-white' : 'bg-gray-50 border-gray-300 text-gray-900';
    const inactTabCls = v2 ? 'bg-pos-ground text-pos-text hover:bg-pos-line' : isDark ? 'bg-gray-700 text-gray-300 hover:bg-gray-600' : 'bg-gray-100 text-gray-600 hover:bg-gray-200';
    const quickBtnCls = v2 ? 'bg-pos-surface hover:bg-pos-ground text-pos-text border border-pos-line !h-16 rounded-xl' : isDark ? 'bg-gray-700 hover:bg-gray-600 text-white border border-gray-600' : 'bg-gray-100 hover:bg-gray-200 text-gray-900 border border-gray-200';
    const cancelCls = v2 ? 'pos-sheet-cta bg-pos-ground hover:bg-pos-line text-pos-text border-pos-line' : isDark ? 'bg-gray-700 hover:bg-gray-600 text-white border-gray-600' : 'bg-gray-100 hover:bg-gray-200 text-gray-900 border-gray-300';

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent className={`${dlg} ${v2 ? 'max-w-lg' : 'max-w-md'} max-h-[85dvh] overflow-y-auto`}>
                <DialogHeader>
                    <DialogTitle className={`${labelCls} text-xl`}>Add Custom Item</DialogTitle>
                    <DialogDescription>Enter the item name and price to add to the cart</DialogDescription>
                </DialogHeader>

                <div className="space-y-4 py-4">
                    {allItems.length > 0 && (
                    <div>
                        <Label className={`${labelCls} mb-2`}>Quick Add</Label>

                        {categories.length > 1 && (
                            <div className="flex gap-1.5 mb-3 flex-wrap">
                                {categories.map(cat => (
                                    <button
                                        key={cat}
                                        onClick={() => setActiveTab(cat)}
                                        className={`${v2 ? 'h-11 px-4 text-sm font-bold' : 'px-3 py-1.5 text-xs font-semibold'} rounded-xl transition-all ${
                                            currentTab === cat ? 'bg-accent-500 text-white' : inactTabCls
                                        }`}
                                    >
                                        {cat}
                                    </button>
                                ))}
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                            {quickItems.map((item, idx) => (
                                <Button
                                    key={idx}
                                    onClick={() => {
                                        setItemName(item.name);
                                        setItemPrice(typeof item.price === 'number' ? item.price.toFixed(2) : item.price);
                                    }}
                                    className={`${quickBtnCls} h-auto py-3`}
                                >
                                    <div className="text-left w-full">
                                        <div className={v2 ? 'text-base font-bold truncate' : 'text-sm font-medium'}>{item.name}</div>
                                        <div className={v2 ? 'text-sm font-extrabold text-accent-500 tabular-nums' : 'text-xs text-accent-400'}>
                                            {prefix}{typeof item.price === 'number' ? item.price.toFixed(2) : item.price}
                                        </div>
                                    </div>
                                </Button>
                            ))}
                        </div>
                    </div>
                    )}

                    <div>
                        <Label className={`${labelCls} mb-2`}>Item Name</Label>
                        <Input
                            value={itemName}
                            onChange={(e) => setItemName(e.target.value)}
                            onFocus={() => {
                                setShowKeyboard(true);
                                setActiveInput('name');
                            }}
                            placeholder="e.g., Delivery Charge"
                            className={`${inputCls} text-lg h-12`}
                        />
                    </div>

                    <div>
                        <Label className={`${labelCls} mb-2`}>Price ({symbol})</Label>
                        <Input
                            type="text"
                            inputMode={wholeMoney ? 'numeric' : 'decimal'}
                            value={itemPrice}
                            onChange={(e) => { startOver.current = false; setItemPrice(cleanPrice(e.target.value, wholeMoney)); }}
                            onFocus={() => {
                                setShowKeyboard(true);
                                setActiveInput('price');
                                startOver.current = !!itemPrice;
                            }}
                            placeholder="0.00"
                            className={`${inputCls} text-lg h-12`}
                        />
                    </div>
                </div>

                <div className="flex gap-2">
                    <Button onClick={onClose} variant="outline" className={`flex-1 ${cancelCls}`}>
                        Cancel
                    </Button>
                    <Button
                        onClick={handleAdd}
                        disabled={!itemName.trim() || !itemPrice || isNaN(parseFloat(itemPrice)) || parseFloat(itemPrice) <= 0}
                        className={`flex-1 bg-accent-500 hover:bg-accent-600 text-white disabled:opacity-50 ${v2 ? 'pos-sheet-cta' : ''}`}
                    >
                        Add to Cart
                    </Button>
                </div>

                {showKeyboard && (
                    <OnScreenKeyboard
                        onKeyPress={(key) => {
                            if (activeInput === 'name') {
                                setItemName(prev => prev + key);
                            } else if (activeInput === 'price') {
                                const from = startOver.current ? '' : itemPrice;
                                startOver.current = false;
                                setItemPrice(typePrice(from, key, wholeMoney));
                            }
                        }}
                        onBackspace={() => {
                            if (activeInput === 'name') {
                                setItemName(prev => prev.slice(0, -1));
                            } else if (activeInput === 'price') {
                                startOver.current = false;
                                setItemPrice(prev => prev.slice(0, -1));
                            }
                        }}
                        onSpace={() => {
                            if (activeInput === 'name') {
                                setItemName(prev => prev + ' ');
                            }
                        }}
                        onClose={() => setShowKeyboard(false)}
                        isDark={isDark}
                        numbers={activeInput === 'price'}
                        decimal={!wholeMoney}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}