import React, { useRef } from 'react';
import { ImagePlus, Loader2, Paintbrush, Sparkles, Trash2, Upload, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import AIFoodImageEnhancer from '../AIFoodImageEnhancer';
import Field from './Field';
import { INPUT, SECONDARY } from './fieldStyles';

/** The item's picture: upload or link one, or use the AI photo tools. */
export default function PhotoEditor({ url, itemName, themeColor, hints, onHintsChange, onUrlChange, onUpload, onRemove, onEnhanced, busy, onGenerate, onEnhance, onChangeBackground }) {
    const fileRef = useRef(null);
    const working = !!busy;
    return (
        <>
            <div className="flex flex-col sm:flex-row gap-4">
                <button type="button" onClick={() => fileRef.current?.click()} disabled={working}
                    aria-label={url ? 'Replace photo' : 'Upload a photo'}
                    className={`relative w-full sm:w-44 aspect-[4/3] sm:aspect-square flex-shrink-0 rounded-xl overflow-hidden flex items-center justify-center bg-pos-ground ${url ? '' : 'border-2 border-dashed border-pos-line hover:border-pos-muted'}`}>
                    {url
                        ? <img src={url} alt={itemName || 'Menu item'} className="h-full w-full object-cover" />
                        : <span className="flex flex-col items-center gap-2 text-sm font-medium text-pos-muted"><ImagePlus className="h-6 w-6" />Upload a photo</span>}
                    {working && (
                        <span role="status" className="absolute inset-0 bg-white/85 flex flex-col items-center justify-center gap-2 text-sm font-medium text-pos-text px-3 text-center">
                            <Loader2 className="h-5 w-5 animate-spin" />{busy}
                        </span>
                    )}
                </button>
                <div className="flex-1 min-w-0 space-y-4">
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" className={SECONDARY} disabled={working} onClick={() => fileRef.current?.click()}>
                            <Upload /> {url ? 'Replace photo' : 'Upload photo'}
                        </Button>
                        {url && (
                            <Button type="button" variant="ghost" disabled={working} onClick={onRemove} className="rounded-lg text-red-700 hover:text-red-700 hover:bg-red-50">
                                <Trash2 /> Remove
                            </Button>
                        )}
                    </div>
                    <input ref={fileRef} type="file" accept="image/*" className="hidden" tabIndex={-1}
                        onChange={(e) => { const file = e.target.files?.[0]; if (file) onUpload(file); e.target.value = ''; }} />
                    <Field label="Or use a photo link">
                        {(id) => <Input id={id} value={url} onChange={(e) => onUrlChange(e.target.value)} placeholder="https://" disabled={working} className={INPUT} />}
                    </Field>
                </div>
            </div>

            <div className="rounded-lg bg-pos-ground p-3 sm:p-4 space-y-3">
                <Field label="AI photo tools" hint={themeColor ? <>New backgrounds use your brand colour <span className="inline-block w-3 h-3 rounded-full align-[-1px]" style={{ backgroundColor: themeColor }} /> unless you choose another.</> : null}>
                    {(id) => <Input id={id} value={hints} onChange={(e) => onHintsChange(e.target.value)} disabled={working} className={INPUT} placeholder="What to show, e.g. on a wooden board with dipping sauce" />}
                </Field>
                <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" className={SECONDARY} disabled={working || !itemName} onClick={onGenerate}><Wand2 /> Create a photo</Button>
                    {url && (
                        <>
                            <Button type="button" variant="outline" className={SECONDARY} disabled={working} onClick={onEnhance}><Sparkles /> Improve</Button>
                            <Button type="button" variant="outline" className={SECONDARY} disabled={working} onClick={onChangeBackground}><Paintbrush /> Change background</Button>
                            <AIFoodImageEnhancer imageUrl={url} itemName={itemName} disabled={working} onImageUpdate={onEnhanced} className={SECONDARY} />
                        </>
                    )}
                </div>
                {!itemName && <p className="text-xs text-pos-muted">Enter the item name first to create a photo.</p>}
                <p className="text-xs text-pos-muted leading-relaxed">
                    AI photos are for illustration and may not match the dish you serve. AI edits can change the original picture, so check the result. Consider adding a disclaimer on your menu.
                </p>
            </div>
        </>
    );
}
