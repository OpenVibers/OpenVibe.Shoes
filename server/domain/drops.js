'use strict';

/**
 * The drops a brand or a store publishes on its own release page. The parser is pure: it takes the page's HTML
 * and returns the releases it can prove, each with the time it was read. It never invents a date: a release with
 * no date in the page is not returned at all.
 *
 * The page this reads is a Nike SNKRS launch calendar (the brand's own public release page). Its data arrives as
 * a JSON payload inside the page; the rules below read the fields Shoes shows: the release moment, the model, the
 * colourway, the price, the size grid, the style code and, for a raffle, its entry window. A second source can be a plain RSS feed of a brand's or a store's own
 * releases.
 */
const parse = require('./parse');

const BRAND_RULES = [
    { brand: 'Jordan', test: /^(air\s+)?jordan\b/i },
    { brand: 'Nike', test: /^(nike|air|kobe|lebron|dunk)/i },
];

/** The brand of a release on a brand's own calendar. */
function brandFor(title, fallback = 'Nike') {
    const t = String(title || '').trim();
    for (const rule of BRAND_RULES) if (rule.test.test(t)) return rule.brand;
    return fallback;
}

/** Undo the escaping the page puts its JSON payload through. */
function decode(text) {
    // The page puts its payload in a JavaScript string literal: unescape one level (structural quotes become
    // JSON quotes, inner quotes stay escaped), then turn the page's escaped slashes/ampersands into characters.
    const unescape = (value) => String(value || '').replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (m, c) => {
        if (c[0] === 'u' || c[0] === 'x') {
            const code = parseInt(c.slice(1), 16);
            return Number.isFinite(code) ? String.fromCharCode(code) : c;
        }
        return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' })[c] ?? c;
    });
    return unescape(text).replace(/\\u002F/g, '/').replace(/\\u0026/g, '&');
}

/** The size grid a release page published. */
function sizesIn(window) {
    const out = [];
    const re = /"nike_size":"([^"]+)"/g;
    let m;
    while ((m = re.exec(window)) !== null) {
        const size = parse.cleanSize(m[1]);
        if (size && !out.includes(size)) out.push(size);
    }
    return out;
}

/** One field of the payload, as its own value. */
function field(window, name) {
    const m = window.match(new RegExp('"' + name + '":("(?:[^"\\\\]|\\\\.)*"|[0-9.]+|true|false|null)'));
    if (!m) return null;
    const raw = m[1];
    if (raw.startsWith('"')) {
        try { return JSON.parse(raw); } catch { return raw.slice(1, -1); }
    }
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (raw === 'null') return null;
    return Number(raw);
}

/** A style code as the page prints it (letters, digits and dashes), or null. */
function styleCodeOf(value) {
    const code = String(value == null ? '' : value).trim().toUpperCase();
    return /^[A-Z0-9][A-Z0-9-]{2,39}$/.test(code) ? code : null;
}

/**
 * A raffle's entry window as the page states it: both ends, each a real time, closing after it opens. Anything less
 * is not a window, so neither end is kept.
 */
function entryWindowOf(opens, closes) {
    const a = Date.parse(String(opens || ''));
    const b = Date.parse(String(closes || ''));
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return { entryOpensAt: null, entryClosesAt: null };
    return { entryOpensAt: new Date(a).toISOString(), entryClosesAt: new Date(b).toISOString() };
}

/**
 * The releases a launch calendar page publishes. Each one: { brand, model, colourway, releaseAt, price, sizes,
 * sourceKey, styleCode, entryOpensAt, entryClosesAt }. A release without a date or without a model name is skipped: the page does not prove it.
 */
