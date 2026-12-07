"""Estimate asking prices for a new home or retrieve excluded-group scores by ID."""
import argparse
import json
import math
import sys
from pathlib import Path

import joblib
import pandas as pd
from catboost import CatBoostRegressor

from features import eligible, features
from text_adjustment import words

ROOT = Path(__file__).resolve().parent


def assess(value, low, high, ask=None):
    result = {"estimated_ask_eur":round(value), "range_eur":[round(low), round(high)]}
    if ask is not None:
        ask=float(ask)
        if not math.isfinite(ask) or ask <= 0:
            raise ValueError("The asking price must be a positive finite number")
        result.update(ask_gap_pct=round(100*(float(ask)/value-1),1),
                      ask_position="below range" if ask < low else "above range" if ask > high else "within range")
    return result


def predict(record, package):
    report = package["report"]
    if record.get("id"):
        ident = str(record["id"])
        if ident not in package["rows"]:
            raise ValueError("No published score for that listing in this snapshot")
        value,lo,hi,year,signals = package["rows"][ident]
        return dict(**assess(value,lo,hi,record.get("price")), construction_year=year,
                    description_mentions=signals, method="excluded-group listing estimate")
    row = dict(record)
    row.setdefault("title",row.get("kind",""))
    if row["title"].split(",")[0]=="Loft":
        raise ValueError("Insufficient validation accuracy for lofts")
    if not eligible(row):
        raise ValueError("Expected an apartment, studio or maisonette, a location and 15–400 m²")
    if row["location"] not in report["locations"]:
        raise ValueError("Location is outside the fitted Athens neighbourhoods")
    if row.get("geocode") in ("exact","approximate"):
        if not all(isinstance(row.get(k),(int,float)) and math.isfinite(row[k]) for k in ("lat","lon")):
            raise ValueError("A mapped property requires latitude and longitude")
    else:
        row["geocode"]="neighbourhood"
    year=int(report["snapshot"][:4])
    attrs=features(row,record,year)
    model=CatBoostRegressor()
    model.load_model(str(ROOT/"ask-model.cbm"))
    frame=pd.DataFrame([attrs])[model.feature_names_]
    log_unit=model.predict(frame)[0]
    correction=joblib.load(ROOT/"ask-model.text.joblib")
    if correction is not None:
        log_unit+=correction.predict([words(row.get("description"))])[0]
    value=math.exp(log_unit)*float(row["area"])
    key="age_missing" if math.isnan(attrs["age"]) else "age_known"
    radius=report["bands"].get(key,report["radius"])
    return dict(**assess(value,value*math.exp(-radius),value*math.exp(radius),row.get("price")),
                construction_year=None if math.isnan(attrs["age"]) else int(year-attrs["age"]),
                description_mentions=[k.removeprefix("mentions_") for k,v in attrs.items() if k.startswith("mentions_") and v==1],
                method="new-property model estimate")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("property",nargs="?",type=Path,help="JSON property file (default: standard input)")
    args=parser.parse_args()
    package=json.loads((ROOT.parent/"backend"/"ask-model.json").read_text())
    try:
        record=json.loads(args.property.read_text()) if args.property else json.load(sys.stdin)
        print(json.dumps(predict(record,package),ensure_ascii=False,indent=2))
    except (ValueError,KeyError,TypeError) as error:
        parser.exit(2,f"Unable to estimate property: {error}\n")
