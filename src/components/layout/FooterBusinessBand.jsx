import React from 'react';
import { BUSINESS_URL } from '@/lib/company';

export default function FooterBusinessBand() {
    return (
        <div className="bg-orange-500 text-stone-950">
            <div className="max-w-6xl mx-auto px-4 py-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div>
                    <p className="text-xl font-bold">Run a restaurant, takeaway or shop?</p>
                    <p className="mt-1 text-sm md:text-base">Online ordering, tills, menu screens, CCTV and websites from one team.</p>
                </div>
                <a
                    href={BUSINESS_URL}
                    target="_blank"
                    rel="noopener"
                    className="shrink-0 inline-flex items-center justify-center min-h-[48px] px-6 rounded-xl bg-stone-950 text-white font-semibold hover:bg-stone-800 transition-colors"
                >
                    MealDrop for business
                </a>
            </div>
        </div>
    );
}
