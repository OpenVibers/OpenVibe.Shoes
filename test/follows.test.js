'use strict';

/**
 * Follow a brand or a collaborator (SHOES_FOLLOWS, off by default). A person's follows match drops by brand or by
 * collaborator in any case; one release (its variant rows) is one match and one Today event; "Add to Today" sends each
 * once even when pressed twice at once, keeps a claim when Today's reply never came and retries with the same
 * Idempotency-Key, frees it only on a sure refusal, checks the follow again right before each send, and skips a
 * release "Remind me" already put on Today.
 */
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');

const HOUR = 3600_000;
const T0 = Math.floor(Date.now() / 1000) * 1000;
const at = (ms) => new Date(T0 + ms).toISOString();
let skew = 0;
const clock = () => Date.now() + skew;

const drop = (key, o) => ({
    model: '6-Inch Boot', releaseAt: at(48 * HOUR), price: 39600, currency: 'JPY',
    sourceName: 'Timberland Japan', sourceUrl: `https://www.timberland.co.jp/${key}`, sourceKey: key, ...o,
});

(async () => {
    await check('off by default: no /follows, and the calendar does not offer it', async () => {
        const off = await boot();
        try {
            const user = off.network.addUser('grace');
            equal((await off.get('/follows', { as: user })).status, 404);
            equal((await off.get('/follows', { as: user, form: { kind: 'brand', name: 'Nike' } })).status, 404);
            equal((await off.get('/follows/remind', { as: user, form: { go: '1' } })).status, 404);
            assert(!(await off.get('/drops', { as: user })).text.includes('href="/follows"'), 'no follow link while off');
            equal(Number(await off.ctx.s.db.value('SELECT COUNT(*)::int FROM shoe_follows')), 0);
        } finally { await off.close(); }
    });

    const t = await boot({ env: { SHOES_FOLLOWS: '1', SHOES_UPSTREAM_TIMEOUT_MS: '600' }, now: clock });
    const today = t.upstreams.state;
    const sentFor = (word) => today.todayRequests.filter((r) => r.body.title.includes(word));
    const db = t.ctx.s.db;
    try {
        const ada = t.network.addUser('ada');
        const cat = t.ctx.catalogue;
        // One release in two variant rows, a collaboration under another brand, one that matches nothing, one already out.
        await cat.upsertDrop(drop('sonic-a', { brand: 'Timberland', colourway: 'Sonic Blue', collaborator: 'Sonic the Hedgehog', styleCode: 'TB0A1' }));
        await cat.upsertDrop(drop('sonic-b', { brand: 'Timberland', colourway: 'Sonic Blue', collaborator: 'Sonic the Hedgehog', styleCode: 'TB0A2' }));
        await cat.upsertDrop(drop('puma-sonic', { brand: 'Puma', model: 'Suede', colourway: 'Ring Gold', collaborator: 'SONIC THE HEDGEHOG', releaseAt: at(72 * HOUR) }));
        await cat.upsertDrop(drop('adidas', { brand: 'Adidas', model: 'Samba', colourway: 'Cloud White' }));
        await cat.upsertDrop(drop('old', { brand: 'Timberland', colourway: 'Wheat', releaseAt: at(-HOUR) }));

        await check('follow a brand and a collaborator; a repeat in another case is the same follow', async () => {
            const a = await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'timberland' } });
            equal(a.status, 302);
            await t.get('/follows', { as: ada, form: { kind: 'collaborator', name: 'Sonic the Hedgehog' } });
            const again = await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'TIMBERLAND' } });
            assert(decodeURIComponent(again.headers.get('location')).includes('already follow'), again.headers.get('location'));
            equal(Number(await db.value('SELECT COUNT(*)::int FROM shoe_follows')), 2);
            equal((await t.get('/follows', { as: ada, form: { kind: 'shop', name: 'x' } })).headers.get('location').includes('Choose'), true);
            equal((await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'Nike' }, origin: 'https://evil.example' })).status, 403);
        });

        await check('the page lists each matching upcoming release once, and offers to add them', async () => {
            const page = await t.get('/follows', { as: ada });
            equal(page.status, 200);
            equal((page.text.match(/<li class="sh-drop">/g) || []).length, 2);
            assert(page.text.includes('Puma Suede with SONIC THE HEDGEHOG'), 'the collaboration under another brand matches');
            assert(!page.text.includes('Samba') && !page.text.includes('Wheat'), 'no other brand, no past release');
            assert(page.text.includes('Add 2 to Today'), 'one button for the new ones');
            // Today takes nothing narrower than followers, so the page says who sees them before the press.
            assert(page.text.includes('seen by you and by the people who follow you'), 'says who sees them on Today');
            assert((await t.get('/drops', { as: ada })).text.includes('href="/follows"'), 'the calendar links it');
        });

        await check('two presses at once put each release on Today once, as followers (Today refuses private), with a key', async () => {
            const [a, b] = await Promise.all([t.get('/follows/remind', { as: ada, form: { go: '1' } }), t.get('/follows/remind', { as: ada, form: { go: '1' } })]);
            equal([a.status, b.status], [302, 302]);
            equal(today.todayRequests.length, 2);
            equal(sentFor('Timberland').length, 1);
            equal(today.todayEvents, 2);
            const said = [a, b].map((r) => decodeURIComponent(r.headers.get('location'))).join(' ');
            assert(said.includes('now on your OpenVibe.Today agenda. On Today it is seen by you and by the people who follow you'), said);
            for (const r of today.todayRequests) {
                equal(r.body.visibility, 'followers');
                assert(/^shoes-follow-shfr_/.test(r.headers['idempotency-key']), 'an Idempotency-Key');
                assert(r.headers.authorization.startsWith('Bearer '), 'the person\'s own token');
            }
            const again = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            assert(decodeURIComponent(again.headers.get('location')).includes('Nothing new'), again.headers.get('location'));
            equal(today.todayRequests.length, 2);
            assert((await t.get('/follows', { as: ada })).text.includes('Every one is on your Today agenda'));
        });

        await check('a reply that comes after the timeout is retried with the same key, and makes one event', async () => {
            await cat.upsertDrop(drop('late', { brand: 'Timberland', colourway: 'Late Black', releaseAt: at(96 * HOUR) }));
            today.todayHook = ({ body }) => (body.description.includes('Late Black') ? { delayMs: 1500 } : null);
            const first = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            assert(decodeURIComponent(first.headers.get('location')).includes('could not be added'), first.headers.get('location'));
            equal(today.todayEvents, 3);
            today.todayHook = null;
            const soon = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            assert(decodeURIComponent(soon.headers.get('location')).includes('still being added'), soon.headers.get('location'));
            equal(today.todayRequests.length, 3);
            skew = 3 * 60_000;
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            const late = today.todayRequests.filter((r) => r.body.description.includes('Late Black'));
            equal(late.length, 2);
            equal(late[0].headers['idempotency-key'], late[1].headers['idempotency-key']);
            equal(today.todayEvents, 3);
            equal(await db.value("SELECT status FROM shoe_follow_reminders WHERE event_id IS NOT NULL AND drop_id IN (SELECT id FROM shoe_drops WHERE colourway = 'Late Black')"), 'sent');
        });

        await check('a sure refusal frees the release for the next press', async () => {
            await cat.upsertDrop(drop('refused', { brand: 'Timberland', colourway: 'Refused Red', releaseAt: at(100 * HOUR) }));
            today.todayHook = () => ({ status: 422 });
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            equal(Number(await db.value("SELECT COUNT(*)::int FROM shoe_follow_reminders r JOIN shoe_drops d ON d.id = r.drop_id WHERE d.colourway = 'Refused Red'")), 0);
            today.todayHook = null;
            const ok = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            assert(decodeURIComponent(ok.headers.get('location')).includes('1 drop is now on'), ok.headers.get('location'));
        });

        await check('an unfollow while Today is answering stops the next send of that follow', async () => {
            await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'Converse' } });
            await cat.upsertDrop(drop('cv1', { brand: 'Converse', model: 'Chuck 70', colourway: 'Parchment', releaseAt: at(30 * HOUR) }));
            await cat.upsertDrop(drop('cv2', { brand: 'Converse', model: 'Chuck 70', colourway: 'Black', releaseAt: at(31 * HOUR) }));
            today.todayHook = async ({ body }) => {
                if (body.title.includes('Converse')) await db.exec("DELETE FROM shoe_follows WHERE name = 'Converse'");
                return null;
            };
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            today.todayHook = null;
            equal(sentFor('Converse').length, 1);
        });

        await check('"Remind me" on the calendar counts: a follow does not add the same release again', async () => {
            const nb = await cat.upsertDrop(drop('nb', { brand: 'Timberland', colourway: 'Premium Wheat', releaseAt: at(120 * HOUR) }));
            const r = await t.get(`/drops/${nb.id}/remind`, { as: ada, form: { go: '1' } });
            equal(r.status, 302);
            equal(sentFor('Timberland').filter((x) => x.body.starts_at === nb.release_at).length, 1);
            assert((await t.get('/follows', { as: ada })).text.includes('Every one is on your Today agenda'));
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            equal(sentFor('Timberland').filter((x) => x.body.starts_at === nb.release_at).length, 1);
        });

        await check('a followed release with a raffle goes on Today as the raffle\'s window, as "Remind me" does', async () => {
            await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'Asics' } });
            const base = { brand: 'Asics', model: 'Gel-Kayano 14', colourway: 'Cream', releaseAt: at(140 * HOUR) };
            await cat.upsertDrop(drop('asics-a', { ...base, styleCode: 'AS1' }));
            // The raffle is stated on the other variant row only: the release is one group, as on the calendar.
            await cat.upsertDrop(drop('asics-b', {
                ...base, styleCode: 'AS2', entryOpensAt: at(20 * HOUR), entryClosesAt: at(26 * HOUR),
                entryWho: 'Members in Japan', entryUrl: 'https://www.asics.com/jp/raffle/kayano',
            }));
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            const sent = sentFor('Asics');
            equal(sent.length, 1);
            const body = sent[0].body;
            equal([body.starts_at, body.ends_at], [at(20 * HOUR), at(26 * HOUR)]);
            assert(body.title.startsWith('Raffle: Asics Gel-Kayano 14'), body.title);
            assert(body.description.includes('https://www.asics.com/jp/raffle/kayano') && body.description.includes('Members in Japan'), body.description);
            assert(body.description.includes('because you follow it'), body.description);
            equal(body.visibility, 'followers');
        });

        await check('a retry Today refuses (the session expired) keeps the claim: the next press replays the key, no second event', async () => {
            await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'Vans' } });
            await cat.upsertDrop(drop('vans', { brand: 'Vans', model: 'Old Skool', colourway: 'Checker', releaseAt: at(150 * HOUR) }));
            // The first press is made at Today, but its reply comes after Shoes stopped waiting.
            today.todayHook = ({ body }) => (body.title.includes('Vans') ? { delayMs: 1500 } : null);
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            const made = today.todayEvents;
            // The retry, minutes later, is refused before Today looks the key up: the token has expired.
            skew += 3 * 60_000;
            today.todayHook = ({ body }) => (body.title.includes('Vans') ? { status: 401 } : null);
            const refused = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            const said = decodeURIComponent(refused.headers.get('location'));
            assert(said.includes('could not be added'), said);
            // The first send may be on Today: the notice must not say it was not added, nor name Today's address.
            assert(!said.includes('was not added') && said.includes('may already have put it on Today'), said);
            assert(!said.includes(new URL(t.ctx.config.today.internalUrl).host) && !/answered \d{3}|\/api\/v1\/events/.test(said), said);
            equal(await db.value("SELECT r.status FROM shoe_follow_reminders r JOIN shoe_drops d ON d.id = r.drop_id WHERE d.brand = 'Vans'"), 'sending');
            // Signed in again: the next press sends the same key at once, and Today answers the event it made.
            today.todayHook = null;
            const back = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            assert(decodeURIComponent(back.headers.get('location')).includes('1 drop is now on'), back.headers.get('location'));
            const vans = sentFor('Vans');
            equal(vans.length, 3);
            equal(new Set(vans.map((r) => r.headers['idempotency-key'])).size, 1);
            equal(today.todayEvents, made);
            equal(await db.value("SELECT r.status FROM shoe_follow_reminders r JOIN shoe_drops d ON d.id = r.drop_id WHERE d.brand = 'Vans'"), 'sent');
        });

        await check('one press with a refused retry and a refused first send: the notice keeps "may already be on Today"', async () => {
            await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'Reebok' } });
            await cat.upsertDrop(drop('reebok-1', { brand: 'Reebok', model: 'Club C', colourway: 'Chalk', releaseAt: at(151 * HOUR) }));
            // The first release's first send is made at Today, but the reply comes after Shoes stopped waiting.
            today.todayHook = ({ body }) => (body.title.includes('Reebok') ? { delayMs: 1500 } : null);
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            // Minutes later a second release matches, and the session has expired: Today refuses both sends of the
            // next press, the retry of the first and the first send of the second (which is sent last).
            skew += 3 * 60_000;
            await cat.upsertDrop(drop('reebok-2', { brand: 'Reebok', model: 'Club C', colourway: 'Navy', releaseAt: at(152 * HOUR) }));
            today.todayHook = ({ body }) => (body.title.includes('Reebok') ? { status: 401 } : null);
            const refused = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            const said = decodeURIComponent(refused.headers.get('location'));
            assert(said.includes('2 could not be added'), said);
            assert(!said.includes('was not added') && said.includes('may already have put it on Today'), said);
            today.todayHook = null;
            const back = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            assert(decodeURIComponent(back.headers.get('location')).includes('2 drops are now on'), back.headers.get('location'));
        });

        await check('a press that adds one release and has a refused retry of another: the page shows the whole notice', async () => {
            await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'Brooks' } });
            const first = await cat.upsertDrop(drop('brooks-1', { brand: 'Brooks', model: 'Ghost', colourway: 'Black', releaseAt: at(153 * HOUR) }));
            // The first release is made at Today, but the reply comes after Shoes stopped waiting.
            today.todayHook = ({ body }) => (body.title.includes('Brooks') ? { delayMs: 1500 } : null);
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            // Minutes later a second release matches; Today adds it but refuses the retry of the first.
            skew += 3 * 60_000;
            await cat.upsertDrop(drop('brooks-2', { brand: 'Brooks', model: 'Ghost', colourway: 'White', releaseAt: at(154 * HOUR) }));
            today.todayHook = ({ body }) => (body.title.includes('Brooks') && body.starts_at === first.release_at ? { status: 422 } : null);
            try {
                const press = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
                const said = decodeURIComponent(new URL(press.headers.get('location'), 'http://x').searchParams.get('notice'));
                assert(said.includes('1 drop is now on') && said.includes('may already have put it on Today'), said);
                // The page reads the notice back from the address: the caveat must be there to its last word.
                const page = await t.get(`/follows?notice=${encodeURIComponent(said)}`, { as: ada });
                assert(page.text.includes('look there before you add it another way. Pressing again never adds it twice.'), page.text.match(/sh-notice[^<]*/));
            } finally { today.todayHook = null; }
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
        });

        await check('"Remind me" pressed while follows are off still counts once they are on', async () => {
            const gt = await cat.upsertDrop(drop('asics-gt', { brand: 'Asics', model: 'GT-2160', colourway: 'Silver', releaseAt: at(160 * HOUR) }));
            t.ctx.config.follows.enabled = false;
            try {
                equal((await t.get(`/drops/${gt.id}/remind`, { as: ada, form: { go: '1' } })).status, 302);
            } finally { t.ctx.config.follows.enabled = true; }
            equal(sentFor('GT-2160').length, 1);
            await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            equal(sentFor('GT-2160').length, 1);
        });

        await check('a slow Today: one press stops starting sends after its time budget, so it answers before the proxy gives up', async () => {
            await t.get('/follows', { as: ada, form: { kind: 'brand', name: 'Saucony' } });
            for (let i = 0; i < 6; i++) await cat.upsertDrop(drop(`sc${i}`, { brand: 'Saucony', model: 'Jazz', colourway: `C${i}`, releaseAt: at((170 + i) * HOUR) }));
            // Each answer takes ten seconds (the clock moves on while Today works).
            today.todayHook = ({ body }) => { if (body.title.includes('Saucony')) skew += 10_000; return null; };
            try {
                const slow = await t.get('/follows/remind', { as: ada, form: { go: '1' } });
                const sent = sentFor('Saucony').length;
                assert(sent >= 1 && sent < 6, `sent ${sent}`);
                assert(decodeURIComponent(slow.headers.get('location')).includes('more: press again'), slow.headers.get('location'));
                await t.get('/follows/remind', { as: ada, form: { go: '1' } });
                await t.get('/follows/remind', { as: ada, form: { go: '1' } });
            } finally { today.todayHook = null; }
            equal(sentFor('Saucony').length, 6);
        });

        await check('the follow forms sit behind the vhost\'s form limit, as the other writes do', async () => {
            const conf = require('fs').readFileSync(require('path').join(__dirname, '..', 'deploy', 'nginx', 'open.shoes.conf'), 'utf8');
            const m = conf.match(/location ~ (\S+) \{\s*limit_req zone=shoes_forms/);
            assert(m, 'the forms location');
            const forms = new RegExp(m[1]);
            for (const p of ['/drops/x/remind', '/follows', '/follows/remind', '/follows/shfw_01JABCDEFGHJKMNPQRSTVWXYZ0/remove']) assert(forms.test(p), `${p} is limited`);
            assert(!forms.test('/follows/x/remove/more') && !forms.test('/drops'), 'nothing else');
        });

        await check('one person never sees or removes another\'s follows', async () => {
            const bob = t.network.addUser('bob');
            assert(!(await t.get('/follows', { as: bob })).text.includes('Sonic'), 'bob follows nothing');
            const id = await db.value("SELECT id FROM shoe_follows WHERE name = 'timberland'");
            await t.get(`/follows/${id}/remove`, { as: bob, form: { go: '1' } });
            equal(Number(await db.value('SELECT COUNT(*)::int FROM shoe_follows WHERE id = $1', [id])), 1);
            await t.get(`/follows/${id}/remove`, { as: ada, form: { go: '1' } });
            equal(Number(await db.value('SELECT COUNT(*)::int FROM shoe_follows WHERE id = $1', [id])), 0);
        });
    } finally {
        await t.close();
    }
    done();
})();
