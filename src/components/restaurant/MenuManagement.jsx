import React, { useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Hash, Plus, Sparkles, RefreshCw, UtensilsCrossed } from 'lucide-react';
import { toast } from 'sonner';
import { duplicateGroupNames } from '@/lib/option-groups';
import ImportFromJustEat from './ImportFromJustEat';
import AIMenuInsights from './AIMenuInsights';
import CustomOptionTemplates from './CustomOptionTemplates';
import AIMenuPerformanceAnalytics from './AIMenuPerformanceAnalytics';
import MenuItemsGrid from './MenuItemsGrid';
import CategoryDialog from './CategoryDialog';
import CategoryBar from './menu-editor/CategoryBar';
import NumberMenuDialog from './menu-editor/NumberMenuDialog';
import { numberClash } from '@/lib/item-number';
import MenuItemForm from './menu-editor/MenuItemForm';
import MenuToolbar from './menu-editor/MenuToolbar';
import { INPUT, PRIMARY, SECONDARY, SELECT } from './menu-editor/fieldStyles';
import { createRecord, deleteRecord, updateRecord } from '@/lib/restaurantData';
import { withCategoryColor } from '@/lib/posTileColors';

const BLANK_ITEM = {
    // Menu board number for POS quick lookup (the "Item #" button on the
    // till). The field existed on the MenuItem entity and the lookup dialog
    // searched it, but this - the menu editor actually in use - had no input
    // for it, so it was always empty and lookup could never match anything.
    menu_item_no: '',
    pos_tile_color: 'none',
    availability_windows: [],
    show_outside_hours: false,
    price_windows: [],
    allergens_confirmed: false,
    allergens_source: null,
    track_stock: false,
    stock_quantity: '',
    low_stock_threshold: '',
    name: '',
    description: '',
    price: '',
    pos_price: '',
    marketplace_price: '',
    availability_channel: 'both',
    category: '',
    subcategory: '',
    image_url: '',
    ai_generated_image: false,
    is_popular: false,
    is_vegetarian: false,
    is_spicy: false,
    is_available: true,
    show_in_cart_quick_add: false,
    customization_options: [],
    allergens: [],
    nutrition: {}
};

const VIEWS = [['items', 'Items'], ['templates', 'Option templates'], ['insights', 'AI insights']];

