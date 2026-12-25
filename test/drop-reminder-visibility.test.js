'use strict';

/**
 * "Remind me" on a drop puts it on the person's Today agenda as a `followers` event, not a `public` one: Today lists
 * only public events on a person's public schedule (its agenda, channel page and feeds), so the drops a person means
 * to buy stay off it. Both reminders say so: the release-time one and a raffle's window. `followers` is one of the two
 * values Today takes (public, followers); anything else Today refuses, and the reminder would not be added at all.
 * `followers` is not private: Today puts it on the agenda, calendar feed and brief of everyone who follows the person
 * (OpenVibe.Today server/agenda.js). So /drops tells the person that before "Remind me", and the notice repeats it;
 * neither may call it private or only theirs.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');

const HOUR = 3600_000;
const T0 = Math.floor(Date.now() / 1000) * 1000;
const at = (ms) => new Date(T0 + ms).toISOString();
const TODAY_VISIBILITIES = ['public', 'followers'];

(async () => {
    const t = await boot();
    try {
        const user = t.network.addUser('grace');
        const shoe = {
            brand: 'Asics', model: 'Gel-Kayano 14', colourway: 'Cream', price: 15000, currency: 'USD',
            sourceName: 'Asics', sourceUrl: 'https://www.asics.com/us/en-us/gel-kayano-14',
        };
        const remind = async (input) => {
            const d = await t.ctx.catalogue.upsertDrop(input);
            const before = t.upstreams.state.todayRequests.length;
            const res = await t.get(`/drops/${encodeURIComponent(d.id)}/remind`, { as: user, method: 'POST' });
            equal(res.status, 302);
            equal(t.upstreams.state.todayRequests.length, before + 1, 'one event on Today');
            return { sent: t.upstreams.state.todayRequests[before].body, notice: decodeURIComponent(res.headers.get('location')) };
        };

        await check('a release-time reminder is for followers, not the public schedule', async () => {
            const { sent, notice } = await remind({ ...shoe, sourceKey: 'plain', releaseAt: at(72 * HOUR) });
            assert(sent.title.startsWith('Drop: '), sent.title);
            equal(sent.visibility, 'followers');
            assert(TODAY_VISIBILITIES.includes(sent.visibility), 'a value Today takes');
            assert(notice.includes('not on your public schedule'), notice);
            assert(notice.includes('by you and by the people who follow you'), `the notice says followers see it: ${notice}`);
            assert(!/private|only you/i.test(notice), notice);
        });

        await check('/drops says who sees a reminder before "Remind me" is pressed', async () => {
            await t.ctx.catalogue.upsertDrop({ ...shoe, sourceKey: 'listed', releaseAt: at(48 * HOUR) });
            const res = await t.get('/drops', { as: user });
            equal(res.status, 200);
            const html = res.text;
            assert(html.includes('Remind me'), 'the button is there');
            assert(html.includes('seen by you and by the people who follow you'), 'the page says followers see a reminder');
        });

        await check('a raffle reminder is for followers, not the public schedule', async () => {
            const { sent, notice } = await remind({
                ...shoe, sourceKey: 'raffle', releaseAt: at(96 * HOUR),
                entryOpensAt: at(24 * HOUR), entryClosesAt: at(30 * HOUR), entryWho: 'US residents', entryUrl: 'https://www.asics.com/us/en-us/raffle',
            });
            assert(sent.title.startsWith('Raffle: '), sent.title);
            equal(sent.visibility, 'followers');
            assert(notice.includes('not on your public schedule'), notice);
            assert(notice.includes('by you and by the people who follow you'), `the notice says followers see it: ${notice}`);
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
