'use strict';
/**
 * ADR-033: Shoes' part of an account export (a person's watches and follows) and of a deletion, applied through
 * /internal/events with a stand-in Network. A deletion erases the person's watches and leaves other people's and
 * the network's catalogue alone. A redelivery changes nothing; a bad signature and a proxied request are refused.
 */
const assert = require('assert');
const http = require('http');
const { ids } = require('openvibe-contracts');
const { boot, check, done } = require('./helpers/boot');
const { createNetworkSender } = require('openvibe-sdk/account-data');
const { signDeliveryHeaders } = require('openvibe-sdk/events');

const A = ids.newId('user');
const B = ids.newId('user');
const EXP = `exp_${ids.ulid()}`;
const DEL = `del_${ids.ulid()}`;
const SECRET = `fixture_${'account'.repeat(6)}`;
const WRONG = `fixture_${'mismatch'.repeat(6)}`;

const exportEvent = { event_id: `evt_${ids.ulid()}`, event_type: 'network.account.export_requested', source: 'network', payload: { export_id: EXP, subject: A } };
const deleteEvent = { event_id: `evt_${ids.ulid()}`, event_type: 'network.account.deleted', source: 'network', payload: { deletion_id: DEL, subject: A, aliases: [] } };
const bodyOf = (ev) => JSON.stringify({ event: ev, seq: 1 });

async function startNetworkStub() {
    const calls = [];
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            const raw = Buffer.concat(chunks);
            const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
            if (req.url === '/oauth/token') return json(200, { access_token: 'tok_shoes', token_type: 'Bearer', expires_in: 300 });
            calls.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(raw.toString() || 'null') });
            return json(201, {});
        });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise((r) => server.close(r)) };
}

(async () => {
    const stub = await startNetworkStub();
    const sender = createNetworkSender({ networkInternalUrl: stub.url, clientId: 'shoes', clientSecret: 'shoes-secret' });
    const t = await boot({ env: { SHOES_EVENTS_SECRET: SECRET }, accountSend: sender });
    try {
        const db = t.ctx.s.db;
        const watchA = `shw_${ids.ulid()}`;
        const watchB = `shw_${ids.ulid()}`;
        await db.exec(
            `INSERT INTO shoe_watches (id, subject, kind, slug, size, threshold_amount, currency, status)
             VALUES ($1, $2, 'price', 'nike-air-max-90', '10.5', 90, 'USD', 'active'), ($3, $4, 'link', NULL, NULL, NULL, 'USD', 'active')`,
            [watchA, A, watchB, B],
        );
        // A's and B's follows, and a followed release Shoes put on A's Today agenda (SHOES_FOLLOWS).
        await db.exec(
            `INSERT INTO shoe_follows (id, subject, kind, name, name_key) VALUES ($1, $2, 'brand', 'Timberland', 'timberland'), ($3, $4, 'collaborator', 'Sonic', 'sonic')`,
            [`shfw_${ids.ulid()}`, A, `shfw_${ids.ulid()}`, B],
        );
        await db.exec("INSERT INTO shoe_follow_reminders (subject, release_key, idem_key, status) VALUES ($1, 'r1', 'shoes-follow-1', 'sent')", [A]);

        await check('an export carries only A\'s watches', async () => {
            const res = await t.get('/internal/events', { method: 'POST', body: bodyOf(exportEvent), headers: { 'Content-Type': 'application/json', ...signDeliveryHeaders(bodyOf(exportEvent), SECRET) } });
            assert.strictEqual(res.status, 200, res.text);
            assert.strictEqual(res.json().outcome, 'exported');
            const part = stub.calls.find((c) => c.url === `/internal/account-exports/${EXP}/parts`);
            assert.ok(part, 'the part was pushed to Network');
            assert.strictEqual(part.auth, 'Bearer tok_shoes');
            assert.strictEqual(part.body.subject, A);
            assert.deepStrictEqual(part.body.files.map((f) => f.name), ['watches.json', 'follows.json', 'follow-reminders.json']);
            const watches = part.body.files[0].content;
            assert.deepStrictEqual(watches.map((w) => w.id), [watchA]);
            assert.deepStrictEqual(part.body.files[1].content.map((f) => f.name), ['Timberland']);
            assert.deepStrictEqual(part.body.files[2].content.map((r) => r.release_key), ['r1']);
        });

        await check('a deletion erases A\'s watches and confirms with counts; B stays', async () => {
            const res = await t.get('/internal/events', { method: 'POST', body: bodyOf(deleteEvent), headers: { 'Content-Type': 'application/json', ...signDeliveryHeaders(bodyOf(deleteEvent), SECRET) } });
            assert.strictEqual(res.status, 200, res.text);
            assert.strictEqual(res.json().outcome, 'erased');
            assert.strictEqual(Number(await db.value('SELECT COUNT(*)::int AS n FROM shoe_watches WHERE subject = $1', [A])), 0);
            assert.strictEqual(Number(await db.value('SELECT COUNT(*)::int AS n FROM shoe_watches WHERE subject = $1', [B])), 1);
            assert.strictEqual(Number(await db.value('SELECT COUNT(*)::int AS n FROM shoe_follows WHERE subject = $1', [A])), 0);
            assert.strictEqual(Number(await db.value('SELECT COUNT(*)::int AS n FROM shoe_follow_reminders WHERE subject = $1', [A])), 0);
            assert.strictEqual(Number(await db.value('SELECT COUNT(*)::int AS n FROM shoe_follows WHERE subject = $1', [B])), 1);
            const confirmation = stub.calls.find((c) => c.url === `/internal/account-deletions/${DEL}/confirmations`);
            assert.ok(confirmation, 'the confirmation was sent');
            assert.ok(confirmation.body.erased.shoe_watches >= 1);
            assert.ok(!Number.isNaN(Date.parse(confirmation.body.completed_at)));
        });

        await check('a redelivery changes nothing', async () => {
            const res = await t.get('/internal/events', { method: 'POST', body: bodyOf(deleteEvent), headers: { 'Content-Type': 'application/json', ...signDeliveryHeaders(bodyOf(deleteEvent), SECRET) } });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.json().outcome, 'unchanged');
            assert.strictEqual(Number(await db.value('SELECT COUNT(*)::int AS n FROM shoe_watches WHERE subject = $1', [A])), 0);
        });

        await check('the internal route refuses a bad signature (401) and a forwarded request (403)', async () => {
            const bad = await t.get('/internal/events', { method: 'POST', body: bodyOf(exportEvent), headers: { 'Content-Type': 'application/json', ...signDeliveryHeaders(bodyOf(exportEvent), WRONG) } });
            assert.strictEqual(bad.status, 401);
            const forwarded = await t.get('/internal/events', { method: 'POST', body: bodyOf(exportEvent), headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9', ...signDeliveryHeaders(bodyOf(exportEvent), SECRET) } });
            assert.strictEqual(forwarded.status, 403);
        });
    } finally {
        await t.close();
        await stub.close();
    }
    done();
})();
