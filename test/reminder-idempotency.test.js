'use strict';

/**
 * The kids remeasure reminder and a drop's "Remind me" send OpenVibe.Today an Idempotency-Key, so a double click or a
 * resend after a lost reply adds one reminder. The key comes from a form key drawn on the page (a hidden field), the
 * person and what the press asks for: the same press from the same page is one key; a new page is a new key, so a
 * reminder cancelled on Today can be added again on purpose. Today answers a key's event even once it is cancelled,
 * and Shoes says so instead of "added". A form drawn before this change has no form key and is sent as it was.
 * Today answers a repeated key with the first event whatever the resend asks: the notice reads the answered event's
 * time (a kids resend the next day), and a drop that moved since is not confirmed or noted as sent for the new time.
 * A keyed press that Today refuses may be the resend of one Today made, so it says this attempt failed, not "not added".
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

// Today is at midnight UTC between two presses of one kids form (the first reply lost): the resend is answered with
// the event the first press made, whose date is a day before the one Shoes would work out again now.
async function midnightReplay() {
    let clock = Date.parse('2026-01-01T23:59:59Z');
    const t = await boot({ env: { SHOES_UPSTREAM_TIMEOUT_MS: '600' }, now: () => clock });
    const today = t.upstreams.state;
    try {
        const ada = t.network.addUser('ada');
        // A session token valid at Shoes' clock (and at the real one).
        const cookie = `shoes_at=${t.network.userToken(ada, { iat: Math.floor(Math.min(clock, Date.now()) / 1000), ttl: 10 * 365 * 86400 })}`;
        const as = { cookie, origin: t.ctx.config.baseUrl };
        const formOf = async () => formKeyOf((await t.get('/kids', as)).text);
        const press = (idem) => t.get('/kids/growth-check', { ...as, method: 'POST', form: { consent: 'followers', nickname: 'M', size: '7', stage: 'toddler', idem } });
        await check('reminder-idempotency::midnight-replay: a resend the next day says the date Today has', async () => {
            const idem = await formOf();
            assert(idem, 'the form carries a key');
            today.todayHook = () => ({ delayMs: 1200 });
            let lost;
            try { lost = await press(idem); } finally { today.todayHook = null; }
            assert(!noticeOf(lost).startsWith('Reminder added'), noticeOf(lost));
            equal(today.todayEvents, 1, 'Today made it though the reply was lost');
            equal(today.todayRequests[0].body.starts_at, '2026-04-01T09:00:00.000Z');
            clock = Date.parse('2026-01-02T00:00:30Z');
            const again = await press(idem);
            equal(today.todayEvents, 1, 'still one reminder');
            equal(today.todayRequests[1].body.starts_at, '2026-04-02T09:00:00.000Z', 'the resend works the date out again');
            equal(noticeOf(again), 'Reminder added to Today for April 1, 2026. People who follow you on Today can see it.');
            const fresh = await press(await formOf());
            equal(today.todayEvents, 2, 'a new form on January 2 is a new reminder');
            equal(noticeOf(fresh), 'Reminder added to Today for April 2, 2026. People who follow you on Today can see it.');
        });
    } finally {
        await t.close();
    }
}

// Two presses of one "Remind me" form on an open raffle, each starting the reminder at its own press: the later one
// (B) can reach Today first, so the earlier one (A) is answered with B's later start. Shoes' clock is set by the test.
async function reversedPresses() {
    const c0 = T0;
    let clock = c0;
    const t = await boot({ now: () => clock });
    const today = t.upstreams.state;
    const events = () => today.todayEvents || 0;
    try {
        const ada = t.network.addUser('ada');
        const cookie = `shoes_at=${t.network.userToken(ada, { iat: Math.floor(Math.min(c0, Date.now()) / 1000) - 60, ttl: 10 * 365 * 86400 })}`;
        const as = { cookie, origin: t.ctx.config.baseUrl };
        const formOf = async () => formKeyOf((await t.get('/drops', as)).text);
        const remind = (d, idem) => t.get(`/drops/${encodeURIComponent(d.id)}/remind`, { ...as, method: 'POST', form: { idem } });
        const shoe = { brand: 'Asics', model: 'Gel-Kayano 14', price: 15000, currency: 'USD', sourceName: 'Asics', sourceUrl: 'https://www.asics.com/us/en-us/gel-kayano-14' };
        const raffle = (colourway, closes) => t.ctx.catalogue.upsertDrop({ ...shoe, colourway, sourceKey: `idem-rev-${colourway}`, releaseAt: at(110 * HOUR), entryOpensAt: at(-2 * HOUR), entryClosesAt: at(closes) });
        const confirmed = (res) => noticeOf(res).startsWith('The raffle is on your OpenVibe.Today agenda');

        await check('reminder-idempotency::reversed-presses: a later press saved first, then the earlier one: both confirm one reminder', async () => {
            clock = c0;
            const d = await raffle('Sand', 20 * HOUR);
            const idem = await formOf();
            const made = events();
            let release; const held = new Promise((r) => { release = r; });
            let reached; const atToday = new Promise((r) => { reached = r; });
            // A is held at Today before Today looks its key up; B goes straight through.
            today.todayHook = () => { today.todayHook = null; reached(); return held.then(() => null); };
            const pressA = remind(d, idem);
            await atToday;
            clock = c0 + 100;
            const b = await remind(d, idem);
            release();
            const a = await pressA;
            const [askA, askB] = today.todayRequests.slice(-2).map((r) => r.body.starts_at);
            equal(askA, at(0), 'A asks its own press');
            equal(askB, at(100), 'B asks its later press');
            equal(today.todayKeys.get(today.todayRequests[today.todayRequests.length - 1].headers['idempotency-key']).starts_at, at(100), 'Today keeps B\'s start');
            equal(events(), made + 1, 'one reminder');
            assert(confirmed(b), noticeOf(b));
            assert(confirmed(a), `A: ${noticeOf(a)}`);
        });

        await check('reminder-idempotency::reversed-presses: A first, then B: both confirm one reminder', async () => {
            clock = c0;
            const d = await raffle('Moss', 20 * HOUR);
            const idem = await formOf();
            const made = events();
            const a = await remind(d, idem);
            clock = c0 + 100;
            const b = await remind(d, idem);
            equal(events(), made + 1, 'one reminder');
            assert(confirmed(a) && confirmed(b), `${noticeOf(a)} / ${noticeOf(b)}`);
        });

        await check('reminder-idempotency::reversed-presses: a resend after the close changed warns', async () => {
            clock = c0;
            const d = await raffle('Rust', 20 * HOUR);
            const idem = await formOf();
            const made = events();
            await remind(d, idem);
            const moved = await raffle('Rust', 18 * HOUR);
            equal(moved.id, d.id, 'the same drop');
            clock = c0 + 100;
            const again = await remind(moved, idem);
            equal(events(), made + 1, 'Today replayed the first event');
            assert(!confirmed(again) && noticeOf(again).startsWith('Nothing new was added.'), noticeOf(again));
        });
    } finally {
        await t.close();
    }
}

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
                for (const [status, says] of [[503, 'may have been added. Look on Today before you add it again.'], [422, 'This attempt failed: OpenVibe.Today said no.']]) {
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

        await check('a keyed resend after a lost reply that Today refuses says this attempt failed and to look on Today', async () => {
            const d = await t.ctx.catalogue.upsertDrop({ brand: 'Asics', model: 'Gel-Kayano 14', colourway: 'Olive', price: 15000, currency: 'USD', sourceName: 'Asics', sourceUrl: 'https://www.asics.com/us/en-us/gel-kayano-14', sourceKey: 'idem-lost-refused', releaseAt: at(75 * HOUR) });
            const presses = [
                [formKeyOf((await t.get('/kids', { as: ada })).text), (idem) => kids(ada, kidsForm(idem, '9'))],
                [formKeyOf((await t.get('/drops', { as: ada })).text), (idem) => t.get(`/drops/${encodeURIComponent(d.id)}/remind`, { as: ada, method: 'POST', form: { idem } })],
            ];
            for (const [idem, press] of presses) {
                const made = events();
                today.todayHook = () => ({ delayMs: 1200 });
                try { await press(idem); } finally { today.todayHook = null; }
                equal(events(), made + 1, 'the first press is on Today, its reply lost');
                today.todayHook = () => ({ status: 401 });
                let res;
                try { res = await press(idem); } finally { today.todayHook = null; }
                const notice = noticeOf(res);
                assert(notice.startsWith('This attempt failed: OpenVibe.Today said no.'), notice);
                assert(notice.includes('that one may already be on Today: look there before you add it again'), notice);
                assert(!/not added|could not add/i.test(notice), `the first press may be on Today: ${notice}`);
                assert(!/never added twice/.test(notice), notice);
            }
            // A form drawn before this change (no key) keeps main's words: without a key a refusal is about this press.
            today.todayHook = () => ({ status: 422 });
            try { assert(noticeOf(await kids(ada, kidsForm(null))).includes('OpenVibe.Today said no, so the reminder was not added.')); } finally { today.todayHook = null; }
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

        const { releaseKey } = require('../server/follows');
        const noted = async (d) => (await t.ctx.s.db.many('SELECT status FROM shoe_follow_reminders WHERE drop_id = $1 OR release_key = $2', [d.id, releaseKey(d)])).map((r) => r.status);

        await check('reminder-idempotency::rescheduled-drop: a resend after the release moved is not confirmed or noted for the new time', async () => {
            const d = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Blue', sourceKey: 'idem-move', releaseAt: at(72 * HOUR) });
            const idem = formKeyOf((await t.get('/drops', { as: ada })).text);
            const made = events();
            today.todayHook = () => ({ delayMs: 1200 });
            let lost;
            try { lost = await remind(ada, d, idem); } finally { today.todayHook = null; }
            assert(!noticeOf(lost).includes('is on your OpenVibe.Today agenda'), noticeOf(lost));
            equal(events(), made + 1, 'Today made the +72 h reminder though the reply was lost');
            // The same source link, read again with the release 8 hours later: the same drop row, a new time.
            const moved = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Blue', sourceKey: 'idem-move', releaseAt: at(80 * HOUR) });
            equal(moved.id, d.id, 'the same drop');
            const again = await remind(ada, moved, idem);
            equal(events(), made + 1, 'Today replayed the first event');
            equal(today.todayKeys.get(keyOf(today.todayRequests.length - 1)).starts_at, at(72 * HOUR), 'at the old time');
            const notice = noticeOf(again);
            assert(!notice.includes('is on your OpenVibe.Today agenda'), `a false confirmation: ${notice}`);
            assert(notice.startsWith('Nothing new was added.') && notice.includes('open this page again to add the new time'), notice);
            equal((await noted(moved)).length, 0, 'not noted as sent for follows, so a follow still adds +80 h');
            // A new page is a new key: the new time goes on Today and is noted.
            const fresh = await remind(ada, moved, formKeyOf((await t.get('/drops', { as: ada })).text));
            equal(events(), made + 2);
            assert(noticeOf(fresh).startsWith('The drop is on your OpenVibe.Today agenda'), noticeOf(fresh));
            equal((await noted(moved)).join(), 'sent');
        });

        await check('reminder-idempotency::rescheduled-drop: only the read time changing is the same reminder, and it is sent', async () => {
            const d = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Gold', sourceKey: 'idem-reread', releaseAt: at(100 * HOUR), fetchedAt: at(-2 * HOUR) });
            const idem = formKeyOf((await t.get('/drops', { as: ada })).text);
            const made = events();
            today.todayHook = () => ({ delayMs: 1200 });
            try { await remind(ada, d, idem); } finally { today.todayHook = null; }
            const reread = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Gold', sourceKey: 'idem-reread', releaseAt: at(100 * HOUR), fetchedAt: at(-HOUR) });
            const again = await remind(ada, reread, idem);
            const [first, second] = today.todayRequests.slice(-2).map((r) => r.body.description);
            assert(first !== second, 'the resend\'s words differ (the read time)');
            equal(events(), made + 1, 'one reminder');
            assert(noticeOf(again).startsWith('The drop is on your OpenVibe.Today agenda'), noticeOf(again));
            equal((await noted(reread)).join(), 'sent');
        });

        await check('reminder-idempotency::rescheduled-drop: an open raffle resent later (its start is the press) is the same reminder', async () => {
            const d = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Pink', sourceKey: 'idem-raffle', releaseAt: at(110 * HOUR), entryOpensAt: at(-2 * HOUR), entryClosesAt: at(20 * HOUR) });
            const idem = formKeyOf((await t.get('/drops', { as: ada })).text);
            const made = events();
            today.todayHook = () => ({ delayMs: 1200 });
            try { await remind(ada, d, idem); } finally { today.todayHook = null; }
            const again = await remind(ada, d, idem);
            const [first, second] = today.todayRequests.slice(-2).map((r) => r.body.starts_at);
            assert(Date.parse(second) > Date.parse(first), `the resend asks a later start: ${first} / ${second}`);
            equal(events(), made + 1, 'one reminder');
            assert(noticeOf(again).startsWith('The raffle is on your OpenVibe.Today agenda'), noticeOf(again));
            equal((await noted(d)).join(), 'sent');
        });

        // A raffle longer than a day goes to Today with no end (Today allows an end within a day); its close is in the
        // words. The source then shortens it: a resend answered with the first event is not this raffle.
        await check('reminder-idempotency::shortened-raffle: a resend after a long raffle was cut short warns and is not noted', async () => {
            const d = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Teal', sourceKey: 'idem-long-raffle', releaseAt: at(72 * HOUR), entryOpensAt: at(HOUR), entryClosesAt: at(26 * HOUR) });
            const idem = formKeyOf((await t.get('/drops', { as: ada })).text);
            const made = events();
            today.todayHook = () => ({ delayMs: 1200 });
            let lost;
            try { lost = await remind(ada, d, idem); } finally { today.todayHook = null; }
            assert(!noticeOf(lost).includes('is on your OpenVibe.Today agenda'), noticeOf(lost));
            equal(events(), made + 1, 'Today made the raffle reminder though the reply was lost');
            const first = today.todayKeys.get(keyOf(today.todayRequests.length - 1));
            equal(first.ends_at, undefined, 'a 25 h window is sent with no end');
            const cut = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Teal', sourceKey: 'idem-long-raffle', releaseAt: at(72 * HOUR), entryOpensAt: at(HOUR), entryClosesAt: at(20 * HOUR) });
            equal(cut.id, d.id, 'the same drop');
            const again = await remind(ada, cut, idem);
            equal(today.todayRequests[today.todayRequests.length - 1].body.ends_at, at(20 * HOUR), 'the resend asks the new close');
            equal(events(), made + 1, 'Today replayed the first event');
            const notice = noticeOf(again);
            assert(!notice.includes('is on your OpenVibe.Today agenda'), `a false confirmation: ${notice}`);
            assert(notice.startsWith('Nothing new was added.'), notice);
            equal((await noted(cut)).length, 0, 'not noted as sent, so a follow still adds the shortened raffle');
        });

        await check('reminder-idempotency::shortened-raffle: an unchanged long raffle resent is confirmed once', async () => {
            const d = await t.ctx.catalogue.upsertDrop({ ...shoe, colourway: 'Olive', sourceKey: 'idem-long-same', releaseAt: at(72 * HOUR), entryOpensAt: at(HOUR), entryClosesAt: at(26 * HOUR) });
            const idem = formKeyOf((await t.get('/drops', { as: ada })).text);
            const made = events();
            today.todayHook = () => ({ delayMs: 1200 });
            try { await remind(ada, d, idem); } finally { today.todayHook = null; }
            const again = await remind(ada, d, idem);
            equal(events(), made + 1, 'one reminder');
            assert(noticeOf(again).startsWith('The raffle is on your OpenVibe.Today agenda'), noticeOf(again));
            equal((await noted(d)).join(), 'sent');
        });
    } finally {
        await t.close();
    }
    await midnightReplay();
    await reversedPresses();
    done();
})().catch((err) => { console.error(err); process.exit(1); });
