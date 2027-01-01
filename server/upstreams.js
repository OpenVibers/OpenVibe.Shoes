'use strict';

/**
 * Everything Shoes reads from the network and from the public web.
 *
 *   OpenVibe.Deals   the network's own offer aggregator (its public API): the offers, the stores and the
 *                    products. No key: these are the same reads any person can make.
 *   eBay             the official Browse API (OAuth2 client credentials) when a key pair is set; off otherwise.
 *   a release page   a brand's or a store's own public release calendar (an official page, read as a page).
 *   OpenVibe.Watch   the watch service: a watch for a person (the person's own Network token as a Bearer).
 *   OpenVibe.Today   the drops calendar's reminders (the person's own Network token as a Bearer).
 *
 * A missing key is never an error: the part that needs it is off, with a plain note.
 */
const egress = require('openvibe-shared/egress');
const drops = require('./domain/drops');
const parse = require('./domain/parse');

class UpstreamError extends Error {
    constructor(message, { status = 502, code = 'shoes.upstream_failed', upstream = null } = {}) {
        super(message);
        this.status = status;
        this.code = code;
        this.upstream = upstream; // the HTTP status the upstream itself answered; null when no answer came
    }
}

function createUpstreams({ config, fetchImpl = globalThis.fetch, log = console, urlCheck = (u) => egress.assertPublicUrl(u) } = {}) {
    const timeoutMs = config.sources.timeoutMs;

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function request(url, { method = 'GET', headers = {}, body = null, json = false, timeout = timeoutMs } = {}) {
        for (let attempt = 0; ; attempt++) {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), timeout);
            try {
                const res = await fetchImpl(url, {
                    method,
                    headers: { 'user-agent': 'Open.Shoes/0.1 (+https://open.shoes)', accept: 'application/json, text/html;q=0.9', ...headers },
                    body,
                    signal: ctrl.signal,
                });
                const text = await res.text();
                if (res.status === 429 && attempt < 2) {
                    const retry = Number(res.headers.get('retry-after'));
                    await sleep(Math.min(10_000, Math.max(500, (Number.isFinite(retry) && retry > 0 ? retry : 1) * 1000)));
                    continue;
                }
                if (!res.ok) {
                    const err = new UpstreamError(`${method} ${url} answered ${res.status}`, { status: res.status === 429 ? 429 : 502, code: res.status === 429 ? 'shoes.rate_limited' : 'shoes.upstream_failed', upstream: res.status });
                    // A 409 can mean something else. Keep only Today's explicit pending receipt, never its raw body.
                    if (res.status === 409) {
                        try { err.todayPending = JSON.parse(text)?.code === 'today.idempotency_in_progress'; }
                        catch { /* an unknown reply remains unknown */ }
                    }
                    throw err;
                }
                if (json) { try { return JSON.parse(text); } catch { throw new UpstreamError(`${url} did not answer JSON`, { status: 502 }); } }
                return text;
            } catch (err) {
                if (err instanceof UpstreamError) throw err;
                throw new UpstreamError(`${method} ${url} failed: ${err && err.message ? err.message : 'network error'}`, { status: 502 });
            } finally {
                clearTimeout(timer);
            }
        }
    }

    // ── OpenVibe.Deals ──────────────────────────────────────
    const dealsBase = () => config.sources.dealsUrl.replace(/\/+$/, '');

    /** The newest offers on OpenVibe.Deals (its public API), one page at a time. */
    async function dealsOffers(page = 1) {
        const body = await request(`${dealsBase()}/api/v1/offers?sort=new&page=${encodeURIComponent(page)}`, { json: true });
        return Array.isArray(body && body.offers) ? body.offers : [];
    }

    /** The offers of one store on OpenVibe.Deals. */
    async function dealsStoreOffers(domain) {
        const body = await request(`${dealsBase()}/api/v1/stores/${encodeURIComponent(domain)}`, { json: true });
        return Array.isArray(body && body.offers) ? body.offers : [];
    }

    /** One product on OpenVibe.Deals (its own page, with the brand). */
    async function dealsProduct(slug) {
        try {
            const body = await request(`${dealsBase()}/api/v1/products/${encodeURIComponent(slug)}`, { json: true });
            return body && body.product ? body.product : null;
        } catch (err) {
            log.warn('[Open.Shoes] deals product failed:', err.message);
            return null;
        }
    }

    // ── eBay Browse API (official) ──────────────────────────
    let ebayToken = null;
    let ebayTokenAt = 0;

    function ebayConfigured() {
        return Boolean(config.sources.ebay.clientId && config.sources.ebay.clientSecret);
    }

    async function ebayAccessToken() {
        if (!ebayConfigured()) return null;
        if (ebayToken && Date.now() - ebayTokenAt < 50 * 60_000) return ebayToken;
        const basic = Buffer.from(`${config.sources.ebay.clientId}:${config.sources.ebay.clientSecret}`).toString('base64');
        const body = await request(`${config.sources.ebay.apiUrl}/identity/v1/oauth2/token`, {
            method: 'POST',
            headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
            body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
            json: true,
        });
        if (!body || !body.access_token) throw new UpstreamError('eBay did not issue a token');
        ebayToken = body.access_token;
        ebayTokenAt = Date.now();
        return ebayToken;
    }

    /**
     * The official Browse API's item summaries for shoes. Each item keeps eBay's own id, URL, price, shipping,
     * condition and seller; a size is read from the title only when the title names one.
     */
    async function ebayShoes({ q = 'shoes', limit = config.sources.ebay.limit } = {}) {
        if (!ebayConfigured()) return { configured: false, items: [] };
        const token = await ebayAccessToken();
        const params = new URLSearchParams({
            q: String(q).slice(0, 100),
            category_ids: String(config.sources.ebay.categoryId),
            limit: String(Math.max(1, Math.min(200, limit))),
            sort: 'newlyListed',
        });
        const body = await request(`${config.sources.ebay.apiUrl}/buy/browse/v1/item_summary/search?${params.toString()}`, {
            headers: { authorization: `Bearer ${token}`, 'x-ebay-c-marketplace-id': config.sources.ebay.marketplace },
            json: true,
        });
        const items = Array.isArray(body && body.itemSummaries) ? body.itemSummaries : [];
        return {
            configured: true,
            items: items.map((it) => {
                const price = it.price && parse.amountOf(it.price.value);
                const ship = it.shippingOptions && it.shippingOptions[0] && it.shippingOptions[0].shippingCost
                    ? parse.amountOf(it.shippingOptions[0].shippingCost.value) : null;
                let store = 'ebay.com';
                try { store = new URL(it.itemWebUrl).hostname.replace(/^www\./, ''); } catch { /* keep ebay.com */ }
                return {
                    source: 'ebay',
                    sourceId: String(it.itemId || ''),
                    title: String(it.title || ''),
                    url: String(it.itemWebUrl || ''),
                    store,
                    storeName: (it.seller && it.seller.username) ? `eBay seller ${it.seller.username}` : 'eBay',
                    price,
                    shipping: ship,
                    condition: parse.conditionOf(it.condition),
                    size: parse.sizeOf(it.title),
                    currency: (it.price && it.price.currency) || 'USD',
                    checkedAt: new Date().toISOString(),
                    raw: it,
                };
            }).filter((x) => x.sourceId && x.url && x.price != null),
        };
    }

    // ── Official release pages ──────────────────────────────
    /** The releases on a brand's or a store's own release calendar. */
    async function releaseCalendar({ url = config.sources.dropsUrl, name = config.sources.dropsSourceName, type = 'launch' } = {}) {
        const html = await request(url, { headers: { accept: 'text/html' } });
        const fetchedAt = new Date().toISOString();
        if (type === 'rss') return drops.parseRss(html, { sourceName: name, sourceUrl: url, fetchedAt });
        return drops.parseLaunchCalendar(html, { sourceName: name, sourceUrl: url, fetchedAt });
    }

    // ── OpenVibe.Watch ──────────────────────────────────────
    /**
     * Create a watch for a person in OpenVibe.Watch. A person's own Network token is the Bearer: Watch scopes the
     * watch to that token's subject, exactly as Today does for a reminder. Without a token the watch is not created
     * there and the caller says so plainly.
     */
    async function createWatch(body, { token } = {}) {
        if (!token) return { ok: false, code: 'shoes.watch_no_token', detail: 'This session has no Network token, so the watch was not created.' };
        const url = `${config.watch.internalUrl.replace(/\/+$/, '')}/api/v1/watches`;
        try {
            const res = await request(url, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(body),
                json: true,
            });
            const watch = res && res.watch ? res.watch : res;
            return { ok: true, watch };
        } catch (err) {
            // The raw error names Watch's internal address: it goes to the log only (see watchFailureNotice).
            log.warn('[Open.Shoes] Watch did not connect a watch:', err.message);
            const refused = Number.isInteger(err.upstream) && err.upstream >= 400 && err.upstream < 500;
            return { ok: false, refused, code: err.code || 'shoes.watch_failed', detail: err.message };
        }
    }

    /**
     * Whether a watch still exists on OpenVibe.Watch, asked as the person (12-09, Codex's walk: a watch deleted on Watch
     * stayed "active" in Shoes). true; false (Watch answers 404: deleted there); null (no token, or no answer).
     */
    async function watchExists(id, { token } = {}) {
        if (!token || !/^wch_[0-9A-HJKMNP-TV-Z]{26}$/.test(String(id || ''))) return null;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3000);
        try {
            const res = await fetchImpl(`${config.watch.internalUrl.replace(/\/+$/, '')}/api/v1/watches/${encodeURIComponent(id)}`, {
                headers: { accept: 'application/json', authorization: `Bearer ${token}` }, signal: ctrl.signal,
            });
            if (res.status === 404) return false;
            return res.ok ? true : null;
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    // ── OpenVibe.Today ──────────────────────────────────────
    /**
     * Put a drop on a person's Today agenda. The person's own Network token is the Bearer. With an idempotencyKey a
     * repeat answers the event Today already made. A failure says refused: true only when nothing was made for sure
     * (no token, or Today answered 4xx other than 409 "still being handled"); a timeout or a 5xx may have made it.
     */
    async function createTodayEvent(body, { token, idempotencyKey = null } = {}) {
        if (!token) return { ok: false, refused: true, code: 'shoes.today_no_token', detail: 'This session has no Network token, so the reminder was not added.' };
        const url = `${config.today.internalUrl.replace(/\/+$/, '')}/api/v1/events`;
        try {
            const res = await request(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) },
                body: JSON.stringify(body),
                json: true,
            });
            const event = res && res.event ? res.event : res;
            return { ok: true, event };
        } catch (err) {
            const refused = Number.isInteger(err.upstream) && err.upstream >= 400 && err.upstream < 500 && err.upstream !== 409;
            return { ok: false, refused, code: err.code || 'shoes.today_failed', detail: err.message,
                ...(idempotencyKey && err.todayPending === true ? { pending: true } : {}) };
        }
    }

    /**
     * The rules for a URL a person pasted: it must be an http(s) address on the public internet (the same rule
     * every OpenVibe service uses for a user-chosen address, openvibe-shared/egress). Facebook Marketplace has no
     * public listings API and its terms forbid reading it directly, so a Marketplace link is accepted as a watch
     * and Watch's own fetch rules decide what it may see.
     */
    async function checkPastedUrl(value) {
        const raw = String(value == null ? '' : value).trim();
        if (!raw) return { ok: false, code: 'shoes.url_required', detail: 'Paste the link to the listing.' };
        if (raw.length > 2000) return { ok: false, code: 'shoes.url_too_long', detail: 'That link is too long.' };
        let url;
        try { url = new URL(raw); } catch { return { ok: false, code: 'shoes.url_invalid', detail: 'That is not a link Shoes can read.' }; }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            return { ok: false, code: 'shoes.url_invalid', detail: 'Only http and https links can be watched.' };
        }
        try {
            await urlCheck(url.toString());
        } catch (err) {
            return { ok: false, code: 'shoes.url_not_public', detail: 'That address is not on the public internet, so it cannot be watched.' };
        }
        return { ok: true, url: url.toString(), host: url.hostname };
    }

    return {
        request, dealsOffers, sleep, dealsStoreOffers, dealsProduct, ebayShoes, ebayConfigured, releaseCalendar,
        createWatch, watchExists, createTodayEvent, checkPastedUrl, UpstreamError,
    };
}

