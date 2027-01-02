'use strict';

/**
 * The Shoes room's pages (plan 2026-10-28 §5.6). Server-rendered and whole without JavaScript: every action is a
 * plain form or link. The room's front door is sc.room (hero, proof, rails, scenes, explore, developers, questions,
 * the rest of OpenVibe); every number on it is read from Shoes' own catalogue or from the source itself.
 *
 *   home({ facets, dropping, dropsToday, popular, curveModel, curve, sceneDrop, jobs, brands })
 *   shoesIndex({ models, facets, query, page, total })
 *   shoe({ model, offers, history, curve, facts, signedIn })
 *   drops({ drops, signedIn, notice })
 *   watches({ watches, signedIn })
 *   follows({ follows, matches, signedIn, notice })
 *   developers({ baseUrl })
 *   signIn({ title, next })
 *   notFound()
 * Ids and classes are stable and start with `sh-`.
 */
const kit = require('openvibe-shared/kit');
const sectionIcon = (name) => kit.icon(name, { cls: 'ovk-heading-icon' });
const sc = require('openvibe-shared/showcase');
const rooms = require('openvibe-shared/rooms');

const { esc, icon, card, rail } = kit;
const ROOM = rooms.get('shoes');
const SITE = 'Open.Shoes';
// Who sees a drop reminder once it is on Today (DROP_REMINDER_VISIBILITY in server/domain/drops.js is 'followers', the
// narrowest Today offers): said on /drops before "Remind me" and on /follows before "Add to Today", and in the notice after.
const DROP_REMINDER_AUDIENCE = 'On Today it is seen by you and by the people who follow you, not on your public schedule.';
const money = (n, cur = 'USD') => {
    if (n == null || n === '') return '—';
    const v = Number(n);
    if (!Number.isFinite(v)) return '—';
    const s = v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return cur === 'USD' ? `$${s}` : `${s} ${esc(cur)}`;
};
const pct = (n) => {
    if (n == null || !Number.isFinite(Number(n))) return '—';
    return `${Number(n) > 0 ? '+' : ''}${Number(n).toFixed(1)}%`.replace(/^-/, '−');
};
const dayShort = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''; };
const dayLong = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—'; };
const clock = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) : ''; };
const checked = (iso, now = Date.now()) => {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return 'never checked';
    const mins = Math.max(0, Math.round((now - t) / 60_000));
    if (mins < 2) return 'checked just now';
    if (mins < 90) return `checked ${mins} min ago`;
    const h = Math.round(mins / 60);
    if (h < 48) return `checked ${h} h ago`;
    return `checked ${dayShort(iso)} at ${clock(iso)} UTC`;
};
// Fresh describes the check; an offer with no price says the check is fresh, not a price (12-16, UI note #1376).
const stale = (offer) => (offer.stale ? '<span class="sh-stale">stale</span>' : offer.all_in == null ? '<span class="sh-fresh">checked recently, no price</span>' : '<span class="sh-fresh">fresh</span>');
const link = (href, text, cls = '') => `<a${cls ? ` class="${esc(cls)}"` : ''} href="${esc(href)}">${esc(text)}</a>`;
const sourceLine = (name, url) => (url ? `<a href="${esc(url)}" rel="noopener">${esc(name)}</a>` : esc(name));

/** A card for a model: its price from, how many offers, when it was checked. */
function modelCard(m) {
    const price = m.price_min != null ? `from ${money(m.price_min)}` : 'price not known yet';
    return card({
        href: `/shoe/${encodeURIComponent(m.slug)}`,
        title: `${m.brand} ${m.model}`,
        type: 'shoe',
        corner: m.price_min != null ? money(m.price_min) : '',
        badge: m.drop_amount ? `−${money(m.drop_amount)}` : '',
        who: m.brand,
        count: [m.offer_count, m.offer_count === 1 ? 'offer' : 'offers'],
        when: m.checked_at,
        peek: `${price}${m.stale_count ? ` · ${m.stale_count} stale` : ''}`,
    });
}

/** One row per model, colourway and release moment: a source's variant rows (a style code each) become one release. */
function groupDrops(list = []) {
    const groups = new Map();
    for (const d of list) {
        const key = [d.brand, d.model, d.colourway || '', String(d.release_at).slice(0, 16)].join('|');
        if (!groups.has(key)) {
            groups.set(key, { ...d, sizes: [...(d.sizes || [])], variants: 1, style_codes: d.style_code ? [d.style_code] : [], pairs: new Set(d.pairs_made != null ? [d.pairs_made] : []) });
            continue;
        }
        const g = groups.get(key);
        g.variants++;
        // Release facts: every variant's style code; the first stated collaborator and raffle; pairs only when the rows agree.
        if (d.style_code && !g.style_codes.includes(d.style_code)) g.style_codes.push(d.style_code);
        g.collaborator = g.collaborator || d.collaborator || null;
        g.entry = g.entry || d.entry || null;
        if (d.pairs_made != null) g.pairs.add(d.pairs_made);
        g.sizes = [...new Set([...g.sizes, ...(d.sizes || [])])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
        if (d.price != null && (g.price == null || d.price < g.price)) g.price = d.price;
    }
    return [...groups.values()].map(({ pairs, ...g }) => ({ ...g, pairs_made: pairs.size === 1 ? [...pairs][0] : null }))
        .sort((a, b) => Date.parse(a.release_at) - Date.parse(b.release_at));
}

/** A card for a release. */
function dropCard(d) {
    return card({
        href: `/drops#drop-${encodeURIComponent(d.id)}`,
        title: `${d.brand} ${d.model}${d.colourway ? ` · ${d.colourway}` : ''}`,
        type: 'event',
        corner: d.price != null ? money(d.price, d.currency) : '',
        // The release day is the cover (openvibe-shared 4.100.0): no row of identical calendar icons, no badge repeating it.
        date: d.release_at,
        who: d.source_name,
        peek: `${dayLong(d.release_at)}${d.sizes.length ? ` · ${d.sizes.length} sizes` : ''}`,
    });
}

/** The small line chart of a model's own snapshots. No made-up points: one snapshot draws one dot. */
function historyChart(points) {
    if (!points.length) return '<p class="sh-muted">No snapshot yet. The first check writes one point; the line grows as Shoes checks again.</p>';
    const w = 640, h = 180, pad = 24;
    const prices = points.map((p) => p.price).filter((p) => p != null);
    const lo = Math.min(...prices), hi = Math.max(...prices);
    const span = hi - lo || 1;
    const x = (i) => pad + (points.length === 1 ? (w - pad * 2) / 2 : (i * (w - pad * 2)) / (points.length - 1));
    const y = (p) => h - pad - ((p - lo) / span) * (h - pad * 2);
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.price).toFixed(1)}`).join(' ');
    const dots = points.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.price).toFixed(1)}" r="3"><title>${esc(`${p.day}: ${money(p.price)}`)}</title></circle>`).join('');
    return `<figure class="sh-chart"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Lowest listed price by day, ${esc(points[0].day)} to ${esc(points[points.length - 1].day)}">`
        + `<line class="sh-chart-axis" x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}"></line>`
        + `<line class="sh-chart-axis" x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}"></line>`
        + `<path class="sh-chart-line" d="${line}" fill="none"></path>${dots}</svg>`
        + `<figcaption><span>Lowest listed price by day</span><b>${money(points[points.length - 1].price)}</b><small>${esc(points[0].day)} to ${esc(points[points.length - 1].day)} · ${points.length} day${points.length === 1 ? '' : 's'} of Shoes' own snapshots</small></figcaption></figure>`;
}

/** The size-price curve as bars (real points only). A size whose lowest offer states no shipping says "plus shipping". */
function curveBars(curve) {
    if (!curve || !curve.points.length) return '<p class="sh-muted">Sizes are not stated by the sources yet, so there is no size-price curve. It appears when a store names the size.</p>';
    const max = Math.max(...curve.points.map((p) => p.min_price || 0), 1);
    return `<div class="sh-curve" role="list" aria-label="Lowest ${curveAllIn(curve) ? 'all-in ' : ''}price by size">${curve.points.slice(0, 40).map((p) => `<div class="sh-curve-point" role="listitem">`
        + `<span class="sh-curve-size">${esc(p.size)}</span><span class="sh-curve-bar" style="--h:${Math.max(4, Math.round(((p.min_price || 0) / max) * 100))}%"></span>`
        + `<b>${money(p.min_price)}</b>${p.min_shipping_known ? '' : '<small>plus shipping</small>'}`
        + `<small>${p.vs_median_percent == null ? '' : `${pct(p.vs_median_percent)} vs median`}</small></div>`).join('')}</div>`;
}

/** "all-in" only when every size's lowest offer states its shipping. */
function curveAllIn(curve) {
    return curve.points.every((p) => p.min_price == null || p.min_shipping_known);
}

/** A size-price table, when sizes are known. */
function curveTable(curve) {
    if (!curve || !curve.points.length) return '<p class="sh-muted">Not known yet: the offers we read name no size. A size-price curve is shown only from offers that state one.</p>';
    const allIn = curveAllIn(curve) ? 'all-in ' : '';
    return `<div class="sh-table-wrap"><table class="sh-table"><caption>Lowest ${allIn}price per size, against the model's median size</caption><thead><tr><th scope="col">Size</th><th scope="col">Lowest ${allIn || 'price'}</th><th scope="col">vs median (${money(curve.median)})</th><th scope="col">Offers</th><th scope="col">Stores</th><th scope="col">Checked</th></tr></thead><tbody>`
        + curve.points.map((p) => `<tr><td>${esc(p.size)}</td><td>${p.min_shipping_known ? money(p.min_price) : `at least ${money(p.min_price)}<br><small class="sh-muted">plus shipping</small>`}</td><td>${pct(p.vs_median_percent)}</td><td>${p.offers}</td><td>${p.stores}</td><td>${esc(checked(p.checked_at))}</td></tr>`).join('')
        + '</tbody></table></div>';
}

