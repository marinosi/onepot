"use strict";

const storageKey = "athens-atlas.property-desk.v1";
const deskMap = L.map("desk-map", {preferCanvas: true, boxZoom: false, tapHold: false}).setView([37.98, 23.74], 14);
addStreetMap(deskMap);
new ResizeObserver(()=>deskMap.invalidateSize({pan:false})).observe(byId("desk-map"));
const layer = L.layerGroup().addTo(deskMap);
const unitAsk = r => r.price > 0 && r.area > 0 ? r.price / r.area : null;
const propertyType = r => (r.title || "").split(",")[0].trim();
const money = n => Number.isFinite(n) ? euro.format(n) : "—";
const date = value => new Date(value).toLocaleDateString("en-GB", {day:"numeric", month:"short", year:"numeric", timeZone:"Europe/London"});
let briefId=null;
let listingPreview=null;
let fullAtlas = false;
let valuation;
const defaultMarket = {area:"",kind:"",min:0,max:null};
const pageSize=40, pinLimit=1200;
let feed, benchmark, market=defaultMarket, selected, highlight, limit=pageSize;
let byListing=new Map(), matches=[], mapRows=[], aiSelection=null, feedComplete=false;
let view = "research";
let state = {markets:{}, deals:{}};

function readState() {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return {markets:{}, deals:{}};
  const data = JSON.parse(raw);
  if (!data?.markets || !data?.deals) throw Error("Invalid saved desk");
  return data;
}
function updateState(change) {
  try {
    const next = readState();
    change(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
    state = next;
    return true;
  } catch {
    byId("status").textContent = "Browser storage is unavailable or full. Your change could not be saved.";
    return false;
  }
}
function contains(f, r) {
  return (!f.area || r.location === f.area) && (!f.kind || propertyType(r) === f.kind) &&
    (f.beds == null || r.beds === f.beds) && (!f.polygon || insideArea(r,f.polygon)) &&
    (!f.min || r.area >= f.min) && (f.max == null || (r.area > 0 && r.area <= f.max));
}
function controls() {
  byId("short-count").textContent = Object.keys(state.deals).length;
}
function applyMarket(f, target, fit=true) {
  if(fit)endDrawing();
  market=f;
  displayBoundary();
  const source=aiSelection
    ? aiSelection.rows.map(row=>({...byListing.get(row.id), ...row}))
    : feed?.listings || [];
  areaRows=source.filter(row=>contains(f,row));
  if(reference && !areaRows.some(row=>row.id===reference.id))reference=null;
  rebuildCohort(target,fit);
  controls();
}
function setAISelection(rows,tags=[],truncated=false,tagIds=[]) {
  aiSelection=rows ? {rows,tags,truncated,tagIds} : null;
  reference=null;
  byId("top-only").checked=false;
  factsById.clear();
  const {polygon}=market;
  applyMarket(polygon ? {...defaultMarket,polygon} : defaultMarket);
}
function resetMarket(){
  reference=null;
  byId("top-only").checked=false;
  document.dispatchEvent(new Event("desk-clear-search"));
  reference=null;
  byId("top-only").checked=false;
  applyMarket(defaultMarket);
}
function drawPins(){
  const bounds=deskMap.getBounds().pad(.12);
  const visible=mapRows.filter(row=>bounds.contains([row.lat,row.lon]));
  const step=Math.max(1,Math.ceil(visible.length/pinLimit));
  layer.clearLayers();
  for(let i=0;i<visible.length;i+=step){
    const row=visible[i];
    const pin=L.circleMarker([row.lat,row.lon],{radius:5,weight:1,color:"#f8fcf7",fillColor:row.geocode==="exact"?"#186e53":"#a65926",fillOpacity:.88})
      .addTo(layer).bindTooltip(()=>el("span","",priceText(row)+" · "+(precision[row.geocode] || "Location unknown")));
    pin.on("click",()=>{
      briefId=row.id;
      choose(row);
      byId("brief").scrollIntoView({block:"nearest"});
    });
  }
  byId("map-density").textContent=step>1?"Zoom in to see more pins.":"";
}
deskMap.on("moveend",drawPins);
function showMatches(rows,target,fit=false){
  matches=rows.slice();
  if(listingPreview && !matches.some(r=>r.id===listingPreview.id))closeListingPreview(false);
  if(!listingPreview)limit=pageSize;
  mapRows=matches.filter(row=>Number.isFinite(row.lat) && Number.isFinite(row.lon));
  if(fit && market.polygon)deskMap.fitBounds(market.polygon,{padding:[12,12],maxZoom:18,animate:false});
  else if(fit && mapRows.length){
    const bounds=L.latLngBounds();
    for(const row of mapRows)bounds.extend([row.lat,row.lon]);
    deskMap.fitBounds(bounds,{padding:[22,22],maxZoom:16,animate:false});
  }
  drawPins();
  const tags=[];
  function addTag(label,remove){
    const button=el("button","filter-chip",label);
    button.type="button";
    button.setAttribute("aria-label","Remove "+label);
    const cross=el("i","","×");
    cross.setAttribute("aria-hidden","true");
    button.append(cross);
    button.onclick=remove;
    tags.push(button);
  }
  function removeQueryTag(id){
    document.dispatchEvent(new CustomEvent("remove-query-tag",{detail:id}));
  }
  aiSelection?.tags.forEach((label,i)=>addTag(label,()=>removeQueryTag(aiSelection.tagIds[i])));
  function marketTag(key,label){
    addTag(label,()=>applyMarket({...market,[key]:defaultMarket[key]}));
  }
  if(market.area)marketTag("area",market.area);
  if(market.kind)marketTag("kind",market.kind);
  if(market.beds!=null)marketTag("beds",market.beds+" bedrooms");
  if(market.min)marketTag("min","Size ≥ "+market.min+" m²");
  if(market.max!=null)marketTag("max","Size ≤ "+market.max+" m²");
  if(market.polygon)addTag("Drawn area",()=>byId("clear-area").click());
  if(reference)addTag("Comparable to #"+reference.id,()=>byId("ref-clear").click());
  if(byId("top-only").checked)addTag("Advertised top floor or penthouse",()=>{
    byId("top-only").checked=false;rebuildCohort(selected?.id);
  });
  if(rangeRanks)addTag("Price percentiles "+byId("p-low").value+"–"+byId("p-high").value,()=>selectRange(null));
  byId("clear-sample").hidden=!aiSelection && !tags.length;
  if(!tags.length)tags.push(el("span","","Full market"));
  byId("sample-tags").replaceChildren(...tags);
  byId("count").textContent=number.format(matches.length)+(matches.length===1?" listing":" listings")+
    (aiSelection?.truncated?" in limited sample":!feedComplete && !aiSelection?" · preview":"");
  orderRows();
  choose(matches.find(row=>row.id===(target ?? briefId)));
  controls();
}
function orderRows() {
  const mode=byId("sort").value;
  if(mode==="source" && aiSelection) {
    const order=new Map(aiSelection.rows.map((row,index)=>[row.id,index]));
    matches.sort((a,b)=>order.get(a.id)-order.get(b.id));
  }else if(mode==="source") matches.sort((a,b)=>(sourceOrder.get(a.id) ?? Infinity)-(sourceOrder.get(b.id) ?? Infinity));
  else {
    const value = mode==="gap" ? r=>askGap(r) ?? Infinity : mode==="price" ? r=>r.price>0?r.price:Infinity : r=>unitAsk(r)??Infinity;
    matches.sort((a,b)=>value(a)-value(b));
  }
}
function openListingPreview(r){
  if(listingPreview)return;
  listingPreview={id:r.id,scrollTop:document.querySelector("main").scrollTop};
  const frame=el("iframe");
  frame.title="Listing preview · "+r.title+" · "+r.id;
  frame.src=listingHref(r.id);
  byId("preview-content").replaceChildren(frame);
  byId("listing-results").hidden=true;
  byId("listing-preview").hidden=false;
  byId("preview-back").focus({preventScroll:true});
  byId("listing-preview").scrollIntoView({block:"start"});
}
function closeListingPreview(restore=true){
  if(!listingPreview)return;
  const {id,scrollTop}=listingPreview;
  listingPreview=null;
  byId("listing-preview").hidden=true;
  byId("listing-results").hidden=false;
  byId("preview-content").replaceChildren();
  if(restore){
    document.querySelector("main").scrollTop=scrollTop;
    byId("rows").querySelector('[data-id="'+CSS.escape(String(id))+'"] button')?.focus({preventScroll:true});
  }
}
byId("preview-back").onclick=()=>closeListingPreview();
function renderRows() {
  for(const heading of document.querySelectorAll("[data-ai-column]"))heading.hidden=!aiSelection;
  byId("default-sort").textContent=aiSelection?"Query order":"Snapshot order";
  byId("score-heading").hidden=!reference;
  byId("rows").replaceChildren(...matches.slice(0,limit).map(r=>{
    const row=el("tr",r.id===selected?.id?"selected":"");
    row.dataset.id=r.id;
    row.onclick=event=>{if(!event.target.closest("button"))openListingPreview(r);};
    const name=el("td");
    name.append(makeButton(r.title+" · "+r.id,()=>openListingPreview(r)));
    row.append(name,...[r.area>0?r.area+" m²":"—",r.floor || "—",priceText(r),money(unitAsk(r)),percentage(askGap(r))].map(v=>el("td","",v)));
    if(aiSelection)row.append(
      el("td","",r.location || "—"),
      el("td","",r.building_age==null?"—":r.building_age+" years"),
      el("td","",r.advertised_penthouse?"Advertised":"—")
    );
    if(reference)row.append(el("td","",scores.has(r.id)?scores.get(r.id).toFixed(1)+"/100":"—"));
    return row;
  }));
  byId("more").hidden = matches.length<=limit;
}
function choose(r,focus=false) {
  selected=r;
  if(briefId!==r?.id)briefId=null;
  if(highlight){highlight.remove();highlight=null;}
  if(Number.isFinite(r?.lat) && Number.isFinite(r?.lon)){
    const point=[r.lat,r.lon];
    highlight=L.circleMarker(point,{radius:10,weight:3,color:"#58350f",fill:false,interactive:false}).addTo(deskMap);
    if(focus)deskMap.panTo(point);
  }
  renderBrief();renderRows();
}
function benchmarkCohort(title,c,period) {
  const part=el("div","cohort");
  part.append(el("strong","",c?money(c[3])+"/m²":"—"),el("b","",title));
  part.append(el("p","muted",c?c[0]+" · "+c[1]+" records · "+period:"Insufficient comparable records"));
  if(c) part.append(el("p","muted","Middle half "+money(c[2])+"–"+money(c[4])+"/m²"));
  return part;
}
function percentage(n) {
  return Number.isFinite(n)?(n>0?"+":"")+n.toFixed(1)+"%":"—";
}
function askGap(r) {
  const score=valuation?.rows[r.id];
  return score && r.price>0 ? 100*(r.price/score[0]-1):null;
}
function modelBrief(r) {
  const section=el("section","valuation"),score=valuation?.rows[r.id];
  section.append(el("small","","Modelled asking price"+(valuation?" · "+date(valuation.report.snapshot):"")));
  if(!score){
    section.append(el("p","muted",valuation?(propertyType(r)==="Loft"?"Estimate withheld for lofts. The 13 test lofts had 49.8% median error.":"No published estimate matches this listing in the model snapshot."):"Model scores unavailable for this snapshot."));
    return section;
  }
  const [estimate,lower,upper,built,mentions]=score;
  section.append(el("h3","estimate",money(estimate)),el("p","",Math.abs(askGap(r)).toFixed(1)+"% "+(askGap(r)>=0?"above":"below")+" the model estimate"),
    el("p","band","80% target range · "+money(lower)+"–"+money(upper)),
    el("p","muted",r.price<lower?"Ask is below the estimated range.":r.price>upper?"Ask is above the estimated range.":"Ask falls within the estimated range."));
  const details=el("details");
  details.append(el("summary","","Property evidence"),el("p","muted","Construction year · "+(built ?? "Unknown")),
    el("p","muted","Description mentions · "+(mentions.join(", ") || "None recognised")),
    el("p","muted","Estimate from other listings. Asking gap = (seller’s ask ÷ model estimate − 1) × 100."));
  section.append(details);
  return section;
}
function renderAudit() {
  const box=byId("audit");
  if(!valuation){box.replaceChildren(el("p","","No model report matches the current listing snapshot."));return;}
  const r=valuation.report,m=r.group_test;
  const intro=el("section","group");
  intro.append(el("h2","","How close were estimates to advertised prices?"),
    el("p","",number.format(m.n)+" held-out listings · "+date(r.snapshot)+" snapshot"),
    el("p","",m.median_pct+"% median absolute percentage error, compared with "+r.baseline.median_pct+"% using local median asking €/m²."),
    el("p","",m.within20_pct+"% of estimates landed within 20% of the ask. One in ten missed by at least "+m.p90_pct+"%."),
    el("p","muted","The 80% target range contained "+m.coverage_pct+"% of held-out asks. These ranges use separate calibration data and account for whether construction age is known."));
  const seg=el("section","group");
  seg.append(el("h2","","Performance by evidence available"));
  const table=el("table"),head=el("tr"),body=el("tbody");
  for(const title of ["Test segment","Listings","Median error","Within 20%"])head.append(el("th","",title));
  table.createTHead().append(head);
  for(const [label,x] of Object.entries(r.segments)){
    const row=el("tr");for(const v of [label,number.format(x.n),x.median_pct+"%",x.within20_pct+"%"])row.append(el("td","",v));
    body.append(row);
  }
  table.append(body);const scroll=el("div","scroll");scroll.append(table);seg.append(scroll);
  const scope=el("section","group");
  scope.append(el("h2","","Training and coverage"),el("p","",number.format(r.eligible)+" priced listings across "+number.format(r.groups)+" likely-property groups. Apartments, studios, lofts and maisonettes from 15 to 400 m²."),
    el("p","",number.format(r.published)+" listing estimates published. Loft estimates are withheld because validation was weak."),
    el("p","",number.format(r.age_known)+" listings had a usable construction year. "+number.format(r.description_known)+" had description text."),
    el("p","", "A separate test withholding entire map cells had "+r.spatial_stress.median_pct+"% median error on "+number.format(r.spatial_stress.n)+" listings."),
    el("p","muted","Likely duplicates stay in one split. Every displayed estimate excludes the listing’s group from its model fit. The snapshot tests asking prices in covered areas. Closing prices and future markets need separate validation."));
  box.replaceChildren(intro,seg,scope);
}
function renderBrief() {
  const panel=byId("brief"),r=selected;
  panel.replaceChildren();
  panel.hidden=briefId===null || r?.id!==briefId;
  if(panel.hidden)return;
  const handle=el("div","briefhead"), saved=Boolean(state.deals[r.id]);
  handle.append(el("small","","Listing brief"),makeButton(saved?"Open shortlist":"+ Shortlist",()=>{
    if(saved){showView("shortlist");return;}
    if(updateState(s=>{s.deals[r.id] ??= {title:r.title,location:r.location,area:r.area,ask:r.price,offer:r.price || null,works:0,fees:0,rent:null,target:null};})){
      controls();renderBrief();
    }
  }));
  handle.append(makeButton("Close",()=>{briefId=null;renderBrief();byId("desk-map").focus({preventScroll:true});}));
  panel.append(handle,el("h2","",r.title),el("p","muted",r.location+" · "+(precision[r.geocode] || "Location unknown")),
    el("div","ask",priceText(r)),el("p","meta",money(unitAsk(r))+"/m² · Floor "+(r.floor || "unknown")+" · #"+r.id));
  panel.append(modelBrief(r));
  const b=benchmark?.rows[r.id];
  if(b)panel.append(el("small","","Same floor · "+b.band[0]+" to under "+b.band[1]+" m²"),
    benchmarkCohort("Median ask",b.asks,date(benchmark.snapshot)),benchmarkCohort("Median declared",b.transfers,"Jan–Oct 2026"));
  else panel.append(el("p","cohort muted","No matching benchmark for this listing and snapshot."));
  if(fullAtlas || aiSelection)panel.append(listingLink(r,"Open full Atlas listing"));
  if(r.description) {const details=el("details");details.append(el("summary","","Listing description"),el("p","muted",r.description));panel.append(details);}
}
function openRecord(id) {
  const r=byListing.get(id);
  if(!r)return;
  document.dispatchEvent(new Event("desk-clear-search"));
  showView("research");
  applyMarket({area:r.location,kind:propertyType(r),min:0,max:null},id);
}
function renderDeals() {
  const box=byId("deals");box.replaceChildren();box.className="dealgrid";
  if(!Object.keys(state.deals).length)box.append(el("p","","Shortlist a listing from its brief to compare offers, costs and gross rental yields."));
  for(const [id,d] of Object.entries(state.deals)){
    const r=byListing.get(id),group=el("section","group"),fields=el("div","assumptions");
    const summary=el("p"),alert=el("p","muted");
    const draft={...d};
    function calculate(){
      const cost=draft.offer>0?draft.offer+(draft.works || 0)+(draft.fees || 0):null;
      const area=r?.area || d.area;
      summary.textContent="All-in "+money(cost)+" · "+money(cost && area>0?cost/area:null)+"/m² · Gross yield "+
        (cost && draft.rent>0?(1200*draft.rent/cost).toFixed(2)+"%":"—");
      alert.textContent=draft.target>0 && r?.price>0?(r.price<=draft.target?"Target reached":"Above target")+" · Current ask "+money(r.price):"";
    }
    group.append(el("small","",d.location),el("h2","",d.title),el("p","muted",(r?priceText(r):"Absent from current snapshot")+" · #"+id));
    for(const [key,title] of [["offer","Offer (€)"],["works","Renovation (€)"],["fees","Acquisition costs (€)"],["rent","Monthly rent (€)"],["target","Target ask (€)"]]){
      const label=el("label","",title),input=el("input");
      input.type="number";input.min="0";input.step="any";input.value=draft[key]??"";
      input.oninput=()=>{if(!input.checkValidity()){input.reportValidity();return;}draft[key]=input.value===""?null:input.valueAsNumber;calculate();};
      input.onchange=()=>{if(input.checkValidity())updateState(s=>{if(s.deals[id])s.deals[id][key]=draft[key];});};
      label.append(input);fields.append(label);
    }
    group.append(fields,summary,alert);
    if(r)group.append(makeButton("Inspect listing",()=>openRecord(id)));
    group.append(makeButton("Remove",()=>{if(updateState(s=>delete s.deals[id])){renderDeals();controls();renderBrief();}}));
    calculate();box.append(group);
  }
}
function showView(name) {
  view=name;
  document.querySelectorAll("[data-view]").forEach(b=>{const active=b.dataset.view===name; b.setAttribute("aria-pressed",active);byId(b.dataset.view).hidden=!active;});
  if(name==="research")deskMap.invalidateSize();
  if(name==="shortlist")renderDeals();
}
let boundary, cdfValues=[];
let sourceOrder=new Map(), areaRows=[], cohort=[], ranked=[], reference=null, previewPin=null;
let plotPoint=null, band=null, chartX=null, rangeRanks=null;
function turn(a,b,p){
  return (b[1]-a[1])*(p[0]-a[0])-(b[0]-a[0])*(p[1]-a[1]);
}
function onEdge(a,b,p){
  return Math.abs(turn(a,b,p))<1e-12 && [0,1].every(k=>p[k]>=Math.min(a[k],b[k])-1e-12 && p[k]<=Math.max(a[k],b[k])+1e-12);
}
function insideArea(r,polygon){
  if(!Number.isFinite(r.lat)||!Number.isFinite(r.lon))return false;
  const p=[r.lat,r.lon];
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[i],b=polygon[j];
    if(onEdge(a,b,p))return true;
    if((a[0]>r.lat)!==(b[0]>r.lat) && r.lon<(b[1]-a[1])*(r.lat-a[0])/(b[0]-a[0])+a[1])inside=!inside;
  }
  return inside;
}
const mapSurface=deskMap.getContainer();
const drawSurface=document.createElementNS("http://www.w3.org/2000/svg","svg");
drawSurface.classList.add("freehand-surface");
drawSurface.setAttribute("aria-hidden","true");
const trace=document.createElementNS(drawSurface.namespaceURI,"polyline");
drawSurface.append(trace);
let stroke=null, pointer=null, heldTouch=null;