/**
 * The words a person reads when Today did not add a reminder. Today's own error names its internal address (the
 * request line of the failed POST), so it goes to the log only, never onto a page. A refusal of a first send made
 * nothing for sure; any other failure (a timeout, a 5xx, no answer) may have made the event: with an Idempotency-Key
 * a retry answers the same event, without one a retry may add a second, so the person is told to look on Today first.
 * A refused retry of a keyed send (retry: true) says neither: Today checks the token and the body before the key, so
 * the earlier send may already be on Today, and the next press replays the same key.
 */
function todayFailureNotice(sent, { keyed = false, retry = false } = {}) {
    if (sent && sent.pending === true) return 'OpenVibe.Today is still adding the reminder. Look on Today in a moment before you add it again.';
    const noToken = Boolean(sent && sent.code === 'shoes.today_no_token');
    if (sent && sent.refused && keyed && retry) {
        return `${noToken ? 'This session has no Network token, so Shoes could not ask OpenVibe.Today this time.' : 'OpenVibe.Today said no this time.'}`
            + ' An earlier press may already have put it on Today: look there before you add it another way. Pressing again never adds it twice.';
    }
    if (noToken) return sent.detail;
    if (sent && sent.refused) return 'OpenVibe.Today said no, so the reminder was not added.';
    return keyed ? 'OpenVibe.Today did not answer in time. Press again in a few minutes; it is never added twice.'
        : 'OpenVibe.Today did not answer in time, so the reminder may have been added. Look on Today before you add it again.';
}

