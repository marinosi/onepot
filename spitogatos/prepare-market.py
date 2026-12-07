"""Build an Atlas market snapshot from ValueMaps and locally supplied MAMA exports."""
import argparse
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zipfile import ZipFile

HOST = "https://maps.gsis.gr"
VIEWER = HOST + "/valuemaps/"
SERVICE = HOST + "/arcgis/rest/services/APAA_PUBLIC/PUBLIC_ZONES_APAA_2021_INFO/MapServer"
PROXY = HOST + "/valuemaps2/PHP/proxy.php?"
PLACES = {"ΑΘΗΝΑΙΩΝ": "Municipality of Athens", "ΓΛΥΦΑΔΑΣ": "Municipality of Glyfada"}
FIELDS = {
    "B": "Δήμος Καλλικράτη", "C": "Δημοτικό ή Κοινοτικό Διαμέρισμα",
    "E": "Κατηγορία Ακινήτου", "G": "Tιμή Ζώνης", "H": "Eπιφάνεια Κύριων Χώρων (σε τ.μ.)",
    "K": "Είδος Εμπράγματου δικαιώματος Κτίσματος", "L": "Ποσοστό Συνιδιοκτησίας Κτίσματος",
    "S": "Ημερομηνία Συμβολαίου", "T": "Τίμημα Δικαιώματος",
}
PROPERTY_TYPES = {
    "Κατοικία ή διαμέρισμα πλήν μονοκατοικίας": "apartment",
    "Μονοκατοικία": "detached",
}


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as output:
        temporary = Path(output.name)
        try:
            json.dump(data, output, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            output.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def query(layer, **parameters):
    url = PROXY + f"{SERVICE}/{layer}/query?" + urlencode(parameters)
    with urlopen(Request(url, headers={"Referer": VIEWER}), timeout=20) as response:
        data = json.load(response)
    if "error" in data:
        raise RuntimeError(data["error"])
    return data


def download_layer(layer, municipality):
    where = f"DIMOS = '{municipality}'"
    count = query(layer, f="json", where=where, returnCountOnly="true")["count"]
    features = []
    for offset in range(0, count, 10):
        data = query(
            layer, f="geojson", where=where, outSR=4326,
            outFields="OBJECTID,ZONEREGISTRYID,ZONENAME,CURRENTZONEVALUE,DIMOS,DIMOTIKI_KOINOTITA,VALID_FROM,VALID_TO",
            orderByFields="OBJECTID ASC", resultOffset=offset, resultRecordCount=10,
        )
        features.extend(data["features"])
        time.sleep(0.25)
    ids = {feature["properties"]["OBJECTID"] for feature in features}
    if not (len(features) == count == len(ids) and count):
        raise ValueError(f"Incomplete ValueMaps layer {layer} for {municipality}")
    return {"type": "FeatureCollection", "features": features}


def workbook_rows(path, fields=FIELDS):
    with ZipFile(path) as book:
        strings = [
            "".join(text.text or "" for text in node.iterfind(".//{*}t"))
            for node in ElementTree.fromstring(book.read("xl/sharedStrings.xml"))
        ]
        with book.open("xl/worksheets/sheet1.xml") as sheet:
            for _, element in ElementTree.iterparse(sheet, events=("end",)):
                if element.tag.endswith("}row"):
                    row = {}
                    for cell in element:
                        col = re.match(r"[A-Z]+", cell.attrib["r"])[0]
                        if col in fields:
                            val = cell.findtext("{*}v")
                            row[col] = strings[int(val)] if val and cell.get("t") == "s" else val
                    yield row
                    element.clear()


def load_sales(path, year):
    rows = workbook_rows(path)
    if (header := next(rows)) != FIELDS:
        raise ValueError(f"Unexpected MAMA columns in {path}: {header}")
    for row in rows:
        municipality = row.get("B")
        kind = PROPERTY_TYPES.get(row.get("E"))
        if municipality not in PLACES or kind is None or row.get("K") != "Πλήρης Κυριότητα":
            continue
        try:
            share = float(row.get("L") or 0)
            area = float(row.get("H") or 0)
            price = float(row.get("T") or 0)
            zone = int(float(row.get("G") or 0))
            contract = date(1899, 12, 30) + timedelta(days=int(float(row["S"])))
        except (ValueError, TypeError, OverflowError, KeyError):
            continue
        if share == 100 and area > 0 and price > 0 and contract.year == year:
            yield municipality, row.get("C"), kind, zone, area, price, contract.isoformat()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mama", type=Path)
    parser.add_argument("valuemaps", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    snapshot = {"places": PLACES, "sales": [], "zones": [], "workbooks": []}
    for year in (2023, 2024, 2025, 2026):
        name = f"mhtrwo-ax-met-ak-{year}.xlsx"
        book = args.mama / name
        digest = hashlib.sha256(book.read_bytes()).hexdigest()
        sales = list(load_sales(book, year))
        if not sales:
            raise ValueError(f"No eligible MAMA sales in {book}")
        snapshot["sales"].extend(sales)
        snapshot["workbooks"].append({"name": name, "sha256": digest, "rows": len(sales)})
    for municipality, label in PLACES.items():
        for layer in (0, 1):
            data = download_layer(layer, municipality)
            name = f"{label.split()[-1].lower()}-{layer}.geojson"
            write_json(args.valuemaps / name, data)
            snapshot["zones"].extend(data["features"])
    write_json(args.output, snapshot)
    print(f"Built snapshot with {len(snapshot['sales'])} sale rows and {len(snapshot['zones'])} zone features")


if __name__ == "__main__":
    main()
