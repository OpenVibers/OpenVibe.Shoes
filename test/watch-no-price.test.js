'use strict';
// A shoe with no price yet says what its watch does (12-16, Codex's UI note #1376: the Macy's UGG page said "No live
// price yet" and showed the same "Watch this price" form as a priced shoe, and its priceless row read "fresh").
const assert = require('assert');
const views = require('../server/views');
const model = { slug: 'ugg-classic' };
const priced = views.watchForm({ model, sizes: [], signedIn: true, next: '/shoe/ugg-classic', priced: true });
assert.ok(priced.includes('Watch the all-in price.'), 'a priced shoe');
const waiting = views.watchForm({ model, sizes: [], signedIn: true, next: '/shoe/ugg-classic', priced: false });
assert.ok(waiting.includes('No store has a price for this shoe yet. The watch waits for the first one'), 'no price: the watch waits for the first');
const table = views.offersTable([{ store: 'macys', store_name: "Macy's", url: 'https://www.macys.com/x', title: 'UGG Classic', currency: 'USD', all_in: null, price: null, shipping_known: false, checked_at: new Date().toISOString(), stale: false }]);
assert.ok(table.includes('checked recently, no price') && !table.includes('>fresh<'), 'a priceless row says the check is fresh, not a price');
console.log('watch-no-price: a shoe with no price says its watch waits for the first');