/** The follow page's display totals: pending is waiting, not failed. Leave other failures' caveats intact. */
function noteTodayFailure(out, sent, { retry = false } = {}) {
    if (sent.pending === true) { out.waiting++; return; }
    out.failed++;
    const surelyNot = sent.refused && !retry;
    if (!out.detail || !surelyNot) out.detail = todayFailureNotice(sent, { keyed: true, retry });
}

/**
 * The words a person reads when Watch did not connect a watch: the API JSON note, the notice on the page and
 * the note saved on Shoes that /watches shows. Watch's own error names its internal address (the request line
 * of the failed POST), so it goes to the log only, never to a person (the twin of todayFailureNotice). The
 * no-token detail is Shoes' own words and names nothing inside the network, so it stands as it is. A refusal
 * made nothing for sure; any other failure (a timeout, a 5xx, no answer) may have made the watch there.
 */
function watchFailureNotice(sent) {
    if (!sent || sent.ok) return '';
    if (sent.code === 'shoes.watch_no_token') return sent.detail;
    if (sent.refused) return 'OpenVibe.Watch said no, so the watch was not connected there.';
    return 'OpenVibe.Watch did not answer in time, so the watch may have been created there. Look in OpenVibe.Watch before you add it again.';
}

module.exports = { createUpstreams, UpstreamError, todayFailureNotice, noteTodayFailure, watchFailureNotice };
