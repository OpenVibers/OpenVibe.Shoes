'use strict';

/**
 * A drop's release facts (migration 0006): the style code, a collaborator, pairs made and a raffle's window, who may
 * enter and its official page. The launch parser reads what the page states and nothing more, the store keeps one
 * row per release, the API returns the facts, and the calendar shows them with a link to the official raffle page,
 * never an entry. The Sonic x Timberland boot (150 pairs, Japan only) is the regression case.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');
const drops = require('../server/domain/drops');
const views = require('../server/views/index');

const HOUR = 3600_000;
const at = (ms) => new Date(Math.floor((Date.now() + ms) / 1000) * 1000).toISOString();

function launchPage(item) {
    const payload = JSON.stringify({ products: { data: { items: { a: item } } } });
    return `<!doctype html><html><body><script>window.__INITIAL_STATE__ = ${JSON.stringify(payload)};</script></body></html>`;
}

(async () => {
    await check('parseLaunchCalendar: the style code and a raffle window the page states', () => {
        const opens = at(-HOUR), closes = at(24 * HOUR);
        const html = launchPage({
            commerceStartDate: at(48 * HOUR), title: 'Air Jordan 1 Retro High OG "Chicago"', fullPrice: 180, styleColor: 'dz5485-612',
            launchView: { method: 'DAN', startEntryDate: opens, stopEntryDate: closes },
        });
        const [d] = drops.parseLaunchCalendar(html, { sourceName: 'Nike SNKRS', sourceUrl: 'https://www.nike.com/launch' });
        equal(d.styleCode, 'DZ5485-612');
        equal(d.entryOpensAt, opens);
        equal(d.entryClosesAt, closes);
    });

    await check('parseLaunchCalendar: no window or a window that closes before it opens is no raffle', () => {
        const none = drops.parseLaunchCalendar(launchPage({ commerceStartDate: at(48 * HOUR), title: 'Air Max 90 "Medium Olive"', styleColor: '???' }), { sourceUrl: 'https://www.nike.com/launch' })[0];
        equal([none.styleCode, none.entryOpensAt, none.entryClosesAt], [null, null, null]);
        const backwards = drops.parseLaunchCalendar(launchPage({ commerceStartDate: at(48 * HOUR), title: 'Air Max 90 "Medium Olive"', startEntryDate: at(24 * HOUR), stopEntryDate: at(-HOUR) }), { sourceUrl: 'https://www.nike.com/launch' })[0];
        equal([backwards.entryOpensAt, backwards.entryClosesAt], [null, null]);
    });

    const t = await boot();
    try {
        const sonic = {
            brand: 'Timberland', model: '6-Inch Boot', colourway: 'Sonic Blue', collaborator: 'Sonic the Hedgehog',
            releaseAt: at(48 * HOUR), price: 39600, currency: 'JPY', styleCode: 'tb0a6abc',
            pairsMade: 150, entryOpensAt: at(-HOUR), entryClosesAt: at(24 * HOUR),
            entryWho: 'People living in Japan', entryUrl: 'https://www.timberland.co.jp/raffle/sonic',
            sourceName: 'Timberland Japan', sourceUrl: 'https://www.timberland.co.jp/sonic', sourceKey: 'sonic-35th-6inch',
        };

        await check('upsertDrop keeps the stated facts, and refuses bad ones', async () => {
            const d = await t.ctx.catalogue.upsertDrop(sonic);
            equal(d.collaborator, 'Sonic the Hedgehog');
            equal(d.style_code, 'TB0A6ABC');
            equal(d.pairs_made, 150);
            equal(d.entry, { opens_at: sonic.entryOpensAt, closes_at: sonic.entryClosesAt, who: 'People living in Japan', url: 'https://www.timberland.co.jp/raffle/sonic' });
            const bad = await t.ctx.catalogue.upsertDrop({ ...sonic, sourceKey: 'bad', colourway: 'Wheat', collaborator: null, pairsMade: -3, entryUrl: 'javascript:alert(1)', entryOpensAt: at(HOUR), entryClosesAt: at(-HOUR), entryWho: null });
            equal([bad.pairs_made, bad.entry], [null, null]);
        });

        await check('a second read of the same release updates its one row', async () => {
            const before = (await t.get('/api/v1/drops')).json().drops.filter((d) => d.collaborator).length;
            const again = await t.ctx.catalogue.upsertDrop({ ...sonic, pairsMade: null });
            const after = (await t.get('/api/v1/drops')).json().drops.filter((d) => d.collaborator);
            equal(after.length, before);
            equal(again.pairs_made, null, 'a fact the page no longer states is not kept');
            await t.ctx.catalogue.upsertDrop(sonic);
        });

        await check('GET /api/v1/drops/:id returns the release facts', async () => {
            const list = (await t.get('/api/v1/drops')).json().drops;
            const d = list.find((x) => x.collaborator === 'Sonic the Hedgehog');
            assert(d, 'the boot is listed');
            const one = (await t.get(`/api/v1/drops/${encodeURIComponent(d.id)}`)).json();
            equal([one.pairs_made, one.entry.who, one.style_code], [150, 'People living in Japan', 'TB0A6ABC']);
        });

        await check('GET /drops shows the collaborator, pairs and the raffle, linked, never entered', async () => {
            const h = (await t.get('/drops')).text;
            assert(h.includes('Timberland 6-Inch Boot with Sonic the Hedgehog'), 'the collaborator');
            assert(h.includes('150 pairs made'), 'the pairs');
            assert(h.includes('Style TB0A6ABC'), 'the style code');
            assert(/Raffle opens [^<]+ UTC, closes [^<]+ UTC · who can enter: People living in Japan/.test(h), 'the window and who can enter');
            assert(h.includes('href="https://www.timberland.co.jp/raffle/sonic" rel="noopener">the official raffle page</a>'), 'the official page');
            assert(!/action="[^"]*raffle/i.test(h), 'no form posts to a raffle');
        });

        await check('groupDrops: one release lists every variant\'s style code and keeps pairs only when the rows agree', () => {
            const row = { brand: 'Nike', model: 'Air Max 1', colourway: 'Red', release_at: at(48 * HOUR), sizes: [], price: 140 };
            const [one] = views.groupDrops([{ ...row, style_code: 'AA0001-600', pairs_made: 500 }, { ...row, style_code: 'AA0002-600', pairs_made: 500, collaborator: 'Patta' }]);
            equal([one.style_codes, one.pairs_made, one.collaborator], [['AA0001-600', 'AA0002-600'], 500, 'Patta']);
            assert(views.dropFacts(one).includes('Styles AA0001-600, AA0002-600 · 500 pairs made'), views.dropFacts(one));
            const [split] = views.groupDrops([{ ...row, pairs_made: 150 }, { ...row, pairs_made: 30 }]);
            equal(split.pairs_made, null, 'two counts that differ are not shown as one');
        });

        await check('dropFacts: a closed raffle says so; a drop with no facts adds nothing', () => {
            const closed = views.dropFacts({ entry: { opens_at: at(-48 * HOUR), closes_at: at(-HOUR), who: null, url: null } });
            assert(closed.includes('Raffle closed'), closed);
            equal(views.dropFacts({ style_code: null, pairs_made: null, entry: null }), '');
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
