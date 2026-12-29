'use strict';

/**
 * Crawl artifacts for open.shoes: robots.txt, sitemap.xml, llms.txt and llms-full.txt. The model pages, the
 * catalogue and the drops are for search engines and AI crawlers; sign-in, the API, account pages and the internal
 * route are not. A sitemap lists every model Shoes knows (up to 100 in the artifact; the API pages the rest).
 */
const fs = require('fs');
const path = require('path');
const seo = require('openvibe-shared/seo');
const parse = require('../domain/parse');
const cache = require('openvibe-shared/cache-policy');
const { asyncRouter } = require('./router');
const { siteJsonLd } = require('../render/layout');

const SITE_NAME = 'Open.Shoes';
const HOST = 'open.shoes';
// The one home summary: JSON-LD, both llms summaries, the served home route
// and the layout fallback (identical literal there, pinned by test) all serve this.
const DESCRIPTION = "Every shoe, every market, the right price: a page per model with every store's all-in price, price history, the size-price curve and a watch for your size.";
const DISALLOW = ['/auth/', '/api/', '/internal', '/metrics', '/watches', '/track'];

function siteUpdated() {
    try { return String(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'STATUS.json'), 'utf8')).updated || '').slice(0, 10) || null; } catch { return null; }
}

function homeJsonLd(config) {
    const site = String(config.baseUrl || `https://${HOST}`).replace(/\/+$/, '');
    return [
        // The same node every other page names its site with (render/layout.js).
        siteJsonLd(site),
        seo.jsonLd.softwareApp({ name: SITE_NAME, url: site, description: DESCRIPTION, category: 'ShoppingApplication', keywords: 'shoes, sneakers, all-in price, price history, size price, drops calendar, price watch, open data' }),
        seo.jsonLd.webPage({ name: SITE_NAME, url: `${site}/`, description: DESCRIPTION, siteUrl: `${site}/` }),
    ];
}

function productJsonLd(config, model, offers, low) {
    const site = String(config.baseUrl || `https://${HOST}`).replace(/\/+$/, '');
    const url = `${site}/shoe/${model.slug}`;
    const prices = offers.map((o) => o.all_in).filter((p) => p != null);
    const out = seo.jsonLd.product({
        // The page's heading names the model (the brand stands beside it): the name says what a reader sees, and the
        // brand is its own field (the browser check, 11-15: "Teva Hydratrek Sandals CT" was not on the page).
        name: model.model,
        url,
        description: `${model.brand} ${model.model}: every store's all-in price, the price history and the size-price curve.`,
        brand: model.brand,
        offers: prices.length ? {
            '@type': 'AggregateOffer',
            priceCurrency: 'USD',
            lowPrice: Math.min(...prices),
            highPrice: Math.max(...prices),
            offerCount: offers.length,
            availability: 'https://schema.org/InStock',
            url,
        } : undefined,
    });
    out['@context'] = 'https://schema.org';
    return out;
}

function publicPages(models = []) {
    const pages = [
        { path: '/', changefreq: 'hourly', priority: 1.0, title: 'Open.Shoes home', text: 'Every shoe, every market, the right price: all-in prices, the price history and the size-price curve.' },
        { path: '/shoes', changefreq: 'hourly', priority: 0.9, title: 'Every shoe', text: 'Search every model by brand, size and condition; every offer is all-in with its store and the time it was checked.' },
        { path: '/drops', changefreq: 'daily', priority: 0.8, title: 'The drops calendar', text: 'Official shoe release dates, each cited to the brand\'s or store\'s own release page, with a reminder on OpenVibe.Today.' },
        { path: '/laces', changefreq: 'monthly', priority: 0.7, title: 'Laces and lacing guides', text: 'Measured shoelace length estimates, sourced formulas and illustrated lacing guides.' },
        { path: '/lace-length', changefreq: 'monthly', priority: 0.7, title: 'Lace length finder', text: 'Estimate length from eyelet count, measured spacing and lacing method.' },
        { path: '/sizes', changefreq: 'monthly', priority: 0.7, title: 'Compare shoe sizes', text: 'One shoe size in every system on the maker’s own cited chart, marked as an estimate, not a confirmed fit or stock.' },
        { path: '/socks', changefreq: 'monthly', priority: 0.7, title: 'Sock sizing by shoe size', text: 'Brand-specific sock size conversion and use/material guidance.' },
        { path: '/care', changefreq: 'monthly', priority: 0.7, title: 'Shoe care by material', text: 'Manufacturer-cited care guidance for shoe upper materials.' },
        { path: '/kids', changefreq: 'monthly', priority: 0.7, title: 'Baby and kids shoe fit guide', text: 'Foot measurement, manufacturer size charts and an optional remeasure reminder.' },
        { path: '/kids/measure', changefreq: 'monthly', priority: 0.6, title: 'Printable foot ruler', text: 'A calibration-checked printable 10 cm ruler and how-to guide.' },
        { path: '/developers', changefreq: 'weekly', priority: 0.6, title: 'The Shoes API', text: 'The open JSON API for shoes, offers, history, curves, drops and watches, and the OpenAPI document.' },
    ];
    for (const m of models) {
        if (!parse.isShoe(m.brand, m.model)) continue;
        pages.push({
            path: `/shoe/${m.slug}`, changefreq: 'daily', priority: 0.8,
            title: `${m.brand} ${m.model}`, text: `${m.brand} ${m.model}: ${m.offer_count} offer${m.offer_count === 1 ? '' : 's'}${m.price_min != null ? `, from $${Number(m.price_min).toFixed(2)} all-in` : ''}.`,
        });
    }
    return pages;
}

