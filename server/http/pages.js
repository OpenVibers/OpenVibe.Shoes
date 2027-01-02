'use strict';

/**
 * Shoes' server-rendered pages. They work without JavaScript: forms are plain POSTs and every link is a real link.
 * Public pages are served public; a page drawn for a signed-in person is private, no-store.
 *
 *   /                         the room's front door (sc.room: hero, proof, rails, scenes, explore, dev, faq)
 *   /shoes                    search and facets
 *   /shoe/:slug               one model: offers, own snapshots, size curve, cited facts, the watch form
 *   /shoe/:slug/watch         POST: a price watch through OpenVibe.Watch
 *   /track                    a pasted listing link, through Watch's own fetch rules
 *   /drops                    the official release calendar, with "remind me" on Today
 *   /drops/:id/remind         POST: put the release on the person's Today agenda
 *   /watches                  a signed-in person's watches
 *   /follows                  the brands and collaborators a person follows, their new drops, "Add to Today" (SHOES_FOLLOWS)
 *   /developers               the API
 *   /robots.txt, /sitemap.xml, /llms.txt, /llms-full.txt
 */
const express = require('express');
const { asyncRouter } = require('./router');
const { sameOrigin } = require('./principal');
const { send } = require('../render/layout');
const views = require('../views');
const parse = require('../domain/parse');
const discovery = require('./discovery');
const productCatalog = require('../product-catalog');
const reminderKeys = require('../reminder-key');
const { todayFailureNotice, watchFailureNotice } = require('../upstreams');

// The one Share sheet (openvibe-shared ov-share.js): its stylesheet and script, and the gate that draws itself from
// markup. A page with a Share button needs the shared navbar, which loads the sheet on the first press.
const SHARE_HEAD = `<link rel="stylesheet" href="${require('openvibe-shared/serve').url('ov-share.css')}"><script src="${require('openvibe-shared/serve').url('ov-share.js')}" defer></script>`;

// A raffle drop's reminder is the raffle's window, and every drop reminder goes to Today as 'followers'
// (DROP_REMINDER_VISIBILITY, server/domain/drops.js): here and for a follow's reminders.
const { raffleReminder, DROP_REMINDER_VISIBILITY } = require('../domain/drops');

// A resend from a page whose reminder was cancelled on Today since: Today answers that cancelled event, so nothing is added.
const CANCELLED_NOTICE = 'That reminder was cancelled on OpenVibe.Today, so nothing was added. Open the page again to add a new one.';

// A keyed press Today refused added nothing this time, but it may be the resend of a press whose answer was lost and
// that Today did make: Today checks the token and the body before the key, so a refusal says nothing about that one.
const keyedRefusalNotice = (out) => `${out.code === 'shoes.today_no_token' ? 'This attempt failed: this session has no Network token, so Shoes could not ask OpenVibe.Today.' : 'This attempt failed: OpenVibe.Today said no.'}`
    + ' If an earlier press of this form got no answer, that one may already be on Today: look there before you add it again.';
const utcDay = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const utcTime = (iso) => `${new Date(iso).toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })} UTC`;
const utcWindow = (e) => `${utcTime(e.starts_at)}${e.ends_at ? ` to ${utcTime(e.ends_at)}` : ''}`;

const SORTS = new Set(['recent', 'drop', 'price', 'price_desc', 'popular', 'name']);
const PER_PAGE = 24;

