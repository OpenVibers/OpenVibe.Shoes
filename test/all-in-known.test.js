'use strict';
// A price is called all-in only when the store stated its shipping (12-16, Codex's UI note #1339: an offer read "$30
// all-in" with shipping not stated, while its own title said free shipping needs a $50 order).
const assert = require('assert');
const views = require('../server/views');
const offer = (o) => ({ store: 'shop', store_name: 'Shop', url: 'https://shop.example/x', title: 'ReactX Rejuven8', currency: 'USD', checked_at: new Date().toISOString(), ...o });
const known = views.offersTable([offer({ all_in: 35, price: 30, shipping: 5, shipping_known: true })]);
assert.ok(!known.includes('plus shipping'), 'stated shipping: the all-in stands alone');
const unknown = views.offersTable([offer({ title: 'ReactX Rejuven8 · Free shipping on orders over $50', all_in: 30, price: 30, shipping: null, shipping_known: false })]);
assert.ok(unknown.includes('<small class="sh-muted">plus shipping; free over $50</small>'), 'not stated: plus shipping, with the store\'s own threshold');
const plain = views.offersTable([offer({ all_in: 30, price: 30, shipping: null, shipping_known: false })]);
assert.ok(plain.includes('<small class="sh-muted">plus shipping</small>'), 'not stated, no threshold');
console.log('all-in-known: all-in only with the shipping stated; otherwise plus shipping (and the store\'s free-shipping threshold)');