/** The free-shipping order threshold a store's own title states ("Free shipping on orders over $50"), or null. */
function freeOver(o) {
    const m = /free shipping[^$\d]{0,30}(\$\s?\d+(?:\.\d\d)?)/i.exec(String((o && o.title) || ''));
    return m ? m[1].replace(/\s+/g, '') : null;
}
// A price is all-in only when the store stated its shipping (12-16, UI note #1339: an offer read "$30 all-in" with its
// shipping not stated, while its title said free shipping needs a $50 order).
function offersTable(offers) {
    if (!offers.length) return '<p class="sh-muted">No live offer yet. The next check may bring one.</p>';
    return `<div class="sh-table-wrap"><table class="sh-table sh-offers"><caption>Every current offer, cheapest first. A total without the store's shipping is "at least" the price.</caption><thead><tr><th scope="col">Store</th><th scope="col">Total</th><th scope="col">Price</th><th scope="col">Shipping</th><th scope="col">Size</th><th scope="col">Condition</th><th scope="col">Colourway</th><th scope="col">Checked</th><th scope="col">Freshness</th></tr></thead><tbody>`
        + offers.map((o) => `<tr><td><a href="${esc(o.url)}" rel="noopener nofollow">${esc(o.store_name || o.store)}</a><br><small>${esc(o.title)}</small></td>`
            + `<td>${o.shipping_known ? `<b>${money(o.all_in, o.currency)}</b>` : `<b>at least ${money(o.all_in, o.currency)}</b><br><small class="sh-muted">plus shipping${freeOver(o) ? `; free over ${esc(freeOver(o))}` : ''}</small>`}${o.drop_from_list ? `<br><small class="sh-good">−${money(o.drop_from_list, o.currency)} from list</small>` : ''}</td>`
            + `<td>${money(o.price, o.currency)}</td><td>${o.shipping_known ? money(o.shipping, o.currency) : '<span class="sh-muted">not stated</span>'}</td>`
            + `<td>${o.size ? esc(o.size) : '<span class="sh-muted">not stated</span>'}</td><td>${o.condition ? esc(o.condition) : '<span class="sh-muted">not stated</span>'}</td>`
            + `<td>${o.colourway ? esc(o.colourway) : '<span class="sh-muted">not stated</span>'}</td><td>${esc(checked(o.checked_at))}</td><td>${stale(o)}</td></tr>`).join('')
        + '</tbody></table></div>';
}

