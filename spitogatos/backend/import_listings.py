"""Load the map export into a dedicated PostgreSQL schema in one transaction."""
import argparse
import json
import sys

from psycopg.types.json import Jsonb

from database import connect


parser = argparse.ArgumentParser()
parser.add_argument("--append", action="store_true", help="Add only IDs not already in the atlas")
args = parser.parse_args()
snapshot = json.load(sys.stdin)
listings = snapshot["listings"]
if not listings or len({row["id"] for row in listings}) != len(listings):
    raise SystemExit("Expected a nonempty export with unique listing IDs")

with connect() as connection, connection.cursor() as cursor:
    cursor.execute("SELECT pg_advisory_xact_lock(726814903)")
    cursor.execute("CREATE SCHEMA IF NOT EXISTS atlas")
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS atlas.listings (
            id text PRIMARY KEY,
            position integer NOT NULL,
            data jsonb NOT NULL
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS atlas.snapshot (
            singleton boolean PRIMARY KEY CHECK (singleton),
            scraped_at timestamptz NOT NULL
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS atlas.listing_details (
            id text PRIMARY KEY REFERENCES atlas.listings(id),
            data jsonb NOT NULL
        )
    """)
    cursor.execute("""
        CREATE TEMP TABLE staging_listings (LIKE atlas.listings INCLUDING ALL)
        ON COMMIT DROP
    """)
    start = 0
    if args.append:
        cursor.execute("SELECT COALESCE(max(position) + 1, 0) FROM atlas.listings")
        start = cursor.fetchone()[0]
    with cursor.copy("COPY staging_listings (id, position, data) FROM STDIN") as copy:
        for position, row in enumerate(listings, start):
            overview = {key: value for key, value in row.items() if key != "detail"}
            copy.write_row((row["id"], position, Jsonb(overview)))
    if args.append:
        cursor.execute("INSERT INTO atlas.listings SELECT * FROM staging_listings ON CONFLICT (id) DO NOTHING")
    else:
        cursor.execute("""
            INSERT INTO atlas.listings SELECT * FROM staging_listings
            ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, data = EXCLUDED.data
        """)
    cursor.execute("CREATE TEMP TABLE staging_details (LIKE atlas.listing_details) ON COMMIT DROP")
    with cursor.copy("COPY staging_details (id, data) FROM STDIN") as copy:
        for row in listings:
            if "detail" in row:
                copy.write_row((row["id"], Jsonb(row["detail"])))
    if args.append:
        cursor.execute("INSERT INTO atlas.listing_details SELECT * FROM staging_details ON CONFLICT (id) DO NOTHING")
    else:
        cursor.execute("""
            INSERT INTO atlas.listing_details SELECT * FROM staging_details
            ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data
        """)
    cursor.execute("""
        INSERT INTO atlas.snapshot VALUES (true, %s)
        ON CONFLICT (singleton) DO UPDATE SET scraped_at = GREATEST(atlas.snapshot.scraped_at, EXCLUDED.scraped_at)
    """, (snapshot["scraped_at"],))
    cursor.execute("""
        SELECT count(*) FROM staging_listings AS s
        JOIN atlas.listings AS l USING (id)
        JOIN atlas.listing_details AS d USING (id)
    """)
    print(f"Source listings with Atlas overview and details: {cursor.fetchone()[0]} / {len(listings)}")
    cursor.execute("SELECT count(*) FROM atlas.listings")
    print(f"Atlas listings in PostgreSQL: {cursor.fetchone()[0]}")
