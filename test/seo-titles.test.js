'use strict';
/**
 * M6-1: one shared home summary (≤160) serves the served home HTML/OG/X, the
 * JSON-LD and both llms summaries; the default title leads with the searched
 * words and carries the brand suffix. The old explicit home description ran
 * 182 characters and the discovery copy 209 — both clipped in snippets.
 */
delete process.env.NODE_USE_ENV_PROXY;
process.env.NO_PROXY = '127.0.0.1,localhost';
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');
const { renderPage } = require('../server/render/layout');
const { DESCRIPTION, homeJsonLd } = require('../server/http/discovery');

const SHARED = "Every shoe, every market, the right price: a page per model with every store's all-in price, price history, the size-price curve and a watch for your size.";
const config = { baseUrl: 'https://open.shoes' };
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const titleOf = (html) => decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
const metaOf = (html, name) => decode((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '');

(async () => {
    const t = await boot();
    try {
        await check('the served home serves the one shared summary and the suffixed searched title', async () => {
            const res = await t.get('/');
            equal(res.status, 200);
            equal(titleOf(res.text), 'Every shoe, every market, the right price · Open.Shoes');
            assert(titleOf(res.text).length <= 60, 'home title fits 60');
            equal(metaOf(res.text, 'description'), SHARED);
            equal(metaOf(res.text, 'og:description'), SHARED);
            equal(metaOf(res.text, 'twitter:description'), SHARED);
            assert(SHARED.length <= 160, `shared summary too long (${SHARED.length})`);
            assert(res.text.includes(SHARED), 'JSON-LD carries the shared summary');
            equal(DESCRIPTION, SHARED);
            assert(JSON.stringify(homeJsonLd(config)).includes(SHARED), 'homeJsonLd carries the shared summary');
        });

        await check('served llms.txt and llms-full.txt carry the shared summary', async () => {
            const llms = await t.get('/llms.txt');
            equal(llms.status, 200);
            assert(llms.text.includes(`> ${SHARED}`), 'llms.txt summary is the shared summary');
            assert(llms.text.includes('## Command line'), 'llms.txt has a Command line section');
            assert(llms.text.includes(`curl -fsS "https://open.shoes/api/v1/shoes?q=air+max" | jq '.shoes | length'`));
            assert(llms.text.includes(`curl -fsS "https://open.shoes/api/v1/drops" | jq '.drops | length'`));
            assert(llms.text.includes(`curl -fsS -H "Accept: text/markdown" "https://open.shoes/shoes" | head -20`));
            assert(llms.text.indexOf('## Command line') < llms.text.indexOf('## Optional'), 'command line comes before Optional');
            const full = await t.get('/llms-full.txt');
            equal(full.status, 200);
            assert(full.text.includes(SHARED), 'llms-full carries the shared summary');
        });

        await check('layout defaults match the served home head', async () => {
            const html = String(renderPage({ config, index: true, viewer: { kind: 'anonymous' }, path: '/', body: '<p>x</p>' }));
            equal(titleOf(html), 'Every shoe, every market, the right price · Open.Shoes');
            equal(metaOf(html, 'description'), SHARED);
        });
    } finally {
        await t.close?.();
    }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
