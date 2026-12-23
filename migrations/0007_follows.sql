-- phase: expand
-- Follow a brand or a collaborator (plan Find step 5, behind SHOES_FOLLOWS, off by default). A follow is a person's
-- subject, what they follow and its name; a drop whose brand or collaborator is that name (any case) is a match.
-- name_key is lower(name), written by the database itself so the match and the unique key use the same rule.
CREATE TABLE shoe_follows (
    id         text COLLATE "C" PRIMARY KEY,                -- shfw_ + 26 Crockford base32 characters (ULID)
    subject    text COLLATE "C" NOT NULL,                   -- usr_ + 26 Crockford base32 characters
    kind       text COLLATE "C" NOT NULL,                   -- brand | collaborator
    name       text COLLATE "C" NOT NULL,                   -- as the person wrote it
    name_key   text COLLATE "C" NOT NULL,                   -- lower(name)
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT shoe_follows_id CHECK (id ~ '^shfw_[0-9A-HJKMNP-TV-Z]{26}$'),
    CONSTRAINT shoe_follows_kind CHECK (kind IN ('brand', 'collaborator')),
    CONSTRAINT shoe_follows_name CHECK (length(name) BETWEEN 1 AND 80),
    CONSTRAINT shoe_follows_unique UNIQUE (subject, kind, name_key)
);

-- One row per person per release put on their Today agenda from a match, so a second press, two tabs or a retry never
-- add it twice. 'sending' is claimed before Today is called; a reply Shoes never got leaves it 'sending' and the next
-- try sends the same idem_key, which Today answers with the event it already made.
CREATE TABLE shoe_follow_reminders (
    subject     text COLLATE "C" NOT NULL,
    release_key text COLLATE "C" NOT NULL,              -- the release: brand, model, colourway and release minute, hashed
    drop_id     text COLLATE "C" REFERENCES shoe_drops (id) ON DELETE SET NULL,
    idem_key    text COLLATE "C" NOT NULL,              -- the Idempotency-Key Today is sent
    status      text COLLATE "C" NOT NULL,              -- sending | sent
    event_id    text,                                   -- Today's event id, once it answered
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (subject, release_key),
    CONSTRAINT shoe_follow_reminders_status CHECK (status IN ('sending', 'sent')),
    CONSTRAINT shoe_follow_reminders_key CHECK (length(idem_key) BETWEEN 1 AND 100)
);