function displayBoundary(){
  boundary?.remove();
  boundary=market.polygon?L.polygon(market.polygon,{interactive:false,color:"#95601a",weight:3,fillOpacity:.09}).addTo(deskMap):null;
  byId("clear-area").hidden=!market.polygon;
}
function cancelHold(){
  if(!heldTouch)return;
  clearTimeout(heldTouch.timer);
  heldTouch=null;
}
function endDrawing(){
  cancelHold();
  if(!stroke)return;
  const active=pointer;
  pointer=null;
  stroke=null;
  if(mapSurface.hasPointerCapture(active))mapSurface.releasePointerCapture(active);
  deskMap.dragging.enable();
  mapSurface.classList.remove("is-drawing");
  drawSurface.remove();
  trace.removeAttribute("points");
  byId("draw-status").textContent="";
}
function addSample(event){
  const p=deskMap.mouseEventToContainerPoint(event);
  const size=deskMap.getSize();
  p.x=Math.max(0,Math.min(size.x,p.x));
  p.y=Math.max(0,Math.min(size.y,p.y));
  if(stroke.length && stroke.at(-1).distanceTo(p)<2)return;
  stroke.push(p);
  const vertex=drawSurface.createSVGPoint();
  vertex.x=p.x;
  vertex.y=p.y;
  trace.points.appendItem(vertex);
}
function startDrawing(event){
  const active=event.pointerId;
  if(event.pointerType==="touch" && !heldTouch)return;
  cancelHold();
  try{
    mapSurface.setPointerCapture(active);
  }catch{
    return;
  }
  deskMap.stop();
  deskMap.dragging.disable();
  stroke=[];
  pointer=active;
  mapSurface.append(drawSurface);
  mapSurface.classList.add("is-drawing");
  byId("draw-status").textContent="Trace an outline, then release to select.";
  addSample(event);
}
mapSurface.addEventListener("pointerdown",e=>{
  if(!feed && !aiSelection)return;
  if(!e.isPrimary){
    if(stroke)endDrawing();
    else cancelHold();
    return;
  }
  if(e.button!==0 || e.target.closest(".leaflet-control"))return;
  if(e.shiftKey){
    e.preventDefault();
    e.stopPropagation();
    startDrawing(e);
  }else if(e.pointerType==="touch"){
    cancelHold();
    heldTouch={event:e,timer:setTimeout(()=>startDrawing(e),420)};
  }
},true);
mapSurface.addEventListener("pointermove",e=>{
  const start=heldTouch?.event;
  if(start && e.pointerId===start.pointerId && Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>6)cancelHold();
  if(e.pointerId!==pointer)return;
  e.preventDefault();
  e.stopPropagation();
  for(const sample of e.getCoalescedEvents?.() || [])addSample(sample);
  addSample(e);
},true);
mapSurface.addEventListener("pointerup",e=>{
  if(e.pointerId===heldTouch?.event.pointerId)cancelHold();
  if(e.pointerId!==pointer)return;
  e.preventDefault();
  e.stopPropagation();
  addSample(e);
  const points=L.LineUtil.simplify(stroke,1.5);
  const first=points[0];
  const twiceArea=Math.abs(points.reduce((sum,a,i)=>{
    const b=points[(i+1)%points.length];
    return sum+(a.x-first.x)*(b.y-first.y)-(a.y-first.y)*(b.x-first.x);
  },0));
  endDrawing();
  // Ignore the click some browsers emit after a captured pointerup.
  const ignoreClick=event=>event.stopImmediatePropagation();
  mapSurface.addEventListener("click",ignoreClick,{capture:true,once:true});
  setTimeout(()=>mapSurface.removeEventListener("click",ignoreClick,true),0);
  if(points.length<3 || twiceArea<48){
    byId("draw-status").textContent="Trace a wider outline and release.";
    return;
  }
  const polygon=points.map(point=>{
    const ll=deskMap.containerPointToLatLng(point);
    return [ll.lat,ll.lng];
  });
  applyMarket({...market,polygon});
},true);
function cancelPointer(e){
  if(e.pointerId===pointer)endDrawing();
  else if(e.pointerId===heldTouch?.event.pointerId)cancelHold();
}
mapSurface.addEventListener("pointercancel",cancelPointer,true);
mapSurface.addEventListener("lostpointercapture",e=>{if(e.target===mapSurface)cancelPointer(e);});
mapSurface.addEventListener("contextmenu",e=>{if(stroke || heldTouch)e.preventDefault();});
byId("clear-area").onclick=()=>{
  if(aiSelection?.tagIds?.length){
    document.dispatchEvent(new CustomEvent("remove-query-tag",{detail:-2}));
    return;
  }
  const {polygon,...scope}=market;
  applyMarket(Object.keys(scope).every(key=>scope[key]===defaultMarket[key]) ? defaultMarket : scope);
};
document.addEventListener("keydown",e=>{if(e.key==="Escape")endDrawing();});
window.addEventListener("blur",endDrawing);

