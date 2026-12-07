"""Price-independent features and conservative duplicate groups for Athens sale ads."""
import hashlib
import html
import math
import re
import unicodedata

CATEGORIES = ["location", "kind", "geocode", "furnished", "energyClass", "heatingController"]
SUPPORTED = {"Apartment", "Studio", "Loft", "Maisonette"}
STRUCTURED = ("elevator bright airy balcony garage storage penthouse doubleGlass AC view heatingUnderFloor "
              "solar_heater facade corner garden pool renovated requiresRenovation newDevelopment").split()

# Mentions are advertisement claims. Unmentioned features are unknown.
PATTERNS = {
    "metro nearby": r"(?:near(?:by)?|close to|next to|walking distance (?:from|to)|steps from|κοντα|διπλα).{0,28}(?:metro|subway|μετρο)|(?:\d+\s*(?:m\b|met(?:er|re)s?|minutes?|mins?|λεπτα|μετρα)).{0,22}(?:metro|subway|μετρο)",
    "bright": r"\b(?:bright|sunlit|light.filled|sun.drenched|φωτειν\w*)\b",
    "airy": r"\b(?:airy|cross.ventilat\w*|διαμπερ\w*)\b",
    "renovated": r"\b(?:renovated|refurbished|remodelled|ανακαινισμεν\w*)\b",
    "needs renovation": r"(?:needs?|requires?|in need of|χρηζει|χρειαζεται).{0,20}(?:renovati\w*|refurbish\w*|ανακαιν\w*)|\bunrenovated\b",
    "new construction": r"new(?:ly)?[ -](?:built|build|construction)|under construction|νεοδμητ\w*|υπο κατασκευη",
    "penthouse": r"\b(?:penthouse|ρετιρε)\b",
    "parking": r"\b(?:parking|garage|παρκινγκ|σταθμευσ\w*|γκαραζ)\b",
    "balcony": r"\b(?:balcon\w*|verand\w*|βεραντ\w*|μπαλκον\w*)\b",
    "terrace": r"\b(?:terrace|roof garden|ταρατσα)\b",
    "view": r"(?:panoramic|unobstructed|sea|acropolis|open|city) views?|θεα (?:θαλασσα|ακροπολη)",
    "lift": r"\b(?:elevator|lift|ασανσερ|ανελκυστηρ\w*)\b",
    "storage": r"\b(?:storage|storeroom|αποθηκ\w*)\b",
    "double glazing": r"double[ -]glaz\w*|double.glass|διπλα τζαμια",
    "air conditioning": r"air.condition\w*|κλιματισ\w*",
    "autonomous heating": r"(?:autonomous|independent|individual) heating|αυτονομη θερμανση",
    "heat pump": r"heat pump|αντλια θερμοτητας",
    "luxury": r"\b(?:luxur\w*|πολυτελ\w*)\b",
    "furnished": r"\b(?:furnished|επιπλωμεν\w*)\b",
    "garden": r"private garden|ιδιωτικ\w* κηπο\w*",
    "basement": r"\b(?:basement apartment|semi.basement|ημιυπογει\w*)\b",
    "neoclassical": r"neoclassic\w*|νεοκλασ\w*",
    "unfinished": r"unfinished|ημιτελ\w*",
    "interior facing": r"interior.facing|internal apartment|εσωτερικο διαμερισμα",
}
PATTERNS = {k: re.compile(p) for k, p in PATTERNS.items()}
BUILT = re.compile(r"(?:\bbuilt|construct(?:ed|ion year)|year (?:of construction|built)|κατασκευ(?:αστηκε|ης))\s*[:,-]?\s*(?:(?:in|το|του)\s*)?((?:18|19|20)\d{2})\b")
RENOVATED = re.compile(r"(?:renovated|renovation year|ανακαινισ(?:τηκε|ης))\s*[:,-]?\s*(?:(?:in|το|του)\s*)?((?:19|20)\d{2})\b")
NEGATION = re.compile(r"\b(?:without|χωρις|no|not)\s+(?:(?:a|an|any|private|ιδιωτικο)\s+)?$")


def clean(value):
    text = html.unescape(re.sub(r"<[^>]*>", " ", str(value or ""))).lower()
    return " ".join("".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c)).split())


def numeric(value):
    try:
        n = float(value)
        return n if math.isfinite(n) else float("nan")
    except (ValueError, TypeError):
        return float("nan")


def year_value(value, text, pattern, year):
    n = numeric(value)
    if 1850 <= n <= year + 2:
        return int(n)
    match = pattern.search(text)
    if match and 1850 <= int(match[1]) <= year + 2:
        return int(match[1])
    return float("nan")


def features(r, details, year):
    fields = details.get("fields", {})
    text = clean(details.get("description") or r.get("description"))
    floor_text = str(r.get("floor") or "").strip() if r.get("floor") != 0 else "0"
    floor = {"G": 0, "UG": 0.5, "LG": -0.5}.get(floor_text, numeric(floor_text.partition(" ")[0]))
    built = year_value(fields.get("year_of_construction"), text, BUILT, year)
    renovated = year_value(fields.get("renovationYear"), text, RENOVATED, year)
    f = dict(location=r.get("location") or "unknown", kind=r["title"].split(",")[0], geocode=r.get("geocode") or "unknown",
             area=numeric(r.get("area")), floor=floor, beds=numeric(r.get("beds")), baths=numeric(r.get("baths")),
             age=year-built, since_renovation=year-renovated, has_description=int(bool(text)))
    for axis in ("lat","lon"):
        f[axis] = numeric(r.get(axis)) if f["geocode"] in ("exact","approximate") else float("nan")
    for key in CATEGORIES[3:]:
        f[key] = str(fields[key]) if fields.get(key) is not None else "unknown"
    for key in STRUCTURED:
        f["field_"+key] = numeric(fields.get(key))
    for key, pattern in PATTERNS.items():
        f["mentions_"+key] = int(any(not NEGATION.search(text[max(0,m.start()-25):m.start()]) for m in pattern.finditer(text))) if text else float("nan")
    return f


def eligible(r):
    return r["title"].split(",")[0] in SUPPORTED and 15 <= numeric(r.get("area")) <= 400 and bool(r.get("location"))


def duplicate_groups(rows, details):
    # Connect ads sharing an image, long identical copy, or a near-identical unit
    # signature. Approximate addresses and agency office coordinates are unreliable.
    parent = {r["id"]:r["id"] for r in rows}
    def root(i):
        while i != parent[i]:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    seen = {}
    for r in rows:
        ident = r["id"]
        d = details.get(ident, {})
        text = clean(d.get("description") or r.get("description"))
        keys = [("image",i) for i in d.get("image_ids",[]) if i]
        if len(text) >= 100:
            keys.append(("copy",hashlib.sha256(text.encode()).hexdigest()))
        # Intentionally broad: same neighbourhood, rounded size, floor and beds.
        keys.append(("layout", r["location"], r["title"].split(",")[0], round(r["area"]), r["floor"],r["beds"]))
        address = clean(d.get("address") or r.get("streetAddress"))
        if address and re.search(r"\d",address):
            keys.append(("address",r["location"],address,r["floor"],round(r["area"])))
        if r.get("geocode")=="exact" and r.get("lat") and r.get("lon"):
            keys.append(("point",round(r["lat"],4),round(r["lon"],4),r["floor"],round(r["area"])))
        for key in keys:
            other = seen.setdefault(key,ident)
            a,b = root(ident),root(other)
            parent[max(a,b)] = min(a,b)
    return [root(r["id"]) for r in rows]
