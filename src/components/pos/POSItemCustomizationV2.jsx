import { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Check, X, ChevronRight, ChevronLeft } from 'lucide-react';
import OnScreenKeyboard from './OnScreenKeyboard';
import { toast } from 'sonner';
import { useMoney } from '@/lib/MoneyContext';
import { usePosV2 } from '@/lib/PosDesignContext';

/**
 * V2 — Stepped / Big-Button touch customization UI.
 * Each customization group gets its own "step" screen with large tap targets.
 * Business logic is identical to POSItemCustomization (same props/output).
 */
export default function POSItemCustomizationV2({ item, open, onClose, onConfirm, posTheme = 'dark', initialCustomizations = null, initialSpecialInstructions = '', initialIsMeal = false, initialMealCustomizations = null, isEditing = false }) {
    const { money } = useMoney();
    const isDark = posTheme === 'dark';
    const v2 = usePosV2();

    const [customizations, setCustomizations] = useState({});
    const [specialInstructions, setSpecialInstructions] = useState('');
    const [isMeal, setIsMeal] = useState(false);
    const [mealCustomizations, setMealCustomizations] = useState({});
    const [showKeyboard, setShowKeyboard] = useState(false);
    const [step, setStep] = useState(0); // which option group we're on
    const autoAdvanceTimer = useRef(null);

    useEffect(() => {
        // Seed from the cart line when editing an existing item, so changing one
        // topping doesn't mean re-picking every option. Blank for a fresh add.
        setCustomizations(initialCustomizations ? { ...initialCustomizations } : {});
        setMealCustomizations(initialMealCustomizations ? { ...initialMealCustomizations } : {});
        setSpecialInstructions(initialSpecialInstructions || '');
        setIsMeal(!!initialIsMeal);
        setShowKeyboard(false);
        setStep(0);
        // Clear any pending auto-advance timer when item/dialog resets
        if (autoAdvanceTimer.current) {
            clearTimeout(autoAdvanceTimer.current);
            autoAdvanceTimer.current = null;
        }
    }, [item?.id, open]);

    // Clean up pending auto-advance timer on unmount
    useEffect(() => {
        return () => {
            if (autoAdvanceTimer.current) {
                clearTimeout(autoAdvanceTimer.current);
                autoAdvanceTimer.current = null;
            }
        };
    }, []);

    // Helper: effective POS price for an option
    const optPrice = (opt) => {
        if (!opt) return 0;
        return opt.pos_price != null ? opt.pos_price : (opt.price || 0);
    };

    // Build the list of steps: one per customization_option + special instructions
    const buildSteps = () => {
        const steps = [...(item?.customization_options || [])];
        // If meal upgrade is chosen, append meal sub-options
        if (isMeal) {
            const mealUpgrade = item?.customization_options?.find(o => o.type === 'meal_upgrade');
            if (mealUpgrade?.meal_customizations?.length) {
                steps.push(...mealUpgrade.meal_customizations.map(mc => ({ ...mc, _isMealSub: true })));
            }
        }
        steps.push({ name: 'Special Instructions', type: 'instructions' });
        return steps;
    };

    const steps = buildSteps();
    const currentStep = steps[step];
    const isLastStep = step === steps.length - 1;

    const calculatePrice = () => {
        let total = (item?.pos_price != null ? item.pos_price : item?.price) || 0;
        item?.customization_options?.forEach(option => {
            if (option.type === 'single' && customizations[option.name]) {
                const sel = option.options?.find(o => o.label === customizations[option.name]);
                total += optPrice(sel);
            } else if (option.type === 'multiple' && customizations[option.name]) {
                customizations[option.name].forEach(label => {
                    const sel = option.options?.find(o => o.label === label);
                    total += optPrice(sel);
                });
            } else if (option.type === 'meal_upgrade') {
                const target = isMeal ? 'meal' : 'own';
                const mealOpt = option.options?.find(o => o.label.toLowerCase().includes(target)) || (isMeal ? option.options?.[1] : option.options?.[0]);
                total += optPrice(mealOpt);
            }
        });
        if (isMeal) {
            const mealUpgrade = item?.customization_options?.find(o => o.type === 'meal_upgrade');
            mealUpgrade?.meal_customizations?.forEach(mc => {
                if (mc.type === 'single' && mealCustomizations[mc.name]) {
                    const sel = mc.options?.find(o => o.label === mealCustomizations[mc.name]);
                    total += optPrice(sel);
                } else if (mc.type === 'multiple' && mealCustomizations[mc.name]) {
                    mealCustomizations[mc.name].forEach(label => {
                        const sel = mc.options?.find(o => o.label === label);
                        total += optPrice(sel);
                    });
                }
            });
        }
        return total;
    };

    const currentPrice = calculatePrice();

    const getMissingRequired = () => {
        const missing = [];
        item?.customization_options?.forEach(option => {
            if (!option.required) return;
            if (option.type === 'single' && !customizations[option.name]) missing.push(option.name);
            if (option.type === 'multiple' && (!customizations[option.name] || customizations[option.name].length === 0)) missing.push(option.name);
            if (option.type === 'meal_upgrade' && isMeal) {
                option.meal_customizations?.forEach(mc => {
                    if (!mc.required) return;
                    if (mc.type === 'single' && !mealCustomizations[mc.name]) missing.push(mc.name);
                    if (mc.type === 'multiple' && (!mealCustomizations[mc.name] || mealCustomizations[mc.name].length === 0)) missing.push(mc.name);
                });
            }
        });
        return missing;
    };

    const handleConfirm = () => {
        const missing = getMissingRequired();
        if (missing.length > 0) {
            toast.error(`Please select: ${missing.join(', ')}`);
            // Jump to first missing step
            const idx = steps.findIndex(s => missing.includes(s.name));
            if (idx >= 0) setStep(idx);
            return;
        }
        const allCustomizations = isMeal ? { ...customizations, ...mealCustomizations } : customizations;
        onConfirm({
            ...item,
            price: currentPrice,
            pos_price: item?.pos_price != null ? currentPrice : undefined,
            customizations: allCustomizations,
            mealCustomizations: isMeal ? { ...mealCustomizations } : null,
            specialInstructions: specialInstructions.trim(),
            isMeal,
        });
    };

    const handleNext = () => {
        if (isLastStep) { handleConfirm(); return; }
        // If current step is required and not filled, warn
        if (currentStep?.required) {
            const store = currentStep._isMealSub ? mealCustomizations : customizations;
            const isFilledSingle = currentStep.type === 'single' && store[currentStep.name];
            const isFilledMultiple = currentStep.type === 'multiple' && store[currentStep.name]?.length > 0;
            const isMealUpgrade = currentStep.type === 'meal_upgrade';
            if (!isFilledSingle && !isFilledMultiple && !isMealUpgrade) {
                toast.error(`Please select an option for: ${currentStep.name}`);
                return;
            }
        }
        setStep(s => s + 1);
    };

    const toggleSingle = (optionName, label, isMealSub = false, autoAdvance = true) => {
        if (isMealSub) {
            setMealCustomizations(prev => ({ ...prev, [optionName]: label }));
        } else {
            setCustomizations(prev => ({ ...prev, [optionName]: label }));
        }
        // Auto-advance to next step after a short delay for single-select
        if (autoAdvance && !isLastStep) {
            if (autoAdvanceTimer.current) clearTimeout(autoAdvanceTimer.current);
            autoAdvanceTimer.current = setTimeout(() => {
                autoAdvanceTimer.current = null;
                setStep(s => s + 1);
            }, 250);
        }
    };

    // max_quantity caps how many options a 'multiple' group allows - see the same
    // note in POSItemCustomization.jsx. Enforced here so all POS layouts, the
    // kiosk and the deal modal behave identically.
    const findGroup = (name, isMealSub) => {
        if (isMealSub) {
            const mealUpgrade = item?.customization_options?.find(o => o.type === 'meal_upgrade');
            return mealUpgrade?.meal_customizations?.find(o => o.name === name);
        }
        return item?.customization_options?.find(o => o.name === name);
    };

    const toggleMultiple = (optionName, label, isMealSub = false) => {
        const setter = isMealSub ? setMealCustomizations : setCustomizations;
        const max = findGroup(optionName, isMealSub)?.max_quantity;
        setter(prev => {
            const current = prev[optionName] || [];
            if (current.includes(label)) {
                return { ...prev, [optionName]: current.filter(v => v !== label) };
            }
            if (max && current.length >= max) {
                toast.error(`You can only select up to ${max} for ${optionName}`);
                return prev;
            }
            return { ...prev, [optionName]: [...current, label] };
        });
    };

    // New POS design: the till's tokens; a chosen option keeps its text colour
    // and takes an accent border + tint (Square / Toast), instead of a solid
    // fill that made the price and tick disappear into the accent.
    const bg = v2 ? 'bg-pos-surface' : isDark ? 'bg-[#151720]' : 'bg-white';
    const text = v2 ? 'text-pos-text' : isDark ? 'text-white' : 'text-gray-900';
    const subtext = v2 ? 'text-pos-muted' : isDark ? 'text-gray-400' : 'text-gray-500';
    const divider = v2 ? 'border-pos-line' : isDark ? 'border-white/[0.06]' : 'border-gray-200';
    const optionBase = `w-full text-left rounded-2xl border-2 transition-all active:scale-95 flex items-center justify-between px-5 py-4 min-h-[72px]`;
    const optionUnselected = v2 ? 'bg-pos-surface border-pos-line hover:border-accent-500/60' : isDark ? 'bg-white/[0.04] border-white/[0.08] hover:border-accent-500/40' : 'bg-gray-50 border-gray-200 hover:border-accent-400';
    const optionSelected = v2 ? 'bg-accent-500/15 border-accent-500 text-pos-text' : 'bg-accent-500 border-accent-500 text-white';
    // Selected price / tick: white on the classic solid fill, accent on the v2 tint.
    const selAccent = v2 ? 'text-accent-500' : 'text-white';
    // Many choices (drinks, sauces) sit two to a row so they fit without scrolling.
    const optionGrid = v2 && (currentStep?.options?.length || 0) > 4 ? 'grid grid-cols-2 gap-3 space-y-0' : '';
    const navBtn = v2 ? 'bg-pos-ground hover:bg-pos-line text-pos-text border border-pos-line' : isDark ? 'bg-white/5 hover:bg-white/10 text-gray-300 border border-white/10' : 'bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200';
    // What has been picked for a group, for the v2 step chips.
    const pickedFor = (s) => {
        if (!s || s.type === 'instructions') return specialInstructions.trim() ? 'Note added' : '';
        if (s.type === 'meal_upgrade') return isMeal ? 'Meal' : '';
        const v = (s._isMealSub ? mealCustomizations : customizations)[s.name];
        return Array.isArray(v) ? (v.length ? `${v.length} chosen` : '') : (v || '');
    };

    if (!item?.customization_options?.length) return null;

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent hideClose className={`${bg} border ${divider} p-0 flex flex-col ${v2 ? 'max-w-2xl pos-sheet' : 'max-w-lg'} w-full max-h-[90dvh]`}>
                {/* Named for screen readers; the visible heading is the item name below. */}
                <DialogTitle className="sr-only">{item?.name || 'Item options'}</DialogTitle>

                {/* Header */}
                <div className={`flex items-center justify-between px-5 py-4 border-b ${divider} flex-shrink-0`}>
                    <div className="min-w-0">
                        <p className={`${v2 ? 'font-extrabold text-2xl tracking-tight' : 'font-bold text-lg'} ${text} truncate`}>{item.name}</p>
                        <p className={`${v2 ? 'text-accent-500 font-extrabold text-2xl tabular-nums' : 'text-accent-400 font-bold text-xl'} mt-0.5`}>{money(currentPrice)}</p>
                    </div>
                    <button onClick={onClose} className={`h-12 w-12 rounded-full flex-shrink-0 flex items-center justify-center ${v2 ? 'bg-pos-ground hover:bg-pos-line text-pos-text' : isDark ? 'bg-white/5 hover:bg-white/10 text-gray-300' : 'bg-gray-100 hover:bg-gray-200 text-gray-600'}`} aria-label="Close">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                {/* Step chips (new design): every group by name, with what was
                    picked - staff can jump straight back to one and see the
                    whole build at a glance. */}
                {v2 && (
                    <div className="flex gap-2 px-5 pt-3 pb-1 overflow-x-auto flex-shrink-0" role="tablist" aria-label="Options">
                        {steps.map((s, i) => {
                            const picked = pickedFor(s);
                            const on = i === step;
                            return (
                                <button key={i} role="tab" aria-selected={on} onClick={() => setStep(i)}
                                    className={`h-12 px-3 rounded-xl border text-left flex-shrink-0 max-w-[180px] transition-colors ${
                                        on ? 'border-accent-500 bg-accent-500/15' : picked ? 'border-pos-line bg-pos-ground' : 'border-pos-line bg-pos-surface'}`}>
                                    <span className="block text-xs font-extrabold text-pos-muted truncate leading-tight">
                                        {(s.name || 'Options').replace(/:$/, '')}{s.required ? ' *' : ''}
                                    </span>
                                    <span className={`block text-sm font-bold truncate leading-tight ${picked ? 'text-pos-text' : 'text-pos-muted'}`}>
                                        {picked || (s.type === 'instructions' ? 'Optional' : 'Choose')}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}

                {/* Step indicator */}
                {!v2 && <div className={`flex items-center gap-1.5 px-5 pt-3 pb-1 flex-shrink-0`}>
                    {steps.map((s, i) => (
                        <button key={i} onClick={() => setStep(i)}
                            className={`h-2 rounded-full transition-all ${i === step ? 'bg-accent-500 flex-1' : i < step ? 'bg-accent-300 w-4' : isDark ? 'bg-white/10 w-4' : 'bg-gray-200 w-4'}`}
                        />
                    ))}
                </div>}

                {/* Step title */}
                <div className="px-5 pt-2 pb-1 flex-shrink-0">
                    <p className={`text-xs font-semibold uppercase tracking-wide ${subtext}`}>
                        Step {step + 1} of {steps.length}
                    </p>
                    <p className={`${v2 ? 'font-extrabold text-2xl' : 'font-bold text-xl'} ${text} flex items-center gap-2`}>
                        {currentStep?.name}
                        {currentStep?.required && <span className="text-red-500 text-sm">*</span>}
                    </p>
                </div>

                {/* Step content */}
                <div className={`flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-3 ${optionGrid} ${showKeyboard ? 'pb-80' : ''}`}>

                    {/* Meal upgrade */}
                    {currentStep?.type === 'meal_upgrade' && currentStep.options?.map(opt => {
                        const isMealOpt = opt.label.toLowerCase().includes('meal');
                        const isSelected = isMeal === isMealOpt;
                        return (
                            <button key={opt.label}
                                className={`${optionBase} ${isSelected ? optionSelected : optionUnselected} ${!isSelected && text}`}
                                onClick={() => { setIsMeal(isMealOpt); if (!isMealOpt) setMealCustomizations({}); }}
                            >
                                <span className="font-semibold text-lg">{opt.label}</span>
                                <div className="flex items-center gap-3">
                                    {optPrice(opt) > 0 && <span className={`font-bold text-base ${isSelected ? selAccent : 'text-accent-400'}`}>+{money(optPrice(opt))}</span>}
                                    {isSelected && <Check className={`h-6 w-6 ${v2 ? 'text-accent-500' : ''}`} />}
                                </div>
                            </button>
                        );
                    })}

                    {/* Single select */}
                    {currentStep?.type === 'single' && currentStep.options?.map(opt => {
                        const selected = currentStep._isMealSub
                            ? mealCustomizations[currentStep.name] === opt.label
                            : customizations[currentStep.name] === opt.label;
                        return (
                            <button key={opt.label}
                                className={`${optionBase} ${selected ? optionSelected : optionUnselected} ${!selected && text}`}
                                onClick={() => toggleSingle(currentStep.name, opt.label, currentStep._isMealSub)}
                            >
                                <span className="font-semibold text-lg">{opt.label}</span>
                                <div className="flex items-center gap-3">
                                    {optPrice(opt) > 0 && <span className={`font-bold text-base ${selected ? selAccent : 'text-accent-400'}`}>+{money(optPrice(opt))}</span>}
                                    {selected && <Check className={`h-6 w-6 ${v2 ? 'text-accent-500' : ''}`} />}
                                </div>
                            </button>
                        );
                    })}

                    {/* Multiple select */}
                    {currentStep?.type === 'multiple' && currentStep.options?.map(opt => {
                        const selections = currentStep._isMealSub ? (mealCustomizations[currentStep.name] || []) : (customizations[currentStep.name] || []);
                        const selected = selections.includes(opt.label);
                        return (
                            <button key={opt.label}
                                className={`${optionBase} ${selected ? optionSelected : optionUnselected} ${!selected && text}`}
                                onClick={() => toggleMultiple(currentStep.name, opt.label, currentStep._isMealSub)}
                            >
                                <span className="font-semibold text-lg">{opt.label}</span>
                                <div className="flex items-center gap-3">
                                    {optPrice(opt) > 0 && <span className={`font-bold text-base ${selected ? selAccent : 'text-accent-400'}`}>+{money(optPrice(opt))}</span>}
                                    <div className={`h-7 w-7 rounded-xl border-2 flex items-center justify-center flex-shrink-0 ${
                                        v2 ? (selected ? 'bg-accent-500 border-accent-500' : 'border-pos-line')
                                           : (selected ? 'bg-white border-white' : isDark ? 'border-white/30' : 'border-gray-300')}`}>
                                        {selected && <Check className={`h-4 w-4 ${v2 ? 'text-white' : 'text-accent-500'}`} />}
                                    </div>
                                </div>
                            </button>
                        );
                    })}

                    {/* Special instructions */}
                    {currentStep?.type === 'instructions' && (
                        <div className="space-y-2">
                            <Textarea
                                placeholder="e.g. extra spicy, no onions, allergen notes..."
                                value={specialInstructions}
                                onChange={(e) => setSpecialInstructions(e.target.value)}
                                onFocus={() => setShowKeyboard(true)}
                                className={`${v2 ? 'bg-pos-ground border-pos-line text-pos-text placeholder:text-pos-muted' : isDark ? 'bg-white/5 border-white/10 text-white placeholder-gray-500' : 'bg-gray-50 border-gray-200 text-gray-900 placeholder-gray-400'} resize-none h-32 text-base rounded-xl`}
                            />
                            <p className={`text-xs ${subtext}`}>Optional — tap Skip if no special requests</p>
                        </div>
                    )}
                </div>

                {/* Footer nav */}
                <div className={`flex gap-3 p-4 border-t ${divider} flex-shrink-0`}>
                    {step > 0 ? (
                        <Button onClick={() => setStep(s => s - 1)} aria-label="Previous option"
                            className={`h-14 px-5 font-bold text-base rounded-2xl ${navBtn}`}
                        >
                            <ChevronLeft className="h-5 w-5" />{v2 && 'Back'}
                        </Button>
                    ) : (
                        <Button onClick={onClose}
                            className={`flex-1 h-14 font-bold text-base rounded-2xl ${navBtn}`}
                        >
                            Cancel
                        </Button>
                    )}

                    <Button onClick={handleNext}
                        className={`flex-[3] h-14 ${v2 ? 'font-extrabold text-lg' : 'font-bold text-base'} rounded-2xl flex items-center justify-center gap-2 bg-accent-500 hover:bg-accent-400 text-white`}
                    >
                        {isLastStep ? (
                            <>
                                <Check className="h-5 w-5" />
                                {isEditing ? 'Update Item' : 'Add to Cart'} — {money(currentPrice)}
                            </>
                        ) : currentStep?.type === 'instructions' ? (
                            <>Skip / Next <ChevronRight className="h-5 w-5" /></>
                        ) : (
                            <>Next <ChevronRight className="h-5 w-5" /></>
                        )}
                    </Button>
                </div>

                {showKeyboard && (
                    <OnScreenKeyboard
                        onKeyPress={(key) => setSpecialInstructions(prev => prev + key)}
                        onBackspace={() => setSpecialInstructions(prev => prev.slice(0, -1))}
                        onSpace={() => setSpecialInstructions(prev => prev + ' ')}
                        onClose={() => setShowKeyboard(false)}
                        isDark={isDark}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}