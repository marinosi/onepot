"""Summarize declared sales around a saved listing without identifying any transaction."""
from collections import defaultdict
from datetime import date, timedelta, timezone, datetime
import functools
import json
import math
import os
from pathlib import Path
from statistics import median
import unicodedata

MIN_SALES = 5
APARTMENT_SUBTYPE = 1


def normalize_name(name):
    return "".join(c for c in unicodedata.normalize("NFD", (name or "").upper())
                   if not unicodedata.combining(c)).strip()


def rings_contain(point, rings):
    lon, lat = point

    def contains(ring):
        inside = False
        for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
            if (y1 > lat) != (y2 > lat) and lon < x1 + (x2 - x1) * (lat - y1) / (y2 - y1):
                inside = not inside
        return inside

    return contains(rings[0]) and not any(contains(ring) for ring in rings[1:])


def near_line(point, line):
    lon, lat = point
    lon_scale = 111_320 * math.cos(math.radians(lat))
    local = [((x - lon) * lon_scale, (y - lat) * 111_320) for x, y in line]
    for (x1, y1), (x2, y2) in zip(local, local[1:]):
        dx, dy = x2 - x1, y2 - y1
        length = dx * dx + dy * dy
        fraction = max(0, min(1, -(x1 * dx + y1 * dy) / length)) if length else 0
        if math.hypot(x1 + fraction * dx, y1 + fraction * dy) <= 25:
            return True
    return False


def positive_number(value):
    return isinstance(value, (float, int)) and math.isfinite(value) and value > 0


class Market:
    def __init__(self, snapshot):
        self.places = snapshot["places"]
        self.polygons = []
        self.lines = defaultdict(list)
        self.sales = defaultdict(list)
        self.latest_date = date.fromisoformat(max(row[-1] for row in snapshot["sales"]))
        for municipality, district, kind, zone, area, price, contract in snapshot["sales"]:
            self.sales[(municipality, kind)].append((normalize_name(district), zone, area, price, contract))
        for feature in snapshot["zones"]:
            props = feature["properties"]
            geometry = feature["geometry"]
            coords = geometry["coordinates"]
            kind = geometry["type"]
            if kind in ("LineString", "MultiLineString"):
                lines = [coords] if kind == "LineString" else coords
                self.lines[props["DIMOS"]].extend((line, props) for line in lines)
            elif kind in ("Polygon", "MultiPolygon"):
                polygons = [coords] if kind == "Polygon" else coords
                for rings in polygons:
                    xs, ys = zip(*rings[0])
                    self.polygons.append(((min(xs), min(ys), max(xs), max(ys)), rings, props))

    def for_listing(self, saved):
        listing = saved["listing"]
        lon, lat = listing.get("lon"), listing.get("lat")
        if not all(positive_number(value) for value in (lon, lat)) or listing.get("geocode") in ("area", "neighbourhood"):
            return {"status": "location_missing"}
        matches = {}
        today = datetime.now(timezone.utc).timestamp() * 1000
        for (west, south, east, north), rings, props in self.polygons:
            if west <= lon <= east and south <= lat <= north and rings_contain((lon, lat), rings):
                if props["VALID_FROM"] is not None and props["VALID_FROM"] > today:
                    continue
                if props["VALID_TO"] is not None and props["VALID_TO"] < today:
                    continue
                matches[(props["DIMOS"], props["ZONEREGISTRYID"])] = props
        municipalities = {key[0] for key in matches}
        if not municipalities:
            return {"status": "outside_coverage"}
        if len(municipalities) != 1:
            return {"status": "location_uncertain"}
        municipality = next(iter(municipalities))
        result = {"status": "available", "municipality": self.places[municipality], "zone": None}
        props = next(iter(matches.values()))
        if listing.get("geocode") != "exact":
            result["zone_status"] = "approximate"
        elif len(matches) != 1 or any(
            line_props["CURRENTZONEVALUE"] != props["CURRENTZONEVALUE"] and near_line((lon, lat), line)
            for line, line_props in self.lines[municipality]
        ):
            result["zone_status"] = "ambiguous"
        elif positive_number(props["CURRENTZONEVALUE"]):
            result["zone"] = {"name": props["ZONENAME"], "price_per_m2": props["CURRENTZONEVALUE"]}
        else:
            result["zone_status"] = "unavailable"

        property_fields = saved.get("search", {}) | saved.get("detail", {})
        subtype = property_fields.get("subtype")
        if subtype not in (APARTMENT_SUBTYPE, str(APARTMENT_SUBTYPE)):
            return result | {"comps_status": "unsupported_property"}
        area = listing.get("area")
        if not positive_number(area):
            return result | {"comps_status": "area_missing"}
        result["comparables"] = self.comparables(municipality, props, result["zone"], area, listing.get("price"))
        return result

    def comparables(self, municipality, props, zone, area, asking):
        cutoff = (self.latest_date - timedelta(days=730)).isoformat()
        eligible = [sale for sale in self.sales[(municipality, "apartment")]
                    if area * 0.75 <= sale[2] <= area * 1.25 and sale[4] >= cutoff]
        zone_price = zone["price_per_m2"] if zone else None
        district = normalize_name(props.get("DIMOTIKI_KOINOTITA"))
        rate_sales = [sale for sale in eligible if sale[1] == zone_price]
        district_sales = [sale for sale in rate_sales if district and sale[0] == district]
        for scope, cohort in (("district_zone_price", district_sales), ("municipality_zone_price", rate_sales),
                              ("municipality", eligible)):
            if len(cohort) < MIN_SALES:
                continue
            prices = sorted(price / floor_area for _, _, floor_area, price, _ in cohort)
            middle = median(prices)
            return {
                "scope": scope, "count": len(cohort), "median_per_m2": round(middle),
                "asking_per_m2": round(asking / area) if positive_number(asking) else None,
                "asking_difference_pct": round((asking / area / middle - 1) * 100, 1) if positive_number(asking) else None,
                "first_contract": min(sale[4] for sale in cohort), "last_contract": max(sale[4] for sale in cohort),
            }
        return None


@functools.cache
def load_market():
    path = Path(os.environ.get("ATLAS_MARKET_DATA", "/data/market.json"))
    if path.is_file():
        with path.open() as file:
            return Market(json.load(file))
    return None
