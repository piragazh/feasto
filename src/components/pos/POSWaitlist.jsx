import React, { useState, useEffect } from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Trash2, Clock, Users, Check, ListOrdered, Minus, Plus, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { usePosV2 } from '@/lib/PosDesignContext';
import { PosScreenHeader, PosCard, PosButton, PosBadge, PosEmpty, PosSectionLabel } from './POSUIKit';

export default function POSWaitlist({ posTheme = 'dark', restaurantId = null }) {
    // Scoped per restaurant: a single global 'pos_waitlist' key showed one
    // site's waiting customers on another site's till when an operator runs
    // more than one restaurant from the same device.
    const waitlistKey = `pos_waitlist:${restaurantId || 'unknown'}`;
    const isDark = posTheme === 'dark';
    const v2 = usePosV2();
    const t = {
        panel:      isDark ? 'bg-[#151720] border-gray-700'   : 'bg-white border-gray-200',
        card:       isDark ? 'bg-[#1a1d27] border-white/[0.06] hover:border-yellow-500/50' : 'bg-white border-gray-200 hover:border-yellow-400',
        cardSeated: isDark ? 'bg-green-900/30 border-green-700/50'                         : 'bg-green-50 border-green-200',
        text:       isDark ? 'text-white'                      : 'text-gray-900',
        textMuted:  isDark ? 'text-gray-400'                   : 'text-gray-500',
        textSeated: isDark ? 'text-green-200'                  : 'text-green-700',
        label:      isDark ? 'text-gray-400'                   : 'text-gray-600',
        input:      isDark ? 'bg-[#0f1117] border-white/[0.08] text-white'                 : 'bg-gray-50 border-gray-200 text-gray-900',
        summary:    isDark ? 'bg-white/[0.04]'                 : 'bg-gray-50',
        emptyText:  isDark ? 'text-gray-400'                   : 'text-gray-400',
    };
    const [waitlist, setWaitlist] = useState(() => {
        try { return JSON.parse(localStorage.getItem(waitlistKey) || '[]'); } catch { return []; }
    });

    // Persist waitlist to localStorage so it survives reloads
    useEffect(() => {
        try { localStorage.setItem(waitlistKey, JSON.stringify(waitlist)); } catch { /* quota */ }
    }, [waitlist]);
    const [guestName, setGuestName] = useState('');
    const [partySize, setPartySize] = useState('2');

    const addToWaitlist = () => {
        if (!guestName.trim() || !partySize) {
            toast.error('Please enter guest name and party size');
            return;
        }

        const newGuest = {
            id: `guest_${Date.now()}`,
            name: guestName,
            partySize: parseInt(partySize),
            timestamp: new Date(),
            waitTime: 0,
            status: 'waiting'
        };

        setWaitlist(prev => [...prev, newGuest]);
        setGuestName('');
        setPartySize('2');
        toast.success(`${guestName} added to waitlist`);
    };

    const removeFromWaitlist = (id) => {
        setWaitlist(prev => prev.filter(guest => guest.id !== id));
    };

    const seatGuest = (id) => {
        setWaitlist(prev => prev.map(guest => 
            guest.id === id ? { ...guest, status: 'seated' } : guest
        ));
        const guest = waitlist.find(g => g.id === id);
        toast.success(`${guest.name} has been seated`);
    };

    // After a reload the saved timestamp is a string; read it back as a date
    // (subtracting the string gave NaN, so every reloaded guest showed "NaNm").
    const waitMinutes = (timestamp) => Math.max(0, Math.floor((Date.now() - new Date(timestamp).getTime()) / 60000) || 0);
    const getWaitTime = (timestamp) => {
        const minutes = waitMinutes(timestamp);
        return minutes > 0 ? `${minutes}m` : '<1m';
    };

    const waitingGuests = waitlist.filter(g => g.status === 'waiting');
    const seatedGuests = waitlist.filter(g => g.status === 'seated');

    // ── New POS design ───────────────────────────────────────────────────────────────────
    if (v2) {
        const size = parseInt(partySize, 10) || 1;
        return (
            <div className="flex flex-col h-full min-h-0 gap-4">
                <PosScreenHeader
                    icon={ListOrdered}
                    title="Waitlist"
                    subtitle={`${waitingGuests.length} waiting · ${seatedGuests.length} seated`}
                />
                <div className="flex-1 min-h-0 grid grid-cols-[minmax(280px,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] gap-4">
                    {/* Add a guest */}
                    <PosCard className="h-fit" padded={false}>
                        <div className="p-5 space-y-4">
                            <h2 className="text-lg font-extrabold text-pos-text">Add guest</h2>
                            <label className="block">
                                <span className="text-sm font-bold text-pos-muted">Guest name</span>
                                <input type="text" placeholder="e.g. John Smith" value={guestName}
                                    onChange={(e) => setGuestName(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && addToWaitlist()}
                                    className="mt-1.5 w-full h-12 px-3 rounded-xl bg-pos-ground border border-pos-line text-base font-semibold text-pos-text placeholder:text-pos-muted outline-none focus:border-accent-500" />
                            </label>
                            <div>
                                <span className="text-sm font-bold text-pos-muted">Party size</span>
                                <div className="mt-1.5 flex items-center gap-2">
                                    <button type="button" aria-label="One fewer guest" onClick={() => setPartySize(String(Math.max(1, size - 1)))}
                                        className="h-12 w-12 rounded-xl bg-pos-ground hover:bg-pos-line text-pos-text flex items-center justify-center"><Minus className="h-5 w-5" /></button>
                                    <span className="flex-1 h-12 rounded-xl border border-pos-line flex items-center justify-center text-2xl font-extrabold tabular-nums text-pos-text" aria-live="polite">{size}</span>
                                    <button type="button" aria-label="One more guest" onClick={() => setPartySize(String(Math.min(20, size + 1)))}
                                        className="h-12 w-12 rounded-xl bg-pos-ground hover:bg-pos-line text-pos-text flex items-center justify-center"><Plus className="h-5 w-5" /></button>
                                </div>
                            </div>
                            <PosButton variant="primary" size="xl" block icon={UserPlus} onClick={addToWaitlist}>Add to waitlist</PosButton>
                        </div>
                    </PosCard>

                    {/* Waiting */}
                    <PosCard as="section" aria-label="Waiting" padded={false} className="min-h-0 flex flex-col">
                        <div className="flex items-center gap-2 px-4 h-14 border-b border-pos-line flex-shrink-0">
                            <h2 className="text-base font-extrabold text-pos-text">Waiting</h2>
                            <PosBadge tone={waitingGuests.length ? 'warning' : 'neutral'} className="ml-auto">{waitingGuests.length}</PosBadge>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
                            {waitingGuests.length === 0 ? (
                                <PosEmpty icon={Clock} title="No one waiting" hint="Add a guest when every table is full." />
                            ) : waitingGuests.map((guest, index) => {
                                const mins = waitMinutes(guest.timestamp);
                                return (
                                    <div key={guest.id} className="flex items-center gap-3 rounded-2xl bg-pos-raised border border-pos-line p-3">
                                        <span className="h-11 w-11 rounded-xl bg-pos-ground text-pos-text text-lg font-extrabold flex items-center justify-center flex-shrink-0">{index + 1}</span>
                                        <div className="min-w-0 flex-1">
                                            <p className="text-base font-extrabold text-pos-text truncate">{guest.name}</p>
                                            <p className="text-sm font-semibold text-pos-muted flex items-center gap-1"><Users className="h-4 w-4" />{guest.partySize} {guest.partySize === 1 ? 'guest' : 'guests'}</p>
                                        </div>
                                        <PosBadge tone={mins >= 30 ? 'danger' : mins >= 15 ? 'warning' : 'neutral'}><Clock className="h-3.5 w-3.5" />{getWaitTime(guest.timestamp)}</PosBadge>
                                        <PosButton variant="success" size="lg" icon={Check} onClick={() => seatGuest(guest.id)}>Seat</PosButton>
                                        <button type="button" onClick={() => removeFromWaitlist(guest.id)} aria-label={`Remove ${guest.name}`}
                                            className="h-12 w-12 rounded-xl text-red-600 hover:bg-red-600/10 flex items-center justify-center"><Trash2 className="h-5 w-5" /></button>
                                    </div>
                                );
                            })}
                        </div>
                    </PosCard>

                    {/* Seated */}
                    <PosCard as="section" aria-label="Seated" padded={false} className="min-h-0 flex flex-col">
                        <div className="flex items-center gap-2 px-4 h-14 border-b border-pos-line flex-shrink-0">
                            <h2 className="text-base font-extrabold text-pos-text">Seated</h2>
                            <PosBadge tone={seatedGuests.length ? 'success' : 'neutral'} className="ml-auto">{seatedGuests.length}</PosBadge>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
                            {seatedGuests.length === 0 ? (
                                <PosSectionLabel className="justify-center py-8">No one seated yet</PosSectionLabel>
                            ) : seatedGuests.map(guest => (
                                <div key={guest.id} className="flex items-center gap-3 rounded-2xl pos-tone-success p-3">
                                    <Check className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                                    <div className="min-w-0 flex-1">
                                        <p className="text-base font-extrabold truncate">{guest.name}</p>
                                        <p className="text-sm font-semibold">{guest.partySize} {guest.partySize === 1 ? 'guest' : 'guests'}</p>
                                    </div>
                                    <button type="button" onClick={() => removeFromWaitlist(guest.id)}
                                        className="h-11 px-3 rounded-xl text-sm font-bold hover:bg-black/5">Remove</button>
                                </div>
                            ))}
                        </div>
                    </PosCard>
                </div>
            </div>
        );
    }

    return (
        <div className="grid grid-cols-3 gap-4 h-full min-h-0">
            {/* Add Guest Form */}
            <div className={`${t.panel} rounded-xl border p-4 h-fit`}>
                <h2 className={`${t.text} font-bold text-lg mb-4`}>Add Guest</h2>
                <div className="space-y-3">
                    <div>
                        <label className={`${t.label} text-sm block mb-1`}>Guest Name</label>
                        <Input
                            type="text"
                            placeholder="John Smith"
                            value={guestName}
                            onChange={(e) => setGuestName(e.target.value)}
                            onKeyPress={(e) => e.key === 'Enter' && addToWaitlist()}
                            className={`${t.input} border`}
                        />
                    </div>
                    <div>
                        <label className={`${t.label} text-sm block mb-1`}>Party Size</label>
                        <Input
                            type="number"
                            min="1"
                            max="20"
                            value={partySize}
                            onChange={(e) => setPartySize(e.target.value)}
                            className={`${t.input} border`}
                        />
                    </div>
                    <Button
                        onClick={addToWaitlist}
                        className="w-full bg-accent-500 hover:bg-accent-600 text-white font-bold h-11"
                    >
                        Add to Waitlist
                    </Button>
                </div>

                {/* Summary */}
                <div className={`mt-6 space-y-2 ${t.summary} p-3 rounded-xl`}>
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <Clock className="h-4 w-4 text-yellow-400" />
                            <span className={t.textMuted}>Waiting</span>
                        </div>
                        <span className={`${t.text} font-bold text-lg`}>{waitingGuests.length}</span>
                    </div>
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <Check className="h-4 w-4 text-green-400" />
                            <span className={t.textMuted}>Seated</span>
                        </div>
                        <span className={`${t.text} font-bold text-lg`}>{seatedGuests.length}</span>
                    </div>
                </div>
            </div>

            {/* Waiting Guests */}
            <div className={`${t.panel} rounded-xl border p-4 overflow-hidden flex flex-col`}>
                <h2 className={`${t.text} font-bold text-lg mb-4`}>Waiting ({waitingGuests.length})</h2>
                <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
                    {waitingGuests.length === 0 ? (
                        <p className={`${t.emptyText} text-center py-8`}>No guests waiting</p>
                    ) : (
                        waitingGuests.map((guest, index) => (
                            <Card key={guest.id} className={`${t.card} border transition-colors`}>
                                <CardContent className="p-3">
                                    <div className="flex justify-between items-start mb-2">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <Badge className="bg-yellow-500 text-white">{index + 1}</Badge>
                                                <p className={`${t.text} font-bold`}>{guest.name}</p>
                                            </div>
                                            <p className={`${t.textMuted} text-xs mt-1 flex items-center gap-1`}>
                                                <Users className="h-3 w-3" /> {guest.partySize} guests
                                            </p>
                                        </div>
                                        <div className="text-right">
                                            <Badge className="bg-blue-600 text-white">
                                                <Clock className="h-3 w-3 mr-1" />
                                                {getWaitTime(guest.timestamp)}
                                            </Badge>
                                        </div>
                                    </div>
                                    <div className="flex gap-2 mt-3">
                                        <Button
                                            onClick={() => seatGuest(guest.id)}
                                            size="sm"
                                            className="flex-1 bg-green-600 hover:bg-green-700 text-white text-xs h-11"
                                        >
                                            Seat
                                        </Button>
                                        <Button
                                            onClick={() => removeFromWaitlist(guest.id)}
                                            variant="ghost"
                                            size="sm"
                                            className="h-11 w-11 text-red-400 hover:text-red-300"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                </CardContent>
                            </Card>
                        ))
                    )}
                </div>
            </div>

            {/* Seated Guests */}
            <div className={`${t.panel} rounded-xl border p-4 overflow-hidden flex flex-col`}>
                <h2 className={`${t.text} font-bold text-lg mb-4`}>Seated ({seatedGuests.length})</h2>
                <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
                    {seatedGuests.length === 0 ? (
                        <p className={`${t.emptyText} text-center py-8`}>No seated guests</p>
                    ) : (
                        seatedGuests.map((guest) => (
                            <Card key={guest.id} className={`${t.cardSeated} border`}>
                                <CardContent className="p-3">
                                    <div className="flex justify-between items-start mb-2">
                                        <div>
                                            <p className={`${t.text} font-bold`}>{guest.name}</p>
                                            <p className={`${t.textSeated} text-xs mt-1 flex items-center gap-1`}>
                                                <Users className="h-3 w-3" /> {guest.partySize} guests
                                            </p>
                                        </div>
                                        <Check className="h-5 w-5 text-green-400" />
                                    </div>
                                    <Button
                                        onClick={() => removeFromWaitlist(guest.id)}
                                        variant="ghost"
                                        size="sm"
                                        className={`w-full text-xs h-11 ${t.textMuted} hover:${isDark ? 'text-white' : 'text-gray-900'}`}
                                    >
                                        Remove
                                    </Button>
                                </CardContent>
                            </Card>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}