function factsSection(facts) {
    const kinds = [['specs', 'Specs'], ['fit', 'Fit notes'], ['release', 'Release'], ['care', 'Care and repair']];
    return `<section class="sh-facts" aria-labelledby="sh-facts-h"><h2 id="sh-facts-h" class="ovk-titled">${sectionIcon('calendar')}Specs, fit, release and care</h2><p class="sh-muted">Only from cited open sources. When a source has not said it, the page says “not known yet”; Shoes never invents a spec.</p>`
        + kinds.map(([kind, label]) => {
            const rows = facts.filter((f) => f.kind === kind);
            return `<div class="sh-fact"><h3>${label}</h3>${rows.length ? `<dl>${rows.map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(f.value)} <small>· ${sourceLine(f.source_name, f.source_url)}, read ${esc(dayShort(f.fetched_at))}</small></dd>`).join('')}</dl>` : '<p class="sh-muted">Not known yet.</p>'}</div>`;
        }).join('') + '</section>';
}

function watchForm({ model, sizes, signedIn, next, priced = true }) {
    if (!signedIn) return `<div class="sh-watch"><h2 class="ovk-titled">${sectionIcon('coin')}Set a price alert</h2><p>A price watch needs a person. ${link(`/auth/login?next=${encodeURIComponent(next)}`, 'Sign in with OpenVibe')} and the watch goes to OpenVibe.Watch.</p></div>`;
    return `<form class="sh-watch" method="post" action="/shoe/${encodeURIComponent(model.slug)}/watch"><h2 class="ovk-titled">${sectionIcon('calendar')}Set a price alert</h2>`
        // No price yet: the watch waits for the first one (12-16, UI note #1376: the same form as a priced shoe, nothing saying so).
        + (priced ? `<p>Watch the all-in price. Shoes hands the watch to OpenVibe.Watch, which carries the alert to your notifications.</p>`
            : `<p>No store has a price for this shoe yet. The watch waits for the first one and tells you when a price comes in below yours; OpenVibe.Watch carries the alert to your notifications.</p>`)
        // What the alert counts (12-23, UI notes #1339 and #2227): unknown shipping is not free, an old quote is not today's.
        + `<p class="sh-muted">Only fresh offers that state their shipping count, in the size and condition you pick. An offer with no shipping stated, or a stale one, never sets off the alert.</p>`
        + `<div class="sh-form-row"><label>Lowest all-in price <input type="number" name="threshold" min="1" max="100000" step="0.01" required placeholder="90"></label>`
        + `<label>Size <select name="size"><option value="">Any size</option>${sizes.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></label>`
        + `<label>Condition <select name="condition"><option value="">Any</option><option value="new">New</option><option value="used">Used</option><option value="deadstock">Deadstock</option></select></label>`
        + `<button class="sh-btn" type="submit">${icon('bell')} Watch this price</button></div></form>`;
}

function searchForm({ q = '', facets = {}, action = '/shoes', values = {} }) {
    const brands = (facets.brands || []).slice(0, 40);
    const sizes = facets.sizes || [];
    return `<form class="sh-search" role="search" method="get" action="${action}">`
        + `<label class="sh-search-q">Search <input type="search" name="q" value="${esc(q)}" placeholder="A brand, a model, a colourway" autocomplete="off"></label>`
        + `<label>Brand <select name="brand"><option value="">Any brand</option>${brands.map((b) => `<option value="${esc(b.value)}"${values.brand === b.value ? ' selected' : ''}>${esc(b.value)} (${b.count})</option>`).join('')}</select></label>`
        + (sizes.length ? `<label>Size <select name="size"><option value="">Any size</option>${sizes.slice(0, 80).map((s) => `<option value="${esc(s.value)}"${values.size === s.value ? ' selected' : ''}>${esc(s.value)} (${s.count})</option>`).join('')}</select></label>` : '')
        + `<label>Condition <select name="condition"><option value="">Any</option><option value="new"${values.condition === 'new' ? ' selected' : ''}>New</option><option value="used"${values.condition === 'used' ? ' selected' : ''}>Used</option><option value="deadstock"${values.condition === 'deadstock' ? ' selected' : ''}>Deadstock</option></select></label>`
        + ((facets.stores || []).length ? `<label>Store <select name="store"><option value="">Any store</option>${(facets.stores || []).slice(0, 40).map((s) => `<option value="${esc(s.value)}"${values.store === s.value ? ' selected' : ''}>${esc(s.value)} (${s.count})</option>`).join('')}</select></label>` : '')
        + `<label>Sort <select name="sort"><option value="recent"${values.sort === 'recent' ? ' selected' : ''}>Recently checked</option><option value="drop"${values.sort === 'drop' ? ' selected' : ''}>Biggest drop</option><option value="price"${values.sort === 'price' ? ' selected' : ''}>Lowest all-in</option><option value="popular"${values.sort === 'popular' ? ' selected' : ''}>Most offers</option><option value="name"${values.sort === 'name' ? ' selected' : ''}>Name</option></select></label>`
        + `<button class="sh-btn" type="submit">${icon('search')} Search</button></form>`;
}

// ── Home ────────────────────────────────────────────────────
/**
 * The room's motif (rooms.js: "a shoe drawn as one line, price tags from several stores sliding in"): a sneaker in a
 * single stroke that draws itself, then three stores' tags arrive and the lowest one lights up. Drawn, not a photo.
 */
function shoeMotif() {
    const tag = (store, price, n, best) => `<span class="sh-mt sh-mt-${n}${best ? ' is-best' : ''}"><small>${store}</small><b>${price}</b></span>`;
    return `<div class="sh-motif" aria-hidden="true">
<svg class="sh-shoe" viewBox="0 0 320 170"><path pathLength="100" d="M30 140 C 26 120, 28 100, 36 90 C 46 82, 64 84, 84 92 C 96 96, 104 88, 110 74 C 114 64, 122 58, 132 60 L 140 63 C 162 78, 200 96, 240 104 C 272 110, 298 116, 304 130 C 306 138, 302 142, 294 142 L 36 142 C 32 142, 30 141, 30 140 Z M 26 142 L 26 151 C 26 156, 30 158, 36 158 L 296 158 C 304 158, 310 152, 308 142 M 150 76 L 160 67 M 168 84 L 178 75 M 186 92 L 196 83 M 70 124 C 120 120, 180 113, 244 120 M 36 96 L 28 98"/></svg>
${tag('Store A', '$129', 1, false)}${tag('Store B', '$112', 2, false)}${tag('Store C', '$98', 3, true)}
</div>`;
}

function home({ facets = {}, dropping = [], dropsToday = [], popular = [], curveModel = null, curve = null, sceneDrop = null, jobs = [], now = Date.now(), signedIn = false } = {}) {
    const brands = (facets.brands || []).slice(0, 5);
    const priceDrops = dropsToday.filter((m) => m.drop_amount).slice(0, 8);
    const popularRails = popular.slice(0, 8);
    const groupedDropping = groupDrops(dropping);
    const dropRail = groupedDropping.slice(0, 8);
    const lastChecked = facets.checked_at ? checked(facets.checked_at, now) : null;
    const jobsLine = jobs.filter((j) => j.finished_at).slice(0, 3).map((j) => `${j.source_name}: ${j.ok ? 'read' : 'failed'} ${dayShort(j.started_at)}`).join(' · ');

    const scenes = [
        curve && curve.points.length && curveModel ? {
            title: 'What a size costs, in one curve',
            text: `${curveModel.brand} ${curveModel.model} in ${curve.points.length} sizes: ${pct(curve.points[0].vs_median_percent)} against the median size, from real offers that named a size. Sizes are read only when a store states one.`,
            html: curveBars(curve),
            action: { href: `/shoe/${encodeURIComponent(curveModel.slug)}`, label: `See ${curveModel.model}` },
        } : null,
        sceneDrop ? {
            title: 'A drop reminder, on Today',
            text: `Remind me on ${sceneDrop.brand} ${sceneDrop.model}: the release goes on your OpenVibe.Today agenda before it happens, with the official release page as its source. Raffle entries are never automated.`,
            html: `<div class="sh-scene-drop"><span class="sh-kicker">Today · reminder</span><b>${esc(sceneDrop.brand)} ${esc(sceneDrop.model)}${sceneDrop.colourway ? ` · ${esc(sceneDrop.colourway)}` : ''}</b>`
                + `<span>${esc(dayLong(sceneDrop.release_at))} at ${esc(clock(sceneDrop.release_at))} UTC</span><small>${sourceLine(sceneDrop.source_name, sceneDrop.source_url)}</small><span class="sh-scene-tag">on your agenda</span></div>`,
            action: { href: '/drops', label: 'Open the drops calendar' },
        } : null,
        {
            title: 'Paste a link, keep the price',
            text: 'A store, eBay or a Facebook Marketplace listing: paste the link and Shoes makes it a Watch. Marketplace has no public listings API and its terms forbid scraping, so Shoes never reads it itself; OpenVibe.Watch applies its own fetch rules.',
            html: `${signedIn ? '' : '<p class="sh-scene-signin">Tracking saves the link to an OpenVibe account. <a href="/auth/login?next=%2Ftrack">Sign in</a> first.</p>'}<form class="sh-scene-track" method="post" action="/track"><label for="sh-track-url">A listing link</label><div><input id="sh-track-url" type="url" name="url" placeholder="https://www.ebay.com/itm/…" required maxlength="2000"><button class="sh-btn" type="submit">${icon('link')} Track it</button></div><small>No Marketplace scraping, ever. The watch holds the link and what Watch may fetch by its own rules.</small></form>`,
            action: { href: signedIn ? '/track' : '/auth/login?next=%2Ftrack', label: signedIn ? 'Track a link' : 'Sign in to track a link' },
        },
    ].filter(Boolean);

    // Real first (the owner, 10-31: empty sections made the rooms look unfinished): no drops today, no section.
    const priceDropSection = priceDrops.length
        ? rail({ id: 'sh-price-drops', title: 'The biggest price drops today', icon: 'coin', more: { href: '/shoes?sort=drop', label: 'Every drop' }, size: 's', items: priceDrops.map(modelCard) })
        : '';
    const body = sc.room({
        room: 'shoes',
        hero: { pageHead: { icon: 'shoe' },
            title: ROOM.line,
            lede: 'One page per shoe, every store\'s offer in one all-in price, the price history from Shoes\' own daily snapshots, and a watch that tells you when your size drops below your price.',
            search: { action: '/shoes', name: 'q', placeholder: 'Nike Pegasus, size 10', label: 'Search shoes', button: 'Search', hints: ['Nike Pegasus, size 10', 'Air Max 90', 'Samba', 'New Balance 990'] },
            chips: brands.map((b) => ({ label: b.value, href: `/shoes?brand=${encodeURIComponent(b.value)}` })),
            motif: shoeMotif(),
        },
        proof: [
            { value: facets.models, label: facets.models === 1 ? 'model tracked' : 'models tracked' },
            { value: facets.offers, label: 'offers, all-in' },
            { value: (facets.stores || []).length, label: 'stores read' },
            { value: facets.drops, label: 'upcoming drops' },
        ].filter((p) => p.value),
        rails: [
            dropRail.length ? { id: 'sh-dropping', title: 'Dropping this week', icon: 'calendar', more: { href: '/drops', label: 'The calendar' }, size: 's', items: dropRail.map(dropCard) } : null,
            popularRails.length ? { id: 'sh-popular', title: 'Popular models', icon: 'shoe', more: { href: '/shoes?sort=popular', label: 'See all' }, size: 's', items: popularRails.map(modelCard) } : null,
        ].filter(Boolean),
        scenes,
        explore: {
            title: 'More on Shoes',
            items: [
                { title: 'Laces & length finder', text: 'Measure spacing and choose a lacing method for an estimate in cm and inches', href: '/laces', icon: 'ov:link' },
                { title: 'Socks by shoe size', text: 'Check a brand’s own chart, with use and material guidance', href: '/socks', icon: 'ov:shoe' },
                { title: 'Care by material', text: 'Manufacturer-sourced notes for leather, suede, knit, canvas, mesh and nubuck', href: '/care', icon: 'ov:heart' },
                { title: 'Kids & baby fit', text: 'Measure their feet, open a printable ruler and set a remeasure reminder', href: '/kids', icon: 'ov:shoe' },
                { title: 'Every shoe', text: 'Search by brand, model, size and condition; every price is all-in', href: '/shoes', icon: 'ov:search' },
                { title: 'The drops calendar', text: 'Official release dates, each cited to the brand\'s or store\'s own page', href: '/drops', icon: 'ov:calendar' },
                { title: 'Your watches', text: 'The price watches and pasted links that OpenVibe.Watch carries', href: '/watches', icon: 'ov:bell' },
                { title: 'The API', text: 'Shoes, one shoe with its history and curve, drops, watches and open tracking', href: '/developers', icon: 'ov:code' },
            ],
        },
        dev: {
            title: 'For developers',
            lede: 'Every model, offer, snapshot, drop and watch is open JSON. No key for the public reads; the offers are always all-in and dated.',
            samples: [
                { label: 'Search shoes', lang: 'bash', code: `curl "https://open.shoes/api/v1/shoes?q=air+max&size=10.5&sort=price"` },
                { label: 'One shoe, with history and curve', lang: 'bash', code: `curl https://open.shoes/api/v1/shoes/nike-air-max-90` },
                { label: 'The drops calendar', lang: 'bash', code: `curl https://open.shoes/api/v1/drops` },
            ],
            links: [{ label: 'The API', href: '/developers' }, { label: 'OpenAPI', href: '/api/openapi.json' }, { label: 'llms.txt', href: '/llms.txt' }],
        },
        faq: {
            items: [
                ['Where do the prices come from?', 'From OpenVibe.Deals\' public offers (the stores\' own pages, read by the network\'s sources) and, when a host sets a key pair, the official eBay Browse API. Each offer keeps its store, its currency, the time it was checked and a stale flag. Nothing is sponsored, and there are no affiliate links.'],
                ['What is "all-in"?', 'The price plus the shipping when the store states shipping. When the store states no shipping, the page says the shipping is not stated; it never invents one. Every offer is per exact variant, size and condition where the source gives them.'],
                ['Why is a spec "not known yet"?', 'Specs, fit notes, release facts and care notes are published only from cited open sources. Shoes never invents them, so a model with no cited source says "not known yet".'],
                ['Do you scrape Facebook Marketplace?', 'No. Marketplace has no public listings API and its terms forbid scraping. A Marketplace link is tracked by pasting it: the watch holds the link, and OpenVibe.Watch applies its own fetch rules.'],
                ['Do you enter raffles for me?', 'Never. The drops calendar shows the official release page and puts a reminder on your Today agenda. Stores\' terms forbid automated entries, so Shoes does not build them.'],
                [lastChecked ? `When was the catalogue last read? ${lastChecked}.` : 'When was the catalogue last read?', jobsLine || 'The jobs read OpenVibe.Deals every 30 minutes and the official release pages every 6 hours. The exact last read is on every model page and in /api/v1/status.'],
            ],
        },
        network: {
            service: 'shoes',
            title: 'Part of OpenVibe',
            lede: 'Shoes is one room of the network. The offers come from Deals, the alerts ride Watch, and the reminders land on Today.',
            items: [
                { to: 'deals', what: 'The network\'s offer aggregator: stores, prices and observations', href: 'https://openvibe.deals' },
                { to: 'watch', what: 'Watches pages, feeds and APIs, and carries the alert', href: 'https://openvibe.watch' },
                { to: 'today', what: 'Your agenda: every drop reminder in one day', href: 'https://openvibe.today' },
            ],
        },
    });
    // Category tiles follow the hero; the price-drop rail precedes the other model/release rails.
    const categories = `<section class="sh-home-categories" aria-labelledby="sh-home-categories-h"><h2 id="sh-home-categories-h">More than shoes</h2><div>${[
        ['Laces', 'Length finder and lacing guides', '/laces'], ['Socks', 'Brand size charts by shoe size', '/socks'],
        ['Care', 'Guides by upper material', '/care'], ['Kids & baby', 'Measure, chart and remeasure', '/kids'],
        // Insoles come back as a tile when they have product matches (a tile that led to an empty JSON list was a dead end).
    ].map(([title, line, href]) => `<a href="${href}"><b>${title}</b><span>${line}</span><i data-ov-icon="arrow-right" aria-hidden="true"></i></a>`).join('')}</div><p><a href="/lace-length">Lace length tool</a><span aria-hidden="true"> · </span><a href="/kids/measure">Print the foot ruler</a><span aria-hidden="true"> · </span><a href="/sizes">Compare shoe sizes</a></p></section>`;
    const heroEnd = body.indexOf('</section>');
    const homeWithCategories = heroEnd >= 0 ? `${body.slice(0, heroEnd + 10)}${categories}${body.slice(heroEnd + 10)}` : `${categories}${body}`;
    // The home sits in the page's width like every other page (it ran edge to edge, 10-31).
    const railAtIn = homeWithCategories.indexOf('<section class="ovk-rail');
    const sceneAtIn = homeWithCategories.indexOf('<section class="sc-room-scenes"');
    const homeAt = railAtIn >= 0 ? railAtIn : sceneAtIn;
    const page = homeAt < 0 ? `${homeWithCategories}${priceDropSection}` : `${homeWithCategories.slice(0, homeAt)}${priceDropSection}${homeWithCategories.slice(homeAt)}`;
    return `<div class="sh-wrap sh-home">${page}</div>`;
}

