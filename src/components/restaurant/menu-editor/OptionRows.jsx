import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useMoney } from '@/lib/MoneyContext';
import OptionPriceInput from './OptionPriceInput';
import { INPUT, SECONDARY } from './fieldStyles';

/** The choices in one option group: name, online price and (outside a meal) in-store price. */
export default function OptionRows({ options = [], onChange, withPosPrice = true, canAdd = true, placeholder = 'Choice, e.g. Extra cheese' }) {
    const { symbol } = useMoney();
    const patch = (i, change) => onChange(options.map((o, j) => (j === i ? { ...o, ...change } : o)));
    const blank = () => (withPosPrice ? { label: '', price: 0, pos_price: undefined } : { label: '', price: 0 });
    const cols = withPosPrice ? 'grid-cols-[1fr_1fr_44px] sm:grid-cols-[1fr_112px_112px_44px]' : 'grid-cols-[1fr_112px_44px]';

    return (
        <div>
            {options.length > 0 && (
                <div className={`hidden sm:grid ${cols} gap-2 mb-1.5 text-xs font-medium text-pos-muted`}>
                    <span>Choice</span>
                    <span>{withPosPrice ? 'Online price' : 'Extra price'}</span>
                    {withPosPrice && <span>In-store price</span>}
                    <span />
                </div>
            )}
            <div className="space-y-3 sm:space-y-2">
                {options.map((opt, i) => (
                    <div key={i} className={`grid ${cols} gap-2 items-center`}>
                        <Input
                            aria-label={`Choice ${i + 1} name`}
                            placeholder={placeholder}
                            value={opt.label}
                            onChange={(e) => patch(i, { label: e.target.value })}
                            className={`${INPUT} ${withPosPrice ? 'col-span-3 sm:col-span-1' : ''}`}
                        />
                        <OptionPriceInput
                            aria-label={`Choice ${i + 1} ${withPosPrice ? 'online' : 'extra'} price`}
                            symbol={symbol}
                            prefixLabel={withPosPrice ? 'Online' : undefined}
                            value={opt.price}
                            onChange={(price) => patch(i, { price })}
                        />
                        {withPosPrice && (
                            <OptionPriceInput
                                allowSame
                                aria-label={`Choice ${i + 1} in-store price`}
                                symbol={symbol}
                                prefixLabel="In store"
                                value={opt.pos_price}
                                onChange={(pos_price) => patch(i, { pos_price })}
                            />
                        )}
                        <Button type="button" size="icon" variant="ghost" aria-label={`Remove choice ${i + 1}`}
                            onClick={() => onChange(options.filter((_, j) => j !== i))}
                            className="text-pos-muted hover:text-red-700 hover:bg-red-50">
                            <Trash2 />
                        </Button>
                    </div>
                ))}
            </div>
            {canAdd && <div className="flex gap-2 mt-3">
                <Button type="button" variant="outline" className={SECONDARY} onClick={() => onChange([...options, blank()])}>
                    <Plus /> Add choice
                </Button>
                {withPosPrice && (
                    <Button type="button" variant="ghost" className="rounded-lg text-pos-muted" onClick={() => onChange([...options, blank(), blank(), blank()])}>
                        Add 3
                    </Button>
                )}
            </div>}
        </div>
    );
}
