import React, { useRef, useState } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useMoney } from '@/lib/MoneyContext';
import { AllergensSection, NutritionSection } from '../MenuItemAdvancedFields';
import ScheduleWindowsEditor from '../ScheduleWindowsEditor';
import ChannelPicker from './ChannelPicker';
import Field from './Field';
import FormSection from './FormSection';
import MoneyInput from './MoneyInput';
import OptionGroups from './OptionGroups';
import PhotoEditor from './PhotoEditor';
import SectionNav from './SectionNav';
import TileColourPicker from './TileColourPicker';
import ToggleRow from './ToggleRow';
import { INPUT, PRIMARY, SECONDARY, SELECT } from './fieldStyles';

/**
 * Add / edit a menu item. Layout only: the values, the save rules and the AI
 * calls live in MenuManagement.jsx.
 */
export default function MenuItemForm({ open, editing, isDirty, saving, onClose, onSubmit, formData, setFormData, categories, menuItems, templates, ai, copiedGroup, onCopyGroup }) {
    const { symbol } = useMoney();
    const bodyRef = useRef(null);
    const [active, setActive] = useState('mi-details');
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    // Function updates only: an AI reply can land while someone is typing.
    const set = (change) => setFormData(prev => ({ ...prev, ...change }));

    const requestClose = () => (isDirty() ? setConfirmDiscard(true) : onClose());

    const groups = formData.customization_options || [];
    const sections = [
        { id: 'mi-details', title: 'Details' },
        { id: 'mi-photo', title: 'Photo' },
        { id: 'mi-price', title: 'Price' },
        { id: 'mi-options', title: 'Options', note: groups.length || null },
        { id: 'mi-availability', title: 'Availability', note: formData.is_available ? null : 'Off sale', warn: true },
        { id: 'mi-stock', title: 'Stock', note: formData.track_stock && formData.stock_quantity !== '' ? formData.stock_quantity : null },
        { id: 'mi-allergens', title: 'Allergens', note: formData.allergens_confirmed ? 'Confirmed' : 'To confirm', warn: !formData.allergens_confirmed },
        { id: 'mi-nutrition', title: 'Nutrition' },
        { id: 'mi-display', title: 'Display' },
    ];

    const jump = (id) => {
        const body = bodyRef.current;
        const target = body?.querySelector(`#${id}`);
        if (!target) return;
        body.scrollTo({ top: target.offsetTop - body.offsetTop, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    const trackSection = () => {
        const body = bodyRef.current;
        if (!body) return;
        const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 4;
        const reached = sections.filter(s => (body.querySelector(`#${s.id}`)?.offsetTop ?? 0) - body.offsetTop <= body.scrollTop + 80);
        setActive(atEnd ? sections[sections.length - 1].id : (reached[reached.length - 1] || sections[0]).id);
    };

    const subcategories = [...new Set(menuItems.filter(i => i.subcategory).map(i => i.subcategory))];
    const basePrice = formData.pos_price !== '' ? Number(formData.pos_price) : (formData.price !== '' ? Number(formData.price) : null);

    return (
        <>
            <Dialog open={open} onOpenChange={(next) => { if (!next) requestClose(); }}>
                <DialogContent
                    hideClose
                    onOpenAutoFocus={(e) => {
                        // A new item starts in the name box; editing starts at the top, with no keyboard popping up.
                        e.preventDefault();
                        setActive('mi-details');
                        (editing ? e.currentTarget : bodyRef.current?.querySelector('input'))?.focus();
                    }}
                    className="flex flex-col gap-0 p-0 w-full max-w-none h-screen supports-[height:100dvh]:h-[100dvh] sm:h-[min(88vh,860px)] sm:w-[calc(100vw-3rem)] sm:max-w-4xl sm:rounded-2xl overflow-hidden border-0 text-pos-text !outline-none"
                >
                    <form onSubmit={onSubmit} className="flex flex-col min-h-0 h-full">
                        <div className="flex items-center gap-3 h-16 px-4 sm:px-6 border-b border-pos-line flex-shrink-0">
                            <div className="min-w-0 flex-1">
                                <DialogTitle className="text-lg font-bold leading-6">{editing ? 'Edit menu item' : 'Add menu item'}</DialogTitle>
                                <DialogDescription className={editing ? 'text-xs text-pos-muted truncate' : 'sr-only'}>
                                    {editing ? editing.name : 'Only the name and the online price are needed. You can fill in the rest later.'}
                                </DialogDescription>
                            </div>
                            <Button type="button" size="icon" variant="ghost" aria-label="Close" onClick={requestClose} className="-mr-2 text-pos-muted"><X className="!size-5" /></Button>
                        </div>

                        <div className="flex flex-col md:flex-row flex-1 min-h-0">
                            <SectionNav sections={sections} active={active} onJump={jump} />
                            <div ref={bodyRef} onScroll={trackSection} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-2">

                                <FormSection id="mi-details" title="Details">
                                    <Field label="Item name" required>
                                        {(id) => <Input id={id} value={formData.name} onChange={(e) => set({ name: e.target.value })} required placeholder="e.g. Classic cheeseburger" className={INPUT} />}
                                    </Field>
                                    <div className="grid sm:grid-cols-2 gap-5 sm:gap-4">
                                        <Field label="Category" hint={categories.length === 0 ? 'Add categories on the menu page to organise your menu.' : null}>
                                            {(id) => (
                                                <select id={id} value={formData.category} onChange={(e) => set({ category: e.target.value })} className={SELECT}>
                                                    <option value="">Select a category</option>
                                                    {formData.category && !categories.includes(formData.category) && <option value={formData.category}>{formData.category} (removed)</option>}
                                                    {categories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                                                </select>
                                            )}
                                        </Field>
                                        <Field label="Subcategory" optional hint="Groups items further inside a category.">
                                            {(id) => (
                                                <>
                                                    <Input id={id} value={formData.subcategory} onChange={(e) => set({ subcategory: e.target.value })} placeholder="e.g. Grilled, Vegan, Seasonal" list="subcategory-suggestions" className={INPUT} />
                                                    <datalist id="subcategory-suggestions">{subcategories.map(s => <option key={s} value={s} />)}</datalist>
                                                </>
                                            )}
                                        </Field>
                                    </div>
                                    <Field label="Description" optional>
                                        {(id) => <Textarea id={id} value={formData.description} onChange={(e) => set({ description: e.target.value })} rows={3} placeholder="What is in it, and what makes it good" className="rounded-lg border-pos-line bg-white text-base md:text-sm shadow-none" />}
                                    </Field>
                                    <div className="rounded-lg bg-pos-ground p-3 sm:p-4">
                                        <p className="text-sm font-semibold mb-2">Write the description with AI</p>
                                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px_auto] gap-2">
                                            <Input aria-label="Ingredients or keywords" placeholder="Ingredients, e.g. tomato, mozzarella, basil" value={ai.ingredients} onChange={(e) => ai.setIngredients(e.target.value)} className={INPUT} />
                                            <select aria-label="Writing style" value={ai.tone} onChange={(e) => ai.setTone(e.target.value)} className={SELECT}>
                                                <option value="enticing">Enticing</option>
                                                <option value="descriptive">Descriptive</option>
                                                <option value="simple">Simple</option>
                                            </select>
                                            <Button type="button" variant="outline" className={SECONDARY} onClick={ai.generateDescription} disabled={ai.writing || !formData.name}>
                                                {ai.writing ? <Loader2 className="animate-spin" /> : <Sparkles />} {ai.writing ? 'Writing' : 'Write it'}
                                            </Button>
                                        </div>
                                    </div>
                                    <Field label="Item number" optional hint={<>Your menu board number. Staff can type it into <strong>Item #</strong> on the till to add this item.</>}>
                                        {(id) => <Input id={id} value={formData.menu_item_no} onChange={(e) => set({ menu_item_no: e.target.value })} placeholder="e.g. 43, 101, A5" className={`${INPUT} sm:w-1/2`} />}
                                    </Field>
                                </FormSection>

                                <FormSection id="mi-photo" title="Photo">
                                    <PhotoEditor
                                        url={formData.image_url} itemName={formData.name} themeColor={ai.themeColor}
                                        hints={ai.imageHints} onHintsChange={ai.setImageHints} busy={ai.imageBusy}
                                        onUrlChange={(image_url) => set({ image_url })} onUpload={ai.upload} onRemove={ai.removeImage}
                                        onGenerate={ai.generateImage} onEnhance={ai.enhanceImage} onChangeBackground={ai.openBackground}
                                        onEnhanced={(image_url) => set({ image_url, ai_generated_image: true })}
                                    />
                                </FormSection>

                                <FormSection id="mi-price" title="Price">
                                    <div className="grid sm:grid-cols-3 gap-5 sm:gap-4">
                                        <Field label="Online" required>
                                            {(id) => <MoneyInput id={id} symbol={symbol} value={formData.price} onChange={(price) => set({ price })} required placeholder="0.00" />}
                                        </Field>
                                        <Field label="In store" hint="Leave empty to use the online price on the till.">
                                            {(id) => <MoneyInput id={id} symbol={symbol} value={formData.pos_price} onChange={(pos_price) => set({ pos_price })} placeholder="Same as online" />}
                                        </Field>
                                        <Field label="Delivery apps" hint="Uber Eats, Deliveroo and Just Eat. Leave empty to use your default markup.">
                                            {(id) => <MoneyInput id={id} symbol={symbol} value={formData.marketplace_price} onChange={(marketplace_price) => set({ marketplace_price })} placeholder="Default" />}
                                        </Field>
                                    </div>
                                    <div>
                                        <p className="text-sm font-semibold">Timed prices</p>
                                        <p className="text-xs text-pos-muted mt-0.5 mb-3">A lower price during set hours, such as happy hour. It switches on and off by itself, and the till shows the offer so staff can tell customers.</p>
                                        <ScheduleWindowsEditor withPrice basePrice={basePrice} value={formData.price_windows} onChange={(price_windows) => set({ price_windows })} emptyHint="No timed prices." />
                                    </div>
                                </FormSection>

                                <FormSection id="mi-options" title="Options" hint="Choices and extras, such as a drink, a size or toppings.">
                                    <OptionGroups
                                        groups={groups}
                                        onChange={(update) => setFormData(prev => ({ ...prev, customization_options: update(prev.customization_options || []) }))}
                                        copiedGroup={copiedGroup} onCopyGroup={onCopyGroup}
                                        categories={categories} menuItems={menuItems} templates={templates}
                                    />
                                </FormSection>

                                <FormSection id="mi-availability" title="Availability">
                                    <ToggleRow label="On sale" hint="Switch off to take it off every menu straight away." checked={formData.is_available} onChange={(is_available) => set({ is_available })} />
                                    <div>
                                        <p className="text-sm font-semibold mb-1.5">Where it sells</p>
                                        <ChannelPicker value={formData.availability_channel} onChange={(availability_channel) => set({ availability_channel })} />
                                    </div>
                                    <div>
                                        <p className="text-sm font-semibold">Hours</p>
                                        <p className="text-xs text-pos-muted mt-0.5 mb-3">Leave empty to sell it all day. Add a time window for breakfast, lunch or late menus. Outside those times it can&rsquo;t be ordered anywhere: till, online, kiosk or QR.</p>
                                        <ScheduleWindowsEditor value={formData.availability_windows} onChange={(availability_windows) => set({ availability_windows })} emptyHint="Available all day." />
                                    </div>
                                    {(formData.availability_windows || []).length > 0 && (
                                        <ToggleRow
                                            label="Show on the online menu outside these hours"
                                            hint={`${formData.show_outside_hours
                                                ? 'Customers see it greyed out with "Available from…" but can’t order it.'
                                                : 'Hidden from the online menu until it’s available, as on the delivery apps.'} The kiosk and QR menus always hide it.`}
                                            checked={!!formData.show_outside_hours}
                                            onChange={(v) => set({ show_outside_hours: v })}
                                        />
                                    )}
                                </FormSection>

                                <FormSection id="mi-stock" title="Stock">
                                    <ToggleRow label="Track stock for this item" hint="At zero it comes off sale everywhere at once: till, online, kiosk and QR." checked={!!formData.track_stock} onChange={(track_stock) => set({ track_stock })} />
                                    {formData.track_stock && (
                                        <div className="grid grid-cols-2 gap-4">
                                            <Field label="In stock (portions)">
                                                {(id) => <Input id={id} type="number" min="0" step="1" value={formData.stock_quantity} onChange={(e) => set({ stock_quantity: e.target.value })} onWheel={(e) => e.currentTarget.blur()} className={INPUT} />}
                                            </Field>
                                            <Field label="Warn when down to">
                                                {(id) => <Input id={id} type="number" min="0" step="1" value={formData.low_stock_threshold} onChange={(e) => set({ low_stock_threshold: e.target.value })} onWheel={(e) => e.currentTarget.blur()} placeholder="Optional" className={INPUT} />}
                                            </Field>
                                            {formData.auto_86ed && <p className="col-span-2 text-sm text-amber-800">This sold out automatically. Setting stock above zero puts it back on sale.</p>}
                                        </div>
                                    )}
                                </FormSection>

                                <FormSection id="mi-allergens" title="Dietary and allergens">
                                    <div className="grid sm:grid-cols-2 gap-x-8">
                                        <ToggleRow label="Vegetarian" checked={formData.is_vegetarian} onChange={(is_vegetarian) => set({ is_vegetarian })} />
                                        <ToggleRow label="Spicy" checked={formData.is_spicy} onChange={(is_spicy) => set({ is_spicy })} />
                                    </div>
                                    {/* FUNCTIONAL updates: the section calls these in a row (list,
                                        then source, then confirmed). Spreading the render-time
                                        formData made each overwrite the last - the AI's list and
                                        every manual tick were lost, and confirming never stuck. */}
                                    <AllergensSection
                                        value={formData.allergens}
                                        onChange={(v) => setFormData(prev => ({ ...prev, allergens: v }))}
                                        itemName={formData.name}
                                        itemDescription={formData.description}
                                        confirmed={formData.allergens_confirmed}
                                        source={formData.allergens_source}
                                        onConfirmedChange={(v) => setFormData(prev => ({ ...prev, allergens_confirmed: v }))}
                                        onSourceChange={(v) => setFormData(prev => ({ ...prev, allergens_source: v }))}
                                    />
                                </FormSection>

                                <FormSection id="mi-nutrition" title="Nutrition" hint="Per serving.">
                                    <NutritionSection value={formData.nutrition} onChange={(v) => setFormData(prev => ({ ...prev, nutrition: v }))} itemName={formData.name} itemDescription={formData.description} />
                                </FormSection>

                                <FormSection id="mi-display" title="Display">
                                    <ToggleRow label="Popular item" hint="Marks it as popular on your online menu." checked={formData.is_popular} onChange={(is_popular) => set({ is_popular })} />
                                    <ToggleRow label="Offer in the basket" hint="Shows it in the quick-add section of the basket." checked={formData.show_in_cart_quick_add} onChange={(show_in_cart_quick_add) => set({ show_in_cart_quick_add })} />
                                    <div>
                                        <p className="text-sm font-semibold mb-1.5">POS tile colour</p>
                                        <TileColourPicker value={formData.pos_tile_color} onChange={(pos_tile_color) => set({ pos_tile_color })} />
                                        <p className="text-xs text-pos-muted mt-1.5">Pick a colour to make this item stand out on the till. You can set a category&rsquo;s colour by editing the category.</p>
                                    </div>
                                </FormSection>
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-pos-line bg-white flex-shrink-0">
                            <Button type="button" variant="outline" className={SECONDARY} onClick={requestClose}>Cancel</Button>
                            <Button type="submit" disabled={saving} className={`${PRIMARY} flex-1 sm:flex-none sm:min-w-[140px]`}>
                                {saving && <Loader2 className="animate-spin" />}{editing ? 'Save changes' : 'Add item'}
                            </Button>
                        </div>
                    </form>
                </DialogContent>
            </Dialog>

            <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
                <AlertDialogContent className="max-w-md">
                    <AlertDialogHeader>
                        <AlertDialogTitle>{editing ? 'Discard your changes?' : 'Discard this item?'}</AlertDialogTitle>
                        <AlertDialogDescription>What you entered hasn&rsquo;t been saved.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Keep editing</AlertDialogCancel>
                        <AlertDialogAction className="bg-red-700 hover:bg-red-800" onClick={onClose}>Discard</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}