let extraFacts={}, factsById=new Map(), scores=new Map();
function evidence(r){
  const cached=factsById.get(r.id);
  if(cached)return cached;
  const [year,penthouse,top]=extraFacts[r.id] || [];
  const text=r.description || "";
  const stated=text.match(/(?:\bbuilt|constructed|κατασκευής)\s*(?:in|το|του)?\s*[:,-]?\s*((?:18|19|20)\d{2})\b/i);
  const snapshotYear=feed ? Number(feed.scraped_at.slice(0,4)) : new Date().getFullYear();
  const built=[r.built_year,Number(year),valuation?.rows[r.id]?.[3],Number(stated?.[1])].find(y=>y>=1850 && y<=snapshotYear+2);
  const match=String(r.floor ?? "").match(/^(-?\d+)(?:\s*(?:st|nd|rd|th))?$/i);
  const floor=match?Number(match[1]):({G:0,UG:0.5,LG:-0.5})[r.floor];
  const result={size:r.area>0?r.area:null,age:built,floor,top:!!(r.advertised_penthouse||penthouse||top||/\bpenthouse\b|ρετιρέ|top[- ]floor (?:apartment|flat)|on the (?:top|last) floor|διαμέρισμα τελευταίου ορόφου/i.test(text))};
  factsById.set(r.id,result);
  return result;
}
const dimensions=["size","floor","age"];
for(const key of dimensions){
  const field=byId("w-"+key);
  for(const w of [0,1,2,3])field.add(new Option(w===0?"Off":String(w),String(w)));
  field.value=key==="size"?"1":"0";
  field.onchange=()=>rebuildCohort(selected?.id);
}
function rebuildCohort(target,fit=false){
  const ref=reference && evidence(reference);
  const weights=dimensions.map(k=>Number(byId("w-"+k).value));
  const sum=weights.reduce((a,b)=>a+b,0);
  const missing=ref && dimensions.filter((k,i)=>weights[i] && !Number.isFinite(ref[k]));
  const minScore=Math.max(0,Math.min(100,Number(byId("min-score").value)||0));
  scores.clear();
  let unknown=0;
  const topOnly=byId("top-only").checked;
  cohort=!ref && !topOnly ? areaRows : areaRows.filter(r=>{
    const attrs=evidence(r);
    if(topOnly && !attrs.top)return false;
    if(!ref)return true;
    if(r.id===reference.id || propertyType(r)!==propertyType(reference) || !sum || missing.length)return false;
    let score=0;
    for(let i=0;i<dimensions.length;i++){
      if(!weights[i])continue;
      const k=dimensions[i];
      if(!Number.isFinite(attrs[k])){unknown++;return false;}
      const distance=k==="size"?Math.abs(Math.log(attrs.size/ref.size))/-Math.log(.65):Math.abs(attrs[k]-ref[k])/(k==="floor"?4:30);
      score+=weights[i]*Math.max(0,1-distance);
    }
    const pct=100*score/sum;
    if(pct<minScore)return false;
    scores.set(r.id,pct);
    return true;
  });
  byId("weights").disabled=!ref;
  byId("ref-clear").hidden=!ref;
  byId("ref-info").textContent=ref?"Reference #"+reference.id+" · "+reference.title+" · floor "+(reference.floor||"unknown")+" · built "+(ref.age||"unknown"):"Select a listing on the map or in the table to use as your reference.";
  byId("peer-summary").textContent=ref && !sum?"Enable at least one weight.":missing?.length?"Reference lacks "+missing.join(", ")+". Turn off that weight or choose another home.":number.format(cohort.length)+" of "+number.format(areaRows.length)+" area listings match."+(ref?" "+number.format(unknown)+" lack required evidence.":"");
  if(ref)byId("ref-use").textContent="Use selected listing instead";
  else byId("ref-use").textContent="Compare with selected listing";
  rangeRanks=null;
  updateDistribution();
  selectRange(null,target,fit);
}
byId("ref-use").onclick=()=>{if(selected){reference=selected;rebuildCohort();}};
byId("ref-clear").onclick=()=>{const id=reference?.id;reference=null;rebuildCohort(id);};
byId("min-score").onchange=()=>{if(byId("min-score").reportValidity())rebuildCohort(selected?.id);};
byId("top-only").onchange=()=>rebuildCohort(selected?.id);

