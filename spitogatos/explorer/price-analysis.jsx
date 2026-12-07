import React,{useLayoutEffect,useMemo,useRef,useState} from "react";

import {ResizeEdges,usePaneWindow} from "./panes";

function lowerBound(length,before){
  let lo=0,hi=length;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2);
    if(before(mid))lo=mid+1;
    else hi=mid;
  }
  return lo;
}

function Distribution({rows,perMetre,onOpen,onInspect,range,onRange}){
  const chart=useRef(null),geometry=useRef(null);
  const [selected,select]=useState(null);
  const entries=useMemo(()=>rows
    .filter(row=>row.price>0 && Number.isFinite(row.price) && (!perMetre || (row.area>0 && Number.isFinite(row.area))))
    .map(row=>({row,value:perMetre?row.price/row.area:row.price}))
    .sort((a,b)=>a.value-b.value),[rows,perMetre]);
  const drag=useRef(null);
  const [preview,setPreview]=useState(null);
  const band=preview??range;
  const count=entries.length;
  const index=selected?.entries===entries?selected.index:null;
  const entry=entries[index];
  useLayoutEffect(()=>{
    onInspect(entry?.row??null);
    return ()=>onInspect(null);
  },[entry,onInspect]);
  const money=value=>euro.format(value)+(perMetre?"/m²":"");
  useLayoutEffect(()=>{
    if(!count)return;
    const plot=cdfPlot(entries.map(entry=>entry.value),null,perMetre,(svg,x,y)=>{
      const dot=document.createElementNS(svg.namespaceURI,"circle");
      dot.setAttribute("r","4");
      dot.setAttribute("class","cdf-point");
      dot.style.display="none";
      const shade=document.createElementNS(svg.namespaceURI,"rect");
      shade.setAttribute("class","cdf-range");
      shade.setAttribute("y",y(1));
      shade.setAttribute("height",y(0)-y(1));
      svg.append(shade,dot);
      geometry.current={svg,x,y,dot,shade};
    });
    chart.current.replaceChildren(plot);
    return ()=>{geometry.current=null;};
  },[entries,perMetre,count]);
  useLayoutEffect(()=>{
    if(!geometry.current)return;
    const {dot,x,y}=geometry.current;
    dot.style.display=entry?"":"none";
    if(entry){
      dot.setAttribute("cx",x(entry.value));
      dot.setAttribute("cy",y((index+1)/count));
    }
  },[entry,index,count]);
  useLayoutEffect(()=>{
    if(!geometry.current)return;
    const {shade,x}=geometry.current;
    shade.style.display=band?"":"none";
    if(band){
      const start=Math.max(40,Math.min(342,x(band[0])));
      const end=Math.max(40,Math.min(342,x(band[1])));
      shade.setAttribute("x",start);
      shade.setAttribute("width",Math.max(1,end-start));
    }
  },[band,entries]);
  function pointIndex(event){
    const {svg,x,y}=geometry.current;
    const matrix=svg.getScreenCTM();
    if(!matrix)return;
    const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    const right=lowerBound(count,i=>x(entries[i].value)<point.x);
    const left=Math.max(0,right-1);
    const nearest=right<count && Math.abs(x(entries[right].value)-point.x)<Math.abs(x(entries[left].value)-point.x)?right:left;
    const value=entries[nearest].value;
    const first=lowerBound(count,i=>entries[i].value<value);
    const end=lowerBound(count,i=>entries[i].value<=value);
    const rank=Math.round(count*(point.y-y(0))/(y(1)-y(0)))-1;
    return Math.max(first,Math.min(end-1,rank));
  }
  function move(e){
    const index=pointIndex(e);
    if(index==null)return;
    const start=drag.current;
    if(!start){select({entries,index});return;}
    if(start.id!==e.pointerId || start.entries!==entries)return;
    if(Math.abs(e.clientX-start.x)>=5)start.moved=true;
    if(start.moved){
      const end=entries[index].value;
      setPreview([Math.min(start.value,end),Math.max(start.value,end)]);
    }
  }
  function endDrag(){
    drag.current=null;
    setPreview(null);
  }
  if(!count)return <p>No listings with {perMetre?"both a price and floor area":"a reported price"}.</p>;
  const median=(entries[Math.floor((count-1)/2)].value+entries[Math.floor(count/2)].value)/2;
  return <>
    <p>{number.format(count)} priced {count===1?"home":"homes"} · Median {money(median)}</p>
    <div ref={chart} className="price-curve" tabIndex={0} role="group" aria-label="Interactive price distribution. Use arrow keys to inspect listings and Enter to open."
      onPointerMove={move}
      onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0)return;
        const index=pointIndex(e);
        if(index==null)return;
        drag.current={id:e.pointerId,x:e.clientX,value:entries[index].value,entries};
        e.currentTarget.setPointerCapture(e.pointerId);
        select({entries,index});
      }}
      onPointerUp={e=>{
        const start=drag.current;
        if(!start||start.id!==e.pointerId)return;
        const index=pointIndex(e);
        if(start.entries===entries && index!=null && (start.moved||Math.abs(e.clientX-start.x)>=5)){
          const end=entries[index].value;
          select(null);
          onRange([Math.min(start.value,end),Math.max(start.value,end)]);
        }
        endDrag();
      }}
      onLostPointerCapture={endDrag} onPointerCancel={endDrag}
      onKeyDown={e=>{
        if(e.key==="Enter" && entry){e.preventDefault();onOpen(entry.row);}
        if(e.key==="ArrowRight" || e.key==="ArrowLeft"){
          e.preventDefault();
          select({entries,index:index===null?0:Math.max(0,Math.min(count-1,index+(e.key==="ArrowRight"?1:-1)))});
        }
      }}/>
    <div className="cdf-inspector">{entry?
      <button type="button" onClick={()=>onOpen(entry.row)}>
        <strong>{entry.row.title||"Home for sale"}</strong>
        <small>{[entry.row.location,money(entry.value)].filter(Boolean).join(" · ")}</small>
        <span aria-hidden="true">↗</span>
      </button>:<p>Hover to inspect a listing. Drag across prices to select a range.</p>}</div>
  </>;
}

