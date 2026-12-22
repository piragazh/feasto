import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';

/**
 * The heart on a restaurant card. Every card (and the Favourites page) shares one list,
 * so a page of cards makes one request, and guests make none.
 */
export function useFavouriteRestaurant(restaurant) {
    const { user } = useAuth();
    const queryClient = useQueryClient();
    const key = ['favorites', user?.email];
    const { data: favourites = [], isSuccess } = useQuery({
        queryKey: key,
        queryFn: () => base44.entities.Favorite.filter({ user_email: user.email }),
        enabled: !!user?.email,
        staleTime: 60 * 1000,
    });
    const mine = favourites.filter((f) => f.restaurant_id === restaurant.id);
    const isFavourite = mine.length > 0;

    const toggle = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const without = (list = []) => list.filter((f) => f.restaurant_id !== restaurant.id);
        const record = { user_email: user.email, restaurant_id: restaurant.id, restaurant_name: restaurant.name };
        await queryClient.cancelQueries({ queryKey: key });
        queryClient.setQueryData(key, (list) => (isFavourite ? without(list) : [...without(list), record]));
        try {
            if (isFavourite) {
                const saved = await base44.entities.Favorite.filter({ user_email: user.email, restaurant_id: restaurant.id });
                await Promise.all(saved.map((f) => base44.entities.Favorite.delete(f.id)));
            } else {
                await base44.entities.Favorite.create(record);
            }
            toast.success(isFavourite ? 'Removed from favourites' : 'Added to favourites');
        } catch {
            toast.error('Could not update your favourites. Please try again.');
        }
        queryClient.invalidateQueries({ queryKey: key });
    };

    return { canFavourite: !!user && isSuccess, isFavourite, toggle };
}
