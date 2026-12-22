import React from 'react';
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { useCuisines } from '@/hooks/useCuisines';
import FooterLinks, { FooterLink } from './FooterLinks';
import { COMPANY_LINE, COMPANY_NAME, MEALDROP_LOGO } from '@/lib/company';
import FooterBusinessBand from './FooterBusinessBand';

/** Footer for MealDrop's own pages. A shop's menu page shows ShopFooter instead. */
export default function SiteFooter() {
    const { cuisines } = useCuisines();
    const year = new Date().getFullYear();

    return (
        <footer className="bg-stone-900 text-stone-300">
            <FooterBusinessBand />
            <div className="max-w-6xl mx-auto px-4 pt-10 pb-8">
                <div className="grid grid-cols-2 md:grid-cols-12 gap-x-6 gap-y-8">
                    <div className="col-span-2 md:col-span-4">
                        <Link to={createPageUrl('Home')} className="inline-flex items-center gap-3 rounded-lg">
                            <img src={MEALDROP_LOGO} alt="" width="40" height="40" loading="lazy" className="w-10 h-10 rounded-xl" />
                            <span className="text-xl font-bold text-white">MealDrop</span>
                        </Link>
                        <p className="mt-3 max-w-xs text-sm leading-relaxed">
                            Your favourite local restaurants, delivered to your door.
                        </p>
                        <p className="mt-4 max-w-xs text-sm leading-relaxed">
                            <strong className="font-semibold text-white">Food allergy?</strong>{' '}
                            Speak to the restaurant before you order.
                        </p>
                    </div>

                    {cuisines.length > 0 && (
                        <nav aria-labelledby="footer-cuisines" className="col-span-2 md:col-span-4">
                            <h2 id="footer-cuisines" className="font-semibold text-white">Order by cuisine</h2>
                            <ul className="mt-3 flex flex-wrap gap-2">
                                {cuisines.map((c) => (
                                    <li key={c.name}>
                                        <Link
                                            to={`${createPageUrl('Home')}?cuisine=${encodeURIComponent(c.name)}`}
                                            onClick={() => window.scrollTo({ top: 0 })}
                                            className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-full bg-stone-800 text-sm text-stone-100 hover:bg-stone-700 transition-colors"
                                        >
                                            <span aria-hidden="true">{c.emoji}</span>{c.name}
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </nav>
                    )}

                    <FooterLinks title="Your account" className="md:col-span-2">
                        <FooterLink page="Orders">Track an order</FooterLink>
                        <FooterLink page="Favorites">Favourites</FooterLink>
                        <FooterLink page="CustomerProfile">Your profile</FooterLink>
                    </FooterLinks>
                    <FooterLinks title="Help" className="md:col-span-2">
                        <FooterLink page="Messages">Contact us</FooterLink>
                        <FooterLink page="PrivacyPolicy">Privacy policy</FooterLink>
                        <FooterLink page="TermsOfService">Terms of service</FooterLink>
                        <FooterLink page="CookiesPolicy">Cookies policy</FooterLink>
                    </FooterLinks>
                </div>
                <div className="mt-8 pt-6 pr-16 md:pr-0 border-t border-stone-800 space-y-1.5 text-sm text-stone-400">
                    <p>© {year} {COMPANY_NAME}. All rights reserved.</p>
                    <p>{COMPANY_LINE}</p>
                </div>
            </div>
        </footer>
    );
}