function laceDiagram(name, reverse = false) {
    const path = reverse ? 'M20 15 L100 55 M20 55 L100 15 M20 35 L100 35' : 'M20 15 L100 55 M100 15 L20 55 M20 35 L100 75 M100 35 L20 75';
    return `<svg class="sh-lace-diagram" viewBox="0 0 120 90" role="img" aria-label="${esc(name)} lacing diagram"><path d="${path}"/><circle cx="20" cy="15" r="3"/><circle cx="100" cy="15" r="3"/><circle cx="20" cy="35" r="3"/><circle cx="100" cy="35" r="3"/><circle cx="20" cy="55" r="3"/><circle cx="100" cy="55" r="3"/><circle cx="20" cy="75" r="3"/><circle cx="100" cy="75" r="3"/></svg>`;
}

function expansionPage({ kind, result, notice, signedIn = false, formKey = null } = {}) {
    const escLink = (href, label) => `<a href="${esc(href)}" rel="noopener">${esc(label)}</a>`;
    if (kind === 'laces') return `<main class="sh-exp"><p class="sh-kicker">Laces · tools</p><h1>Find a lace length that fits your lacing</h1><p>Eyelet count is a starting point. Measure across the shoe, between eyelet rows, and allow for the ends you want to tie. Different methods use different amounts of lace.</p><form class="sh-exp-form" action="/lace-length" method="get"><label>Eyelet pairs <input type="number" min="2" max="16" name="eyelet_pairs" value="${esc(result?.eyelet_pairs || 6)}" required></label><label>Lacing method <select name="method"><option value="criss-cross"${result?.method === 'criss-cross' ? ' selected' : ''}>Criss-cross</option><option value="bow-tie"${result?.method === 'bow-tie' ? ' selected' : ''}>Bow-tie / Army</option></select></label><label>Across tongue (cm) <input type="number" min="0.5" max="12" step="0.1" name="horizontal_cm" value="${esc(result?.assumptions?.horizontal_cm || 3.5)}"></label><label>Between rows (cm) <input type="number" min="0.5" max="12" step="0.1" name="vertical_cm" value="${esc(result?.assumptions?.vertical_cm || 2.5)}"></label><label>Each tie end (cm) <input type="number" min="5" max="80" step="1" name="ends_cm" value="${esc(result?.assumptions?.ends_cm || 25)}"></label><button class="sh-btn" type="submit">Estimate length</button></form>${result ? `<section class="sh-exp-result" aria-live="polite"><h2>Starting estimate</h2><p><strong>${result.cm} cm</strong> · ${result.inches} in · ${result.eyelet_pairs} eyelet pairs · ${esc(result.method_name)}</p><p>Rounded up for common retail lengths. Compare with a lace that fits now; width, eyelet position and knot preference change the result.</p></section>` : ''}<h2>Two lacing methods</h2><div class="sh-exp-grid"><article>${laceDiagram('Criss-cross lacing')}<h3>Criss-cross</h3><p>Alternating diagonals distribute tension and use a standard crossed path.</p></article><article>${laceDiagram('Bow-tie lacing', true)}<h3>Bow-tie / Army</h3><p>Diagonal segments cross between opposite eyelets; no vertical sections run between rows.</p></article></div><p>Formula reference: ${escLink('https://www.fieggen.com/shoelace/lengthformulas.htm', "Ian's Shoelace Site length formulas")}. Estimates use your five measurements and are not a guaranteed fit.</p><h2>Frequently asked</h2><details><summary>Can eyelet count alone tell me the right length?</summary><p>No. Width, row spacing, lacing pattern and knot ends change the length.</p></details><details><summary>Does Open.Shoes sell or recommend a lace?</summary><p>We show offers only when the source identifies them. No verified lace products are configured yet.</p></details></main>`;
    if (kind === 'socks') return `<main class="sh-exp"><p class="sh-kicker">Socks · size and use</p><h1>Start with your shoe size. Check the sock brand’s chart.</h1><p>Sock sizes vary by brand and intended fit. Darn Tough recommends using shoe size and sizing up between categories. We keep this conversion brand-specific.</p><form class="sh-exp-form" action="/api/v1/sizes/convert" method="get" target="_blank"><label>Chart <select name="brand"><option value="darn-tough">Darn Tough</option></select></label><label>Shoe size system <select name="system"><option value="men">US men</option><option value="women">US women</option><option value="kids">US kids</option></select></label><label>Shoe size <input name="size" type="number" step="0.5" min="1" max="20" required></label><button class="sh-btn">Find sock size</button></form><p>Source: ${escLink('https://darntough.com/pages/size-chart', 'Darn Tough sock sizing chart')} (checked 2026-11-09). Other sock brands: Bombas, Stance, Balega and Smartwool charts are not yet encoded; follow each manufacturer’s chart.</p><h2>Choose by use</h2><ul><li>Running: look for the brand’s running-specific cushioning and fit notes.</li><li>Hiking: compare crew height, cushioning and merino/fiber details.</li><li>Everyday: compare the maker’s everyday height and material options.</li><li>Compression: use the maker’s circumference chart; shoe size alone is not enough.</li></ul><p>Materials to compare: merino wool, synthetic blends, cotton and nylon. We don’t guess a product’s fiber content.</p><h2>Frequently asked</h2><details><summary>Are sock sizes the same as shoe sizes?</summary><p>No. A brand maps a range of shoe sizes to its own sock sizes.</p></details><details><summary>What if I am between two sock sizes?</summary><p>Check the manufacturer’s own recommendation. Darn Tough recommends sizing up.</p></details></main>`;
    if (kind === 'care') return `<main class="sh-exp"><p class="sh-kicker">Shoe care · material guide</p><h1>Care for the upper material first</h1><p>Check the maker’s label and model page before cleaning. Mixed materials need the most delicate method present.</p><div class="sh-exp-grid"><article><h2>Leather</h2><p>Start with a soft dry cloth; for deeper cleaning, follow the shoe maker’s leather instructions. Product compatibility: not known yet.</p></article><article><h2>Suede & nubuck</h2><p>Brush dry and gently; avoid soaking. A maker may recommend a specific brush or professional cleaning. Product compatibility: not known yet.</p></article><article><h2>Knit & mesh</h2><p>Remove loose dirt before spot-cleaning. Check the exact model’s care label before using water or a cleaner.</p></article><article><h2>Canvas</h2><p>Use the maker’s method for that model; canvas blends and coatings vary. Avoid assuming every canvas shoe is machine washable.</p></article></div><p>Sources: ${escLink('https://www.clarks.com/en-us/editorial/how-to-clean-shoes', 'Clarks material care guide')}, ${escLink('https://www.stuartweitzman.com/content/sw-care-guide', 'Stuart Weitzman care guide')}. Recommendations may differ by finish and construction.</p><h2>Frequently asked</h2><details><summary>Can I put sneakers in a washing machine?</summary><p>Only if the shoe maker says that exact shoe is machine-safe. Leather, suede, glue and foam may be damaged.</p></details><details><summary>Which cleaner fits my shoe?</summary><p>Not known yet unless a manufacturer explicitly identifies a compatible product.</p></details></main>`;
    if (kind === 'kids') return `<main class="sh-exp"><p class="sh-kicker">Baby & kids · fit tools</p><h1>Measure the foot. Age is only a rough label.</h1><p>Baby sizes may use month labels, but manufacturer guidance still recommends measuring. Once children move into numbered sizes, age does not predict shoe size.</p><p>Charts: ${escLink('https://www.striderite.com/pages/sizing-help', 'Stride Rite sizing and foot-length chart')} · ${escLink('https://seekairun.com/', 'See Kai Run brand home')} (use its current sizing chart) · ${escLink('https://www.nike.com/size-fit/kids-footwear', 'Nike Kids footwear chart')}.</p><h2>Stride Rite baby chart examples</h2><p>Brand-specific length guidance (not a universal conversion):</p><ul><li>US size 2 · 3–6 months · foot length 9.9 cm</li><li>US size 3 · 6–9 months · foot length 10.8 cm</li><li>US size 4 · 9–12 months · foot length 11.6 cm</li></ul><p>Read the full current chart for width and later sizes. The maker says age does not reliably map to size after baby shoes.</p><p><a class="sh-btn" href="/kids/measure">Open printable 28 cm ruler & measuring guide</a></p><h2>Add a remeasure reminder to Today</h2><p>People who follow you on OpenVibe.Today can see this reminder on their agenda.</p>${notice ? `<p class="sh-exp-notice">${esc(notice)}</p>` : ''}${signedIn ? `<form class="sh-exp-form" action="/kids/growth-check" method="post">${formKey ? `<input type="hidden" name="idem" value="${esc(formKey)}">` : ''}<label>Nickname (optional, your followers see it) <input name="nickname" maxlength="40" autocomplete="off"></label><label>Current size <input name="size" maxlength="16" required></label><label>Stage <select name="stage"><option value="toddler">Toddler (remeasure in 3 months)</option><option value="child">Child (remeasure in 6 months)</option></select></label><label class="sh-exp-consent"><input type="checkbox" name="consent" value="followers" required> Add this reminder to my OpenVibe.Today agenda. People who follow me on Today can see it, with the nickname if I give one and the current size. It does not ask for a birthday.</label><button class="sh-btn">Add reminder to Today</button></form>` : '<p><a class="sh-btn" href="/auth/login?next=%2Fkids">Sign in to add a reminder</a></p>'}<h2>Measure again</h2><p>Recheck periodically and whenever shoes feel tight. One manufacturer recommends measuring every two months; the reminder intervals here are the opt-in defaults from this feature brief, not a medical or growth prediction.</p><h2>Frequently asked</h2><details><summary>Can age predict a child’s shoe size?</summary><p>No. Use foot length and that shoe brand’s chart.</p></details><details><summary>Who can see the reminder?</summary><p>You, and the people who follow you on OpenVibe.Today. It holds only the optional nickname, the current shoe size and the date. No birthday is asked.</p></details></main>`;
    if (kind === 'measure') {
        const ticks = Array.from({ length: 29 }, (_, i) => { const x = 20 + i * 40; return `M${x} 10V${i % 5 === 0 ? 55 : 35}`; }).join(' ');
        return `<main class="sh-exp sh-print"><p class="sh-kicker">Print · measure · compare</p><h1>Measure a foot at home</h1><ol><li>Print this page in landscape at 100% / Actual Size with “fit to page” turned off.</li><li>Check that the highlighted calibration segment measures exactly 10 cm. If it does not, do not use the ruler.</li><li>Stand with heel at zero, measure the longest toe, and repeat both feet while wearing usual socks.</li><li>Use the larger measurement with the brand’s current size chart. Foot length is not the same as shoe size.</li></ol><svg class="sh-ruler" viewBox="0 0 1160 80" role="img" aria-label="Printable 28 centimetre ruler with 10 centimetre calibration segment"><path d="${ticks} M20 55H1140 M20 62V68 M420 62V68 M820 62V68 M1140 62V68"/><path class="sh-ruler-calibration" d="M20 60H420"/><text x="20" y="78">0</text><text x="390" y="78">10 cm calibration check</text><text x="790" y="78">20</text><text x="1100" y="78">28 cm</text></svg><p>Ruler length: 28 cm. Calibration segment: 10 cm. Sources: ${escLink('https://www.striderite.com/pages/sizing-help', 'Stride Rite measurement guide')} and ${escLink('https://www.newbalance.co.uk/on/demandware.static/-/Library-Sites-NBUK-NBEU/default/v7f0d890e275d869ed497c2f4ed0e3ec92eb1e357/pdf/Kids_Printable_Size_Chart_2025.pdf', 'New Balance kids printable chart')} (PDF). Manufacturer charts are brand-specific.</p><button class="sh-btn" onclick="window.print()">Print this ruler</button></main>`;
    }
    return '';
}