function createPageRoutes(ctx) {
    const { config, catalogue, upstreams } = ctx;
    const r = asyncRouter();
    r.use(express.urlencoded({ extended: false, limit: '64kb' }));
    const page = (req, res, o, status = 200) => send(res, status, { viewer: req.viewer, config, path: req.originalUrl, ...o });
    const signedIn = (req) => req.viewer && req.viewer.kind === 'user' && req.viewer.subject;
    const base = () => String(config.baseUrl).replace(/\/+$/, '');
    // Bounded, but long enough for the longest notice Shoes itself composes (a follow press that adds some, has some
    // still being added, a refused retry and more to send is about 450 characters): a cut one drops its last caveat.
    const NOTICE_MAX = 600;
    const noticeOf = (req) => (typeof req.query.notice === 'string' ? req.query.notice.slice(0, NOTICE_MAX) : null);
    const followsOn = () => Boolean(config.follows && config.follows.enabled);
    const guardOrigin = (req, res) => {
        if (req.viewer && req.viewer.kind === 'user' && req.viewer.token && !sameOrigin(req, base())) {
            page(req, res, { title: 'Not from this site', body: views.signIn({ title: 'That came from somewhere else', next: '/' }), active: '/' }, 403);
            return false;
        }
        return true;
    };

    r.get('/', async (req, res) => {
        const now = Date.now();
        const [facets, dropping, popular, jobs] = await Promise.all([
            catalogue.facets(),
            catalogue.listDrops({ from: new Date(now).toISOString(), to: new Date(now + 7 * 86400_000).toISOString(), limit: 12 }),
            catalogue.listShoes({ sort: 'popular', limit: 8 }),
            catalogue.lastJobRuns(),
        ]);
        const dropsToday = await catalogue.listShoes({ sort: 'drop', limit: 12 });
        let curveModel = null; let curve = null;
        for (const m of popular.slice(0, 6)) {
            const c = await catalogue.curve(m.id);
            if (c.points.length) { curveModel = m; curve = c; break; }
        }
        const sceneDrop = dropping[0] || (await catalogue.listDrops({ from: new Date(now).toISOString(), limit: 1 }))[0] || null;
        const body = views.home({ facets, dropping, dropsToday, popular, curveModel, curve, sceneDrop, jobs, now, signedIn: signedIn(req) });
        return page(req, res, {
            title: null,
            description: discovery.DESCRIPTION,
            body,
            active: '/',
            index: true,
            jsonLd: discovery.homeJsonLd(config),
        });
    });

    r.get('/shoes', async (req, res) => {
        // "Nike Pegasus, size 10" (the home search's first hint) searches "Nike Pegasus" in size 10; a size chosen
        // in the size filter wins over one typed in the box.
        const typed = parse.searchOf(typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '');
        const q = typed.q || '';
        const brand = typeof req.query.brand === 'string' ? req.query.brand.trim().slice(0, 80) : '';
        const size = (typeof req.query.size === 'string' ? req.query.size.trim().slice(0, 12) : '') || typed.size || '';
        const condition = ['new', 'used', 'deadstock'].includes(req.query.condition) ? req.query.condition : '';
        const store = typeof req.query.store === 'string' ? req.query.store.trim().slice(0, 120) : '';
        const sort = SORTS.has(req.query.sort) ? req.query.sort : 'recent';
        const pageNo = Math.max(1, Math.min(200, parseInt(req.query.page, 10) || 1));
        const filters = { q: q || null, brand: brand || null, size: size || null, condition: condition || null, store: store || null };
        const [models, facets, total] = await Promise.all([
            catalogue.listShoes({ ...filters, sort, limit: PER_PAGE, offset: (pageNo - 1) * PER_PAGE }),
            catalogue.facets(),
            catalogue.countShoes(filters),
        ]);
        return page(req, res, {
            title: q ? `Shoes matching “${q}”` : 'Every shoe',
            description: 'Search every shoe in Open.Shoes by brand, model, size and condition; every price is all-in with its store and the time it was checked.',
            body: views.shoesIndex({ models, facets, query: { ...filters, sort }, page: pageNo, total }),
            active: '/shoes',
            robots: q || brand || size || condition || store ? 'noindex, follow' : 'index, follow',
        });
    });

    const expansionFaq = (name, text) => [{ '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } }] }];
    r.get('/products', (req, res) => res.redirect(302, `/api/v1/products${req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''}`));
    for (const [route, kind, title, description] of [
        ['/laces', 'laces', 'Shoelaces and lacing guides', 'Estimate lace length from eyelet spacing and lacing method, then follow simple lacing diagrams.'],
        ['/socks', 'socks', 'Sock sizing by shoe size', 'Use the sock maker’s size chart for the correct shoe-size range, material and use.'],
        ['/care', 'care', 'Shoe care by upper material', 'Manufacturer-sourced shoe-care notes for leather, suede, knit, canvas, mesh and nubuck.'],
        ['/kids', 'kids', 'Baby and kids shoe fit guide', 'Measure growing feet, consult brand charts and set an optional remeasure reminder.'],
    ]) r.get(route, (req, res) => page(req, res, {
        title, description, body: views.expansionPage({ kind, signedIn: Boolean(signedIn(req)), notice: noticeOf(req), formKey: kind === 'kids' && signedIn(req) ? reminderKeys.formKey() : null }), active: route,
        index: true, jsonLd: expansionFaq(`How do I use ${title.toLowerCase()}?`, description),
    }));

    r.get('/lace-length', (req, res) => {
        const result = req.query.eyelet_pairs ? productCatalog.laceLength({
            eyeletPairs: Number(req.query.eyelet_pairs), method: String(req.query.method || 'criss-cross'),
            horizontalCm: req.query.horizontal_cm === undefined ? 3.5 : Number(req.query.horizontal_cm),
            verticalCm: req.query.vertical_cm === undefined ? 2.5 : Number(req.query.vertical_cm),
            endsCm: req.query.ends_cm === undefined ? 25 : Number(req.query.ends_cm),
        }) : null;
        return page(req, res, { title: 'Lace length finder', description: 'Estimate lace length using eyelet count, spacing and method.', body: views.expansionPage({ kind: 'laces', result }), active: '/laces', index: true,
            jsonLd: [{ '@type': 'HowTo', name: 'Find a lace length that fits your lacing', step: ['Count eyelet pairs on one shoe.', 'Measure horizontal and vertical spacing in centimeters.', 'Choose a lacing pattern and tie-end length.', 'Compare the rounded estimate with your current lace.'].map((text) => ({ '@type': 'HowToStep', text })) }, ...expansionFaq('Is this lace length exact?', 'No. It is an estimate from your measurements; compare it with a lace that fits your shoe.') ] });
    });

    // A size on one maker's own chart (plan 218). The same lookup as GET /api/v1/sizes/convert.
    r.get('/sizes', (req, res) => {
        const brand = Object.hasOwn(productCatalog.SIZE_SYSTEMS, req.query.brand) ? req.query.brand : 'nike';
        const system = typeof req.query.system === 'string' ? req.query.system.slice(0, 20) : '';
        const size = typeof req.query.size === 'string' ? req.query.size.trim().slice(0, 8) : '';
        const asked = Boolean(system || size);
        const result = asked ? productCatalog.sizeConvert({ brand, system, size }) : null;
        return page(req, res, {
            title: 'Compare shoe sizes', description: 'Read one shoe size in US, UK, EU and CM on the maker’s own chart, with its source. An estimate, not a confirmed fit or stock.',
            body: views.sizesPage({ brand, system, size, asked, result }), active: '/shoes', index: !asked, robots: asked ? 'noindex, follow' : undefined,
        });
    });

    r.get('/kids/measure', (req, res) => page(req, res, { title: 'Printable foot measuring ruler', description: 'Print at actual size, verify the 10 cm calibration line, and measure each foot.', body: views.expansionPage({ kind: 'measure' }), active: '/kids', index: true,
        jsonLd: [{ '@type': 'HowTo', name: 'Measure a child’s foot at home', step: ['Print at 100% / Actual Size.', 'Verify the 10 cm calibration mark.', 'Measure the longest toe while the child is standing.', 'Use the larger foot measurement with the chosen brand’s chart.'].map((text) => ({ '@type': 'HowToStep', text })) }] }));

    r.post('/kids/growth-check', async (req, res) => {
        if (!signedIn(req)) return res.redirect(302, '/auth/login?next=%2Fkids');
        if (!guardOrigin(req, res)) return;
        const nickname = typeof req.body.nickname === 'string' ? req.body.nickname.trim().slice(0, 40) : '';
        const size = typeof req.body.size === 'string' ? req.body.size.trim().slice(0, 16) : '';
        const stage = req.body.stage === 'toddler' ? 'toddler' : req.body.stage === 'child' ? 'child' : '';
        // The consent names the audience it was given for. A form opened before the reminder went to followers
        // still posts consent=yes, which meant "private"; that is not consent to followers, so nothing is written
        // and the person is asked to opt in again on the current form.
        if (req.body.consent === 'yes') return res.redirect(302, `/kids?notice=${encodeURIComponent('Nothing was added. Reminders now go to Today where people who follow you can see them; read the form again and opt in if that is fine.')}`);
        if (req.body.consent !== 'followers' || !size || !stage) return res.redirect(302, `/kids?notice=${encodeURIComponent('Choose a current size and stage, then opt in to add a reminder.')}`);
        const now = ctx.s.now();
        const due = new Date(now);
        due.setUTCDate(1);
        due.setUTCMonth(due.getUTCMonth() + (stage === 'toddler' ? 3 : 6));
        const days = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0)).getUTCDate();
        due.setUTCDate(Math.min(new Date(now).getUTCDate(), days));
        due.setUTCHours(9, 0, 0, 0);
        const display = nickname ? `${nickname}: ` : '';
        // Today has no private event: it takes public or followers (followers see it on their agenda), so the
        // reminder goes as followers and the form says who sees it.
        // A double click or a resend after a lost reply sends the same key, and Today answers the one event it made.
        const idempotencyKey = reminderKeys.reminderKey('kids', { subject: req.viewer.subject, form: req.body.idem, parts: [nickname, size, stage] });
        const out = await upstreams.createTodayEvent({ kind: 'event', title: `Remeasure ${display}kids’ feet`.slice(0, 120), description: `Current shoe size: ${size}. Recheck both feet and compare with the shoe maker’s chart. This reminder contains no birthday.`, starts_at: due.toISOString(), tz: 'UTC', visibility: 'followers' }, { token: req.viewer.token, idempotencyKey });
        if (reminderKeys.replayedCancelled(out)) return res.redirect(302, `/kids?notice=${encodeURIComponent(CANCELLED_NOTICE)}`);
        // Today's own error names its internal address: it goes to the log, and the person reads plain words.
        if (!out.ok) ctx.log.warn(`[Shoes] Today did not add a kids remeasure reminder: ${out.detail}`);
        // Only a refusal surely made nothing; a timeout or a 5xx may have made it, so the notice does not open with "could not".
        // Not the keyed wording ("never added twice"): the page the person lands on draws a new form key, so a press there is a new key.
        // The date is the one Today answered: a resend of the same form the next day replays the first event, whose date
        // is a day earlier than one worked out again now.
        const answered = out.ok && out.event && Number.isFinite(Date.parse(out.event.starts_at)) ? Date.parse(out.event.starts_at) : due.getTime();
        const notice = out.ok ? `Reminder added to Today for ${utcDay(answered)}. People who follow you on Today can see it.`
            : out.refused ? (idempotencyKey ? keyedRefusalNotice(out) : `Today could not add the reminder. ${todayFailureNotice(out)}`) : todayFailureNotice(out);
        return res.redirect(302, `/kids?notice=${encodeURIComponent(notice)}`);
    });

    r.get('/shoe/:slug', async (req, res) => {
        const model = await catalogue.modelBySlug(String(req.params.slug || '').slice(0, 80));
        if (!model || !require('../domain/parse').isShoe(model.brand, model.model)) return page(req, res, { title: 'Not found', body: views.notFound(), active: '/shoes' }, 404);
        const [offers, history, curve, facts, releases] = await Promise.all([
            catalogue.offersOf(model.id),
            catalogue.history(model.id, { days: 90 }),
            catalogue.curve(model.id),
            catalogue.factsOf(model.id),
            catalogue.dropsForModel(model),
        ]);
        // The title leads with the fresh price, as the page does (UI note #1424).
        const { low, lowKnown } = views.leadPrices(offers);
        return page(req, res, {
            // "all-in" only when the store states its shipping (UI note #1470: $130.00 all-in with shipping not stated).
            title: `${model.brand} ${model.model}${low != null ? `: ${views.money(low)} ${lowKnown ? 'all-in' : 'plus shipping'}` : ''}`,
            description: `${model.brand} ${model.model}: every store's all-in price, Shoes' own price history, the size-price curve${facts.length ? ' and cited specs' : ''}.`,
            body: views.shoe({ model, offers, history, curve, facts, drops: releases, signedIn: Boolean(signedIn(req)) }),
            active: '/shoes',
            index: true,
            jsonLd: [discovery.productJsonLd(config, model, offers, low), require('openvibe-shared/seo').jsonLd.breadcrumbs([{ name: 'Home', url: config.baseUrl + '/' }, { name: 'Shoes', url: config.baseUrl + '/shoes' }, { name: model.brand + ' ' + model.model, url: config.baseUrl + '/shoe/' + model.slug }])],
        });
    });

    r.post('/shoe/:slug/watch', async (req, res) => {
        if (!signedIn(req)) return res.redirect(302, `/auth/login?next=${encodeURIComponent(`/shoe/${req.params.slug}`)}`);
        if (!guardOrigin(req, res)) return;
        const model = await catalogue.modelBySlug(String(req.params.slug || '').slice(0, 80));
        if (!model) return page(req, res, { title: 'Not found', body: views.notFound(), active: '/shoes' }, 404);
        const threshold = Number(req.body.threshold);
        if (!Number.isFinite(threshold) || threshold <= 0) {
            const [offers, history, curve, facts, releases] = await Promise.all([catalogue.offersOf(model.id), catalogue.history(model.id), catalogue.curve(model.id), catalogue.factsOf(model.id), catalogue.dropsForModel(model)]);
            return page(req, res, { title: 'A price is needed', body: views.shoe({ model, offers, history, curve, facts, drops: releases, signedIn: true }), active: '/shoes' }, 400);
        }
        const size = String(req.body.size || '').slice(0, 12) || null;
        const condition = ['new', 'used', 'deadstock'].includes(req.body.condition) ? req.body.condition : null;
        const qs = new URLSearchParams({ size: size || '', condition: condition || '' });
        const feedUrl = `${base()}/api/v1/shoes/${encodeURIComponent(model.slug)}/price?${qs.toString()}`;
        const body = {
            name: `Shoes: ${model.brand} ${model.model}${size ? ` size ${size}` : ''} below $${threshold}`.slice(0, 120),
            source: { kind: 'api', url: feedUrl },
            cadence: { every_sec: config.watch.everySec },
            extraction: { kind: 'json', value_path: 'price' },
            condition: { op: 'lt', value: threshold },
            action: [{ kind: 'notification', category: 'service', priority: 'normal' }],
        };
        const out = await upstreams.createWatch(body, { token: req.viewer.token });
        await catalogue.createWatch({
            subject: req.viewer.subject, kind: 'price', modelId: model.id, slug: model.slug, size, condition,
            threshold, currency: 'USD', remoteId: out.ok && out.watch ? out.watch.id : null,
            status: out.ok ? 'active' : 'not_connected', note: out.ok ? null : watchFailureNotice(out),
        });
        const notice = out.ok ? 'Your watch is in OpenVibe.Watch. It will tell you when the all-in price drops below your number.' : `Saved on Shoes, but not connected to OpenVibe.Watch yet: ${watchFailureNotice(out)}`;
        return res.redirect(302, `/watches?notice=${encodeURIComponent(notice)}`);
    });

    r.get('/track', (req, res) => page(req, res, {
        title: 'Track a listing link',
        description: 'Paste a store, eBay or Marketplace listing and OpenVibe.Watch keeps it, through its own fetch rules.',
        body: views.track({ signedIn: Boolean(signedIn(req)), notice: noticeOf(req) }),
        active: '/watches',
        robots: 'noindex, follow',
    }));

    r.post('/track', async (req, res) => {
        if (!signedIn(req)) return res.redirect(302, '/auth/login?next=%2Ftrack');
        if (!guardOrigin(req, res)) return;
        const checkedUrl = await upstreams.checkPastedUrl(req.body.url);
        if (!checkedUrl.ok) return page(req, res, { title: 'Track a listing link', body: views.track({ signedIn: true, notice: checkedUrl.detail, url: req.body.url }), active: '/watches', robots: 'noindex, follow' }, 400);
        const body = {
            name: `Shoes: a pasted listing (${checkedUrl.host})`.slice(0, 120),
            source: { kind: 'http', url: checkedUrl.url, method: 'GET' },
            cadence: { every_sec: config.watch.everySec },
            extraction: { kind: 'text' },
            condition: { op: 'changed' },
            action: [{ kind: 'notification', category: 'service', priority: 'normal' }],
        };
        const out = await upstreams.createWatch(body, { token: req.viewer.token });
        await catalogue.createWatch({
            subject: req.viewer.subject, kind: 'link', sourceUrl: checkedUrl.url,
            remoteId: out.ok && out.watch ? out.watch.id : null,
            status: out.ok ? 'active' : 'not_connected', note: out.ok ? null : watchFailureNotice(out),
        });
        const notice = out.ok ? 'The listing is a Watch in OpenVibe.Watch. It applies its own fetch rules to every check.' : `Saved on Shoes, but not connected to OpenVibe.Watch yet: ${watchFailureNotice(out)}`;
        return res.redirect(302, `/watches?notice=${encodeURIComponent(notice)}`);
    });

    r.get('/drops', async (req, res) => {
        const now = Date.now();
        const list = await catalogue.listDrops({ from: new Date(now - 3600_000).toISOString(), limit: 120 });
        return page(req, res, {
            title: 'The drops calendar',
            description: 'Official shoe release dates, each cited to the brand\'s or store\'s own public release page, with a reminder on OpenVibe.Today. Raffle entries are never automated.',
            body: views.drops({ drops: list, signedIn: Boolean(signedIn(req)), notice: noticeOf(req), followsOn: followsOn(), formKey: signedIn(req) ? reminderKeys.formKey() : null }),
            active: '/drops',
            index: true,
        });
    });

    r.post('/drops/:id/remind', async (req, res) => {
        if (!signedIn(req)) return res.redirect(302, `/auth/login?next=${encodeURIComponent('/drops')}`);
        if (!guardOrigin(req, res)) return;
        const drop = await catalogue.dropById(String(req.params.id || ''));
        if (!drop) return page(req, res, { title: 'Not found', body: views.notFound(), active: '/drops' }, 404);
        if (Date.parse(drop.release_at) < ctx.s.now() - 5 * 60_000) {
            return res.redirect(302, `/drops?notice=${encodeURIComponent('That release has already happened, so there is nothing to remind you about.')}`);
        }
        // The calendar shows one release per model, colourway and release minute, its variant rows grouped under one
        // "Remind me", with the raffle any of them states: the reminder reads the same group, so a raffle stated on
        // another variant's row is not turned into a release-time reminder that comes after it closed.
        const minute = Math.floor(Date.parse(drop.release_at) / 60_000) * 60_000;
        const siblings = await catalogue.listDrops({ from: new Date(minute).toISOString(), to: new Date(minute + 59_999).toISOString(), limit: 200 });
        const shown = views.groupDrops([drop, ...siblings.filter((d) => d.id !== drop.id)]).find((g) => g.id === drop.id);
        const entry = drop.entry || (shown && shown.entry) || null;
        const raffle = raffleReminder({ ...drop, entry }, ctx.s.now());
        const event = raffle || {
            kind: 'event',
            title: `Drop: ${drop.brand} ${drop.model}`.slice(0, 120),
            description: `${drop.colourway ? `${drop.colourway}. ` : ''}Official release: ${drop.source_url}${drop.price != null ? ` · ${drop.price} ${drop.currency}` : ''}. Listed by ${drop.source_name}; read ${drop.fetched_at}. Shoes never enters raffles.`.slice(0, 1000),
            starts_at: drop.release_at,
            tz: 'UTC',
            visibility: DROP_REMINDER_VISIBILITY,
        };
        // Keyed by the drop, not the event: a re-read of the release between two presses changes the event's words.
        const idempotencyKey = reminderKeys.reminderKey('drop', { subject: req.viewer.subject, form: req.body.idem, parts: [drop.id] });
        const out = await upstreams.createTodayEvent(event, { token: req.viewer.token, idempotencyKey });
        if (reminderKeys.replayedCancelled(out)) return res.redirect(302, `/drops?notice=${encodeURIComponent(CANCELLED_NOTICE)}`);
        // A resend after the release moved: Today answers the event of the first press, at the old time. That is not this
        // release on the agenda, so it is not noted for follows (which then add the new time) and the notice says so.
        // An open raffle's reminder starts at a press, so a resend asks a later start for the same raffle: any start from
        // its opening up to this reply (and at most its close) is the same one, also a later press of this form that
        // reached Today first. A release reminder is its release time, with no end.
        const closes = raffle ? Date.parse(entry.closes_at) : null;
        const schedule = raffle ? { from: Date.parse(entry.opens_at), to: Math.max(Date.parse(event.starts_at), Math.min(ctx.s.now(), closes)), ends: closes } : { from: Date.parse(event.starts_at) };
        if (reminderKeys.replayedOtherTime(out, schedule)) {
            ctx.log.warn(`[Shoes] Today answered a drop reminder at ${out.event.starts_at}; the release now reads ${event.starts_at}`);
            return res.redirect(302, `/drops?notice=${encodeURIComponent(`Nothing new was added. An earlier press already put this release on OpenVibe.Today for ${utcWindow(out.event)}, but it now reads ${utcWindow(event)}. Change or remove that reminder on Today, or open this page again to add the new time.`)}`);
        }
        // Noted whether or not follows are on, so a release reminded before they are turned on is not added again then.
        if (out.ok) await ctx.follows.noteReminded(req.viewer.subject, drop, out.event && out.event.id).catch((err) => ctx.log.warn('[Shoes] a reminder was not noted for follows:', err.message));
        if (!out.ok) ctx.log.warn(`[Shoes] Today did not add a drop reminder: ${out.detail}`);
        // Only a refusal surely made nothing; a timeout or a 5xx may have made it, so the notice does not open with "could not".
        // Not the keyed wording ("never added twice"): the page the person lands on draws a new form key, so a press there is a new key.
        const notice = !out.ok ? (out.refused ? (idempotencyKey ? keyedRefusalNotice(out) : `Could not add it to Today. ${todayFailureNotice(out)}`) : todayFailureNotice(out))
            : raffle ? `The raffle is on your OpenVibe.Today agenda, from when it opens to when it closes. ${views.DROP_REMINDER_AUDIENCE} Enter it yourself on the official page; Shoes never enters it.`
                : `The drop is on your OpenVibe.Today agenda. ${views.DROP_REMINDER_AUDIENCE} Today carries the reminder; Shoes never enters the raffle.`;
        return res.redirect(302, `/drops?notice=${encodeURIComponent(notice)}`);
    });

    r.get('/watches', async (req, res) => {
        let list = signedIn(req) ? await catalogue.listWatches(req.viewer.subject) : [];
        // An alert deleted on OpenVibe.Watch leaves this list too (12-09, Codex's walk: it stayed "active"): ask Watch about
        // the active ones (at most 20, in parallel, 3 s each) as the person; a 404 there removes Shoes' copy. No answer changes nothing.
        if (signedIn(req) && req.viewer.token && upstreams.watchExists) {
            const active = list.filter((w) => w.status === 'active' && w.remote_id).slice(0, 20);
            const gone = (await Promise.all(active.map(async (w) => ((await upstreams.watchExists(w.remote_id, { token: req.viewer.token })) === false ? w.id : null)))).filter(Boolean);
            if (gone.length) {
                await Promise.all(gone.map((id) => catalogue.forgetWatch(id)));
                list = await catalogue.listWatches(req.viewer.subject);
            }
        }
        const defaultAudience = signedIn(req) && ctx.sharing ? await ctx.sharing.defaultOf(req.viewer.subject).catch(() => 'private') : 'private';
        return page(req, res, {
            title: 'Your watches',
            description: 'The price watches and pasted listing links that OpenVibe.Watch carries for you.',
            body: views.watches({ watches: list, signedIn: Boolean(signedIn(req)), notice: noticeOf(req), defaultAudience }),
            active: '/watches', head: SHARE_HEAD,
            robots: 'noindex, nofollow',
        });
    });

    // The person's default for new watches, and "apply to all" (design rule 2).
    r.post('/watches/defaults', async (req, res) => {
        if (!signedIn(req)) return res.redirect(302, '/auth/login?next=%2Fwatches');
        if (!guardOrigin(req, res)) return;
        if (ctx.sharing) {
            const audience = ['private', 'people', 'link', 'public'].includes(req.body.audience) ? req.body.audience : 'private';
            await ctx.sharing.setDefault(req.viewer.subject, audience, { applyAll: String(req.body.apply_all || '') === '1' })
                .catch((err) => ctx.log.warn('[Shoes] the watch default was not saved:', err.message));
        }
        return res.redirect(302, '/watches');
    });

    // One watch's own page (design 2026-11-06, step 6): its owner's, or a reader it was shared with. A watch shared with
    // specific people answers the gate to everyone else and never shows what it looks for.
    r.get('/watches/:id', async (req, res) => {
        const id = String(req.params.id || '');
        const out = await catalogue.viewWatch(req.viewer || { kind: 'anonymous' }, id);
        if (!out) {
            const audience = ctx.sharing ? await ctx.sharing.audienceOf(id).catch(() => null) : null;
            if (audience === 'people') {
                return page(req, res, {
                    title: 'A watch shared with specific people', head: SHARE_HEAD, active: '/watches', robots: 'noindex, nofollow',
                    body: views.watchGate({ id, signedInAs: signedIn(req) ? req.viewer.username || '' : '', signInUrl: `/auth/login?next=${encodeURIComponent(req.originalUrl)}` }),
                }, 404);
            }
            return page(req, res, { title: 'Not found', body: views.notFound(), active: '/watches' }, 404);
        }
        const audience = ctx.sharing ? await ctx.sharing.audienceOf(id).catch(() => null) : null;
        return page(req, res, {
            title: out.watch.kind === 'price' ? 'A price watch' : 'A listing watch',
            description: 'A watch carried by OpenVibe.Watch for its owner, shared on Open.Shoes.',
            body: views.watchPage({ watch: out.watch, mine: out.mine, audience }),
            active: '/watches', head: SHARE_HEAD, robots: 'noindex, nofollow',
        });
    });

    // Follow a brand or a collaborator (SHOES_FOLLOWS, off by default: until then these paths are not found). Matching
    // drops go on Today only when the person presses the button, with their own token (server/follows.js).
    r.get('/follows', async (req, res, next) => {
        if (!followsOn()) return next();
        const who = signedIn(req);
        const [mine, matches] = who ? await Promise.all([ctx.follows.list(who), ctx.follows.matches(who)]) : [[], []];
        return page(req, res, {
            title: 'Brands and collaborators you follow',
            description: 'Follow a shoe brand or a collaborator and put its new official drops on your OpenVibe.Today agenda.',
            body: views.follows({ follows: mine, matches, signedIn: Boolean(who), notice: noticeOf(req) }),
            active: '/drops', robots: 'noindex, nofollow',
        });
    });
    r.post('/follows', async (req, res, next) => {
        if (!followsOn()) return next();
        if (!signedIn(req)) return res.redirect(302, '/auth/login?next=%2Ffollows');
        if (!guardOrigin(req, res)) return;
        const out = await ctx.follows.add(req.viewer.subject, String(req.body.kind || ''), req.body.name);
        return res.redirect(302, `/follows?notice=${encodeURIComponent(out.detail)}`);
    });
    r.post('/follows/remind', async (req, res, next) => {
        if (!followsOn()) return next();
        if (!signedIn(req)) return res.redirect(302, '/auth/login?next=%2Ffollows');
        if (!guardOrigin(req, res)) return;
        const out = await ctx.follows.remind(req.viewer.subject, req.viewer.token);
        const said = [
            out.added ? `${out.added} drop${out.added === 1 ? ' is' : 's are'} now on your OpenVibe.Today agenda. ${views.DROP_REMINDER_AUDIENCE}` : '',
            out.waiting ? `${out.waiting} still being added; try again in a few minutes.` : '',
            out.failed ? `${out.failed} could not be added: ${out.detail}` : '',
            out.more ? `${out.more} more: press again.` : '',
        ].filter(Boolean).join(' ') || 'Nothing new to add: every matching drop is already on your agenda.';
        return res.redirect(302, `/follows?notice=${encodeURIComponent(said)}`);
    });
    r.post('/follows/:id/remove', async (req, res, next) => {
        if (!followsOn()) return next();
        if (!signedIn(req)) return res.redirect(302, '/auth/login?next=%2Ffollows');
        if (!guardOrigin(req, res)) return;
        await ctx.follows.remove(req.viewer.subject, req.params.id);
        return res.redirect(302, `/follows?notice=${encodeURIComponent('Unfollowed. Drops already on your agenda stay there.')}`);
    });

    r.get('/developers', (req, res) => page(req, res, {
        title: 'The Shoes API',
        description: 'The open JSON API for shoes, offers, price history, size curves, drops and watches, with an OpenAPI document.',
        body: views.developers({ baseUrl: base() }),
        active: '/developers',
        index: true,
    }));

    r.use(discovery.createDiscoveryRoutes(ctx));
    return r;
}

module.exports = { createPageRoutes };
