import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { isListedForVisitor } from '@/lib/region';

/** Only what the cards, search and sorting use - not each shop's whole settings record. */
const FIELDS = [
    'id', 'name', 'description', 'country', 'timezone', 'image_url', 'card_style',
    'cuisine_type', 'cuisine_types', 'rating', 'review_count',
    'delivery_time', 'delivery_fee', 'minimum_order', 'latitude', 'longitude',
    'is_open', 'hidden_from_list', 'temporary_closure', 'opening_hours', 'delivery_hours', 'collection_hours', 'collection_enabled',
];

/** Shops listed for this visitor's country. One request shared by everything that calls it. */
export function useListedRestaurants({ enabled = true } = {}) {
    const query = useQuery({
        queryKey: ['restaurants', 'listed'],
        queryFn: () => base44.entities.Restaurant.list(undefined, undefined, undefined, FIELDS),
        staleTime: 5 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
        enabled,
    });
    const restaurants = useMemo(() => (query.data || []).filter((r) => isListedForVisitor(r)), [query.data]);
    return { ...query, restaurants };
}

export const cuisinesOf = (r) => (r?.cuisine_types?.length ? r.cuisine_types : r?.cuisine_type ? [r.cuisine_type] : []);