function clearProbe(){
  previewPin?.remove();previewPin=null;
  byId("probe-info").textContent="";
}
function probe(i){
  const o=ranked[i];
  if(!o || !plotPoint)return;
  const {row:r,value}=o;
  plotPoint.setAttribute("cx",chartX(value));
  plotPoint.setAttribute("cy",148-124*(i+1)/ranked.length);
  plotPoint.style.display="";
  byId("probe-rank").value=i+1;
  const score=scores.get(r.id);
  byId("probe-info").textContent="Rank "+number.format(i+1)+"/"+number.format(ranked.length)+" · P"+(100*(i+1)/ranked.length).toFixed(1)+" · "+money(value)+(byId("measure").value==="unit"?"/m²":"")+" · "+r.title+" · "+r.location+" · #"+r.id+(score==null?"":" · similarity "+score.toFixed(1));
  previewPin?.remove();previewPin=null;
  if(Number.isFinite(r.lat)&&Number.isFinite(r.lon))previewPin=L.circleMarker([r.lat,r.lon],{radius:10,color:"#a84413",fillOpacity:.22,weight:3,interactive:false}).addTo(deskMap);
}
byId("probe-rank").oninput=e=>probe(Number(e.target.value)-1);
function tiedRange(lo,hi){
  while(lo>0 && cdfValues[lo-1]===cdfValues[lo])lo--;
  while(hi+1<ranked.length && cdfValues[hi+1]===cdfValues[hi])hi++;
  return [lo,hi];
}
function shade(indices){
  if(!band)return;
  band.style.display=indices?"":"none";
  if(!indices)return;
  const [lo,hi]=indices.map(i=>chartX(cdfValues[i]));
  band.setAttribute("x",lo);
  band.setAttribute("width",Math.max(1,hi-lo));
}
function selectRange(indices,target,fit=false){
  rangeRanks=indices?tiedRange(...indices):null;
  const [lo,hi]=rangeRanks || [0,ranked.length-1];
  byId("p-low").value=rangeRanks?Math.floor(10000*(lo+1)/ranked.length)/100:0;
  byId("p-high").value=rangeRanks?Math.floor(10000*(hi+1)/ranked.length)/100:100;
  byId("p-reset").hidden=!rangeRanks;
  byId("p-apply").disabled=!ranked.length;
  const subset=rangeRanks?ranked.slice(lo,hi+1).map(o=>o.row):cohort;
  byId("range-info").textContent=rangeRanks?number.format(subset.length)+" listings selected · "+money(cdfValues[lo])+"–"+money(cdfValues[hi])+(byId("measure").value==="unit"?"/m²":"")+" · equal prices included.":"";
  shade(rangeRanks);
  showMatches(subset,target,fit);
  byId("ref-use").disabled=!selected;
}
byId("p-apply").onclick=()=>{
  const a=byId("p-low"),b=byId("p-high");
  b.setCustomValidity(a.valueAsNumber>b.valueAsNumber?"End percentile must follow the start.":"");
  if(!a.reportValidity()||!b.reportValidity()||!ranked.length)return;
  const rank=p=>Math.min(ranked.length-1,Math.max(0,Math.ceil(p*ranked.length/100)-1));
  selectRange([rank(a.valueAsNumber),rank(b.valueAsNumber)],selected?.id);
};
byId("p-reset").onclick=()=>selectRange(null,selected?.id);

