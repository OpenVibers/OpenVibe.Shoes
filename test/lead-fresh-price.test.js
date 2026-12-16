'use strict';
// A shoe leads with its fresh prices; a cheaper stale quote stays as history (12-16, Codex's UI note #1424: Air Jordan 1
// Low SE led with $110 in its title and range though that quote was stale and the only fresh one was $130).
const assert = require('assert');
const views = require('../server/views');

const offer = (all_in, stale, extra = {}) => ({ store: 'x', store_name: 'X', url: 'https://example.org/', all_in, price: all_in, currency: 'USD', shipping_known: true, stale, checked_at: new Date().toISOString(), ...extra });

assert.deepStrictEqual(views.leadPrices([offer(110, true), offer(130, false)]), { low: 130, high: 130, lowKnown: true, allStale: false, olderLow: 110 }, 'fresh leads, the stale $110 is history');
assert.deepStrictEqual(views.leadPrices([offer(110, true), offer(140, true)]), { low: 110, high: 140, lowKnown: true, allStale: true, olderLow: null }, 'all stale: every price, said stale');
assert.deepStrictEqual(views.leadPrices([offer(150, true), offer(130, false), offer(160, false)]), { low: 130, high: 160, lowKnown: true, allStale: false, olderLow: null }, 'a dearer stale quote is not mentioned');
// The lowest price is a whole total only when its store states shipping (UI notes #1470/#1471).
assert.strictEqual(views.leadPrices([offer(130, false, { shipping_known: false }), offer(150, false)]).lowKnown, false, 'the $130 has no stated shipping');
assert.deepStrictEqual(views.leadPrices([offer(null, false)]), { low: null, high: null, lowKnown: false, allStale: false, olderLow: null }, 'no price');

const html = views.shoe({ model: { slug: 'aj1-low-se', brand: 'Jordan', model: 'Air Jordan 1 Low SE' }, offers: [offer(110, true), offer(130, false)] });
const lede = (/<p class="sh-lede">([\s\S]*?)<\/p>/.exec(String(html)) || [])[1] || '';
assert.ok(/From <b>\$130/.test(lede), `the lede leads with the fresh $130: ${lede}`);
assert.ok(/An older quote of \$110(?:\.00)? is in the table below, marked stale\./.test(lede), 'and keeps the $110 as history');
console.log('lead-fresh-price: fresh prices lead; a cheaper stale quote is history; all stale is said');
