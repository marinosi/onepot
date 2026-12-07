"""Build 2026 snapshot benchmarks: python build-benchmarks.py listings.json 2026.xlsx districts.geojson output.json."""
import json
import re
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np
from openpyxl import load_workbook

NAMES = dict(Kipseli="ΚΥΨΕΛΗΣ", Ampelokipoi="ΑΜΠΕΛΟΚΗΠΩΝ", Pagkrati="ΠΑΓΚΡΑΤΙΟΥ",
             Kolonaki="ΚΟΛΩΝΑΚΙΟΥ", Exarcheia="ΕΞΑΡΧΕΙΩΝ", Metaxourgeio="ΜΕΤΑΞΟΥΡΓΕΙΟΥ",
             Kolonos="ΚΟΛΩΝΟΥ", Sepolia="ΣΕΠΟΛΙΩΝ", Votanikos="ΒΟΤΑΝΙΚΟΥ", Goudi="ΓΟΥΔΙΟΥ",
             Kerameikos="ΚΕΡΑΜΕΙΚΟΥ", Lykavittos="ΛΥΚΑΒΗΤΤΟΥ", **{"Neos Kosmos":"ΝΕΟΥ ΚΟΣΜΟΥ"})
MINIMUM = 10


def area_band(area):
    for low, high in [(0, 40), (40, 60), (60, 90), (90, 120), (120, 160), (160, 220), (220, 350)]:
        if low <= area < high:
            return low, high
    return None


def inside_ring(x, y, ring):
    inside = np.zeros(len(x), dtype=bool)
    for (ax, ay), (bx, by) in zip(ring, ring[1:]):
        if ay != by:
            inside ^= ((ay > y) != (by > y)) & (x < (bx-ax)*(y-ay)/(by-ay)+ax)
    return inside


def districts(listings, features):
    x, y = [np.array([r.get(key) or np.nan for r in listings]) for key in ('lon','lat')]
    result = {}
    for feature in features:
        for shell, *holes in feature['geometry']['coordinates']:
            mask = inside_ring(x, y, shell)
            for hole in holes:
                mask &= ~inside_ring(x, y, hole)
            for i in np.flatnonzero(mask):
                if listings[i].get('geocode') == 'exact':
                    result[listings[i]['id']] = 'Athens district ' + str(feature['properties']['no'])
    return result


def build(feed, workbook, shapes):
    listings = feed['listings']
    district = districts(listings, shapes['features'])
    ads, transfers = defaultdict(dict), defaultdict(dict)
    eligible = []
    for r in listings:
        floor = str(r.get('floor', ''))
        match = re.fullmatch(r'(\d+) (?:st|nd|rd|th)', floor)
        level = match[1] if match else {'G':'0','-1':'Υ'}.get(floor)
        area, price = r.get('area'), r.get('price')
        if not (str(r.get('title','')).startswith('Apartment,') and level and area and price and area > 0 and price > 0):
            continue
        band = area_band(area)
        if not band:
            continue
        loc = r['location']
        scopes = [loc, district.get(r['id']), 'Athens Center snapshot']
        for scope in filter(None, scopes):
            ads[scope,band,level][r['id']] = price/area
        eligible.append((r,scopes,band,level))
    rows = load_workbook(workbook, read_only=True, data_only=True).active.values
    next(rows)
    reverse = {v:k for k,v in NAMES.items()}
    for i,row in enumerate(rows):
        _,muni,place,_,category,_,_,area,_,_,right,share,special,floor,*rest = row
        when, price = rest[-2:]
        if (muni != 'ΑΘΗΝΑΙΩΝ' or category != 'Κατοικία ή διαμέρισμα πλήν μονοκατοικίας'
                or right != 'Πλήρης Κυριότητα' or share != 100 or special or not when
                or not date(2026,1,1) <= when.date() < date(2026,11,1)
                or not isinstance(area,(int,float)) or area <= 0 or not isinstance(price,(int,float)) or price <= 0):
            continue
        label = str(place).removeprefix('ΑΘΗΝΑΙΩΝ - ')
        match = re.fullmatch(r'([1-7]) ΔΙΑΜΕΡΙΣΜΑ',label)
        local = 'Athens district '+match[1] if match else reverse.get(label)
        for scope in filter(None,[local,'Athens municipality']):
            transfers[scope,area_band(area),str(floor)][i] = price/area

    def summary(groups, scopes, band, level, omit=None):
        for scope in filter(None,scopes):
            values = groups.get((scope,band,level),{})
            if len(values)-(omit in values) >= MINIMUM:
                sample = [v for k,v in values.items() if k != omit]
                return [scope,len(sample),*np.rint(np.percentile(sample,[25,50,75])).astype(int).tolist()]
        return None

    output = {}
    for r,scopes,band,level in eligible:
        name = scopes[0].split(' (')[0]
        places = [name if name in NAMES else None, scopes[1], 'Athens municipality']
        output[r['id']] = dict(band=band, asks=summary(ads,scopes,band,level,r['id']),
                               transfers=summary(transfers,places,band,level))
    return {'snapshot':feed['scraped_at'],'rows':output}


if __name__ == '__main__':
    feed, workbook, shapes, output = map(Path,sys.argv[1:])
    data = build(json.loads(feed.read_text()),workbook,json.loads(shapes.read_text()))
    output.write_text(json.dumps(data,separators=(',',':')))