function attachPlot(svg,x,y){
  chartX=x;
  const element=(type,attrs)=>{
    const node=document.createElementNS(svg.namespaceURI,type);
    for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
    node.style.pointerEvents="none";node.style.display="none";svg.append(node);return node;
  };
  band=element("rect",{y:y(1),height:y(0)-y(1),fill:"#e4a02e",opacity:.3});
  plotPoint=element("circle",{r:3.5,fill:"#a84413",stroke:"white","stroke-width":1.5});
  const xs=cdfValues.map(x);
  function position(e){
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    let lo=0,hi=xs.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(xs[mid]<p.x)lo=mid+1;else hi=mid;}
    let i=Math.min(lo,xs.length-1);
    if(i && Math.abs(xs[i-1]-p.x)<Math.abs(xs[i]-p.x))i--;
    const [first,last]=tiedRange(i,i);
    return Math.max(first,Math.min(last,Math.round((y(0)-p.y)/(y(0)-y(1))*xs.length)-1));
  }
  let drag=null;
  svg.onpointermove=e=>{
    if(drag && e.pointerId!==drag.id)return;
    const i=position(e);probe(i);
    if(drag)shade([Math.min(i,drag.start),Math.max(i,drag.start)]);
  };
  svg.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    e.preventDefault();drag={start:position(e),id:e.pointerId,x:e.clientX,y:e.clientY};svg.setPointerCapture(e.pointerId);probe(drag.start);
  };
  svg.onpointerup=e=>{
    if(e.pointerId!==drag?.id)return;
    const i=position(e),start=drag.start, moved=Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>4;
    drag=null;
    if(moved)selectRange([Math.min(start,i),Math.max(start,i)],selected?.id);
    else{
      if(rangeRanks && (i<rangeRanks[0]||i>rangeRanks[1]))selectRange(null,ranked[i].row.id);
      choose(ranked[i].row,true);
      shade(rangeRanks);
    }
    probe(i);
  };
  svg.onpointercancel=svg.onlostpointercapture=()=>{drag=null;shade(rangeRanks);};
}

