"""Aggregate Athens MAMA/listing candidate counts; no row-level links are exported."""
import argparse
from collections import Counter, defaultdict
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
import runpy
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "backend"))
from database import connect
from market import Market, near_line, rings_contain

source = runpy.run_path(str(ROOT / "prepare-market.py"))
ATHENS = "ΑΘΗΝΑΙΩΝ"


def numeric(value):
    try:
        number = Decimal(str(value))
        return number if number.is_finite() else None
    except InvalidOperation:
        return None


def whole_sqm(number):
    return int(number.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def build_index(directory):
    fields = source["FIELDS"] | {"N": "Όροφος", "J": "Έτος Κατασκευής"}
    index = defaultdict(list)
    releases = {}
    for path in sorted(directory.glob("mhtrwo-ax-met-ak-[0-9][0-9][0-9][0-9].xlsx")):
        rows = source["workbook_rows"](path, fields)
        if next(rows) != fields:
            raise ValueError(f"Unexpected headers in {path.name}")
        year = int(path.stem[-4:])
        dates = []
        for r in rows:
            if (r.get("B") != ATHENS or source["PROPERTY_TYPES"].get(r.get("E")) != "apartment"
                    or r.get("K") != "Πλήρης Κυριότητα" or numeric(r.get("L")) != 100):
                continue
            floor = str(r.get("N") or "").strip()
            if floor == "Υ":
                floor = "-1"
            zone, area, serial = [numeric(r.get(k)) for k in ("G", "H", "S")]
            if not (re.fullmatch(r"-?\d+", floor) and zone and zone > 0 and area and area > 0 and serial):
                continue
            contract = date(1899, 12, 30) + timedelta(days=int(serial))
            if contract.year != year:
                continue
            district = re.fullmatch(r"ΑΘΗΝΑΙΩΝ - ([1-7]) ΔΙΑΜΕΡΙΣΜΑ", r.get("C") or "")
            built = numeric(r.get("J"))
            build_year = int(built) if built and built == int(built) and 1850 <= built <= year else None
            index[int(zone), int(floor)].append((contract, district[1] if district else None,
                                                 whole_sqm(area), build_year))
            dates.append(contract)
        releases[path.name] = dict(sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                                   rows=len(dates), first=min(dates).isoformat(), last=max(dates).isoformat())
    if not releases:
        raise ValueError("No annual workbooks found")
    return index, releases


def zone_lookup(snapshot):
    market = Market(snapshot)
    lines = []
    for line, props in market.lines[ATHENS]:
        xs, ys = zip(*line)
        # Larger than the 25-metre ambiguity check everywhere in Athens.
        lines.append(((min(xs)-0.0004, min(ys)-0.0004, max(xs)+0.0004, max(ys)+0.0004), line, props))
    polygons = [item for item in market.polygons if item[2]["DIMOS"] == ATHENS]

    @lru_cache(maxsize=40000)
    def lookup(lon, lat, day):
        def covers(box):
            return box[0] <= lon <= box[2] and box[1] <= lat <= box[3]

        def valid(props):
            ms = (day - date(1970, 1, 1)).days * 86400000
            return ((props["VALID_FROM"] is None or props["VALID_FROM"] <= ms)
                    and (props["VALID_TO"] is None or props["VALID_TO"] >= ms))

        matches = {p["ZONEREGISTRYID"]: p for box, rings, p in polygons
                   if covers(box) and valid(p) and rings_contain((lon, lat), rings)}
        if len(matches) != 1:
            return None
        p = next(iter(matches.values()))
        rate = p["CURRENTZONEVALUE"]
        if not rate or any(covers(box) and valid(lp) and lp["CURRENTZONEVALUE"] != rate
                           and near_line((lon,lat), line) for box, line, lp in lines):
            return None
        district = re.search(r"\(([1-7])ο ΔΗΜ", p.get("DIMOTIKI_KOINOTITA") or "")
        return rate, district[1] if district else None
    return lookup


def bucket(n):
    return "zero" if n == 0 else "one" if n == 1 else "multiple"


def audit(directory, market_file):
    index, releases = build_index(directory)
    lookup = zone_lookup(json.loads(market_file.read_text()))
    waterfall = Counter()
    outcomes = defaultdict(Counter)
    transitions = Counter()
    first_date = min(r["first"] for r in releases.values())
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        stamp = str(db.execute("SELECT scraped_at FROM atlas.snapshot WHERE singleton").fetchone()[0])
        with db.cursor(name="listing_features") as cursor:
            cursor.execute("""
                SELECT l.data->>'title', l.data->>'floor', l.data->>'area', l.data->>'geocode',
                       l.data->>'lon', l.data->>'lat',
                       coalesce(nullif(d.data->'search'->>'firstPublishDate',''),d.data->'detail'->>'firstPublishDate'),
                       coalesce(nullif(d.data->'detail'->>'year_of_construction',''),d.data->'search'->>'year_of_construction')
                FROM atlas.listings l LEFT JOIN atlas.listing_details d USING (id)
            """)
            for title, floor_label, area, geocode, lon, lat, published, built in cursor:
                waterfall["all_listings"] += 1
                if not (title or "").startswith("Apartment,"):
                    continue
                waterfall["apartments"] += 1
                if geocode != "exact" or not lon or not lat:
                    continue
                waterfall["exact_pin"] += 1
                try:
                    day = date.fromisoformat((published or "")[:10])
                except ValueError:
                    continue
                if day.isoformat() <= first_date or day.isoformat() > stamp[:10]:
                    continue
                waterfall["usable_publication_date"] += 1
                zone = lookup(float(lon), float(lat), day)
                if zone is None:
                    continue
                waterfall["one_athens_zone_rate"] += 1
                label = (floor_label or "").strip()
                floor_match = re.fullmatch(r"(\d+)\s*(?:st|nd|rd|th)", label)
                level = floor_match[1] if floor_match else {"G":"0", "-1":"-1"}.get(label)
                area = numeric(area)
                if level is None or area is None or area <= 0:
                    continue
                waterfall["usable_area_and_floor"] += 1
                rate, district = zone
                size = whole_sqm(area)
                year = numeric(built)
                has_year = year is not None and year == int(year) and 1850 <= year <= day.year
                waterfall["with_year" if has_year else "without_year"] += 1
                exact = tolerant = no_year = 0
                for contract, reg_district, sqm, reg_year in index.get((rate,int(level)), ()):
                    if contract >= day or (reg_district and district and reg_district != district):
                        continue
                    if abs(sqm-size) <= 2:
                        no_year += 1
                        if has_year and reg_year is not None and abs(reg_year-year) <= 2:
                            tolerant += 1
                            if sqm == size and reg_year == year:
                                exact += 1
                outcomes["drop_year_complete" if has_year else "drop_year_missing"][bucket(no_year)] += 1
                if has_year:
                    outcomes["exact"][bucket(exact)] += 1
                    outcomes["tolerant"][bucket(tolerant)] += 1
                    transitions[bucket(exact)+"_to_"+bucket(tolerant)] += 1
    for k in ("exact","tolerant","drop_year_complete"):
        assert sum(outcomes[k].values()) == waterfall["with_year"]
    assert sum(outcomes["drop_year_missing"].values()) == waterfall["without_year"]
    assert not any(transitions[k] for k in ("one_to_zero","multiple_to_one","multiple_to_zero"))
    return dict(version=1, listing_snapshot=stamp, workbooks=releases,
                zone_snapshot_sha256=hashlib.sha256(market_file.read_bytes()).hexdigest(),
                waterfall=waterfall, outcomes=outcomes, transitions=transitions)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mama",type=Path)
    parser.add_argument("market",type=Path)
    args = parser.parse_args()
    print(json.dumps(audit(args.mama,args.market),ensure_ascii=False,indent=2))
