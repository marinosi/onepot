import React,{useEffect,useRef,useState} from "react";

const defaults={Listings:true,Map:true,Analysis:false,Chat:true};
export function usePaneSettings(){
  const [panes,set]=useState(()=>{
    let saved;
    try{saved=JSON.parse(localStorage.getItem("atlas-panes"));}catch{}
    return Object.fromEntries(Object.entries(defaults).map(([name,value])=>[name,typeof saved?.[name]==="boolean"?saved[name]:value]));
  });
  useEffect(()=>{try{localStorage.setItem("atlas-panes",JSON.stringify(panes));}catch{}},[panes]);
  return [panes,(name,enabled)=>set(p=>({...p,[name]:enabled}))];
}
export function PanePicker({panes,change,layout,placePane}){
  const [open,show]=useState(false),root=useRef(),trigger=useRef(),timer=useRef();
  function close(restoreFocus=false){
    clearTimeout(timer.current);
    if(restoreFocus)trigger.current.focus();
    show(false);
  }
  useEffect(()=>{
    if(!open)return;
    root.current.querySelector("input")?.focus({preventScroll:true});
    function outside(e){if(!root.current.contains(e.target))close();}
    function escape(e){if(e.key==="Escape"){e.preventDefault();close(true);}}
    document.addEventListener("pointerdown",outside);
    document.addEventListener("keydown",escape);
    return ()=>{
      clearTimeout(timer.current);
      document.removeEventListener("pointerdown",outside);
      document.removeEventListener("keydown",escape);
    };
  },[open]);
  return <nav className="pane-picker" ref={root} aria-label="Workspace panes"
    onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))close();}}>
    <button ref={trigger} type="button" aria-label="Workspace panes" title="Workspace panes" aria-expanded={open} aria-controls="pane-choices" onClick={()=>open?close(true):show(true)}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M2 4h16M2 10h16M2 16h16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
    </button>
    <div id="pane-choices" hidden={!open} onPointerEnter={()=>clearTimeout(timer.current)}
      onPointerLeave={e=>{if(e.pointerType==="mouse")timer.current=setTimeout(()=>close(root.current.contains(document.activeElement)),400);}}>
      <h2>Workspace panes</h2>
      {[...layout,"Chat"].map((name,i)=><div className="pane-choice" key={name}><label><input type="checkbox" checked={panes[name]} onChange={e=>change(name,e.target.checked)}/>{name}</label>{name!=="Chat"&&<><button type="button" disabled={!i} title={"Move "+name+" earlier"} aria-label={"Move "+name+" earlier"} onClick={()=>placePane(name,layout[i-1],false)}>↑</button><button type="button" disabled={i===2} title={"Move "+name+" later"} aria-label={"Move "+name+" later"} onClick={()=>placePane(name,layout[i+1],true)}>↓</button></>}</div>)}
    </div>
  </nav>;
}
