import React from 'react';
import RestaurantCardWrapper from './RestaurantCardWrapper';
import { Star } from 'lucide-react';

const isTopRated = (r) => r.review_count > 0 && r.rating >= 4.5;

/**
 * Shops customers have actually rated 4.5 or more. Hidden until there are at least three,
 * so a short list isn't shown twice and unrated shops aren't called top-rated.
 */
export default function FeaturedRestaurants({ restaurants }) {
    const featured = restaurants.filter(isTopRated).slice(0, 6);
    if (featured.length < 3) return null;

    return (
        <section className="mb-12">
            <div className="flex items-center gap-2 mb-6">
                <div className="w-10 h-10 bg-orange-500 rounded-xl flex items-center justify-center">
                    <Star className="h-5 w-5 text-white fill-white" aria-hidden="true" />
                </div>
                <div>
                    <h2 className="text-2xl font-bold text-gray-900 dark:text-white">Featured restaurants</h2>
                    <p className="text-sm text-gray-600 dark:text-gray-300">Rated 4.5 or more by customers</p>
                </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {featured.map((restaurant) => (
                    <RestaurantCardWrapper key={restaurant.id} restaurant={restaurant} distance={restaurant.distance} />
                ))}
            </div>
        </section>
    );
}
