'use strict';
// Use only synthetic response objects; the adapter has no live network or calendar.
const assert = require('node:assert/strict');
const { createUpstreams, todayFailureNotice, noteTodayFailure } = require('../server/upstreams');
const views = require('../server/views');

const pending = 'OpenVibe.Today is still adding the reminder. Look on Today in a moment before you add it again.';
const unknown = 'OpenVibe.Today did not answer in time, so the reminder may have been added. Look on Today before you add it again.';

async function receipt(status, text) {
    let calls = 0;
    const upstreams = createUpstreams({
        config: { sources: { timeoutMs: 100 }, today: { internalUrl: 'https://fixture.invalid' } },
        fetchImpl: async () => {
            calls++;
            return new Response(text, { status });
        },
    });
    const out = await upstreams.createTodayEvent({}, { token: 'fixture', idempotencyKey: 'fixture-key' });
    assert.equal(calls, 1, 'a display notice does not repeat the request');
    return out;
}

(async () => {
    const active = await receipt(409, JSON.stringify({ code: 'today.idempotency_in_progress' }));
    assert.equal(active.ok, false, 'a pending response is not a success');
    assert.equal(active.refused, false, 'a pending response is not a refusal');
    assert.equal(todayFailureNotice(active), pending, 'the existing page notice says it is still being added');
    for (const page of [
        views.expansionPage({ kind: 'kids', notice: todayFailureNotice(active) }),
        views.drops({ drops: [], notice: todayFailureNotice(active) }),
    ]) assert.ok(page.includes(pending), 'the ordinary page prints the pending receipt');
    assert.ok(!/added twice|could not add|not added/i.test(todayFailureNotice(active)), 'no promise or refusal');
    for (const [status, body] of [
        [409, { code: 'today.too_many' }],
        [409, {}], [409, null],
        [503, { code: 'today.idempotency_in_progress' }],
    ]) {
        const out = await receipt(status, JSON.stringify(body));
        assert.equal(todayFailureNotice(out), unknown, 'other or unknown responses retain the uncertain notice');
    }
    assert.equal(todayFailureNotice(await receipt(409, 'not JSON')), unknown);
    const refused = await receipt(422, JSON.stringify({ code: 'fixture.invalid' }));
    assert.equal(refused.refused, true);
    assert.match(todayFailureNotice(refused), /was not added/);
    assert.equal((await receipt(201, JSON.stringify({ event: { id: 'sample' } }))).ok, true);
    const lostRetry = await receipt(401, JSON.stringify({ code: 'fixture.refused' }));
    // A grouped display is just a count and a caveat. The pending reply must not displace a lost-retry caveat.
    for (const replies of [[lostRetry, active], [active, lostRetry]]) {
        const totals = { added: 0, waiting: 0, failed: 0, detail: null };
        for (const sent of replies) noteTodayFailure(totals, sent, { retry: true });
        assert.deepEqual([totals.added, totals.waiting, totals.failed], [0, 1, 1]);
        assert.match(totals.detail, /An earlier press may already have put it on Today: look there/);
    }
    const waitingOnly = { added: 0, waiting: 0, failed: 0, detail: null };
    noteTodayFailure(waitingOnly, active);
    assert.deepEqual(waitingOnly, { added: 0, waiting: 1, failed: 0, detail: null });
    console.log('today-pending-reminder-notice: exact pending receipt and opposite controls pass');
})().catch((err) => { console.error(err); process.exitCode = 1; });
