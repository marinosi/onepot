CREATE TABLE IF NOT EXISTS atlas.xe_snapshot (
    id text PRIMARY KEY, spitogatos_id text UNIQUE, url text, scraped_at timestamptz,
    data jsonb NOT NULL, details jsonb NOT NULL
);
DELETE FROM atlas.xe_snapshot;
INSERT INTO atlas.xe_snapshot SELECT * FROM xe_stage;

CREATE OR REPLACE VIEW atlas.combined_listings AS
SELECT s.id, s.position, s.data || jsonb_strip_nulls(jsonb_build_object('match_score',x.data->'match_score')) || jsonb_build_object('sources',jsonb_strip_nulls(jsonb_build_object(
    'Spitogatos','https://www.spitogatos.gr/en/property/' || s.id, 'XE',x.url))) AS data
FROM atlas.listings s LEFT JOIN atlas.xe_snapshot x ON x.spitogatos_id=s.id
UNION ALL
SELECT x.id, 2147483647, x.data || jsonb_build_object('sources',jsonb_build_object('XE',x.url))
FROM atlas.xe_snapshot x WHERE NOT EXISTS (SELECT FROM atlas.listings s WHERE s.id=x.spitogatos_id);

CREATE OR REPLACE VIEW atlas.combined_details AS
SELECT s.id, CASE WHEN x.data ? 'match_score' THEN s.data || jsonb_build_object('source',
    coalesce(s.data->'source','{}'::jsonb) || jsonb_build_object('cross_site_match_score', (x.data->>'match_score') || '/100'))
    ELSE s.data END AS data
FROM atlas.listing_details s LEFT JOIN atlas.xe_snapshot x ON x.spitogatos_id=s.id
UNION ALL
SELECT x.id, x.details FROM atlas.xe_snapshot x
WHERE NOT EXISTS (SELECT FROM atlas.listings s WHERE s.id=x.spitogatos_id);

CREATE OR REPLACE VIEW atlas.combined_snapshot AS
SELECT greatest(s.scraped_at,(SELECT max(scraped_at) FROM atlas.xe_snapshot)) AS scraped_at
FROM atlas.snapshot s WHERE singleton;
CREATE OR REPLACE VIEW atlas.listing_aliases AS SELECT x.id AS alias,coalesce(s.id,x.id) AS listing_id
FROM atlas.xe_snapshot x LEFT JOIN atlas.listings s ON s.id=x.spitogatos_id;
GRANT SELECT ON atlas.listing_aliases,atlas.combined_listings,atlas.combined_details,atlas.combined_snapshot TO spitogatos_atlas_reader;
-- The reader's combined feed and peer queries otherwise exceed the container's 64 MiB /dev/shm.
ALTER ROLE spitogatos_atlas_reader IN DATABASE spitogatos SET max_parallel_workers_per_gather = 0;
COMMIT;
