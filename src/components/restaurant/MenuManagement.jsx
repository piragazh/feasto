import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { saveRestaurantSettings } from '@/lib/restaurantSettings';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Plus, Edit, Trash2, ChevronLeft, ChevronRight, Image as ImageIcon, Sparkles, Wand2, RefreshCw, Copy, Clipboard } from 'lucide-react';
import { toast } from 'sonner';
import { duplicateGroupNames } from '@/lib/option-groups';
import ScheduleWindowsEditor from './ScheduleWindowsEditor';
import { AllergensSection, NutritionSection, SubcategorySection } from './MenuItemAdvancedFields';
import AIFoodImageEnhancer from './AIFoodImageEnhancer';
import ImportFromJustEat from './ImportFromJustEat';
import AIMenuInsights from './AIMenuInsights';
import CustomOptionTemplates from './CustomOptionTemplates';
import AIMenuPerformanceAnalytics from './AIMenuPerformanceAnalytics';
import MenuItemsGrid from './MenuItemsGrid';
import CategoryDialog from './CategoryDialog';
import { useMoney } from '@/lib/MoneyContext';
import { createRecord, deleteRecord, updateRecord } from '@/lib/restaurantData';
import { withCategoryColor } from '@/lib/posTileColors';

export default function MenuManagement({ restaurantId }) {
    const { prefix, symbol } = useMoney();
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editingItem, setEditingItem] = useState(null);
    const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
    const [editingCategory, setEditingCategory] = useState(null);
    const [newCategoryName, setNewCategoryName] = useState('');
    const [newCategoryImage, setNewCategoryImage] = useState('');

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
    const [copiedCustomizations, setCopiedCustomizations] = useState(null);
    const [aiImagePrompt, setAiImagePrompt] = useState('');
    const [formData, setFormData] = useState({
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
    });

    const queryClient = useQueryClient();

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
            setNewCategoryName('');
            setNewCategoryImage('');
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
            setNewCategoryName('');
            setNewCategoryImage('');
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
            setFormData({ ...formData, image_url: result.file_url, ai_generated_image: false });
            toast.success('Image uploaded and optimized');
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
            toast.error('Please enter item name first');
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
            setFormData({ ...formData, description: result.trim() });
            toast.success('Description generated!');
        } catch (error) {
            toast.error('Failed to generate description');
        } finally {
            setGeneratingDescription(false);
        }
    };

    const generateImage = async () => {
        if (!formData.name) {
            toast.error('Please enter item name first');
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
            setFormData({ ...formData, image_url: result.url, ai_generated_image: true });
            toast.success('Image generated!');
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
            setFormData({ ...formData, image_url: result.url, ai_generated_image: true });
            toast.success('Background replaced!');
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
            setFormData({ ...formData, image_url: result.url, ai_generated_image: true });
            toast.success('Image enhanced!');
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
        return matchesCategory && matchesAvailability;
    });

    const resetForm = () => {
        setFormData({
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
        });
        setEditingItem(null);
        setDialogOpen(false);
    };

    const handleEdit = (item) => {
        setEditingItem(item);
        const customizations = (item.customization_options || []).map(opt => ({
            ...opt,
            meal_customizations: opt.meal_customizations || []
        }));
        setFormData({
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
            price: item.price.toString(),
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
        setDialogOpen(true);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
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

    return (
        <div className="space-y-6">
            <AIMenuPerformanceAnalytics restaurantId={restaurantId} />
            
            <AIMenuInsights restaurantId={restaurantId} />
            
            <CustomOptionTemplates restaurantId={restaurantId} />
            
            <Card>
                <CardContent className="pt-6">
                    <div className="flex items-center justify-between mb-4">
                        <div>
                            <h3 className="text-lg font-semibold">Menu Categories</h3>
                            <p className="text-sm text-gray-500">Drag to reorder how categories appear on your menu</p>
                        </div>
                        <div className="flex gap-2">
                            <Button 
                                size="sm" 
                                variant="outline"
                                onClick={() => setUpdateCategoryDialogOpen(true)}
                                title="Update items that use category-based options"
                            >
                                <RefreshCw className="h-4 w-4 mr-2" />
                                Update from Category
                            </Button>
                            <Button 
                                size="sm" 
                                variant="outline"
                                onClick={() => setCategoryDialogOpen(true)}
                            >
                                <Plus className="h-4 w-4 mr-2" />
                                Add Category
                            </Button>
                        </div>
                    </div>
                    {categories.length === 0 ? (
                        <p className="text-sm text-gray-500">No categories yet. Add your first category to organize your menu.</p>
                    ) : (
                        <div className="flex flex-wrap gap-2">
                            {categories.map((category, index) => {
                                const catImage = restaurant?.category_images?.[category];
                                return (
                                <div key={category} className="flex items-center gap-1.5 px-3 py-2 bg-gray-50 rounded-lg border border-gray-200 hover:border-gray-300 transition-colors group">
                                    <button
                                        onClick={() => moveCategory(index, 'up')}
                                        disabled={index === 0}
                                        className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-gray-200 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                                        title="Move left"
                                    >
                                        <ChevronLeft className="h-3.5 w-3.5 text-gray-600" />
                                    </button>

                                    {catImage ? (
                                        <img src={catImage} alt={category} className="w-6 h-6 rounded object-cover flex-shrink-0" />
                                    ) : (
                                        <div className="w-6 h-6 rounded bg-orange-100 flex items-center justify-center flex-shrink-0">
                                            <ImageIcon className="h-3 w-3 text-orange-400" />
                                        </div>
                                    )}
                                    
                                    <span className="font-medium text-sm text-gray-900 whitespace-nowrap">{category}</span>
                                    
                                    <button
                                        onClick={() => moveCategory(index, 'down')}
                                        disabled={index === categories.length - 1}
                                        className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-gray-200 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                                        title="Move right"
                                    >
                                        <ChevronRight className="h-3.5 w-3.5 text-gray-600" />
                                    </button>
                                    
                                    <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 ml-1 pl-1 border-l border-gray-300 transition-all">
                                        <button
                                            onClick={() => {
                                                setEditingCategory(category);
                                                setNewCategoryName(category);
                                                setCategoryDialogOpen(true);
                                            }}
                                            className="p-0.5 rounded text-gray-500 hover:text-blue-600 hover:bg-blue-50"
                                            title="Edit"
                                        >
                                            <Edit className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                            onClick={() => {
                                                if (confirm(`Remove category "${category}"?`)) {
                                                    removeCategoryMutation.mutate(category);
                                                }
                                            }}
                                            className="p-0.5 rounded text-gray-500 hover:text-red-600 hover:bg-red-50"
                                            title="Delete"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                    </div>
                                </div>
                                );
                            })}
                        </div>
                    )}
                </CardContent>
            </Card>
            
            <div className="flex justify-between items-center mb-6">
                <h2 className="text-2xl font-bold">Menu Items</h2>
                <div className="flex gap-2">
                    <ImportFromJustEat restaurantId={restaurantId} />
                    <Dialog open={dialogOpen} onOpenChange={(open) => {
                        setDialogOpen(open);
                        if (!open) resetForm();
                    }}>
                        <DialogTrigger asChild>
                            <Button className="bg-orange-500 hover:bg-orange-600">
                                <Plus className="h-5 w-5 mr-2" />
                                Add Menu Item
                            </Button>
                        </DialogTrigger>
                        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                        <DialogHeader>
                            <DialogTitle>{editingItem ? 'Edit' : 'Add'} Menu Item</DialogTitle>
                        </DialogHeader>
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                                <div className="col-span-2 pt-4 border-t border-gray-200 first:pt-0 first:border-t-0">
                                    <h3 className="text-sm font-semibold text-gray-900">Basics</h3>
                                </div>
                                <div className="col-span-2">
                                    <Label>Item Name *</Label>
                                    <Input
                                        value={formData.name}
                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                        required
                                    />
                                </div>
                                <div>
                                    <Label>Category</Label>
                                    <select
                                        value={formData.category}
                                        onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    >
                                        <option value="">Select a category</option>
                                        {categories.map((cat) => (
                                            <option key={cat} value={cat}>{cat}</option>
                                        ))}
                                    </select>
                                    {categories.length === 0 && (
                                        <p className="text-xs text-gray-500 mt-1">Add categories first to organize your menu</p>
                                    )}
                                </div>
                                <div>
                                    <Label>Item Number</Label>
                                    <Input
                                        value={formData.menu_item_no}
                                        onChange={(e) => setFormData({ ...formData, menu_item_no: e.target.value })}
                                        placeholder="e.g. 43, 101, A5"
                                    />
                                    <p className="text-xs text-gray-500 mt-1">
                                        Your menu board number. Staff can type it into <strong>Item #</strong> on the POS to add this item instantly.
                                    </p>
                                </div>
                                <div className="col-span-2">
                                    <SubcategorySection
                                        value={formData.subcategory}
                                        onChange={(v) => setFormData({ ...formData, subcategory: v })}
                                        suggestions={[...new Set(menuItems.filter(i => i.subcategory).map(i => i.subcategory))]}
                                    />
                                </div>
                                <div className="col-span-2">
                                    <div className="flex items-center justify-between mb-2">
                                        <Label>Description</Label>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={generateDescription}
                                            disabled={generatingDescription || !formData.name}
                                            className="gap-2"
                                        >
                                            <Sparkles className="h-4 w-4" />
                                            {generatingDescription ? 'Generating...' : 'AI Generate'}
                                        </Button>
                                    </div>
                                    <Textarea
                                        value={formData.description}
                                        onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                                        rows={3}
                                        placeholder="Describe your menu item..."
                                    />
                                    <div className="flex gap-2 mt-2">
                                        <Input
                                            placeholder="Ingredients/keywords (e.g., tomato, mozzarella, basil)"
                                            value={aiIngredients}
                                            onChange={(e) => setAiIngredients(e.target.value)}
                                            className="flex-1 text-xs"
                                        />
                                        <select
                                            value={aiTone}
                                            onChange={(e) => setAiTone(e.target.value)}
                                            className="h-9 rounded-md border border-input bg-background px-3 text-xs"
                                        >
                                            <option value="enticing">Enticing</option>
                                            <option value="descriptive">Descriptive</option>
                                            <option value="simple">Simple</option>
                                        </select>
                                    </div>
                                </div>
                                <div className="col-span-2 pt-4 border-t border-gray-200 first:pt-0 first:border-t-0">
                                    <h3 className="text-sm font-semibold text-gray-900">Prices</h3>
                                </div>
                                <div>
                                    <Label>Online Price ({symbol}) *</Label>
                                    <Input
                                        type="number"
                                        step="0.01"
                                        value={formData.price}
                                        onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                                        required
                                    />
                                </div>
                                <div>
                                    <Label>POS / In-Store Price ({symbol})</Label>
                                    <Input
                                        type="number"
                                        step="0.01"
                                        placeholder="Same as online if empty"
                                        value={formData.pos_price}
                                        onChange={(e) => setFormData({ ...formData, pos_price: e.target.value })}
                                    />
                                    <p className="text-xs text-gray-500 mt-1">Leave empty to use the online price in POS</p>
                                </div>
                                <div>
                                    <Label>Marketplace Price ({symbol})</Label>
                                    <Input
                                        type="number"
                                        step="0.01"
                                        placeholder="Uber Eats, Deliveroo, Just Eat"
                                        value={formData.marketplace_price}
                                        onChange={(e) => setFormData({ ...formData, marketplace_price: e.target.value })}
                                    />
                                    <p className="text-xs text-gray-500 mt-1">
                                        Usually higher than in store, to absorb marketplace commission.
                                        Leave empty to apply the restaurant&rsquo;s default markup.
                                    </p>
                                </div>
                                <div className="col-span-2">
                                    <Label>Timed prices (happy hour)</Label>
                                    <p className="text-xs text-gray-500 mb-2">
                                        A lower price during set hours. It switches on and off by itself, and the till shows the
                                        offer so staff can tell customers.
                                    </p>
                                    <ScheduleWindowsEditor
                                        withPrice
                                        basePrice={formData.pos_price !== '' ? Number(formData.pos_price) : (formData.price !== '' ? Number(formData.price) : null)}
                                        value={formData.price_windows}
                                        onChange={(v) => setFormData({ ...formData, price_windows: v })}
                                        emptyHint="No timed prices."
                                    />
                                </div>
                                <div className="col-span-2 pt-4 border-t border-gray-200 first:pt-0 first:border-t-0">
                                    <h3 className="text-sm font-semibold text-gray-900">Where &amp; when it sells</h3>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Switch
                                        checked={formData.is_available}
                                        onCheckedChange={(checked) => setFormData({ ...formData, is_available: checked })}
                                    />
                                    <Label>Available (on sale)</Label>
                                </div>
                                <div className="col-span-2">
                                    <Label>Availability Channel</Label>
                                    <select
                                        value={formData.availability_channel}
                                        onChange={(e) => setFormData({ ...formData, availability_channel: e.target.value })}
                                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    >
                                        <option value="both">Both (Online & In-Store POS)</option>
                                        <option value="online_only">Online Only</option>
                                        <option value="pos_only">In-Store POS Only</option>
                                    </select>
                                </div>
                                <div className="col-span-2">
                                    <Label>When is this available?</Label>
                                    <p className="text-xs text-gray-500 mb-2">
                                        Leave empty to sell it all day. Add a window for breakfast, lunch or late menus &mdash;
                                        outside these times it can't be ordered anywhere: till, online, kiosk or QR.
                                    </p>
                                    <ScheduleWindowsEditor
                                        value={formData.availability_windows}
                                        onChange={(v) => setFormData({ ...formData, availability_windows: v })}
                                        emptyHint="Available all day."
                                    />
                                    {(formData.availability_windows || []).length > 0 && (
                                        <div className="mt-3 flex items-start justify-between gap-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
                                            <div>
                                                <Label htmlFor="show_outside_hours" className="cursor-pointer">Show on the online menu outside these hours</Label>
                                                <p className="text-xs text-gray-500 mt-0.5">
                                                    {formData.show_outside_hours
                                                        ? 'Customers see it greyed out with "Available from…" so they know it exists, but can\u2019t order it.'
                                                        : 'Hidden from the online menu until it\u2019s available, as on the delivery apps.'}
                                                    {' '}The kiosk and QR menus always hide it.
                                                </p>
                                            </div>
                                            <Switch
                                                id="show_outside_hours"
                                                checked={!!formData.show_outside_hours}
                                                onCheckedChange={(v) => setFormData({ ...formData, show_outside_hours: v })}
                                            />
                                        </div>
                                    )}
                                </div>
                                <div className="col-span-2 pt-4 border-t border-gray-200 first:pt-0 first:border-t-0">
                                    <h3 className="text-sm font-semibold text-gray-900">Stock</h3>
                                </div>
                                <div className="col-span-2">
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input type="checkbox" checked={!!formData.track_stock}
                                            onChange={e => setFormData({ ...formData, track_stock: e.target.checked })}
                                            className="h-5 w-5 rounded" />
                                        <span className="font-medium text-sm">Track stock for this item</span>
                                    </label>
                                    <p className="text-xs text-gray-500 mt-1 mb-2">
                                        When it reaches zero it comes off sale everywhere at once &mdash; till, online, kiosk and QR.
                                    </p>
                                    {formData.track_stock && (
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <Label className="text-xs">In stock (portions)</Label>
                                                <Input type="number" min="0" step="1" value={formData.stock_quantity}
                                                    onChange={e => setFormData({ ...formData, stock_quantity: e.target.value })} />
                                            </div>
                                            <div>
                                                <Label className="text-xs">Warn when down to</Label>
                                                <Input type="number" min="0" step="1" value={formData.low_stock_threshold}
                                                    onChange={e => setFormData({ ...formData, low_stock_threshold: e.target.value })}
                                                    placeholder="Optional" />
                                            </div>
                                            {formData.auto_86ed && (
                                                <p className="col-span-2 text-xs text-amber-700">
                                                    This sold out automatically. Setting stock above zero puts it back on sale.
                                                </p>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <div className="col-span-2 pt-4 border-t border-gray-200 first:pt-0 first:border-t-0">
                                    <h3 className="text-sm font-semibold text-gray-900">Dietary &amp; allergens</h3>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Switch
                                        checked={formData.is_vegetarian}
                                        onCheckedChange={(checked) => setFormData({ ...formData, is_vegetarian: checked })}
                                    />
                                    <Label>Vegetarian</Label>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Switch
                                        checked={formData.is_spicy}
                                        onCheckedChange={(checked) => setFormData({ ...formData, is_spicy: checked })}
                                    />
                                    <Label>Spicy</Label>
                                </div>
                                <div className="col-span-2">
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
                                </div>
                                <div className="col-span-2">
                                    <NutritionSection
                                        value={formData.nutrition}
                                        onChange={(v) => setFormData(prev => ({ ...prev, nutrition: v }))}
                                        itemName={formData.name}
                                        itemDescription={formData.description}
                                    />
                                </div>
                                <div className="col-span-2 pt-4 border-t border-gray-200 first:pt-0 first:border-t-0">
                                    <h3 className="text-sm font-semibold text-gray-900">Image</h3>
                                </div>
                                <div className="col-span-2">
                                    <div className="flex items-center justify-between mb-2">
                                        <Label>Image</Label>
                                        <div className="flex gap-2 flex-wrap">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                onClick={generateImage}
                                                disabled={generatingImage || replacingBackground || enhancingImage || !formData.name}
                                                className="gap-2"
                                            >
                                                <Wand2 className="h-4 w-4" />
                                                {generatingImage ? 'Generating...' : 'AI Generate'}
                                            </Button>
                                            {formData.image_url && (
                                                <>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={enhanceImage}
                                                        disabled={generatingImage || replacingBackground || enhancingImage}
                                                        className="gap-2"
                                                    >
                                                        <Sparkles className="h-4 w-4" />
                                                        {enhancingImage ? 'Enhancing...' : 'Enhance'}
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={openBackgroundOptions}
                                                        disabled={generatingImage || replacingBackground || enhancingImage}
                                                        className="gap-2"
                                                    >
                                                        <Sparkles className="h-4 w-4" />
                                                        {replacingBackground ? 'Processing...' : 'Replace BG'}
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => {
                                                            if (confirm('Are you sure you want to delete this image?')) {
                                                                setFormData({ ...formData, image_url: '', ai_generated_image: false });
                                                                toast.success('Image removed');
                                                            }
                                                        }}
                                                        disabled={generatingImage || replacingBackground || enhancingImage}
                                                        className="gap-2 text-red-600 hover:text-red-700 hover:bg-red-50"
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                        Delete
                                                    </Button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        <Input
                                            type="file"
                                            accept="image/*"
                                            onChange={(e) => {
                                                const file = e.target.files?.[0];
                                                if (file) handleImageUpload(file);
                                            }}
                                            disabled={uploadingImage || generatingImage || replacingBackground || enhancingImage}
                                        />
                                        <Input
                                            value={formData.image_url}
                                            onChange={(e) => setFormData({ ...formData, image_url: e.target.value })}
                                            placeholder="Or paste image URL"
                                            disabled={generatingImage || replacingBackground || enhancingImage}
                                        />
                                        <Input
                                           value={aiImagePrompt}
                                           onChange={(e) => setAiImagePrompt(e.target.value)}
                                           placeholder="AI image hints (e.g., on a wooden board, with dipping sauce, rustic style)"
                                           className="text-xs"
                                           disabled={generatingImage || replacingBackground || enhancingImage}
                                        />
                                        <p className="text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                                           ⚠️ <strong>AI-generated images</strong> are for illustrative purposes only and may not accurately represent the final dish. Consider adding a disclaimer on your menu.
                                        </p>
                                        {uploadingImage && <p className="text-xs text-gray-500">Uploading and optimizing image...</p>}
                                        {generatingImage && <p className="text-xs text-gray-500">AI is generating your image...</p>}
                                        {enhancingImage && <p className="text-xs text-gray-500">AI is enhancing image quality...</p>}
                                        {replacingBackground && <p className="text-xs text-gray-500">AI is replacing background to match theme color...</p>}
                                        {formData.image_url && (
                                            <div className="space-y-3">
                                                <div>
                                                    <img src={formData.image_url} alt={formData.name || 'Menu item preview'} className="h-32 w-32 object-cover rounded" />
                                                    {restaurant?.theme_primary_color && (
                                                        <p className="text-xs text-gray-500 mt-1">Theme color: <span className="inline-block w-3 h-3 rounded-full" style={{backgroundColor: restaurant.theme_primary_color}}></span> {restaurant.theme_primary_color}</p>
                                                    )}
                                                </div>
                                                <AIFoodImageEnhancer
                                                    imageUrl={formData.image_url}
                                                    itemName={formData.name}
                                                    onImageUpdate={(url) => setFormData({ ...formData, image_url: url, ai_generated_image: true })}
                                                    disabled={generatingImage || replacingBackground || enhancingImage}
                                                />
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <div className="col-span-2 pt-4 border-t border-gray-200 first:pt-0 first:border-t-0">
                                    <h3 className="text-sm font-semibold text-gray-900">Display</h3>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Switch
                                        checked={formData.is_popular}
                                        onCheckedChange={(checked) => setFormData({ ...formData, is_popular: checked })}
                                    />
                                    <Label>Popular Item</Label>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Switch
                                        checked={formData.show_in_cart_quick_add}
                                        onCheckedChange={(checked) => setFormData({ ...formData, show_in_cart_quick_add: checked })}
                                    />
                                    <div className="flex flex-col">
                                        <Label>Show in Cart Quick-Add</Label>
                                        <p className="text-xs text-gray-500">Display in quick-add section on cart screen</p>
                                    </div>
                                </div>
                                <div className="col-span-2">
                                    <Label>POS Tile Colour</Label>
                                    <div className="flex flex-wrap gap-2 mt-1.5" role="radiogroup" aria-label="POS tile colour">
                                        {[
                                            ['none', 'bg-gray-100 border-gray-300'],
                                            ['red', 'bg-red-500'], ['orange', 'bg-orange-500'], ['amber', 'bg-amber-500'],
                                            ['green', 'bg-green-500'], ['teal', 'bg-teal-500'], ['blue', 'bg-blue-500'],
                                            ['purple', 'bg-purple-500'], ['pink', 'bg-pink-500'],
                                        ].map(([c, cls]) => (
                                            <button
                                                key={c}
                                                type="button"
                                                role="radio"
                                                aria-checked={formData.pos_tile_color === c}
                                                aria-label={c === 'none' ? 'Same as category' : c}
                                                title={c === 'none' ? 'Same as category' : c}
                                                onClick={() => setFormData({ ...formData, pos_tile_color: c })}
                                                className={`h-9 w-9 rounded-lg border-2 ${cls} ${
                                                    formData.pos_tile_color === c ? 'ring-2 ring-offset-2 ring-gray-900 border-white' : 'border-transparent'
                                                }`}
                                            />
                                        ))}
                                    </div>
                                    <p className="text-xs text-gray-500 mt-1">
                                        Leave on grey to use the category&apos;s colour, or pick one to make this item stand out. Set a category&apos;s colour by editing the category.
                                    </p>
                                </div>
                                    </div>

                                    {/* Customization Options */}
                                    <div className="col-span-2 space-y-3">
                                    <div className="flex items-center justify-between">
                                    <Label className="text-base">Customization Options</Label>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                            setFormData({
                                                ...formData,
                                                customization_options: [
                                                   ...formData.customization_options,
                                                   { name: '', type: 'single', required: false, max_quantity: 1, options: [{ label: '', price: 0 }] }
                                                ]
                                            });
                                        }}
                                    >
                                        Add Customization
                                    </Button>
                                    </div>
                                    {formData.customization_options.map((custom, idx) => (
                                    <Card key={idx} className="p-3 relative">
                                        <div className="absolute top-2 right-2 flex gap-1 bg-white rounded shadow-sm p-1">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setCopiedCustomizations(custom);
                                                        toast.success('Customization copied!');
                                                    }}
                                                    className="p-1 rounded hover:bg-gray-100 transition-colors"
                                                    title="Copy customization"
                                                >
                                                    <Copy className="h-3 w-3 text-blue-600" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (!copiedCustomizations) {
                                                            toast.error('No customization copied yet');
                                                            return;
                                                        }
                                                        const newCustoms = [...formData.customization_options];
                                                        newCustoms[idx] = JSON.parse(JSON.stringify(copiedCustomizations));
                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                        toast.success('Customization pasted!');
                                                    }}
                                                    disabled={!copiedCustomizations}
                                                    className="p-1 rounded hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                                    title="Paste customization"
                                                >
                                                    <Clipboard className="h-3 w-3 text-green-600" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (idx === 0) return;
                                                        const newCustoms = [...formData.customization_options];
                                                        [newCustoms[idx], newCustoms[idx - 1]] = [newCustoms[idx - 1], newCustoms[idx]];
                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                    }}
                                                    disabled={idx === 0}
                                                    className="p-1 rounded hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"
                                                    title="Move up"
                                                >
                                                    <ChevronLeft className="h-3 w-3 rotate-90 text-gray-600" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (idx === formData.customization_options.length - 1) return;
                                                        const newCustoms = [...formData.customization_options];
                                                        [newCustoms[idx], newCustoms[idx + 1]] = [newCustoms[idx + 1], newCustoms[idx]];
                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                    }}
                                                    disabled={idx === formData.customization_options.length - 1}
                                                    className="p-1 rounded hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"
                                                    title="Move down"
                                                >
                                                    <ChevronRight className="h-3 w-3 rotate-90 text-gray-600" />
                                                </button>
                                            </div>
                                        <div className="space-y-2">
                                            <div className="flex gap-2">
                                                <Input
                                                    placeholder="Name (e.g., Size, Toppings)"
                                                    value={custom.name}
                                                    onChange={(e) => {
                                                        const newCustoms = [...formData.customization_options];
                                                        newCustoms[idx].name = e.target.value;
                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                    }}
                                                />
                                                <select
                                                    className="px-3 py-2 border rounded-md"
                                                    value={custom.type}
                                                    onChange={(e) => {
                                                        const newCustoms = [...formData.customization_options];
                                                        newCustoms[idx].type = e.target.value;
                                                        // Initialize meal options if switching to meal_upgrade type
                                                        if (e.target.value === 'meal_upgrade') {
                                                            newCustoms[idx].options = [
                                                                { label: 'On its Own', price: 0 },
                                                                { label: 'Meal', price: 0 }
                                                            ];
                                                            newCustoms[idx].meal_customizations = [];
                                                        }
                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                    }}
                                                >
                                                    <option value="single">Single Choice</option>
                                                    <option value="multiple">Multiple Choice</option>
                                                    <option value="meal_upgrade">Meal Upgrade (On its Own / Meal)</option>
                                                </select>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        const newCustoms = formData.customization_options.filter((_, i) => i !== idx);
                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                    }}
                                                >
                                                    Remove
                                                </Button>
                                            </div>
                                            {custom.type !== 'meal_upgrade' && (
                                                <div className="space-y-2">
                                                    <Label className="text-sm">Load Options</Label>
                                                    <div className="grid grid-cols-2 gap-2">
                                                        <select
                                                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                                            onChange={(e) => {
                                                                if (e.target.value) {
                                                                    const categoryItems = menuItems.filter(item => item.category === e.target.value);
                                                                    const newOptions = categoryItems.map(item => ({
                                                                        label: item.name,
                                                                        price: 0
                                                                    }));
                                                                    const newCustoms = [...formData.customization_options];
                                                                    newCustoms[idx].options = newOptions;
                                                                    setFormData({ ...formData, customization_options: newCustoms });
                                                                    toast.success(`Loaded ${newOptions.length} items from ${e.target.value}`);
                                                                    e.target.value = '';
                                                                }
                                                            }}
                                                            defaultValue=""
                                                        >
                                                            <option value="">From category...</option>
                                                            {categories.map((cat) => (
                                                                <option key={cat} value={cat}>{cat}</option>
                                                            ))}
                                                        </select>
                                                        <select
                                                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                                            onChange={(e) => {
                                                                if (e.target.value) {
                                                                    const templates = restaurant?.custom_option_templates || [];
                                                                    const template = templates.find(t => t.name === e.target.value);
                                                                    if (template) {
                                                                        const newCustoms = [...formData.customization_options];
                                                                        newCustoms[idx].options = [...template.options];
                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                        toast.success(`Loaded template: ${template.name}`);
                                                                        e.target.value = '';
                                                                    }
                                                                }
                                                            }}
                                                            defaultValue=""
                                                        >
                                                            <option value="">From template...</option>
                                                            {(restaurant?.custom_option_templates || []).map((template) => (
                                                                <option key={template.name} value={template.name}>{template.name}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                </div>
                                            )}
                                            <div className="flex items-center gap-4">
                                                <div className="flex items-center gap-2">
                                                    <Switch
                                                        checked={custom.required}
                                                        onCheckedChange={(checked) => {
                                                            const newCustoms = [...formData.customization_options];
                                                            newCustoms[idx].required = checked;
                                                            setFormData({ ...formData, customization_options: newCustoms });
                                                        }}
                                                    />
                                                    <Label className="text-sm">Required</Label>
                                                </div>
                                                {custom.type !== 'single' && (
                                                    <div className="flex items-center gap-2">
                                                        <Label className="text-sm">Max Quantity:</Label>
                                                        <Input
                                                            type="number"
                                                            min="1"
                                                            value={custom.max_quantity === 0 ? '' : (custom.max_quantity || 1)}
                                                            onChange={(e) => {
                                                                const newCustoms = [...formData.customization_options];
                                                                newCustoms[idx].max_quantity = parseInt(e.target.value) || 1;
                                                                setFormData({ ...formData, customization_options: newCustoms });
                                                            }}
                                                            className="w-20 h-9"
                                                            disabled={custom.max_quantity === 0}
                                                            placeholder={custom.max_quantity === 0 ? "No max" : ""}
                                                        />
                                                        <div className="flex items-center gap-1">
                                                            <Switch
                                                                checked={custom.max_quantity === 0}
                                                                onCheckedChange={(checked) => {
                                                                    const newCustoms = [...formData.customization_options];
                                                                    newCustoms[idx].max_quantity = checked ? 0 : 1;
                                                                    setFormData({ ...formData, customization_options: newCustoms });
                                                                }}
                                                            />
                                                            <Label className="text-xs whitespace-nowrap">No max</Label>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                            <div className="space-y-2">
                                                {custom.type === 'meal_upgrade' ? (
                                                    <>
                                                        <div className="grid grid-cols-[1fr_100px_100px_auto] gap-2 mb-1">
                                                             <span className="text-xs text-gray-400 font-medium">Option</span>
                                                             <span className="text-xs text-gray-400 font-medium">Online {prefix}</span>
                                                             <span className="text-xs text-purple-500 font-medium">POS {prefix}</span>
                                                             <span />
                                                         </div>
                                                         <Label className="text-sm font-medium">Meal Pricing</Label>
                                                         {custom.options.map((opt, optIdx) => (
                                                             <div key={optIdx} className="grid grid-cols-[1fr_100px_100px_auto] gap-2 items-center">
                                                                 <Input
                                                                     value={opt.label}
                                                                     onChange={(e) => {
                                                                         const newCustoms = [...formData.customization_options];
                                                                         newCustoms[idx].options[optIdx].label = e.target.value;
                                                                         setFormData({ ...formData, customization_options: newCustoms });
                                                                     }}
                                                                     placeholder={optIdx === 0 ? "On its Own" : "Meal"}
                                                                 />
                                                                 <Input
                                                                     type="number"
                                                                     step="0.01"
                                                                     placeholder={optIdx === 0 ? "0.00" : "Extra"}
                                                                     value={opt.price}
                                                                     onChange={(e) => {
                                                                         const newCustoms = [...formData.customization_options];
                                                                         newCustoms[idx].options[optIdx].price = parseFloat(e.target.value) || 0;
                                                                         setFormData({ ...formData, customization_options: newCustoms });
                                                                     }}
                                                                 />
                                                                 <Input
                                                                     type="number"
                                                                     step="0.01"
                                                                     placeholder="Same"
                                                                     value={opt.pos_price ?? ''}
                                                                     onChange={(e) => {
                                                                         const newCustoms = [...formData.customization_options];
                                                                         newCustoms[idx].options[optIdx].pos_price = e.target.value === '' ? undefined : parseFloat(e.target.value) || 0;
                                                                         setFormData({ ...formData, customization_options: newCustoms });
                                                                     }}
                                                                     className="border-purple-200 focus:border-purple-400"
                                                                 />
                                                                 <Button
                                                                     type="button"
                                                                     size="icon"
                                                                     variant="ghost"
                                                                     onClick={() => {
                                                                         const newCustoms = [...formData.customization_options];
                                                                         newCustoms[idx].options = newCustoms[idx].options.filter((_, i) => i !== optIdx);
                                                                         setFormData({ ...formData, customization_options: newCustoms });
                                                                     }}
                                                                     className="h-9 w-9"
                                                                 >
                                                                     <Trash2 className="h-4 w-4" />
                                                                 </Button>
                                                             </div>
                                                         ))}
                                                        
                                                        <div className="mt-4 p-3 bg-blue-50 rounded-lg border border-blue-200">
                                                            <Label className="text-sm font-medium mb-2 block">Meal Options (shown when "Meal" is selected)</Label>
                                                            {(custom.meal_customizations || []).map((mealCustom, mealIdx) => (
                                                                <Card key={mealIdx} className="p-3 mb-2 bg-white">
                                                                    <div className="space-y-2">
                                                                        <div className="flex gap-2">
                                                                            <Input
                                                                                placeholder="e.g., Choose A Drink"
                                                                                value={mealCustom.name}
                                                                                onChange={(e) => {
                                                                                    const newCustoms = [...formData.customization_options];
                                                                                    newCustoms[idx].meal_customizations[mealIdx].name = e.target.value;
                                                                                    setFormData({ ...formData, customization_options: newCustoms });
                                                                                }}
                                                                                className="flex-1"
                                                                            />
                                                                            <select
                                                                                className="px-2 py-1 border rounded text-sm"
                                                                                value={mealCustom.type}
                                                                                onChange={(e) => {
                                                                                    const newCustoms = [...formData.customization_options];
                                                                                    newCustoms[idx].meal_customizations[mealIdx].type = e.target.value;
                                                                                    setFormData({ ...formData, customization_options: newCustoms });
                                                                                }}
                                                                            >
                                                                                <option value="single">Single</option>
                                                                                <option value="multiple">Multiple</option>
                                                                            </select>
                                                                            <Button
                                                                                type="button"
                                                                                size="sm"
                                                                                variant="ghost"
                                                                                onClick={() => {
                                                                                    const newCustoms = [...formData.customization_options];
                                                                                    newCustoms[idx].meal_customizations = newCustoms[idx].meal_customizations.filter((_, i) => i !== mealIdx);
                                                                                    setFormData({ ...formData, customization_options: newCustoms });
                                                                                }}
                                                                            >
                                                                                ×
                                                                            </Button>
                                                                        </div>
                                                                        <div className="flex items-center gap-4">
                                                                            <div className="flex items-center gap-2">
                                                                                <Switch
                                                                                    checked={mealCustom.required}
                                                                                    onCheckedChange={(checked) => {
                                                                                        const newCustoms = [...formData.customization_options];
                                                                                        newCustoms[idx].meal_customizations[mealIdx].required = checked;
                                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                                    }}
                                                                                />
                                                                                <Label className="text-xs">Required</Label>
                                                                            </div>
                                                                            {mealCustom.type !== 'single' && (
                                                                                <div className="flex items-center gap-2">
                                                                                    <Label className="text-xs">Max Qty:</Label>
                                                                                    <Input
                                                                                        type="number"
                                                                                        min="1"
                                                                                        value={mealCustom.max_quantity === 0 ? '' : (mealCustom.max_quantity || 1)}
                                                                                        onChange={(e) => {
                                                                                            const newCustoms = [...formData.customization_options];
                                                                                            newCustoms[idx].meal_customizations[mealIdx].max_quantity = parseInt(e.target.value) || 1;
                                                                                            setFormData({ ...formData, customization_options: newCustoms });
                                                                                        }}
                                                                                        className="w-16 h-8 text-xs"
                                                                                        disabled={mealCustom.max_quantity === 0}
                                                                                        placeholder={mealCustom.max_quantity === 0 ? "No max" : ""}
                                                                                    />
                                                                                    <div className="flex items-center gap-1">
                                                                                        <Switch
                                                                                            checked={mealCustom.max_quantity === 0}
                                                                                            onCheckedChange={(checked) => {
                                                                                                const newCustoms = [...formData.customization_options];
                                                                                                newCustoms[idx].meal_customizations[mealIdx].max_quantity = checked ? 0 : 1;
                                                                                                setFormData({ ...formData, customization_options: newCustoms });
                                                                                            }}
                                                                                        />
                                                                                        <Label className="text-xs whitespace-nowrap">No max</Label>
                                                                                    </div>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                        <div className="space-y-2">
                                                                            <Label className="text-xs">Load Options:</Label>
                                                                            <div className="grid grid-cols-2 gap-1">
                                                                                <select
                                                                                    className="w-full h-9 rounded-md border px-2 text-xs"
                                                                                    onChange={(e) => {
                                                                                        if (e.target.value) {
                                                                                            const categoryItems = menuItems.filter(item => item.category === e.target.value);
                                                                                            const newOptions = categoryItems.map(item => ({ label: item.name, price: 0 }));
                                                                                            const newCustoms = [...formData.customization_options];
                                                                                            newCustoms[idx].meal_customizations[mealIdx].options = newOptions;
                                                                                            setFormData({ ...formData, customization_options: newCustoms });
                                                                                            toast.success(`Loaded ${newOptions.length} items`);
                                                                                            e.target.value = '';
                                                                                        }
                                                                                    }}
                                                                                    defaultValue=""
                                                                                >
                                                                                    <option value="">Category...</option>
                                                                                    {categories.map((cat) => (
                                                                                        <option key={cat} value={cat}>{cat}</option>
                                                                                    ))}
                                                                                </select>
                                                                                <select
                                                                                    className="w-full h-9 rounded-md border px-2 text-xs"
                                                                                    onChange={(e) => {
                                                                                        if (e.target.value) {
                                                                                            const templates = restaurant?.custom_option_templates || [];
                                                                                            const template = templates.find(t => t.name === e.target.value);
                                                                                            if (template) {
                                                                                                const newCustoms = [...formData.customization_options];
                                                                                                newCustoms[idx].meal_customizations[mealIdx].options = [...template.options];
                                                                                                setFormData({ ...formData, customization_options: newCustoms });
                                                                                                toast.success(`Loaded: ${template.name}`);
                                                                                                e.target.value = '';
                                                                                            }
                                                                                        }
                                                                                    }}
                                                                                    defaultValue=""
                                                                                >
                                                                                    <option value="">Template...</option>
                                                                                    {(restaurant?.custom_option_templates || []).map((template) => (
                                                                                        <option key={template.name} value={template.name}>{template.name}</option>
                                                                                    ))}
                                                                                </select>
                                                                            </div>
                                                                        </div>
                                                                        {(mealCustom.options || []).map((opt, optIdx) => (
                                                                            <div key={optIdx} className="flex gap-2">
                                                                                <Input
                                                                                    placeholder="Option"
                                                                                    value={opt.label}
                                                                                    onChange={(e) => {
                                                                                        const newCustoms = [...formData.customization_options];
                                                                                        newCustoms[idx].meal_customizations[mealIdx].options[optIdx].label = e.target.value;
                                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                                    }}
                                                                                    className="flex-1 text-sm"
                                                                                />
                                                                                <Input
                                                                                    type="number"
                                                                                    step="0.01"
                                                                                    placeholder={`${prefix}`}
                                                                                    value={opt.price}
                                                                                    onChange={(e) => {
                                                                                        const newCustoms = [...formData.customization_options];
                                                                                        newCustoms[idx].meal_customizations[mealIdx].options[optIdx].price = parseFloat(e.target.value) || 0;
                                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                                    }}
                                                                                    className="w-20 text-sm"
                                                                                />
                                                                                <Button
                                                                                    type="button"
                                                                                    size="icon"
                                                                                    variant="ghost"
                                                                                    onClick={() => {
                                                                                        const newCustoms = [...formData.customization_options];
                                                                                        newCustoms[idx].meal_customizations[mealIdx].options = newCustoms[idx].meal_customizations[mealIdx].options.filter((_, i) => i !== optIdx);
                                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                                    }}
                                                                                    className="h-9 w-9"
                                                                                >
                                                                                    <Trash2 className="h-3 w-3" />
                                                                                </Button>
                                                                            </div>
                                                                        ))}
                                                                        <Button
                                                                            type="button"
                                                                            size="sm"
                                                                            variant="outline"
                                                                            onClick={() => {
                                                                                const newCustoms = [...formData.customization_options];
                                                                                if (!newCustoms[idx].meal_customizations[mealIdx].options) {
                                                                                    newCustoms[idx].meal_customizations[mealIdx].options = [];
                                                                                }
                                                                                newCustoms[idx].meal_customizations[mealIdx].options.push({ label: '', price: 0 });
                                                                                setFormData({ ...formData, customization_options: newCustoms });
                                                                            }}
                                                                            className="w-full text-xs"
                                                                        >
                                                                            <Plus className="h-3 w-3 mr-1" />
                                                                            Add Option
                                                                        </Button>
                                                                    </div>
                                                                </Card>
                                                            ))}
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => {
                                                                    const newCustoms = [...formData.customization_options];
                                                                    if (!newCustoms[idx].meal_customizations) {
                                                                        newCustoms[idx].meal_customizations = [];
                                                                    }
                                                                    newCustoms[idx].meal_customizations.push({
                                                                        name: '',
                                                                        type: 'single',
                                                                        required: false,
                                                                        options: [{ label: '', price: 0 }]
                                                                    });
                                                                    setFormData({ ...formData, customization_options: newCustoms });
                                                                }}
                                                                className="w-full"
                                                            >
                                                                <Plus className="h-4 w-4 mr-2" />
                                                                Add Meal Option
                                                            </Button>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <>
                                                        <div className="grid grid-cols-[1fr_100px_100px_auto] gap-2 mb-1">
                                                            <span className="text-xs text-gray-400 font-medium">Option</span>
                                                            <span className="text-xs text-gray-400 font-medium">Online {prefix}</span>
                                                            <span className="text-xs text-purple-500 font-medium">POS {prefix}</span>
                                                            <span />
                                                        </div>
                                                        {custom.options.map((opt, optIdx) => (
                                                            <div key={optIdx} className="grid grid-cols-[1fr_100px_100px_auto] gap-2 items-center">
                                                                <Input
                                                                    placeholder="Option label"
                                                                    value={opt.label}
                                                                    onChange={(e) => {
                                                                        const newCustoms = [...formData.customization_options];
                                                                        newCustoms[idx].options[optIdx].label = e.target.value;
                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                    }}
                                                                />
                                                                <Input
                                                                    type="number"
                                                                    step="0.01"
                                                                    placeholder="0.00"
                                                                    value={opt.price}
                                                                    onChange={(e) => {
                                                                        const newCustoms = [...formData.customization_options];
                                                                        newCustoms[idx].options[optIdx].price = parseFloat(e.target.value) || 0;
                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                    }}
                                                                />
                                                                <Input
                                                                    type="number"
                                                                    step="0.01"
                                                                    placeholder="Same"
                                                                    value={opt.pos_price ?? ''}
                                                                    onChange={(e) => {
                                                                        const newCustoms = [...formData.customization_options];
                                                                        newCustoms[idx].options[optIdx].pos_price = e.target.value === '' ? undefined : parseFloat(e.target.value) || 0;
                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                    }}
                                                                    className="border-purple-200 focus:border-purple-400"
                                                                />
                                                                <Button
                                                                    type="button"
                                                                    size="icon"
                                                                    variant="ghost"
                                                                    onClick={() => {
                                                                        const newCustoms = [...formData.customization_options];
                                                                        newCustoms[idx].options = newCustoms[idx].options.filter((_, i) => i !== optIdx);
                                                                        setFormData({ ...formData, customization_options: newCustoms });
                                                                    }}
                                                                    className="h-10 w-10"
                                                                >
                                                                    <Trash2 className="h-4 w-4" />
                                                                </Button>
                                                            </div>
                                                        ))}
                                                        <div className="flex gap-2">
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => {
                                                                    const newCustoms = [...formData.customization_options];
                                                                    newCustoms[idx].options.push({ label: '', price: 0, pos_price: undefined });
                                                                    setFormData({ ...formData, customization_options: newCustoms });
                                                                    }}
                                                                    className="flex-1"
                                                                    >
                                                                    <Plus className="h-4 w-4 mr-1" />
                                                                    Add Option Row
                                                                    </Button>
                                                                    <Button
                                                                    type="button"
                                                                    size="sm"
                                                                    variant="outline"
                                                                    onClick={() => {
                                                                    const newCustoms = [...formData.customization_options];
                                                                    newCustoms[idx].options.push(
                                                                        { label: '', price: 0, pos_price: undefined },
                                                                        { label: '', price: 0, pos_price: undefined },
                                                                        { label: '', price: 0, pos_price: undefined }
                                                                    );
                                                                    setFormData({ ...formData, customization_options: newCustoms });
                                                                }}
                                                                className="whitespace-nowrap"
                                                            >
                                                                <Plus className="h-4 w-4 mr-1" />
                                                                Add 3 Rows
                                                            </Button>
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </Card>
                                    ))}
                                    </div>

                                    <div className="flex gap-3 justify-end">
                                <Button type="button" variant="outline" onClick={resetForm}>
                                    Cancel
                                </Button>
                                <Button type="submit" className="bg-orange-500 hover:bg-orange-600">
                                    {editingItem ? 'Update' : 'Create'}
                                </Button>
                            </div>
                        </form>
                        </DialogContent>
                    </Dialog>
                </div>
            </div>

            <Card className="mb-6">
                <CardContent className="pt-6">
                    <div className="flex items-center justify-between gap-4 flex-wrap">
                        <div className="flex items-center gap-4 flex-wrap">
                            <div className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    checked={selectedItems.length === filteredMenuItems.length && filteredMenuItems.length > 0}
                                    onChange={toggleSelectAll}
                                    className="h-4 w-4 rounded border-gray-300"
                                />
                                <Label className="text-sm font-medium">Select All</Label>
                            </div>
                            {selectedItems.length > 0 && (
                                <Button
                                    size="sm"
                                    variant="destructive"
                                    onClick={handleBulkDelete}
                                    disabled={bulkDeleteMutation.isPending}
                                >
                                    <Trash2 className="h-4 w-4 mr-2" />
                                    Delete {selectedItems.length} Items
                                </Button>
                            )}
                            <div className="flex items-center gap-2">
                                <Label className="text-sm font-medium">Category:</Label>
                                <select
                                    value={filterCategory}
                                    onChange={(e) => setFilterCategory(e.target.value)}
                                    className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm"
                                >
                                    <option value="all">All</option>
                                    {categories.map((cat) => (
                                        <option key={cat} value={cat}>{cat}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="flex items-center gap-2">
                                <Label className="text-sm font-medium">Availability:</Label>
                                <select
                                    value={filterAvailable}
                                    onChange={(e) => setFilterAvailable(e.target.value)}
                                    className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm"
                                >
                                    <option value="all">All</option>
                                    <option value="available">Available</option>
                                    <option value="unavailable">Unavailable</option>
                                </select>
                            </div>
                        </div>
                        <div className="text-sm text-gray-500">
                            {selectedItems.length > 0 && `${selectedItems.length} selected • `}
                            {filteredMenuItems.length} of {menuItems.length} items
                        </div>
                    </div>
                </CardContent>
            </Card>

            <div className="space-y-6">
                {/* Items without category */}
                <MenuItemsGrid
                    items={filteredMenuItems.filter(item => !item.category)}
                    selectedItems={selectedItems}
                    copiedCustomizations={copiedCustomizations}
                    onToggleSelect={toggleSelectItem}
                    onToggleAvailability={toggleAvailability}
                    onEdit={handleEdit}
                    onDelete={(id) => deleteMutation.mutate(id)}
                    onCopyCustomizations={(item) => {
                        setCopiedCustomizations(item.customization_options);
                        toast.success('All customizations copied!');
                    }}
                    onPasteCustomizations={(item) => {
                        handleEdit(item);
                        setTimeout(() => {
                            setFormData(prev => ({
                                ...prev,
                                customization_options: JSON.parse(JSON.stringify(copiedCustomizations))
                            }));
                            toast.success('Customizations pasted! Click Create to save.');
                        }, 100);
                    }}
                    onMoveItem={(itemId, direction) => moveItem('', itemId, direction)}
                    title="Uncategorized Items"
                />

                {categories.map((category) => {
                    const categoryItems = getOrderedItems(category).filter(item => 
                        (filterCategory === 'all' || item.category === filterCategory) &&
                        (filterAvailable === 'all' || 
                            (filterAvailable === 'available' && item.is_available !== false) ||
                            (filterAvailable === 'unavailable' && item.is_available === false))
                    );
                    
                    if (categoryItems.length === 0) return null;
                    
                    return (
                        <div key={category}>
                            <MenuItemsGrid
                                items={categoryItems}
                                selectedItems={selectedItems}
                                copiedCustomizations={copiedCustomizations}
                                onToggleSelect={toggleSelectItem}
                                onToggleAvailability={toggleAvailability}
                                onEdit={handleEdit}
                                onDelete={(id) => deleteMutation.mutate(id)}
                                onCopyCustomizations={(item) => {
                                    setCopiedCustomizations(item.customization_options);
                                    toast.success('All customizations copied!');
                                }}
                                onPasteCustomizations={(item) => {
                                    handleEdit(item);
                                    setTimeout(() => {
                                        setFormData(prev => ({
                                            ...prev,
                                            customization_options: JSON.parse(JSON.stringify(copiedCustomizations))
                                        }));
                                        toast.success('Customizations pasted! Click Create to save.');
                                    }, 100);
                                }}
                                onMoveItem={(itemId, direction) => moveItem(category, itemId, direction)}
                                title={category}
                            />
                        </div>
                    );
                })}
            </div>

            <CategoryDialog
                open={categoryDialogOpen}
                onOpenChange={(open) => {
                    setCategoryDialogOpen(open);
                    if (!open) { setNewCategoryName(''); setEditingCategory(null); }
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
                        <DialogTitle>Update Menu Items from Category</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <p className="text-sm text-gray-600">
                            This will update all menu items that have customization options based on this category (e.g., "Choose a side", "Pick a drink").
                        </p>
                        <div>
                            <Label>Select Category</Label>
                            <select
                                value={selectedUpdateCategory}
                                onChange={(e) => setSelectedUpdateCategory(e.target.value)}
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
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
                            <Button variant="outline" onClick={() => {
                                setUpdateCategoryDialogOpen(false);
                                setSelectedUpdateCategory('');
                            }}>
                                Cancel
                            </Button>
                            <Button
                                onClick={() => updateItemsFromCategoryMutation.mutate(selectedUpdateCategory)}
                                disabled={!selectedUpdateCategory || updateItemsFromCategoryMutation.isPending}
                                className="bg-orange-500 hover:bg-orange-600"
                            >
                                {updateItemsFromCategoryMutation.isPending ? (
                                    <>
                                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                                        Updating...
                                    </>
                                ) : (
                                    <>
                                        <RefreshCw className="h-4 w-4 mr-2" />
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
                        <DialogTitle>Customize Background</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div>
                            <Label>Background Style</Label>
                            <select
                                value={bgStyle}
                                onChange={(e) => setBgStyle(e.target.value)}
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                            >
                                <option value="solid">Solid Color</option>
                                <option value="wooden">Wooden Table</option>
                                <option value="marble">Marble Surface</option>
                                <option value="gradient">Gradient</option>
                                <option value="custom">Custom Description</option>
                            </select>
                        </div>

                        {bgStyle !== 'custom' && (
                            <div>
                                <Label>Theme Color</Label>
                                <div className="flex gap-2">
                                    <Input
                                        type="color"
                                        value={bgThemeColor}
                                        onChange={(e) => setBgThemeColor(e.target.value)}
                                        className="w-20 h-10"
                                    />
                                    <Input
                                        type="text"
                                        value={bgThemeColor}
                                        onChange={(e) => setBgThemeColor(e.target.value)}
                                        placeholder="#f97316"
                                        className="flex-1"
                                    />
                                </div>
                            </div>
                        )}

                        {bgStyle === 'custom' && (
                            <div>
                                <Label>Custom Background Description</Label>
                                <Textarea
                                    value={bgCustomInput}
                                    onChange={(e) => setBgCustomInput(e.target.value)}
                                    placeholder="e.g., rustic wooden table with scattered herbs, soft natural lighting..."
                                    rows={3}
                                />
                                <p className="text-xs text-gray-500 mt-1">
                                    Describe the background you want. Be specific about textures, colors, and ambiance.
                                </p>
                            </div>
                        )}

                        <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                            <p className="text-xs text-blue-900">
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
                            <Button variant="outline" onClick={() => setBgOptionsDialogOpen(false)}>
                                Cancel
                            </Button>
                            <Button
                                onClick={replaceBackground}
                                disabled={bgStyle === 'custom' && !bgCustomInput.trim()}
                                className="bg-orange-500 hover:bg-orange-600"
                            >
                                <Sparkles className="h-4 w-4 mr-2" />
                                Generate Background
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}