function updateDistribution(){
  const perMetre=byId("measure").value==="unit";
  ranked=cohort.map(row=>({row,value:perMetre?unitAsk(row):row.price})).filter(o=>Number.isFinite(o.value)&&o.value>0)
    .sort((a,b)=>a.value-b.value || a.row.id.localeCompare(b.row.id));
  cdfValues=ranked.map(o=>o.value);
  clearProbe();
  plotPoint=null;band=null;chartX=null;
  byId("probe-rank").max=Math.max(1,ranked.length);
  byId("probe-rank").disabled=!ranked.length;
  const n=cdfValues.length,box=byId("cdf");
  box.replaceChildren();
  if(n){
    const median=(cdfValues[Math.floor((n-1)/2)]+cdfValues[Math.floor(n/2)])/2;
    box.append(cdfPlot(cdfValues,null,perMetre,attachPlot),el("p","",number.format(n)+" priced listings · Median "+money(median)+(perMetre?"/m²":"")));
    if(n<cohort.length)box.append(el("p","muted",number.format(cohort.length-n)+" listings lack a usable "+(perMetre?"price or size.":"price.")));
  }else box.append(el("p","muted","No priced listings in this selection."));
  byId("threshold").placeholder=perMetre?"Enter €/m²":"Enter €";
  readCdf();
}
function readCdf(){
  const t=byId("threshold").valueAsNumber;
  const n=cdfValues.length;
  let lo=0,hi=n;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2);
    if(cdfValues[mid]<=t)lo=mid+1;else hi=mid;
  }
  byId("cdf-answer").textContent=n && Number.isFinite(t) && t>=0?
    number.format(lo)+" of "+number.format(n)+" listings ("+(100*lo/n).toFixed(1)+"%) ask "+money(t)+(byId("measure").value==="unit"?"/m²":"")+" or less.":"";
}
byId("threshold").oninput=readCdf;
byId("measure").onchange=()=>{byId("threshold").value="";rebuildCohort(selected?.id);};

