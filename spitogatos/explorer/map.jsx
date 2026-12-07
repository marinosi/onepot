import React,{useEffect,useRef} from "react";

import {boundaryStyle,enableDrawing} from "./map-selection";

export function AtlasMap({rows,mapRef,onBounds,onPick,polygon,onDraw,inspected}) {
  const node=useRef(null), redraw=useRef(null), current=useRef(rows),callbacks=useRef({});
  current.current=rows;callbacks.current={onBounds,onPick,onDraw};
  useEffect(()=>{
    const map=L.map(node.current,{minZoom:7,maxZoom:19,boxZoom:false}).setView([37.97,23.75],11);
    mapRef.current=map;addStreetMap(map);
    const stopDrawing=enableDrawing(map,points=>callbacks.current.onDraw(points));
    const group=L.markerClusterGroup({maxClusterRadius:35,showCoverageOnHover:false,
      iconCreateFunction:c=>icon(number.format(c.getAllChildMarkers().reduce((sum,m)=>sum+(m.weight||1),0)),true)
    }).addTo(map);
    function icon(label,cluster,geocode=""){
      const content=el("span",cluster?"cluster":"pin "+geocode,label);
      if(cluster)content.style.width=content.style.height="40px";
      return L.divIcon({className:"",html:content,iconSize:cluster?[40,40]:[null,26],iconAnchor:cluster?[20,20]:[22,13]});
    }
    function paint(){
      const bounds=map.getBounds().pad(.2),groups=new Map(),zoom=map.getZoom();
      const candidates=current.current.filter(r=>Number.isFinite(r.lat)&&Number.isFinite(r.lon)&&bounds.contains([r.lat,r.lon]));
      const dense=candidates.length>1700 && zoom<19;
      for(const r of candidates){
        const xy=dense?map.project([r.lat,r.lon],zoom):null;
        const key=dense?Math.floor(xy.x/42)+","+Math.floor(xy.y/42):r.id;
        const g=groups.get(key);
        if(g){g.n++;g.bounds.extend([r.lat,r.lon]);}
        else groups.set(key,{r,n:1,bounds:L.latLngBounds([[r.lat,r.lon]])});
      }
      group.clearLayers();
      const markers=[];
      for(const {r,n,bounds:b} of groups.values()){
        const m=L.marker(n>1?b.getCenter():[r.lat,r.lon],{icon:icon(n>1?number.format(n):r.price?"€"+Math.round(r.price/1000)+"k":"€",n>1,r.geocode),
          title:n>1?n+" homes":r.title});
        m.weight=n;
        if(n>1)m.on("click",()=>map.fitBounds(b,{maxZoom:zoom+3}));
        else m.on("click",()=>callbacks.current.onPick(r));
        markers.push(m);
      }
      group.addLayers(markers);
    }
    function moved(){callbacks.current.onBounds(map.getBounds());paint();}
    map.on("moveend",moved);redraw.current=paint;moved();
    const observer=new ResizeObserver(()=>map.invalidateSize({pan:false}));observer.observe(node.current);
    return ()=>{stopDrawing();observer.disconnect();map.remove();mapRef.current=null;};
  },[]);
  useEffect(()=>{redraw.current?.();},[rows]);
  useEffect(()=>{
    if(!Number.isFinite(inspected?.lat)||!Number.isFinite(inspected.lon))return;
    const map=mapRef.current,point=L.latLng(inspected.lat,inspected.lon);
    const label=el("span","cdf-map-price",priceText(inspected));
    const title="Selected listing: "+(inspected.title||"Home for sale");
    const marker=L.marker(point,{
      icon:L.divIcon({className:"cdf-map-marker",html:label,iconSize:[0,0],iconAnchor:[0,0]}),
      title,alt:title,zIndexOffset:10000
    }).on("click",()=>callbacks.current.onPick(inspected)).addTo(map);
    // Allow a quick sweep across the chart before moving to an off-screen home.
    const timer=setTimeout(()=>{
      if(!map.getBounds().contains(point))map.panTo(point,{animate:false});
    },180);
    return ()=>{clearTimeout(timer);marker.remove();};
  },[inspected,mapRef]);
  useEffect(()=>{
    if(!polygon)return;
    const layer=L.polygon(polygon,boundaryStyle).addTo(mapRef.current);
    return ()=>layer.remove();
  },[polygon,mapRef]);
  return <div id="map" ref={node} aria-label="Interactive map of Athens listings"/>;
}
