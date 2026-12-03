import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Award, Star, Gift, TrendingUp, Crown, Copy, CheckCircle2, AlertCircle } from 'lucide-react';
import { Progress } from "@/components/ui/progress";
import { toast } from 'sonner';
import RedeemRewardDialog from '../loyalty/RedeemRewardDialog';
import { useMoney } from '@/lib/MoneyContext';
import { useMyLoyalty, useRefreshMyLoyalty } from '@/hooks/useMyLoyalty';

export default function LoyaltyRewards({ user }) {
    const { money, prefix } = useMoney();
    const [selectedReward, setSelectedReward] = useState(null);
    const [redeemDialogOpen, setRedeemDialogOpen] = useState(false);
    const queryClient = useQueryClient();

    // One balance per customer, keyed by their phone (see useMyLoyalty): points
    // earned as a guest, signed in or in store all show here.
    const { data: myLoyalty } = useMyLoyalty(!!user?.email);
    const refreshMyLoyalty = useRefreshMyLoyalty();
    const userPoints = myLoyalty?.record || { total_points: 0 };

    const { data: rewards = [] } = useQuery({
        queryKey: ['loyalty-rewards'],
        queryFn: () => base44.entities.LoyaltyReward.filter({ is_active: true }),
    });

    const { data: settings = [] } = useQuery({
        queryKey: ['loyalty-settings'],
        queryFn: async () => {
            const data = await base44.entities.SystemSettings.list();
            return Array.isArray(data) ? data : [];
        },
    });

    // Rewards owned by the phone, by the account (redeemed before the switch) and
    // the oldest "loyalty_user_<email>" tag - gathered by the server.
    const redeemCoupons = myLoyalty?.coupons || [];
    const pointsHistory = myLoyalty?.transactions || [];

    const getSetting = (key, defaultValue) => {
        const setting = settings.find(s => s.setting_key === key);
        return setting ? parseFloat(setting.setting_value) || defaultValue : defaultValue;
    };

    const pointsPerPound = getSetting('loyalty_points_per_pound', 1);
    const firstOrderBonus = getSetting('loyalty_first_order_bonus', 50);
    const referralBonus = getSetting('loyalty_referral_bonus', 100);
    const minOrderValue = getSetting('loyalty_min_order_value', 0);

    const loyaltyPoints = userPoints?.total_points || 0;
    const totalOrders = user.total_orders || 0;
    const totalSpent = user.total_spent || 0;

    // Tier is based on lifetime points EARNED (not current balance), so spending doesn't demote you
    const lifetimeEarned = userPoints?.points_earned || loyaltyPoints;

    // Calculate tier
    const getTier = () => {
        if (lifetimeEarned >= 3000) return { name: 'Platinum', color: 'text-purple-600', icon: Crown };
        if (lifetimeEarned >= 1500) return { name: 'Gold', color: 'text-yellow-600', icon: Award };
        if (lifetimeEarned >= 500) return { name: 'Silver', color: 'text-gray-600', icon: Star };
        return { name: 'Bronze', color: 'text-orange-600', icon: Gift };
    };

    const tier = getTier();

    const { data: tierBenefits = [] } = useQuery({
        queryKey: ['tier-benefits', tier.name],
        queryFn: async () => {
            try {
                const benefits = await base44.entities.LoyaltyTierBenefit.filter({ tier_name: tier.name, is_active: true });
                return benefits;
            } catch (e) {
                return [];
            }
        },
    });
    const TierIcon = tier.icon;

    // Progress based on lifetime earned, matching awardLoyaltyPoints tier thresholds
    const tierThresholds = [0, 500, 1500, 3000];
    const tierNames = ['Bronze', 'Silver', 'Gold', 'Platinum'];
    const currentTierIndex = tierThresholds.filter(t => lifetimeEarned >= t).length - 1;
    const nextTierThreshold = currentTierIndex < 3 ? tierThresholds[currentTierIndex + 1] : null;
    const currentTierThreshold = tierThresholds[currentTierIndex];
    const nextTierPoints = nextTierThreshold;

    const progressToNext = nextTierThreshold
        ? ((lifetimeEarned - currentTierThreshold) / (nextTierThreshold - currentTierThreshold)) * 100
        : 100;

    const availableRewards = rewards.map(reward => ({
        ...reward,
        available: loyaltyPoints >= reward.points_required
    }));

    const handleRedeemSuccess = () => {
        refreshMyLoyalty();
    };

    const copyCouponCode = (code) => {
        navigator.clipboard.writeText(code);
        toast.success('Coupon code copied to clipboard!');
    };

    const isExpired = (expiresAt) => {
        return new Date(expiresAt) < new Date();
    };

    return (
        <div className="space-y-6">
            {selectedReward && (
                <RedeemRewardDialog 
                    reward={selectedReward} 
                    open={redeemDialogOpen} 
                    onOpenChange={setRedeemDialogOpen}
                    onSuccess={handleRedeemSuccess}
                />
            )}
            {/* Loyalty Status */}
            <Card className="bg-gradient-to-br from-orange-50 to-orange-100">
                <CardContent className="pt-6">
                    <div className="flex items-center justify-between mb-6">
                        <div className="flex items-center gap-4">
                            <div className="w-16 h-16 bg-white rounded-full flex items-center justify-center">
                                <TierIcon className={`h-8 w-8 ${tier.color}`} />
                            </div>
                            <div>
                                <h2 className="text-2xl font-bold text-gray-900">{tier.name} Member</h2>
                                <p className="text-gray-600">You have {loyaltyPoints} points to spend</p>
                            </div>
                        </div>
                        <div className="text-right">
                            <p className="text-sm text-gray-600">Member since</p>
                            <p className="font-semibold">{new Date(user.created_date).toLocaleDateString()}</p>
                        </div>
                    </div>

                    {nextTierPoints && (
                        <div>
                            <div className="flex justify-between text-sm mb-2">
                                <span className="text-gray-600">Progress to next tier</span>
                                <span className="font-medium">{nextTierPoints - lifetimeEarned} pts to {tierNames[currentTierIndex + 1]}</span>
                            </div>
                            <Progress value={progressToNext} className="h-2" />
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* Stamp cards: progress on each restaurant's offers */}
            {(myLoyalty?.stamp_cards || []).length > 0 && (
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Your stamp cards</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        {myLoyalty.stamp_cards.map(c => (
                            <div key={c.program_id} className={`p-3 border rounded-lg ${c.ready ? 'border-orange-400 bg-orange-50' : ''}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="font-medium truncate">{c.name} <span className="text-xs text-gray-500">· {c.restaurant_name}</span></p>
                                        {c.description && <p className="text-xs text-gray-600">{c.description}</p>}
                                    </div>
                                    <Badge variant={c.ready ? 'default' : 'outline'}>{Math.min(c.stamps, c.stamps_required)}/{c.stamps_required}</Badge>
                                </div>
                                <div className="flex gap-1.5 mt-2 flex-wrap">
                                    {Array.from({ length: Math.min(c.stamps_required, 12) }).map((_, i) => (
                                        <span key={i} className={`h-4 w-4 rounded-full border ${i < c.stamps ? 'bg-orange-500 border-orange-500' : 'bg-white border-gray-300'}`} />
                                    ))}
                                </div>
                                <p className="text-xs text-gray-600 mt-2">
                                    {c.ready ? 'Reward ready - give your phone number at the counter.' : `${c.stamps_required - c.stamps} more to your reward`}
                                </p>
                            </div>
                        ))}
                    </CardContent>
                </Card>
            )}

            {/* Points earned at restaurants on the new loyalty: spendable only there, at the till */}
            {(myLoyalty?.restaurant_balances || []).length > 0 && (
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Points at your restaurants</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        {myLoyalty.restaurant_balances.map(b => (
                            <div key={b.restaurant_id} className="flex items-center justify-between p-3 border rounded-lg">
                                <div>
                                    <p className="font-medium">{b.restaurant_name}</p>
                                    <p className="text-xs text-gray-600">{b.orders_count} {b.orders_count === 1 ? 'order' : 'orders'} · spend them there - give your phone number at the counter</p>
                                </div>
                                <Badge variant="outline" className="text-orange-600 border-orange-200">{b.total_points} pts</Badge>
                            </div>
                        ))}
                    </CardContent>
                </Card>
            )}

            {/* Stats */}
            <div className="grid md:grid-cols-3 gap-4">
                <Card>
                    <CardContent className="pt-6 text-center">
                        <div className="w-12 h-12 bg-orange-100 rounded-full flex items-center justify-center mx-auto mb-3">
                            <Award className="h-6 w-6 text-orange-600" />
                        </div>
                        <p className="text-3xl font-bold text-orange-600">{loyaltyPoints}</p>
                        <p className="text-sm text-gray-600">Total Points</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-6 text-center">
                        <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-3">
                            <TrendingUp className="h-6 w-6 text-blue-600" />
                        </div>
                        <p className="text-3xl font-bold text-blue-600">{totalOrders}</p>
                        <p className="text-sm text-gray-600">Total Orders</p>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="pt-6 text-center">
                        <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-3">
                            <Gift className="h-6 w-6 text-green-600" />
                        </div>
                        <p className="text-3xl font-bold text-green-600">{money(totalSpent)}</p>
                        <p className="text-sm text-gray-600">Total Spent</p>
                    </CardContent>
                </Card>
            </div>

            {/* Tier Benefits */}
            {tierBenefits.length > 0 && (
                <Card className="border-2 border-orange-200 bg-orange-50">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                            <Gift className="h-5 w-5 text-orange-600" />
                            Your {tier.name} Tier Benefits
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="grid md:grid-cols-2 gap-3">
                            {tierBenefits.map((benefit) => (
                                <div
                                    key={benefit.id}
                                    className="p-3 rounded-lg bg-white border border-orange-100"
                                >
                                    <p className="font-semibold text-gray-900 text-sm">{benefit.benefit_name}</p>
                                    <p className="text-xs text-gray-600 mt-1">{benefit.benefit_description}</p>
                                </div>
                            ))}
                        </div>
                    </CardContent>
                </Card>
            )}

            {/* Rewards Tabs */}
            <Tabs defaultValue="available" className="w-full">
                <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="available">Available Rewards</TabsTrigger>
                    <TabsTrigger value="redeemed">Redeemed Coupons</TabsTrigger>
                    <TabsTrigger value="history">Points History</TabsTrigger>
                </TabsList>

                {/* Available Rewards Tab */}
                <TabsContent value="available">
                    <Card>
                        <CardHeader>
                            <CardTitle>Available Rewards</CardTitle>
                        </CardHeader>
                        <CardContent>
                            {availableRewards.length === 0 ? (
                                <div className="text-center py-8">
                                    <Gift className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                                    <p className="text-gray-500">No rewards available yet</p>
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    {availableRewards.map((reward) => (
                                        <div
                                            key={reward.id}
                                            className={`flex items-center justify-between p-4 rounded-lg border ${
                                                reward.available 
                                                    ? 'bg-green-50 border-green-200' 
                                                    : 'bg-gray-50 border-gray-200'
                                            }`}
                                        >
                                            <div className="flex items-center gap-3">
                                                <Gift className={`h-6 w-6 ${reward.available ? 'text-green-600' : 'text-gray-400'}`} />
                                                <div>
                                                    <p className="font-semibold">{reward.name}</p>
                                                    <p className="text-sm text-gray-500">{reward.description}</p>
                                                    <p className="text-sm text-gray-600 mt-1">
                                                        {reward.points_required} points • {reward.reward_type === 'percentage_discount' ? `${reward.discount_value}% off` : reward.reward_type === 'fixed_discount' ? `${prefix}${reward.discount_value} off` : reward.reward_type.replace('_', ' ')}
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex gap-2">
                                                <Badge variant={reward.available ? 'default' : 'secondary'}>
                                                    {reward.available ? 'Available' : 'Locked'}
                                                </Badge>
                                                {reward.available && (
                                                    <Button 
                                                        size="sm" 
                                                        className="bg-orange-500 hover:bg-orange-600"
                                                        onClick={() => {
                                                            setSelectedReward(reward);
                                                            setRedeemDialogOpen(true);
                                                        }}
                                                    >
                                                        Redeem
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </TabsContent>

                {/* Redeemed Coupons Tab */}
                <TabsContent value="redeemed">
                    <Card>
                        <CardHeader>
                            <CardTitle>Your Redeemed Coupons</CardTitle>
                        </CardHeader>
                        <CardContent>
                            {redeemCoupons.length === 0 ? (
                                <div className="text-center py-8">
                                    <Gift className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                                    <p className="text-gray-500">No redeemed coupons yet</p>
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    {redeemCoupons.map((coupon) => {
                                        const expired = coupon.expires_at && isExpired(coupon.expires_at);
                                        return (
                                            <div
                                                key={coupon.id}
                                                className={`p-4 rounded-lg border ${
                                                    expired 
                                                        ? 'bg-gray-50 border-gray-200' 
                                                        : 'bg-blue-50 border-blue-200'
                                                }`}
                                            >
                                                <div className="flex items-start justify-between mb-3">
                                                    <div>
                                                        <p className="font-semibold text-gray-900">{coupon.description}</p>
                                                        <p className="text-sm text-gray-600 mt-1">
                                                            {coupon.discount_type === 'percentage' 
                                                                ? `${coupon.discount_value}% off` 
                                                                : `${prefix}${coupon.discount_value} off`}
                                                        </p>
                                                    </div>
                                                    <Badge variant={expired ? 'secondary' : 'default'} className="ml-2">
                                                        {expired ? 'Expired' : 'Active'}
                                                    </Badge>
                                                </div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <code className="bg-white px-3 py-2 rounded font-mono font-bold text-orange-600 text-sm flex-1 border border-gray-200">
                                                        {coupon.code}
                                                    </code>
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => copyCouponCode(coupon.code)}
                                                        disabled={expired}
                                                        className="gap-1"
                                                    >
                                                        <Copy className="h-4 w-4" />
                                                        Copy
                                                    </Button>
                                                </div>
                                                {coupon.expires_at && (
                                                    <p className={`text-xs mt-2 ${expired ? 'text-red-600' : 'text-gray-600'}`}>
                                                        {expired ? 'Expired on' : 'Expires'} {new Date(coupon.expires_at).toLocaleDateString()}
                                                    </p>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </TabsContent>

                {/* Points History Tab */}
                <TabsContent value="history">
                    <Card>
                        <CardHeader>
                            <CardTitle>Points Transaction History</CardTitle>
                        </CardHeader>
                        <CardContent>
                            {pointsHistory.length === 0 ? (
                                <div className="text-center py-8">
                                    <TrendingUp className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                                    <p className="text-gray-500">No transaction history yet</p>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {pointsHistory.map((transaction) => {
                                        const isExpired = transaction.is_expired;
                                        const isRedeemed = transaction.transaction_type === 'redeemed';
                                        // Adds to the balance: earned, or a correction that adds points.
                                        const isEarned = transaction.transaction_type === 'earned' || (transaction.transaction_type === 'adjusted' && Number(transaction.points) > 0);
                                        
                                        return (
                                            <div
                                                key={transaction.id}
                                                className="flex items-center justify-between p-3 rounded-lg border bg-gray-50"
                                            >
                                                <div className="flex items-center gap-3">
                                                    {isRedeemed ? (
                                                        <Gift className="h-5 w-5 text-red-600" />
                                                    ) : isExpired ? (
                                                        <AlertCircle className="h-5 w-5 text-gray-400" />
                                                    ) : (
                                                        <CheckCircle2 className="h-5 w-5 text-green-600" />
                                                    )}
                                                    <div>
                                                        <p className="text-sm font-medium text-gray-900">{transaction.description}</p>
                                                        <p className="text-xs text-gray-500">
                                                            {new Date(transaction.created_date).toLocaleDateString()} {new Date(transaction.created_date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                        </p>
                                                    </div>
                                                </div>
                                                <div className="text-right">
                                                    <p className={`font-semibold ${
                                                        isRedeemed || isExpired ? 'text-red-600' : 'text-green-600'
                                                    }`}>
                                                        {isEarned ? `+${Math.abs(transaction.points)}` : `-${Math.abs(transaction.points)}`}
                                                    </p>
                                                    {isExpired && <p className="text-xs text-gray-500">Expired</p>}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>

            {/* How to Earn */}
            <Card>
                <CardHeader>
                    <CardTitle>How to Earn Points</CardTitle>
                </CardHeader>
                <CardContent>
                    <ul className="space-y-2 text-sm">
                        <li className="flex items-center gap-2">
                            <span className="w-2 h-2 bg-orange-500 rounded-full"></span>
                            <span>Earn {pointsPerPound} points for every {prefix}1 spent</span>
                        </li>
                        {firstOrderBonus > 0 && (
                            <li className="flex items-center gap-2">
                                <span className="w-2 h-2 bg-orange-500 rounded-full"></span>
                                <span>Get {firstOrderBonus} bonus points on your first order</span>
                            </li>
                        )}
                        {referralBonus > 0 && (
                            <li className="flex items-center gap-2">
                                <span className="w-2 h-2 bg-orange-500 rounded-full"></span>
                                <span>Earn {referralBonus} points for every friend you refer</span>
                            </li>
                        )}
                        {minOrderValue > 0 && (
                            <li className="flex items-center gap-2">
                                <span className="w-2 h-2 bg-orange-500 rounded-full"></span>
                                <span>Minimum order value: {money(minOrderValue)}</span>
                            </li>
                        )}
                    </ul>
                </CardContent>
            </Card>
        </div>
    );
}