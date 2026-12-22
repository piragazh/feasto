import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { 
    Link as LinkIcon, 
    Copy, 
    Store, 
    MessageSquare,
    CheckCircle,
    Clock,
    DollarSign,
    LayoutDashboard,
    UtensilsCrossed,
    Monitor,
    ShoppingCart,
    MessageCircle, Eye } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { createPageUrl } from '@/utils/index.ts';
import { toast } from 'sonner';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";

/**
 * Weekly AI picture allowance for one store (Ad Creator in Screen Studio).
 * Saves when you leave the box. Empty = platform default, 0 = AI pictures off.
 */
function AiAllowanceSetting({ restaurant, onSaved }) {
    const saved = restaurant.ai_pictures_per_week;
    const asText = (v) => (v === null || v === undefined ? '' : String(v));
    const [text, setText] = React.useState(asText(saved));
    const [usage, setUsage] = React.useState(null);
    React.useEffect(() => { setText(asText(saved)); }, [saved]);
    const loadUsage = React.useCallback(() => {
        base44.functions.invoke('aiGenerate', { action: 'status', restaurant_id: restaurant.id })
            .then(res => setUsage(res.data)).catch(() => setUsage(null));
    }, [restaurant.id]);
    React.useEffect(() => { loadUsage(); }, [loadUsage]);

    const commit = async () => {
        const trimmed = text.trim();
        const next = trimmed === '' ? null : Math.min(500, Math.max(0, parseInt(trimmed, 10)));
        if (trimmed !== '' && !Number.isFinite(next)) { setText(asText(saved)); return; }
        if (next === (saved ?? null)) return;
        try {
            await base44.entities.Restaurant.update(restaurant.id, { ai_pictures_per_week: next });
            toast.success(next === null ? 'AI allowance back to the default (5 a week)' : next === 0 ? 'AI pictures switched off for this store' : `AI allowance set to ${next} a week`);
            onSaved?.();
            loadUsage();
        } catch {
            toast.error("Couldn't save the AI allowance");
        }
    };

    return (
        <div className="flex items-center gap-3 p-3 bg-orange-50 rounded-lg border border-orange-200">
            <Monitor className="h-5 w-5 text-orange-600" />
            <div className="flex-1">
                <Label className="text-sm font-medium">AI pictures per week</Label>
                <p className="text-xs text-gray-500">
                    Ad Creator allowance, Monday to Sunday. Empty = default (5). 0 = switched off.
                    {usage && Number.isFinite(usage.used) ? ` Used this week: ${usage.used} of ${usage.limit}.` : ''}
                </p>
            </div>
            <Input
                type="number" min="0" max="500" placeholder="5" value={text}
                onChange={(e) => setText(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                aria-label={`AI pictures per week for ${restaurant.name}`}
                className="w-20"
            />
        </div>
    );
}

export default function RestaurantManagement() {
    const [searchQuery, setSearchQuery] = useState('');
    const [onboardingDialog, setOnboardingDialog] = useState(null);
    const queryClient = useQueryClient();
    const navigate = useNavigate();

    const { data: restaurants = [] } = useQuery({
        queryKey: ['all-restaurants'],
        queryFn: () => base44.entities.Restaurant.list(),
    });

    const updateMediaScreenStatus = useMutation({
        mutationFn: ({ restaurantId, enabled }) => 
            base44.entities.Restaurant.update(restaurantId, { media_screen_enabled: enabled }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['all-restaurants'] });
            toast.success('Media screen access updated');
        },
    });

    const updateListed = useMutation({
        mutationFn: ({ restaurantId, listed }) =>
            base44.entities.Restaurant.update(restaurantId, { hidden_from_list: !listed }),
        onSuccess: (_, { listed }) => {
            queryClient.invalidateQueries({ queryKey: ['all-restaurants'] });
            queryClient.invalidateQueries({ queryKey: ['restaurants'] });
            toast.success(listed ? 'Shown on the MealDrop home page' : 'Hidden from the MealDrop home page');
        },
        onError: () => toast.error('Could not save that change'),
    });

    const updatePOSStatus = useMutation({
        mutationFn: ({ restaurantId, enabled }) => 
            base44.entities.Restaurant.update(restaurantId, { pos_enabled: enabled }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['all-restaurants'] });
            toast.success('POS access updated');
        },
    });

    const generateOnboardingLink = useMutation({
        mutationFn: async (restaurantId) => {
            const token = `onboard_${restaurantId}_${Date.now()}`;
            await base44.entities.Restaurant.update(restaurantId, {
                onboarding_token: token,
                onboarding_status: 'in_progress'
            });
            return token;
        },
        onSuccess: (token, restaurantId) => {
            queryClient.invalidateQueries({ queryKey: ['all-restaurants'] });
            const restaurant = restaurants.find(r => r.id === restaurantId);
            setOnboardingDialog({ restaurant, token });
        },
    });

    const filteredRestaurants = restaurants.filter(r =>
        r.name?.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const getOnboardingLink = (token) => {
        if (!token) return '';
        const path = window.location.pathname || '';
        const basePath = path.split('#')[0] || '';
        return `${window.location.origin}${basePath}#/RestaurantOnboarding?token=${token}`;
    };

    const copyToClipboard = (text) => {
        navigator.clipboard.writeText(text);
        toast.success('Copied to clipboard!');
    };

    const statusColor = {
        pending: 'bg-yellow-100 text-yellow-800',
        in_progress: 'bg-blue-100 text-blue-800',
        completed: 'bg-green-100 text-green-800',
    };

    return (
        <div className="space-y-6">
            {/* Search */}
            <Card>
                <CardContent className="pt-6">
                    <Input
                        placeholder="Search restaurants..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="max-w-md"
                    />
                </CardContent>
            </Card>

            {/* Restaurant List */}
            <div className="grid gap-4">
                {filteredRestaurants.map(restaurant => (
                    <Card key={restaurant.id}>
                        <CardContent className="pt-6">
                            <div className="flex flex-col gap-4">
                                <div className="flex items-start gap-4">
                                    {restaurant.image_url && (
                                        <img
                                            src={restaurant.image_url}
                                            alt={restaurant.name}
                                            className="w-16 h-16 rounded-lg object-cover"
                                        />
                                    )}
                                    <div className="flex-1">
                                        <h3 className="font-semibold text-lg text-gray-900">{restaurant.name}</h3>
                                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                                            <Badge variant="outline">{restaurant.cuisine_type}</Badge>
                                            <Badge className={statusColor[restaurant.onboarding_status || 'pending']}>
                                                {restaurant.onboarding_status || 'pending'}
                                            </Badge>
                                            {restaurant.commission_rate && (
                                                <Badge className="bg-purple-100 text-purple-800">
                                                    {restaurant.commission_rate}% commission
                                                </Badge>
                                            )}
                                        </div>
                                        <p className="text-sm text-gray-600 mt-2">{restaurant.address}</p>
                                    </div>
                                </div>

                                {restaurant.media_screen_enabled && (
                                    <div className="flex items-center gap-3 p-3 bg-purple-50 rounded-lg border border-purple-200">
                                        <Monitor className="h-5 w-5 text-purple-600" />
                                        <div className="flex-1">
                                            <Label className="text-sm font-medium">Max Screens Allowed</Label>
                                            <p className="text-xs text-gray-500">Number of media screens this restaurant can create</p>
                                        </div>
                                        <Input
                                            type="number"
                                            min="1"
                                            max="20"
                                            value={restaurant.max_screens_allowed || 1}
                                            onChange={(e) => {
                                                const value = parseInt(e.target.value) || 1;
                                                base44.entities.Restaurant.update(restaurant.id, { 
                                                    max_screens_allowed: value 
                                                }).then(() => {
                                                    queryClient.invalidateQueries(['all-restaurants']);
                                                    toast.success('Screen limit updated');
                                                });
                                            }}
                                            className="w-20"
                                        />
                                    </div>
                                )}

                                {restaurant.media_screen_enabled && (
                                    <AiAllowanceSetting restaurant={restaurant} onSaved={() => queryClient.invalidateQueries(['all-restaurants'])} />
                                )}

                                <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                                    <Monitor className="h-5 w-5 text-gray-600" />
                                    <div className="flex-1">
                                        <Label className="text-sm font-medium">Media Screen Access</Label>
                                        <p className="text-xs text-gray-500">Enable promotional display screens</p>
                                    </div>
                                    <Switch
                                        checked={restaurant.media_screen_enabled || false}
                                        onCheckedChange={(checked) => 
                                            updateMediaScreenStatus.mutate({ 
                                                restaurantId: restaurant.id, 
                                                enabled: checked 
                                            })
                                        }
                                    />
                                </div>

                                <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                                    <Eye className="h-5 w-5 text-gray-600" />
                                    <div className="flex-1">
                                        <Label className="text-sm font-medium">Show on MealDrop home page</Label>
                                        <p className="text-xs text-gray-500">When off, the shop only opens from its own link or QR code</p>
                                    </div>
                                    <Switch
                                        checked={!restaurant.hidden_from_list}
                                        aria-label={`Show ${restaurant.name} on the MealDrop home page`}
                                        onCheckedChange={(listed) => updateListed.mutate({ restaurantId: restaurant.id, listed })}
                                    />
                                </div>

                                {/* POS Module */}
                                <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                                    <ShoppingCart className="h-5 w-5 text-orange-600" />
                                    <div className="flex-1">
                                        <Label className="text-sm font-medium">POS Module Access</Label>
                                        <p className="text-xs text-gray-500">Allow restaurant to use the Point of Sale system</p>
                                    </div>
                                    <Switch
                                        checked={restaurant.pos_enabled || false}
                                        onCheckedChange={(checked) => 
                                            updatePOSStatus.mutate({ 
                                                restaurantId: restaurant.id, 
                                                enabled: checked 
                                            })
                                        }
                                    />
                                </div>

                                {restaurant.pos_enabled && (
                                    <div className="flex items-center gap-3 p-3 bg-orange-50 rounded-lg border border-orange-200">
                                        <ShoppingCart className="h-5 w-5 text-orange-600" />
                                        <div className="flex-1">
                                            <Label className="text-sm font-medium">Number of POS Terminals</Label>
                                            <p className="text-xs text-gray-500">
                                                Names will be: {restaurant.name} POS 1, {restaurant.name} POS 2, etc.
                                            </p>
                                        </div>
                                        <Input
                                            type="number"
                                            min="1"
                                            max="10"
                                            value={restaurant.max_pos_count || 1}
                                            onChange={(e) => {
                                                const value = parseInt(e.target.value) || 1;
                                                base44.entities.Restaurant.update(restaurant.id, { 
                                                    max_pos_count: value 
                                                }).then(() => {
                                                    queryClient.invalidateQueries(['all-restaurants']);
                                                    toast.success('POS terminal count updated');
                                                });
                                            }}
                                            className="w-20"
                                        />
                                    </div>
                                )}
                                
                                <div className="flex flex-wrap gap-2">
                                   <Button
                                       size="sm"
                                       variant="outline"
                                       onClick={() => navigate(createPageUrl('RestaurantDashboard') + `?restaurantId=${restaurant.id}`)}
                                   >
                                       <LayoutDashboard className="h-4 w-4 mr-1" />
                                       Dashboard
                                   </Button>
                                   <Button
                                       size="sm"
                                       variant="outline"
                                       onClick={() => navigate(createPageUrl('WhatsAppOrdering') + `?restaurantId=${restaurant.id}`)}
                                       className="bg-green-50 hover:bg-green-100 text-green-700 border-green-200"
                                   >
                                       <MessageCircle className="h-4 w-4 mr-1" />
                                       WhatsApp
                                   </Button>
                                   {restaurant.media_screen_enabled && (
                                       <Button
                                           size="sm"
                                           variant="outline"
                                           onClick={() => navigate(createPageUrl('MediaScreenManagement') + `?restaurant_id=${restaurant.id}`)}
                                           className="bg-purple-50 hover:bg-purple-100 text-purple-700 border-purple-200"
                                       >
                                           <Monitor className="h-4 w-4 mr-1" />
                                           Media Studio
                                       </Button>
                                   )}
                                    {restaurant.pos_enabled && Array.from({ length: restaurant.max_pos_count || 1 }, (_, i) => i + 1).map(num => (
                                        <Button
                                            key={num}
                                            size="sm"
                                            variant="outline"
                                            onClick={() => navigate(createPageUrl('POSDashboard') + `?restaurantId=${restaurant.id}&posNum=${num}`)}
                                            className="bg-orange-50 hover:bg-orange-100 text-orange-700 border-orange-200"
                                        >
                                            <UtensilsCrossed className="h-4 w-4 mr-1" />
                                            {(restaurant.max_pos_count || 1) > 1 ? `POS ${num}` : 'POS'}
                                        </Button>
                                    ))}
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => generateOnboardingLink.mutate(restaurant.id)}
                                    >
                                        <LinkIcon className="h-4 w-4 mr-1" />
                                        Onboarding Link
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                    >
                                        <MessageSquare className="h-4 w-4 mr-1" />
                                        Message
                                    </Button>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>

            {/* Onboarding Link Dialog */}
            <Dialog open={!!onboardingDialog} onOpenChange={() => setOnboardingDialog(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Onboarding Link Generated</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <p className="text-sm text-gray-600">
                            Share this link with <strong>{onboardingDialog?.restaurant.name}</strong> to complete their onboarding:
                        </p>
                        <div className="bg-gray-50 p-3 rounded-lg break-all text-sm">
                            {onboardingDialog && getOnboardingLink(onboardingDialog.token)}
                        </div>
                        <Button
                            onClick={() => onboardingDialog?.token && copyToClipboard(getOnboardingLink(onboardingDialog.token))}
                            className="w-full"
                            disabled={!onboardingDialog?.token}
                        >
                            <Copy className="h-4 w-4 mr-2" />
                            Copy Link
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}