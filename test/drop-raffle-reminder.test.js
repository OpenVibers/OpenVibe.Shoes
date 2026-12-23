'use strict';

/**
 * "Remind me" on a drop whose page states a raffle (the recheck of #365): the reminder on Today is the raffle's
 * window, not the release time, which comes after the raffle has closed. A raffle that is already open starts the
 * reminder now; a closed raffle, or a drop with no raffle, keeps the release-time reminder.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');

const HOUR = 3600_000;
const at = (ms) => new Date(Math.floor((Date.now() + ms) / 1000) * 1000).toISOString();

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
            const plain = await remind({ ...boot6, sourceKey: 'plain', entryWho: null, entryUrl: null });
            equal(plain.sent.starts_at, plain.d.release_at);
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