// ── Search ──────────────────────────────────────────────────
function shoesIndex({ models = [], facets = {}, query = {}, page = 1, total = 0, now = Date.now() } = {}) {
    const perPage = 24;
    const pages = Math.max(1, Math.ceil(total / perPage));
    const qs = (n) => {
        const p = new URLSearchParams();
        for (const k of ['q', 'brand', 'size', 'condition', 'sort']) if (query[k]) p.set(k, query[k]);
        if (n > 1) p.set('page', String(n));
        return p.toString();
    };
    const body = `<div class="sh-wrap sh-page">
<div class="sh-page-h"><p class="sh-kicker">Every shoe</p>${kit.pageHead({ title: `Search the catalogue`, icon: 'shoe', back: { href: '/', label: 'Home' } })}<p class="sh-lede">${total} model${total === 1 ? '' : 's'}${query.q ? ` for “${esc(query.q)}”` : ''}, each with every store's all-in price, the time it was checked and a stale flag.${facets.checked_at ? ` The catalogue was last ${esc(checked(facets.checked_at, now))}.` : ''}</p></div>
${searchForm({ q: query.q || '', facets, values: query })}
${models.length ? `<ul class="sh-grid">${models.map((m) => `<li>${modelCard(m)}</li>`).join('')}</ul>` : `<div class="sh-empty"><h2 class="ovk-titled">${sectionIcon('server')}No shoe matches yet</h2><p>Try a brand, a model or a shorter word. The catalogue is filled by the Deals job; a model appears the first time a source names it.</p><p><a class="sh-btn" href="/shoes">Clear the filters</a></p></div>`}
${pages > 1 ? `<nav class="sh-page-nav" aria-label="Pages">${page <= 1 ? '<span class="is-off" aria-disabled="true"><i data-ov-icon="arrow-left" aria-hidden="true"></i> Previous</span>' : `<a href="/shoes?${esc(qs(page - 1))}" rel="prev"><i data-ov-icon="arrow-left" aria-hidden="true"></i> Previous</a>`}<span>Page ${page} of ${pages}</span>${page >= pages ? '<span class="is-off" aria-disabled="true">Next <i data-ov-icon="arrow-right" aria-hidden="true"></i></span>' : `<a href="/shoes?${esc(qs(page + 1))}" rel="next">Next <i data-ov-icon="arrow-right" aria-hidden="true"></i></a>`}</nav>` : ''}
<p class="sh-fine">A model with no price says so; a price that has not been checked in ${esc(facets.stale_hours || 48)} hours is marked stale. No affiliate links, ever.</p></div>`;
    return body;
}

// ── One shoe ────────────────────────────────────────────────
/**
 * The prices a shoe leads with: the fresh ones when any fresh offer has a price, else every price (all stale). A cheaper
 * stale quote stays as history (12-16, UI note #1424: Air Jordan 1 Low SE led with a stale $110 while the only
 * fresh quote was $130). → { low, high, allStale, olderLow }
 */
function leadPrices(offers = []) {
    const priced = offers.filter((o) => o.all_in != null);
    const fresh = priced.filter((o) => !o.stale);
    const use = fresh.length ? fresh : priced;
    const prices = use.map((o) => o.all_in);
    const low = prices.length ? Math.min(...prices) : null;
    const high = prices.length ? Math.max(...prices) : null;
    const staleLows = fresh.length ? priced.filter((o) => o.stale && o.all_in < low).map((o) => o.all_in) : [];
    // Whether the lowest price is a whole total: its store states shipping (12-16, UI notes #1470/#1471).
    const lowKnown = low != null && use.some((o) => o.all_in === low && o.shipping_known);
    return { low, high, lowKnown, allStale: !fresh.length && priced.length > 0, olderLow: staleLows.length ? Math.min(...staleLows) : null };
}

