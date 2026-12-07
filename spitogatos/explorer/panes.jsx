import React,{useEffect,useRef,useState} from "react";

const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
function constrain(box){
  const w=clamp(box.width,260,innerWidth),h=clamp(box.height,155,innerHeight);
  return {width:w,height:h,left:clamp(box.left,0,innerWidth-w),top:clamp(box.top,0,innerHeight-h)};
}

export function usePaneWindow(panel,canTile=true,initialBox,onTile){
  const [mode,setMode]=useState(initialBox?"floating":"bottom");
  const [box,setBox]=useState(()=>initialBox?constrain(initialBox()):null),[hint,setHint]=useState(null);
  const gesture=useRef(null),blockClick=useRef(false);
  function release(){
    clearTimeout(gesture.current?.timer);
    gesture.current=null;
    panel.current?.removeAttribute("data-grabbed");
  }
  useEffect(()=>{
    const node=panel.current;
    // Let a quick swipe scroll history, but keep a held touch for the window drag.
    const touchMove=e=>{if(gesture.current?.armed && e.cancelable)e.preventDefault();};
    node.addEventListener("touchmove",touchMove,{passive:false});
    return ()=>{node.removeEventListener("touchmove",touchMove);clearTimeout(gesture.current?.timer);};
  },[]);
  function tile(side){
    setMode(side);setHint(null);onTile?.(side);
  }
  function reset(){setMode("bottom");setHint(null);setBox(null);}
  useEffect(()=>{
    const resize=()=>setBox(b=>b&&constrain(b));
    window.addEventListener("resize",resize);return ()=>window.removeEventListener("resize",resize);
  },[]);
  function handlers(kind,edge){
    return {
      onPointerDown(e){
        if(!e.isPrimary || e.button!==0 || !panel.current.contains(e.target))return;
        if(kind==="move" && e.target.closest(".window-resize"))return;
        release();blockClick.current=false;
        const target=e.target,rect=panel.current.getBoundingClientRect();
        const wait=canTile && !initialBox && kind==="move" && (e.pointerType==="touch" || target.closest("textarea,button,#ac-log"));
        const g={edge,id:e.pointerId,x:e.clientX,y:e.clientY,rect,mode,box,kind,armed:!wait};
        gesture.current=g;
        if(wait)g.timer=setTimeout(()=>{
          g.armed=true;g.rect=panel.current.getBoundingClientRect();
          panel.current.dataset.grabbed="";
        },260);
        // Capture on the original control so an ordinary press still activates it.
        target.setPointerCapture(e.pointerId);
      },
      onPointerMove(e){
        const g=gesture.current;if(!g || g.id!==e.pointerId || g.kind!==kind)return;
        const dx=e.clientX-g.x,dy=e.clientY-g.y,r=g.rect;
        if(!g.moved && Math.hypot(dx,dy)<5)return;
        if(!g.armed){release();return;}
        e.preventDefault();
        panel.current.dataset.grabbed="";
        g.moved=true;
        if(kind==="size" && ((g.mode==="left" && g.edge==="e") || (g.mode==="right" && g.edge==="w"))){
          panel.current.parentElement.style.setProperty("--tile-width",clamp(r.width+(g.mode==="left"?dx:-dx),260,innerWidth*.65)+"px");
          return;
        }
        if(kind==="move"){
          const tiled=g.mode==="left"||g.mode==="right";
          const w=tiled?Math.min(440,innerWidth):r.width,h=tiled?Math.min(330,innerHeight):r.height;
          setBox(constrain({width:w,height:h,left:tiled?e.clientX-w/2:r.left+dx,top:tiled?e.clientY-30:r.top+dy}));
          g.snap=!canTile?null:e.clientX<=32?"left":e.clientX>=innerWidth-32?"right":null;
          setHint(g.snap);
        }else{
          const minW=Math.min(260,r.width),minH=Math.min(155,r.height);
          let {left,right,top,bottom}=r;
          if(edge.includes("w"))left=clamp(r.left+dx,0,r.right-minW);
          if(edge.includes("e"))right=clamp(r.right+dx,r.left+minW,innerWidth);
          if(edge.includes("n"))top=clamp(r.top+dy,0,r.bottom-minH);
          if(edge.includes("s"))bottom=clamp(r.bottom+dy,r.top+minH,innerHeight);
          setBox({left,top,width:right-left,height:bottom-top});
        }
        setMode("floating");
      },
      onPointerUp(e){
        const g=gesture.current;if(!g||g.id!==e.pointerId||g.kind!==kind)return;
        if(g.snap)tile(g.snap);
        blockClick.current=!!g?.moved;release();setHint(null);
      },
      onLostPointerCapture(){if(gesture.current?.kind===kind){release();setHint(null);}},
      onPointerCancel(){
        const g=gesture.current;if(g?.kind!==kind)return;if(g){setMode(g.mode);setBox(g.box);}
        blockClick.current=!!g?.moved;release();setHint(null);
      }
    };
  }
  function floatAt(rect){setBox(constrain(rect));setMode("floating");}
  return {mode,hint,floatAt,style:mode==="floating"?box:undefined,move:{...handlers("move"),onClickCapture:e=>{if(blockClick.current && e.detail){e.preventDefault();e.stopPropagation();blockClick.current=false;}},onContextMenu:e=>{if(gesture.current?.armed)e.preventDefault();}},size:edge=>handlers("size",edge),expandBox:()=>setBox(b=>b&&constrain(b)),tile,reset};
}

