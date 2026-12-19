import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Star, CheckCircle2, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { submitReview } from '@/lib/reviews';

const LABELS = ['', 'Poor', 'Not great', 'OK', 'Good', 'Excellent'];

export default function LeaveReviewDialog({ order, open, onClose }) {
    const [rating, setRating] = useState(0);
    const [hoverRating, setHoverRating] = useState(0);
    const [reviewText, setReviewText] = useState('');
    const [done, setDone] = useState(null); // the server's answer after a review is saved
    const queryClient = useQueryClient();

    useEffect(() => {
        if (open) { setRating(0); setHoverRating(0); setReviewText(''); setDone(null); }
    }, [open, order?.id]);

    const reviewMutation = useMutation({
        mutationFn: () => submitReview(order.id, rating, reviewText),
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: ['user-reviews'] });
            queryClient.invalidateQueries({ queryKey: ['restaurant-reviews', order?.restaurant_id] });
            setDone(data);
        },
        onError: (e) => toast.error(e.message),
    });

    const handleSubmit = (e) => {
        e.preventDefault();
        if (rating === 0) { toast.error('Please select a rating'); return; }
        reviewMutation.mutate();
    };

    if (!order) return null;
    const name = order?.restaurant_name || done?.restaurant_name || 'this restaurant';

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent>
                {done ? (
                    <div className="text-center space-y-4 py-2">
                        <CheckCircle2 className="h-12 w-12 text-green-500 mx-auto" />
                        <DialogHeader>
                            <DialogTitle className="text-center">Thank you for your review</DialogTitle>
                        </DialogHeader>
                        <p className="text-sm text-gray-600">
                            {done.pending
                                ? 'It will appear once our team has checked it (we look at reviews with links or contact details first).'
                                : `Your review of ${name} is now live.`}
                        </p>
                        {done.google_review_url && (
                            // Shown to every reviewer, whatever the stars: Google does not allow
                            // asking only happy customers.
                            <div className="rounded-lg border bg-gray-50 p-4 space-y-3">
                                <p className="text-sm text-gray-700">
                                    Would you also like to share your experience on Google? It helps other people find {name}.
                                </p>
                                <Button asChild variant="outline" className="w-full">
                                    <a href={done.google_review_url} target="_blank" rel="noopener noreferrer">
                                        <ExternalLink className="h-4 w-4 mr-2" />
                                        Review on Google
                                    </a>
                                </Button>
                            </div>
                        )}
                        <Button onClick={onClose} className="w-full bg-orange-500 hover:bg-orange-600">Done</Button>
                    </div>
                ) : (
                    <>
                        <DialogHeader>
                            <DialogTitle>Rate Your Experience</DialogTitle>
                        </DialogHeader>
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="text-center">
                                <p className="text-sm text-gray-600 mb-3">How was your order from {name}?</p>
                                <div className="flex justify-center gap-2 mb-1" role="radiogroup" aria-label="Star rating">
                                    {[1, 2, 3, 4, 5].map((star) => (
                                        <button
                                            key={star}
                                            type="button"
                                            role="radio"
                                            aria-checked={rating === star}
                                            aria-label={`${star} star${star > 1 ? 's' : ''}`}
                                            onClick={() => setRating(star)}
                                            onMouseEnter={() => setHoverRating(star)}
                                            onMouseLeave={() => setHoverRating(0)}
                                            className="transition-transform hover:scale-110"
                                        >
                                            <Star className={`h-10 w-10 ${star <= (hoverRating || rating) ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'}`} />
                                        </button>
                                    ))}
                                </div>
                                <p className="text-sm text-gray-500 h-5">{LABELS[hoverRating || rating]}</p>
                            </div>

                            <div>
                                <Textarea
                                    placeholder="Tell us about your experience (optional)"
                                    value={reviewText}
                                    onChange={(e) => setReviewText(e.target.value.slice(0, 1000))}
                                    rows={4}
                                />
                                <p className="text-xs text-gray-400 mt-1">
                                    Your first name and last initial are shown with your review. {reviewText.length}/1000
                                </p>
                            </div>

                            <div className="flex gap-3 justify-end">
                                <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                                <Button
                                    type="submit"
                                    disabled={reviewMutation.isPending || rating === 0}
                                    className="bg-orange-500 hover:bg-orange-600"
                                >
                                    {reviewMutation.isPending ? 'Sending...' : 'Submit Review'}
                                </Button>
                            </div>
                        </form>
                    </>
                )}
            </DialogContent>
        </Dialog>
    );
}
