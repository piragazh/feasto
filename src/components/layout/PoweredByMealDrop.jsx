import React from 'react';
import { BUSINESS_URL, COMPANY_LINE, MEALDROP_LOGO } from '@/lib/company';

/** The credit at the bottom of every shop's footer. */
export default function PoweredByMealDrop() {
    return (
        <div className="mt-8 pt-6 border-t border-stone-800">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-6 gap-y-2">
                <a href="https://mealdrop.co.uk" className="inline-flex items-center gap-3 min-h-[44px] text-sm rounded-lg hover:text-white">
                    <span>Powered by</span>
                    <img src={MEALDROP_LOGO} alt="MealDrop" width="741" height="160" loading="lazy" className="h-11 w-auto" />
                </a>
                <a
                    href={BUSINESS_URL}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex items-center self-start sm:self-auto min-h-[44px] text-sm font-semibold text-orange-400 underline underline-offset-4 hover:text-orange-300"
                >
                    MealDrop for business
                </a>
            </div>
            <p className="mt-3 pr-16 md:pr-0 text-xs leading-relaxed text-stone-400">{COMPANY_LINE}</p>
        </div>
    );
}
