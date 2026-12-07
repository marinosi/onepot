"""Interactive forward geocoding for the Attica listing map."""
import json
import os
import re
from functools import lru_cache
from urllib.parse import urlencode
from urllib.request import Request, urlopen


# Common non-reversible spellings of Attica places and street names.
ALIASES = {
    "athina": "Αθήνα", "athens": "Αθήνα", "athhna": "Αθήνα",
    "kolonaki": "Κολωνάκι", "ermou": "Ερμού", "syggrou": "Συγγρού",
    "syngrou": "Συγγρού", "siggrou": "Συγγρού", "kifisias": "Κηφισίας",
    "kifissias": "Κηφισίας", "kifisia": "Κηφισιά", "glyfada": "Γλυφάδα",
    "syntagma": "Σύνταγμα", "sintagma": "Σύνταγμα", "peiraias": "Πειραιάς",
    "piraeus": "Πειραιάς", "peiraios": "Πειραιώς", "pireos": "Πειραιώς",
    "dinokratous": "Δεινοκράτους", "vasilissis": "Βασιλίσσης",
    "sofia": "Σοφία", "sofias": "Σοφίας", "patision": "Πατησίων",
    "panepistimiou": "Πανεπιστημίου", "leoforos": "Λεωφόρος",
}
LETTERS = dict(zip("abcdefghijklmnopqrstuvwxyz", "αβκδεφγηιτκλμνοπκρστυβωξυζ"))
DIGRAPHS = {"th":"θ", "ch":"χ", "ps":"ψ", "ks":"ξ", "ou":"ου", "ei":"ει",
            "ai":"αι", "oi":"οι", "mp":"μπ", "nt":"ντ", "gk":"γκ", "ph":"φ"}
SPELLING = re.compile("|".join(DIGRAPHS) + "|[a-z]")


def greeklish(query):
    def word(match):
        token = match[0].lower()
        if token in ALIASES:
            return ALIASES[token]
        converted = SPELLING.sub(lambda m: DIGRAPHS.get(m[0]) or LETTERS[m[0]], token)
        return re.sub("σ$", "ς", converted)
    return re.sub("[a-zA-Z]+", word, query)


@lru_cache(maxsize=2048)
def lookup(query):
    params = urlencode(dict(q=query, lat=37.98, lon=23.73, bbox="22.8,37.4,24.25,38.55", limit=6))
    base = os.environ.get("ATLAS_PHOTON_URL", "https://photon.komoot.io/api/")
    request = Request(base + "?" + params, headers={"User-Agent": "AthensHomeAtlas/1.0"})
    with urlopen(request, timeout=6) as response:
        return json.load(response)["features"]


@lru_cache(maxsize=1024)
def find_places(query):
    variants = list(dict.fromkeys([greeklish(query), query]))
    features = []
    has_number = re.search(r"\b\d+[a-zΑ-Ωα-ω]?\b", query, re.I)
    for variant in variants:
        batch = lookup(variant)
        features.extend(batch)
        if batch and (not has_number or any(str(f["properties"].get("housenumber", "")).casefold()
                                            == has_number[0].casefold() for f in batch)):
            break
    if has_number:
        features.sort(key=lambda f: str(f["properties"].get("housenumber", "")).casefold()
                      != has_number[0].casefold())
    fallback = False
    if not features:
        street = re.sub(r"(?<!\w)\d{1,4}[a-zΑ-Ωα-ω]?(?:[-/]\d+)?(?!\w)", "", query).strip(" ,")
        if street and street != query:
            features = lookup(greeklish(street)) or lookup(street)
            fallback = True
    results = []
    for feature in features:
        props = feature["properties"]
        if props.get("countrycode", "").upper() != "GR":
            continue
        lon, lat = feature["geometry"]["coordinates"]
        number = props.get("housenumber")
        street = props.get("street") or props.get("name") or ""
        label = " ".join(filter(None, [street, number]))
        label = ", ".join(dict.fromkeys(filter(None, [label, props.get("district"), props.get("city")])))
        if not label or any(r["label"] == label for r in results):
            continue
        kind = "address" if number and not fallback else "street" if props.get("osm_key") == "highway" else "place"
        results.append(dict(label=label, lat=lat, lon=lon, kind=kind))
    return results
