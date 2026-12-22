-- phase: expand
-- The release facts a drop's own page can state beyond its date and price (the Find shoe_release profile): the style
-- code, a collaborator, how many pairs were made, and a raffle's window, who may enter and its official page. Every
-- column is optional: a page that does not state a fact leaves it empty, and Shoes says "not stated". Shoes only
-- shows and links a raffle; it never enters one.
ALTER TABLE shoe_drops
    ADD COLUMN style_code      text COLLATE "C",
    ADD COLUMN collaborator    text COLLATE "C",
    ADD COLUMN pairs_made      integer,
    ADD COLUMN entry_opens_at  timestamptz,
    ADD COLUMN entry_closes_at timestamptz,
    ADD COLUMN entry_who       text,
    ADD COLUMN entry_url       text;

ALTER TABLE shoe_drops
    ADD CONSTRAINT shoe_drops_style_code CHECK (style_code IS NULL OR (length(style_code) BETWEEN 1 AND 40)),
    ADD CONSTRAINT shoe_drops_collaborator CHECK (collaborator IS NULL OR (length(collaborator) BETWEEN 1 AND 80)),
    ADD CONSTRAINT shoe_drops_pairs_made CHECK (pairs_made IS NULL OR pairs_made > 0),
    ADD CONSTRAINT shoe_drops_entry_window CHECK (entry_opens_at IS NULL OR entry_closes_at IS NULL OR entry_closes_at > entry_opens_at),
    ADD CONSTRAINT shoe_drops_entry_who CHECK (entry_who IS NULL OR (length(entry_who) BETWEEN 1 AND 160)),
    ADD CONSTRAINT shoe_drops_entry_url CHECK (entry_url IS NULL OR entry_url ~ '^https?://');
