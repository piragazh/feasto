import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { CreditCard, Wallet, DollarSign, Banknote, Check } from 'lucide-react';
import { POS_FOCUS } from '@/lib/posDesign';

// acceptsCard: false where the restaurant's country has no card provider yet
// (src/lib/region.js hasCardPayments). Default true = the screen as it was.
export default function PaymentMethods({ selectedMethod, onMethodChange, acceptsCash = true, acceptsCard = true, design }) {
    if (design === 'tiles') {
        const tile = (value, tint, Icon, title, note) => {
            const on = selectedMethod === value;
            return (
                <button key={value} type="button" role="radio" aria-checked={on} onClick={() => onMethodChange(value)}
                    className={`pos-tint-${tint} ${POS_FOCUS} relative flex-1 min-h-[112px] rounded-[20px] p-4 flex flex-col items-start gap-2 text-left transition-colors ${on ? 'pos-tile-chosen' : 'pos-tile-tint text-pos-text'}`}>
                    <span className={`w-11 h-11 rounded-[14px] flex items-center justify-center ${on ? 'bg-white/20' : 'bg-pos-surface pos-tile-ink'}`}><Icon className="h-6 w-6" aria-hidden="true" /></span>
                    <span className="text-[17px] font-extrabold leading-tight">{title}</span>
                    <span className={`text-[13px] font-semibold ${on ? '' : 'text-pos-muted'}`}>{note}</span>
                    {on && <Check className="absolute top-4 right-4 h-5 w-5" strokeWidth={3} aria-hidden="true" />}
                </button>
            );
        };
        return (
            <section aria-labelledby="pay-how" className="rounded-3xl bg-pos-surface border border-pos-line p-5">
                <h2 id="pay-how" className="text-[19px] font-extrabold text-pos-text mb-3">How would you like to pay?</h2>
                {acceptsCard || acceptsCash ? (
                    <div role="radiogroup" aria-labelledby="pay-how" className="flex gap-3 flex-wrap">
                        {acceptsCard && tile('card', 'blue', CreditCard, 'Card', 'Pay now, securely')}
                        {acceptsCash && tile('cash', 'green', Banknote, 'Cash', 'Pay when it arrives')}
                    </div>
                ) : (
                    <p className="text-sm text-pos-muted p-4 rounded-2xl bg-pos-ground">This restaurant isn't taking online payments right now. Please contact the restaurant to order.</p>
                )}
            </section>
        );
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Wallet className="h-5 w-5 text-orange-500" />
                    Payment Method
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <RadioGroup value={selectedMethod} onValueChange={onMethodChange}>
                    <div className="space-y-3">
                        {/* Card Payment */}
                        {acceptsCard && (
                        <div className="flex items-center space-x-3 p-4 border rounded-lg hover:bg-gray-50 cursor-pointer">
                            <RadioGroupItem value="card" id="card" />
                            <Label htmlFor="card" className="flex items-center gap-3 cursor-pointer flex-1">
                                <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
                                    <CreditCard className="h-5 w-5 text-blue-600" />
                                </div>
                                <div>
                                    <p className="font-medium">Credit / Debit Card</p>
                                    <p className="text-sm text-gray-500">Pay securely with your card</p>
                                </div>
                            </Label>
                        </div>
                        )}

                        {/* Cash on Delivery */}
                        {acceptsCash && (
                            <div className="flex items-center space-x-3 p-4 border rounded-lg hover:bg-gray-50 cursor-pointer">
                                <RadioGroupItem value="cash" id="cash" />
                                <Label htmlFor="cash" className="flex items-center gap-3 cursor-pointer flex-1">
                                    <div className="w-10 h-10 bg-green-100 rounded-full flex items-center justify-center">
                                        <DollarSign className="h-5 w-5 text-green-600" />
                                    </div>
                                    <div>
                                        <p className="font-medium">Cash on Delivery</p>
                                        <p className="text-sm text-gray-500">Pay when you receive your order</p>
                                    </div>
                                </Label>
                            </div>
                        )}

                        {/* Nothing to choose (no card provider here and cash switched off) */}
                        {!acceptsCard && !acceptsCash && (
                            <p className="text-sm text-gray-600 p-4 border rounded-lg bg-gray-50">
                                This restaurant isn't taking online payments right now. Please contact the restaurant to order.
                            </p>
                        )}
                    </div>
                </RadioGroup>
            </CardContent>
        </Card>
    );
}