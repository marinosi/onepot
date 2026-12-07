export function filterPolygon(rows,polygon){
  if(!polygon)return rows;
  const bounds=L.latLngBounds(polygon);
  return rows.filter(({lat,lon})=>{
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||!bounds.contains([lat,lon]))return false;
    let inside=false;
    for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
      const [y,x]=polygon[i],[v,u]=polygon[j];
      const cross=(u-x)*(lat-y)-(v-y)*(lon-x);
      if(Math.abs(cross)<1e-12 && lat>=Math.min(v,y) && lat<=Math.max(v,y) && lon>=Math.min(u,x) && lon<=Math.max(u,x))return true;
      if((y>lat)!==(v>lat) && lon<(u-x)*(lat-y)/(v-y)+x)inside=!inside;
    }
    return inside;
  });
}

export const boundaryStyle={interactive:false,color:"#168b76",weight:3,fillOpacity:.13};

export function enableDrawing(map,onFinish){
  const node=map.getContainer(),listeners=new AbortController();
  const options={capture:true,signal:listeners.signal};
  let stroke=null;
  function sample(e){
    const p=map.mouseEventToContainerPoint(e),size=map.getSize();
    p.x=Math.max(0,Math.min(p.x,size.x));
    p.y=Math.max(0,Math.min(p.y,size.y));
    if(stroke.points.length && stroke.points.at(-1).distanceTo(p)<2)return;
    stroke.points.push(p);
    stroke.line.addLatLng(map.containerPointToLatLng(p));
  }
  function cancel(){
    if(!stroke)return;
    const {id,line}=stroke;
    stroke=null;
    line.remove();
    if(node.hasPointerCapture(id))node.releasePointerCapture(id);
    node.style.cursor="";
  }
  node.addEventListener("pointerdown",e=>{
    if(stroke || !e.isPrimary || e.button!==0 || !e.shiftKey || e.target.closest(".leaflet-control"))return;
    e.preventDefault();e.stopImmediatePropagation();
    map.stop();node.setPointerCapture(e.pointerId);
    stroke={id:e.pointerId,points:[],line:L.polygon([],boundaryStyle).addTo(map)};
    node.style.cursor="crosshair";sample(e);
  },options);
  node.addEventListener("pointermove",e=>{
    if(stroke?.id!==e.pointerId)return;
    e.preventDefault();e.stopImmediatePropagation();sample(e);
  },options);
  node.addEventListener("pointerup",e=>{
    if(stroke?.id!==e.pointerId)return;
    e.preventDefault();e.stopImmediatePropagation();sample(e);
    const points=L.LineUtil.simplify(stroke.points,2);
    cancel();
    const area=points.reduce((sum,p,i)=>{
      const next=points[(i+1)%points.length];
      return sum+p.x*next.y-next.x*p.y;
    },0);
    if(points.length<3 || Math.abs(area)<48)return;
    const step=Math.ceil(points.length/2048);
    onFinish(points.filter((_,i)=>i%step===0).map(p=>{
      const {lat,lng}=map.containerPointToLatLng(p);
      return [lat,lng];
    }));
  },options);
  for(const type of ["lostpointercapture","pointercancel"])node.addEventListener(type,e=>{
    if(e.pointerId===stroke?.id)cancel();
  },options);
  window.addEventListener("keydown",e=>{if(e.key==="Escape")cancel();},options);
  window.addEventListener("blur",cancel,options);
  return ()=>{listeners.abort();cancel();};
}
