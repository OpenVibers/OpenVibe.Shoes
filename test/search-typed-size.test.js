'use strict';

/**
 * The home search's first hint is "Nike Pegasus, size 10", and a tapped hint is submitted as it is, as `q`. /shoes
 * searched that whole string as one substring of a single field, so it found nothing although Pegasus shoes were in
 * the catalogue (PR #485 review). A trailing ", size N" now goes to the size filter and the remaining words are each
 * matched across brand, model and name.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');
const parse = require('../server/domain/parse');
const { home } = require('../server/views');

(async () => {
    const t = await boot();
    try {
        const c = t.ctx.catalogue;
        const now = new Date().toISOString();
        const offer = (o) => c.upsertOffer({
            source: 'deals', brand: 'Nike', store: 'shop.example', condition: 'new', checkedAt: now,
            url: `https://shop.example/${o.sourceId}`, price: '120.00', shipping: '0.00', ...o,
        });
        // The model's name is its title ("Pegasus 41"), the brand "Nike": no single field holds "Nike Pegasus".
        await offer({ sourceId: 'peg41-10', title: 'Nike Pegasus 41 Running Shoe', modelName: 'Pegasus 41', size: '10' });
        await offer({ sourceId: 'peg41-9', title: 'Nike Pegasus 41 Running Shoe', modelName: 'Pegasus 41', size: '9' });
        await offer({ sourceId: 'peg40-9', title: 'Nike Pegasus 40 Running Shoe', modelName: 'Pegasus 40', size: '9' });
        await offer({ sourceId: 'am90-10', title: 'Nike Air Max 90', modelName: 'Air Max 90', size: '10' });
        const hint = String(home({ facets: {}, now: Date.now() })).match(/data-ov-typed="([^"]*)"/)[1].split('|')[0];

        await check('parse: a trailing ", size N" is the size, the rest is the search', () => {
            equal(hint, 'Nike Pegasus, size 10', 'the home hint this test is about');
            equal(parse.searchOf('Nike Pegasus, size 10'), { q: 'Nike Pegasus', size: '10' });
            equal(parse.searchOf('Samba OG size 10.5c'), { q: 'Samba OG', size: '10.5C' });
            equal(parse.searchOf('Pegasus'), { q: 'Pegasus', size: null });
            equal(parse.searchOf('New Balance 990'), { q: 'New Balance 990', size: null });
            equal(parse.searchOf('size 10'), { q: null, size: '10' });
            equal(parse.searchWords('Nike Pegasus'), ['Nike', 'Pegasus']);
        });

        await check('catalogue: "Nike Pegasus" matches brand and model together', async () => {
            const found = await c.listShoes({ q: 'Nike Pegasus', size: '10' });
            equal(found.map((m) => m.model), ['Pegasus 41']);
            equal(await c.countShoes({ q: 'Nike Pegasus', size: '10' }), 1);
            equal((await c.listShoes({ q: 'Nike Pegasus', sort: 'name' })).map((m) => m.model), ['Pegasus 40', 'Pegasus 41']);
            equal((await c.listShoes({ q: 'Air Max 90' })).map((m) => m.model), ['Air Max 90'], 'a multi-word model still matches');
        });

        await check('GET /shoes?q=<the first hint> lists the Pegasus with a size 10 offer', async () => {
            const res = await t.get(`/shoes?q=${encodeURIComponent(hint)}`);
            equal(res.status, 200);
            const h = res.text;
            assert(/1 model for “Nike Pegasus”/.test(h), 'one model for the words, not zero for the whole string');
            assert(h.includes('Pegasus 41'), 'the Pegasus 41 is listed');
            assert(!h.includes('Pegasus 40') && !h.includes('Air Max 90</'), 'only the Pegasus that has size 10');
            assert(/<option value="10" selected>/.test(h), 'the size filter shows size 10');
        });

        await check('a size chosen in the filter wins over one typed in the box', async () => {
            const res = await t.get(`/shoes?q=${encodeURIComponent(hint)}&size=9`);
            assert(/2 models for “Nike Pegasus”/.test(res.text), 'both Pegasus models have size 9');
        });

        await check('padded query: 80 spaces then "Pegasus" keeps Pegasus on the page and in the API', async () => {
            // Chrome's native GET sends the pasted spaces as they are; trimming after the 80-character cap left
            // only spaces, so the page emptied the box and dropped the filter (PR #485 review, C1).
            const padded = encodeURIComponent(`${' '.repeat(80)}Pegasus`);
            const page = await t.get(`/shoes?q=${padded}`);
            equal(page.status, 200);
            assert(/2 models for “Pegasus”/.test(page.text), 'the two Pegasus models, not the whole catalogue');
            assert(/<input type="search" name="q" value="Pegasus"/.test(page.text), 'the box keeps Pegasus');
            assert(!page.text.includes('Air Max 90</'), 'the filter is not dropped');
            const api = (await t.get(`/api/v1/shoes?q=${padded}`)).json();
            equal(api.total, 2, 'the API agrees with the page');
            equal(api.filters.q, 'Pegasus');
            const plain = await t.get('/shoes?q=Pegasus');
            assert(/2 models for “Pegasus”/.test(plain.text), 'plain Pegasus is unchanged');
        });

        await check('GET /api/v1/shoes?q=<the first hint> finds the Pegasus in size 10', async () => {
            const res = await t.get(`/api/v1/shoes?q=${encodeURIComponent(hint)}`);
            equal(res.status, 200);
            const body = res.json();
            equal(body.shoes.map((m) => m.model), ['Pegasus 41']);
            equal(body.total, 1);
            equal(body.filters.q, 'Nike Pegasus');
            equal(body.filters.size, '10');
        });
    } finally {
        await t.close();
    }
    done();
})();
