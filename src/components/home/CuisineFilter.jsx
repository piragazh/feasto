import React from 'react';
import { useCuisines } from '@/hooks/useCuisines';

export default function CuisineFilter({ selectedCuisine, setSelectedCuisine }) {
    const { cuisines, isLoading } = useCuisines();

    return (
        <div className="py-4 md:py-8">
            <h2 className="text-lg md:text-xl font-semibold text-gray-900 dark:text-white mb-4 md:mb-6">What are you craving?</h2>
            <div role="group" aria-label="Filter by cuisine" className="flex gap-2 md:gap-3 overflow-x-auto pb-3 md:pb-4 scrollbar-hide -mx-3 md:mx-0 px-3 md:px-0">
                {[{ name: 'All', emoji: '🍽️' }, ...cuisines].map((cuisine) => {
                    const value = cuisine.name === 'All' ? '' : cuisine.name;
                    const isActive = (selectedCuisine || '') === value;
                    return (
                        <button
                            key={cuisine.name}
                            type="button"
                            onClick={() => setSelectedCuisine(value)}
                            aria-pressed={isActive}
                            className={`flex flex-col items-center gap-1.5 md:gap-2 min-w-[70px] md:min-w-[80px] px-3 md:px-4 py-2.5 md:py-3 rounded-2xl border transition active:scale-95 ${
                                isActive
                                    ? 'bg-orange-500 border-orange-500 text-white shadow-lg shadow-orange-500/30'
                                    : 'bg-white border-gray-100 text-gray-700 hover:border-orange-300'
                            }`}
                        >
                            <span className="text-xl md:text-2xl" aria-hidden="true">{cuisine.emoji}</span>
                            <span className="text-xs md:text-sm font-medium whitespace-nowrap">{cuisine.name}</span>
                        </button>
                    );
                })}
                {isLoading && [1, 2, 3, 4].map((n) => (
                    <div key={n} aria-hidden="true" className="shrink-0 w-[70px] md:w-[80px] h-[70px] md:h-[84px] rounded-2xl bg-gray-200/70 animate-pulse" />
                ))}
            </div>
        </div>
    );
}
