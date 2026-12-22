import React from 'react';
import FooterLinks, { FooterLink } from './FooterLinks';

/** Footer on a shop's own domain: the shop's details first, MealDrop only as a credit. */
export default function ShopFooter({ restaurant }) {
    return (
        <footer className="mt-12 bg-stone-900 text-stone-300">
            <div className="max-w-6xl mx-auto px-4 pt-10 pb-8">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-8">
                    <div className="col-span-2">
                        {restaurant && (
                            <>
                                <p className="text-xl font-bold text-white">{restaurant.name}</p>
                                {restaurant.address && <address className="mt-2 not-italic text-sm leading-relaxed max-w-xs">{restaurant.address}</address>}
                                {restaurant.phone && (
                                    <a href={`tel:${String(restaurant.phone).replace(/[^\d+]/g, '')}`} className="inline-flex items-center min-h-[44px] text-sm text-white underline underline-offset-4">
                                        {restaurant.phone}
                                    </a>
                                )}
                            </>
                        )}
                        <p className="mt-2 text-sm"><strong className="font-semibold text-white">Food allergy?</strong> Speak to us before you order.</p>
                    </div>
                    <FooterLinks title="Your account">
                        <FooterLink page="Orders">Track an order</FooterLink>
                        <FooterLink page="CustomerProfile">Your profile</FooterLink>
                    </FooterLinks>
                    <FooterLinks title="Help">
                        <FooterLink page="Messages">Contact us</FooterLink>
                        <FooterLink page="PrivacyPolicy">Privacy policy</FooterLink>
                        <FooterLink page="TermsOfService">Terms of service</FooterLink>
                        <FooterLink page="CookiesPolicy">Cookies policy</FooterLink>
                    </FooterLinks>
                </div>
                <p className="mt-8 pt-6 border-t border-stone-800 text-sm text-stone-400">
                    Online ordering by{' '}
                    <a href="https://business.mealdrop.co.uk" target="_blank" rel="noopener" className="underline underline-offset-4 hover:text-white">MealDrop</a>
                </p>
            </div>
        </footer>
    );
}
