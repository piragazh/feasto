import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Monitor, Power, RefreshCw, Wifi, WifiOff, Send, CheckCircle, AlertCircle, RotateCw, Grid3x3, Tag, Filter } from 'lucide-react';
import { toast } from 'sonner';
import moment from 'moment';
import { getScreenHealth, functionErrorMessage } from './screenHealth';
import TakeoverControl from './TakeoverControl';
import ScreenRemoteView from './ScreenRemoteView';
import { screenDrawing, resolutionLabel } from './screenResolution';
import { updateRecord } from '@/lib/restaurantData';

export default function ScreenControl({ restaurantId }) {
    const queryClient = useQueryClient();
    const [selectedScreens, setSelectedScreens] = useState([]);
    const [filterGroup, setFilterGroup] = useState('all');
    const [filterStatus, setFilterStatus] = useState('all');
    const [screenshotRequested, setScreenshotRequested] = useState({});

    const { data: screens = [], refetch } = useQuery({
        queryKey: ['screens-control', restaurantId],
        queryFn: () => base44.entities.Screen.filter({ restaurant_id: restaurantId }),
        enabled: !!restaurantId,
        refetchInterval: 10000, // Refresh every 10 seconds
    });

    const updateScreenMutation = useMutation({
        mutationFn: ({ id, data }) => updateRecord('Screen', id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['screens-control', restaurantId] });
        },
    });

    // Shared health rules (screenHealth.js); 'warning' is shown as "idle" here
    const getScreenStatus = (screen) => {
        if (!screen.last_heartbeat) return 'unknown';
        const h = getScreenHealth(screen);
        return h === 'warning' ? 'idle' : h;
    };

    const getStatusColor = (status) => {
        switch (status) {
            case 'online': return 'bg-green-500';
            case 'idle': return 'bg-yellow-500';
            case 'offline': return 'bg-gray-400';
            default: return 'bg-gray-300';
        }
    };

    const getStatusBadge = (status) => {
        const colors = {
            online: 'bg-green-100 text-green-700 border-green-200',
            idle: 'bg-yellow-100 text-yellow-700 border-yellow-200',
            offline: 'bg-gray-100 text-gray-700 border-gray-200',
            unknown: 'bg-gray-100 text-gray-500 border-gray-200'
        };
        const icons = {
            online: <Wifi className="h-3 w-3 mr-1" />,
            idle: <Wifi className="h-3 w-3 mr-1" />,
            offline: <WifiOff className="h-3 w-3 mr-1" />,
            unknown: <AlertCircle className="h-3 w-3 mr-1" />
        };
        return (
            <Badge className={colors[status]}>
                {icons[status]}
                {status.charAt(0).toUpperCase() + status.slice(1)}
            </Badge>
        );
    };

    // Commands are queued + logged server-side (permission-checked). Paired devices
    // receive them on their next check-in; legacy URL screens via pending_command.
    const queueCommand = async (screenIds, command) => {
        const res = await base44.functions.invoke('screenDevice', {
            action: 'send_command', screen_ids: screenIds, command
        });
        const data = res?.data ?? res;
        queryClient.invalidateQueries({ queryKey: ['screens-control', restaurantId] });
        return data;
    };

    const sendCommand = async (screenId, command) => {
        try {
            const data = await queueCommand([screenId], command);
            if (!data?.ok) throw new Error('Command was not accepted');
            toast.success(`${command} command sent — the screen picks it up within 5 minutes`);
        } catch (error) {
            toast.error(functionErrorMessage(error, 'Failed to send command'));
        }
    };

    const sendBulkCommand = async (command) => {
        if (selectedScreens.length === 0) {
            toast.error('No screens selected');
            return;
        }

        try {
            const data = await queueCommand(selectedScreens, command);
            const sent = (data?.results || []).filter(r => r.ok).length;
            if (!sent) throw new Error('No commands were accepted');
            toast.success(`${command} command sent to ${sent} screen(s) — picked up within 5 minutes`);
            setSelectedScreens([]);
        } catch (error) {
            toast.error(functionErrorMessage(error, 'Failed to send bulk command'));
        }
    };

    // Remote screenshot: the paired screen captures itself on its next check-in (within ~5 min)
    const requestScreenshot = async (screenId) => {
        try {
            const data = await queueCommand([screenId], 'screenshot');
            if (data?.results?.[0]?.reason === 'not_paired') throw new Error('Pair this screen first');
            if (!data?.ok) throw new Error('Request was not accepted');
            setScreenshotRequested(r => ({ ...r, [screenId]: Date.now() }));
            setTimeout(() => setScreenshotRequested(r => { const n = { ...r }; delete n[screenId]; return n; }), 6 * 60000);
            toast.success('Screenshot requested — it appears here within 5 minutes');
        } catch (error) {
            toast.error(functionErrorMessage(error, 'Could not request screenshot'));
        }
    };

    const pushContentUpdate = async (screenId) => {
        await sendCommand(screenId, 'refresh_content');
    };

    const rebootScreen = async (screenId) => {
        const confirm = window.confirm('Are you sure you want to reboot this screen?');
        if (!confirm) return;
        await sendCommand(screenId, 'reboot');
    };

    const toggleScreenSelection = (screenId) => {
        setSelectedScreens(prev =>
            prev.includes(screenId)
                ? prev.filter(id => id !== screenId)
                : [...prev, screenId]
        );
    };

    const selectAll = () => {
        setSelectedScreens(screens.map(s => s.id));
    };

    const deselectAll = () => {
        setSelectedScreens([]);
    };

    // Get all unique groups across all screens
    const allGroups = [...new Set(screens.flatMap(s => s.groups || []))];

    // Apply filters
    const filteredScreens = screens.filter(screen => {
        // Group filter
        if (filterGroup !== 'all') {
            if (!screen.groups || !screen.groups.includes(filterGroup)) {
                return false;
            }
        }

        // Status filter
        if (filterStatus !== 'all') {
            const status = getScreenStatus(screen);
            if (status !== filterStatus) {
                return false;
            }
        }

        return true;
    });

    const selectAllFiltered = () => {
        setSelectedScreens(filteredScreens.map(s => s.id));
    };

    const selectByGroup = (groupName) => {
        const groupScreens = screens.filter(s => s.groups && s.groups.includes(groupName));
        setSelectedScreens(groupScreens.map(s => s.id));
    };

    return (
        <Card>
            <CardHeader>
                <div className="flex items-center justify-between">
                    <div>
                        <CardTitle className="flex items-center gap-2">
                            <Monitor className="h-5 w-5" />
                            Screen Control Center
                        </CardTitle>
                        <p className="text-sm text-gray-500 mt-1">
                            Monitor and control screens remotely
                        </p>
                    </div>
                    <Button onClick={refetch} variant="outline" size="sm">
                        <RefreshCw className="h-4 w-4 mr-2" />
                        Refresh
                    </Button>
                </div>
            </CardHeader>
            <CardContent className="space-y-4">
                <TakeoverControl
                    restaurantId={restaurantId}
                    screens={screens}
                    selectedScreenIds={selectedScreens}
                    onChanged={refetch}
                />
                <div className="flex flex-wrap items-center gap-3 p-3 bg-gray-50 rounded-lg border">
                    <div className="flex items-center gap-2">
                        <Filter className="h-4 w-4 text-gray-500" />
                        <span className="text-sm font-medium text-gray-700">Filters:</span>
                    </div>
                    
                    <div className="flex items-center gap-2">
                        <Label className="text-xs text-gray-600">Group:</Label>
                        <Select value={filterGroup} onValueChange={setFilterGroup}>
                            <SelectTrigger className="h-8 w-40">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Groups</SelectItem>
                                {allGroups.map(group => (
                                    <SelectItem key={group} value={group}>
                                        <div className="flex items-center gap-2">
                                            <Tag className="h-3 w-3" />
                                            {group}
                                        </div>
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="flex items-center gap-2">
                        <Label className="text-xs text-gray-600">Status:</Label>
                        <Select value={filterStatus} onValueChange={setFilterStatus}>
                            <SelectTrigger className="h-8 w-32">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="all">All Status</SelectItem>
                                <SelectItem value="online">Online</SelectItem>
                                <SelectItem value="idle">Idle</SelectItem>
                                <SelectItem value="offline">Offline</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="ml-auto text-xs text-gray-500">
                        Showing {filteredScreens.length} of {screens.length} screens
                    </div>
                </div>

                {allGroups.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm text-gray-600">Quick select:</span>
                        {allGroups.map(group => {
                            const groupScreens = screens.filter(s => s.groups && s.groups.includes(group));
                            return (
                                <Button
                                    key={group}
                                    size="sm"
                                    variant="outline"
                                    onClick={() => selectByGroup(group)}
                                    className="h-7 text-xs"
                                >
                                    <Tag className="h-3 w-3 mr-1" />
                                    {group} ({groupScreens.length})
                                </Button>
                            );
                        })}
                    </div>
                )}

                {selectedScreens.length > 0 && (
                    <Card className="bg-blue-50 border-blue-200">
                        <CardContent className="p-4">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <CheckCircle className="h-5 w-5 text-blue-600" />
                                    <span className="font-medium text-blue-900">
                                        {selectedScreens.length} screen(s) selected
                                    </span>
                                </div>
                                <div className="flex gap-2">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => sendBulkCommand('refresh_content')}
                                    >
                                        <Send className="h-3 w-3 mr-1" />
                                        Push Update
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => sendBulkCommand('reboot')}
                                    >
                                        <Power className="h-3 w-3 mr-1" />
                                        Reboot All
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={deselectAll}
                                    >
                                        Clear
                                    </Button>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                )}

                {screens.length === 0 ? (
                    <div className="text-center py-8 text-gray-500">
                        <Monitor className="h-12 w-12 mx-auto mb-3 opacity-50" />
                        <p>No screens available</p>
                    </div>
                ) : filteredScreens.length === 0 ? (
                    <div className="text-center py-8 text-gray-500">
                        <Filter className="h-12 w-12 mx-auto mb-3 opacity-50" />
                        <p>No screens match the selected filters</p>
                        <Button 
                            variant="link" 
                            size="sm" 
                            onClick={() => {
                                setFilterGroup('all');
                                setFilterStatus('all');
                            }}
                            className="mt-2"
                        >
                            Clear Filters
                        </Button>
                    </div>
                ) : (
                    <>
                        <div className="flex justify-end gap-2 text-xs">
                            <Button variant="ghost" size="sm" onClick={selectAllFiltered}>
                                Select All Filtered ({filteredScreens.length})
                            </Button>
                        </div>

                        <div className="space-y-3">
                            {filteredScreens.map(screen => {
                                const status = getScreenStatus(screen);
                                const isSelected = selectedScreens.includes(screen.id);

                                return (
                                    <Card
                                        key={screen.id}
                                        className={`transition-all ${isSelected ? 'border-blue-500 border-2 bg-blue-50' : ''}`}
                                    >
                                        <CardContent className="p-4">
                                            <div className="flex items-start gap-4">
                                                <div className="pt-1">
                                                    <Switch
                                                        checked={isSelected}
                                                        onCheckedChange={() => toggleScreenSelection(screen.id)}
                                                    />
                                                </div>

                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center justify-between mb-2">
                                                        <div className="flex items-center gap-2">
                                                            <h3 className="font-semibold truncate">
                                                                {screen.screen_name}
                                                            </h3>
                                                            {getStatusBadge(status)}
                                                        </div>
                                                        <div className="flex gap-1">
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => pushContentUpdate(screen.id)}
                                                                disabled={status === 'offline'}
                                                            >
                                                                <Send className="h-3 w-3 mr-1" />
                                                                Push Update
                                                            </Button>
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => rebootScreen(screen.id)}
                                                                disabled={status === 'offline'}
                                                            >
                                                                <Power className="h-3 w-3" />
                                                            </Button>
                                                        </div>
                                                    </div>

                                                    <div className="flex items-center gap-4 text-xs text-gray-600">
                                                        <div className="flex items-center gap-1">
                                                            <div className={`h-2 w-2 rounded-full ${getStatusColor(status)}`} />
                                                            <span>
                                                                {screen.last_heartbeat 
                                                                    ? `Last seen ${moment(screen.last_heartbeat).fromNow()}`
                                                                    : 'Never connected'}
                                                            </span>
                                                        </div>
                                                        {screen.screen_info && (
                                                            <>
                                                                {screen.screen_info.browser && (
                                                                    <span>• {screen.screen_info.browser}</span>
                                                                )}
                                                                {screenDrawing(screen) ? (
                                                                    <span title={`Browser size ${screen.screen_info.resolution || '?'} × pixel ratio ${screen.screen_info.pixel_ratio || 1}`}>
                                                                        • Drawing at {screenDrawing(screen).w}×{screenDrawing(screen).h} ({resolutionLabel(screenDrawing(screen))})
                                                                    </span>
                                                                ) : screen.screen_info.resolution && (
                                                                    <span title="This screen hasn't reported its pixel ratio yet — it will after the next update">
                                                                        • {screen.screen_info.resolution} (browser size)
                                                                    </span>
                                                                )}
                                                            </>
                                                        )}
                                                    </div>

                                                    <ScreenRemoteView
                                                        screen={screen}
                                                        offline={status === 'offline'}
                                                        requesting={!!screenshotRequested[screen.id] && (!screen.last_screenshot_at || new Date(screen.last_screenshot_at).getTime() < screenshotRequested[screen.id])}
                                                        onScreenshot={() => requestScreenshot(screen.id)}
                                                    />

                                                    <div className="flex items-center gap-2 mt-2 flex-wrap">
                                                        <div className="flex items-center gap-1">
                                                            <RotateCw className="h-3 w-3 text-gray-500" />
                                                            <Select
                                                                value={screen.orientation || 'landscape'}
                                                                onValueChange={(val) => updateScreenMutation.mutate({ id: screen.id, data: { orientation: val } })}
                                                            >
                                                                <SelectTrigger className="h-7 w-32 text-xs">
                                                                    <SelectValue />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    <SelectItem value="landscape">Landscape</SelectItem>
                                                                    <SelectItem value="portrait">Portrait</SelectItem>
                                                                    <SelectItem value="portrait_flipped">Portrait (Flipped)</SelectItem>
                                                                    <SelectItem value="landscape_flipped">Landscape (Flipped)</SelectItem>
                                                                </SelectContent>
                                                            </Select>
                                                        </div>
                                                        {screen.media_wall_config?.enabled && (
                                                            <Badge variant="outline" className="text-xs bg-indigo-50 text-indigo-700 border-indigo-200">
                                                                <Grid3x3 className="h-3 w-3 mr-1" />
                                                                Wall {screen.media_wall_config.position?.row},{screen.media_wall_config.position?.col}
                                                            </Badge>
                                                        )}
                                                        {screen.groups && screen.groups.map(group => (
                                                            <Badge key={group} variant="outline" className="text-xs bg-emerald-50 text-emerald-700 border-emerald-200">
                                                                <Tag className="h-3 w-3 mr-1" />
                                                                {group}
                                                            </Badge>
                                                        ))}
                                                    </div>

                                                    {screen.pending_command && (
                                                        <div className="mt-2 bg-amber-50 border border-amber-200 rounded px-2 py-1 text-xs text-amber-700">
                                                            Pending command: <strong>{screen.pending_command}</strong>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </CardContent>
                                    </Card>
                                );
                            })}
                        </div>
                    </>
                )}
            </CardContent>
        </Card>
    );
}