'use strict';

/**
 * Follow a brand or a collaborator (plan Find step 5; SHOES_FOLLOWS, off by default). A person's follow rows are
 * matched against the drops: a drop whose brand or collaborator is a followed name (any case) is a match. The person's
 * matching releases go on their OpenVibe.Today agenda when they press "Add to Today", with their own Network token:
 * Shoes keeps no token, so it never adds one in the background or with a service token.
 *
 * One release is one reminder. A release is its brand, model, colourway and release minute (the calendar's grouping),
 * so a source's variant rows are not three events; a release moved to another time is a new release. Each one is
 * claimed in shoe_follow_reminders before Today is called, with the follow and the date checked again in the same
 * statement: two presses at once send it once, an unfollowed name or a release that has started sends nothing, and a
 * reply that never came keeps the claim, so the next try (after STUCK_MS) sends the same Idempotency-Key and Today
 * answers with the event it already made. Only a sure refusal (Today said no, or no token) of a key's first send frees
 * the claim: Today checks the token and the body before it looks the key up, so a refused retry says nothing about the
 * send before it, which may have made the event; that claim stays, ready for the next press with the same key.
 * One press stops starting sends after SEND_BUDGET_MS, so a slow Today still lets it answer before the proxy gives up.
 */
const crypto = require('crypto');
const parse = require('./domain/parse');
const { wireDrop } = require('./catalogue');
const { groupDrops } = require('./views');
const { raffleReminder, DROP_REMINDER_VISIBILITY } = require('./domain/drops');
const { todayFailureNotice } = require('./upstreams');

const KINDS = ['brand', 'collaborator'];
const MAX_FOLLOWS = 50;
const MAX_SEND = 20;
const STUCK_MS = 2 * 60_000;
const SEND_BUDGET_MS = 20_000;

// A drop row d matches a follow of the person in $1.
const MATCHES = `EXISTS (SELECT 1 FROM shoe_follows f WHERE f.subject = $1 AND (
    (f.kind = 'brand' AND f.name_key = lower(d.brand)) OR (f.kind = 'collaborator' AND f.name_key = lower(d.collaborator))))`;

/** The release a drop row belongs to, as the calendar groups it. */
function releaseKey(d) {
    const minute = new Date(Math.floor(Date.parse(d.release_at) / 60_000) * 60_000).toISOString();
    return crypto.createHash('sha256').update([d.brand, d.model, d.colourway || '', minute].join('|')).digest('hex').slice(0, 32);
}

/**
 * The Today event for a release: at its release time, citing the official page. When the release states a raffle that
 * has not closed, it is the raffle's window instead (the calendar's "Remind me" rule): a release-time reminder would
 * come after the raffle closed. Either way it goes as 'followers', as "Remind me" does: Today takes nothing narrower
 * (it refuses 'private'), so /follows says who sees it. Shoes never enters a raffle.
 */
function eventFor(d, now = Date.now()) {
    const followed = 'On your agenda because you follow it on Open.Shoes.';
    const raffle = raffleReminder(d, now);
    if (raffle) {
        return {
            ...raffle,
            title: `Raffle: ${d.brand} ${d.model}${d.collaborator ? ` with ${d.collaborator}` : ''}`.slice(0, 120),
            description: `${raffle.description.replace(/ Shoes never enters raffles\.$/, '')} ${followed} Shoes never enters raffles.`.slice(0, 1000),
            visibility: DROP_REMINDER_VISIBILITY,
        };
    }
    return {
        kind: 'event',
        title: `Drop: ${d.brand} ${d.model}${d.collaborator ? ` with ${d.collaborator}` : ''}`.slice(0, 120),
        description: `${d.colourway ? `${d.colourway}. ` : ''}Official release: ${d.source_url}${d.price != null ? ` · ${d.price} ${d.currency}` : ''}. Listed by ${d.source_name}; read ${d.fetched_at}. ${followed} Shoes never enters raffles.`.slice(0, 1000),
        starts_at: d.release_at,
        tz: 'UTC',
        visibility: DROP_REMINDER_VISIBILITY,
    };
}

