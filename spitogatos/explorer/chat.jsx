import React,{useState,useRef,useEffect,useLayoutEffect} from "react";
import {createPortal} from "react-dom";
import {usePaneWindow,ResizeEdges} from "./panes";
import {draftTags} from "./draft-tags";
function Analysis({result}){
  const ref=useRef(null);
  useEffect(()=>{const target=ref.current;analyseListingSample(target,result.rows,result.operation,result.measure).catch(e=>target.textContent=e.message);
    return ()=>target.replaceChildren();},[result]);
  return <div ref={ref}/>;
}
export function Chat({tagSlot,apply,visible,theme,toggleTheme,polygon,clearArea,ranges,onRange}){
  const [draft,type]=useState(""),[tags,setTags]=useState([]),[history,setHistory]=useState([]),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
  const [open,expand]=useState(false);
  const panel=useRef(),input=useRef(),log=useRef(),pending=useRef(),conversation=useRef();
  const searchArea=useRef(null),hasSearch=useRef(false);
  const win=usePaneWindow(panel);
  useEffect(()=>()=>pending.current?.abort(),[]);
  useLayoutEffect(()=>{const n=input.current;n.style.height="auto";n.style.height=Math.min(100,n.scrollHeight)+"px";},[draft]);
  useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;},[history,open]);
  function add(item){setHistory(h=>[...h,item]);}
  async function submit(remove=null){
    const request=draft.trim();
    if(pending.current || (remove==null && request.length<2))return;
    const ctrl=new AbortController();pending.current=ctrl;setBusy(true);setStatus("Searching…");
    if(remove==null){add({text:request,user:true});type("");}
    try{
      const r=await fetch("/api/ai-search/chat",{method:"POST",signal:ctrl.signal,headers:{"Content-Type":"application/json"},body:JSON.stringify({request,remove_tag:remove,polygon,conversation:conversation.current})});
      if(r.status===410)conversation.current=null;
      if(!r.headers.get("content-type")?.includes("application/json"))throw Error("Chat is temporarily unavailable.");
      const d=await r.json();if(!r.ok)throw Error(d.error||"Search failed.");
      conversation.current=d.conversation;let rows=visible;
      if(d.intent==="search"){
        hasSearch.current=true;searchArea.current=polygon;
        rows=apply(d.listings);setTags(d.tags.map((label,i)=>({label,id:d.tag_ids[i]})));
        if(remove!==-2)add({text:d.filters.join(" · ")+" · "+number.format(rows.length)+" shown"+(d.truncated?" from a limited sample.":".")});
      }else if(d.intent==="full_market"){hasSearch.current=false;apply(null);setTags([]);}
      else if(d.intent==="table")add({text:d.filters.join(" · "),table:d});
      else if(d.message)add({text:d.message});
      if(d.operation)add({analysis:{rows,operation:d.operation,measure:d.measure}});
      setStatus("");
    }catch(e){if(!ctrl.signal.aborted){setStatus(e.message);if(remove==null)type(v=>v||request);}}
    finally{if(pending.current===ctrl){pending.current=null;setBusy(false);}}
  }
  useEffect(()=>{if(win.mode==="left"||win.mode==="right")expand(true);},[win.mode]);
  useEffect(()=>{
    if(!busy && hasSearch.current && searchArea.current!==polygon){
      searchArea.current=polygon;
      submit(-2);
    }
  },[polygon,busy]);
  function collapse(){win.reset();expand(false);input.current.blur();}
  function rangeTags(hash){
    return Object.entries(ranges).map(([metric,[low,high]])=>{
      const label=(metric==="price"?"Price":"Price/m²")+" "+euro.format(low)+"–"+euro.format(high);
      return <button type="button" key={metric} className="ac-chip" aria-label={"Remove "+label} onClick={()=>onRange(metric,null)}>{hash&&<b aria-hidden="true">#</b>}{label} <i aria-hidden="true">×</i></button>;
    });
  }
  function areaTag(hash){return polygon&&<button type="button" className="ac-chip" aria-label="Remove drawn area" onClick={clearArea}>{hash&&<b aria-hidden="true">#</b>}Drawn area <i aria-hidden="true">×</i></button>;}
  function filterButtons(hashtag=false){
    return tags.map(t=><button type="button" key={t.id} className="ac-chip" aria-label={"Remove "+t.label} disabled={busy} onClick={()=>submit(t.id)}>{hashtag&&<b aria-hidden="true">#</b>}{t.label} <i aria-hidden="true">×</i></button>);
  }
  return <aside {...win.move} ref={panel} id="atlas-chat" data-dock={win.mode} style={win.style} className={open?"expanded":""} aria-label="Atlas chat" onKeyDown={e=>{if(e.key==="Escape")collapse();}}>
    <button type="button" className="grip" aria-label="Move chat" title="Use arrow keys to tile chat" onKeyDown={e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();win.tile(e.key==="ArrowLeft"?"left":"right");}else if(e.key==="Home")win.reset();}}><span aria-hidden="true">⠿</span> Move</button>
    {win.hint&&createPortal(<div className={"tile-preview "+win.hint} role="status">Release to tile {win.hint}</div>,panel.current.parentElement)}
    <ResizeEdges name="chat" win={win}/>
    {tagSlot && createPortal(<>{areaTag(true)}{rangeTags(true)}{filterButtons(true)}</>,tagSlot)}
    {open && history.length>0 && <div id="ac-log" ref={log} role="log" aria-label="Conversation">{history.map((m,i)=><div key={i} className={m.user?"ac-question":"ac-reply"}>{m.text}{m.analysis&&<Analysis result={m.analysis}/>}
      {m.table&&<div className="ac-table"><table><thead><tr>{m.table.columns.map((v,j)=><th key={j}>{v}</th>)}</tr></thead><tbody>{m.table.rows.map((r,j)=><tr key={j}>{r.map((v,k)=><td key={k}>{v??"—"}</td>)}</tr>)}</tbody></table>{m.table.truncated?"Showing the first "+m.table.rows.length+" rows.":!m.table.rows.length?"No matching rows.":""}</div>}
      </div>)}</div>}
    <form id="ac-form" onSubmit={e=>{e.preventDefault();submit();}}>
      <textarea ref={input} rows="1" aria-label="Message Atlas" placeholder="Ask about homes in Athens…" maxLength="1000" value={draft} onFocus={()=>{win.expandBox();expand(true);}} onChange={e=>type(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();submit();}}}/>
      <div id="ac-tags" aria-label="Search filters">{areaTag(false)}{rangeTags(false)}{filterButtons()}{draftTags(draft).filter(v=>!tags.some(t=>t.label.toLowerCase()===v.toLowerCase())).map(t=><span key={t} className="ac-chip draft" title="Draft filter">{t}</span>)}</div>
      {status&&<div id="ac-status" role="status">{status}</div>}
      <div className="ac-tools">

        <button type="button" title={"Switch to "+(theme==="dark"?"light":"dark")+" theme"} aria-label={"Switch to "+(theme==="dark"?"light":"dark")+" theme"} onClick={toggleTheme}>{theme==="dark"?"☀":"☾"}</button>
        {open&&<button type="button" title="Collapse chat" aria-label="Collapse chat" onClick={collapse}>⌄</button>}
        <button id="ac-send" aria-label="Send message" disabled={busy||draft.trim().length<2}>↑</button>
      </div>
    </form>
  </aside>;
}