async function getSnapshot(path, timeout=70000){
  const res=await fetch(path,{signal:AbortSignal.timeout(timeout)});
  if(!res.ok)throw Error(path);
  const data=await res.json();
  if(res.headers.get("X-Atlas-Listing-Details")==="true")data.capabilities={listing_detail:true};
  return data;
}
function useSnapshot(data, complete, requestedId){
  const first=!feed;
  feed=data;
  feedComplete=complete;
  byListing=new Map(data.listings.map(row=>[row.id,row]));
  sourceOrder=new Map(data.listings.map((row,index)=>[row.id,index]));
  fullAtlas=data.capabilities?.listing_detail===true;
  byId("snapshot").textContent=date(data.scraped_at)+" · "+number.format(data.listings.length)+(complete?" listings":" loaded");
  const requested=market===defaultMarket && !aiSelection && byListing.get(requestedId);
  const scope=requested?{...defaultMarket,area:requested.location,kind:propertyType(requested)}:market;
  applyMarket(scope,requested?.id || selected?.id,first || !!requested);
  if(view!=="research")showView(view);
}
async function loadResearch(data, packages){
  const [b,v,facts]=await packages;
  extraFacts=Date.parse(facts?.snapshot)===Date.parse(data.scraped_at)?facts.rows:{};
  // Older research remains dated to its own release. Reuse only for records
  // whose visible pricing and property inputs still match the reference export.
  const oldRelease=[b?.snapshot,v?.report.snapshot].some(stamp=>stamp && Date.parse(stamp)!==Date.parse(data.scraped_at));
  const referenceRelease=oldRelease?await getSnapshot("/terminal-reference.json").catch(()=>null):null;
  const listingFields=["location","title","area","floor","beds","baths","lat","lon","geocode","description","price"];
  const unchanged=new Set();
  for(const old of referenceRelease?.listings || []){
    const current=byListing.get(old.id);
    if(current && listingFields.every(key=>(current[key]??null)===(old[key]??null)))unchanged.add(old.id);
  }
  function matchRelease(pkg,stamp){
    if(!pkg || Date.parse(stamp)===Date.parse(data.scraped_at))return pkg;
    if(Date.parse(stamp)!==Date.parse(referenceRelease?.scraped_at))return null;
    return {...pkg,rows:Object.fromEntries(Object.entries(pkg.rows).filter(([id])=>unchanged.has(id)))};
  }
  valuation=matchRelease(v,v?.report.snapshot);
  benchmark=matchRelease(b,b?.snapshot);
  factsById.clear();
  renderAudit();
  if(byId("sort").value==="gap")orderRows();
  renderRows();
  renderBrief();
  if((byId("top-only").checked || reference) && !rangeRanks)rebuildCohort(selected?.id);
}
async function load(){
  const listingId=new URLSearchParams(location.search).get("listing");
  const packages=Promise.all(["/benchmarks.json","/ask-model.json","/cdf-property-facts.json"].map(path=>getSnapshot(path).catch(()=>null)));
  const starter=getSnapshot("/api/terminal/first-page",8000).then(data=>{
    if(feedComplete)return;
    useSnapshot(data,false,listingId);
    byId("status").textContent="The first listings are ready. Loading the full snapshot…";
  }).catch(()=>{});
  let data;
  try{
    data=await getSnapshot("/terminal-feed.json");
  }catch(error){
    console.error(error);
    await starter;
    if(!feed){
      const backup=await getSnapshot("/terminal-reference.json");
      useSnapshot(backup,false,listingId);
      byId("status").textContent="Showing the saved snapshot. The live feed is temporarily unavailable.";
    }else{
      byId("status").textContent="Showing the first page. The full snapshot is temporarily unavailable.";
    }
    return;
  }
  useSnapshot(data,true,listingId);
  byId("status").textContent="";
  await loadResearch(data,packages);
}
try{state=readState();}catch{byId("status").textContent="Saved browser data could not be read.";}
controls();
renderAudit();
document.querySelectorAll("[data-view]").forEach(button=>button.onclick=()=>showView(button.dataset.view));
byId("clear-sample").onclick=resetMarket;
byId("map-panel").addEventListener("toggle",()=>{if(byId("map-panel").open)deskMap.invalidateSize();});
byId("more").onclick=()=>{limit+=pageSize;renderRows();};
byId("sort").onchange=()=>{orderRows();renderRows();};
window.addEventListener("storage",e=>{if(e.key!==storageKey)return;try{state=readState();controls();renderBrief();showView(view);}catch{}});
load().catch(error=>{
  console.error(error);
  if(!feed)byId("status").textContent="The listing snapshot could not be loaded. Reload to try again.";
});
