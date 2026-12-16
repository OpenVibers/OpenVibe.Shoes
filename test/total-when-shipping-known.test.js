'use strict';
// A price is called all-in only when its store states shipping, everywhere on the page (12-16, Codex's UI notes #1470
// and #1471): the browser title said "$130.00 all-in" while Foot Locker's $130 said plus shipping, and a $30 offer
// sat under "All-in" with the summary leading "$30 with shipping where the store states it".
//   title    "$130.00 all-in" only when the lowest store states shipping, else "$130.00 plus shipping";
//   summary  "From $30 plus shipping to $90 …", "all-in" only when every store states shipping;
//   table    the column is Total, and an unknown total reads "at least $30" with its "plus shipping" note.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const views = require('../server/views');
const offer = (all_in, extra = {}) => ({ store: 'x', store_name: 'X', url: 'https://example.org/', title: 'A shoe', all_in, price: all_in, currency: 'USD', shipping_known: true, shipping: 0, stale: false, checked_at: new Date().toISOString(), ...extra });
const model = { id: 1, slug: 'demo', brand: 'Demo', model: 'Runner' };
const text = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const mixed = views.shoe({ model, offers: [offer(30, { shipping_known: false, shipping: null }), offer(90)] });
assert.match(text(mixed), /From \$30\.00 plus shipping to \$90\.00 at /, 'the summary says the $30 is before shipping');
assert.ok(mixed.includes('<th scope="col">Total</th>'), 'the column is Total');
assert.ok(mixed.includes('<b>at least $30.00</b>'), 'an unknown total is at least its price');
assert.ok(mixed.includes('<b>$90.00</b>'), 'a known total stands alone');
const known = views.shoe({ model, offers: [offer(30), offer(90)] });
assert.match(text(known), /From \$30\.00 to \$90\.00 all-in at /, 'every store states shipping: all-in');

const pages = fs.readFileSync(path.join(__dirname, '..', 'server', 'http', 'pages.js'), 'utf8');
assert.ok(pages.includes("${lowKnown ? 'all-in' : 'plus shipping'}"), 'the title follows the lowest offer');
console.log('total-when-shipping-known: all-in only when the shipping is stated');
