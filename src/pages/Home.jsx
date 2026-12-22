import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import HeroSection from '@/components/home/HeroSection';
import CuisineFilter from '@/components/home/CuisineFilter';
import PersonalizedRecommendations from '@/components/home/PersonalizedRecommendations';
import FeaturedRestaurants from '@/components/home/FeaturedRestaurants';
import RestaurantCardWrapper from '@/components/home/RestaurantCardWrapper';
import EnhancedSearchBar from '@/components/home/EnhancedSearchBar';
import { useListedRestaurants } from '@/hooks/useListedRestaurants';
import { useMenuSearch } from '@/hooks/useMenuSearch';
import { homeList } from '@/lib/home-list';
import { preloadRestaurantPage, whenIdle } from '@/lib/route-preload';

export default function Home() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [searchQuery, setSearchQuery] = useState('');
    const [sortBy, setSortBy] = useState('rating');
    const [userLocation, setUserLocation] = useState(null);
    const resultsRef = useRef(null);

    const { restaurants, isLoading, isError, refetch } = useListedRestaurants();
    const menuItems = useMenuSearch(searchQuery);

    // The cuisine lives in the address (/Home?cuisine=Pizza) so the footer can link to it.
    const selectedCuisine = searchParams.get('cuisine') || '';
    const setSelectedCuisine = (cuisine) => setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (cuisine) next.set('cuisine', cuisine); else next.delete('cuisine');
        return next;
    }, { replace: true });

    // Fetch the menu page's code while the customer is choosing, so tapping a shop is quick.
    useEffect(() => whenIdle(preloadRestaurantPage), []);

    // Distance needs a map position for the shops, so it's only offered when they have one.
    const hasLocations = useMemo(() => restaurants.some((r) => r.latitude && r.longitude), [restaurants]);

    const handleSort = (value) => {
        if (value !== 'distance' || userLocation) { setSortBy(value); return; }
        // Asked for here, not when the page opens.
        navigator.geolocation?.getCurrentPosition(
            ({ coords }) => { setUserLocation({ lat: coords.latitude, lng: coords.longitude }); setSortBy('distance'); },
            () => toast.error('Allow location access to sort by distance'),
            { timeout: 10000 },
        );
    };

    const handleSearch = ({ type, value }) => {
        if (type === 'cuisine') { setSelectedCuisine(value); setSearchQuery(''); } else setSearchQuery(value);
    };
    const showResults = () => resultsRef.current?.scrollIntoView({ block: 'start' });
    const handleLocation = ({ coordinates }) => {
        if (!coordinates) return;
        setUserLocation(coordinates);
        setSortBy('distance');
    };

    const list = useMemo(
        () => homeList(restaurants, { search: searchQuery, cuisine: selectedCuisine, sortBy, location: userLocation, menuItems }),
        [restaurants, searchQuery, selectedCuisine, sortBy, userLocation, menuItems],
    );
    const filtering = Boolean(selectedCuisine || searchQuery);
    const search = { onSearch: handleSearch, searchQuery, setSearchQuery, onSubmit: showResults };

    return (
        <div className="w-full min-h-screen bg-gradient-to-br from-orange-50 to-gray-50 dark:from-gray-900 dark:to-gray-800">
            <div className="hidden md:block">
                <HeroSection {...search} onLocationChange={hasLocations ? handleLocation : undefined} />
            </div>

            <div className="max-w-6xl mx-auto px-3 md:px-4 py-4 md:py-8">
                <h1 className="sr-only md:hidden">Order food from local restaurants</h1>
                <div className="md:hidden relative z-20">
                    <EnhancedSearchBar {...search} />
                </div>

                <CuisineFilter selectedCuisine={selectedCuisine} setSelectedCuisine={setSelectedCuisine} />

                {!filtering && <PersonalizedRecommendations restaurants={restaurants} />}
                {!filtering && <FeaturedRestaurants restaurants={list} />}

                <section ref={resultsRef} className="scroll-mt-24">
                    <div className="mb-4 md:mb-6 flex items-end justify-between gap-3">
                        <div>
                            <h2 className="text-xl md:text-2xl font-bold text-gray-900 dark:text-white">
                                {filtering ? 'Search results' : 'All restaurants'}
                            </h2>
                            <p className="text-sm md:text-base text-gray-600 dark:text-gray-300" role="status">
                                {isLoading ? 'Finding restaurants…' : `${list.length} restaurant${list.length !== 1 ? 's' : ''} found`}
                            </p>
                        </div>
                        <label htmlFor="sort-by" className="sr-only">Sort restaurants by</label>
                        <select
                            id="sort-by"
                            value={sortBy}
                            onChange={(e) => handleSort(e.target.value)}
                            className="px-3 h-11 border rounded-xl bg-white text-gray-900 text-sm md:text-base"
                        >
                            <option value="rating">Top rated</option>
                            <option value="delivery_fee">Lowest delivery fee</option>
                            {hasLocations && <option value="distance">Nearest</option>}
                        </select>
                    </div>

                    {isLoading ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6" aria-hidden="true">
                            {[1, 2, 3, 4, 5, 6].map((n) => (
                                <div key={n} className="animate-pulse rounded-3xl bg-white overflow-hidden h-80">
                                    <div className="h-40 md:h-48 bg-gray-200" />
                                    <div className="p-4 md:p-5 space-y-3">
                                        <div className="h-5 bg-gray-200 rounded w-3/4" />
                                        <div className="h-4 bg-gray-200 rounded w-1/2" />
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : list.length === 0 ? (
                        <Card className="rounded-2xl">
                            <CardContent className="py-10 text-center">
                                <Search className="h-12 w-12 text-gray-300 mx-auto mb-3" aria-hidden="true" />
                                <h3 className="text-lg font-semibold text-gray-700 mb-2">
                                    {isError ? "Restaurants didn't load" : 'No restaurants found'}
                                </h3>
                                <p className="text-sm text-gray-600 mb-4">
                                    {isError ? 'Check your connection and try again.' : 'Try another search or cuisine.'}
                                </p>
                                <Button
                                    className="bg-gray-900 hover:bg-gray-800 text-white rounded-xl"
                                    onClick={() => { if (isError) refetch(); else { setSearchQuery(''); setSelectedCuisine(''); } }}
                                >
                                    {isError ? 'Try again' : 'Show all restaurants'}
                                </Button>
                            </CardContent>
                        </Card>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
                            {list.map((restaurant, i) => (
                                <RestaurantCardWrapper
                                    key={restaurant.id}
                                    restaurant={restaurant}
                                    distance={restaurant.distance}
                                    priority={i === 0}
                                />
                            ))}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}
