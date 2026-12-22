import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';

export default function Sitemap() {
    const [sitemap, setSitemap] = useState('');
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        generateSitemap();
        document.querySelector('meta[name="robots"]')?.remove();
    }, []);

    const generateSitemap = async () => {
        try {
            const baseUrl = window.location.origin;
            const restaurants = (await base44.entities.Restaurant.list()).filter((r) => !r.hidden_from_list);

            let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
            xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

            // Homepage
            xml += '  <url>\n';
            xml += `    <loc>${baseUrl}/</loc>\n`;
            xml += '    <changefreq>daily</changefreq>\n';
            xml += '    <priority>1.0</priority>\n';
            xml += '  </url>\n';

            // Each restaurant
            for (const restaurant of restaurants) {
                const lastmod = restaurant.updated_date || restaurant.created_date;

                xml += '  <url>\n';
                xml += `    <loc>${baseUrl}/Restaurant?id=${restaurant.id}</loc>\n`;
                if (lastmod) {
                    xml += `    <lastmod>${new Date(lastmod).toISOString().split('T')[0]}</lastmod>\n`;
                }
                xml += '    <changefreq>weekly</changefreq>\n';
                xml += '    <priority>0.8</priority>\n';
                xml += '  </url>\n';

                // Google Menu
                xml += '  <url>\n';
                xml += `    <loc>${baseUrl}/GoogleMenu?id=${restaurant.id}</loc>\n`;
                if (lastmod) {
                    xml += `    <lastmod>${new Date(lastmod).toISOString().split('T')[0]}</lastmod>\n`;
                }
                xml += '    <changefreq>weekly</changefreq>\n';
                xml += '    <priority>0.7</priority>\n';
                xml += '  </url>\n';
            }

            // Static pages
            const staticPages = [
                { path: '/Orders', priority: '0.6' },
                { path: '/Favorites', priority: '0.5' },
                { path: '/LoyaltyProgram', priority: '0.6' },
                { path: '/PrivacyPolicy', priority: '0.3' },
                { path: '/TermsOfService', priority: '0.3' },
                { path: '/CookiesPolicy', priority: '0.3' }
            ];

            for (const page of staticPages) {
                xml += '  <url>\n';
                xml += `    <loc>${baseUrl}${page.path}</loc>\n`;
                xml += '    <changefreq>monthly</changefreq>\n';
                xml += `    <priority>${page.priority}</priority>\n`;
                xml += '  </url>\n';
            }

            xml += '</urlset>';

            setSitemap(xml);
            setLoading(false);
        } catch (error) {
            console.error('Error generating sitemap:', error);
            setSitemap(`Error: ${error.message}`);
            setLoading(false);
        }
    };

    if (loading) {
        return <div style={{ fontFamily: 'monospace', padding: '20px' }}>Generating sitemap...</div>;
    }

    return (
        <pre style={{ 
            margin: 0, 
            padding: 0, 
            fontFamily: 'monospace', 
            fontSize: '12px',
            whiteSpace: 'pre-wrap',
            wordWrap: 'break-word'
        }}>
            {sitemap}
        </pre>
    );
}