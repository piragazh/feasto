import React from 'react';
import { LayoutGrid } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useTillOption } from '@/lib/tillOptions';
import { usePosV2 } from '@/lib/PosDesignContext';
import POSLayoutSelector from './POSLayoutSelector';
import POSPopularItems from './POSPopularItems';
import POSSettingSwitch from './POSSettingSwitch';

/** The sales screen: which of the seven layouts (whole restaurant), and how it behaves on this till. */
export default function POSSalesScreenSettings({ restaurantId }) {
    const [flipped, setFlipped] = useTillOption('flipLayout');
    const [backToCategories, setBackToCategories] = useTillOption('backToCategories');
    const [itemNumbers, setItemNumbers] = useTillOption('itemNumbers');
    const { data: restaurant } = useQuery({
        queryKey: ['restaurant', restaurantId],
        queryFn: () => base44.entities.Restaurant.filter({ id: restaurantId }).then(r => r[0]),
        enabled: !!restaurantId,
    });
    const newDesign = usePosV2();
    const quickSale = restaurant?.pos_layout === 'quick_sale';
    const goesBack = quickSale || restaurant?.pos_layout === 'category';

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><LayoutGrid className="h-5 w-5" />Sales Screen</CardTitle>
                <CardDescription>How the ordering screen is arranged. The layout applies to every till; the switches to this till only.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
                <POSSettingSwitch id="pos-flip-layout" checked={flipped} onChange={setFlipped} title="Flip the layout"
                    hint="Puts the order and Charge on the left and the categories on the right. The payment screen swaps sides too." />
                <POSSettingSwitch id="pos-back-to-categories" checked={backToCategories} onChange={setBackToCategories} title="Back to categories after each item"
                    hint={`Returns to the category tiles (Quick Sale: the popular items) as soon as an item is added, with no Back button to press. ${goesBack ? '' : 'Works with the Category Focused and Quick Sale layouts, not with the one in use now.'}`} />
                <POSSettingSwitch id="pos-item-numbers" checked={itemNumbers} onChange={setItemNumbers} title="Type item numbers"
                    hint="For a till with a keyboard. Type 15 and press Enter to add item 15; type 3*15 for three. Arrow keys and Enter choose options, + and − change the last item. Keys 1 to 9 no longer open a category. Numbers are given in the Menu, under Number the menu." />
                <POSLayoutSelector restaurantId={restaurantId} flipped={flipped} />
                {quickSale && !newDesign && <p role="status" className="text-sm font-medium text-amber-800">This till is in the classic design, so it shows the Standard layout. Quick Sale needs the new POS design, switched on per till.</p>}
                {quickSale && <POSPopularItems restaurantId={restaurantId} restaurant={restaurant} />}
            </CardContent>
        </Card>
    );
}
