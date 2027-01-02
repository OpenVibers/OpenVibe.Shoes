'use strict';

/**
 * The site summary is one shared constant, so a page cannot show two different
 * site descriptions in its JSON-LD. Previously the same literal lived in both
 * server/render/layout.js (SUMMARY, for the page fallback and the WebSite node)
 * and server/http/discovery.js (DESCRIPTION, for the home SoftwareApplication
 * and WebPage nodes and the llms summaries): editing one left the other behind.
 *   node test/site-summary-shared.test.js
 */
const { check, done, assert, equal } = require('./helpers/check');
const { SUMMARY, siteJsonLd, renderPage } = require('../server/render/layout');
const { DESCRIPTION, homeJsonLd } = require('../server/http/discovery');

const config = { baseUrl: 'https://open.shoes' };
const descriptionsOf = (nodes) => nodes.flatMap((n) => (Array.isArray(n['@graph']) ? n['@graph'] : [n]))
    .map((n) => n.description).filter((d) => d !== undefined);
const metaOf = (html, name) => ((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

(async () => {
    await check('discovery and the layout serve one shared summary constant, so JSON-LD shows one site description', () => {
        assert(typeof SUMMARY === 'string' && SUMMARY.length > 0, 'the layout exports the shared summary constant');
        equal(DESCRIPTION, SUMMARY, 'discovery serves the layout summary, not its own literal');
        equal(siteJsonLd(config.baseUrl).description, SUMMARY, 'the WebSite node carries the shared summary');
        const described = descriptionsOf([].concat(homeJsonLd(config)));
        assert(described.length >= 3, 'home JSON-LD describes the site more than once');
        equal([...new Set(described)], [SUMMARY], 'every home JSON-LD description is the shared summary');
        equal(metaOf(String(renderPage({ config, index: true, viewer: { kind: 'anonymous' }, path: '/', body: '<p>x</p>' })), 'description'), SUMMARY, 'the layout fallback description is the shared summary');
    });
    done();
})().catch((e) => { console.error(e); process.exit(1); });