function shoe({ model, offers = [], history = [], curve = { points: [], median: null }, facts = [], drops: releases = [], signedIn = false, now = Date.now() } = {}) {
    if (!model) return notFound();
    const { low, high, lowKnown, allStale, olderLow } = leadPrices(offers);
    const sizes = [...new Set(offers.map((o) => o.size).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const colours = [...new Set([...offers.map((o) => o.colourway), ...releases.map((d) => d.colourway)].filter(Boolean))];
    const stores = [...new Set(offers.map((o) => o.store))];
    const staleCount = offers.filter((o) => o.stale).length;
    const lastChecked = offers.map((o) => o.checked_at).filter(Boolean).sort().pop() || null;
    const body = `<div class="sh-wrap sh-page">

<div class="sh-shoe-h"><p class="sh-kicker">${esc(model.brand)}</p>${kit.pageHead({ title: `${model.model}`, icon: 'shoe', back: { href: '/shoes', label: 'Shoes' } })}
<p class="sh-lede">${low == null ? 'No live price yet.' : `From <b>${money(low)}</b>${lowKnown ? '' : ' plus shipping'}${high != null && high !== low ? ` to ${money(high)}` : ''}${offers.every((o) => o.all_in == null || o.shipping_known) ? ' all-in' : ''} at ${stores.length} store${stores.length === 1 ? '' : 's'}.${allStale ? ' Every price is stale: none was checked in the last 48 hours.' : olderLow != null ? ` An older quote of ${money(olderLow)} is in the table below, marked stale.` : ''}`} ${lastChecked ? esc(checked(lastChecked, now)) : ''}${staleCount ? ` · <span class="sh-stale">${staleCount} stale</span>` : ''}</p>
<p>${sizes.length ? `${sizes.length} size${sizes.length === 1 ? '' : 's'} priced: ${sizes.slice(0, 12).map(esc).join(', ')}` : 'Sizes not stated by the sources yet.'}</p></div>
${watchForm({ model, sizes, signedIn, next: `/shoe/${model.slug}`, priced: low != null })}
<section class="sh-sec" aria-labelledby="sh-prices-h"><h2 id="sh-prices-h" class="ovk-titled">${sectionIcon('coin')}Current prices by store</h2><p class="sh-fine">Every offer is the exact listing the store published, with its shipping when stated. A price older than ${esc(48)} hours is stale; the page never hides it.</p>${offersTable(offers)}</section>
<section class="sh-sec" aria-labelledby="sh-history-h"><h2 id="sh-history-h" class="ovk-titled">${sectionIcon('coin')}Price history</h2><p class="sh-fine">One snapshot per offer per day, taken from Shoes' own checks. The line is the lowest listed price of each day (shipping extra unless the store states it).</p>${historyChart(history)}</section>
<section class="sh-sec" aria-labelledby="sh-curve-h"><h2 id="sh-curve-h" class="ovk-titled">${sectionIcon('coin')}Size-price curve</h2>${curveTable(curve)}</section>
<section class="sh-sec" aria-labelledby="sh-colours-h"><h2 id="sh-colours-h" class="ovk-titled">${sectionIcon('shoe')}Colourways</h2>${colours.length ? `<ul data-ovk-scroll="drift" class="sh-chips">${colours.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '<p class="sh-muted">Not known yet: no offer names a colourway.</p>'}</section>
${releases.length ? `<section class="sh-sec" aria-labelledby="sh-releases-h"><h2 id="sh-releases-h" class="ovk-titled">${sectionIcon('calendar')}Release dates</h2><p class="sh-fine">From the brand's or the store's own release page, cited. Shoes never enters a raffle.</p><ul class="sh-list">${releases.map((d) => `<li><b>${esc(dayLong(d.release_at))}</b> · ${esc(d.colourway || 'colourway not stated')}${d.price != null ? ` · ${money(d.price, d.currency)}` : ''}${d.sizes.length ? ` · sizes ${d.sizes.slice(0, 12).map(esc).join(', ')}` : ''} · ${sourceLine(d.source_name, d.source_url)}${signedIn ? ` · <a href="/drops#drop-${encodeURIComponent(d.id)}">Remind me</a>` : ''}</li>`).join('')}</ul></section>` : ''}
${factsSection(facts)}
<section class="sh-sec" aria-labelledby="sh-care-h"><h2 id="sh-care-h">Keep them clean</h2><p>Start with this shoe’s manufacturer care notes above. If the upper material is not known yet, check the maker’s product page before using water or cleaner.</p><p><a class="sh-btn sh-btn-quiet" href="/care">Open the material care guide</a></p></section>
<p class="sh-fine">The release facts and care notes above are the source's words, cited with the page and the date Shoes read it. The stores' own pages are the only place to buy; Shoes never takes an order.</p></div>`;
    return body;
}

// ── Drops ───────────────────────────────────────────────────
/**
 * The release facts a drop's page stated (style code, pairs made, a raffle's window, who may enter, its official
 * page), one plain line each; nothing for a fact the page did not state. Shoes links the raffle and never enters it.
 */
function dropFacts(d, now = Date.now()) {
    const lines = [];
    const codes = d.style_codes || (d.style_code ? [d.style_code] : []);
    const facts = [codes.length ? `Style${codes.length > 1 ? 's' : ''} ${codes.map(esc).join(', ')}` : '', d.pairs_made ? `${esc(d.pairs_made.toLocaleString('en-US'))} pairs made` : ''].filter(Boolean);
    if (facts.length) lines.push(`<span class="sh-drop-meta">${facts.join(' · ')}</span>`);
    const e = d.entry;
    if (e) {
        const at = (x) => `${esc(dayShort(x))}, ${esc(clock(x))} UTC`;
        const closed = e.closes_at && Date.parse(e.closes_at) < now;
        const when = closed ? `closed ${at(e.closes_at)}`
            : e.opens_at && e.closes_at ? `opens ${at(e.opens_at)}, closes ${at(e.closes_at)}`
                : e.closes_at ? `closes ${at(e.closes_at)}` : e.opens_at ? `opens ${at(e.opens_at)}` : 'dates not stated';
        const parts = [`Raffle ${when}`, e.who ? `who can enter: ${esc(e.who)}` : '', e.url ? `<a href="${esc(e.url)}" rel="noopener">the official raffle page</a>` : ''].filter(Boolean);
        lines.push(`<span class="sh-drop-meta sh-drop-entry">${parts.join(' · ')}</span>`);
    }
    return lines.join('');
}

function drops({ drops: list = [], signedIn = false, notice = null, now = Date.now(), followsOn = false, formKey = null } = {}) {
    const upcoming = groupDrops(list.filter((d) => Date.parse(d.release_at) >= now - 3600_000));
    const byDay = new Map();
    for (const d of upcoming) {
        const key = String(d.release_at).slice(0, 10);
        if (!byDay.has(key)) byDay.set(key, []);
        byDay.get(key).push(d);
    }
    const next7 = upcoming.filter((d) => Date.parse(d.release_at) <= now + 7 * 86400_000);
    const body = `<div class="sh-wrap sh-page">
<div class="sh-page-h"><p class="sh-kicker">The drops calendar</p>${kit.pageHead({ title: `Dropping this week and after`, icon: 'shoe', back: { href: '/', label: 'Home' } , lede: `Official release dates only, each read from the brand's or the store's own public release page, with the page and the time it was read. ${next7.length} release${next7.length === 1 ? '' : 's'} in the next seven days.` })}</div>
${notice ? `<div class="sh-notice" role="status">${esc(notice)}</div>` : ''}
<p class="sh-fine"><b>Never automated entries.</b> Shoes shows the official page and can put a reminder on your Today agenda. ${esc(DROP_REMINDER_AUDIENCE)} It does not enter raffles or draws; stores' terms forbid bots. Reservations only where a store offers them officially.</p>
${followsOn ? `<p class="sh-follow-cta"><a class="sh-btn sh-btn-quiet" href="/follows">${icon('bell')} Follow a brand or a collaborator</a></p>` : ''}
${upcoming.length ? [...byDay.entries()].map(([day, rows]) => `<section class="sh-drop-day" aria-labelledby="sh-day-${esc(day)}"><h2 id="sh-day-${esc(day)}" class="ovk-titled">${sectionIcon('calendar')}${esc(dayLong(rows[0].release_at))}</h2><ul class="sh-drops">${rows.map((d) => `<li class="sh-drop" id="drop-${esc(d.id)}"><div><b>${esc(d.brand)} ${esc(d.model)}${d.collaborator ? ` with ${esc(d.collaborator)}` : ''}</b>${d.colourway ? ` <span class="sh-colour">${esc(d.colourway)}</span>` : ''}<span class="sh-drop-meta">${esc(clock(d.release_at))} UTC · ${d.price != null ? money(d.price, d.currency) : 'price not stated'}${d.sizes.length ? ` · ${d.sizes.length} sizes` : ''}</span>${dropFacts(d, now)}<span class="sh-drop-src">${sourceLine(d.source_name, d.source_url)} · read ${esc(dayShort(d.fetched_at))}</span></div>${signedIn ? `<form method="post" action="/drops/${encodeURIComponent(d.id)}/remind">${formKey ? `<input type="hidden" name="idem" value="${esc(formKey)}">` : ''}<button class="sh-btn sh-btn-quiet" type="submit">${icon('bell')} Remind me</button></form>` : `<a class="sh-btn sh-btn-quiet" href="/auth/login?next=${encodeURIComponent('/drops')}">${icon('bell')} Sign in to be reminded</a>`}</li>`).join('')}</ul></section>`).join('') : `<div class="sh-empty"><h2 class="ovk-titled">${sectionIcon('calendar')}No release is listed right now</h2><p>The release pages answered but published no dated release in the window. The calendar fills on the next read.</p></div>`}
</div>`;
    return body;
}

// ── Watches ─────────────────────────────────────────────────
function watches({ watches: list = [], signedIn = false, notice = null, defaultAudience = 'private' } = {}) {
    if (!signedIn) {
        return `<div class="sh-wrap sh-page"><div class="sh-page-h"><p class="sh-kicker">Your watches</p>${kit.pageHead({ title: `Sign in to see your watches`, icon: 'shoe', back: { href: '/', label: 'Home' } , lede: `A watch belongs to a person. Sign in with OpenVibe and your price watches and pasted links are here.` })}<p><a class="sh-btn" href="/auth/login?next=${encodeURIComponent('/watches')}">Sign in with OpenVibe</a></p></div></div>`;
    }
    const body = `<div class="sh-wrap sh-page"><div class="sh-page-h"><p class="sh-kicker">Your watches</p>${kit.pageHead({ title: `Watches`, icon: 'shoe', back: { href: '/', label: 'Home' } , lede: `Every watch is carried by OpenVibe.Watch. A price watch tells you when the all-in price for your size drops below your number; a pasted link keeps the listing and lets Watch apply its own fetch rules.` })}</div>
${notice ? `<div class="sh-notice" role="status">${esc(notice)}</div>` : ''}
<section class="sh-sec sh-card" aria-labelledby="sh-new-watch"><h2 id="sh-new-watch" class="ovk-titled">${sectionIcon('bell')}New watches</h2>
<form class="sh-form sh-form-inline" method="post" action="/watches/defaults"><label class="sh-field"><span>Who can open a new watch</span><select name="audience">${audienceOptions(defaultAudience)}</select></label><label class="sh-check"><input type="checkbox" name="apply_all" value="1"> Apply to all my existing watches</label><button class="sh-btn" type="submit">Save</button></form>
<p class="sh-fine">A watch's Share button changes just that one. Your watches are never listed; a shared watch is readable only by whoever holds the link or the people you add.</p></section>
${list.length ? `<div class="sh-table-wrap"><table class="sh-table"><caption>Your watches, newest first</caption><thead><tr><th scope="col">Kind</th><th scope="col">What</th><th scope="col">Size</th><th scope="col">Below</th><th scope="col">Status</th><th scope="col">Created</th><th scope="col"></th></tr></thead><tbody>${list.map((w) => `<tr><td>${link(`/watches/${encodeURIComponent(w.id)}`, w.kind)}</td><td>${w.slug ? link(`/shoe/${encodeURIComponent(w.slug)}`, w.slug) : w.source_url ? `<a href="${esc(w.source_url)}" rel="noopener nofollow">${esc(w.source_url)}</a>` : '—'}${w.note ? `<br><small>${esc(w.note)}</small>` : ''}</td><td>${w.size ? esc(w.size) : 'any'}</td><td>${w.threshold != null ? money(w.threshold, w.currency) : '—'}</td><td>${esc(w.status)}${w.remote_id ? `<br><small>Watch ${esc(w.remote_id)}</small>` : ''}</td><td>${esc(dayShort(w.created_at))}</td><td><button type="button" class="sh-btn sh-btn-quiet" data-ov-share-sheet data-kind="watch" data-id="${esc(w.id)}" data-title="${esc(w.kind === 'price' ? 'Price watch' : 'Listing watch')}">Share</button></td></tr>`).join('')}</tbody></table></div>` : kit.empty({ icon: 'bell', title: 'No watch yet', text: 'Open a shoe and set the price for your size, or paste a listing link on the home page.', action: { href: '/shoes', label: 'Find a shoe', icon: 'search' } })}
</div>`;
    return body;
}

// ── Follows (SHOES_FOLLOWS) ─────────────────────────────────
/** The brands and collaborators a person follows, their upcoming drops, and one "Add to Today" for the new ones. */
function follows({ follows: list = [], matches = [], signedIn = false, notice = null } = {}) {
    const head = `<div class="sh-page-h"><p class="sh-kicker">Follows</p>${kit.pageHead({ title: 'Brands and collaborators you follow', icon: 'shoe', back: { href: '/drops', label: 'Drops' }, lede: 'Follow a brand or a collaborator. Its new official drops show here, and one press puts them on your OpenVibe.Today agenda. Shoes never enters a raffle.' })}</div>`;
    if (!signedIn) return `<div class="sh-wrap sh-page">${head}<p><a class="sh-btn" href="/auth/login?next=%2Ffollows">Sign in with OpenVibe</a></p></div>`;
    const pending = matches.filter((m) => m.on_today !== 'sent').length;
    const state = { sent: 'on your Today agenda', sending: 'being added to Today' };
    return `<div class="sh-wrap sh-page">${head}
${notice ? `<div class="sh-notice" role="status">${esc(notice)}</div>` : ''}
<section class="sh-sec sh-card" aria-labelledby="sh-follow-new"><h2 id="sh-follow-new" class="ovk-titled">${sectionIcon('bell')}Follow</h2>
<form class="sh-form sh-form-inline" method="post" action="/follows"><label class="sh-field"><span>What</span><select name="kind"><option value="brand">A brand</option><option value="collaborator">A collaborator</option></select></label><label class="sh-field"><span>Name</span><input name="name" maxlength="80" required autocomplete="off" placeholder="Timberland"></label><button class="sh-btn" type="submit">Follow</button></form>
${list.length ? `<ul class="sh-follows">${list.map((f) => `<li><span>${esc(f.name)} <small>${f.kind}</small></span><form method="post" action="/follows/${encodeURIComponent(f.id)}/remove"><button class="sh-btn sh-btn-quiet" type="submit" aria-label="Unfollow ${esc(f.name)}">Unfollow</button></form></li>`).join('')}</ul>` : '<p class="sh-fine">You follow nothing yet.</p>'}</section>
<section class="sh-sec" aria-labelledby="sh-follow-drops"><h2 id="sh-follow-drops" class="ovk-titled">${sectionIcon('calendar')}Their upcoming drops</h2>
${matches.length ? `${pending ? `<p class="sh-fine">${esc(DROP_REMINDER_AUDIENCE)}</p><form class="sh-follow-cta" method="post" action="/follows/remind"><button class="sh-btn" type="submit">${icon('bell')} Add ${pending} to Today</button></form>` : '<p class="sh-fine">Every one is on your Today agenda.</p>'}
<ul class="sh-drops">${matches.map((d) => `<li class="sh-drop"><div><b>${esc(d.brand)} ${esc(d.model)}${d.collaborator ? ` with ${esc(d.collaborator)}` : ''}</b>${d.colourway ? ` <span class="sh-colour">${esc(d.colourway)}</span>` : ''}<span class="sh-drop-meta">${esc(dayLong(d.release_at))} · ${esc(clock(d.release_at))} UTC · ${state[d.on_today] || 'not on Today yet'}</span><span class="sh-drop-src">${sourceLine(d.source_name, d.source_url)}</span></div></li>`).join('')}</ul>`
        : kit.empty({ icon: 'calendar', title: 'No upcoming drop matches yet', text: 'When a release page lists a drop by a name you follow, it shows here.', action: { href: '/drops', label: 'The drops calendar', icon: 'calendar' } })}</section>
</div>`;
}

// ── One watch (its owner's, or a shared one) ────────────────
const AUDIENCE_WORD = { public: 'Everyone', link: 'Anyone with the link', people: 'Specific people', private: 'Only me' };
function audienceOptions(selected = 'private') {
    return ['private', 'people', 'link'].map((a) => `<option value="${a}"${a === selected ? ' selected' : ''}>${AUDIENCE_WORD[a]}</option>`).join('');
}

function watchPage({ watch, mine = false, audience = 'private', notice = null } = {}) {
    const who = AUDIENCE_WORD[audience] || 'Only me';
    const what = watch.slug ? link(`/shoe/${encodeURIComponent(watch.slug)}`, watch.slug) : watch.source_url ? `<a href="${esc(watch.source_url)}" rel="noopener nofollow">${esc(watch.source_url)}</a>` : '—';
    return `<div class="sh-wrap sh-page"><div class="sh-page-h"><p class="sh-kicker">${watch.kind === 'price' ? 'Price watch' : 'Listing watch'}</p>${kit.pageHead({ title: `${watch.kind === 'price' ? 'A price watch' : 'A listing watch'}`, icon: 'shoe', back: { href: '/', label: 'Home' } , lede: `${who}${mine ? '' : ' · you are reading a shared watch'}` })}${notice ? `<div class="sh-notice" role="status">${esc(notice)}</div>` : ''}
${mine ? `<p><button type="button" class="sh-btn sh-btn-quiet" data-ov-share-sheet data-kind="watch" data-id="${esc(watch.id)}" data-title="${esc(watch.kind === 'price' ? 'Price watch' : 'Listing watch')}">Share</button></p>` : ''}</div>
<section class="sh-sec sh-card"><dl class="sh-facts"><dt>What</dt><dd>${what}</dd><dt>Size</dt><dd>${watch.size ? esc(watch.size) : 'any'}</dd><dt>Below</dt><dd>${watch.threshold != null ? money(watch.threshold, watch.currency) : '—'}</dd><dt>Status</dt><dd>${esc(watch.status)}</dd><dt>Made</dt><dd>${esc(dayShort(watch.created_at))}</dd></dl></section>
<p class="sh-fine"><a href="/watches">Your watches</a> · Every watch is carried by OpenVibe.Watch; Shoes never emails.</p></div>`;
}

/**
 * The page a person not on a Specific-people watch's list sees: the audience, never what the watch looks for.
 * openvibe-shared draws the card from this markup (no inline script).
 */
function watchGate({ id, signedInAs = '', signInUrl = '/auth/login' } = {}) {
    return `<div class="sh-wrap sh-page" id="sh-watch-gate"><div class="sh-page-h"><p class="sh-kicker">Your watches</p>${kit.pageHead({ title: `A watch shared with specific people`, icon: 'shoe', back: { href: '/', label: 'Home' } , lede: `Sign in with the OpenVibe account it was shared with, or ask its owner for access.` })}</div>
<div data-ov-share-gate data-kind="watch" data-id="${esc(id)}" data-signed-in-as="${esc(signedInAs)}" data-sign-in-url="${esc(signInUrl)}">This is shared with specific people. Sign in with the OpenVibe account it was shared with, or ask its owner for access.</div></div>`;
}

// ── Developers ──────────────────────────────────────────────
function developers({ baseUrl = 'https://open.shoes' } = {}) {
    const api = String(baseUrl).replace(/\/+$/, '');
    const rows = [
        ['GET', '/api/v1/shoes?q&brand&size&condition&store&sort&page', 'Search the catalogue. `sort`: recent, drop, price, price_desc, popular, name. The answer carries the facets.'],
        ['GET', '/api/v1/shoes/:slug', 'One model: its offers, its daily price history, the size-price curve and the cited facts.'],
        ['GET', '/api/v1/shoes/:slug/price?size=&condition=', 'The lowest fresh all-in price for a model (and exact size and condition), for a Watch to poll. Only offers that state their shipping count.'],
        ['GET', '/api/v1/drops?from&to', 'The official release dates, soonest first, each with its source page and read time.'],
        ['GET', '/api/v1/status', 'The last read of each source: when, how many rows, whether it answered.'],
        ['POST', '/api/v1/me/watches', 'Session only: { slug, size?, condition?, threshold, currency? } creates a price watch in OpenVibe.Watch.'],
        ['GET', '/api/v1/me/watches', 'Session only: the person\'s watches.'],
        ['POST', '/api/v1/me/track', 'Session only: { url } creates a Watch for a pasted listing, through Watch\'s own fetch rules.'],
        ['GET', '/api/openapi.json', 'This API as an OpenAPI 3.1 document.'],
    ];
    const body = `<div class="sh-wrap sh-page">
<div class="sh-page-h"><p class="sh-kicker">Developers</p>${kit.pageHead({ title: `The Shoes API`, icon: 'shoe', back: { href: '/', label: 'Home' } , lede: `Every model, offer, snapshot and drop is open JSON. The public reads take no key; a write is a signed-in person's own. There are no affiliate links and no Marketplace scraping.` })}</div>
<section class="sh-sec" aria-labelledby="sh-api-h"><h2 id="sh-api-h" class="ovk-titled">${sectionIcon('code')}Routes</h2><dl class="sh-eps">${rows.map(([m, r, d]) => `<div><dt><code><b class="sh-m sh-m-${m.toLowerCase()}">${m}</b> ${esc(r)}</code></dt><dd>${esc(d)}</dd></div>`).join('')}</dl>
<p><a class="sh-btn" href="/api/openapi.json">OpenAPI 3.1</a> <a class="sh-btn sh-btn-quiet" href="/api/v1/shoes?q=air">Try a search</a></p></section>
<section class="sh-sec" aria-labelledby="sh-src-h"><h2 id="sh-src-h" class="ovk-titled">${sectionIcon('server')}Where the data comes from</h2><ul class="sh-list"><li><b>OpenVibe.Deals</b> is the network's offer aggregator: Shoes reads its public newest-offer pages and keeps the footwear, then reads each product's public record for its brand.</li><li><b>eBay</b> is read through the official Browse API, and only when the host sets a developer key pair.</li><li><b>Release pages</b> are the brand's or the store's own public release calendar (Nike SNKRS by default), read by a pure parser. A release with no date is not imported.</li><li><b>No scraping</b> of Facebook Marketplace; a Marketplace link is tracked by the person pasting it and Watch applying its own rules.</li></ul></section>
<section class="sh-sec" aria-labelledby="sh-ex-h"><h2 id="sh-ex-h" class="ovk-titled">${sectionIcon('code')}Examples</h2><pre class="sh-code"><code>curl "${api}/api/v1/shoes?q=air+max&amp;size=10.5&amp;sort=price"</code></pre>
<pre class="sh-code"><code>curl "${api}/api/v1/shoes/nike-air-max-90"</code></pre>
<pre class="sh-code"><code>curl "${api}/api/v1/drops"</code></pre></section>
<p class="sh-fine">Errors are <code>application/problem+json</code> with a <code>code</code>. The public reads are rate-limited per address; a signed-in write also needs this site's origin.</p></div>`;
    return body;
}

function track({ signedIn = false, notice = null, url = '' } = {}) {
    return `<div class="sh-wrap sh-page"><div class="sh-page-h"><p class="sh-kicker">Paste a link</p>${kit.pageHead({ title: `Track a listing`, icon: 'shoe', back: { href: '/', label: 'Home' } , lede: `A store, eBay or a Facebook Marketplace listing: paste the link and it becomes a Watch. OpenVibe.Watch applies its own fetch rules; Shoes never scrapes Marketplace, and never reads a page itself.` })}</div>
${notice ? `<div class="sh-notice" role="status">${esc(notice)}</div>` : ''}
${signedIn ? `<form class="sh-track-form" method="post" action="/track"><label for="sh-track-url">The listing link</label><input id="sh-track-url" type="url" name="url" value="${esc(url)}" placeholder="https://www.ebay.com/itm/…" required maxlength="2000"><button class="sh-btn" type="submit">${icon('link')} Track it</button></form>` : `<p><a class="sh-btn" href="/auth/login?next=${encodeURIComponent('/track')}">Sign in with OpenVibe</a> and paste the link.</p>`}
<section class="sh-sec"><h2 class="ovk-titled">${sectionIcon('bell')}What Shoes will and will not do</h2><ul class="sh-list"><li><b>Will</b> keep the link as a Watch with OpenVibe.Watch, which fetches it under its own rules and tells you when it changes.</li><li><b>Will not</b> scrape Facebook Marketplace, or any site whose terms forbid it.</li><li><b>Will not</b> buy, bid, reserve or enter anything for you.</li></ul></section></div>`;
}

function signIn({ title = 'Sign in', next = '/' } = {}) {
    return `<div class="sh-wrap sh-page"><div class="sh-page-h"><p class="sh-kicker">OpenVibe account</p>${kit.pageHead({ title: `${title}`, icon: 'shoe', back: { href: '/', label: 'Home' } , lede: `This page belongs to a person. Sign in with OpenVibe; you come back to where you were.` })}<p><a class="sh-btn" href="/auth/login?next=${encodeURIComponent(next)}">Sign in with OpenVibe</a></p></div></div>`;
}

function notFound() {
    return `<div class="sh-wrap sh-page"><div class="sh-page-h"><p class="sh-kicker">404</p>${kit.pageHead({ title: `No such page`, icon: 'shoe', back: { href: '/', label: 'Home' } })}<p class="sh-lede">That shoe, drop or page is not here. The catalogue is at <a href="/shoes">/shoes</a>, the drops at <a href="/drops">/drops</a>.</p><p><a class="sh-btn" href="/">Home</a></p></div></div>`;
}

/**
 * One size on one maker's own chart (plan 218): every system the chart lists, its source and check day, and three plain
 * marks that keep an estimate apart from a confirmed fit and from stock. The lookup is productCatalog.sizeConvert,
 * the same one GET /api/v1/sizes/convert answers with.
 */
function sizesPage({ brand, system, size, asked, result }) {
    const { SHOE_CHARTS, SIZE_SYSTEMS } = require('../product-catalog');
    const chart = SHOE_CHARTS[brand];
    const sysLabel = (SIZE_SYSTEMS[brand].find((s) => s.key === system) || {}).label || '';
    const form = `<form class="sh-exp-form" action="/sizes" method="get"><label>Chart <select name="brand">${Object.entries(SHOE_CHARTS).map(([key, c]) => `<option value="${esc(key)}"${key === brand ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`
        + `<label>Your size is in <select name="system">${SIZE_SYSTEMS[brand].map((s) => `<option value="${esc(s.key)}"${s.key === system ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>`
        + `<label>Size <input name="size" inputmode="decimal" maxlength="8" required value="${esc(size)}" placeholder="9"></label><button class="sh-btn" type="submit">Show every system</button></form>`;
    let out = '';
    if (asked && !result) out = '<p class="sh-exp-notice" role="status">Pick a size system and type a size from the chart, for example US men 9.</p>';
    else if (result && !result.columns.length) out = `<p class="sh-exp-notice" role="status">${esc(chart.name)}’s chart has no ${esc(sysLabel)} ${esc(size)}.</p>`;
    else if (result) {
        out = `<section class="sh-exp-result" aria-live="polite"><h2>${esc(sysLabel)} ${esc(size)} on ${esc(chart.name)}’s chart</h2>`
            + (result.ambiguous ? `<p>${esc(chart.name)}’s chart lists ${esc(sysLabel)} ${esc(size)} at ${result.columns.length} sizes. Try each one on.</p>` : '')
            + `<div class="sh-exp-grid">` + result.columns.map((c) => `<div class="sh-table-wrap"><table class="sh-table"><caption>${esc(chart.name)}’s chart</caption><tbody>${c.sizes.filter((s) => s.size).map((s) => `<tr><th scope="row">${esc(s.label)}</th><td>${s.system === system ? `<b>${esc(s.size)}</b>` : esc(s.size)}</td></tr>`).join('')}${c.foot_length_in ? `<tr><th scope="row">Foot length</th><td>${esc(c.foot_length_in)} in</td></tr>` : ''}</tbody></table></div>`).join('') + '</div>'
            + `<ul class="sh-size-marks"><li><b>Estimate.</b> Read from ${esc(chart.name)}’s own chart, checked ${esc(result.source.checked)}.</li><li><b>Fit not confirmed.</b> Shoes holds no fit notes from people for this size yet.</li><li><b>Stock not checked.</b> A shoe’s own page shows which sizes stores have now.</li></ul>`
            + `<p>Source: <a href="${esc(result.source.url)}" rel="noopener">${esc(result.source.name)}</a>.</p></section>`;
    }
    return `<main class="sh-exp"><p class="sh-kicker">Sizes · maker charts</p><h1>One size, every system, from the maker’s chart</h1><p>Type a size you know. Shoes shows the same size in US, UK, EU and CM on that brand’s own chart, with the chart’s link.</p>${form}${out}`
        + '<h2>Other brands</h2><p>Shoes holds Nike’s chart so far. It never reads one brand’s size off another brand’s chart: sizes can differ by brand and by model. For another brand, use that maker’s chart.</p>'
        + '<h2>Fit notes from people</h2><p>A note such as “runs half a size small” is shown only with its source and how many people it counts. Shoes holds none yet, so none is shown.</p>'
        + '<p><a href="/kids/measure">Measure a foot at home</a><span aria-hidden="true"> · </span><a href="/shoes">Find a shoe and its sizes in stock</a></p></main>';
}

module.exports = { DROP_REMINDER_AUDIENCE, sizesPage, leadPrices, watchForm, home, shoesIndex, shoe, drops, dropFacts, watches, follows, watchPage, watchGate, track, developers, signIn, notFound, modelCard, dropCard, groupDrops, money, historyChart, curveBars, offersTable, expansionPage };
