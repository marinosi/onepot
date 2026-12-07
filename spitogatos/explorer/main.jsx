import React,{useState,useMemo,useRef,useEffect} from "react";
import {createRoot} from "react-dom/client";
import {PanePicker,usePaneSettings} from "./pane-picker";
import {PaneDivider,PaneGrip,paneWeights} from "./panes";
import {PriceAnalysis} from "./price-analysis";
import {AtlasMap} from "./map";
import {filterPolygon} from "./map-selection";
import {Chat} from "./chat";

import {ListingWindow} from "./listing-window";

function ListingCard({r,active,focus,open}){
  const [failed,fail]=useState(false),photos=r.images||[];
  const photo=photos.length&&!failed?<img className="card-image" loading="lazy" alt="" src={photos[0]} onError={()=>fail(true)}/>:<div className="card-image no-image">Photo unavailable</div>;
  return <article className={"card"+(active?" active":"")} onClick={e=>{if(!e.target.closest("button,a"))open(r);}}><button className="card-cover" aria-label={"Open "+(r.title||"listing")} onClick={()=>open(r)}>{photo}</button>
    <div className="card-content"><div className="card-price">{priceText(r)}</div><button className="card-title" onClick={()=>open(r)}>{r.title||"Home for sale"}</button><p className="card-location">{r.location}</p>{r.streetAddress&&<p>{r.streetAddress}</p>}<p className="card-facts">{facts(r)}</p>
    <div className="card-actions"><button disabled={!Number.isFinite(r.lat)||!Number.isFinite(r.lon)} onClick={()=>focus(r)}>Show on map</button></div>{r.geocode!=="exact"&&<span className="map-label">{precision[r.geocode]}</span>}</div></article>;
}
function withinRanges(rows,ranges,except){
  const filters=Object.entries(ranges).filter(([metric])=>metric!==except);
  if(!filters.length)return rows;
  return rows.filter(row=>filters.every(([metric,[low,high]])=>{
    const value=metric==="price"?row.price:row.area>0?row.price/row.area:NaN;
    return Number.isFinite(value)&&value>=low&&value<=high;
  }));
}
function Explorer(){
  const [panes,setPane]=usePaneSettings();
  const [layout,setLayout]=useState(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem("atlas-pane-order"));
      if(Array.isArray(saved)&&saved.length===3&&["Listings","Map","Analysis"].every(k=>saved.includes(k)))return saved;
    }catch{}
    return matchMedia("(max-width:690px)").matches?["Map","Listings","Analysis"]:["Listings","Map","Analysis"];
  });
  useEffect(()=>{try{localStorage.setItem("atlas-pane-order",JSON.stringify(layout));}catch{}},[layout]);
  function placePane(name,target,after){
    if(name===target)return;
    setLayout(old=>{const next=old.filter(k=>k!==name);next.splice(next.indexOf(target)+Number(after),0,name);return next;});
  }
  function tileAnalysis(side){
    setLayout(old=>{
      const others=old.filter(name=>name!=="Analysis");
      return side==="left"?["Analysis",...others]:[...others,"Analysis"];
    });
  }
  const [analysisFloating,setAnalysisFloating]=useState(false);
  const shown=layout.filter(k=>panes[k] && !(k==="Analysis" && analysisFloating));
  const tracks=shown.map(k=>`minmax(0,var(--${k}-width,${paneWeights[k]}fr))`).join(" 9px ");
  const [tagSlot,setTagSlot]=useState(null);
  const [theme,setTheme]=useState(()=>document.documentElement.dataset.theme==="light"?"light":"dark");
  useEffect(()=>{document.documentElement.dataset.theme=theme;},[theme]);
  function toggleTheme(){const t=theme==="light"?"dark":"light";setTheme(t);try{localStorage.setItem("atlas-theme",t);}catch{}}
  const [data,setData]=useState([]),[chatRows,chatSet]=useState(null),[stamp,date]=useState(""),[load,setLoad]=useState("Loading listings…");
  const [sort,order]=useState("source"),[page,paginate]=useState(0);
  const [bounds,setBounds]=useState(null),[scoped,scope]=useState(false),[active,pick]=useState(null);
  const [inspected,setInspected]=useState(null);
  const [listing,openListing]=useState(null);
  function showListing(r){pick(r.id);openListing(r);}
  const map=useRef(null),results=useRef(null);
  useEffect(()=>{
    const c=new AbortController();let full=false;
    async function fetchRows(url,preview){
      const resp=await fetch(url,{signal:c.signal});if(!resp.ok)throw Error();const d=await resp.json();
      if(c.signal.aborted || preview&&full)return;if(!preview)full=true;
      setData(d.listings);date(d.scraped_at);setLoad(preview?"Preview":"");
    }
    fetchRows("/api/terminal/first-page",true).catch(()=>{});
    fetchRows("/listings.json",false).catch(()=>{if(!c.signal.aborted)setLoad("Full snapshot unavailable");});
    return ()=>c.abort();
  },[]);
  const lookup=useMemo(()=>new Map(data.map(r=>[r.id,r])),[data]);
  const rows=useMemo(()=>chatRows?chatRows.map(r=>lookup.get(r.id)||r):data,[chatRows,lookup,data]);
  const [polygon,setPolygon]=useState(null);
  function changeArea(shape){setPolygon(shape);paginate(0);}
  const [ranges,setRanges]=useState({});
  function changeRange(metric,range){
    setRanges(previous=>{
      const next={...previous};
      if(range)next[metric]=range;else delete next[metric];
      return next;
    });
    paginate(0);
  }
  const geographic=useMemo(()=>filterPolygon(rows,polygon),[rows,polygon]);
  const mapped=useMemo(()=>withinRanges(geographic,ranges),[geographic,ranges]);
  const area=scoped?bounds:null;
  const sample=useMemo(()=>area?geographic.filter(r=>Number.isFinite(r.lat)&&Number.isFinite(r.lon)&&area.contains([r.lat,r.lon])):geographic,[area,geographic]);
  const visible=useMemo(()=>{
    let v=withinRanges(sample,ranges);
    if(sort!=="source")v=[...v].sort((a,b)=>sort==="area"?(b.area||0)-(a.area||0):sort==="low"?(a.price||Infinity)-(b.price||Infinity):(b.price||0)-(a.price||0));return v;
  },[sample,ranges,sort]);
  function fit(rows){const b=L.latLngBounds([]);for(const r of rows)if(Number.isFinite(r.lat)&&Number.isFinite(r.lon))b.extend([r.lat,r.lon]);if(b.isValid())map.current?.fitBounds(b,{padding:[30,30],maxZoom:15});}
  function applyChat(list){chatSet(list);paginate(0);const v=withinRanges(filterPolygon(list??data,polygon),ranges);if(!scoped&&!polygon)fit(v);return area?v.filter(r=>Number.isFinite(r.lat)&&Number.isFinite(r.lon)&&area.contains([r.lat,r.lon])):v;}
  const pages=Math.max(1,Math.ceil(visible.length/24)),index=Math.min(page,pages-1);
  return <main className="workspace explorer" style={{gridTemplateColumns:tracks,"--list-order":layout.indexOf("Listings")*2,"--map-order":layout.indexOf("Map")*2,"--analysis-order":layout.indexOf("Analysis")*2}} data-listings={panes.Listings} data-map={panes.Map} data-chat={panes.Chat}>
    <PanePicker layout={layout} placePane={placePane} panes={panes} change={(name,on)=>{setPane(name,on);if(name==="Map"&&!on)scope(false);}}/>
    <section data-pane="Listings" className="results" ref={results} aria-label="Listing results"><div className="atlas-id"><span className="atlas-logo">Λ</span><strong>Athens Home Atlas</strong><button className="brand-theme" aria-label={"Switch to "+(theme==="dark"?"light":"dark")+" theme"} onClick={toggleTheme}>{theme==="dark"?"☀ Light":"☾ Dark"}</button><a href="/terminal.html">Notebook ↗</a></div>
    <PaneGrip name="Listings" placePane={placePane}/><h1>Homes for sale</h1><div className="results-meta"><span role="status">{number.format(visible.length)} homes{scoped?" in view":""}{load&&!chatRows?" · "+load:""}</span><select aria-label="Sort listings" value={sort} onChange={e=>{order(e.target.value);paginate(0);}}>{[["source","Default order"],["low","Lowest price"],["high","Highest price"],["area","Largest first"]].map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></div>
    <div ref={setTagSlot} className="result-tags" role="group" aria-label="Active listing filters"/>

    <div className="cards">{visible.slice(index*24,index*24+24).map(r=><ListingCard key={r.id} r={r} open={showListing} active={r.id===active} focus={r=>{setPane("Map",true);pick(r.id);map.current.setView([r.lat,r.lon],18);map.current.getContainer().scrollIntoView({block:"nearest"});L.popup().setLatLng([r.lat,r.lon]).setContent(makeButton("View listing",()=>showListing(r))).openOn(map.current);}}/>)}{!visible.length&&!load&&<p>No homes match these filters.</p>}</div>
    {pages>1&&<nav className="pager" aria-label="Results pages">{[-1,0,1].map(d=>d?<button key={d} disabled={index+d<0||index+d>=pages} onClick={()=>{paginate(index+d);results.current.scrollTo(0,0);results.current.scrollIntoView({block:"start"});}}>{d<0?"Previous":"Next"}</button>:<span key={d}>{index+1} / {number.format(pages)}</span>)}</nav>}
    {stamp&&<small className="feed-date">Snapshot · {new Date(stamp).toLocaleDateString("en-GB")}</small>}</section>
    {panes.Analysis&&<PriceAnalysis onInspect={setInspected} onOpen={showListing} onFloating={setAnalysisFloating} onTile={tileAnalysis} rows={sample} ranges={ranges} withinRanges={withinRanges} onRange={changeRange} onClose={()=>setPane("Analysis",false)}/>}
    {shown.slice(1).map((after,i)=><PaneDivider key={shown[i]+after} before={shown[i]} after={after} order={layout.indexOf(shown[i])*2+1}/>)}
    <section data-pane="Map" className="map-panel" aria-label="Listing map"><PaneGrip name="Map" placePane={placePane}/><AtlasMap inspected={panes.Map?inspected:null} rows={mapped} polygon={polygon} onDraw={changeArea} mapRef={map} onBounds={setBounds} onPick={showListing}/><div className="map-scope"><label><input type="checkbox" checked={scoped} onChange={e=>{scope(e.target.checked);paginate(0);}}/> Search within map</label><button onClick={()=>fit(mapped)}>Fit results</button></div>
    <div className="legend"><span>Shift + drag to draw</span><span><i/>Listing location</span><span><i className="approx"/>Approximate location</span><span><i className="estimate"/>Area estimate</span></div></section>
    {!panes.Chat&&<button type="button" className="chat-launch" onClick={()=>{setPane("Chat",true);requestAnimationFrame(()=>document.querySelector("#ac-form textarea")?.focus());}}>Open chat</button>}
    <Chat ranges={ranges} onRange={changeRange} polygon={polygon} clearArea={()=>changeArea(null)} tagSlot={tagSlot} apply={applyChat} visible={visible} theme={theme} toggleTheme={toggleTheme}/>
    {listing&&<ListingWindow listing={listing} theme={theme} onClose={()=>openListing(null)}/>}
  </main>;
}
createRoot(document.getElementById("atlas-root")).render(<Explorer/>);
