import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from "@/components/ui/button";
import { Camera, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

export default function AIFoodImageEnhancer({ imageUrl, itemName, onImageUpdate, disabled, className }) {
    const [enhancing, setEnhancing] = useState(false);

    const enhanceFoodImage = async () => {
        if (!imageUrl) {
            toast.error('Please add an image first');
            return;
        }

        setEnhancing(true);
        try {
            const prompt = `Transform this food image into a high-end, commercial fast-food advertisement image designed to maximize customer cravings and conversions.

CRITICAL REQUIREMENTS - Enhance the food to look extremely fresh, crispy, and juicy:
- Emphasize golden, crunchy texture on chicken (visible crisp layers)
- Add subtle steam rising from hot food
- Enhance shine and glaze on chicken surface (light oil reflection)
- Make fries look golden, slightly salted, and perfectly cooked

LIGHTING & STYLING - Use dramatic, studio-quality lighting:
- High contrast with soft shadows for professional look
- Add warm tones to increase appetite appeal (slight orange/yellow warmth)
- Apply shallow depth of field (blur background, sharp focus on food)
- Add soft glow highlights on key areas (edges of chicken, fries)

COMPOSITION - Center the food as hero subject:
- Slight angle perspective (not flat top-down, use 30–45° angle)
- Ensure portion looks generous and premium
- Clean, minimal background (dark or marble surface preferred)

BRANDING FEEL - Match modern fast-food advertising style:
- Make image look premium, not cheap or artificial
- Similar to KFC / McDonald's campaigns aesthetic
- Avoid over-editing or unrealistic textures

OPTIONAL ENHANCEMENTS:
- Add condensation on drink can (cold, refreshing look)
- Slight motion effect (tiny crumbs or seasoning detail for realism)

OUTPUT SPECIFICATIONS:
- Ultra high resolution (4K quality minimum)
- Sharp, clean, and visually striking
- Ready for use in mobile app UI and digital menu boards
- Make the image psychologically irresistible to customers browsing a food delivery app
- Increase perceived taste, quality, and value

Item: ${itemName || 'Food'}`;

            const result = await base44.integrations.Core.GenerateImage({
                prompt,
                existing_image_urls: [imageUrl]
            });

            onImageUpdate(result.url);
            toast.success('Photo restyled as an advert');
        } catch (error) {
            console.error('Enhancement error:', error);
            toast.error('Failed to enhance image. Please try again.');
        } finally {
            setEnhancing(false);
        }
    };

    return (
        <Button type="button" variant="outline" className={className} disabled={!imageUrl || enhancing || disabled} onClick={enhanceFoodImage}>
            {enhancing ? <Loader2 className="animate-spin" /> : <Camera />} {enhancing ? 'Restyling' : 'Advert style'}
        </Button>
    );
}
