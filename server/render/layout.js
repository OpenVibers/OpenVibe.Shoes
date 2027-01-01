'use strict';

/**
 * Page shell. Every page is server-rendered through openvibe-shared/shell and is complete without JavaScript.
 * The room's accent comes from openvibe-shared/rooms (`shoes`, #FF7E76 dark / #B02A2D light) and the navigation's
 * name is `Shoes`; the domain is always written `open.shoes`.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const appIcon = require('openvibe-shared/app-icon');
const shell = require('openvibe-shared/shell');
const seo = require('openvibe-shared/seo');
const rooms = require('openvibe-shared/rooms');
const ovServe = require('openvibe-shared/serve');
const cache = require('openvibe-shared/cache-policy');
const { esc } = require('./html');

const NETWORK_URL = 'https://openvibe.network';
const SITE_NAME = 'Open.Shoes';
const MENU_NAME = 'Shoes';
const TAGLINE = 'Every shoe, every market, the right price.';
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const NAV = [
    { label: 'Home', href: '/', icon: 'home' },
    { label: 'Shoes', href: '/shoes', icon: 'search' },
    { label: 'Drops', href: '/drops', icon: 'clock' },
    { label: 'Watches', href: '/watches', icon: 'bell' },
    { label: 'Developers', href: '/developers', icon: 'code', more: true },
];
const API_BASE = 'https://open.shoes';
// The one home summary: the layout fallback, the WebSite node and (via discovery's DESCRIPTION) the home
// JSON-LD and both llms summaries all serve this constant, so a page never shows two site descriptions.
const SUMMARY = 'Every shoe, every market, the right price: a page per model with every store\'s all-in price, price history, the size-price curve and a watch for your size.';

/**
 * The site, said one way on every page: Open.Shoes at <origin>/#site. A page that names no WebSite got one from the
 * shared directory instead, called "OpenVibe.Shoes", a name no page shows (the browser check's jsonld fault on /shoes,
 * /drops, /laces, /sizes and every /shoe/ page), and the home's own said https://open.shoes#site: two sites.
 */
function siteJsonLd(baseUrl) {
    const site = String(baseUrl || API_BASE).replace(/\/+$/, '');
    return seo.jsonLd.website({ name: SITE_NAME, url: `${site}/`, description: SUMMARY, searchUrl: `${site}/shoes?q={q}` });
}
const namesWebSite = (ld) => ld.some((x) => [].concat(Array.isArray(x['@graph']) ? x['@graph'] : x).some((n) => n && [].concat(n['@type'] || []).includes('WebSite')));

const hashes = new Map();
function assetVersion(rel) {
    if (hashes.has(rel)) return hashes.get(rel);
    let v = 'dev';
    try { v = crypto.createHash('sha256').update(fs.readFileSync(path.join(PUBLIC_DIR, rel))).digest('hex').slice(0, 10); } catch { /* missing asset */ }
    hashes.set(rel, v);
    return v;
}
const asset = (rel) => `/${rel}?v=${assetVersion(rel)}`;

let RELEASE = 'dev';
function setRelease(id) { if (id) RELEASE = String(id); }

/**
 * o: title, description, body (trusted HTML), viewer, config, path, active, robots, canonical, jsonLd
 */
