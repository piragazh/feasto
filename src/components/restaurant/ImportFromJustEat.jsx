import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Loader2, Upload, ExternalLink, CheckCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useMoney } from '@/lib/MoneyContext';
import { bulkCreateRecords } from '@/lib/restaurantData';

export default function ImportFromJustEat({ restaurantId }) {
    const { money } = useMoney();
    const [url, setUrl] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const [extractedItems, setExtractedItems] = useState([]);
    const [selectedItems, setSelectedItems] = useState([]);
    const [isExtracting, setIsExtracting] = useState(false);
    const [isEnhancing, setIsEnhancing] = useState(false);
    const queryClient = useQueryClient();

    const enhanceWithAI = async (items) => {
        setIsEnhancing(true);
        try {
            const response = await base44.integrations.Core.InvokeLLM({
                prompt: `Enhance these menu items with better descriptions, identify dietary info, and improve categorization:

Items: ${JSON.stringify(items, null, 2)}

For each item, provide:
1. Enhanced description (appetizing, concise, 2-3 sentences max) - if already good, keep it
2. Corrected category (use standard categories like: Appetizers, Main Courses, Sides, Desserts, Beverages, Combos, etc.)
3. Dietary flags: is_vegetarian (bool), is_spicy (bool)
4. Popularity indicator: is_popular (bool) - true if it sounds like a signature dish

Return JSON array with enhanced items.`,
                response_json_schema: {
                    type: "object",
                    properties: {
                        items: {
                            type: "array",
                            items: {
                                type: "object",
                                properties: {
                                    name: { type: "string" },
                                    description: { type: "string" },
                                    price: { type: "number" },
                                    category: { type: "string" },
                                    image_url: { type: "string" },
                                    is_vegetarian: { type: "boolean" },
                                    is_spicy: { type: "boolean" },
                                    is_popular: { type: "boolean" }
                                }
                            }
                        }
                    }
                }
            });
            setIsEnhancing(false);
            return response.items || items;
        } catch (error) {
            console.error('AI enhancement error:', error);
            setIsEnhancing(false);
            toast.warning('Could not enhance with AI, using original items');
            return items;
        }
    };

    const importMutation = useMutation({
        mutationFn: async (items) => {
            const menuItems = items.map(item => ({
                restaurant_id: restaurantId,
                name: item.name,
                description: item.description || '',
                price: item.price,
                image_url: item.image_url || '',
                category: item.category || 'Main',
                is_available: true,
                is_vegetarian: item.is_vegetarian || false,
                is_spicy: item.is_spicy || false,
                is_popular: item.is_popular || false
            }));
            
            await bulkCreateRecords('MenuItem', menuItems);
        },
        onSuccess: () => {
            queryClient.invalidateQueries(['menu-items']);
            toast.success('Menu items imported successfully with AI enhancements!');
            setIsOpen(false);
            setUrl('');
            setExtractedItems([]);
            setSelectedItems([]);
        },
    });

    const handleExtract = async () => {
        if (!url.trim()) {
            toast.error('Please enter a JustEat URL');
            return;
        }

        if (!url.includes('just-eat.co.uk')) {
            toast.error('Please enter a valid JustEat UK URL');
            return;
        }

        setIsExtracting(true);
        try {
            const response = await base44.integrations.Core.InvokeLLM({
                prompt: `Extract ALL menu items from this Just Eat restaurant page: ${url}

Return a JSON object with an "items" array. Each item must have:
- name: dish name (string)
- description: description if available, otherwise empty string (string)
- price: numeric price value only, no currency symbols (number)
- category: menu section like "Starters", "Mains", "Pizza", etc. (string)
- image_url: image URL if available, otherwise empty string (string)

Make sure to extract EVERY menu item from ALL categories on the page.`,
                add_context_from_internet: true,
                response_json_schema: {
                    type: "object",
                    properties: {
                        items: {
                            type: "array",
                            items: {
                                type: "object",
                                properties: {
                                    name: { type: "string" },
                                    description: { type: "string" },
                                    price: { type: "number" },
                                    category: { type: "string" },
                                    image_url: { type: "string" }
                                },
                                required: ["name", "price", "category"]
                            }
                        }
                    }
                }
            });

            if (response.items && response.items.length > 0) {
                const validItems = response.items.filter(item => 
                    item.name && item.price > 0 && item.category
                );
                
                if (validItems.length > 0) {
                    setExtractedItems(validItems);
                    setSelectedItems(validItems.map((_, idx) => idx));
                    toast.success(`Extracted ${validItems.length} menu items!`);
                } else {
                    toast.error('No valid items found. Please try a different URL.');
                }
            } else {
                toast.error('No menu items found. Make sure the URL is a Just Eat restaurant menu page.');
            }
        } catch (error) {
            console.error('Extraction error:', error);
            toast.error('Failed to extract menu. Please try again.');
        } finally {
            setIsExtracting(false);
        }
    };

    const handleImport = async () => {
        if (selectedItems.length === 0) {
            toast.error('Please select items to import');
            return;
        }
        const itemsToImport = extractedItems.filter((_, idx) => selectedItems.includes(idx));
        const enhancedItems = await enhanceWithAI(itemsToImport);
        setExtractedItems(enhancedItems);
        importMutation.mutate(enhancedItems);
    };

    const toggleSelectItem = (idx) => {
        setSelectedItems(prev => 
            prev.includes(idx) 
                ? prev.filter(i => i !== idx)
                : [...prev, idx]
        );
    };

    const toggleSelectAll = () => {
        if (selectedItems.length === extractedItems.length) {
            setSelectedItems([]);
        } else {
            setSelectedItems(extractedItems.map((_, idx) => idx));
        }
    };

    return (
        <>
            <Button onClick={() => setIsOpen(true)} variant="outline" className="w-full rounded-lg shadow-none">
                <ExternalLink />
                <span className="sm:hidden">Import</span><span className="hidden sm:inline">Import from Just Eat</span>
            </Button>

            <Dialog open={isOpen} onOpenChange={setIsOpen}>
                <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Import Menu from Just Eat</DialogTitle>
                    </DialogHeader>

                    <div className="space-y-4">
                        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                            <p className="text-sm font-semibold text-blue-900 mb-2">
                                📋 How to Import Menu from Just Eat:
                            </p>
                            <ol className="text-xs text-blue-800 space-y-1 list-decimal list-inside">
                                <li>Visit Just Eat UK (just-eat.co.uk) and search for your restaurant</li>
                                <li>Open your restaurant's menu page</li>
                                <li>Copy the full URL from your browser's address bar</li>
                                <li>Paste it below and click "Extract Menu"</li>
                                <li>Review extracted items and select which ones to import</li>
                            </ol>
                            <p className="text-xs text-blue-600 mt-2">
                                ⚡ The AI will automatically extract item names, descriptions, prices, categories, and images
                            </p>
                        </div>

                        <div className="flex gap-2">
                            <Input
                                placeholder="https://www.just-eat.co.uk/restaurants-your-restaurant-name/menu"
                                value={url}
                                onChange={(e) => setUrl(e.target.value)}
                                disabled={isExtracting}
                                className="flex-1"
                            />
                            <Button 
                                onClick={handleExtract}
                                disabled={isExtracting || !url.trim()}
                                className="whitespace-nowrap"
                            >
                                {isExtracting ? (
                                    <>
                                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                        Extracting...
                                    </>
                                ) : (
                                    <>
                                        <Upload className="h-4 w-4 mr-2" />
                                        Extract Menu
                                    </>
                                )}
                            </Button>
                        </div>

                        {extractedItems.length > 0 && (
                            <>
                                <div className="flex items-center justify-between p-3 bg-green-50 rounded-lg">
                                    <div className="flex items-center gap-3">
                                        <input
                                            type="checkbox"
                                            checked={selectedItems.length === extractedItems.length}
                                            onChange={toggleSelectAll}
                                            className="h-4 w-4 rounded border-gray-300"
                                        />
                                        <div className="flex items-center gap-2">
                                            <CheckCircle className="h-5 w-5 text-green-600" />
                                            <span className="font-medium text-green-900">
                                                {selectedItems.length} of {extractedItems.length} items selected
                                            </span>
                                        </div>
                                    </div>
                                    <Button 
                                        onClick={handleImport}
                                        disabled={importMutation.isPending || isEnhancing || selectedItems.length === 0}
                                        className="bg-green-600 hover:bg-green-700"
                                    >
                                        {importMutation.isPending || isEnhancing ? (
                                            <>
                                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                                {isEnhancing ? 'Enhancing with AI...' : 'Importing...'}
                                            </>
                                        ) : (
                                            <>
                                                <Upload className="h-4 w-4 mr-2" />
                                                Import Selected ({selectedItems.length})
                                            </>
                                        )}
                                    </Button>
                                </div>

                                <div className="grid gap-3 max-h-96 overflow-y-auto">
                                    {extractedItems.map((item, idx) => (
                                        <Card key={idx} className={selectedItems.includes(idx) ? 'ring-2 ring-green-500' : ''}>
                                            <CardContent className="p-4">
                                                <div className="flex gap-4">
                                                    <input
                                                        type="checkbox"
                                                        checked={selectedItems.includes(idx)}
                                                        onChange={() => toggleSelectItem(idx)}
                                                        className="h-4 w-4 rounded border-gray-300 mt-1"
                                                    />
                                                    {item.image_url && (
                                                        <img 
                                                            src={item.image_url} 
                                                            alt={item.name}
                                                            className="w-20 h-20 rounded-lg object-cover"
                                                            onError={(e) => e.target.style.display = 'none'}
                                                        />
                                                    )}
                                                    <div className="flex-1">
                                                        <div className="flex items-start justify-between mb-1">
                                                            <h4 className="font-semibold text-gray-900">{item.name}</h4>
                                                            <span className="text-lg font-bold text-green-600">
                                                                {money(item.price)}
                                                            </span>
                                                        </div>
                                                        {item.description && (
                                                            <p className="text-sm text-gray-600 mb-2">{item.description}</p>
                                                        )}
                                                        <div className="flex flex-wrap gap-2 items-center">
                                                            <Badge variant="outline">{item.category}</Badge>
                                                            {item.is_popular && <Badge className="bg-yellow-100 text-yellow-800">Popular</Badge>}
                                                            {item.is_vegetarian && <Badge className="bg-green-100 text-green-800">Vegetarian</Badge>}
                                                            {item.is_spicy && <Badge className="bg-red-100 text-red-800">Spicy</Badge>}
                                                        </div>
                                                    </div>
                                                </div>
                                            </CardContent>
                                        </Card>
                                    ))}
                                </div>
                            </>
                        )}

                        {isExtracting && (
                            <div className="text-center py-8">
                                <Loader2 className="h-12 w-12 animate-spin text-orange-500 mx-auto mb-4" />
                                <p className="text-gray-600 font-medium">Extracting menu items from Just Eat...</p>
                                <p className="text-sm text-gray-500 mt-2">Scanning the page for menu items, prices, and images</p>
                                <p className="text-xs text-gray-400 mt-1">This usually takes 10-30 seconds</p>
                            </div>
                        )}
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}