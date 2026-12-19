import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useMoney } from '@/lib/MoneyContext';
import { getMoneyLimits } from '@/lib/region';
import { choicesText } from '@/lib/orderDesign';

export default function CheckoutOrderSummary({
    cart, restaurantName, subtotal, orderType, deliveryFee, zoneAvailable, tiered, zoneMinimum,
    smallOrderSurcharge, discount, appliedCoupons, appliedPromotions, total, minimumOrder,
    restaurant, pointsPerPound, design
}) {
    const { money } = useMoney();
    if (design === 'tiles') {
        const row = (label, value, tone = '') => (
            <div className={`flex justify-between gap-3 text-[15px] font-semibold ${tone || 'text-pos-muted'}`}>
                <span>{label}</span><span className="tabular-nums text-right">{value}</span>
            </div>
        );
        const reduced = zoneAvailable && tiered?.enabled && (tiered.lower_minimum ?? 0) > 0 && subtotal >= tiered.lower_minimum && subtotal < zoneMinimum;
        const points = Math.floor((total / getMoneyLimits(restaurant).loyaltySpendPerPoint) * pointsPerPound * (restaurant?.loyalty_points_multiplier || 1));
        return (
            <aside aria-label="Your order" className="md:sticky md:top-24 rounded-3xl bg-pos-surface border border-pos-line p-5 flex flex-col gap-4 text-pos-text">
                <div>
                    <h2 className="text-[19px] font-extrabold">Your order</h2>
                    {restaurantName && <p className="text-[13px] font-semibold text-pos-muted">{restaurantName}</p>}
                </div>
                <ul className="flex flex-col gap-3">
                    {cart.map((item, idx) => {
                        const choices = item.is_category_deal && item.selected_items
                            ? item.selected_items.map(si => si.name).join(', ')
                            : choicesText(item.customizations, item.itemQuantities);
                        return (
                            <li key={`${item.menu_item_id}-${idx}`} className="flex gap-3">
                                {item.image_url
                                    ? <img src={item.image_url} alt="" loading="lazy" className="w-12 h-12 rounded-xl object-cover flex-shrink-0 bg-pos-ground" />
                                    : <span aria-hidden="true" className="w-12 h-12 rounded-xl bg-pos-ground flex-shrink-0" />}
                                <div className="flex-1 min-w-0">
                                    <div className="flex justify-between gap-2 text-[15px] font-bold">
                                        <span className="min-w-0">{Number(item.quantity || 1)}× {String(item.name || '')}</span>
                                        <span className="tabular-nums">{money(Number(item.price || 0) * Number(item.quantity || 1))}</span>
                                    </div>
                                    {choices && <p className="mt-0.5 text-[13px] leading-snug text-pos-muted">{choices}</p>}
                                </div>
                            </li>
                        );
                    })}
                </ul>
                <div className="border-t border-pos-line pt-3 flex flex-col gap-1.5">
                    {row('Subtotal', money(subtotal))}
                    {orderType === 'delivery' && row(reduced ? 'Delivery (reduced rate)' : 'Delivery', deliveryFee === 0 ? 'Free' : money(deliveryFee))}
                    {orderType === 'collection' && row('Collection', 'Free')}
                    {smallOrderSurcharge > 0 && row('Small order fee', money(smallOrderSurcharge))}
                    {(appliedCoupons || []).map(c => <React.Fragment key={c.id}>{row(`Coupon ${String(c.code || '')}`, `−${money(Number(c.discount || 0))}`, 'pos-tint-green pos-tile-ink')}</React.Fragment>)}
                    {(appliedPromotions || []).map(p => <React.Fragment key={p.id}>{row(String(p.name || 'Offer'), `−${money(Number(p.discount || 0))}`, 'pos-tint-purple pos-tile-ink')}</React.Fragment>)}
                    <div className="flex justify-between text-[19px] font-extrabold pt-2"><span>Total</span><span className="tabular-nums">{money(total)}</span></div>
                </div>
                {reduced && (
                    <p className="pos-tint-amber pos-tile-tint pos-tile-ink rounded-[14px] px-3 py-2.5 text-sm font-bold">
                        Add {money(zoneMinimum - subtotal)} more for standard delivery
                    </p>
                )}
                {smallOrderSurcharge > 0 && <p className="text-[13px] text-pos-muted">Orders under {money(minimumOrder)} have a small order fee.</p>}
                {restaurant?.loyalty_program_enabled !== false && points > 0 && (
                    <p className="pos-tint-orange pos-tile-tint pos-tile-ink rounded-[14px] px-3 py-2.5 text-sm font-bold">You'll earn {points} points with this order</p>
                )}
            </aside>
        );
    }
    return (
        <Card className="sticky top-24">
            <CardHeader>
                <CardTitle>Order Summary</CardTitle>
                {restaurantName && (
                    <p className="text-sm text-gray-500">from {restaurantName}</p>
                )}
            </CardHeader>
            <CardContent className="space-y-4">
                {cart.map((item, idx) => (
                    <div key={`${item.menu_item_id}-${idx}`}>
                        <div className="flex justify-between">
                            <div className="flex gap-2 flex-1">
                                <span className="text-gray-500">{item.quantity}x</span>
                                <div className="flex-1">
                                    <span>{String(item.name || '')}</span>
                                    {item.customizations && Object.keys(item.customizations).length > 0 && (
                                        <div className="text-xs text-gray-500 mt-1">
                                            {Object.entries(item.customizations)
                                                .map(([key, value]) => {
                                                    if (!value || (Array.isArray(value) && value.length === 0)) return null;
                                                    if (typeof value === 'object' && !Array.isArray(value)) {
                                                        if (value && 'selection' in value) {
                                                            return <div key={key}>{key.replace(/_/g, ' ')}: {String(value.selection || '')}</div>;
                                                        }
                                                        return null;
                                                    }
                                                    const displayValue = Array.isArray(value) ? value.join(', ') : String(value);
                                                    return <div key={key}>{key.replace(/_/g, ' ')}: {displayValue}</div>;
                                                })
                                                .filter(Boolean)
                                            }
                                        </div>
                                    )}
                                </div>
                            </div>
                            <span className="font-medium">{money((Number(item.price || 0) * Number(item.quantity || 1)))}</span>
                        </div>
                    </div>
                ))}

                <div className="border-t pt-4 space-y-2">
                    <div className="flex justify-between text-gray-600">
                        <span>Subtotal</span>
                        <span>{money(subtotal)}</span>
                    </div>
                    {orderType === 'delivery' && (
                        <>
                            <div className="flex justify-between text-gray-600">
                                <span>
                                    Delivery Fee
                                    {zoneAvailable && tiered?.enabled && (tiered.lower_minimum ?? 0) > 0 && subtotal >= tiered.lower_minimum && subtotal < zoneMinimum && (
                                        <span className="text-xs text-amber-600 ml-1">(reduced rate)</span>
                                    )}
                                </span>
                                <span>{deliveryFee === 0 ? 'FREE' : `${money(deliveryFee)}`}</span>
                            </div>
                            {zoneAvailable && tiered?.enabled && (tiered.lower_minimum ?? 0) > 0 && subtotal >= tiered.lower_minimum && subtotal < zoneMinimum && (
                                <div className="text-xs text-amber-600 bg-amber-50 rounded p-2">
                                    Add {money((zoneMinimum - subtotal))} more to reach the zone minimum for standard delivery
                                </div>
                            )}
                        </>
                    )}
                    {orderType === 'collection' && (
                        <div className="flex justify-between text-green-600 font-semibold">
                            <span>🏪 Collection Discount</span>
                            <span>FREE</span>
                        </div>
                    )}
                    {smallOrderSurcharge > 0 && (
                        <div className="flex justify-between text-orange-600">
                            <span>Small Order Fee</span>
                            <span>{money(smallOrderSurcharge)}</span>
                        </div>
                    )}
                    {appliedCoupons && appliedCoupons.length > 0 && appliedCoupons.map((coupon) => (
                        <div key={coupon.id} className="flex justify-between text-green-600">
                            <span>Coupon ({String(coupon.code || '')})</span>
                            <span>-{money(Number(coupon.discount || 0))}</span>
                        </div>
                    ))}
                    {appliedPromotions && appliedPromotions.length > 0 && appliedPromotions.map((promo) => (
                        <div key={promo.id} className="flex justify-between text-purple-600">
                            <span>Promo ({String(promo.name || '')})</span>
                            <span>-{money(Number(promo.discount || 0))}</span>
                        </div>
                    ))}
                    <div className="flex justify-between font-bold text-lg pt-2 border-t">
                        <span>Total</span>
                        <span>{money(total)}</span>
                    </div>
                    {restaurant?.loyalty_program_enabled !== false && (
                        <div className="flex justify-between text-orange-600 text-sm pt-2">
                            <span>🎁 You'll earn</span>
                            <span className="font-semibold">{Math.floor((total / getMoneyLimits(restaurant).loyaltySpendPerPoint) * pointsPerPound * (restaurant?.loyalty_points_multiplier || 1))} pts</span>
                        </div>
                    )}
                    {smallOrderSurcharge > 0 && (
                        <div className="text-xs text-gray-500 pt-1">
                            * Minimum order: {money(minimumOrder)}
                        </div>
                    )}
                </div>
            </CardContent>
        </Card>
    );
}