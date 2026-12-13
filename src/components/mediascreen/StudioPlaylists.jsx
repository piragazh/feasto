import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
    Monitor, Plus, Trash2, GripVertical, Play, Image as ImageIcon,
    Film, Clock, Copy, ExternalLink, Edit, X, Type,
    Zap, Cloud, ShoppingBag, TrendingUp, Users, Timer, Layout, Link2, UtensilsCrossed, BellRing
} from 'lucide-react';
import { toast } from 'sonner';
import { createPageUrl } from '@/utils';
import ContentScheduler from './ContentScheduler';
import InlinePhotoEditor from './InlinePhotoEditor';
import { CommitNumberInput, MEDIA_ACCEPT, checkMediaFile, mediaTypeForFile, nextDisplayOrder } from './mediaInputs';
import ConfirmDelete from './ConfirmDelete';
import AdTextEditor from './AdTextEditor';
import OfferSlide from './OfferSlide';
import ShopOfferCreator from './ShopOfferCreator';
import { isPriceOffer } from './offerLogic';
import { LAYOUT_TEMPLATES } from './layoutTemplates';
import { TemplatePreview } from './StudioTemplateGallery';
import ScreenPairingDialog from './ScreenPairingDialog';
import LowResBadge from './LowResBadge';
import { createRecord, deleteRecord, updateRecord } from '@/lib/restaurantData';

const WIDGET_TYPE_META = {
    weather: { label: 'Weather', icon: Cloud, color: 'text-sky-500' },
    clock: { label: 'Clock', icon: Clock, color: 'text-violet-500' },
    orders: { label: 'Live Orders', icon: ShoppingBag, color: 'text-amber-500' },
    stock_ticker: { label: 'Stock Ticker', icon: TrendingUp, color: 'text-emerald-500' },
    queue_status: { label: 'Queue Status', icon: Users, color: 'text-orange-500' },
    countdown_timer: { label: 'Countdown', icon: Timer, color: 'text-pink-500' },
    menu_widget: { label: 'Menu Board', icon: UtensilsCrossed, color: 'text-teal-500' },
    order_board: { label: 'Order Ready Board', icon: BellRing, color: 'text-green-500' },
};

