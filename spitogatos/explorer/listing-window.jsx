import React,{useLayoutEffect,useRef} from "react";
import {ResizeEdges,usePaneWindow} from "./panes";

export function ListingWindow({listing,theme,onClose}){
  const panel=useRef(null),frame=useRef(null);
  const win=usePaneWindow(panel,false);
  useLayoutEffect(()=>{
    const dialog=panel.current;
    dialog.showModal();
    const width=Math.min(960,innerWidth-16),height=Math.min(820,innerHeight-24);
    win.floatAt({width,height,left:(innerWidth-width)/2,top:(innerHeight-height)/2});
    return ()=>dialog.close();
  },[]);
  function prepareFrame(){
    const doc=frame.current.contentDocument;
    const styles=doc.createElement("link");
    styles.rel="stylesheet";
    styles.href="/explorer-chat.css";
    doc.head.append(styles);
    doc.documentElement.dataset.theme=theme;
    doc.documentElement.classList.add("embedded-listing");
    doc.addEventListener("keydown",e=>{
      if(e.key==="Escape" && !doc.querySelector("dialog[open]")){
        e.preventDefault();
        panel.current?.close();
      }
    });
  }
  return <dialog className="listing-window" ref={panel} style={win.style} aria-label={"Listing details: "+(listing.title||"Home for sale")} onClose={onClose}>
    <ResizeEdges name="listing" win={win}/>
    <header><span {...win.move}>Listing details</span><button aria-label="Close listing" onClick={()=>panel.current.close()}>×</button></header>
    <iframe ref={frame} title={listing.title||"Home for sale"} src={listingHref(listing.id)} onLoad={prepareFrame}/>
  </dialog>;
}
