import React from 'react';
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';

export function FooterLink({ page, children }) {
    return (
        <li>
            <Link to={createPageUrl(page)} className="inline-flex items-center min-h-[44px] md:min-h-[32px] text-sm hover:text-white hover:underline underline-offset-4">
                {children}
            </Link>
        </li>
    );
}

export default function FooterLinks({ title, className = '', children }) {
    const id = `footer-${title.toLowerCase().replace(/\W+/g, '-')}`;
    return (
        <nav aria-labelledby={id} className={className}>
            <h2 id={id} className="font-semibold text-white">{title}</h2>
            <ul className="mt-1 md:mt-2">{children}</ul>
        </nav>
    );
}
