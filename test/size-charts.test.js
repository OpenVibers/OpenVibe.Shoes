'use strict';

/**
 * Plan 218: one shoe size on the maker's own cited chart. /sizes and GET /api/v1/sizes/convert?brand=nike read the
 * same chart; every answer names its source and check day and is marked an estimate, never a confirmed fit or stock.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');
const { sizeConvert, SHOE_CHARTS } = require('../server/product-catalog');

(async () => {
    const t = await boot();
    try {
        await check('Nike’s chart: one size in every system, cited, marked an estimate', () => {
            const out = sizeConvert({ brand: 'nike', system: 'us-men', size: '9' });
            const at = Object.fromEntries(out.conversions.map((c) => [c.system, c.size]));
            // Nike's men's chart as read on 2026-12-23: US men 9 = US women 10.5 = UK 8 = EU 42.5 = CM 27, foot 10 5/16 in.
            equal(at, { 'us-women': '10.5', uk: '8', eu: '42.5', cm: '27' });
            equal(out.columns[0].foot_length_in, '10 5/16');
            equal(out.source.url, 'https://www.nike.com/size-fit/mens-footwear');
            equal(out.source.checked, '2026-12-23');
            equal([out.basis, out.fit_confirmed, out.stock_checked, out.other_brands], ['estimate', false, false, 'not_held']);
            for (const s of Object.values(SHOE_CHARTS.nike.systems).filter((x) => x.label !== 'US kids')) equal(s.sizes.length, SHOE_CHARTS.nike.footLengthIn.length);
        });
        await check('a size the chart lists twice gives both; one it lacks gives none; nonsense is refused', () => {
            const uk6 = sizeConvert({ brand: 'nike', system: 'uk', size: '6' });
            equal(uk6.ambiguous, true);
            equal(uk6.columns.map((c) => c.sizes.find((s) => s.system === 'us-men').size), ['6.5', '7']);
            equal(sizeConvert({ brand: 'nike', system: 'us-kids', size: '5Y' }).conversions.find((c) => c.system === 'us-men').size, '5');
            equal(sizeConvert({ brand: 'nike', system: 'us-men', size: '30' }).conversions, []);
            for (const bad of [{ system: 'mars', size: '9' }, { system: 'us-men', size: 'nine' }, { system: 'us-men', size: '' }, { system: '__proto__', size: '9' }]) {
                equal(sizeConvert({ brand: 'nike', ...bad }), null, JSON.stringify(bad));
            }
            equal(sizeConvert({ brand: '__proto__', system: 'men', size: '9' }), null);
            equal(sizeConvert({ system: 'women', size: '8' }).basis, 'estimate', 'the sock chart is an estimate too');
        });
        await check('GET /api/v1/sizes/convert?brand=nike answers from the chart; a bad system is a 400', async () => {
            const res = await t.get('/api/v1/sizes/convert?brand=nike&system=eu&size=42.5');
            equal(res.status, 200, res.text);
            const body = res.json();
            equal(body.conversions.find((c) => c.system === 'us-men').size, '9');
            equal([body.basis, body.fit_confirmed, body.stock_checked], ['estimate', false, false]);
            equal((await t.get('/api/v1/sizes/convert?brand=nike&system=men&size=9')).status, 400);
        });
        await check('/sizes: the form, then the sizes, the source and the three marks', async () => {
            const blank = await t.get('/sizes');
            equal(blank.status, 200);
            assert(blank.text.includes('action="/sizes"') && blank.text.includes('<option value="us-men">US men</option>'), 'the form');
            assert(!blank.text.includes('Fit not confirmed.'), 'no result before a size is asked');
            assert(blank.text.includes('index, follow'), 'the bare page is indexed');
            const res = await t.get('/sizes?brand=nike&system=us-men&size=9');
            equal(res.status, 200);
            const h = res.text;
            assert(h.includes('US men 9 on Nike’s chart'), 'the heading names the size and the chart');
            assert(h.includes('<th scope="row">EU</th><td>42.5</td>') && h.includes('<th scope="row">UK</th><td>8</td>'), 'the other systems');
            assert(h.includes('<b>Estimate.</b>') && h.includes('<b>Fit not confirmed.</b>') && h.includes('<b>Stock not checked.</b>'), 'estimate apart from fit and stock');
            assert(h.includes('href="https://www.nike.com/size-fit/mens-footwear"') && h.includes('checked 2026-12-23'), 'the source and its day');
            assert(h.includes('noindex, follow'), 'an answered page is not indexed');
            const twice = await t.get('/sizes?brand=nike&system=uk&size=6');
            assert(twice.text.includes('lists UK 6 at 2 sizes'), 'a shared size says so');
            const none = await t.get('/sizes?brand=nike&system=us-men&size=30');
            assert(none.text.includes('Nike’s chart has no US men 30.') && !none.text.includes('<b>Estimate.</b>'), 'a missing size is said plainly');
            const bad = await t.get('/sizes?brand=other&system=%3Cscript%3E&size=%22%3E%3Cb%3E');
            equal(bad.status, 200);
            assert(bad.text.includes('Pick a size system') && !bad.text.includes('"><b>'), 'bad input is refused and escaped');
        });
        await check('the sitemap lists /sizes', async () => {
            const map = await t.get('/sitemap.xml');
            assert(map.text.includes('/sizes</loc>'), 'sitemap entry');
        });
    } finally {
        await t.close();
    }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
