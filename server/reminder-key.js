'use strict';

/**
 * The Idempotency-Key a page reminder sends to OpenVibe.Today, so a double click or a resend after a lost reply adds
 * one reminder. Each page drawn for a signed-in person carries a fresh form key (a hidden field); the Today key is a
 * hash of the person, that form key and what the press asks for. The same press from the same page sends the same
 * key, and Today answers the event it already made. A new page is a new form key: Today keeps a key's event for good,
 * even once it is cancelled, so a key from content alone would answer an old, cancelled reminder to a person adding
 * it again on purpose. A form drawn before this change has no form key and is sent without one, as it was.
 */
const crypto = require('crypto');

const FORM_KEY = /^[A-Za-z0-9_-]{16,64}$/;

/** A fresh form key for one page. */
function formKey() {
    return crypto.randomBytes(16).toString('base64url');
}

/** The Today Idempotency-Key for one press (at most 60 characters; Today takes 100), or null without a usable form key. */
function reminderKey(kind, { subject, form, parts = [] }) {
    if (typeof form !== 'string' || !FORM_KEY.test(form) || !subject) return null;
    const hash = crypto.createHash('sha256').update(JSON.stringify([kind, String(subject), form, ...parts])).digest('base64url');
    return `shoes-${kind}-${hash}`;
}

/** Today answered an event this key made before, and it has been cancelled since: nothing new is on the agenda. */
const replayedCancelled = (out) => Boolean(out && out.ok && out.event && out.event.status === 'cancelled');

/**
 * Today answered an event whose time is not the one this press asked for. Today answers a repeated key with the event
 * it made the first time, whatever the body now says: a resend after the release moved (the same source row re-read
 * at another time) is answered with the old time, which is not the reminder asked for. The schedule is a range for the
 * start, as an open raffle's reminder starts at the press itself (from its opening up to now), and the end it may
 * carry (a raffle's close; none for a release). Words or the read time alone changing are the same reminder. An answer
 * without a start time (not Today's shape) is taken as asked.
 */
function replayedOtherTime(out, { from, to = from, ends = null } = {}) {
    const e = out && out.ok && out.event;
    if (!e || typeof e.starts_at !== 'string' || !Number.isFinite(from)) return false;
    const start = Date.parse(e.starts_at);
    const startOk = start >= from && start <= to;
    const endOk = e.ends_at == null || (ends != null && Date.parse(e.ends_at) === ends);
    return !(startOk && endOk);
}

module.exports = { formKey, reminderKey, replayedCancelled, replayedOtherTime };
