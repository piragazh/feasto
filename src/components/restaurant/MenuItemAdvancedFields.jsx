import React, { useState } from 'react';
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Check, Clock, AlertTriangle, Sparkles, Loader2 } from 'lucide-react';
import { base44 } from "@/api/base44Client";
import { toast } from 'sonner';
import { staffErrorMessage } from '@/lib/function-errors';
import { ALL_ALLERGENS, normalizeAllergens } from '@/lib/allergens';
import { isItemAvailableNow } from '@/lib/pos-schedule-logic';
import { describeWindows } from '@/lib/item-availability';

import { INPUT, SECONDARY } from './menu-editor/fieldStyles';

// ── Allergens Section ─────────────────────────────────────────────────────────
export function AllergensSection({ value = [], onChange, itemName = '', itemDescription = '',
                                   confirmed = false, source = null, onConfirmedChange, onSourceChange }) {
    const [loading, setLoading] = useState(false);

    const toggle = (a) => {
        onChange(value.includes(a) ? value.filter(x => x !== a) : [...value, a]);
        // Changing the list by hand makes it a person's own entry again, and
        // un-confirms it so it is re-checked before customers see it.
        onSourceChange?.('manual');
        onConfirmedChange?.(false);
    };

    const fillWithAI = async () => {
        if (!itemName) return;
        setLoading(true);
        try {
        const result = await base44.integrations.Core.InvokeLLM({
            prompt: `Identify allergens for this menu item based on UK food allergen regulations (14 major allergens).
Item name: "${itemName}"
Description: "${itemDescription || 'N/A'}"

Return ONLY the allergens present from this exact list: gluten, crustaceans, eggs, fish, peanuts, soya, milk, nuts, celery, mustard, sesame, sulphites, lupin, molluscs.`,
            response_json_schema: {
                type: "object",
                properties: {
                    allergens: { type: "array", items: { type: "string" } }
                }
            }
        });
        const detected = normalizeAllergens(result?.allergens);
        onChange(detected);
        // A SUGGESTION, not a declaration: it stays hidden from customers until
        // someone ticks the confirmation below.
        onSourceChange?.('ai_suggested');
        onConfirmedChange?.(false);
        toast.success(detected.length
            ? `Suggested: ${detected.join(', ')} - check against the recipe, then confirm.`
            : 'No allergens suggested - check the recipe; an empty list is not "safe" until confirmed.');
        } catch (e) {
            toast.error('Could not suggest allergens: ' + staffErrorMessage(e, 'please try again'));
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-semibold text-pos-text">Which of the 14 allergens does it contain?</p>
                <Button type="button" variant="outline" onClick={fillWithAI} disabled={loading || !itemName} className={SECONDARY}>
                    {loading ? <Loader2 className="animate-spin" /> : <Sparkles />} Suggest with AI
                </Button>
            </div>
            <div className="flex flex-wrap gap-2">
                {ALL_ALLERGENS.map(a => (
                    <button
                        key={a}
                        type="button"
                        aria-pressed={value.includes(a)}
                        onClick={() => toggle(a)}
                        className={`h-11 px-4 rounded-lg text-sm font-semibold border transition-colors capitalize inline-flex items-center gap-2 ${
                            value.includes(a)
                                ? 'bg-amber-100 border-amber-700 text-amber-900 ring-1 ring-amber-700'
                                : 'bg-white border-pos-line text-pos-text hover:bg-pos-ground'
                        }`}
                    >
                        {value.includes(a) && <Check className="h-4 w-4" />}
                        {a}
                    </button>
                ))}
            </div>
            {source === 'ai_suggested' && !confirmed && (
                <p className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-4 py-3">
                    These were <strong>suggested by AI</strong> from the item name. Check each one, then confirm below.
                    Until you do, customers are told allergen information isn&rsquo;t available.
                </p>
            )}
            {/* Until this is ticked, customers are told the information isn't
                available. An empty list means "nobody has said", never "safe". */}
            <label className={`flex items-start gap-3 px-4 py-3 rounded-lg border cursor-pointer ${
                confirmed ? 'bg-green-50 border-green-600' : 'bg-white border-amber-600'
            }`}>
                <input
                    type="checkbox"
                    checked={!!confirmed}
                    onChange={(e) => { onConfirmedChange?.(e.target.checked); if (e.target.checked) onSourceChange?.(source || 'manual'); }}
                    className="mt-0.5"
                />
                <span className="text-sm">
                    <strong className={confirmed ? 'text-green-800' : 'text-amber-900'}>
                        {confirmed ? 'Confirmed: customers can see this' : 'Not confirmed: customers are told to ask'}
                    </strong>
                    <span className="block text-pos-muted mt-0.5">
                        I have checked these allergens against the recipe and supplier information.
                        {value.length === 0 && ' Ticking this with none selected declares the item contains none of the 14 allergens.'}
                    </span>
                </span>
            </label>
            <p className="text-xs text-pos-muted leading-relaxed">
                <strong>Legal notice:</strong> Allergen and nutritional data generated by AI are estimates only. Always verify accuracy with your supplier or a qualified nutritionist before publishing. You are responsible for the accuracy of this information under UK Food Information Regulations.
            </p>
        </div>
    );
}

// ── Nutrition Section ─────────────────────────────────────────────────────────
const NUTRITION_FIELDS = [
    { key: 'calories', label: 'Calories', unit: 'kcal' },
    { key: 'protein_g', label: 'Protein', unit: 'g' },
    { key: 'carbs_g', label: 'Carbohydrates', unit: 'g' },
    { key: 'sugar_g', label: 'of which sugars', part: true, unit: 'g' },
    { key: 'fat_g', label: 'Fat', unit: 'g' },
    { key: 'saturates_g', label: 'of which saturates', part: true, unit: 'g' },
    { key: 'fibre_g', label: 'Fibre', unit: 'g' },
    { key: 'salt_g', label: 'Salt', unit: 'g' },
];

export function NutritionSection({ value = {}, onChange, itemName = '', itemDescription = '' }) {
    const [loading, setLoading] = useState(false);

    const update = (key, val) => onChange({ ...value, [key]: val === '' ? undefined : parseFloat(val) });

    const fillWithAI = async () => {
        if (!itemName) return;
        setLoading(true);
        try {
        const result = await base44.integrations.Core.InvokeLLM({
            prompt: `Estimate the nutritional information per serving for this restaurant menu item.
Item name: "${itemName}"
Description: "${itemDescription || 'N/A'}"

Provide realistic estimates typical for a restaurant portion of this dish.`,
            response_json_schema: {
                type: "object",
                properties: {
                    calories: { type: "number" },
                    protein_g: { type: "number" },
                    carbs_g: { type: "number" },
                    sugar_g: { type: "number" },
                    fat_g: { type: "number" },
                    saturates_g: { type: "number" },
                    fibre_g: { type: "number" },
                    salt_g: { type: "number" },
                    serving_size: { type: "string" }
                }
            }
        });
        onChange({ ...value, ...(result && typeof result === 'object' ? result : {}) });
        } catch (e) {
            toast.error('Could not estimate nutrition: ' + staffErrorMessage(e, 'please try again'));
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <label className="flex-1 min-w-[200px]">
                    <span className="block text-sm font-semibold text-pos-text mb-1.5">Serving size</span>
                    <Input
                        value={value.serving_size || ''}
                        onChange={(e) => onChange({ ...value, serving_size: e.target.value })}
                        placeholder="e.g. 1 portion (350g)"
                        className={INPUT}
                    />
                </label>
                <Button type="button" variant="outline" onClick={fillWithAI} disabled={loading || !itemName} className={SECONDARY}>
                    {loading ? <Loader2 className="animate-spin" /> : <Sparkles />} Estimate with AI
                </Button>
            </div>
            <div className="grid sm:grid-cols-2 gap-x-8 gap-y-2">
                {NUTRITION_FIELDS.map(({ key, label, unit, part }) => (
                    <label key={key} className="flex items-center gap-3">
                        <span className={`flex-1 text-sm ${part ? 'pl-4 text-pos-muted' : 'text-pos-text'}`}>{label}</span>
                        <Input
                            type="number"
                            min="0"
                            step="0.1"
                            value={value[key] ?? ''}
                            onChange={(e) => update(key, e.target.value)}
                            onWheel={(e) => e.currentTarget.blur()}
                            className={`${INPUT} w-24 text-right tabular-nums`}
                        />
                        <span className="w-8 text-sm text-pos-muted">{unit}</span>
                    </label>
                ))}
            </div>
            <p className="text-xs text-pos-muted leading-relaxed">
                <strong>Legal notice:</strong> Nutritional values generated by AI are estimates only and may not reflect exact values. Always verify with your supplier or a qualified nutritionist. You are responsible for the accuracy of this information.
            </p>
        </div>
    );
}

// ── Compact display badges for the item card ──────────────────────────────────
export function MenuItemBadges({ item }) {
    // Same rule the till and posCreateOrder enforce (UK time, days, past-midnight).
    const windows = Array.isArray(item.availability_windows) ? item.availability_windows : [];
    const offNow = windows.length > 0 && !isItemAvailableNow(item);
    // Days AND times in words ("Mon, Wed–Sun 17:00–19:00"), so a missing day is visible
    // from the list without opening the item.
    const windowLabel = describeWindows(item);

    return (
        <div className="flex flex-wrap gap-1">
            {item.subcategory && (
                <Badge variant="outline" className="text-[11px] font-medium px-1.5 py-0.5">{item.subcategory}</Badge>
            )}
            {windows.length > 0 && (
                <Badge variant="outline"
                    title={offNow ? 'Outside its time window - not on sale at the till right now' : 'On sale now - limited hours'}
                    className={`text-[11px] font-medium px-1.5 py-0.5 whitespace-normal text-left ${offNow ? 'border-red-300 text-red-600' : 'border-blue-300 text-blue-600'}`}>
                    <Clock className="h-3 w-3 mr-1 flex-shrink-0" />
                    {windowLabel}{offNow ? ' · off now' : ''}{item.show_outside_hours === true ? ' · shown greyed online' : ''}
                </Badge>
            )}
            {item.allergens?.length > 0 && (
                <Badge variant="outline" className="text-[11px] font-medium px-1.5 py-0.5 border-amber-300 text-amber-700">
                    <AlertTriangle className="h-3 w-3 mr-1 flex-shrink-0" />
                    {item.allergens.length} allergen{item.allergens.length > 1 ? 's' : ''}
                </Badge>
            )}
            {item.nutrition?.calories && (
                <Badge variant="outline" className="text-[11px] font-medium px-1.5 py-0.5 border-green-300 text-green-700">
                    {item.nutrition.calories} kcal
                </Badge>
            )}
        </div>
    );
}