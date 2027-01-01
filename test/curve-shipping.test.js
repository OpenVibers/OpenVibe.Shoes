'use strict';

/**
 * The size-price curve counted a missing shipping as $0 while its table and bars said "Lowest all-in" (12-28, UI
 * notes #1339 and #2226). A size whose lowest offer states no shipping now reads "at least $X, plus shipping"; the
 * table and bars say "all-in" only when every size's lowest offer states its shipping.
 */
const { check, done, assert, equal } = require('./helpers/check');
const { testDb } = require('./helpers/db');
const { createStore } = require('../server/db');
const { createCatalogue } = require('../server/catalogue');
const views = require('../server/views');

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

(async () => {
    const test = await testDb();
    const clock = Date.parse('2026-12-28T12:00:00Z');
    const s = createStore(test.db, { now: () => clock });
    const c = createCatalogue(s, { staleHours: 48 });
    const offer = (o) => c.upsertOffer({
        source: 'deals', title: 'Nike Air Max 90 Running Shoe', modelName: 'Air Max 90', brand: 'Nike', store: 'shop.example',
        url: `https://shop.example/${o.sourceId}`, condition: 'new', checkedAt: new Date(clock).toISOString(), ...o,
    });

    try {
        // Size 9: $80 with no shipping stated is below the $95 + $5 that is really all-in.
        await offer({ sourceId: 'nine-unknown', size: '9', price: '80.00', shipping: null });
        await offer({ sourceId: 'nine-known', size: '9', price: '95.00', shipping: '5.00', store: 'other.example' });
        // Size 10: stated shipping is the lowest.
        await offer({ sourceId: 'ten-known', size: '10', price: '90.00', shipping: '0.00' });
        await offer({ sourceId: 'ten-unknown', size: '10', price: '120.00', shipping: null });
        // Size 11: a tie: $100 with no shipping stated and $94 + $6. There is a real $100 all-in, so it is all-in.
        await offer({ sourceId: 'eleven-unknown', size: '11', price: '100.00', shipping: null });
        await offer({ sourceId: 'eleven-known', size: '11', price: '94.00', shipping: '6.00', store: 'other.example' });
        const model = await c.modelBySlug('nike-air-max-90');
        const curve = await c.curve(model.id);
        const at = (size) => curve.points.find((p) => p.size === size);

        await check('curve: each size says whether its lowest offer stated its shipping', () => {
            equal(curve.points.map((p) => p.size), ['9', '10', '11']);
            equal(at('9').min_price, 80);
            equal(at('9').min_shipping_known, false, 'the $80 states no shipping');
            equal(at('10').min_price, 90);
            equal(at('10').min_shipping_known, true, 'stated free shipping of $0.00 is all-in');
            equal(at('11').min_price, 100);
            equal(at('11').min_shipping_known, true, 'a tie goes to the offer with stated shipping');
        });

        await check('the table: "at least $80.00 plus shipping", never "all-in" over it', () => {
            const html = views.shoe({ model: { ...model, slug: 'nike-air-max-90' }, offers: [], history: [], curve, facts: [] });
            const table = /<caption>Lowest [^<]*price per size[\s\S]*?<\/table>/.exec(html);
            assert(table, 'the curve table is on the page');
            const words = text(table[0]);
            assert(/9 at least \$80\.00 plus shipping/.test(words), `size 9 says plus shipping: ${words}`);
            assert(/10 \$90\.00 /.test(words) && !/10 at least/.test(words), 'size 10 is all-in');
            assert(/11 \$100\.00 /.test(words) && !/11 at least/.test(words), 'size 11 is all-in');
            assert(!/all-in/.test(words), 'not every size is all-in, so the table does not say all-in');
        });

        await check('the bars: "plus shipping" under the size without stated shipping', () => {
            const bars = views.curveBars(curve);
            const points = bars.split('role="listitem"').slice(1);
            equal(points.length, 3);
            assert(text(points[0]).includes('$80.00 plus shipping'), 'size 9 bar says plus shipping');
            assert(!points[1].includes('plus shipping') && !points[2].includes('plus shipping'), 'sizes 10 and 11 do not');
            assert(!bars.includes('aria-label="Lowest all-in price by size"'), 'the list is not named all-in');
        });

        await check('every size stated: the table and bars say all-in', () => {
            const known = { ...curve, points: curve.points.filter((p) => p.min_shipping_known) };
            assert(views.curveBars(known).includes('aria-label="Lowest all-in price by size"'));
            assert(!views.curveBars(known).includes('plus shipping'));
        });

        await check('a point without the field (an old caller) is not read as all-in', () => {
            const bars = views.curveBars({ points: [{ size: '9', min_price: 90, vs_median_percent: null }], median: 90 });
            assert(bars.includes('plus shipping'), 'unknown stays unknown');
        });
    } finally {
        await test.close();
    }
    done();
})();
