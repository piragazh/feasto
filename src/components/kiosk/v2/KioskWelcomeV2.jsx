import React, { useEffect, useState } from 'react';
import { ShoppingBag, UtensilsCrossed } from 'lucide-react';
import { POS_FOCUS } from '@/lib/posDesign';

function Clock() {
    const [now, setNow] = useState(new Date());
    useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t); }, []);
    return <span className="text-xl font-bold text-pos-muted tabular-nums">{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>;
}

const CHOICES = [
    { type: 'dine_in', label: 'Eat in', hint: 'Enjoy it here', icon: UtensilsCrossed, color: 'teal' },
    { type: 'takeaway', label: 'Takeaway', hint: 'Take it with you', icon: ShoppingBag, color: 'amber' },
];

/** First screen in the new design: who we are, and eat in or take away. */
export default function KioskWelcomeV2({ restaurant, onStart, onLogoTap }) {
    return (
        <div className="min-h-screen bg-pos-ground text-pos-text flex flex-col">
            <div className="flex justify-end px-8 pt-6"><Clock /></div>
            <main className="flex-1 flex flex-col items-center justify-center px-8 pb-10 text-center">
                {/* Five taps open the staff panel (KioskDashboard). */}
                <button type="button" onClick={onLogoTap} aria-label={restaurant.name} className="mb-8 rounded-[32px]">
                    {restaurant.logo_url
                        ? <img src={restaurant.logo_url} alt="" className="w-32 h-32 rounded-[32px] object-cover border border-pos-line bg-pos-surface" />
                        : <span className="w-32 h-32 rounded-[32px] bg-accent-700 text-white flex items-center justify-center"><UtensilsCrossed className="h-16 w-16" /></span>}
                </button>
                <h1 className="text-6xl font-extrabold tracking-tight leading-none">{restaurant.name}</h1>
                {restaurant.description && <p className="mt-4 text-2xl font-medium text-pos-muted max-w-2xl line-clamp-2">{restaurant.description}</p>}
                <p className="mt-14 mb-6 text-3xl font-extrabold">Where will you eat today?</p>
                <div className="grid grid-cols-2 gap-6 w-full max-w-3xl">
                    {CHOICES.map(({ type, label, hint, icon: Icon, color }) => (
                        <button key={type} type="button" onClick={() => onStart(type)}
                            className={`pos-tint-${color} pos-tile-tint ${POS_FOCUS} rounded-[32px] min-h-[300px] p-8 flex flex-col items-center justify-center gap-5 active:scale-[0.97] transition-transform duration-100`}>
                            <span className="w-28 h-28 rounded-[28px] pos-tile-chosen flex items-center justify-center" aria-hidden="true"><Icon className="h-14 w-14" /></span>
                            <span>
                                <span className="block text-4xl font-extrabold">{label}</span>
                                <span className="block mt-1 text-xl font-semibold pos-tile-ink">{hint}</span>
                            </span>
                        </button>
                    ))}
                </div>
            </main>
            <p className="pb-6 text-center text-sm font-medium text-pos-muted">Self-order · MealDrop</p>
        </div>
    );
}
