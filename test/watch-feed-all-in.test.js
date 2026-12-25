'use strict';

/**
 * The price a Watch polls (GET /api/v1/shoes/:slug/price) counts only fresh offers whose store stated its shipping
 * (12-23, UI notes #1339 and #2227). Before, an offer with the shipping not stated was read as if shipping were free,
 * and a quote days old still counted, so "below $X all-in" could fire on a price nobody can pay.
 */
const { check, done, assert, equal } = require('./helpers/check');
const { testDb } = require('./helpers/db');
const { createStore } = require('../server/db');
const { createCatalogue } = require('../server/catalogue');
const views = require('../server/views');

(async () => {
    const test = await testDb();
    let clock = Date.parse('2026-12-20T12:00:00Z');
    const s = createStore(test.db, { now: () => clock });
    const c = createCatalogue(s, { staleHours: 48 });
    const offer = (o) => c.upsertOffer({
        source: 'deals', title: 'Nike Air Max 90 Running Shoe', modelName: 'Air Max 90', brand: 'Nike', store: 'shop.example',
        url: `https://shop.example/${o.sourceId}`, condition: 'new', size: '10.5', checkedAt: new Date(clock).toISOString(), ...o,
    });

    try {
        await check('unknown shipping never becomes free in the Watch price', async () => {
            await offer({ sourceId: 'known', price: '100.00', shipping: '6.00' });
            await offer({ sourceId: 'unknown', price: '80.00', shipping: null });
            const model = await c.modelBySlug('nike-air-max-90');
            const out = await c.priceFor(model.id, { size: '10.5', condition: 'new' });
            equal(out.price, 106, 'the lowest all-in with stated shipping, not the $80 listed price');
            equal(out.offers, 1);
            equal(out.listed_without_shipping, 80, 'the unknown-shipping offer is beside the price, not in it');
            equal(out.offers_without_shipping, 1);
        });

        await check('only shipping not stated: no price, not a free-shipping price', async () => {
            await offer({ sourceId: 'only-unknown', price: '50.00', shipping: null, size: '9' });
            const model = await c.modelBySlug('nike-air-max-90');
            const out = await c.priceFor(model.id, { size: '9' });
            equal(out.price, null);
            equal(out.listed_without_shipping, 50);
            equal(out.checked_at, null, 'no check time for a price that is not there');
        });

        await check('a stated free shipping of 0.00 counts as all-in', async () => {
            await offer({ sourceId: 'free', price: '90.00', shipping: '0.00', size: '11' });
            const model = await c.modelBySlug('nike-air-max-90');
            equal((await c.priceFor(model.id, { size: '11' })).price, 90);
        });

        await check('the clock moves on: a quote past the stale window leaves the price', async () => {
            const model = await c.modelBySlug('nike-air-max-90');
            clock += 72 * 3600_000;
            await offer({ sourceId: 'today', price: '120.00', shipping: '5.00' });
            const out = await c.priceFor(model.id, { size: '10.5', condition: 'new' });
            equal(out.price, 125, 'the stale $106 is not today\'s price');
            equal(out.stale_offers, 2);
            equal(out.listed_without_shipping, null, 'the stale unknown-shipping offer is not current either');
        });

        await check('the form says which offers the alert counts', async () => {
            const html = views.watchForm({ model: { slug: 'nike-air-max-90' }, sizes: ['10.5'], signedIn: true, next: '/shoe/nike-air-max-90' });
            assert(html.includes('Only fresh offers that state their shipping count'), 'the scope is on the form');
            assert(html.includes('never sets off the alert'), 'unknown shipping does not alert');
        });
    } finally {
        await test.close();
    }

    // The HTTP feed itself, on a booted app (the URL a Watch actually polls).
    const { boot } = require('./helpers/boot');
    // The fixture's offers were checked on 10-31; on today's clock they would all be stale and out of the Watch price.
    const t = await boot({ now: () => Date.parse('2026-10-31T22:00:00Z') });
    try {
        await t.ctx.jobs.offers.runOnce({ pages: 2 });
        await check('GET /api/v1/shoes/:slug/price says its basis and keeps unknown shipping apart', async () => {
            const shoes = (await t.get('/api/v1/shoes?limit=100')).json().shoes;
            for (const shoe of shoes) {
                const page = (await t.get(`/api/v1/shoes/${shoe.slug}`)).json();
                const feed = (await t.get(`/api/v1/shoes/${shoe.slug}/price`)).json();
                equal(feed.price_basis, 'all_in_stated_shipping');
                const counted = page.offers.filter((o) => o.shipping_known && !o.stale && o.all_in != null).map((o) => o.all_in);
                equal(feed.price, counted.length ? Math.min(...counted) : null, `${shoe.slug}: the feed price`);
                const listed = page.offers.filter((o) => !o.shipping_known && !o.stale && o.price != null).map((o) => o.price);
                equal(feed.listed_without_shipping, listed.length ? Math.min(...listed) : null, `${shoe.slug}: listed apart`);
            }
            // adidas Samba OG: $100.00 with the shipping not stated. Watched below $101, it must not fire.
            const samba = (await t.get('/api/v1/shoes/adidas-samba-og/price?size=10.5&condition=new')).json();
            equal(samba.price, null, 'Samba: no all-in price');
            equal(samba.listed_without_shipping, 100, 'Samba: listed $100, plus shipping');
            equal((await t.get('/api/v1/shoes/nike-air-max-90/price')).json().price, 89.95, 'Air Max 90: stated free shipping');
        });
    } finally {
        await t.close();
    }
    done();
})();