function parseLaunchCalendar(html, { sourceName = 'official release calendar', sourceUrl = '', fetchedAt = null } = {}) {
    const text = decode(html);
    const marks = [];
    const re = /"commerceStartDate":"([^"]+)"/g;
    let m;
    while ((m = re.exec(text)) !== null) marks.push({ at: m.index, date: m[1] });
    const out = [];
    for (let i = 0; i < marks.length; i++) {
        const start = marks[i].at;
        const end = i + 1 < marks.length ? marks[i + 1].at : text.length;
        const window = text.slice(start, end);
        const releaseAt = new Date(marks[i].date);
        if (Number.isNaN(releaseAt.getTime())) continue;
        const title = parse.cleanName(field(window, 'title'), 120);
        if (!title) continue;
        const brand = brandFor(title);
        const colourway = parse.colourwayOf(title);
        const model = parse.modelOf(title, brand);
        if (!model) continue;
        const full = field(window, 'fullPrice');
        const price = parse.amountOf(full != null ? full : field(window, 'msrp'));
        const sizes = sizesIn(window);
        const styleColor = field(window, 'styleColor') || '';
        const sourceKey = [title, styleColor, marks[i].date].join('|');
        out.push({
            brand, model, colourway,
            styleCode: styleCodeOf(styleColor),
            ...entryWindowOf(field(window, 'startEntryDate'), field(window, 'stopEntryDate')),
            releaseAt: releaseAt.toISOString(),
            price,
            currency: 'USD',
            sizes,
            sourceKey,
            sourceName,
            sourceUrl,
            fetchedAt: fetchedAt || new Date().toISOString(),
        });
    }
    return out;
}

/** A plain RSS feed: { title, link, pubDate } per item. Used by the extra feeds a host may configure. */
function parseRss(xml, { sourceName = 'official release feed', sourceUrl = '', fetchedAt = null } = {}) {
    const out = [];
    const items = String(xml || '').split(/<item\b/i).slice(1);
    for (const item of items) {
        const pick = (tag) => {
            const m = item.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>', 'i'));
            return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').trim() : null;
        };
        const title = pick('title');
        const link = pick('link');
        const date = pick('pubDate') || pick('dc:date');
        if (!title || !date) continue;
        const when = new Date(date);
        if (Number.isNaN(when.getTime())) continue;
        const brand = parse.brandOf(title) || 'Unknown';
        const model = parse.modelOf(title, brand);
        if (!model) continue;
        out.push({
            brand, model,
            colourway: parse.colourwayOf(title),
            releaseAt: when.toISOString(),
            price: null,
            currency: 'USD',
            sizes: [],
            sourceKey: link || title,
            sourceName,
            sourceUrl: link || sourceUrl,
            fetchedAt: fetchedAt || new Date().toISOString(),
        });
    }
    return out;
}

const DAY_MS = 86400_000;

// Who sees a drop reminder on Today. 'followers' keeps it off the person's public schedule (Today's public agenda,
// channel page and feeds list only 'public' events), so the shoes a person means to buy are not shown to everyone.
// It is not private: Today puts a followers event on the agenda, calendar feed and brief of every person who follows
// its owner (OpenVibe.Today server/agenda.js), and Today has nothing narrower (server/events/validate.js takes only
// 'public' or 'followers'). So /drops and /follows say so before a press (DROP_REMINDER_AUDIENCE in server/views)
// and the notice repeats it after. Used by "Remind me" (server/http/pages.js) and a follow's reminders (server/follows.js).
const DROP_REMINDER_VISIBILITY = 'followers';

/**
 * The Today event for a drop whose release page states a raffle that has not closed yet: it starts when the raffle
 * opens (now, when it is already open) and ends when it closes, where Today allows (within a day). A reminder at the
 * release time would come after the raffle closed. Null when the drop has no such raffle.
 */
function raffleReminder(drop, now) {
    const e = drop.entry;
    const opens = Date.parse((e && e.opens_at) || '');
    const closes = Date.parse((e && e.closes_at) || '');
    if (!Number.isFinite(opens) || !Number.isFinite(closes) || closes <= now) return null;
    const starts = Math.max(opens, now);
    const iso = (ms) => new Date(ms).toISOString();
    return {
        kind: 'event',
        title: `Raffle: ${drop.brand} ${drop.model}`.slice(0, 120),
        description: `${drop.colourway ? `${drop.colourway}. ` : ''}The raffle closes ${iso(closes)}${e.who ? `; who can enter: ${e.who}` : ''}. Enter on the official page: ${e.url || drop.source_url}. Release: ${drop.release_at}. Listed by ${drop.source_name}; read ${drop.fetched_at}. Shoes never enters raffles.`.slice(0, 1000),
        starts_at: iso(starts),
        ...(closes - starts <= DAY_MS ? { ends_at: iso(closes) } : {}),
        tz: 'UTC',
        visibility: DROP_REMINDER_VISIBILITY,
    };
}

module.exports = { parseLaunchCalendar, parseRss, brandFor, decode, sizesIn, field, styleCodeOf, entryWindowOf, raffleReminder, DROP_REMINDER_VISIBILITY };