function layout(o) {
    const config = o.config || { baseUrl: API_BASE };
    const signedIn = o.viewer && o.viewer.kind === 'user';
    const pathNow = o.path || '/';
    const active = o.active || pathNow;
    const canonical = o.canonical === undefined ? `${String(config.baseUrl).replace(/\/+$/, '')}${pathNow.split('?')[0]}` : o.canonical;
    const navbar = {
        service: 'shoes',
        // open.shoes is not an openvibe.<tld> host, so the navbar cannot read the name from it (it said OpenVibe.Network).
        brand: { tld: 'shoes', tldLabel: 'Shoes' },
        apiBase: NETWORK_URL,
        links: NAV.map((l) => ({ ...l, active: l.href === active || (l.href !== '/' && pathNow.startsWith(`${l.href}/`)) })),
        appBar: [
            { label: 'Shoes', href: '/shoes', icon: 'search', ...(pathNow === '/' ? { active: true } : {}) },
            { label: 'Drops', href: '/drops', icon: 'clock' },
            { label: 'Watches', href: '/watches', icon: 'bell' },
        ],
        silentLogin: `${String(config.baseUrl).replace(/\/+$/, '')}/auth/login?silent=1&next={url}`,
        sessionUrl: '/auth/me',
        loginUrl: '/auth/login?next={path}',
        logoutUrl: '/auth/logout?next={path}',
        notificationsRealtime: true,
        history: { type: 'page', title: o.title || SITE_NAME },
    };
    const footer = { service: 'shoes', variant: 'full', mount: '#ov-footer', brandName: SITE_NAME };
    const robots = o.robots || (o.index ? 'index, follow' : 'noindex, follow');
    const ownLd = (o.jsonLd || []).filter(Boolean);
    return shell.page({
        name: SITE_NAME,
        lang: 'en',
        title: o.title || `Every shoe, every market, the right price · ${SITE_NAME}`,
        titleSuffix: o.title ? ` · ${SITE_NAME}` : '',
        siteName: SITE_NAME,
        description: o.description || SUMMARY,
        canonical,
        robots,
        // A page kept out of the index says nothing to search engines; any other names its site, once.
        jsonLd: namesWebSite(ownLd) || /noindex/i.test(robots) ? ownLd : [...ownLd, siteJsonLd(config.baseUrl)],
        home: '/',
        navLinks: NAV,
        navbar,
        footer,
        head: `${o.head || ''}${appIcon.headTags({ site: 'shoes' })}
<link rel="stylesheet" href="${esc(ovServe.url('kit.css'))}">
<link rel="stylesheet" href="${esc(ovServe.url('room.css'))}">
<link rel="stylesheet" href="${esc(ovServe.url('showcase.css'))}">
<link rel="stylesheet" href="${asset('css/shoes.css')}">
<script src="${esc(ovServe.url('kit-web.js'))}" defer></script>
<script src="${esc(ovServe.url('motion.js'))}" defer></script>
<meta name="ov-boost" content="shoes@${esc(RELEASE)}">`,
        body: `<a class="skip" href="#main">Skip to content</a>
<div id="navbar-mount"></div>
<noscript><div class="account-bar" role="navigation" aria-label="Account">${signedIn
    ? `Signed in as <strong>${esc(o.viewer.displayName || o.viewer.username || 'you')}</strong>`
    : '<a href="/auth/login">Sign in with OpenVibe</a>'}</div></noscript>
<main id="main" class="sh ov-room" style="${rooms.style('shoes')}">${o.body}</main>
<script>window.__OV_PAGE = ${JSON.stringify({ navbar, footer }).replace(/</g, '\\u003c')};
document.addEventListener('DOMContentLoaded', function () { try { if (window.OpenVibeFooter) OpenVibeFooter.init(window.__OV_PAGE.footer); } catch (e) { /* the Frame is optional */ } });</script>`,
    });
}

/** Send a page; a page rendered for a signed-in person is private and never cached. */
function send(res, status, o) {
    const personal = o.viewer && o.viewer.kind === 'user';
    if (!res.get('Cache-Control')) res.set('Cache-Control', personal ? cache.htmlHeaders({ private: true }) : (o.cache || cache.htmlHeaders({ public: true, maxAge: 60 })));
    res.set('Vary', 'Cookie');
    res.status(status).type('html').send(layout(o));
}

module.exports = { layout, send, renderPage: layout, siteJsonLd, asset, assetVersion, setRelease, SITE_NAME, MENU_NAME, TAGLINE, SUMMARY, NETWORK_URL, NAV, API_BASE };
