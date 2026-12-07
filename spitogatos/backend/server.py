"""Serve the Atlas frontend and its read-only PostgreSQL listing feed."""
import gzip
from http.client import HTTPConnection, HTTPException
import json
from pathlib import Path
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import re
import threading
import time
from urllib.parse import parse_qs, urlsplit
from geocoding import find_places

import psycopg

from database import connect
from market import load_market
from similarity import similarity


LISTING_ID = r"(?:[0-9]{1,20}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})"


class ListingFeed:
    def __init__(self):
        self.lock = threading.Lock()
        self.cached = None
        self.expires = 0

    def get(self):
        with self.lock:
            if self.cached is None or time.monotonic() >= self.expires:
                with connect() as connection, connection.cursor() as cursor:
                    cursor.execute("""
                        SELECT jsonb_build_object(
                            'capabilities', jsonb_build_object('listing_detail', true),
                            'scraped_at', (SELECT scraped_at FROM atlas.combined_snapshot),
                            'listings', COALESCE(jsonb_agg(l.data || jsonb_strip_nulls(jsonb_build_object(
                                'streetAddress', COALESCE(NULLIF(btrim(d.data->'detail'->>'streetAddress'), ''),
                                                          NULLIF(btrim(d.data->'search'->>'streetAddress'), ''),
                                                          l.data->>'streetAddress')
                            )) ORDER BY l.position, l.id), '[]'::jsonb)
                        )::text
                        FROM atlas.combined_listings l LEFT JOIN atlas.combined_details d USING (id)
                    """)
                    payload = cursor.fetchone()[0].encode()
                self.cached = (payload, gzip.compress(payload, compresslevel=5))
                self.expires = time.monotonic() + 45
            return self.cached


