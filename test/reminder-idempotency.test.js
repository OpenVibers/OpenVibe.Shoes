'use strict';

/**
 * The kids remeasure reminder and a drop's "Remind me" send OpenVibe.Today an Idempotency-Key, so a double click or a
 * resend after a lost reply adds one reminder. The key comes from a form key drawn on the page (a hidden field), the
 * person and what the press asks for: the same press from the same page is one key; a new page is a new key, so a
 * reminder cancelled on Today can be added again on purpose. Today answers a key's event even once it is cancelled,
 * and Shoes says so instead of "added". A form drawn before this change has no form key and is sent as it was.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');

const HOUR = 3600_000;
const T0 = Math.floor(Date.now() / 1000) * 1000;
const at = (ms) => new Date(T0 + ms).toISOString();
const formKeyOf = (html) => {
    const m = html.match(/name="idem" value="([A-Za-z0-9_-]+)"/);
    return m ? m[1] : null;
};
const noticeOf = (res) => decodeURIComponent(res.headers.get('location').replace(/^\/[a-z]+\?notice=/, ''));

(async () => {
    const t = await boot({ env: { SHOES_UPSTREAM_TIMEOUT_MS: '600' } });
    const today = t.upstreams.state;
    const events = () => today.todayEvents || 0;
    const keyOf = (i) => today.todayRequests[i].headers['idempotency-key'];
    try {
        const ada = t.network.addUser('ada');
        const bob = t.network.addUser('bob');
        const kidsForm = (idem, size = '7') => ({ consent: 'followers', nickname: 'M', size, stage: 'toddler', ...(idem ? { idem } : {}) });
        const kids = (as, form) => t.get('/kids/growth-check', { as, method: 'POST', form });

        await check('kids: each page has its own form key, and a double click adds one reminder', async () => {
            const page = await t.get('/kids', { as: ada });
            const idem = formKeyOf(page.text);
            assert(idem, 'the form carries a key');
            assert(formKeyOf((await t.get('/kids', { as: ada })).text) !== idem, 'a new page, a new form key');
            equal(formKeyOf((await t.get('/kids')).text), null, 'no form key for a signed-out page');
            const before = today.todayRequests.length;
            const made = events();
            const [a, b] = await Promise.all([kids(ada, kidsForm(idem)), kids(ada, kidsForm(idem))]);
            equal(today.todayRequests.length, before + 2, 'both presses reach Today');
            assert(/^shoes-kids-[A-Za-z0-9_-]{43}$/.test(keyOf(before)), `an Idempotency-Key Today takes: ${keyOf(before)}`);
            equal(keyOf(before), keyOf(before + 1), 'the same key');
            equal(events(), made + 1, 'one reminder on Today');
            assert(noticeOf(a).startsWith('Reminder added') && noticeOf(b).startsWith('Reminder added'), `${noticeOf(a)} / ${noticeOf(b)}`);
        });

        await check('kids: a resend after a lost reply sends the same key and adds nothing more', async () => {
            const idem = formKeyOf((await t.get('/kids', { as: ada })).text);
            const made = events();
            today.todayHook = () => ({ delayMs: 1200 });
            const lost = await kids(ada, kidsForm(idem));
            today.todayHook = null;
            assert(!noticeOf(lost).startsWith('Reminder added'), noticeOf(lost));
            equal(events(), made + 1, 'Today made it though the reply was lost');
            await new Promise((r) => setTimeout(r, 700));
            const before = today.todayRequests.length;
            const again = await kids(ada, kidsForm(idem));
            equal(keyOf(before), keyOf(before - 1), 'the resend sends the first key');
            equal(events(), made + 1, 'still one reminder');
            assert(noticeOf(again).startsWith('Reminder added'), noticeOf(again));
        });

        await check('kids: a new page, other words or another person is a new reminder', async () => {
            const idem = formKeyOf((await t.get('/kids', { as: ada })).text);
            const made = events();
            await kids(ada, kidsForm(idem));
            await kids(ada, kidsForm(formKeyOf((await t.get('/kids', { as: ada })).text)));
            await kids(ada, kidsForm(idem, '8'));
            await kids(bob, kidsForm(idem));
            equal(events(), made + 4, 'four reminders');
            const last = today.todayRequests.slice(-4).map((r) => r.headers['idempotency-key']);
            equal(new Set(last).size, 4, 'four keys');
        });

        await check('kids: a resend once the reminder was cancelled on Today says so, not "added"', async () => {
            const idem = formKeyOf((await t.get('/kids', { as: ada })).text);
            await kids(ada, kidsForm(idem));
            today.todayKeys.get(keyOf(today.todayRequests.length - 1)).status = 'cancelled';
            const made = events();
            const again = await kids(ada, kidsForm(idem));
            equal(events(), made);
            assert(noticeOf(again).startsWith('That reminder was cancelled on OpenVibe.Today, so nothing was added.'), noticeOf(again));
        });

        await check('kids: a form drawn before this change (no form key) is sent without a key, as before', async () => {
            const before = today.todayRequests.length;
            const res = await kids(ada, kidsForm(null));
            assert(noticeOf(res).startsWith('Reminder added'), noticeOf(res));
            equal(keyOf(before), undefined);
            await kids(ada, kidsForm('short'));
            equal(keyOf(before + 1), undefined, 'a form key Shoes did not draw is not used');
        });

        await check('a keyed press that fails reads main\'s plain words: no Today address, no "never added twice"', async () => {
            const internal = t.ctx.config.today.internalUrl;
            const leaks = (n) => n.includes(new URL(internal).host) || n.includes('/api/v1/events') || /https?:\/\//.test(n) || /answered \d{3}/.test(n);
            const d = await t.ctx.catalogue.upsertDrop({ brand: 'Asics', model: 'Gel-Kayano 14', colourway: 'Grey', price: 15000, currency: 'USD', sourceName: 'Asics', sourceUrl: 'https://www.asics.com/us/en-us/gel-kayano-14', sourceKey: 'idem-fail', releaseAt: at(70 * HOUR) });
            const presses = [
                async () => kids(ada, kidsForm(formKeyOf((await t.get('/kids', { as: ada })).text))),
                async () => t.get(`/drops/${encodeURIComponent(d.id)}/remind`, { as: ada, method: 'POST', form: { idem: formKeyOf((await t.get('/drops', { as: ada })).text) } }),
            ];
            for (const press of presses) {
                for (const [status, says] of [[503, 'may have been added. Look on Today before you add it again.'], [422, 'OpenVibe.Today said no, so the reminder was not added.']]) {
                    const before = today.todayRequests.length;
                    today.todayHook = () => ({ status });
                    let res;
                    try { res = await press(); } finally { today.todayHook = null; }
                    assert(keyOf(before), 'the press was keyed');
                    const notice = noticeOf(res);
                    assert(!leaks(notice), `the notice names Today's internal address: ${notice}`);
                    assert(notice.includes(says), notice);
                    // The page the person lands on draws a new form key, so pressing there is not the same key.
                    assert(!/never added twice/.test(notice), notice);
                }
            }
        });

        const shoe = { brand: 'Asics', model: 'Gel-Kayano 14', colourway: 'Cream', price: 15000, currency: 'USD', sourceName: 'Asics', sourceUrl: 'https://www.asics.com/us/en-us/gel-kayano-14' };
        const remind = (as, d, idem) => t.get(`/drops/${encodeURIComponent(d.id)}/remind`, { as, method: 'POST', form: idem ? { idem } : {} });

        await check('drops: a double click on "Remind me" adds one reminder; another drop on the same page is its own', async () => {
            const one = await t.ctx.catalogue.upsertDrop({ ...shoe, sourceKey: 'idem-1', releaseAt: at(72 * HOUR) });
            const two = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Black', sourceKey: 'idem-2', releaseAt: at(80 * HOUR) });
            const page = await t.get('/drops', { as: ada });
            const idem = formKeyOf(page.text);
            assert(idem, 'the Remind me forms carry a key');
            const before = today.todayRequests.length;
            const made = events();
            const [a, b] = await Promise.all([remind(ada, one, idem), remind(ada, one, idem)]);
            assert(/^shoes-drop-[A-Za-z0-9_-]{43}$/.test(keyOf(before)), keyOf(before));
            equal(keyOf(before), keyOf(before + 1));
            equal(events(), made + 1, 'one reminder on Today');
            assert(noticeOf(a).startsWith('The drop is on your OpenVibe.Today agenda') && noticeOf(b).startsWith('The drop is on your OpenVibe.Today agenda'), noticeOf(b));
            await remind(ada, two, idem);
            equal(events(), made + 2, 'the other drop is a second reminder');
            assert(keyOf(before + 2) !== keyOf(before), 'with its own key');
        });

        await check('drops: a resend after the reminder was cancelled says so; a new page adds it again', async () => {
            const d = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Red', sourceKey: 'idem-3', releaseAt: at(90 * HOUR) });
            const idem = formKeyOf((await t.get('/drops', { as: ada })).text);
            await remind(ada, d, idem);
            today.todayKeys.get(keyOf(today.todayRequests.length - 1)).status = 'cancelled';
            const made = events();
            const again = await remind(ada, d, idem);
            equal(events(), made);
            assert(noticeOf(again).startsWith('That reminder was cancelled on OpenVibe.Today'), noticeOf(again));
            await remind(ada, d, formKeyOf((await t.get('/drops', { as: ada })).text));
            equal(events(), made + 1, 'added again on purpose from a new page');
        });
    } finally {
        await t.close();
    }
    done();
})().catch((err) => { console.error(err); process.exit(1); });