function initialAnalysisBox(){
  const width=Math.min(520,innerWidth-16);
  return {left:innerWidth-width-8,top:32,width,height:Math.min(Math.ceil(width*190/360)+214,innerHeight-40)};
}

export function PriceAnalysis({rows,onClose,onTile,onFloating,onOpen,onInspect,ranges,onRange,withinRanges}){
  const [metric,setMetric]=useState("price");
  const chartRows=useMemo(()=>withinRanges(rows,ranges,metric),[rows,ranges,metric,withinRanges]);
  const [tall,height]=useState(()=>{try{return localStorage.getItem("analysis-tall")==="true";}catch{return false;}});
  const panel=useRef(null),restore=useRef(null);
  const win=usePaneWindow(panel,true,initialAnalysisBox,onTile),floating=win.mode==="floating";
  useLayoutEffect(()=>{onFloating(floating);return ()=>onFloating(false);},[floating,onFloating]);
  const fullHeight=floating?win.style.height>=innerHeight-1:tall;
  function toggleHeight(){
    if(floating){
      if(fullHeight && restore.current){win.floatAt({...win.style,top:restore.current.top,height:restore.current.height});}
      else if(fullHeight){win.floatAt({...win.style,top:32,height:innerHeight*.65});}
      else{restore.current=win.style;win.floatAt({...win.style,top:0,height:innerHeight});}
    }else{
      height(!tall);try{localStorage.setItem("analysis-tall",String(!tall));}catch{}
    }
  }
  return <aside ref={panel} data-pane="Analysis" data-floating={floating} data-edge-dock={floating?undefined:win.mode} style={win.style} data-tall={fullHeight} className="price-analysis" aria-label="Price analysis">
    {win.hint&&<div className={"tile-preview "+win.hint} role="status">Release to tile {win.hint}</div>}
    {floating&&<ResizeEdges name="analysis" win={win}/>}
    <header className="analysis-head">
      <span className="pane-grip" title="Drag to move or snap to a screen edge" {...win.move}>⠿ Price analysis</span>
      <button type="button" hidden={!floating} aria-pressed={fullHeight} aria-label={fullHeight?"Restore analysis height":"Maximize analysis vertically"} title={fullHeight?"Restore height":"Full height"} onClick={toggleHeight}>{fullHeight?"↙":"↕"}</button>
      <button type="button" aria-label="Close analysis" onClick={onClose}>×</button>
    </header>
    <div id="price-analysis-body">
      <label className="cdf-metric">Price distribution
        <select value={metric} onChange={e=>setMetric(e.target.value)}>
          <option value="price">Total asking price</option>
          <option value="sqm">Asking price per m²</option>
        </select>
      </label>
      <Distribution key={metric} range={ranges[metric]} onRange={range=>onRange(metric,range)} onInspect={onInspect} rows={chartRows} perMetre={metric==="sqm"} onOpen={onOpen}/>
    </div>
  </aside>;
}
