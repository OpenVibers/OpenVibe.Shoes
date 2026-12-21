'use strict';
/**
 * M6-1: one shared home summary (≤160) serves the served home HTML/OG/X, the
 * JSON-LD and both llms summaries; the default title leads with the searched
 * words and carries the brand suffix. The old explicit home description ran
 * 182 characters and the discovery copy 209 — both clipped in snippets.
 */
delete process.env.NODE_USE_ENV_PROXY;
process.env.NO_PROXY = '127.0.0.1,localhost';
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const { boot, check, done } = require('./helpers/boot');
const { assert, equal } = require('./helpers/check');
const { renderPage } = require('../server/render/layout');
const { DESCRIPTION, homeJsonLd } = require('../server/http/discovery');

const SHARED = "Every shoe, every market, the right price: a page per model with every store's all-in price, price history, the size-price curve and a watch for your size.";
const config = { baseUrl: 'https://open.shoes' };
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const titleOf = (html) => decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
const metaOf = (html, name) => decode((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '');

(async () => {
    const t = await boot();
    try {
        await check('the served home serves the one shared summary and the suffixed searched title', async () => {
            const res = await t.get('/');
            equal(res.status, 200);
            equal(titleOf(res.text), 'Every shoe, every market, the right price · Open.Shoes');
            assert(titleOf(res.text).length <= 60, 'home title fits 60');
            equal(metaOf(res.text, 'description'), SHARED);
            equal(metaOf(res.text, 'og:description'), SHARED);
            equal(metaOf(res.text, 'twitter:description'), SHARED);
            assert(SHARED.length <= 160, `shared summary too long (${SHARED.length})`);
            assert(res.text.includes(SHARED), 'JSON-LD carries the shared summary');
            equal(DESCRIPTION, SHARED);
            assert(JSON.stringify(homeJsonLd(config)).includes(SHARED), 'homeJsonLd carries the shared summary');
        });

        await check('served llms.txt and llms-full.txt carry the shared summary', async () => {
            const llms = await t.get('/llms.txt');
            equal(llms.status, 200);
            assert(llms.text.includes(`> ${SHARED}`), 'llms.txt summary is the shared summary');
            assert(llms.text.includes('## Command line'), 'llms.txt has a Command line section');
            assert(llms.text.includes(`curl -fsS "https://open.shoes/api/v1/shoes?q=air+max" | jq '.shoes | length'`));
            assert(llms.text.includes(`curl -fsS "https://open.shoes/api/v1/drops" | jq '.drops | length'`));
            assert(llms.text.includes(`curl -fsS "https://open.shoes/shoes.md" | head -20`));
            assert(llms.text.indexOf('## Command line') < llms.text.indexOf('## Optional'), 'command line comes before Optional');

            const block = /## Command line[\s\S]*?```sh\n([\s\S]*?)```/.exec(llms.text);
            assert(block, 'llms.txt has a fenced shell block');
            const commands = block[1].split('\n').map((line) => line.trim()).filter((line) => line.startsWith('curl '));
            equal(commands.length, 3, 'three curl recipes');
            const run = async (command) => {
                const target = command.replaceAll('https://open.shoes', t.base);
                const urls = target.match(/https?:\/\/[^\s"'<>|;)]+/g) || [];
                assert(urls.length > 0, 'recipe has a loopback target');
                for (const raw of urls) {
                    const u = new URL(raw);
                    assert(['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname), `loopback recipe target only: ${raw}`);
                }
                return (await execFileAsync('sh', ['-c', target], { encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL' })).stdout;
            };
            const shoesOut = await run(commands[0]);
            assert(/^\d+$/.test(shoesOut.trim()), 'shoes search recipe prints a numeric count');
            const dropsOut = await run(commands[1]);
            assert(/^\d+$/.test(dropsOut.trim()), 'drops recipe prints a numeric count');
            // Warm the HTML /shoes cache first, then execute the advertised Markdown recipe: it uses the verified
            // /shoes.md twin, so cached HTML cannot be returned. The reverse order also keeps the HTML page HTML.
            const warmHtml = await t.get('/shoes', { headers: { Accept: 'text/html' } });
            equal(warmHtml.status, 200, 'shoes HTML page answers');
            assert(/^text\/html/.test(warmHtml.headers.get('content-type') || ''), 'shoes HTML content type');
            const markdownOut = await run(commands[2]);
            assert(/^---\n[\s\S]*title:/.test(markdownOut), 'Markdown recipe returns the Markdown twin after HTML was warmed');
            assert(!/<\/?(?:html|head|body)\b/i.test(markdownOut), 'Markdown recipe returns no HTML');
            const markdownFirst = await t.get('/shoes.md');
            equal(markdownFirst.status, 200, 'shoes.md answers');
            assert(/^---\n/.test(markdownFirst.text), 'shoes.md is Markdown');
            const htmlAgain = await t.get('/shoes', { headers: { Accept: 'text/html' } });
            equal(htmlAgain.status, 200);
            assert(/^text\/html/.test(htmlAgain.headers.get('content-type') || ''), 'HTML page stays HTML after the twin was read');
            const full = await t.get('/llms-full.txt');
            equal(full.status, 200);
            assert(full.text.includes(SHARED), 'llms-full carries the shared summary');
        });

        await check('layout defaults match the served home head', async () => {
            const html = String(renderPage({ config, index: true, viewer: { kind: 'anonymous' }, path: '/', body: '<p>x</p>' }));
            equal(titleOf(html), 'Every shoe, every market, the right price · Open.Shoes');
            equal(metaOf(html, 'description'), SHARED);
        });
    } finally {
        await t.close?.();
    }
    done();
})().catch((e) => { console.error(e); process.exit(1); });
