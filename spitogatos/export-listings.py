"""Convert the read-only exports on bacon to the website's public listing fields."""
from collections import defaultdict
import argparse
import json
import math
import re
import sqlite3
from statistics import median
import sys
from pathlib import Path
from urllib.parse import urlparse

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path)
parser.add_argument("--include-details", action="store_true")
parser.add_argument("--jsonl", action="store_true", help="Stream one public source record per line, preserving missing coordinates")
args = parser.parse_args()
root = args.source.resolve()
with (root / "search-listings.jsonl").open() as file:
    search = {}
    for line in file:
        row = json.loads(line)
        search[row["id"]] = row["property"]


def public_image(url):
    if not isinstance(url, str):
        return False
    parsed = urlparse(url)
    return parsed.scheme == "https" and bool(re.fullmatch(r"m\d+\.spitogatos\.gr", parsed.hostname or ""))


def gallery_images(summary, details):
    gallery = {}
    cover = summary.get("mainImageURL")
    if public_image(cover):
        for image_id in summary.get("imageIds") or []:
            if not isinstance(image_id, int) or image_id <= 0:
                continue
            photo = re.sub(r"/\d+_(?=\d+x\d+\.jpg)", f"/{image_id}_", cover)
            if photo == cover and f"/{image_id}_" not in cover:
                continue
            large = re.sub(r"_\d+x\d+(?=\.jpg)", "_900x675", photo)
            gallery[image_id] = {"url": large, "thumbnail": photo}
    detailed = {}
    for image in details.get("images") or []:
        if not isinstance(image, dict) or not isinstance(image.get("id"), int):
            continue
        url = next((image[key] for key in ("large", "xlarge", "medium") if public_image(image.get(key))), None)
        if url:
            thumb = image.get("medium")
            detailed[image["id"]] = {
                "url": url,
                "thumbnail": thumb if public_image(thumb) else url,
                "caption": image.get("description") or "",
            }
    images = list((detailed | {key: photo for key, photo in gallery.items() if key not in detailed}).values())
    return images or ([{"url": cover, "thumbnail": cover}] if public_image(cover) else [])


def listing_fields(fields):
    public = {key: value for key, value in fields.items() if key not in (
        "enquirer", "enquirerId", "contactEnquirer_id",
    )}
    if public.get("geocodeType") != "exact":
        public.pop("streetAddress", None)
    employee = public.get("agentEmployee")
    if isinstance(employee, dict):
        public["agentEmployee"] = {key: value for key, value in employee.items() if key != "telephone"}
    return public


def valid_location(lat, lon):
    return all(isinstance(value, (float, int)) and math.isfinite(value) for value in (lat, lon)) and (
        36.0 <= lat <= 38.6 and 22.7 <= lon <= 24.4
    )

with sqlite3.connect((root / "sales.sqlite3").as_uri() + "?mode=ro", uri=True) as db:
    db.row_factory = sqlite3.Row
    db.execute("ATTACH DATABASE ? AS detail", ((root / "full-ads.sqlite3").as_uri() + "?mode=ro",))
    areas_by_id = defaultdict(list)
    if db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'listing_areas'").fetchone():
        for row in db.execute("SELECT id, area, page FROM listing_areas ORDER BY area, page"):
            areas_by_id[row["id"]].append({"area": row["area"], "page": row["page"]})
    rows = db.execute("""
        SELECT l.id, l.title, l.location, l.price_eur AS price, l.area_m2 AS area,
               l.bedrooms AS beds, l.bathrooms AS baths, l.floor, l.agency, l.description,
               l.scraped_at, l.updated, l.source_page, a.scraped_at AS detail_scraped_at,
               a.description AS detail_description, a.latitude AS lat, a.longitude AS lon, a.property_json
        FROM listings l LEFT JOIN detail.ads a ON a.id = l.id AND a.status = 'saved'
        ORDER BY l.source_page, l.rowid
    """)
    data = []
    neighbourhood_points = defaultdict(list)
    area_points = defaultdict(list)
    last_scrape = ""
    for row in rows:
        entry = dict(row)
        details = json.loads(entry.pop("property_json") or "{}")
        grabbed = entry.pop("scraped_at") or ""
        last_scrape = max(last_scrape, grabbed)
        updated = entry.pop("updated")
        source_page = entry.pop("source_page")
        detail_scraped_at = entry.pop("detail_scraped_at")
        detail_description = entry.pop("detail_description")
        description = entry["description"] or ""
        entry["description"] = description[:1200]
        summary = search.get(entry["id"], {})
        source_areas = areas_by_id.get(entry["id"], ())
        gallery = gallery_images(summary, details)
        entry["images"] = [gallery[0]["thumbnail"]] if gallery else []
        address = listing_fields(details).get("streetAddress") or listing_fields(summary).get("streetAddress")
        if address:
            entry["streetAddress"] = address
        if args.include_details:
            entry["detail"] = {
                "photos": gallery,
                "description": detail_description or details.get("description") or summary.get("description") or description,
                "detail": listing_fields(details),
                "search": listing_fields(summary),
                "source": {"search_page": source_page, "scraped_at": grabbed, "detail_scraped_at": detail_scraped_at, "updated": updated},
            }
            if source_areas:
                entry["detail"]["source"]["search_areas"] = source_areas
        entry["geocode"] = details.get("geocodeType")
        lat, lon = entry["lat"], entry["lon"]
        if not valid_location(lat, lon):
            lat, lon = summary.get("latitude"), summary.get("longitude")
            entry["geocode"] = summary.get("geocodeType")
        if valid_location(lat, lon):
            entry["lat"], entry["lon"] = lat, lon
            entry["geocode"] = "exact" if entry["geocode"] == "exact" else "approximate"
            if entry["location"]:
                neighbourhood_points[entry["location"]].append((lat, lon))
            for area in {source["area"] for source in source_areas}:
                area_points[area].append((lat, lon))
        else:
            entry["lat"] = entry["lon"] = None
            entry["geocode"] = None
        if args.jsonl:
            print(json.dumps(entry, ensure_ascii=False, separators=(",", ":")))
        else:
            data.append(entry)
    if args.jsonl:
        sys.exit(0)
    regional_points = [point for points in neighbourhood_points.values() for point in points]
    if not regional_points:
        raise SystemExit("The source export contains no usable map coordinates")
    regional_lat, regional_lon = (round(median(axis), 2) for axis in zip(*regional_points))
    area_centres = {
        area: tuple(round(median(axis), 2) for axis in zip(*points))
        for area, points in area_points.items() if len(points) >= 5
    }
    for entry in data:
        points = neighbourhood_points.get(entry["location"], ())
        if entry["lat"] is None and len(points) >= 5:
            lats, lons = zip(*points)
            entry["lat"], entry["lon"] = round(median(lats), 3), round(median(lons), 3)
            entry["geocode"] = "neighbourhood"
        if entry["lat"] is None:
            areas = [source["area"] for source in areas_by_id.get(entry["id"], ())]
            centres = [area_centres[area] for area in areas if area in area_centres]
            entry["lat"], entry["lon"] = centres[0] if centres else (regional_lat, regional_lon)
            entry["geocode"] = "area"
    if not data:
        raise SystemExit("The source export contains no listings")
    json.dump({"scraped_at": last_scrape, "listings": data}, sys.stdout, ensure_ascii=False, separators=(",", ":"))
