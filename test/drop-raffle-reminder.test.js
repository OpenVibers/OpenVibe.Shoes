'use strict';

/**
 * "Remind me" on a drop whose page states a raffle (the recheck of #365): the reminder on Today is the raffle's
 * window, not the release time, which comes after the raffle has closed. A raffle that is already open starts the
 * reminder now; a closed raffle, or a drop with no raffle, keeps the release-time reminder.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');

const HOUR = 3600_000;
// One clock for the whole file, so a time computed twice is the same time even across a second's boundary.
const T0 = Math.floor(Date.now() / 1000) * 1000;
const at = (ms) => new Date(T0 + ms).toISOString();

(async () => {
    const t = await boot();
    try {
        const user = t.network.addUser('ada');
        const boot6 = {
            brand: 'Timberland', model: '6-Inch Boot', colourway: 'Sonic Blue', releaseAt: at(96 * HOUR), price: 39600, currency: 'JPY',
            entryWho: 'People living in Japan', entryUrl: 'https://www.timberland.co.jp/raffle/sonic',
            sourceName: 'Timberland Japan', sourceUrl: 'https://www.timberland.co.jp/sonic',
        };
        const remind = async (input) => {
            const d = await t.ctx.catalogue.upsertDrop(input);
            const before = t.upstreams.state.todayRequests.length;
            const res = await t.get(`/drops/${encodeURIComponent(d.id)}/remind`, { as: user, method: 'POST' });
            equal(res.status, 302);
            equal(t.upstreams.state.todayRequests.length, before + 1, 'one event on Today');
            return { d, res, sent: t.upstreams.state.todayRequests[before].body };
        };

        await check('a raffle still to open: the reminder is its window, not the release', async () => {
            const { sent, res } = await remind({ ...boot6, sourceKey: 'soon', entryOpensAt: at(24 * HOUR), entryClosesAt: at(30 * HOUR) });
            equal([sent.starts_at, sent.ends_at], [at(24 * HOUR), at(30 * HOUR)]);
            assert(sent.title.startsWith('Raffle: Timberland 6-Inch Boot'), sent.title);
            assert(sent.description.includes('https://www.timberland.co.jp/raffle/sonic'), 'the official raffle page');
            assert(sent.description.includes('People living in Japan'), 'who can enter');
            assert(decodeURIComponent(res.headers.get('location')).includes('The raffle is on your OpenVibe.Today agenda'), res.headers.get('location'));
        });

        await check('a raffle already open: the reminder starts now; a long one has no end Today would refuse', async () => {
            const { sent } = await remind({ ...boot6, sourceKey: 'open', entryOpensAt: at(-2 * HOUR), entryClosesAt: at(48 * HOUR) });
            const starts = Date.parse(sent.starts_at);
            assert(starts >= Date.now() - 60_000 && starts <= Date.now(), sent.starts_at);
            equal(sent.ends_at, undefined, 'Today allows an event of at most a day');
        });

        await check('a closed raffle or no raffle: the reminder stays at the release', async () => {
            const closed = await remind({ ...boot6, sourceKey: 'closed', entryOpensAt: at(-30 * HOUR), entryClosesAt: at(-HOUR) });
            equal(closed.sent.starts_at, closed.d.release_at);
            assert(closed.sent.title.startsWith('Drop: '), closed.sent.title);
            const plain = await remind({ ...boot6, releaseAt: at(97 * HOUR), sourceKey: 'plain', entryWho: null, entryUrl: null }); // its own release, not the raffled one above
            equal(plain.sent.starts_at, plain.d.release_at);
        });

        await check('one release, two variants, only the second states the raffle: the calendar shows the raffle on the first row, and its reminder is the raffle', async () => {
            const release = { ...boot6, releaseAt: at(120 * HOUR), colourway: 'Wheat', entryWho: null, entryUrl: null };
            const first = await t.ctx.catalogue.upsertDrop({ ...release, sourceKey: 'variant-a', styleCode: 'A1234-100' });
            await t.ctx.catalogue.upsertDrop({ ...release, sourceKey: 'variant-b', styleCode: 'A1234-200', entryOpensAt: at(24 * HOUR), entryClosesAt: at(30 * HOUR), entryWho: 'People living in Japan', entryUrl: 'https://www.timberland.co.jp/raffle/wheat' });
            const html = (await t.get('/drops', { as: user })).text;
            const row = html.slice(html.indexOf(`id="drop-${first.id}"`));
            assert(html.includes(`id="drop-${first.id}"`) && row.slice(0, row.indexOf('</li>')).includes('Raffle opens'), 'the calendar groups the variants under the first row and shows the raffle');
            assert(row.slice(0, row.indexOf('</li>')).includes(`/drops/${first.id}/remind`), 'its Remind me posts the first row');
            const before = t.upstreams.state.todayRequests.length;
            const res = await t.get(`/drops/${encodeURIComponent(first.id)}/remind`, { as: user, method: 'POST' });
            equal(res.status, 302);
            const sent = t.upstreams.state.todayRequests[before].body;
            equal([sent.starts_at, sent.ends_at], [at(24 * HOUR), at(30 * HOUR)], 'the raffle window the calendar showed, not the release');
            assert(sent.description.includes('https://www.timberland.co.jp/raffle/wheat'), sent.description);
        });

        await check('another model releasing in the same minute keeps its raffle to itself', async () => {
            const releaseAt = at(144 * HOUR);
            await t.ctx.catalogue.upsertDrop({ ...boot6, model: 'Field Boot', releaseAt, sourceKey: 'other-model', entryOpensAt: at(24 * HOUR), entryClosesAt: at(30 * HOUR) });
            const { sent, d } = await remind({ ...boot6, releaseAt, sourceKey: 'same-minute-plain', entryWho: null, entryUrl: null });
            equal(sent.starts_at, d.release_at);
            assert(sent.title.startsWith('Drop: '), sent.title);
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