function createFollows(s, { upstreams, log = console }) {
    const db = s.db;
    const at = (ms = s.now()) => new Date(ms).toISOString();

    async function list(subject) {
        const rows = await db.many('SELECT id, kind, name FROM shoe_follows WHERE subject = $1 ORDER BY kind, name_key', [subject]);
        return rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name }));
    }

    async function add(subject, kind, raw) {
        const name = parse.cleanName(raw, 80);
        if (!KINDS.includes(kind) || !name) return { ok: false, detail: 'Choose a brand or a collaborator and write its name.' };
        const row = await db.maybe(
            `INSERT INTO shoe_follows (id, subject, kind, name, name_key, created_at)
             SELECT $1, $2, $3, $4, lower($4), $5::timestamptz WHERE (SELECT COUNT(*) FROM shoe_follows WHERE subject = $2) < $6
             ON CONFLICT (subject, kind, name_key) DO NOTHING RETURNING id`,
            [s.newId('shfw'), subject, kind, name, at(), MAX_FOLLOWS],
        );
        if (row) return { ok: true, detail: `You follow ${name}. Its new drops are listed here.` };
        const had = await db.maybe('SELECT 1 FROM shoe_follows WHERE subject = $1 AND kind = $2 AND name_key = lower($3)', [subject, kind, name]);
        return had ? { ok: true, detail: `You already follow ${name}.` } : { ok: false, detail: `You can follow up to ${MAX_FOLLOWS} names. Remove one first.` };
    }

    async function remove(subject, id) {
        await db.exec('DELETE FROM shoe_follows WHERE subject = $1 AND id = $2', [subject, String(id || '')]);
    }

    /** The person's upcoming matching releases, soonest first, each with on_today: sent | sending | null. */
    async function matches(subject) {
        const rows = await db.many(`SELECT d.* FROM shoe_drops d WHERE d.release_at > $2::timestamptz AND ${MATCHES} ORDER BY d.release_at, d.id LIMIT 200`, [subject, at()]);
        const drops = rows.map(wireDrop);
        const ids = new Map();
        for (const d of drops) {
            const k = releaseKey(d);
            ids.set(k, [...(ids.get(k) || []), d.id]);
        }
        const keys = [...ids.keys()];
        const done = keys.length ? await db.many('SELECT release_key, status FROM shoe_follow_reminders WHERE subject = $1 AND release_key = ANY($2)', [subject, keys]) : [];
        const status = new Map(done.map((r) => [r.release_key, r.status]));
        return groupDrops(drops).map((g) => { const k = releaseKey(g); return { ...g, release_key: k, drop_ids: ids.get(k), on_today: status.get(k) || null }; });
    }

    /** Put the matching releases not yet on Today there, as the person (their own token). */
    async function remind(subject, token) {
        const out = { added: 0, waiting: 0, failed: 0, more: 0, detail: null };
        const todo = (await matches(subject)).filter((m) => m.on_today !== 'sent');
        const until = s.now() + SEND_BUDGET_MS;
        let tried = 0;
        for (const m of todo) {
            if (tried >= MAX_SEND || s.now() > until) { out.more++; continue; }
            const claim = await db.maybe(
                `INSERT INTO shoe_follow_reminders (subject, release_key, drop_id, idem_key, status, created_at, updated_at)
                 SELECT $1, $2, $3, $4, 'sending', $5::timestamptz, $5::timestamptz
                 WHERE EXISTS (SELECT 1 FROM shoe_drops d WHERE d.id = ANY($6) AND d.release_at > $5::timestamptz AND ${MATCHES})
                 ON CONFLICT (subject, release_key) DO UPDATE SET updated_at = EXCLUDED.updated_at
                   WHERE shoe_follow_reminders.status = 'sending' AND shoe_follow_reminders.updated_at < $7::timestamptz
                 RETURNING idem_key, created_at = updated_at AS fresh`,
                [subject, m.release_key, m.id, `shoes-follow-${s.newId('shfr')}`, at(), m.drop_ids, at(s.now() - STUCK_MS)],
            );
            if (!claim) {
                // Not claimed: another press is sending it, or the follow or the release changed since the list was read.
                const row = await db.maybe('SELECT status FROM shoe_follow_reminders WHERE subject = $1 AND release_key = $2', [subject, m.release_key]);
                if (row && row.status === 'sending') out.waiting++;
                continue;
            }
            tried++;
            const sent = await upstreams.createTodayEvent(eventFor(m, s.now()), { token, idempotencyKey: claim.idem_key });
            if (sent.ok) {
                await db.exec(`UPDATE shoe_follow_reminders SET status = 'sent', event_id = $4, updated_at = $5::timestamptz
                               WHERE subject = $1 AND release_key = $2 AND idem_key = $3`,
                [subject, m.release_key, claim.idem_key, sent.event && sent.event.id ? String(sent.event.id).slice(0, 64) : null, at()]);
                out.added++;
                continue;
            }
            out.failed++;
            // Plain words for the page; Today's own error names an internal address, so it only goes to the log. A
            // refused first send made nothing; anything else may be on Today, and one notice speaks for every failure
            // of this press, so a later sure "not added" never replaces an earlier "may already be on Today".
            const surelyNot = sent.refused && claim.fresh;
            if (!out.detail || !surelyNot) out.detail = todayFailureNotice(sent, { keyed: true, retry: !claim.fresh });
            if (sent.refused && claim.fresh) {
                log.warn(`[Open.Shoes] Today refused a follow reminder: ${sent.detail}`);
                await db.exec("DELETE FROM shoe_follow_reminders WHERE subject = $1 AND release_key = $2 AND idem_key = $3 AND status = 'sending'", [subject, m.release_key, claim.idem_key]);
            } else if (sent.refused) {
                // A retry refused: the first send may have made the event. Keep the key, and let the next press retry at once.
                log.warn(`[Open.Shoes] Today refused a retried follow reminder; its key is kept: ${sent.detail}`);
                await db.exec("UPDATE shoe_follow_reminders SET updated_at = created_at WHERE subject = $1 AND release_key = $2 AND idem_key = $3 AND status = 'sending'", [subject, m.release_key, claim.idem_key]);
            } else {
                log.warn(`[Open.Shoes] a follow reminder got no sure answer from Today; it is retried with the same key: ${sent.detail}`);
            }
        }
        return out;
    }

    /** "Remind me" on the calendar put this release on Today: a follow does not add it a second time. */
    async function noteReminded(subject, drop, eventId) {
        await db.exec(
            `INSERT INTO shoe_follow_reminders (subject, release_key, drop_id, idem_key, status, event_id, created_at, updated_at)
             VALUES ($1, $2, $3, $4, 'sent', $5, $6::timestamptz, $6::timestamptz)
             ON CONFLICT (subject, release_key) DO UPDATE SET status = 'sent', event_id = EXCLUDED.event_id, updated_at = EXCLUDED.updated_at`,
            [subject, releaseKey(drop), drop.id, `shoes-remind-${s.newId('shfr')}`, eventId ? String(eventId).slice(0, 64) : null, at()],
        );
    }

    return { list, add, remove, matches, remind, noteReminded };
}

module.exports = { createFollows, releaseKey, eventFor, MAX_FOLLOWS, MAX_SEND, STUCK_MS, SEND_BUDGET_MS };
