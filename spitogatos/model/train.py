"""Fit and audit snapshot asking prices. Run from any directory with --help."""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd
import joblib
from text_adjustment import TextAdjustment, words
from catboost import CatBoostRegressor
from sklearn.model_selection import GroupKFold

from features import CATEGORIES, PATTERNS, duplicate_groups, eligible, features


def bucket(value):
    return int.from_bytes(hashlib.sha256(("atlas-ask-v1:"+str(value)).encode()).digest()[:8],"big") / 2**64


def stats(actual, predicted):
    ratio = np.abs(predicted/actual-1)
    return dict(n=len(actual), median_pct=round(float(np.median(ratio)*100),2),
                p90_pct=round(float(np.quantile(ratio,.9)*100),2), mae_eur=round(float(np.mean(abs(predicted-actual)))),
                within20_pct=round(float(np.mean(ratio<=.20)*100),2),
                bias_pct=round(float(np.median(predicted/actual-1)*100),2))


def model(depth, iterations):
    return CatBoostRegressor(loss_function="RMSE",iterations=iterations,depth=depth,learning_rate=.055,
                             random_seed=83,thread_count=4,verbose=False,allow_writing_files=False)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for key in ("feed","details","output","weights"):
        p.add_argument("--"+key,type=Path,required=True)
    args=p.parse_args()
    data=json.loads(args.feed.read_text())
    details={r["id"]:r for r in map(json.loads,args.details.open())}
    rows=[r for r in data["listings"] if eligible(r) and (r.get("price") or 0)>0]
    year=int(data["scraped_at"][:4])
    X=pd.DataFrame([features(r,details.get(r["id"],{}),year) for r in rows])
    descriptions=np.array([words(details.get(r["id"],{}).get("description") or r.get("description")) for r in rows],dtype=object)
    actual=np.array([r["price"] for r in rows],float)
    area=X.area.to_numpy()
    y=np.log(actual/area)
    groups=np.array(duplicate_groups(rows,details))
    keys=np.array([bucket(k) for k in groups])
    train=np.flatnonzero(keys<.55)
    tune=np.flatnonzero((keys>=.55)&(keys<.70))
    dev=np.flatnonzero(keys<.70)
    cal=np.flatnonzero((keys>=.70)&(keys<.85))
    test=np.flatnonzero(keys>=.85)
    assert not set(groups[dev]) & (set(groups[test])|set(groups[cal]))
    assert not set(groups[test]) & set(groups[cal])
    basic=["location","kind","geocode","area","beds","baths","floor","lat","lon"]
    def fit(ix, cols, depth, iterations, text=False):
        structured=model(depth,iterations).fit(X.iloc[ix][cols],y[ix],cat_features=[c for c in CATEGORIES if c in cols])
        correction=None
        if text:
            residual=y[ix]-structured.predict(X.iloc[ix][cols])
            correction=TextAdjustment().fit(descriptions[ix],residual)
        return structured,correction
    def prices(models,ix,cols):
        structured,correction=models
        result=structured.predict(X.iloc[ix][cols])
        if correction is not None:
            result+=correction.predict(descriptions[ix])
        return np.exp(result)*area[ix]
    def baseline(training, ix):
        sample=X.iloc[training][["location","kind"]].assign(unit=actual[training]/area[training])
        local=sample.groupby(["location","kind"]).unit.agg(["median","count"])
        fallback=sample.groupby("kind").unit.median()
        out=[]
        for i in ix:
            key=(X.location[i],X.kind[i])
            val=local.loc[key,"median"] if key in local.index and local.loc[key,"count"]>=5 else fallback.get(key[1],sample.unit.median())
            out.append(val*area[i])
        return np.array(out)
    trials=[]
    for name,cols,depth,iterations in [("structural",basic,6,700),("enriched",list(X),5,850),("enriched",list(X),7,1000),("enriched + description",list(X),7,1000)]:
        m=fit(train,cols,depth,iterations,text=name.endswith("description"))
        metrics=stats(actual[tune],prices(m,tune,cols))
        trials.append(dict(name=name,depth=depth,iterations=iterations,**metrics))
        print("validation",trials[-1],flush=True)
    best=min(trials,key=lambda v:v["median_pct"])
    cols=basic if best["name"]=="structural" else list(X)
    def chosen(ix):
        return fit(ix,cols,best["depth"],best["iterations"],best["name"].endswith("description"))
    final=chosen(dev)
    args.weights.parent.mkdir(parents=True,exist_ok=True)
    final[0].save_model(str(args.weights))
    joblib.dump(final[1],args.weights.with_suffix(".text.joblib"),compress=3)
    pred=np.empty(len(rows))
    for ix in (test,cal):
        pred[ix]=prices(final,ix,cols)
    for k,(tr,va) in enumerate(GroupKFold(5,shuffle=True,random_state=91).split(dev,groups=groups[dev])):
        m=chosen(dev[tr])
        pred[dev[va]]=prices(m,dev[va],cols)
        print("cross-fit",k+1,flush=True)
    # Calibration is independent of fitting and model selection. Use a
    # leave-group-out radius for each calibration observation's displayed score.
    err=np.abs(np.log(actual/pred))
    def radius(a): return float(np.sort(a)[min(len(a)-1,math.ceil(.8*(len(a)+1))-1)])
    q=radius(err[cal])
    # Differences in the amount of evidence warrant different uncertainty bands.
    strata=np.where(X.age.notna(),"age_known","age_missing")
    bands={s:radius(err[cal[strata[cal]==s]]) for s in set(strata) if sum(strata[cal]==s)>=100}
    radii=np.array([bands.get(s,q) for s in strata])
    for i in cal:
        same=cal[(groups[cal]!=groups[i]) & (strata[cal]==strata[i])]
        radii[i]=radius(err[same if len(same)>=100 else cal[groups[cal]!=groups[i]]])
    lower=pred*np.exp(-radii);upper=pred*np.exp(radii)
    covered=(actual>=lower)&(actual<=upper)
    def score(ix):
        return dict(**stats(actual[ix],pred[ix]),coverage_pct=round(float(np.mean(covered[ix])*100),2))
    # Separate geographic stress check: entire ~1 km cells absent from fitting.
    # Development data only; this diagnostic does not change model selection.
    spatial=X.apply(lambda r:(f"{math.floor(r.lat*100)}:{math.floor(r.lon*80)}"
                               if pd.notna(r.lat) and pd.notna(r.lon) else "unknown:"+r.location),axis=1)
    held=dev[np.array([bucket("cell"+spatial[i])<.2 for i in dev])]
    blocked=set(groups[held])
    rest=np.array([i for i in dev if groups[i] not in blocked])
    spatial_model=chosen(rest)
    segment={}
    for label,mask in {"age known":X.age.notna(),"age unknown":X.age.isna(),"exact pins":X.geocode=="exact",
                       "other pin precision":X.geocode!="exact","apartment":X.kind=="Apartment",
                       "studio":X.kind=="Studio","maisonette":X.kind=="Maisonette","loft":X.kind=="Loft",
                       "description available":X.has_description==1,"description missing":X.has_description==0}.items():
        ix=test[mask.to_numpy()[test]]
        if len(ix):segment[label]=score(ix)
    report=dict(target="advertised asking price",snapshot=data["scraped_at"],input_rows=len(data["listings"]),eligible=len(rows),
                groups=len(set(groups)),max_group=pd.Series(groups).value_counts().max().item(),dev=len(dev),calibration=len(cal),test=len(test),
                group_test=score(test),baseline=stats(actual[test],baseline(dev,test)),validation=trials,
                chosen=best,spatial_stress=stats(actual[held],prices(spatial_model,held,cols)),segments=segment,
                age_known=int(X.age.notna().sum()),description_known=int(X.has_description.sum()),radius=q,bands=bands,locations=sorted(set(X.location[dev])),
                top_features=sorted(zip(cols,final[0].feature_importances_.round(2).tolist()),key=lambda p:-p[1])[:12])
    scored={}
    for i,r in enumerate(rows):
        if X.kind[i]=="Loft":
            continue  # Too few reliable held-out examples for a published estimate.
        mentions=[k for k in PATTERNS if X.at[i,"mentions_"+k]==1]
        scored[r["id"]]=[round(pred[i]),round(lower[i]),round(upper[i]),None if pd.isna(X.age[i]) else int(year-X.age[i]),mentions]
    report["published"]=len(scored)
    export=dict(report=report,rows=scored)
    args.output.parent.mkdir(parents=True,exist_ok=True)
    tmp=args.output.with_suffix(".tmp")
    tmp.write_text(json.dumps(export,ensure_ascii=False,separators=(",",":"),allow_nan=False))
    tmp.replace(args.output)
    print(json.dumps(report,indent=2),flush=True)


if __name__=="__main__":
    main()
