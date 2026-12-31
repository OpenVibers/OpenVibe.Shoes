'use strict';

/**
 * When Today does not add a reminder, the notice on the page is plain words, never Today's own error: that error is
 * the failed request line ("POST http://<Today's internal address>/api/v1/events answered 503"), which names an
 * address inside the network. The error goes to the log for the operator. Both places that send one reminder to
 * Today are checked: the kids remeasure form and "Remind me" on a drop (a follow's "Add to Today" is in
 * follows.test.js). These presses carry no form key (as an old form), so no Idempotency-Key; a keyed press is in
 * reminder-idempotency.test.js. A reply that came too late (the event made, the answer lost) must not say it was not
 * added: it says to look on Today before adding it again.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');

const HOUR = 3600_000;

(async () => {
    const t = await boot({ env: { SHOES_UPSTREAM_TIMEOUT_MS: '500' } });
    try {
        const user = t.network.addUser('lin');
        const today = t.upstreams.state;
        const internal = t.ctx.config.today.internalUrl;
        const hostPort = new URL(internal).host;
        const leaks = (notice) => notice.includes(hostPort) || notice.includes('/api/v1/events') || /https?:\/\//.test(notice) || /answered \d{3}/.test(notice);
        const noticeOf = (res) => decodeURIComponent(new URL(res.headers.get('location'), 'http://x').searchParams.get('notice') || '');

        const kids = async () => {
            const res = await t.get('/kids/growth-check', { as: user, method: 'POST', form: { consent: 'followers', nickname: 'M', size: '7', stage: 'child' } });
            equal(res.status, 302);
            return noticeOf(res);
        };
        let n = 0;
        const remind = async () => {
            const d = await t.ctx.catalogue.upsertDrop({
                brand: 'Asics', model: 'Gel-Kayano 14', colourway: 'Cream', price: 15000, currency: 'USD',
                sourceName: 'Asics', sourceUrl: 'https://www.asics.com/us/en-us/gel-kayano-14', sourceKey: `notice-${++n}`,
                releaseAt: new Date(Date.now() + (48 + n) * HOUR).toISOString(),
            });
            const res = await t.get(`/drops/${encodeURIComponent(d.id)}/remind`, { as: user, method: 'POST' });
            equal(res.status, 302);
            return noticeOf(res);
        };

        await check('a refused retry of a keyed send (a follow\'s "Add to Today") never says it was not added', async () => {
            const { todayFailureNotice } = require('../server/upstreams');
            const line = `POST ${internal}/api/v1/events answered`;
            const cases = [
                { ok: false, refused: true, code: 'shoes.upstream_failed', detail: `${line} 401` },
                { ok: false, refused: true, code: 'shoes.upstream_failed', detail: `${line} 422` },
                await t.ctx.upstreams.createTodayEvent({ title: 'x' }, { token: null, idempotencyKey: 'k' }),
            ];
            for (const sent of cases) {
                const notice = todayFailureNotice(sent, { keyed: true, retry: true });
                assert(!leaks(notice), notice);
                assert(!notice.includes('was not added') && notice.includes('may already have put it on Today'), notice);
                // A first send that is refused made nothing, and still says so.
                assert(todayFailureNotice(sent, { keyed: true }).includes('was not added'), todayFailureNotice(sent, { keyed: true }));
            }
        });

        for (const [name, send] of [['kids remeasure', kids], ['drop "Remind me"', remind]]) {
            await check(`${name}: Today answers 503: plain words, the address only in the log`, async () => {
                today.todayHook = () => ({ status: 503 });
                try {
                    const notice = await send();
                    assert(!leaks(notice), `the notice names Today's internal address: ${notice}`);
                    assert(notice.includes('OpenVibe.Today did not answer in time, so the reminder may have been added.'), notice);
                    assert(!/could not add/i.test(notice), `a 5xx may come after the event was made: ${notice}`);
                    assert(!/never added twice/.test(notice), `no Idempotency-Key here, so it cannot promise that: ${notice}`);
                    assert(t.logs().includes(`${internal}/api/v1/events answered 503`), 'the operator still sees the error');
                } finally { today.todayHook = null; }
            });

            await check(`${name}: Today refuses (422): it says no, plainly`, async () => {
                today.todayHook = () => ({ status: 422 });
                try {
                    const notice = await send();
                    assert(!leaks(notice), notice);
                    assert(notice.includes('OpenVibe.Today said no, so the reminder was not added.'), notice);
                    assert(/could not add/i.test(notice), `a sure refusal still says so first: ${notice}`);
                } finally { today.todayHook = null; }
            });

            await check(`${name}: Today makes it but answers after the timeout: "may have been added", not "not added"`, async () => {
                const made = today.todayEvents || 0;
                today.todayHook = () => ({ delayMs: 1200 });
                try {
                    const notice = await send();
                    assert(!leaks(notice), notice);
                    assert(notice.includes('may have been added') && notice.includes('Look on Today before you add it again.'), notice);
                    assert(!/Reminder added|is on your OpenVibe.Today agenda/.test(notice), notice);
                    // Today did make it, so the notice does not open by saying it could not.
                    assert(!/could not add/i.test(notice), notice);
                    equal(today.todayEvents, made + 1, 'Today did make the event');
                } finally { today.todayHook = null; }
                await new Promise((r) => setTimeout(r, 800));
            });
        }
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
