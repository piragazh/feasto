import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Star, MessageSquare, Utensils, Clock, User, Flag } from 'lucide-react';
import { toast } from 'sonner';
import moment from 'moment';
import { respondToReview, reportReview } from '@/lib/reviews';

export default function ReviewManagement({ restaurantId }) {
    const [respondingTo, setRespondingTo] = useState(null);
    const [responseText, setResponseText] = useState('');
    const [reporting, setReporting] = useState(null);
    const [reportReason, setReportReason] = useState('');
    const queryClient = useQueryClient();

    // Approved reviews, plus any waiting for MealDrop's check (shown with a badge).
    const { data: reviews = [] } = useQuery({
        queryKey: ['restaurant-reviews-manage', restaurantId],
        queryFn: async () => {
            const rows = await base44.entities.Review.filter({ restaurant_id: restaurantId }, '-created_date', 500);
            return (rows || []).filter(r => ['approved', 'pending', 'flagged'].includes(r.moderation_status || 'approved'));
        },
        enabled: !!restaurantId,
    });

    const respondMutation = useMutation({
        mutationFn: ({ reviewId, response }) => respondToReview(reviewId, response),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['restaurant-reviews-manage', restaurantId] });
            queryClient.invalidateQueries({ queryKey: ['restaurant-reviews', restaurantId] });
            toast.success('Response posted successfully');
            setRespondingTo(null);
            setResponseText('');
        },
        onError: (e) => toast.error(e.message),
    });

    const reportMutation = useMutation({
        mutationFn: ({ reviewId, reason }) => reportReview(reviewId, reason),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['restaurant-reviews-manage', restaurantId] });
            toast.success('Sent to MealDrop. The review stays up while we look at it.');
            setReporting(null);
            setReportReason('');
        },
        onError: (e) => toast.error(e.message),
    });

    const handleRespond = (review) => {
        setRespondingTo(review);
        setResponseText(review.restaurant_response || '');
    };

    const handleSubmitResponse = () => {
        if (!responseText.trim()) {
            toast.error('Please enter a response');
            return;
        }

        respondMutation.mutate({
            reviewId: respondingTo.id,
            response: responseText
        });
    };

    // Averages of approved reviews only, each over the reviews that gave that score.
    const approved = reviews.filter(r => (r.moderation_status || 'approved') === 'approved');
    const avg = (field) => {
        const vals = approved.map(r => Number(r[field])).filter(n => n >= 1 && n <= 5);
        return vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : '–';
    };
    const avgStats = {
        overall: avg('rating'),
        food: avg('food_quality_rating'),
        delivery: avg('delivery_time_rating'),
        driver: avg('driver_service_rating'),
    };

    return (
        <div className="space-y-6">
            <Card>
                <CardHeader>
                    <CardTitle>Customer Reviews & Feedback</CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                        <div className="text-center p-4 bg-yellow-50 rounded-lg">
                            <Star className="h-6 w-6 text-yellow-500 mx-auto mb-2" />
                            <div className="text-2xl font-bold">{avgStats.overall}</div>
                            <div className="text-xs text-gray-600">Overall</div>
                        </div>
                        <div className="text-center p-4 bg-orange-50 rounded-lg">
                            <Utensils className="h-6 w-6 text-orange-500 mx-auto mb-2" />
                            <div className="text-2xl font-bold">{avgStats.food}</div>
                            <div className="text-xs text-gray-600">Food Quality</div>
                        </div>
                        <div className="text-center p-4 bg-blue-50 rounded-lg">
                            <Clock className="h-6 w-6 text-blue-500 mx-auto mb-2" />
                            <div className="text-2xl font-bold">{avgStats.delivery}</div>
                            <div className="text-xs text-gray-600">Delivery Time</div>
                        </div>
                        <div className="text-center p-4 bg-green-50 rounded-lg">
                            <User className="h-6 w-6 text-green-500 mx-auto mb-2" />
                            <div className="text-2xl font-bold">{avgStats.driver}</div>
                            <div className="text-xs text-gray-600">Driver Service</div>
                        </div>
                    </div>

                    <div className="space-y-4">
                        {reviews.map((review) => (
                            <Card key={review.id} className="border-l-4 border-l-yellow-400">
                                <CardContent className="pt-6">
                                    <div className="flex justify-between items-start mb-4">
                                        <div>
                                            <div className="flex items-center gap-2 mb-2">
                                                <span className="font-semibold">{review.customer_name || 'Customer'}</span>
                                                {review.moderation_status === 'pending' && (
                                                    <Badge className="bg-yellow-100 text-yellow-800">Waiting for MealDrop check</Badge>
                                                )}
                                                {review.moderation_status === 'flagged' && (
                                                    <Badge className="bg-orange-100 text-orange-800">Under review by MealDrop</Badge>
                                                )}
                                                {review.moderation_status === 'approved' && review.flagged_reason && (
                                                    <Badge variant="outline" className="text-orange-700 border-orange-300">Reported</Badge>
                                                )}
                                                <div className="flex">
                                                    {[...Array(5)].map((_, i) => (
                                                        <Star
                                                            key={i}
                                                            className={`h-4 w-4 ${
                                                                i < review.rating
                                                                    ? 'fill-yellow-400 text-yellow-400'
                                                                    : 'text-gray-300'
                                                            }`}
                                                        />
                                                    ))}
                                                </div>
                                            </div>
                                            <div className="flex flex-wrap gap-2 mb-2">
                                                {review.food_quality_rating && (
                                                    <Badge variant="outline" className="text-xs">
                                                        <Utensils className="h-3 w-3 mr-1" />
                                                        Food: {review.food_quality_rating}/5
                                                    </Badge>
                                                )}
                                                {review.delivery_time_rating && (
                                                    <Badge variant="outline" className="text-xs">
                                                        <Clock className="h-3 w-3 mr-1" />
                                                        Delivery: {review.delivery_time_rating}/5
                                                    </Badge>
                                                )}
                                                {review.driver_service_rating && (
                                                    <Badge variant="outline" className="text-xs">
                                                        <User className="h-3 w-3 mr-1" />
                                                        Driver: {review.driver_service_rating}/5
                                                    </Badge>
                                                )}
                                            </div>
                                        </div>
                                        <span className="text-xs text-gray-500">
                                            {moment(review.created_date).fromNow()}
                                        </span>
                                    </div>

                                    {review.review_text && (
                                        <p className="text-gray-700 mb-4">{review.review_text}</p>
                                    )}

                                    {review.restaurant_response ? (
                                        <div className="bg-blue-50 p-4 rounded-lg mt-4">
                                            <div className="flex items-center gap-2 mb-2">
                                                <MessageSquare className="h-4 w-4 text-blue-600" />
                                                <span className="text-sm font-semibold text-blue-900">Your Response</span>
                                                <span className="text-xs text-gray-500 ml-auto">
                                                    {moment(review.response_date).fromNow()}
                                                </span>
                                            </div>
                                            <p className="text-sm text-gray-700">{review.restaurant_response}</p>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                onClick={() => handleRespond(review)}
                                                className="mt-2"
                                            >
                                                Edit Response
                                            </Button>
                                        </div>
                                    ) : (
                                        <Button
                                            size="sm"
                                            onClick={() => handleRespond(review)}
                                            variant="outline"
                                            className="mt-2"
                                        >
                                            <MessageSquare className="h-4 w-4 mr-2" />
                                            Respond to Review
                                        </Button>
                                    )}
                                    {!review.flagged_reason && review.moderation_status !== 'flagged' && (
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => { setReporting(review); setReportReason(''); }}
                                            className="mt-2 ml-2 text-gray-500"
                                        >
                                            <Flag className="h-4 w-4 mr-1" />
                                            Report to MealDrop
                                        </Button>
                                    )}
                                </CardContent>
                            </Card>
                        ))}

                        {reviews.length === 0 && (
                            <div className="text-center py-12 text-gray-500">
                                No reviews yet. Encourage customers to leave feedback!
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>

            <Dialog open={!!respondingTo} onOpenChange={() => setRespondingTo(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Respond to Review</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        {respondingTo && (
                            <div className="bg-gray-50 p-4 rounded-lg">
                                <div className="flex items-center gap-2 mb-2">
                                    <span className="font-semibold">{respondingTo.customer_name}</span>
                                    <div className="flex">
                                        {[...Array(5)].map((_, i) => (
                                            <Star
                                                key={i}
                                                className={`h-3 w-3 ${
                                                    i < respondingTo.rating
                                                        ? 'fill-yellow-400 text-yellow-400'
                                                        : 'text-gray-300'
                                                }`}
                                            />
                                        ))}
                                    </div>
                                </div>
                                <p className="text-sm text-gray-700">{respondingTo.review_text}</p>
                            </div>
                        )}

                        <div>
                            <label className="text-sm font-medium mb-2 block">Your Response</label>
                            <Textarea
                                value={responseText}
                                onChange={(e) => setResponseText(e.target.value)}
                                placeholder="Thank you for your feedback..."
                                rows={4}
                            />
                        </div>

                        <div className="flex gap-3">
                            <Button onClick={handleSubmitResponse} disabled={respondMutation.isPending} className="flex-1">
                                {respondMutation.isPending ? 'Posting...' : 'Post Response'}
                            </Button>
                            <Button onClick={() => setRespondingTo(null)} variant="outline">
                                Cancel
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog open={!!reporting} onOpenChange={() => setReporting(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Report this review to MealDrop</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                        <p className="text-sm text-gray-600">
                            Use this for reviews that are abusive, about another business, or from someone who never ordered.
                            A low rating on its own isn't a reason: honest negative reviews stay up by law (DMCC Act 2024).
                            The review stays visible while we check it.
                        </p>
                        <Textarea
                            value={reportReason}
                            onChange={(e) => setReportReason(e.target.value)}
                            placeholder="What is wrong with this review?"
                            rows={3}
                        />
                        <div className="flex gap-3">
                            <Button
                                className="flex-1"
                                disabled={!reportReason.trim() || reportMutation.isPending}
                                onClick={() => reportMutation.mutate({ reviewId: reporting.id, reason: reportReason })}
                            >
                                Send to MealDrop
                            </Button>
                            <Button variant="outline" onClick={() => setReporting(null)}>Cancel</Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}