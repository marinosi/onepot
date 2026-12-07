"""Snapshot-scoped peer index for transparent, price-independent matching."""
from collections import defaultdict
import math
import re
from threading import Lock

_lock = Lock()
_snapshot = None
_index = {}
TOP_WORDS = re.compile(r"\b(?:top[- ]floor (?:apartment|flat)|(?:apartment|flat) on the (?:top|last) floor|διαμέρισμα τελευταίου ορόφου)\b", re.I)
WEIGHTS = {
    "Balanced": (35, 20, 20, 10, 10, 5),
    "Size & layout": (50, 10, 25, 10, 3, 2),
    "Floor profile": (25, 35, 10, 5, 15, 10),
}


def floor_level(value):
    if value in {"G", "UG", "LG"}:
        return {"G": 0, "UG": 0.5, "LG": -0.5}[value]
    match = re.fullmatch(r"(-?\d+)(?: (?:st|nd|rd|th))?", value or "")
    return int(match[1]) if match else None


def catalogue(connection, stamp):
    global _snapshot, _index
    with _lock:
        if _snapshot == stamp:
            return _index
        groups = defaultdict(dict)
        rows = connection.execute("""
            SELECT l.id, split_part(l.data->>'title', ',', 1), l.data->>'location',
                   (l.data->>'area')::float8, (l.data->>'price')::float8, l.data->>'floor',
                   (l.data->>'beds')::int, (l.data->>'baths')::int,
                   d.data->'detail'->>'penthouse', left(d.data->>'description', 2500)
            FROM atlas.combined_listings l LEFT JOIN atlas.combined_details d USING (id)
            WHERE (l.data->>'area')::float8 > 0 AND (l.data->>'price')::float8 > 0
        """).fetchall()
        for ident, kind, place, area, price, floor, beds, baths, pent, description in rows:
            groups[kind][ident] = dict(id=ident, location=place, area=area, price=price,
                floor=floor, level=floor_level(floor), beds=beds, baths=baths,
                penthouse={"0": False, "1": True}.get(pent),
                top=True if TOP_WORDS.search(description or "") else None)
        _index, _snapshot = groups, stamp
        return groups


def similarity(connection, listing, stamp):
    group = catalogue(connection, stamp).get(listing.get("title", "").split(",")[0], {})
    target = group.get(listing["id"])
    if not target:
        return {}
    pools = {name: [] for name in WEIGHTS}
    for peer in group.values():
        ratio = min(target["area"], peer["area"]) / max(target["area"], peer["area"])
        if peer["id"] == target["id"] or ratio < 0.75:
            continue
        # Scores taper with distance. Missing candidate values earn no points.
        terms = [max(0, 1-abs(math.log(ratio))/abs(math.log(.65)))]
        for key, distance in (("level",4),("beds",3),("baths",2),("penthouse",1),("top",1)):
            a, b = target[key], peer[key]
            terms.append(None if a is None else 0 if b is None else max(0,1-abs(a-b)/distance))
        for name, weights in WEIGHTS.items():
            possible = sum(w for w,t in zip(weights,terms) if t is not None)
            score = sum(w*t for w,t in zip(weights,terms) if t is not None)/possible
            local = peer["location"] == target["location"]
            pools[name].append((-score, not local, -ratio, peer["id"]))
    output = {}
    for name, pool in pools.items():
        ranked = sorted(pool)
        def matches(rows):
            return [dict(group[ident], score=round(-score*100)) for score,_,_,ident in rows[:30]]
        output[name] = {"atlas": matches(ranked), "local": matches([r for r in ranked if not r[1]])}
    return output
