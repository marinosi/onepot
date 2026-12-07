"use strict";
(()=>{
  const form=byId("ai-search-form"),input=byId("ai-search-request"),send=byId("ai-send");
  const output=byId("notebook-output"),status=byId("notebook-status");
  let conversation=null,controller=null;
  input.addEventListener("keydown",e=>{
    if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();if(!send.disabled)form.requestSubmit();}
  });
  const history=byId("chat-history");
  let follow=true;
  history.addEventListener("scroll",()=>{
    follow=history.scrollHeight-history.clientHeight-history.scrollTop<30;
  });
  function scrollChat(){if(follow)history.scrollTop=history.scrollHeight;}
  new ResizeObserver(scrollChat).observe(output);
  async function submit(request,remove=null){
      if(controller || (remove===null && request.length<2))return;
      if(view!=="research")showView("research");
      const rows=matches.slice();
      const current=new AbortController();
      controller=current;send.disabled=true;
      byId("sample-tags").inert=true;
      if(remove===null){input.value="";follow=true;}
      status.textContent=remove===null?"Working…":"Updating sample…";
      if(remove===null)output.append(el("p","cell-question",request));
      scrollChat();
      try{
        const res=await fetch("/api/ai-search/chat",{method:"POST",headers:{"Content-Type":"application/json"},
          signal:current.signal,body:JSON.stringify({request,conversation,remove_tag:remove,polygon:remove===-2?null:market.polygon})});
        const data=await res.json();
        if(res.status===410){
          conversation=null;
          throw Error("The search session expired. Send the full search again to continue.");
        }
        if(!res.ok)throw Error(data.error||"Request failed.");
        conversation=data.conversation;
        let resultRows=rows;
        if(remove!==null && (data.intent==="full_market" || data.intent==="search")){
          if(remove===-2)market={...market,polygon:null};
          aiSelection=data.intent==="full_market"?null:{
            rows:data.listings,tags:data.tags,tagIds:data.tag_ids,truncated:data.truncated
          };
          const range=rangeRanks?[byId("p-low").valueAsNumber,byId("p-high").valueAsNumber]:null;
          factsById.clear();
          applyMarket(market,selected?.id);
          if(range && ranked.length)selectRange(range.map(p=>Math.min(ranked.length-1,Math.max(0,Math.ceil(ranked.length*p/100)-1))));
        }else if(data.intent==="search"){
          setAISelection(data.listings,data.tags,data.truncated,data.tag_ids);
          resultRows=matches.slice();
          output.append(el("p","",number.format(resultRows.length)+" selected listings"+(data.truncated?" from a limited result set.":".")),
            el("p","muted",data.filters.join(" · ")));
        }else if(data.intent==="table"){
          output.append(el("p","",data.filters.join(" · ")));
          const wrap=el("div","");wrap.style.overflowX="auto";
          const table=el("table",""),head=table.createTHead().insertRow();
          for(const name of data.columns)head.append(el("th","",name));
          const body=table.createTBody();
          for(const values of data.rows){
            const row=body.insertRow();
            for(const value of values)row.insertCell().textContent=value==null?"—":String(value);
          }
          wrap.append(table);output.append(wrap);
          if(!data.rows.length)output.append(el("p","muted","No matching rows."));
          if(data.truncated)output.append(el("p","muted","Showing the first "+data.rows.length+" rows."));
        }else if(data.intent!=="analyse")output.append(el("p","",data.message));
        if(data.operation)await analyseListingSample(output,resultRows,data.operation,data.measure);
        status.textContent="";
        scrollChat();
      }catch(error){
        if(current.signal.aborted)return;
        status.textContent=error.message;if(remove===null && !input.value)input.value=request;
        scrollChat();
      }finally{if(controller===current){controller=null;send.disabled=false;byId("sample-tags").inert=false;}}
  };
  form.onsubmit=event=>{event.preventDefault();submit(input.value.trim());};
  document.addEventListener("remove-query-tag",event=>submit("",event.detail));
  document.addEventListener("desk-clear-search",()=>{
    byId("sample-tags").inert=false;
    controller?.abort();controller=null;conversation=null;send.disabled=false;
    status.textContent="";output.replaceChildren();
    if(aiSelection)setAISelection(null);
  });
})();
