'use strict';

/**
 * Every page: the room's front door (hero, proof, rails, scenes, explore, dev, FAQ, network), the search, one
 * shoe, the drops with a real "remind me" onto Today, a pasted link, the signed-in watches, the developers page,
 * the discovery artifacts and the 404.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');

(async () => {
    const t = await boot();
    try {
        await t.ctx.jobs.offers.runOnce({ pages: 2 });
        await t.ctx.jobs.drops.runOnce();
        const user = t.network.addUser('ada');

        await check('GET /: sc.room with every section from real data', async () => {
            const res = await t.get('/');
            equal(res.status, 200);
            assert(res.headers.get('content-type').includes('text/html'), 'html');
            const h = res.text;
            assert(h.includes('class="ov-room sc-room"'), 'the room wrapper');
            assert(h.includes('data-room="shoes"'), 'the room id');
            assert(h.includes('Every shoe, every market, the right price'), 'the room line');
            assert(h.includes('The biggest price drops today'), 'the drops rail');
            assert(h.includes('Dropping this week'), 'the release rail');
            assert(h.includes('ovk-card-noimg--date'), 'each release shows its day as the cover, not a calendar icon');
            assert(h.includes('Popular models'), 'the popular rail');
            assert(h.includes('The biggest price drops today') && h.includes('ovk-card'), 'kit cards');
            assert(h.includes('A size-price curve') || h.includes('What a size costs'), 'the size scene');
            assert(h.includes('A drop reminder, on Today'), 'the Today scene');
            assert(h.includes('Paste a link, keep the price'), 'the link scene');
            assert(h.includes('For developers'), 'the dev section');
            assert(h.includes('Questions') || h.includes('sc-faq'), 'the FAQ');
            assert(h.includes('Part of OpenVibe'), 'the network section');
            assert(!h.includes('undefined'), 'no undefined in the page');
            assert(h.includes('Open.Shoes') && h.includes('open.shoes'), 'the name and the domain');
        });

        await check('GET /shoes: search, facets and a real card', async () => {
            const res = await t.get('/shoes?brand=Nike');
            equal(res.status, 200);
            assert(res.text.includes('Nike Air Max 90'), 'the model');
            assert(res.text.includes('$89.95'), 'the all-in price');
            assert(res.text.includes('Brand'), 'the brand facet');
            assert(res.text.includes('1 model'), 'the count');
        });

        await check('every structured-data name is on its page (the browser check, 11-15)', async () => {
            const visibleNames = (html) => {
                const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<title[\s\S]*?<\/title>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
                const nodes = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).flat();
                return nodes.filter((n) => n && ['Product', 'HowTo'].includes(n['@type'])).map((n) => [n['@type'], n.name, text.includes(n.name)]);
            };
            const shoe = visibleNames((await t.get('/shoe/nike-air-max-90')).text);
            assert(shoe.length && shoe.every((x) => x[2]), JSON.stringify(shoe));
            const lace = visibleNames((await t.get('/lace-length')).text);
            assert(lace.length && lace.every((x) => x[2]), JSON.stringify(lace));
        });

        await check('GET /shoe/:slug: offers, history, curve, facts and the watch form', async () => {
            const res = await t.get('/shoe/nike-air-max-90');
            equal(res.status, 200);
            const h = res.text;
            assert(h.includes('Nike Air Max 90'), 'the title');
            assert(h.includes('$89.95'), 'the all-in price');
            assert(h.includes('Current prices by store'), 'the offers');
            assert(h.includes('zappos.com'), 'the store');
            assert(h.includes('Price history'), 'the history');
            assert(h.includes('2026-10-31'), 'the snapshot day');
            assert(h.includes('Size-price curve'), 'the curve section');
            assert(h.includes('Not known yet'), 'the honest unknown');
            assert(h.includes('Release dates'), 'the cited releases section');
            assert(h.includes('Medium Olive'), 'the official release colourway');
            assert(h.includes('A price watch needs a person'), 'signed out prompt');
            assert(h.includes('90.00') || h.includes('from list'), 'the list-price drop');
        });

        await check('GET /shoe/:slug signed in: the price-watch form', async () => {
            const res = await t.get('/shoe/nike-air-max-90', { as: user });
            equal(res.status, 200);
            assert(res.text.includes('Set a price alert'), 'the form');
            assert(res.text.includes('name="threshold"'), 'the price input');
        });

        await check('GET /drops: the official calendar and the reminder', async () => {
            const res = await t.get('/drops');
            equal(res.status, 200);
            const h = res.text;
            assert(h.includes('Dropping this week and after'), 'the heading');
            assert(h.includes('Air Max 90'), 'a release');
            assert(h.includes('Nike SNKRS launch calendar'), 'the source');
            assert(h.includes('Never automated entries'), 'the raffle rule');
            assert(h.includes('Sign in to be reminded'), 'signed out prompt');
        });

        await check('POST /drops/:id/remind: the drop goes on the person’s Today agenda', async () => {
            const drops = (await t.get('/api/v1/drops')).json().drops;
            const future = drops.find((d) => Date.parse(d.release_at) > Date.now());
            assert(future, 'a future release');
            const res = await t.get(`/drops/${encodeURIComponent(future.id)}/remind`, { as: user, method: 'POST' });
            equal(res.status, 302);
            assert(res.headers.get('location').startsWith('/drops?notice='), 'back to the calendar');
            equal(t.upstreams.state.todayRequests.length, 1);
            const sent = t.upstreams.state.todayRequests[0];
            equal(sent.body.kind, 'event');
            assert(sent.body.title.startsWith('Drop: '), 'the event title');
            equal(sent.body.starts_at, future.release_at);
            assert(sent.headers.authorization.startsWith('Bearer '), 'the person token');
        });

        await check('POST /kids/growth-check: opt-in adds a followers reminder Today accepts, without a birthday', async () => {
            const before = t.upstreams.state.todayRequests.length;
            const noConsent = await t.get('/kids/growth-check', { as: user, method: 'POST', form: { nickname: 'M', size: '7', stage: 'toddler' } });
            equal(noConsent.status, 302);
            equal(t.upstreams.state.todayRequests.length, before);

            // stale-private-consent: a form opened before the change still posts consent=yes, given for a private
            // reminder. It must not become a followers-visible event.
            const stale = await t.get('/kids/growth-check', { as: user, method: 'POST', form: { consent: 'yes', nickname: 'M', size: '7', stage: 'toddler' } });
            equal(stale.status, 302);
            equal(t.upstreams.state.todayRequests.length, before, 'stale private consent writes nothing');
            const staleNotice = decodeURIComponent(stale.headers.get('location').replace(/^\/kids\?notice=/, ''));
            assert(staleNotice.startsWith('Nothing was added.') && staleNotice.includes('people who follow you can see them'), `asks again with the audience: ${staleNotice}`);

            const res = await t.get('/kids/growth-check', { as: user, method: 'POST', form: { consent: 'followers', nickname: 'M', size: '7', stage: 'toddler' } });
            equal(res.status, 302);
            const notice = decodeURIComponent(res.headers.get('location').replace(/^\/kids\?notice=/, ''));
            assert(notice.startsWith('Reminder added to Today for '), `Today accepted it: ${notice}`);
            assert(notice.includes('People who follow you on Today can see it.'), 'the notice says who sees it');
            equal(t.upstreams.state.todayRequests.length, before + 1);
            const sent = t.upstreams.state.todayRequests[before].body;
            equal(sent.kind, 'event');
            equal(sent.visibility, 'followers');
            assert(sent.title.includes('M'), 'nickname can label the reminder');
            assert(sent.description.includes('Current shoe size: 7'), 'only current size is included');
            assert(!/birthday|birthdate|date of birth/i.test(sent.description.replace('This reminder contains no birthday.', '')), 'no birthday value is sent');
            const due = new Date(sent.starts_at);
            const now = new Date();
            assert(due > now, 'the reminder is in the future');
            const monthDistance = (due.getUTCFullYear() - now.getUTCFullYear()) * 12 + due.getUTCMonth() - now.getUTCMonth();
            equal(monthDistance, 3);
        });

        await check('GET /track and POST /track: a pasted link becomes a watch', async () => {
            const page = await t.get('/track', { as: user });
            equal(page.status, 200);
            assert(page.text.includes('name="url"'), 'the form');
            const res = await t.get('/track', { as: user, form: { url: 'https://www.ebay.com/itm/999' } });
            equal(res.status, 302);
            assert(res.headers.get('location').startsWith('/watches?notice='), 'to the watches');
            const watches = (await t.get('/api/v1/me/watches', { as: user })).json().watches;
            assert(watches.some((w) => w.kind === 'link' && w.source_url === 'https://www.ebay.com/itm/999'), 'the link watch');
        });

        await check('GET /watches signed in: the watches, with the Watch note', async () => {
            const res = await t.get('/watches?notice=hello', { as: user });
            equal(res.status, 200);
            assert(res.text.includes('Watches'), 'the heading');
            assert(res.text.includes('hello'), 'the notice');
            assert(res.text.includes('https://www.ebay.com/itm/999'), 'the pasted link');
            const out = await t.get('/watches');
            assert(out.text.includes('Sign in to see your watches'), 'signed out');
        });

        await check('GET /watches: an alert deleted on OpenVibe.Watch leaves the list (12-09)', async () => {
            const mine = (await t.get('/api/v1/me/watches', { as: user })).json().watches;
            const link = mine.find((w) => w.kind === 'link' && w.source_url === 'https://www.ebay.com/itm/999');
            assert(link && link.remote_id, 'the link watch has its Watch id');
            t.upstreams.state.goneWatches = new Set([link.remote_id]);
            const res = await t.get('/watches', { as: user });
            equal(res.status, 200);
            assert(!res.text.includes('https://www.ebay.com/itm/999'), 'gone from the list');
            const after = (await t.get('/api/v1/me/watches', { as: user })).json().watches;
            assert(!after.some((w) => w.id === link.id), 'and from Shoes');
            t.upstreams.state.goneWatches = new Set();
        });

        await check('GET /developers: the routes, sources and examples', async () => {
            const res = await t.get('/developers');
            equal(res.status, 200);
            const h = res.text;
            assert(h.includes('The Shoes API'), 'the heading');
            assert(h.includes('/api/v1/shoes'), 'the routes');
            assert(h.includes('/api/openapi.json'), 'OpenAPI');
            assert(h.includes('No scraping'), 'the source rule');
            assert(h.includes('OpenVibe.Watch'), 'the watch service');
        });

        await check('new product kinds, cited size tools and expansion guides are server rendered', async () => {
            const products = await t.get('/api/v1/products?kind=shoe');
            equal(products.status, 200);
            assert(Array.isArray(products.json().products), 'products envelope');
            const care = await t.get('/api/v1/products?kind=care');
            equal(care.status, 200, care.text);
            assert(care.json().products.some((p) => p.kind === 'care'), 'Deals care product is cataloged with provenance');
            equal(care.json().source_note, null);
            const lace = await t.get('/api/v1/tools/lace-length?eyelet_pairs=6');
            equal(lace.status, 200);
            equal(lace.json().cm, 105);
            assert(lace.json().source.url.includes('fieggen.com'), 'formula is cited');
            const sock = await t.get('/api/v1/sizes/convert?brand=darn-tough&system=women&size=8');
            equal(sock.json().conversions[0].size, 'M');
            const laces = await t.get('/laces');
            assert(laces.text.includes('Bow-tie / Army') && laces.text.includes('Ian&#39;s Shoelace Site'), 'lacing guide and citation');
            const ruler = await t.get('/kids/measure');
            assert(ruler.text.includes('10 cm') && ruler.text.includes('Actual Size'), 'print ruler and calibration directions');
            assert(ruler.text.includes('HowTo'), 'structured how-to data');
            const kids = await t.get('/kids', { as: user });
            assert(kids.text.includes('does not ask for a birthday'), 'no birth date collected');
            assert(kids.text.includes('People who follow me on Today can see it'), 'the consent says who sees the reminder');
            assert(kids.text.includes('name="consent" value="followers"'), 'the form consents to the followers audience by name');
            assert(!/private (remeasure )?reminder/i.test(kids.text), 'the page does not call a followers reminder private');
        });

        await check('discovery: robots.txt, sitemap.xml, llms.txt, llms-full.txt', async () => {
            const robots = await t.get('/robots.txt');
            equal(robots.status, 200);
            assert(robots.text.includes('Sitemap: https://open.shoes/sitemap.xml'), 'the sitemap');
            assert(robots.text.includes('/watches'), 'the private page is disallowed');
            const sitemap = await t.get('/sitemap.xml');
            equal(sitemap.status, 200);
            assert(sitemap.text.includes('/shoe/nike-air-max-90'), 'the model page');
            const llms = await t.get('/llms.txt');
            equal(llms.status, 200);
            assert(llms.text.includes('Open.Shoes'), 'the llms index');
            // AGT-5: each page is linked at its Markdown twin, and an Optional section ends the file.
            assert(llms.text.includes('[Open.Shoes home](https://open.shoes/index.md)'), 'the home is /index.md');
            assert(llms.text.includes('[Every shoe](https://open.shoes/shoes.md)'), 'a page is its twin');
            assert(llms.text.includes('(https://open.shoes/api/openapi.json)'), 'a file keeps its URL');
            assert(/\n## Optional\n/.test(llms.text), 'no Optional section');
            assert(/\n## Optional\n\n[\s\S]*\[Sitemap\]\(https:\/\/open\.shoes\/sitemap\.xml\)/.test(llms.text), 'sitemap in Optional');
            equal(llms.text.lastIndexOf('\n## '), llms.text.indexOf('\n## Optional'), 'Optional is the last section');
            const full = await t.get('/llms-full.txt');
            equal(full.status, 200);
            assert(full.text.includes('Nike Air Max 90'), 'the full pages');
        });

        await check('a missing page is 404 through the layout', async () => {
            const res = await t.get('/no-such-page');
            equal(res.status, 404);
            assert(res.text.includes('No such page'), 'the not-found page');
            equal((await t.get('/shoe/no-such-shoe')).status, 404);
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
