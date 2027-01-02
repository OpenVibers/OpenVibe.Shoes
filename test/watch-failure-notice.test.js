'use strict';

/**
 * When OpenVibe.Watch does not connect a watch, no page or API answer names Watch's internal address: that
 * error ("POST http://<Watch internal>/api/v1/watches answered 503") goes to the log for the operator only.
 * The words a person reads are plain, on every surface the failed watch reaches: the API JSON note (and the
 * saved watch's note) for POST /api/v1/me/watches and /me/track, the notice after the shoe watch form and
 * after /track, and the note saved on Shoes that the /watches list shows. A 503 or a timeout may come after
 * Watch made the watch, so it says the watch may have been created there; a refusal (422) made nothing.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');

(async () => {
    // The fixture's offers were checked on 10-31; on today's clock the shoe would not be found (as in api.test.js).
    const t = await boot({ now: () => Date.parse('2026-10-31T22:00:00Z') });
    try {
        await t.ctx.jobs.offers.runOnce({ pages: 2 });
        const user = t.network.addUser('lin');
        const watch = t.upstreams.state;
        const internal = t.ctx.config.watch.internalUrl;
        const hostPort = new URL(internal).host;
        // A pasted listing's own https link is the person's, not a leak; Watch's internal address is the leak.
        const leaks = (text) => text.includes(hostPort) || text.includes('/api/v1/watches') || /answered \d{3}/.test(text);
        const noticeOf = (res) => decodeURIComponent(new URL(res.headers.get('location'), 'http://x').searchParams.get('notice') || '');
        const uncertain = 'OpenVibe.Watch did not answer in time, so the watch may have been created there.';

        await check('POST /api/v1/me/watches: Watch answers 503: plain words in the JSON and the saved note, the address only in the log', async () => {
            watch.watchHook = () => ({ status: 503 });
            try {
                const res = await t.get('/api/v1/me/watches', { as: user, json: { slug: 'nike-air-max-90', threshold: 90 } });
                equal(res.status, 201);
                assert(!leaks(res.text), `the API answer names Watch's internal address: ${res.text}`);
                const b = res.json();
                assert(b.note.includes(uncertain), b.note);
                assert(b.watch.note.includes(uncertain), b.watch.note);
                equal(b.watch.status, 'not_connected');
                assert(t.logs().includes(`${internal}/api/v1/watches answered 503`), 'the operator still sees the error');
            } finally { watch.watchHook = null; }
        });

        await check('POST /api/v1/me/track: Watch answers 503: plain words in the JSON note', async () => {
            watch.watchHook = () => ({ status: 503 });
            try {
                const res = await t.get('/api/v1/me/track', { as: user, json: { url: 'https://www.ebay.com/itm/123' } });
                equal(res.status, 201);
                assert(!leaks(res.text), `the API answer names Watch's internal address: ${res.text}`);
                assert(res.json().note.includes(uncertain), res.json().note);
            } finally { watch.watchHook = null; }
        });

        await check('the shoe watch form: Watch answers 503: plain words in the notice and in the note saved for /watches', async () => {
            watch.watchHook = () => ({ status: 503 });
            try {
                const res = await t.get('/shoe/nike-air-max-90/watch', { as: user, form: { threshold: '75' } });
                equal(res.status, 302);
                const notice = noticeOf(res);
                assert(!leaks(notice), `the notice names Watch's internal address: ${notice}`);
                assert(notice.includes(uncertain), notice);
                const list = await t.get('/watches', { as: user });
                assert(!leaks(list.text), '/watches names Watch\'s internal address');
                assert(list.text.includes(uncertain), 'the saved note on /watches is the plain words');
            } finally { watch.watchHook = null; }
        });

        await check('POST /track: Watch answers 503: plain words in the notice', async () => {
            watch.watchHook = () => ({ status: 503 });
            try {
                const res = await t.get('/track', { as: user, form: { url: 'https://www.ebay.com/itm/456' } });
                equal(res.status, 302);
                const notice = noticeOf(res);
                assert(!leaks(notice), `the notice names Watch's internal address: ${notice}`);
                assert(notice.includes(uncertain), notice);
            } finally { watch.watchHook = null; }
        });

        await check('Watch refuses (422): it says no, plainly, in the API JSON', async () => {
            watch.watchHook = () => ({ status: 422 });
            try {
                const res = await t.get('/api/v1/me/watches', { as: user, json: { slug: 'nike-air-max-90', threshold: 80 } });
                equal(res.status, 201);
                assert(!leaks(res.text), `the API answer names Watch's internal address: ${res.text}`);
                const note = res.json().note;
                assert(note.includes('OpenVibe.Watch said no, so the watch was not connected there.'), note);
            } finally { watch.watchHook = null; }
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
