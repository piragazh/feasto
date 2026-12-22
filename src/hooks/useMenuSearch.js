import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';

const FIELDS = ['id', 'name', 'description', 'price', 'image_url', 'restaurant_id'];

/** Every dish, for search. Only fetched once someone has typed two letters. */
export function useMenuSearch(text) {
    const { data = [] } = useQuery({
        queryKey: ['allMenuItems', 'search'],
        queryFn: () => base44.entities.MenuItem.list(undefined, undefined, undefined, FIELDS),
        staleTime: 5 * 60 * 1000,
        enabled: (text || '').trim().length >= 2,
    });
    return data;
}