export default function MenuManagement({ restaurantId }) {
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editingItem, setEditingItem] = useState(null);
    const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
    const [editingCategory, setEditingCategory] = useState(null);

    const [filterCategory, setFilterCategory] = useState('all');
    const [filterAvailable, setFilterAvailable] = useState('all');
    const [selectedItems, setSelectedItems] = useState([]);
    const [uploadingImage, setUploadingImage] = useState(false);
    const [generatingDescription, setGeneratingDescription] = useState(false);
    const [generatingImage, setGeneratingImage] = useState(false);
    const [replacingBackground, setReplacingBackground] = useState(false);
    const [enhancingImage, setEnhancingImage] = useState(false);
    const [aiIngredients, setAiIngredients] = useState('');
    const [aiTone, setAiTone] = useState('enticing');
    const [updateCategoryDialogOpen, setUpdateCategoryDialogOpen] = useState(false);
    const [selectedUpdateCategory, setSelectedUpdateCategory] = useState('');
    const [bgOptionsDialogOpen, setBgOptionsDialogOpen] = useState(false);
    const [bgThemeColor, setBgThemeColor] = useState('');
    const [bgStyle, setBgStyle] = useState('solid');
    const [bgCustomInput, setBgCustomInput] = useState('');
    const [copiedCustomizations, setCopiedCustomizations] = useState(null);   // every group of an item (a list)
    const [copiedGroup, setCopiedGroup] = useState(null);                       // one group, copied inside the form
    const [view, setView] = useState('items');
    const [openedViews, setOpenedViews] = useState(['items']);
    const [search, setSearch] = useState('');
    const [aiImagePrompt, setAiImagePrompt] = useState('');
    const [formData, setFormData] = useState(BLANK_ITEM);
    // The form as it was opened, to tell whether anything has been changed.
    const openedForm = useRef(JSON.stringify(BLANK_ITEM));
    // Which opening of the form this render belongs to. An AI reply or upload that
    // arrives after the form was closed is dropped, so one item's allergens, photo
    // or description can never land in the next item opened.
    const formSession = useRef(0);
    const thisSession = formSession.current;
    const editForm = (update) => {
        if (thisSession !== formSession.current) return false;
        setFormData(update);
        return true;
    };

    const queryClient = useQueryClient();
    const [numbering, setNumbering] = useState(false);

    const { data: menuItems = [], isLoading } = useQuery({
        queryKey: ['menu-items', restaurantId],
        queryFn: () => base44.entities.MenuItem.filter({ restaurant_id: restaurantId }),
    });

    const { data: restaurant } = useQuery({
        queryKey: ['restaurant', restaurantId],
        queryFn: async () => {
            const restaurants = await base44.entities.Restaurant.filter({ id: restaurantId });
            return restaurants[0];
        },
    });

    const createMutation = useMutation({
        mutationFn: (data) => createRecord('MenuItem', { ...data, restaurant_id: restaurantId }),
        onSuccess: () => {
            queryClient.invalidateQueries(['menu-items']);
            toast.success('Menu item added');
            resetForm();
        },
        onError: (err) => toast.error(err?.message || 'Could not save the menu item'),
    });

    const updateMutation = useMutation({
        mutationFn: ({ id, data }) => updateRecord('MenuItem', id, data),
        onSuccess: () => {
            queryClient.invalidateQueries(['menu-items']);
            toast.success('Menu item updated');
            resetForm();
        },
        onError: (err) => toast.error(err?.message || 'Could not save the menu item'),
    });

    const deleteMutation = useMutation({
        mutationFn: (id) => deleteRecord('MenuItem', id),
        onSuccess: () => {
            queryClient.invalidateQueries(['menu-items']);
            toast.success('Menu item deleted');
        },
        onError: (err) => toast.error(err?.message || 'Could not save the menu item'),
    });

    const addCategoryMutation = useMutation({
        mutationFn: ({ categoryName, imageUrl, color }) => {
            const currentCategories = restaurant?.menu_categories || [];
            const currentImages = restaurant?.category_images || {};
            const updates = { menu_categories: [...currentCategories, categoryName] };
            if (imageUrl) updates.category_images = { ...currentImages, [categoryName]: imageUrl };
            if (color) updates.category_colors = { ...(restaurant?.category_colors || {}), [categoryName]: color };
            return saveRestaurantSettings(restaurantId, updates);
        },
        onSuccess: () => {
            queryClient.invalidateQueries(['restaurant']);
            toast.success('Category added');
            setEditingCategory(null);
            setCategoryDialogOpen(false);
        },
    });

    const editCategoryMutation = useMutation({
        mutationFn: ({ oldName, newName, imageUrl, color }) => {
            const currentCategories = restaurant?.menu_categories || [];
            const updatedCategories = currentCategories.map(c => c === oldName ? newName : c);
            const currentImages = { ...(restaurant?.category_images || {}) };
            // Rename image key if category name changed
            if (oldName !== newName && currentImages[oldName]) {
                currentImages[newName] = currentImages[oldName];
                delete currentImages[oldName];
            }
            if (imageUrl !== undefined) currentImages[newName] = imageUrl;
            return saveRestaurantSettings(restaurantId, {
                menu_categories: updatedCategories,
                category_images: currentImages,
                category_colors: withCategoryColor(restaurant?.category_colors, oldName, newName, color)
            });
        },
        onSuccess: async (_, { oldName, newName }) => {
            const itemsToUpdate = menuItems.filter(item => item.category === oldName);
            for (const item of itemsToUpdate) {
                await updateRecord('MenuItem', item.id, { category: newName });
            }
            queryClient.invalidateQueries(['restaurant']);
            queryClient.invalidateQueries(['menu-items']);
            toast.success('Category updated');
            setEditingCategory(null);
            setCategoryDialogOpen(false);
        },
    });

    const removeCategoryMutation = useMutation({
        mutationFn: (categoryName) => {
            const currentCategories = restaurant?.menu_categories || [];
            const currentOrder = restaurant?.category_order || [];
            const currentImages = { ...(restaurant?.category_images || {}) };
            delete currentImages[categoryName];
            return saveRestaurantSettings(restaurantId, {
                menu_categories: currentCategories.filter(c => c !== categoryName),
                category_order: currentOrder.filter(c => c !== categoryName),
                category_images: currentImages,
                category_colors: withCategoryColor(restaurant?.category_colors, categoryName, categoryName, '')
            });
        },
        onSuccess: () => {
            queryClient.invalidateQueries(['restaurant']);
            toast.success('Category removed');
        },
    });

    const reorderCategoriesMutation = useMutation({
        mutationFn: (newOrder) => {
            return saveRestaurantSettings(restaurantId, {
                category_order: newOrder
            });
        },
        onSuccess: () => {
            queryClient.invalidateQueries(['restaurant']);
            toast.success('Category order updated');
        },
    });

    const moveCategory = (index, direction) => {
        const orderedCategories = getOrderedCategories();
        const newOrder = Array.from(orderedCategories);
        const newIndex = direction === 'up' ? index - 1 : index + 1;

        if (newIndex < 0 || newIndex >= newOrder.length) return;

        [newOrder[index], newOrder[newIndex]] = [newOrder[newIndex], newOrder[index]];
        reorderCategoriesMutation.mutate(newOrder);
    };

    const getOrderedCategories = () => {
        const currentOrder = restaurant?.category_order || [];
        const allCategories = restaurant?.menu_categories || [];
        
        // Start with ordered categories
        const ordered = currentOrder.filter(cat => allCategories.includes(cat));
        
        // Add any new categories not in the order yet
        const unordered = allCategories.filter(cat => !currentOrder.includes(cat));
        
        return [...ordered, ...unordered];
    };

    const getOrderedItems = (category) => {
        const itemOrder = restaurant?.item_order || {};
        const categoryOrder = itemOrder[category] || [];
        const categoryItems = menuItems.filter(item => item.category === category);
        
        // Start with ordered items
        const ordered = categoryOrder
            .map(id => categoryItems.find(item => item.id === id))
            .filter(Boolean);
        
        // Add any new items not in the order yet
        const orderedIds = new Set(ordered.map(item => item.id));
        const unordered = categoryItems.filter(item => !orderedIds.has(item.id));
        
        return [...ordered, ...unordered];
    };

    const moveItem = (category, itemId, direction) => {
        const orderedItems = getOrderedItems(category);
        const index = orderedItems.findIndex(item => item.id === itemId);
        if (index === -1) return;
        
        const newIndex = direction === 'left' ? index - 1 : index + 1;
        if (newIndex < 0 || newIndex >= orderedItems.length) return;
        
        const newOrder = Array.from(orderedItems);
        [newOrder[index], newOrder[newIndex]] = [newOrder[newIndex], newOrder[index]];
        
        const currentItemOrder = restaurant?.item_order || {};
        const updatedItemOrder = {
            ...currentItemOrder,
            [category]: newOrder.map(item => item.id)
        };
        
        saveRestaurantSettings(restaurantId, { item_order: updatedItemOrder }).then(() => {
            queryClient.invalidateQueries(['restaurant']);
            toast.success('Item order updated');
        });
    };

    const bulkDeleteMutation = useMutation({
        mutationFn: async (itemIds) => {
            for (const id of itemIds) {
                await deleteRecord('MenuItem', id);
            }
        },
        onSuccess: () => {
            queryClient.invalidateQueries(['menu-items']);
            toast.success(`Deleted ${selectedItems.length} items`);
            setSelectedItems([]);
        },
    });

    const updateItemsFromCategoryMutation = useMutation({
        mutationFn: async (category) => {
            const response = await base44.functions.invoke('updateMenuItemsFromTemplate', {
                restaurant_id: restaurantId,
                update_category: category
            });
            return response.data;
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries(['menu-items']);
            toast.success(`Updated ${data.updated_count} menu items from category`);
            setUpdateCategoryDialogOpen(false);
            setSelectedUpdateCategory('');
        },
        onError: () => {
            toast.error('Failed to update menu items');
        }
    });

    const toggleAvailability = (item) => {
        updateMutation.mutate({
            id: item.id,
            data: { is_available: !item.is_available }
        });
    };

    const handleImageUpload = async (file) => {
        setUploadingImage(true);
        try {
            // Optimize image before uploading
            const optimizedFile = await optimizeImage(file);
            const result = await base44.integrations.Core.UploadFile({ file: optimizedFile });
            if (editForm(prev => ({ ...prev, image_url: result.file_url, ai_generated_image: false }))) toast.success('Photo uploaded');
        } catch (error) {
            toast.error('Failed to upload image');
        } finally {
            setUploadingImage(false);
        }
    };

    const optimizeImage = (file) => {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');
                    
                    // Set max dimensions for menu images
                    const MAX_WIDTH = 800;
                    const MAX_HEIGHT = 800;
                    let width = img.width;
                    let height = img.height;
                    
                    // Calculate new dimensions while maintaining aspect ratio
                    if (width > height) {
                        if (width > MAX_WIDTH) {
                            height *= MAX_WIDTH / width;
                            width = MAX_WIDTH;
                        }
                    } else {
                        if (height > MAX_HEIGHT) {
                            width *= MAX_HEIGHT / height;
                            height = MAX_HEIGHT;
                        }
                    }
                    
                    canvas.width = width;
                    canvas.height = height;
                    
                    // Draw image with optimization
                    ctx.drawImage(img, 0, 0, width, height);
                    
                    // Convert to WebP format for better compression (with fallback to JPEG)
                    canvas.toBlob(
                        (blob) => {
                            if (blob) {
                                const optimizedFile = new File([blob], file.name.replace(/\.\w+$/, '.webp'), {
                                    type: 'image/webp',
                                    lastModified: Date.now()
                                });
                                resolve(optimizedFile);
                            } else {
                                // Fallback to JPEG if WebP not supported
                                canvas.toBlob(
                                    (jpegBlob) => {
                                        const fallbackFile = new File([jpegBlob], file.name.replace(/\.\w+$/, '.jpg'), {
                                            type: 'image/jpeg',
                                            lastModified: Date.now()
                                        });
                                        resolve(fallbackFile);
                                    },
                                    'image/jpeg',
                                    0.85
                                );
                            }
                        },
                        'image/webp',
                        0.85
                    );
                };
                img.onerror = reject;
                img.src = e.target.result;
            };
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
    };

    const generateDescription = async () => {
        if (!formData.name) {
            toast.error('Enter the item name first');
            return;
        }

        setGeneratingDescription(true);
        try {
            const toneInstructions = {
                enticing: 'Write an enticing, mouth-watering description that makes customers want to order this dish',
                descriptive: 'Write a clear, informative description that accurately describes the dish',
                simple: 'Write a brief, straightforward description in simple language'
            };

            const prompt = `Create a short, compelling menu item description for a restaurant.

Item Name: ${formData.name}
Category: ${formData.category || 'Not specified'}
${aiIngredients ? `Ingredients/Keywords: ${aiIngredients}` : ''}
${formData.is_vegetarian ? 'Note: This is a vegetarian dish' : ''}
${formData.is_spicy ? 'Note: This is a spicy dish' : ''}

Tone: ${toneInstructions[aiTone]}

CRITICAL REQUIREMENTS:
- MAXIMUM 2 SHORT sentences only - keep it brief!
- About 20-30 words total
- Highlight only the most important ingredients
- Make it appetizing but concise
- No markdown or special formatting
- Just return the description text, nothing else`;

            const result = await base44.integrations.Core.InvokeLLM({ prompt });
            if (editForm(prev => ({ ...prev, description: result.trim() }))) toast.success('Description written');
        } catch (error) {
            toast.error('Failed to generate description');
        } finally {
            setGeneratingDescription(false);
        }
    };

    const generateImage = async () => {
        if (!formData.name) {
            toast.error('Enter the item name first');
            return;
        }

        setGeneratingImage(true);
        try {
            const themeColor = restaurant?.theme_primary_color || '#f97316';
            const userHints = aiImagePrompt ? ` Additional details: ${aiImagePrompt}.` : '';
            const ingredientsHint = aiIngredients ? ` Ingredients visible: ${aiIngredients}.` : '';
            const dietaryHint = [formData.is_vegetarian && 'vegetarian', formData.is_spicy && 'spicy garnish'].filter(Boolean).join(', ');
            const prompt = `Professional food photography of ${formData.name}${formData.category ? ` (${formData.category})` : ''}, ISOLATED item only on a clean solid ${themeColor} background, centered composition, beautifully plated, garnished, studio lighting, high-end presentation, remove any other background elements, ultra detailed, 8k.${ingredientsHint}${dietaryHint ? ` Style: ${dietaryHint}.` : ''}${userHints} Include small "AI" text watermark in bottom right corner`;

            const result = await base44.integrations.Core.GenerateImage({ prompt });
            if (editForm(prev => ({ ...prev, image_url: result.url, ai_generated_image: true }))) toast.success('Photo created');
        } catch (error) {
            toast.error('Failed to generate image');
        } finally {
            setGeneratingImage(false);
        }
    };

    const openBackgroundOptions = () => {
        if (!formData.image_url) {
            toast.error('Please add an image first');
            return;
        }
        setBgThemeColor(restaurant?.theme_primary_color || '#f97316');
        setBgStyle('solid');
        setBgCustomInput('');
        setBgOptionsDialogOpen(true);
    };

    const replaceBackground = async () => {
        setReplacingBackground(true);
        setBgOptionsDialogOpen(false);
        
        try {
            let backgroundDescription = '';
            
            if (bgStyle === 'solid') {
                backgroundDescription = `clean, solid ${bgThemeColor} color background`;
            } else if (bgStyle === 'wooden') {
                backgroundDescription = `elegant wooden table surface background, natural wood grain texture, ${bgThemeColor} tones`;
            } else if (bgStyle === 'marble') {
                backgroundDescription = `luxurious marble countertop background, ${bgThemeColor} marble with subtle veining`;
            } else if (bgStyle === 'gradient') {
                backgroundDescription = `smooth gradient background transitioning from ${bgThemeColor} to lighter shades`;
            } else if (bgStyle === 'custom' && bgCustomInput) {
                backgroundDescription = bgCustomInput;
            }

            const prompt = `Keep the exact same food item from the reference image - preserve its appearance, colors, garnishes, and plating exactly as shown. Only replace the background with: ${backgroundDescription}. Enhance the composition by centering or repositioning the food item for better visual appeal. Professional restaurant photography, studio lighting, high quality, 8k`;

            const result = await base44.integrations.Core.GenerateImage({ 
                prompt,
                existing_image_urls: [formData.image_url]
            });
            if (editForm(prev => ({ ...prev, image_url: result.url, ai_generated_image: true }))) toast.success('Background changed');
        } catch (error) {
            toast.error('Failed to replace background');
        } finally {
            setReplacingBackground(false);
        }
    };

    const enhanceImage = async () => {
        if (!formData.image_url) {
            toast.error('Please add an image first');
            return;
        }

        setEnhancingImage(true);
        try {
            const prompt = `Enhance this food photography to professional restaurant quality. Improve lighting, colors, sharpness, and overall appeal. Make the food look more appetizing and vibrant. Keep the same dish and composition but optimize the presentation, garnishing, and visual quality. Professional photography, studio quality, high resolution, 8k`;

            const result = await base44.integrations.Core.GenerateImage({ 
                prompt,
                existing_image_urls: [formData.image_url]
            });
            if (editForm(prev => ({ ...prev, image_url: result.url, ai_generated_image: true }))) toast.success('Photo improved');
        } catch (error) {
            toast.error('Failed to enhance image');
        } finally {
            setEnhancingImage(false);
        }
    };

    const handleBulkDelete = () => {
        if (confirm(`Delete ${selectedItems.length} selected items?`)) {
            bulkDeleteMutation.mutate(selectedItems);
        }
    };

    const toggleSelectItem = (itemId) => {
        setSelectedItems(prev => 
            prev.includes(itemId) 
                ? prev.filter(id => id !== itemId)
                : [...prev, itemId]
        );
    };

    const toggleSelectAll = () => {
        if (selectedItems.length === filteredMenuItems.length) {
            setSelectedItems([]);
        } else {
            setSelectedItems(filteredMenuItems.map(item => item.id));
        }
    };

    const categories = getOrderedCategories();
    
    const filteredMenuItems = menuItems.filter(item => {
        const matchesCategory = filterCategory === 'all' || item.category === filterCategory;
        const matchesAvailability = filterAvailable === 'all' || 
            (filterAvailable === 'available' && item.is_available !== false) ||
            (filterAvailable === 'unavailable' && item.is_available === false);
        const term = search.trim().toLowerCase();
        const matchesSearch = !term || (item.name || '').toLowerCase().includes(term) || String(item.menu_item_no || '').toLowerCase() === term;
        return matchesCategory && matchesAvailability && matchesSearch;
    });

    const openForm = (item, values) => {
        formSession.current += 1;
        setEditingItem(item);
        setFormData(values);
        openedForm.current = JSON.stringify(values);
        setAiIngredients('');
        setAiImagePrompt('');
        setDialogOpen(true);
    };

    const resetForm = () => {
        formSession.current += 1;
        setFormData(BLANK_ITEM);
        setEditingItem(null);
        setDialogOpen(false);
    };

    const handleEdit = (item) => {
        // A copy, so changes that are cancelled never touch the saved item on screen.
        const customizations = JSON.parse(JSON.stringify(item.customization_options || [])).map(opt => ({
            ...opt,
            meal_customizations: opt.meal_customizations || []
        }));
        openForm(item, {
            menu_item_no: item.menu_item_no || '',
            pos_tile_color: item.pos_tile_color || 'none',
            availability_windows: item.availability_windows || [],
            show_outside_hours: item.show_outside_hours === true,
            price_windows: item.price_windows || [],
            allergens_confirmed: Boolean(item.allergens_confirmed),
            allergens_source: item.allergens_source || null,
            track_stock: Boolean(item.track_stock),
            stock_quantity: item.stock_quantity ?? '',
            low_stock_threshold: item.low_stock_threshold ?? '',
            auto_86ed: Boolean(item.auto_86ed),
            name: item.name,
            description: item.description || '',
            price: String(item.price ?? ''),
            pos_price: item.pos_price != null ? item.pos_price.toString() : '',
            marketplace_price: item.platform_prices?.default != null ? String(item.platform_prices.default) : '',
            availability_channel: item.availability_channel || 'both',
            category: item.category || '',
            subcategory: item.subcategory || '',
            image_url: item.image_url || '',
            ai_generated_image: item.ai_generated_image || false,
            is_popular: item.is_popular || false,
            is_vegetarian: item.is_vegetarian || false,
            is_spicy: item.is_spicy || false,
            is_available: item.is_available !== false,
            show_in_cart_quick_add: item.show_in_cart_quick_add || false,
            customization_options: customizations,
            allergens: item.allergens || [],
            nutrition: item.nutrition || {}
        });
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (createMutation.isPending || updateMutation.isPending) return;   // a double tap must not add it twice
        const clash = numberClash(menuItems, formData.menu_item_no, editingItem?.id);
        if (clash) { toast.error(`${clash.name} already has the number ${clash.menu_item_no}. Give this item another one.`); return; }
        // Choices are stored by option-group NAME, so two groups with the same
        // name (or two with no name) share one slot and one choice overwrites
        // the other - an extra could be lost from the order and not charged.
        const dupes = duplicateGroupNames(formData.customization_options);
        if (dupes.length) {
            toast.error(`Two option groups have the same name (${dupes.join(', ')}). Give each group its own name, e.g. "Drink" and "Extras".`, { duration: 8000 });
            return;
        }
        // Drop incomplete time windows before saving. The pricing logic already
        // ignores a blank price (it used to read '' as £0 and give the item away),
        // but nothing half-entered should reach the database at all - defence in
        // depth on something that moves money.
        // Who is declaring the allergens. Read here rather than assumed: an
        // undeclared variable would throw on every save, optional chaining or not.
        let confirmedBy;
        if (formData.allergens_confirmed && !editingItem?.allergens_confirmed) {
            try { const u = await base44.auth.me(); confirmedBy = u?.email || u?.full_name || undefined; }
            catch { /* attribution is best-effort - never block saving a menu item */ }
        }

        const completeWindow = (w) => w && /^\d{1,2}:\d{2}$/.test(w.start || '') && /^\d{1,2}:\d{2}$/.test(w.end || '');
        const data = {
            ...formData,
            price: parseFloat(formData.price),
            pos_price: formData.pos_price !== '' ? parseFloat(formData.pos_price) : null,
            // One marketplace price covers every platform, stored under `default`.
            // A per-platform price can be added later without migrating anything -
            // see marketplacePrice() in uber-menu-mapping.js.
            platform_prices: formData.marketplace_price !== ''
                ? { ...(editingItem?.platform_prices || {}), default: parseFloat(formData.marketplace_price) }
                : (() => { const { default: _drop, ...rest } = editingItem?.platform_prices || {}; return Object.keys(rest).length ? rest : null; })(),
            availability_windows: (formData.availability_windows || []).filter(completeWindow),
            // Stock. Restocking an item that ran out AUTOMATICALLY brings it back
            // on sale; an item a manager switched off by hand stays off - the
            // same rule applyOrderStock uses when a void returns stock.
            // Record WHO declared the allergens - the business is legally
            // responsible for their accuracy.
            allergens_confirmed: Boolean(formData.allergens_confirmed),
            allergens_source: formData.allergens_source || undefined,
            ...(formData.allergens_confirmed && !editingItem?.allergens_confirmed
                ? { allergens_confirmed_at: new Date().toISOString(), allergens_confirmed_by: confirmedBy }
                : {}),
            track_stock: Boolean(formData.track_stock),
            stock_quantity: formData.track_stock && formData.stock_quantity !== ''
                ? Math.max(0, Math.floor(Number(formData.stock_quantity))) : null,
            low_stock_threshold: formData.track_stock && formData.low_stock_threshold !== ''
                ? Math.max(0, Math.floor(Number(formData.low_stock_threshold))) : null,
            ...(formData.track_stock && formData.auto_86ed && Number(formData.stock_quantity) > 0
                ? { is_available: true, auto_86ed: false } : {}),
            price_windows: (formData.price_windows || [])
                .filter(completeWindow)
                .filter(w => w.price !== '' && w.price !== null && w.price !== undefined && Number.isFinite(Number(w.price)))
                .map(w => ({ ...w, price: Number(w.price) })),
        };

        if (editingItem) {
            updateMutation.mutate({ id: editingItem.id, data });
        } else {
            createMutation.mutate(data);
        }
    };

    const showView = (next) => {
        setView(next);
        setOpenedViews(prev => (prev.includes(next) ? prev : [...prev, next]));
    };

    const gridActions = {
        selectedItems,
        copiedCustomizations,
        onToggleSelect: toggleSelectItem,
        onToggleAvailability: toggleAvailability,
        onEdit: handleEdit,
        onDelete: (id) => deleteMutation.mutate(id),
        onCopyCustomizations: (item) => {
            setCopiedCustomizations(JSON.parse(JSON.stringify(item.customization_options)));
            toast.success('Options copied');
        },
        onPasteCustomizations: (item) => {
            handleEdit(item);
            setFormData(prev => ({ ...prev, customization_options: JSON.parse(JSON.stringify(copiedCustomizations)) }));
            toast.success('Options pasted. Save the item to keep them.');
        },
    };

    // An item whose category was removed belongs to no list below; without this
    // it was counted but never shown.
    const looseItems = restaurant ? filteredMenuItems.filter(item => !item.category || !categories.includes(item.category)) : [];
    const shownIds = new Set(filteredMenuItems.map(item => item.id));

    const ai = {
        ingredients: aiIngredients, setIngredients: setAiIngredients,
        tone: aiTone, setTone: setAiTone,
        writing: generatingDescription, generateDescription,
        imageHints: aiImagePrompt, setImageHints: setAiImagePrompt,
        themeColor: restaurant?.theme_primary_color,
        imageBusy: (uploadingImage && 'Uploading photo') || (generatingImage && 'Creating photo') || (enhancingImage && 'Improving photo') || (replacingBackground && 'Changing background') || null,
        upload: handleImageUpload, generateImage, enhanceImage, openBackground: openBackgroundOptions,
        removeImage: () => editForm(prev => ({ ...prev, image_url: '', ai_generated_image: false })),
    };

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div role="tablist" aria-label="Menu" className="flex w-full sm:w-auto p-1 rounded-xl bg-white border border-pos-line">
                    {VIEWS.map(([key, label]) => (
                        <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => showView(key)}
                            className={`flex-1 sm:flex-none h-10 !min-h-[40px] px-2 sm:px-4 rounded-lg text-[13px] sm:text-sm font-semibold whitespace-nowrap transition-colors ${view === key ? 'bg-pos-text text-white' : 'text-pos-muted hover:text-pos-text'}`}>
                            {label}
                        </button>
                    ))}
                </div>
                {view === 'items' && (
                    <div className="flex w-full sm:w-auto gap-2">
                        <div className="flex-1 sm:flex-none"><ImportFromJustEat restaurantId={restaurantId} /></div>
                        {menuItems.length > 0 && restaurant && <Button variant="outline" className={`${SECONDARY} flex-1 sm:flex-none`} onClick={() => setNumbering(true)}><Hash /> Number the menu</Button>}
                        <Button className={`${PRIMARY} flex-1 sm:flex-none`} onClick={() => openForm(null, BLANK_ITEM)}><Plus /> Add menu item</Button>
                    </div>
                )}
            </div>

            <div hidden={view !== 'items'} className="space-y-5">
                <CategoryBar
                    categories={categories}
                    images={restaurant?.category_images}
                    onMove={moveCategory}
                    onEdit={(category) => { setEditingCategory(category); setCategoryDialogOpen(true); }}
                    onRemove={(category) => { if (confirm(`Remove category "${category}"?`)) removeCategoryMutation.mutate(category); }}
                    onAdd={() => setCategoryDialogOpen(true)}
                    onUpdateFrom={() => setUpdateCategoryDialogOpen(true)}
                />

                {menuItems.length > 0 && (
                    <MenuToolbar
                        search={search} onSearch={setSearch}
                        categories={categories} category={filterCategory} onCategory={setFilterCategory}
                        availability={filterAvailable} onAvailability={setFilterAvailable}
                        shown={filteredMenuItems.length} total={menuItems.length}
                        selectedCount={selectedItems.length}
                        allSelected={selectedItems.length === filteredMenuItems.length && filteredMenuItems.length > 0}
                        onSelectAll={toggleSelectAll} onClearSelection={() => setSelectedItems([])}
                        onDeleteSelected={handleBulkDelete} deleting={bulkDeleteMutation.isPending}
                    />
                )}

                {isLoading && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3" role="status" aria-label="Loading the menu">
                        {[0, 1, 2, 3].map(i => <div key={i} className="h-44 rounded-xl bg-white border border-pos-line animate-pulse" />)}
                    </div>
                )}
                {!isLoading && menuItems.length === 0 && (
                    <div className="rounded-xl border border-dashed border-pos-line bg-white px-6 py-14 text-center">
                        <UtensilsCrossed className="h-8 w-8 text-pos-muted mx-auto" />
                        <h3 className="text-base font-bold text-pos-text mt-3">Your menu is empty</h3>
                        <p className="text-sm text-pos-muted mt-1 mb-5">Add your first item, or bring your menu across from Just Eat.</p>
                        <Button className={PRIMARY} onClick={() => openForm(null, BLANK_ITEM)}><Plus /> Add menu item</Button>
                    </div>
                )}
                {menuItems.length > 0 && filteredMenuItems.length === 0 && (
                    <div className="rounded-xl border border-dashed border-pos-line bg-white px-6 py-10 text-center">
                        <p className="text-sm text-pos-muted mb-4">No items match your search or filters.</p>
                        <Button variant="outline" className={SECONDARY} onClick={() => { setSearch(''); setFilterCategory('all'); setFilterAvailable('all'); }}>Show all items</Button>
                    </div>
                )}

                <div className="space-y-8">
                    <MenuItemsGrid {...gridActions} items={looseItems} title="Without a category" hint="Edit an item to give it a category." />
                    {categories.map(category => (
                        <MenuItemsGrid
                            key={category} {...gridActions} title={category}
                            items={getOrderedItems(category).filter(item => shownIds.has(item.id))}
                            onMoveItem={(itemId, direction) => moveItem(category, itemId, direction)}
                        />
                    ))}
                </div>
            </div>

            {openedViews.includes('templates') && <div hidden={view !== 'templates'}><CustomOptionTemplates restaurantId={restaurantId} /></div>}
            {/* Opened on request: the first of these reads every order the shop has taken. */}
            {openedViews.includes('insights') && (
                <div hidden={view !== 'insights'} className="space-y-5">
                    <AIMenuInsights restaurantId={restaurantId} />
                    <AIMenuPerformanceAnalytics restaurantId={restaurantId} />
                </div>
            )}

            {numbering && (
                <NumberMenuDialog restaurant={restaurant} onClose={() => setNumbering(false)}
                    groups={[...categories.map(name => ({ name, items: getOrderedItems(name) })), { name: 'Without a category', items: menuItems.filter(i => !i.category || !categories.includes(i.category)) }]
                        // the till does not sell what is only online; one that has a number still holds it
                        .map(g => ({ ...g, items: g.items.filter(i => i.availability_channel !== 'online_only' || i.menu_item_no) })).filter(g => g.items.length)}
                    onSaved={async () => { await queryClient.invalidateQueries(['menu-items']); setNumbering(false); }} />
            )}

            <MenuItemForm
                open={dialogOpen} editing={editingItem}
                isDirty={() => JSON.stringify(formData) !== openedForm.current}
                saving={createMutation.isPending || updateMutation.isPending}
                onClose={resetForm} onSubmit={handleSubmit}
                formData={formData} setFormData={editForm}
                categories={categories} menuItems={menuItems} templates={restaurant?.custom_option_templates || []}
                ai={ai} copiedGroup={copiedGroup} onCopyGroup={setCopiedGroup}
            />

            <CategoryDialog
                open={categoryDialogOpen}
                onOpenChange={(open) => {
                    setCategoryDialogOpen(open);
                    if (!open) setEditingCategory(null);
                }}
                editingCategory={editingCategory}
                restaurant={restaurant}
                onSave={({ name, imageUrl, color, oldName }) => {
                    if (oldName) {
                        editCategoryMutation.mutate({ oldName, newName: name, imageUrl, color });
                    } else {
                        addCategoryMutation.mutate({ categoryName: name, imageUrl, color });
                    }
                }}
            />

            <Dialog open={updateCategoryDialogOpen} onOpenChange={setUpdateCategoryDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Update items from a category</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <p className="text-sm text-gray-600">
                            Refreshes every item whose options were filled from this category, such as “Choose a side” or “Pick a drink”.
                        </p>
                        <div>
                            <Label className="block mb-1.5">Category</Label>
                            <select
                                value={selectedUpdateCategory}
                                onChange={(e) => setSelectedUpdateCategory(e.target.value)}
                                className={SELECT}
                            >
                                <option value="">Choose a category...</option>
                                {categories.map((cat) => (
                                    <option key={cat} value={cat}>{cat}</option>
                                ))}
                            </select>
                            <p className="text-xs text-gray-500 mt-2">
                                All items using "{selectedUpdateCategory || 'this category'}" options will be updated with current items from that category
                            </p>
                        </div>
                        <div className="flex justify-end gap-2">
                            <Button variant="outline" className={SECONDARY} onClick={() => {
                                setUpdateCategoryDialogOpen(false);
                                setSelectedUpdateCategory('');
                            }}>
                                Cancel
                            </Button>
                            <Button
                                onClick={() => updateItemsFromCategoryMutation.mutate(selectedUpdateCategory)}
                                disabled={!selectedUpdateCategory || updateItemsFromCategoryMutation.isPending}
                                className={PRIMARY}
                            >
                                {updateItemsFromCategoryMutation.isPending ? (
                                    <>
                                        <RefreshCw className="animate-spin" />
                                        Updating...
                                    </>
                                ) : (
                                    <>
                                        <RefreshCw />
                                        Update Items
                                    </>
                                )}
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog open={bgOptionsDialogOpen} onOpenChange={setBgOptionsDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Change the photo background</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div>
                            <Label className="block mb-1.5">Style</Label>
                            <select
                                value={bgStyle}
                                onChange={(e) => setBgStyle(e.target.value)}
                                className={SELECT}
                            >
                                <option value="solid">Solid colour</option>
                                <option value="wooden">Wooden table</option>
                                <option value="marble">Marble surface</option>
                                <option value="gradient">Gradient</option>
                                <option value="custom">Your own description</option>
                            </select>
                        </div>

                        {bgStyle !== 'custom' && (
                            <div>
                                <Label className="block mb-1.5">Colour</Label>
                                <div className="flex gap-2">
                                    <Input
                                        type="color"
                                        value={bgThemeColor}
                                        onChange={(e) => setBgThemeColor(e.target.value)}
                                        className="w-20 h-11 p-1"
                                    />
                                    <Input
                                        type="text"
                                        value={bgThemeColor}
                                        onChange={(e) => setBgThemeColor(e.target.value)}
                                        placeholder="#f97316"
                                        className={`${INPUT} flex-1`}
                                    />
                                </div>
                            </div>
                        )}

                        {bgStyle === 'custom' && (
                            <div>
                                <Label className="block mb-1.5">Describe the background</Label>
                                <Textarea
                                    value={bgCustomInput}
                                    onChange={(e) => setBgCustomInput(e.target.value)}
                                    placeholder="e.g., rustic wooden table with scattered herbs, soft natural lighting..."
                                    rows={3}
                                />
                                <p className="text-xs text-gray-500 mt-1">
                                    Describe the background you want. Be specific about textures, colours and mood.
                                </p>
                            </div>
                        )}

                        <div className="bg-pos-ground rounded-lg p-3">
                            <p className="text-sm text-pos-text">
                                <strong>Preview:</strong> {
                                    bgStyle === 'solid' ? `Clean solid ${bgThemeColor} background` :
                                    bgStyle === 'wooden' ? `Wooden table surface with ${bgThemeColor} tones` :
                                    bgStyle === 'marble' ? `${bgThemeColor} marble countertop` :
                                    bgStyle === 'gradient' ? `Gradient from ${bgThemeColor} to lighter shades` :
                                    bgCustomInput || 'Enter custom description'
                                }
                            </p>
                        </div>

                        <div className="flex justify-end gap-2">
                            <Button variant="outline" className={SECONDARY} onClick={() => setBgOptionsDialogOpen(false)}>
                                Cancel
                            </Button>
                            <Button
                                onClick={replaceBackground}
                                disabled={bgStyle === 'custom' && !bgCustomInput.trim()}
                                className={PRIMARY}
                            >
                                <Sparkles />
                                Change background
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}