export function ResizeEdges({name,win}){
  return Object.entries({n:"top",ne:"top right",e:"right",se:"bottom right",s:"bottom",sw:"bottom left",w:"left",nw:"top left"}).map(([edge,label])=>
    <span key={edge} className="window-resize" data-edge={edge} title={"Resize "+name+" from "+label} {...win.size(edge)}/>);
}

export function PaneGrip({name,placePane}){
  const hover=useRef(null);
  function clear(){hover.current?.node.removeAttribute("data-drop");hover.current=null;}
  useEffect(()=>clear,[]);
  function target(e){
    clear();
    const node=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-pane]");
    if(!node || node.dataset.floating==="true" || node.dataset.pane===name)return;
    const r=node.getBoundingClientRect();
    const after=matchMedia("(max-width:690px)").matches?e.clientY>r.top+r.height/2:e.clientX>r.left+r.width/2;
    hover.current={node,after};node.dataset.drop=after?"after":"before";
  }
  return <span className="pane-grip" title={"Drag to move "+name} aria-label={"Move "+name+" pane"}
    onPointerDown={e=>{if(e.button===0&&e.isPrimary)e.currentTarget.setPointerCapture(e.pointerId);}}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))target(e);}}
    onPointerUp={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;target(e);if(hover.current)placePane(name,hover.current.node.dataset.pane,hover.current.after);clear();}}
    onLostPointerCapture={clear}><span aria-hidden="true">⠿</span> {name==="Analysis"?"Price analysis":name}</span>;
}

export const paneWeights={Listings:39,Map:61,Analysis:36};

export function PaneDivider({before,after,order}){
  const ref=useRef(null),held=useRef(null);
  const [mobile,setMobile]=useState(()=>matchMedia("(max-width:690px)").matches);
  useEffect(()=>{
    const q=matchMedia("(max-width:690px)"),change=e=>setMobile(e.matches);
    q.addEventListener("change",change);return ()=>q.removeEventListener("change",change);
  },[]);
  function measure(){
    const root=ref.current.parentElement;
    const sizes={};
    for(const node of root.querySelectorAll(":scope > [data-pane]")){
      if(getComputedStyle(node).position==="fixed" || !node.offsetWidth)continue;
      sizes[node.dataset.pane]=node.getBoundingClientRect()[mobile?"height":"width"];
    }
    return {root,sizes};
  }
  function update({root,sizes},delta){
    const min=Math.min(mobile?140:130,(sizes[before]+sizes[after])/3);
    const change=clamp(delta,min-sizes[before],sizes[after]-min);
    const scale=Object.keys(sizes).reduce((sum,k)=>sum+paneWeights[k],0)/Object.values(sizes).reduce((sum,w)=>sum+w,0);
    for(const [name,value] of Object.entries(sizes)){
      if(mobile && name!==before && name!==after)continue;
      const size=value+(name===before?change:name===after?-change:0);
      root.style.setProperty("--"+name+(mobile?"-height":"-width"),mobile?size+"px":(size*scale)+"fr");
    }
  }
  return <div ref={ref} style={{order}} className="pane-divider" tabIndex={0} role="separator" aria-label={"Resize "+before+" and "+after} aria-orientation={mobile?"horizontal":"vertical"} title={"Resize "+before+" and "+after}
    onPointerDown={e=>{if(e.button===0&&e.isPrimary){held.current={...measure(),start:mobile?e.clientY:e.clientX};e.currentTarget.setPointerCapture(e.pointerId);}}}
    onPointerMove={e=>{if(held.current)update(held.current,(mobile?e.clientY:e.clientX)-held.current.start);}}
    onLostPointerCapture={()=>held.current=null}
    onKeyDown={e=>{const delta={ArrowLeft:-20,ArrowRight:20,ArrowUp:-20,ArrowDown:20}[e.key];if(delta){e.preventDefault();update(measure(),delta);}}}/>;
}