function createDiscoveryRoutes(ctx) {
    const { config, catalogue } = ctx;
    const r = asyncRouter();
    const base = () => String(config.baseUrl || `https://${HOST}`).replace(/\/+$/, '');

    r.get('/robots.txt', (_req, res) => {
        res.type('text/plain').set('Cache-Control', cache.htmlHeaders({ maxAge: 3600 }));
        res.send(seo.robotsTxt({ sitemaps: [`${base()}/sitemap.xml`], disallow: DISALLOW }));
    });

    r.get('/sitemap.xml', async (_req, res) => {
        const models = await catalogue.listShoes({ sort: 'recent', limit: 100 });
        const urls = publicPages(models).map((p) => ({ loc: `${base()}${p.path}`, lastmod: siteUpdated() || undefined, changefreq: p.changefreq, priority: p.priority }));
        res.type('application/xml').set('Cache-Control', cache.htmlHeaders({ maxAge: 600 }));
        res.send(seo.sitemapXml(urls));
    });

    const commandLine = () => `## Command line

Public Shoes JSON and Markdown with curl and jq:

\`\`\`sh
curl -fsS "${base()}/api/v1/shoes?q=air+max" | jq '.shoes | length'
curl -fsS "${base()}/api/v1/drops" | jq '.drops | length'
curl -fsS "${base()}/shoes.md" | head -20
\`\`\`
`;
    r.get('/llms.txt', (_req, res) => {
        const pages = publicPages([]);
        res.type('text/plain').set('Cache-Control', cache.htmlHeaders({ maxAge: 600 }));
        const llms = seo.llmsTxt({
            name: SITE_NAME,
            // Each of this site's own pages is linked at its Markdown twin (AGT-5; openvibe-shared 4.108.0 leaves
            // files, /api/ and /.well-known/ paths and other sites' links as they are).
            markdown: true,
            base: base(),
            summary: DESCRIPTION,
            details: 'Public model pages, a public JSON API and an OpenAPI document. No sign-in is needed for the public reads; a price watch and a pasted listing link need a person.',
            sections: [
                { title: 'Pages', links: pages.map((p) => ({ title: p.title, url: `${base()}${p.path}`, note: p.text })) },
                { title: 'API', links: [
                    { title: 'Search shoes', url: `${base()}/api/v1/shoes?q=air+max` },
                    { title: 'One shoe', url: `${base()}/api/v1/shoes/nike-air-max-90` },
                    { title: 'Drops', url: `${base()}/api/v1/drops` },
                    { title: 'Products', url: `${base()}/api/v1/products?kind=shoe` },
                    { title: 'Lace length tool', url: `${base()}/api/v1/tools/lace-length?eyelet_pairs=6` },
                    { title: 'Size conversion', url: `${base()}/api/v1/sizes/convert?brand=darn-tough&system=women&size=8` },
                    { title: 'OpenAPI', url: `${base()}/api/openapi.json` },
                ] },
            ],
            // llmstxt.org's "## Optional": what an agent may skip when it needs a shorter context.
            optional: [
                { title: 'Sitemap', url: `${base()}/sitemap.xml`, note: 'the public pages above, each model page included' },
                { title: 'robots.txt', url: `${base()}/robots.txt` },
                { title: 'llms-full.txt', url: `${base()}/llms-full.txt`, note: 'the pages above in full, as plain text' },
            ],
        });
        const body = llms.includes('\n## Optional\n') ? llms.replace('\n## Optional\n', `\n${commandLine()}\n## Optional\n`) : `${llms}\n${commandLine()}`;
        res.send(body);
    });

    r.get('/llms-full.txt', async (_req, res) => {
        const models = await catalogue.listShoes({ sort: 'recent', limit: 30 });
        const pages = publicPages(models);
        res.type('text/plain').set('Cache-Control', cache.htmlHeaders({ maxAge: 600 }));
        res.send(seo.llmsFull({
            site: SITE_NAME,
            summary: DESCRIPTION,
            base: base(),
            sections: [{ title: 'Pages', pages: pages.map((p) => ({ title: p.title, url: `${base()}${p.path}`, text: p.text })) }],
        }));
    });

    return r;
}

module.exports = { createDiscoveryRoutes, homeJsonLd, productJsonLd, publicPages, SITE_NAME, HOST, DESCRIPTION };
