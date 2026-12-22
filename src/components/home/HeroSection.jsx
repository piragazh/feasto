import React, { Suspense, lazy } from 'react';
import { Button } from "@/components/ui/button";
import EnhancedSearchBar from './EnhancedSearchBar';

const LocationPicker = lazy(() => import('@/components/location/LocationPicker'));

/** Desktop banner with the page's search. `onLocationChange` is only passed when shops have a map position. */
export default function HeroSection({ searchQuery, setSearchQuery, onSearch, onSubmit, onLocationChange }) {
    return (
        <div className="relative z-20 bg-gradient-to-br from-orange-500 via-orange-400 to-amber-400">
            <div className="absolute inset-0 overflow-hidden opacity-20" aria-hidden="true">
                <div className="absolute top-10 left-10 w-32 h-32 rounded-full bg-white blur-2xl"></div>
                <div className="absolute bottom-20 right-20 w-48 h-48 rounded-full bg-white blur-3xl"></div>
            </div>

            <div className="relative max-w-6xl mx-auto px-4 py-8 md:py-12">
                <div className="max-w-2xl">
                    <h1 className="text-3xl md:text-5xl lg:text-6xl font-extrabold text-white mb-4 leading-tight tracking-tight">
                        Delicious food,<br />
                        delivered to you
                    </h1>
                    <p className="text-white text-base md:text-lg mb-6 font-medium">
                        Order from your favourite local restaurants with just a few taps
                    </p>

                    <div className="bg-white rounded-2xl p-2 shadow-2xl shadow-orange-600/30 space-y-2">
                        {onLocationChange && (
                            <Suspense fallback={<div className="h-12" />}>
                                <LocationPicker onLocationSelect={onLocationChange} />
                            </Suspense>
                        )}
                        <div className="flex gap-2">
                            <EnhancedSearchBar
                                searchQuery={searchQuery}
                                setSearchQuery={setSearchQuery}
                                onSearch={onSearch}
                                onSubmit={onSubmit}
                            />
                            <Button
                                type="button"
                                onClick={onSubmit}
                                className="h-12 px-8 bg-gray-900 hover:bg-gray-800 rounded-xl text-white text-sm font-semibold shrink-0"
                            >
                                Find food
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