export default function StudioPlaylists({ restaurantId }) {
    const queryClient = useQueryClient();
    const [selectedScreen, setSelectedScreen] = useState(null);
    const [showAddDialog, setShowAddDialog] = useState(false);
    const [showScheduler, setShowScheduler] = useState(false);
    const [schedulingContent, setSchedulingContent] = useState(null);
    const [showAddScreen, setShowAddScreen] = useState(false);
    const [newScreenName, setNewScreenName] = useState('');
    const [showPairing, setShowPairing] = useState(false);

    const [editingPhoto, setEditingPhoto] = useState(null); // { id, media_url }
    const [showWidgetPicker, setShowWidgetPicker] = useState(false);
    const [templatePickerItem, setTemplatePickerItem] = useState(null); // content item to assign template to

    const { data: screens = [] } = useQuery({
        queryKey: ['screens', restaurantId],
        queryFn: () => base44.entities.Screen.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
    });

    const { data: allContent = [] } = useQuery({
        queryKey: ['promotional-content', restaurantId],
        queryFn: () => base44.entities.PromotionalContent.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
    });

    const { data: widgetConfigs = [] } = useQuery({
        queryKey: ['widget-configurations', restaurantId],
        queryFn: () => base44.entities.WidgetConfiguration.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
    });

    const { data: mediaFiles = [] } = useQuery({
        queryKey: ['media-files', restaurantId],
        queryFn: () => base44.entities.MediaFile.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
    });

    // Screen licence limit (only enforced when set on the restaurant)
    const { data: restaurantLimits } = useQuery({
        queryKey: ['restaurant-screen-limit', restaurantId],
        queryFn: () => base44.entities.Restaurant.filter({ id: restaurantId }).then(r => r[0] || null),
        enabled: !!restaurantId,
    });
    const maxScreens = Number(restaurantLimits?.max_screens_allowed) > 0
        ? Number(restaurantLimits.max_screens_allowed)
        : null;
    const atScreenLimit = maxScreens !== null && screens.length >= maxScreens;

    useEffect(() => {
        if (screens.length > 0 && !selectedScreen) {
            setSelectedScreen(screens[0]);
        }
    }, [screens]);

    const createScreenMutation = useMutation({
        mutationFn: (data) => createRecord('Screen', data),
        onSuccess: (newScreen) => {
            queryClient.invalidateQueries({ queryKey: ['screens', restaurantId] });
            setSelectedScreen(newScreen);
            setShowAddScreen(false);
            setNewScreenName('');
            toast.success('Screen added');
        }
    });

    const createContentMutation = useMutation({
        mutationFn: (data) => createRecord('PromotionalContent', data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['promotional-content', restaurantId] });
            queryClient.invalidateQueries({ queryKey: ['media-files', restaurantId] });
            setShowAddDialog(false);
            toast.success('Item added to playlist');
        }
    });

    const updateContentMutation = useMutation({
        mutationFn: ({ id, data }) => updateRecord('PromotionalContent', id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['promotional-content', restaurantId] });
        }
    });

    const deleteContentMutation = useMutation({
        mutationFn: (id) => deleteRecord('PromotionalContent', id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['promotional-content', restaurantId] });
            toast.success('Item removed');
        }
    });

    const deleteScreenMutation = useMutation({
        mutationFn: (id) => deleteRecord('Screen', id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['screens', restaurantId] });
            setSelectedScreen(null);
            toast.success('Screen deleted');
        }
    });

    // Media zones of this screen's layout (for per-zone playlists). Use the live
    // screen record so a layout change shows up without re-selecting the screen.
    const liveSelectedScreen = selectedScreen ? (screens.find(s => s.id === selectedScreen.id) || selectedScreen) : null;
    const screenMediaZones = (liveSelectedScreen?.layout_template?.zones || [])
        .filter(z => (z.type || z.content_type || 'media') === 'media');

    const screenPlaylist = selectedScreen
        ? [...allContent]
            .filter(c => c.screen_name === selectedScreen.screen_name)
            .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
        : [];

    const totalDuration = screenPlaylist.reduce((sum, c) => sum + (c.duration || 10), 0);
    // New items go after the current last one. Counting items instead reused an
    // order number after a delete, so new items could land mid-playlist.
    const newItemOrder = nextDisplayOrder(screenPlaylist);
    const [confirmItem, setConfirmItem] = useState(null); // playlist item waiting for remove confirmation
    const [editingAd, setEditingAd] = useState(null);     // AI ad whose words are being edited
    const [editingOffer, setEditingOffer] = useState(null); // shop price offer being edited

    const handleDragEnd = async (result) => {
        if (!result.destination || result.source.index === result.destination.index) return;
        const items = Array.from(screenPlaylist);
        const [reordered] = items.splice(result.source.index, 1);
        items.splice(result.destination.index, 0, reordered);
        const updates = items.map((item, index) =>
            updateContentMutation.mutateAsync({ id: item.id, data: { display_order: index } })
        );
        await Promise.all(updates);
    };

    const handleAddWidget = async (widgetConfig) => {
        if (!selectedScreen) { toast.error('Select a screen first'); return; }
        await createContentMutation.mutateAsync({
            restaurant_id: restaurantId,
            title: widgetConfig.name,
            screen_name: selectedScreen.screen_name,
            media_url: '',
            media_type: 'widget',
            widget_type: widgetConfig.widget_type,
            widget_config_id: widgetConfig.id,
            duration: 30,
            transition: 'fade',
            display_order: newItemOrder,
            is_active: true
        });
        setShowWidgetPicker(false);
    };

    const handleAddFromLibrary = async (file) => {
        if (!selectedScreen) { toast.error('Select a screen first'); return; }
        const mediaType = file.file_type?.startsWith('video/') ? 'video' :
                         file.file_type === 'image/gif' ? 'gif' : 'image';
        await createContentMutation.mutateAsync({
            restaurant_id: restaurantId,
            title: file.file_name?.replace(/\.[^/.]+$/, '') || 'Untitled',
            screen_name: selectedScreen.screen_name,
            media_url: file.file_url,
            media_type: mediaType,
            duration: 10,
            video_loop_count: 1,
            transition: 'fade',
            display_order: newItemOrder,
            is_active: true
        });
    };

    const handleAddScreen = async () => {
        if (!newScreenName.trim()) return;
        if (atScreenLimit) {
            toast.error(`Screen limit reached (${maxScreens}). Contact MealDrop support to add more screens.`);
            return;
        }
        if (screens.some(s => s.screen_name === newScreenName.trim())) {
            toast.error('Screen name already exists');
            return;
        }
        await createScreenMutation.mutateAsync({
            restaurant_id: restaurantId,
            screen_name: newScreenName.trim(),
            is_active: true
        });
    };

    const copyScreenUrl = (screen) => {
        const url = `${window.location.origin}${createPageUrl('MediaScreen')}?restaurantId=${restaurantId}&screenName=${encodeURIComponent(screen.screen_name)}`;
        navigator.clipboard.writeText(url);
        toast.success('Screen URL copied');
    };

    const openScreenUrl = (screen) => {
        const url = `${window.location.origin}${createPageUrl('MediaScreen')}?restaurantId=${restaurantId}&screenName=${encodeURIComponent(screen.screen_name)}&preview=1`;
        window.open(url, '_blank');
    };

    const handleDeleteScreen = (screen) => {
        const contentCount = allContent.filter(c => c.screen_name === screen.screen_name).length;
        const msg = contentCount > 0
            ? `Delete "${screen.screen_name}" and its ${contentCount} content item(s)?`
            : `Delete screen "${screen.screen_name}"?`;
        if (!window.confirm(msg)) return;
        allContent.filter(c => c.screen_name === screen.screen_name).forEach(c => deleteContentMutation.mutate(c.id));
        deleteScreenMutation.mutate(screen.id);
    };

    const [mobileView, setMobileView] = useState('screens'); // 'screens' | 'playlist' | 'library'

    // Auto-advance to playlist view on mobile when a screen is selected
    const handleSelectScreen = (screen) => {
        setSelectedScreen(screen);
        setMobileView('playlist');
    };

    return (
        <div className="flex overflow-hidden" style={{ height: 'calc(100vh - 56px)' }}>
            {/* Mobile bottom tab bar */}
            <div className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 z-30 flex">
                {[
                    { id: 'screens', label: 'Screens', icon: Monitor },
                    { id: 'playlist', label: 'Playlist', icon: Play },
                    { id: 'library', label: 'Library', icon: ImageIcon },
                ].map(tab => {
                    const Icon = tab.icon;
                    return (
                        <button key={tab.id} onClick={() => setMobileView(tab.id)}
                            className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-xs font-medium transition-colors ${mobileView === tab.id ? 'text-orange-500' : 'text-gray-500'}`}>
                            <Icon className="h-5 w-5" />
                            {tab.label}
                        </button>
                    );
                })}
            </div>

            {/* Left: Screen list */}
            <div className={`${mobileView === 'screens' ? 'flex' : 'hidden'} md:flex w-full md:w-64 bg-white border-r border-gray-200 flex-col flex-shrink-0`}>
                <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
                    <h3 className="font-bold text-gray-900 text-sm">Screens</h3>
                    <Button size="sm" variant="ghost" onClick={() => setShowAddScreen(true)} className="h-7 w-7 p-0 text-gray-500 hover:text-orange-500">
                        <Plus className="h-4 w-4" />
                    </Button>
                </div>
                <div className="flex-1 overflow-y-auto py-2">
                    {screens.length === 0 ? (
                        <div className="text-center py-10 px-4">
                            <Monitor className="h-10 w-10 text-gray-200 mx-auto mb-3" />
                            <p className="text-sm text-gray-500 font-medium">No screens yet</p>
                            <p className="text-xs text-gray-400 mt-1">Add a screen to get started</p>
                            <Button size="sm" onClick={() => setShowAddScreen(true)} className="mt-4 h-8 text-xs bg-orange-500 hover:bg-orange-600 w-full">
                                <Plus className="h-3.5 w-3.5 mr-1.5" />
                                Add Screen
                            </Button>
                        </div>
                    ) : (
                        screens.map(screen => {
                            const count = allContent.filter(c => c.screen_name === screen.screen_name).length;
                            const isSelected = selectedScreen?.id === screen.id;
                            return (
                                <div key={screen.id} className={`group flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-gray-50 transition-colors border-r-2 ${isSelected ? 'bg-orange-50 border-orange-500' : 'border-transparent'}`}
                                    onClick={() => handleSelectScreen(screen)}
                                >
                                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${isSelected ? 'bg-orange-100' : 'bg-gray-100'}`}>
                                        <Monitor className={`h-4 w-4 ${isSelected ? 'text-orange-600' : 'text-gray-500'}`} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <p className={`text-sm font-semibold truncate ${isSelected ? 'text-orange-700' : 'text-gray-900'}`}>{screen.screen_name}</p>
                                        <p className="text-[11px] text-gray-400">{count} item{count !== 1 ? 's' : ''}</p>
                                    </div>
                                    <button
                                        onClick={(e) => { e.stopPropagation(); handleDeleteScreen(screen); }}
                                        className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-500 transition-all"
                                    >
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>

            {/* Center: Playlist */}
            <div className={`${mobileView === 'playlist' ? 'flex' : 'hidden'} md:flex flex-1 flex-col overflow-hidden bg-gray-50`}>
                {!selectedScreen ? (
                    <div className="flex-1 flex items-center justify-center">
                        <div className="text-center">
                            <Monitor className="h-16 w-16 text-gray-200 mx-auto mb-4" />
                            <p className="text-gray-500 font-medium">Select a screen to manage its playlist</p>
                            <p className="text-gray-400 text-sm mt-1">Or add a new screen using the + button</p>
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="bg-white border-b border-gray-200 px-4 md:px-6 py-3 md:py-4 flex items-center justify-between flex-shrink-0 gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <button onClick={() => setMobileView('screens')} className="md:hidden text-gray-400 hover:text-gray-700 flex-shrink-0">
                                    <X className="h-4 w-4" />
                                </button>
                                <div className="min-w-0">
                                    <h2 className="font-bold text-gray-900 text-base md:text-lg truncate">{selectedScreen.screen_name}</h2>
                                    <p className="text-xs text-gray-500 mt-0.5 hidden sm:block">
                                        {screenPlaylist.length} items · Loop: {Math.floor(totalDuration / 60)}m {totalDuration % 60}s
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-1 md:gap-2 flex-shrink-0">
                                <Button size="sm" onClick={() => setShowPairing(true)} className="h-8 w-8 p-0 md:w-auto md:px-3 bg-orange-500 hover:bg-orange-600 text-white" aria-label="Pair device">
                                    <Link2 className="h-3.5 w-3.5" />
                                    <span className="hidden md:inline ml-1.5">Pair device</span>
                                </Button>
                                <Button size="sm" variant="outline" onClick={() => copyScreenUrl(selectedScreen)} className="h-8 w-8 p-0 md:w-auto md:px-3">
                                    <Copy className="h-3.5 w-3.5" />
                                    <span className="hidden md:inline ml-1.5">Copy URL</span>
                                </Button>
                                <Button size="sm" variant="outline" onClick={() => openScreenUrl(selectedScreen)} className="h-8 w-8 p-0 md:w-auto md:px-3">
                                    <ExternalLink className="h-3.5 w-3.5" />
                                    <span className="hidden md:inline ml-1.5">Preview</span>
                                </Button>
                                <Button size="sm" variant="outline" onClick={() => setShowWidgetPicker(true)} className="h-8 w-8 p-0 md:w-auto md:px-3">
                                    <Zap className="h-3.5 w-3.5 text-yellow-500" />
                                    <span className="hidden md:inline ml-1.5">Add Widget</span>
                                </Button>
                                <Button size="sm" onClick={() => setShowAddDialog(true)} className="bg-orange-500 hover:bg-orange-600 h-8 px-3">
                                    <Plus className="h-3.5 w-3.5" />
                                    <span className="hidden sm:inline ml-1">Add Media</span>
                                </Button>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 md:p-6 pb-20 md:pb-6">
                            {screenPlaylist.length === 0 ? (
                                <div
                                    onClick={() => setShowAddDialog(true)}
                                    className="flex flex-col items-center justify-center h-full min-h-64 text-center border-2 border-dashed border-gray-300 rounded-2xl p-12 cursor-pointer hover:border-orange-400 hover:bg-orange-50/30 transition-colors"
                                >
                                    <Play className="h-14 w-14 text-gray-300 mb-4" />
                                    <h3 className="font-bold text-gray-600 text-xl">Empty Playlist</h3>
                                    <p className="text-gray-400 text-sm mt-1 mb-4">Add media items to start your playlist</p>
                                    <Button className="bg-orange-500 hover:bg-orange-600">
                                        <Plus className="h-4 w-4 mr-2" />
                                        Add First Item
                                    </Button>
                                </div>
                            ) : (
                                <DragDropContext onDragEnd={handleDragEnd}>
                                    <Droppable droppableId="playlist">
                                        {(provided) => (
                                            <div {...provided.droppableProps} ref={provided.innerRef} className="space-y-2">
                                                {screenPlaylist.map((item, index) => (
                                                    <Draggable key={item.id} draggableId={item.id} index={index}>
                                                        {(provided, snapshot) => (
                                                            <div
                                                                ref={provided.innerRef}
                                                                {...provided.draggableProps}
                                                                className={`bg-white rounded-xl border transition-all ${snapshot.isDragging ? 'shadow-xl border-orange-400 rotate-1' : 'border-gray-200 hover:border-gray-300 hover:shadow-sm'}`}
                                                            >
                                                                <div className="flex items-center gap-2 md:gap-3 p-3 md:p-4">
                                                                   <div {...provided.dragHandleProps} className="text-gray-300 hover:text-gray-500 cursor-grab active:cursor-grabbing flex-shrink-0">
                                                                        <GripVertical className="h-5 w-5" />
                                                                   </div>
                                                                   <div className="w-6 h-6 md:w-7 md:h-7 rounded-full bg-gray-100 flex items-center justify-center text-xs font-bold text-gray-500 flex-shrink-0">
                                                                       {index + 1}
                                                                   </div>
                                                                   <div className="w-16 h-12 md:w-24 md:h-16 bg-gray-100 rounded-xl overflow-hidden flex-shrink-0">
                                                                        {item.media_type === 'widget' ? (
                                                                            (() => {
                                                                                const meta = WIDGET_TYPE_META[item.widget_type] || {};
                                                                                const Icon = meta.icon || Zap;
                                                                                return (
                                                                                    <div className="w-full h-full bg-gray-800 flex flex-col items-center justify-center gap-1">
                                                                                        <Icon className={`h-5 w-5 ${meta.color || 'text-yellow-400'}`} />
                                                                                        <span className="text-[9px] text-gray-400 font-semibold uppercase tracking-wide">{meta.label || item.widget_type}</span>
                                                                                    </div>
                                                                                );
                                                                            })()
                                                                        ) : isPriceOffer(item) ? (
                                                                            <OfferSlide item={item} />
                                                                        ) : item.media_type === 'video' ? (
                                                                            <video src={item.media_url} className="w-full h-full object-cover" muted />
                                                                        ) : (
                                                                            <img src={item.media_url} alt={item.title} className="w-full h-full object-cover" />
                                                                        )}
                                                                    </div>
                                                                    <div className="flex-1 min-w-0">
                                                                        <p className="font-semibold text-gray-900 text-sm truncate">{item.title || 'Untitled'}</p>
                                                                        <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                                                                            <Badge variant="outline" className={`text-[10px] h-5 px-1.5 gap-1 ${item.media_type === 'widget' ? 'border-yellow-400 text-yellow-600 bg-yellow-50' : ''}`}>
                                                                                {item.media_type === 'widget' ? <Zap className="h-2.5 w-2.5" /> : item.media_type === 'video' ? <Film className="h-2.5 w-2.5" /> : <ImageIcon className="h-2.5 w-2.5" />}
                                                                                {item.media_type === 'widget' ? (WIDGET_TYPE_META[item.widget_type]?.label || item.widget_type) : item.media_type}
                                                                            </Badge>
                                                                            <Badge variant="outline" className="text-[10px] h-5 px-1.5">
                                                                                {item.transition || 'fade'}
                                                                            </Badge>
                                                                            <LowResBadge item={item} screen={liveSelectedScreen} />
                                                                            {item.layout_template?.name && (
                                                                                <Badge className="text-[10px] h-5 px-1.5 bg-orange-100 text-orange-700 border-orange-200 gap-1">
                                                                                    <Layout className="h-2.5 w-2.5" />
                                                                                    {item.layout_template.name}
                                                                                </Badge>
                                                                            )}
                                                                            {item.schedule?.enabled && (
                                                                                <Badge className="text-[10px] h-5 px-1.5 bg-violet-100 text-violet-700 border-violet-200 gap-1">
                                                                                    <Clock className="h-2.5 w-2.5" />
                                                                                    {item.schedule.recurring?.enabled
                                                                                        ? (() => {
                                                                                            const days = item.schedule.recurring.days_of_week || [];
                                                                                            const names = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
                                                                                            if (days.length === 7) return 'Every day';
                                                                                            if (JSON.stringify(days) === JSON.stringify([1,2,3,4,5])) return 'Weekdays';
                                                                                            if (JSON.stringify(days) === JSON.stringify([0,6])) return 'Weekends';
                                                                                            if (days.length === 1) return `Every ${names[days[0]]}`;
                                                                                            return days.map(d => names[d]).join(', ');
                                                                                        })()
                                                                                        : 'Scheduled'
                                                                                    }
                                                                                </Badge>
                                                                            )}
                                                                            {screenMediaZones.length > 1 && (
                                                                                <select
                                                                                    value={item.zone_id || ''}
                                                                                    onChange={(e) => updateContentMutation.mutate({ id: item.id, data: { zone_id: e.target.value || null } })}
                                                                                    onClick={(e) => e.stopPropagation()}
                                                                                    aria-label="Layout zone"
                                                                                    className="text-[10px] h-5 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 px-1"
                                                                                >
                                                                                    <option value="">Any zone</option>
                                                                                    {screenMediaZones.map(z => (
                                                                                        <option key={z.id} value={z.id}>{z.label || z.id}</option>
                                                                                    ))}
                                                                                </select>
                                                                            )}
                                                                            </div>
                                                                    </div>
                                                                    <div className="flex flex-col gap-1.5 flex-shrink-0 items-end">
                                                                        {/* Row 1: duration/loops + transition + active toggle */}
                                                                        <div className="flex items-center gap-1 md:gap-2">
                                                                            {item.media_type !== 'video' ? (
                                                                                <div className="flex items-center gap-1">
                                                                                    <CommitNumberInput
                                                                                        value={item.duration || 10}
                                                                                        onCommit={(v) => updateContentMutation.mutate({ id: item.id, data: { duration: v } })}
                                                                                        min={1}
                                                                                        max={3600}
                                                                                        aria-label="Seconds on screen"
                                                                                        className="w-14 h-7 text-xs text-center p-1"
                                                                                    />
                                                                                    <span className="text-xs text-gray-400">s</span>
                                                                                </div>
                                                                            ) : (
                                                                                <div className="flex items-center gap-1">
                                                                                    <CommitNumberInput
                                                                                        value={item.video_loop_count || 1}
                                                                                        onCommit={(v) => updateContentMutation.mutate({ id: item.id, data: { video_loop_count: v } })}
                                                                                        min={1}
                                                                                        max={50}
                                                                                        aria-label="Times to play"
                                                                                        className="w-14 h-7 text-xs text-center p-1"
                                                                                    />
                                                                                    <span className="text-xs text-gray-400">×</span>
                                                                                </div>
                                                                            )}
                                                                            <Select
                                                                                value={item.transition || 'fade'}
                                                                                onValueChange={(val) => updateContentMutation.mutate({ id: item.id, data: { transition: val } })}
                                                                            >
                                                                                <SelectTrigger className="h-7 w-20 text-xs">
                                                                                    <SelectValue />
                                                                                </SelectTrigger>
                                                                                <SelectContent>
                                                                                    <SelectItem value="fade">Fade</SelectItem>
                                                                                    <SelectItem value="slide">Slide</SelectItem>
                                                                                    <SelectItem value="zoom">Zoom</SelectItem>
                                                                                    <SelectItem value="none">None</SelectItem>
                                                                                </SelectContent>
                                                                            </Select>
                                                                            <Switch
                                                                               checked={item.is_active ?? true}
                                                                               onCheckedChange={(v) => updateContentMutation.mutate({ id: item.id, data: { is_active: v } })}
                                                                            />
                                                                        </div>
                                                                        {/* Row 2: action buttons */}
                                                                        <div className="flex items-center gap-0.5">
                                                                            {item.ad_overlay && (
                                                                                <Button size="sm" variant="ghost" onClick={() => (isPriceOffer(item) ? setEditingOffer(item) : setEditingAd(item))} className="h-8 w-8 p-0 text-gray-400 hover:text-orange-600" title={isPriceOffer(item) ? 'Edit prices and offer' : 'Edit ad text'}>
                                                                                    <Type className="h-3.5 w-3.5" />
                                                                                </Button>
                                                                            )}
                                                                            {item.media_type === 'image' && !isPriceOffer(item) && (
                                                                                <Button size="sm" variant="ghost" onClick={() => setEditingPhoto({ id: item.id, media_url: item.media_url })} className="h-8 w-8 p-0 text-gray-400 hover:text-blue-600" title="Edit photo">
                                                                                    <Edit className="h-3.5 w-3.5" />
                                                                                </Button>
                                                                            )}
                                                                            <Button size="sm" variant="ghost" onClick={() => { setSchedulingContent(item); setShowScheduler(true); }} className={`h-8 w-8 p-0 hover:text-violet-600 ${item.schedule?.enabled ? 'text-violet-500' : 'text-gray-400'}`} title="Schedule">
                                                                                <Clock className="h-3.5 w-3.5" />
                                                                            </Button>
                                                                            <Button size="sm" variant="ghost" onClick={() => setTemplatePickerItem(item)} className={`h-8 w-8 p-0 hover:text-orange-600 ${item.layout_template ? 'text-orange-500' : 'text-gray-400'}`} title="Set layout template">
                                                                                <Layout className="h-3.5 w-3.5" />
                                                                            </Button>
                                                                            <Button size="sm" variant="ghost" onClick={() => setConfirmItem(item)} className="h-8 w-8 p-0 text-gray-400 hover:text-red-600" title="Remove from playlist">
                                                                                <Trash2 className="h-3.5 w-3.5" />
                                                                            </Button>
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        )}
                                                    </Draggable>
                                                ))}
                                                {provided.placeholder}
                                            </div>
                                        )}
                                    </Droppable>
                                </DragDropContext>
                            )}
                        </div>
                    </>
                )}
            </div>

            {/* Right: Media picker */}
            <div className={`${mobileView === 'library' ? 'flex' : 'hidden'} md:flex w-full md:w-72 bg-white border-l border-gray-200 flex-col flex-shrink-0`}>
                <div className="px-4 py-3 border-b border-gray-100">
                    <h3 className="font-bold text-gray-900 text-sm">Media Library</h3>
                    <p className="text-xs text-gray-400 mt-0.5">
                        {selectedScreen ? `Tap + to add to "${selectedScreen.screen_name}"` : 'Select a screen first, then tap + to add'}
                    </p>
                </div>
                <div className="flex-1 overflow-y-auto p-3 pb-20 md:pb-3">
                    {mediaFiles.length === 0 ? (
                        <div className="text-center py-10">
                            <ImageIcon className="h-10 w-10 text-gray-200 mx-auto mb-3" />
                            <p className="text-sm text-gray-500 font-medium">No media yet</p>
                            <p className="text-xs text-gray-400 mt-1">Go to Media Library to upload files</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-2">
                            {mediaFiles.map(file => (
                                <div key={file.id} className="relative aspect-video bg-gray-100 rounded-xl overflow-hidden group">
                                    {file.file_type?.startsWith('video/') ? (
                                        <video src={file.file_url} className="w-full h-full object-cover" muted />
                                    ) : (
                                        <img src={file.file_url} alt={file.file_name} className="w-full h-full object-cover" />
                                    )}
                                    {/* Video badge */}
                                    {file.file_type?.startsWith('video/') && (
                                        <div className="absolute top-1.5 left-1.5 bg-black/60 rounded px-1 py-0.5">
                                            <Film className="h-2.5 w-2.5 text-white" />
                                        </div>
                                    )}
                                    {/* Add button — always visible */}
                                    <button
                                        onClick={() => handleAddFromLibrary(file)}
                                        className="absolute bottom-1.5 right-1.5 bg-orange-500 hover:bg-orange-600 active:bg-orange-700 text-white rounded-full p-1.5 shadow-lg"
                                        title={`Add "${file.file_name}" to playlist`}
                                    >
                                        <Plus className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Add Screen Dialog */}
            {selectedScreen && (
                <ScreenPairingDialog
                    screen={selectedScreen}
                    open={showPairing}
                    onOpenChange={setShowPairing}
                />
            )}

            <Dialog open={showAddScreen} onOpenChange={setShowAddScreen}>
                <DialogContent className="max-w-sm">
                    <DialogHeader>
                        <DialogTitle>Add New Screen</DialogTitle>
                        <DialogDescription>Enter a unique name for this screen.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        <Input
                            value={newScreenName}
                            onChange={(e) => setNewScreenName(e.target.value)}
                            placeholder="e.g., Main Entrance, Counter, Drive-Thru"
                            onKeyDown={(e) => e.key === 'Enter' && handleAddScreen()}
                            autoFocus
                        />
                        <div className="flex gap-2">
                            <Button onClick={handleAddScreen} className="flex-1 bg-orange-500 hover:bg-orange-600" disabled={!newScreenName.trim() || createScreenMutation.isPending}>
                                Add Screen
                            </Button>
                            <Button variant="outline" onClick={() => setShowAddScreen(false)}>Cancel</Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Add Media Dialog */}
            <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle>Add Media to "{selectedScreen?.screen_name}"</DialogTitle>
                        <DialogDescription>Upload an image or video to add to this screen's playlist.</DialogDescription>
                    </DialogHeader>
                    <AddMediaForm
                        restaurantId={restaurantId}
                        screenName={selectedScreen?.screen_name}
                        displayOrder={newItemOrder}
                        onSuccess={() => {
                            queryClient.invalidateQueries({ queryKey: ['promotional-content', restaurantId] });
                            queryClient.invalidateQueries({ queryKey: ['media-files', restaurantId] });
                            setShowAddDialog(false);
                        }}
                        onCancel={() => setShowAddDialog(false)}
                    />
                </DialogContent>
            </Dialog>

            {/* Scheduler */}
            <ContentScheduler
                open={showScheduler}
                onClose={() => { setShowScheduler(false); setSchedulingContent(null); }}
                content={schedulingContent}
                onSave={async ({ schedule, priority }) => {
                    if (!schedulingContent) return;
                    await updateContentMutation.mutateAsync({ id: schedulingContent.id, data: { schedule, priority } });
                    toast.success('Schedule saved');
                    setShowScheduler(false);
                    setSchedulingContent(null);
                }}
            />

            {/* Photo editor */}
            <InlinePhotoEditor
                open={!!editingPhoto}
                imageUrl={editingPhoto?.media_url}
                onClose={() => setEditingPhoto(null)}
                onSave={async (newUrl) => {
                    if (editingPhoto?.id) {
                        await updateContentMutation.mutateAsync({ id: editingPhoto.id, data: { media_url: newUrl } });
                    }
                    setEditingPhoto(null);
                    toast.success('Photo updated');
                }}
            />

            {/* Widget Picker Dialog */}
            <Dialog open={showWidgetPicker} onOpenChange={setShowWidgetPicker}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <Zap className="h-5 w-5 text-yellow-500" />
                            Add Widget to "{selectedScreen?.screen_name}"
                        </DialogTitle>
                        <DialogDescription>Select a widget configuration to insert into this screen's playlist.</DialogDescription>
                    </DialogHeader>
                    {widgetConfigs.length === 0 ? (
                        <div className="text-center py-10">
                            <Zap className="h-12 w-12 text-gray-200 mx-auto mb-3" />
                            <p className="text-gray-700 font-semibold">No widgets configured yet</p>
                            <p className="text-gray-400 text-sm mt-1">Go to <strong>Live Widgets</strong> in the sidebar to create widget configurations first, then come back here to add them to your playlist.</p>
                        </div>
                    ) : (
                        <div className="space-y-2">
                            <p className="text-sm text-gray-500 mb-3">Select a widget to insert into the playlist. It will display for the configured duration before advancing to the next item.</p>
                            {widgetConfigs.map(cfg => {
                                const meta = WIDGET_TYPE_META[cfg.widget_type] || {};
                                const Icon = meta.icon || Zap;
                                return (
                                    <button
                                        key={cfg.id}
                                        onClick={() => handleAddWidget(cfg)}
                                        className="w-full flex items-center gap-4 p-4 rounded-xl border border-gray-200 hover:border-orange-400 hover:bg-orange-50 transition-all text-left group"
                                    >
                                        <div className={`w-10 h-10 rounded-xl bg-gray-100 group-hover:bg-orange-100 flex items-center justify-center flex-shrink-0`}>
                                            <Icon className={`h-5 w-5 ${meta.color || 'text-gray-500'}`} />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <p className="font-semibold text-gray-900 text-sm">{cfg.name}</p>
                                            <p className="text-xs text-gray-500">{meta.label || cfg.widget_type} widget · displays for 30s</p>
                                        </div>
                                        <Plus className="h-4 w-4 text-gray-400 group-hover:text-orange-500 flex-shrink-0" />
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </DialogContent>
            </Dialog>

            <AdTextEditor
                item={editingAd}
                restaurantId={restaurantId}
                open={!!editingAd}
                onClose={() => setEditingAd(null)}
                onSaved={() => queryClient.invalidateQueries({ queryKey: ['promotional-content', restaurantId] })}
            />

            <Dialog open={!!editingOffer} onOpenChange={(o) => { if (!o) setEditingOffer(null); }}>
                <DialogContent className="max-w-6xl max-h-[92vh] overflow-y-auto bg-gray-50">
                    <DialogHeader>
                        <DialogTitle>Edit offer</DialogTitle>
                        <DialogDescription>Change prices, products, pictures or the look. Every screen showing this offer is updated.</DialogDescription>
                    </DialogHeader>
                    {editingOffer && (
                        <ShopOfferCreator
                            key={editingOffer.id}
                            restaurantId={restaurantId}
                            editItem={editingOffer}
                            onSaved={() => setEditingOffer(null)}
                            onCancel={() => setEditingOffer(null)}
                        />
                    )}
                </DialogContent>
            </Dialog>

            <ConfirmDelete
                open={!!confirmItem}
                onOpenChange={(o) => { if (!o) setConfirmItem(null); }}
                title={`Remove "${confirmItem?.title || 'this item'}" from ${selectedScreen?.screen_name || 'this screen'}?`}
                description={<p>It comes off the screen within a minute. The file stays in your media library, so you can add it back any time.</p>}
                confirmLabel="Remove"
                onConfirm={() => { if (confirmItem) deleteContentMutation.mutate(confirmItem.id); setConfirmItem(null); }}
            />

            {/* Per-item Template Picker */}
            <Dialog open={!!templatePickerItem} onOpenChange={(open) => { if (!open) setTemplatePickerItem(null); }}>
                <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <Layout className="h-5 w-5 text-orange-500" />
                            Layout for "{templatePickerItem?.title || 'this item'}"
                        </DialogTitle>
                        <DialogDescription>Choose a layout template to apply while this item plays.</DialogDescription>
                    </DialogHeader>
                    <p className="text-sm text-gray-500 -mt-2">
                        Choose a layout template that will be active <strong>only while this item plays</strong>. Falls back to the screen's default when finished.
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-2">
                        {/* No template option */}
                        <button
                            onClick={async () => {
                                await updateContentMutation.mutateAsync({ id: templatePickerItem.id, data: { layout_template: null } });
                                toast.success('Template removed — will use screen default');
                                setTemplatePickerItem(null);
                            }}
                            className={`rounded-xl border-2 p-3 text-left transition-all hover:border-gray-400 ${!templatePickerItem?.layout_template ? 'border-gray-900 bg-gray-50' : 'border-gray-200'}`}
                        >
                            <div className="bg-gray-800 rounded-lg h-16 flex items-center justify-center mb-2">
                                <span className="text-gray-400 text-xs">Default</span>
                            </div>
                            <p className="text-xs font-semibold text-gray-700">Use Screen Default</p>
                            <p className="text-[10px] text-gray-400 mt-0.5">No override</p>
                        </button>

                        {LAYOUT_TEMPLATES.map(tpl => {
                            const isActive = templatePickerItem?.layout_template?.name === tpl.name;
                            return (
                                <button
                                    key={tpl.id}
                                    onClick={async () => {
                                        await updateContentMutation.mutateAsync({
                                            id: templatePickerItem.id,
                                            data: { layout_template: { name: tpl.name, zones: tpl.zones } }
                                        });
                                        toast.success(`Template "${tpl.name}" set for this item`);
                                        setTemplatePickerItem(null);
                                    }}
                                    className={`rounded-xl border-2 p-3 text-left transition-all hover:border-orange-400 ${isActive ? 'border-orange-500 bg-orange-50' : 'border-gray-200'}`}
                                >
                                    <TemplatePreview template={tpl} size="sm" />
                                    <p className="text-xs font-semibold text-gray-700 mt-2 truncate">{tpl.name}</p>
                                    <p className="text-[10px] text-gray-400 mt-0.5">{tpl.category}</p>
                                </button>
                            );
                        })}
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}

function AddMediaForm({ restaurantId, screenName, displayOrder, onSuccess, onCancel }) {
    const [title, setTitle] = useState('');
    const [mediaUrl, setMediaUrl] = useState('');
    const [mediaType, setMediaType] = useState('image');
    const [duration, setDuration] = useState(10);
    const [uploading, setUploading] = useState(false);

    const handleFileUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const problem = checkMediaFile(file);
        if (problem) {
            toast.error(problem, { duration: 8000 });
            e.target.value = '';
            return;
        }
        setUploading(true);
        try {
            const { file_url } = await base44.integrations.Core.UploadFile({ file });
            const type = mediaTypeForFile(file);
            await createRecord('MediaFile', {
                restaurant_id: restaurantId,
                file_url,
                file_name: file.name,
                file_type: file.type,
                file_size: file.size
            });
            setMediaUrl(file_url);
            setMediaType(type);
            if (!title) setTitle(file.name.replace(/\.[^/.]+$/, ''));
            toast.success('File uploaded');
        } catch {
            toast.error('Upload failed');
        } finally {
            setUploading(false);
            e.target.value = '';
        }
    };

    const handleSubmit = async () => {
        if (!mediaUrl || !screenName) return;
        await createRecord('PromotionalContent', {
            restaurant_id: restaurantId,
            title: title || 'Untitled',
            screen_name: screenName,
            media_url: mediaUrl,
            media_type: mediaType,
            duration,
            video_loop_count: 1,
            transition: 'fade',
            display_order: displayOrder,
            is_active: true
        });
        onSuccess();
    };

    return (
        <div className="space-y-4">
            <label className={`flex flex-col items-center justify-center w-full h-40 border-2 border-dashed rounded-2xl cursor-pointer transition-colors ${uploading ? 'border-orange-300 bg-orange-50' : mediaUrl ? 'border-green-400 bg-green-50' : 'border-gray-300 hover:border-orange-400 hover:bg-orange-50'}`}>
                {mediaUrl ? (
                    <div className="w-full h-full p-2 flex items-center justify-center">
                        {mediaType === 'video' ? (
                            <video src={mediaUrl} className="max-h-full max-w-full rounded-lg object-contain" muted />
                        ) : (
                            <img src={mediaUrl} className="max-h-full max-w-full rounded-lg object-contain" alt="Preview" />
                        )}
                    </div>
                ) : (
                    <div className="text-center">
                        {uploading ? (
                            <>
                                <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                                <p className="text-sm text-orange-500 font-medium">Uploading...</p>
                            </>
                        ) : (
                            <>
                                <ImageIcon className="h-10 w-10 text-gray-300 mx-auto mb-2" />
                                <p className="text-sm text-gray-500 font-medium">Click to upload</p>
                                <p className="text-xs text-gray-400 mt-0.5">JPG, PNG, WebP, GIF or MP4</p>
                            </>
                        )}
                    </div>
                )}
                <input type="file" accept={MEDIA_ACCEPT} onChange={handleFileUpload} className="hidden" />
            </label>
            <div>
                <label className="text-sm font-semibold text-gray-700 block mb-1.5">Title</label>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g., Summer Special Offer" />
            </div>
            {mediaType !== 'video' && (
                <div>
                    <label className="text-sm font-semibold text-gray-700 block mb-1.5">Duration (seconds)</label>
                    <CommitNumberInput value={duration} onCommit={setDuration} min={1} max={3600} />
                </div>
            )}
            <div className="flex gap-2 pt-1">
                <Button onClick={handleSubmit} disabled={!mediaUrl || uploading} className="flex-1 bg-orange-500 hover:bg-orange-600">
                    Add to Playlist
                </Button>
                <Button variant="outline" onClick={onCancel}>Cancel</Button>
            </div>
        </div>
    );
}