'use strict';

/**
 * Every indexed page names its site once, the way the page shows it: one WebSite, "Open.Shoes" at
 * https://open.shoes/#site. Host's browser check (jsonld, 12-29) failed /shoes, /drops, /laces, /lace-length, /sizes and
 * every /shoe/ page on "WebSite: OpenVibe.Shoes": those pages named no site, so the shared head filled one in from the
 * network directory under a name no page shows, and the home's own said https://open.shoes#site, a second site.
 * The names are judged by the browser check's own helpers, on the HTML a crawler reads.
 *   node test/site-name-jsonld.test.js
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');
const { jsonLdEntities, visibleIn } = require('openvibe-shared/browser-harness');

const blocksOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const nodesOf = (blocks) => blocks.map((b) => JSON.parse(b)).flat().flatMap((d) => (Array.isArray(d['@graph']) ? d['@graph'] : [d]));
const textOf = (html) => html.replace(/<(script|style|title)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');

(async () => {
    const t = await boot();
    try {
        await t.ctx.jobs.offers.runOnce({ pages: 2 });
        await t.ctx.jobs.drops.runOnce();
        const site = String(t.config.baseUrl).replace(/\/+$/, '');
        for (const path of ['/', '/shoes', '/drops', '/laces', '/lace-length', '/sizes', '/shoe/nike-air-max-90']) {
            await check(`${path}: one WebSite, Open.Shoes, and the page shows it`, async () => {
                const res = await t.get(path);
                equal(res.status, 200);
                const blocks = blocksOf(res.text);
                const sites = nodesOf(blocks).filter((n) => [].concat(n['@type'] || []).includes('WebSite'));
                equal(sites.map((n) => [n.name, n['@id']]), [['Open.Shoes', `${site}/#site`]], 'the site, named once');
                const text = textOf(res.text);
                const missing = jsonLdEntities(blocks).entities.filter((e) => !visibleIn(e, { text, title: '' }, text));
                equal(missing, [], 'every structured-data name is on the page');
            });
        }
        await check('the home page is part of the same site', async () => {
            const nodes = nodesOf(blocksOf((await t.get('/')).text));
            const page = nodes.find((n) => n['@type'] === 'WebPage');
            equal(page.isPartOf, { '@id': `${site}/#site` });
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
