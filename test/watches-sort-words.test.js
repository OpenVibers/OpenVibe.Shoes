'use strict';
// Codex's notes on open.shoes (12-13): the catalogue line said "was last read checked … ago" (#721); Sort cut
// "Recently checked" at 1280 px (#720); the watch defaults form stranded an 18 px box at the far right (#719).
//   node test/watches-sort-words.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const views = fs.readFileSync(path.join(__dirname, '..', 'server', 'views', 'index.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'shoes.css'), 'utf8');
assert.ok(!views.includes('was last read ${'), 'never "last read checked"');
assert.ok(views.includes('catalogue was last ${esc(checked(facets.checked_at, now))}.'), '"was last checked … ago"');
assert.ok(/\.sh-search \{ display: grid; grid-template-columns: minmax\(200px, 2fr\) repeat\(4, minmax\(110px, 1fr\)\) minmax\(170px, 1\.3fr\) auto;/.test(css), 'Sort is wide enough to show "Recently checked"');
assert.ok(/\.sh-check \{ display: flex; align-items: center; gap: 10px; flex: 1 1 100%; min-height: 44px;/.test(css), 'the choice is a row of its own, 44 px tall');
assert.ok(/\.sh-form-inline \.sh-field select \{ width: 100%; min-height: 44px;/.test(css), 'the select takes the line');
console.log('watches-sort-words: the words, the Sort column and the watch defaults form');