benchmarks = json.loads(Path(__file__).with_name("benchmarks.json").read_text())
feed = ListingFeed()
assets = {
    "/explorer-chat.css", "/explorer.js", "/chat-analysis.js", "/vendor/plotly-basic.min.js",
    "/worksheet.js", "/worksheet-worker.js", "/vendor/sql-asm.js", "/vendor/sql-js.LICENSE",
    "/vendor/plotly-basic.min.js", "/vendor/plotly.LICENSE", "/terminal-chat.js", "/terminal.html", "/terminal.css", "/cdf-property-facts.json", "/terminal.js", "/", "/index.html", "/style.css", "/app.js", "/listing-ui.js", "/listing-page.js",
    "/vendor/leaflet.css", "/vendor/leaflet.js", "/vendor/leaflet.markercluster.js",
    "/vendor/MarkerCluster.css", "/vendor/leaflet.LICENSE", "/vendor/leaflet.markercluster.LICENSE",
}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory="/app/web", **kwargs)

    def end_headers(self):
        path = urlsplit(self.path).path
        if path == "/" or path.endswith((".html", ".js", ".css")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_POST(self):
        if self.path != "/api/ai-search/chat":
            self.send_error(404)
            return
        if self.headers.get("Sec-Fetch-Site") in {"cross-site", "same-site"}:
            self.send_error(403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= 8192 or self.headers.get_content_type() != "application/json":
            self.send_error(400)
            return
        upstream = HTTPConnection("athens-property-ai", 8080, timeout=60)
        try:
            upstream.request("POST", self.path, body=self.rfile.read(length),
                             headers={"Content-Type": "application/json"})
            reply = upstream.getresponse()
            payload = reply.read()
            self.send_response(reply.status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except (OSError, HTTPException):
            self.send_error(502, "Atlas chat is temporarily unavailable")
        finally:
            upstream.close()

    def do_GET(self):
        self.serve_request(head=False)

    def do_HEAD(self):
        self.serve_request(head=True)

    def serve_request(self, head):
        path = urlsplit(self.path).path
        if path == "/healthz":
            try:
                with connect() as connection:
                    connection.execute("SELECT 1 FROM atlas.combined_snapshot").fetchone()
            except psycopg.Error:
                self.send_error(HTTPStatus.SERVICE_UNAVAILABLE)
                return
            self.send_payload(b"ok\n", "text/plain", head)
        elif path == "/api/places":
            query = " ".join(parse_qs(urlsplit(self.path).query).get("q", [""])[0].split())
            if not 2 <= len(query) <= 180:
                self.send_error(HTTPStatus.BAD_REQUEST, "Enter a street or place name")
                return
            try:
                places = find_places(query)
            except (OSError, ValueError, KeyError, TypeError):
                self.send_error(HTTPStatus.BAD_GATEWAY, "Address lookup temporarily unavailable")
                return
            self.send_payload(json.dumps(places).encode(), "application/json; charset=utf-8", head)
        elif path in {"/benchmarks.json", "/ask-model.json"}:
            self.send_payload(Path(__file__).with_name(path[1:]).read_bytes(), "application/json", head)
        elif path in {"/listings.json", "/terminal-feed.json"}:
            try:
                plain, compressed = feed.get()
            except psycopg.Error:
                self.send_error(HTTPStatus.SERVICE_UNAVAILABLE, "Listings temporarily unavailable")
                return
            accepts_gzip = any(
                token.strip() == "gzip" for token in self.headers.get("Accept-Encoding", "").split(",")
            )
            self.send_payload(
                compressed if accepts_gzip else plain, "application/json; charset=utf-8",
                head, gzip_encoded=accepts_gzip,
            )
        elif photo_path := re.fullmatch(rf"/api/listings/({LISTING_ID})/photos", path):
            listing_id = photo_path[1]
            try:
                with connect() as connection:
                    row = connection.execute("""
                        SELECT coalesce(data->'photos','[]'::jsonb)::text FROM atlas.combined_details
                        WHERE id = coalesce((SELECT listing_id FROM atlas.listing_aliases WHERE alias = %s), %s)
                    """, (listing_id, listing_id)).fetchone()
            except psycopg.Error:
                self.send_error(HTTPStatus.SERVICE_UNAVAILABLE)
                return
            if row is None:
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            self.send_payload(row[0].encode(), "application/json; charset=utf-8", head)
        elif detail_path := re.fullmatch(rf"/api/listings/({LISTING_ID})", path):
            self.serve_listing(detail_path[1], head)
        elif re.fullmatch(rf"/listings/{LISTING_ID}/?", path):
            self.path = "/listing.html"
            (super().do_HEAD if head else super().do_GET)()
        elif path in assets:
            (super().do_HEAD if head else super().do_GET)()
        else:
            self.send_error(HTTPStatus.NOT_FOUND)

    def serve_listing(self, listing_id, head):
        try:
            with connect() as connection:
                row = connection.execute("""
                    SELECT ('{"detail":{},"photos":[],"search":{},"source":{}}'::jsonb || coalesce(d.data,'{}') || jsonb_build_object('listing', l.data))::text,
                           (SELECT scraped_at = %s::timestamptz FROM atlas.snapshot WHERE singleton),
                           (SELECT scraped_at FROM atlas.combined_snapshot)
                    FROM atlas.combined_listings AS l
                    LEFT JOIN atlas.combined_details AS d USING (id)
                    WHERE l.id = COALESCE((SELECT listing_id FROM atlas.listing_aliases WHERE alias = %s), %s)
                """, (benchmarks["snapshot"], listing_id, listing_id)).fetchone()
                if row:
                    payload = json.loads(row[0])
                    listing = payload["listing"]
                    listing_id = listing["id"]
                    payload["similarity"] = similarity(connection, listing, row[2])
                    area = listing.get("area") or 0
                    if area > 0 and listing.get("location"):
                        peers = connection.execute("""
                            SELECT (data->>'price')::double precision,
                                   (data->>'area')::double precision, data->>'floor'
                            FROM atlas.combined_listings
                            WHERE id <> %s AND data->>'location' = %s
                              AND split_part(data->>'title', ',', 1) = %s
                              AND (data->>'area')::double precision BETWEEN %s AND %s
                              AND (data->>'price')::double precision > 0
                        """, (listing_id, listing["location"], listing.get("title", "").split(",")[0],
                              area * 0.75, area * 1.25)).fetchall()
                        floor = listing.get("floor")
                        same_floor = [r for r in peers if floor and r[2] == floor]
                        match_floor = len(same_floor) >= 10
                        sample = same_floor if match_floor else peers
                        payload["asking_peers"] = {
                            "same_floor": match_floor, "count": len(sample),
                            "prices": [[price, size] for price, size, _ in sample] if len(sample) >= 10 else [],
                        }
        except psycopg.Error:
            self.send_error(HTTPStatus.SERVICE_UNAVAILABLE, "Listing details temporarily unavailable")
            return
        if row is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        if row[1]:
            payload["benchmark"] = benchmarks["rows"].get(listing_id)
        try:
            market = load_market()
            if market:
                payload["market"] = market.for_listing(payload)
        except (OSError, ValueError, KeyError, TypeError) as error:
            self.log_error("Tax zone comparison unavailable: %s", type(error).__name__)
        self.send_payload(json.dumps(payload, ensure_ascii=False).encode(), "application/json; charset=utf-8", head)

    def send_payload(self, payload, content_type, head, gzip_encoded=False):
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-cache")
        if content_type.startswith("application/json"):
            self.send_header("Vary", "Accept-Encoding")
        if gzip_encoded:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        if not head:
            self.wfile.write(payload)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
