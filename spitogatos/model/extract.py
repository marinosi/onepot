"""Export whitelisted modelling inputs from the Atlas collector, without modifying it."""
import json
import sqlite3
import sys
from pathlib import Path

FIELDS = ("year_of_construction renovationYear renovated requiresRenovation newDevelopment "
          "elevator bright airy balcony garage storage penthouse doubleGlass AC view "
          "heatingUnderFloor solar_heater facade corner garden pool furnished energyClass "
          "heatingController openParkingSpots closedParkingSpots").split()


def extract(path):
    source = Path(path).resolve()
    with sqlite3.connect((source / "full-ads.sqlite3").as_uri() + "?mode=ro", uri=True) as db:
        details = {str(i): json.loads(raw or "{}") for i, raw in db.execute(
            "SELECT id,property_json FROM ads WHERE status='saved'")}
    with (source / "search-listings.jsonl").open() as lines:
        for line in lines:
            record = json.loads(line)
            ident = str(record["id"])
            search = record["property"]
            detail = details.get(ident, {})
            fields = {k: detail.get(k) if detail.get(k) is not None else search.get(k) for k in FIELDS}
            yield dict(id=ident, fields=fields, description=detail.get("description") or search.get("description") or "",
                       image_ids=search.get("imageIds") or [],
                       address=detail.get("streetAddress") or "", detailed=bool(detail))


if __name__ == "__main__":
    for row in extract(sys.argv[1]):
        print(json.dumps(row, ensure_ascii=False))
