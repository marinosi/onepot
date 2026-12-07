"use strict";
(()=>{
  const panel=byId("atlas-chat"),toggle=byId("ac-toggle"),body=byId("ac-body");
  const dock=byId("ac-dock"),log=byId("ac-log"),status=byId("ac-status");
  const input=byId("ac-input"),send=byId("ac-send"),form=byId("ac-form");
  let conversation=null,pending=null,drag=null,applied=[];
  function position(value){
    panel.dataset.dock=value;
    dock.value=value;
  }
  dock.onchange=()=>position(dock.value);
  const grip=byId("ac-grip"),theme=byId("ac-theme"),tags=byId("ac-tags");
  const systemTheme=matchMedia("(prefers-color-scheme: dark)");
  let preference;
  try{preference=localStorage.getItem("atlas-theme");}catch{}
  function paintTheme(){
    const dark=preference?preference==="dark":systemTheme.matches;
    document.documentElement.dataset.theme=dark?"dark":"light";
    theme.textContent=dark?"☀":"☾";
    theme.title=dark?"Switch to light theme":"Switch to dark theme";
    theme.setAttribute("aria-label",theme.title);
  }
  theme.onclick=()=>{
    preference=document.documentElement.dataset.theme==="dark"?"light":"dark";
    try{localStorage.setItem("atlas-theme",preference);}catch{}
    paintTheme();
  };
  systemTheme.addEventListener("change",paintTheme);paintTheme();
  function expand(open){
    body.hidden=!open;panel.classList.toggle("expanded",open);
    toggle.setAttribute("aria-expanded",String(open));
    if(open)log.scrollTop=log.scrollHeight;
    else input.blur();
  }
  input.onfocus=()=>expand(true);
  toggle.onclick=()=>expand(false);
  panel.onkeydown=e=>{if(e.key==="Escape")expand(false);};
  grip.onpointerdown=e=>{
    if(e.button!==0 || !e.isPrimary)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
    grip.setPointerCapture(e.pointerId);
  };
  grip.onpointermove=e=>{
    if(!drag || drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.moved && Math.hypot(dx,dy)<7)return;
    drag.moved=true;
    panel.style.translate=dx+"px "+dy+"px";
  };
  function finish(e){
    if(!drag || drag.id!==e.pointerId)return;
    if(drag.moved && e.type==="pointerup"){
      const edge=e.clientX<innerWidth*.3?"left":e.clientX>innerWidth*.7?"right":"bottom";
      position(edge);

    }
    panel.style.translate="";
    drag=null;
  }
  grip.onpointerup=grip.onpointercancel=toggle.onlostpointercapture=finish;
  function message(text,role){
    const item=el("p","ac-"+role,text);
    log.append(item);log.scrollTop=log.scrollHeight;
  }
  function displayTable(data){
    const wrap=el("div","ac-table"),table=el("table");
    const head=table.createTHead().insertRow();
    for(const col of data.columns)head.append(el("th","",col));
    const tbody=table.createTBody();
    for(const values of data.rows){
      const row=tbody.insertRow();
      for(const val of values)row.insertCell().textContent=val??"—";
    }
    wrap.append(table);log.append(wrap);
    if(!data.rows.length)message("No matching rows.","reply");
    if(data.truncated)message("Showing the first "+data.rows.length+" rows.","reply");
  }
  function draftTags(text){
    const result=[];
    for(const [pattern,label] of [
      [/\bpenthouses?\b/i,"Penthouses"],[/\bapartments?\b/i,"Apartments"],
      [/\bmaisonettes?\b/i,"Maisonettes"],[/\bstudios?\b/i,"Studios"],
      [/\b(?:pagkrati|pangrati|pagrati)\b|παγκράτι/i,"Pagkrati"],[/\bmets\b|μετς/i,"Mets"]
    ])if(pattern.test(text))result.push(label);
    const amount="(?:€\\s*)?([0-9]+(?:[.,][0-9]+)*\\s*[km]?)(?:\\s*(?:€|euros?))?";
    const range=text.match(new RegExp("(?:between|from)\\s+"+amount+"\\s*(?:and|to|[-–])\\s*"+amount,"i"));
    const format=v=>"€"+v.replace(/\s/g,"").toLowerCase();
    if(range)result.push("Price "+format(range[1])+"–"+format(range[2]));
    else{
      for(const [words,op] of [["up to|at most|no more than|<=","≤"],["under|below|less than|<","<"],["at least|>=","≥"],["over|above|more than|>",">"]]){
        const m=text.match(new RegExp("(?:"+words+")\\s*"+amount,"i"));
        if(m && /[€km]|euro/i.test(m[0]) && !result.some(t=>t.startsWith("Price "+op)))result.push("Price "+op+" "+format(m[1]));
      }
    }
    const beds=text.match(/\b(\d+)\s*(?:bedrooms?|beds?)\b/i);
    if(beds)result.push(beds[1]+" bedrooms");
    return result;
  }
  function renderTags(){
    const chips=applied.map(({label,id})=>{
      const chip=makeButton(label+" ×",()=>submit("",id),"ac-chip");
      chip.disabled=!!pending;
      chip.setAttribute("aria-label","Remove "+label);
      return chip;
    });
    for(const label of draftTags(input.value)){
      if(!applied.some(t=>t.label.toLowerCase()===label.toLowerCase())){
        const chip=el("span","ac-chip draft",label);chip.title="Draft filter";chips.push(chip);
      }
    }
    tags.replaceChildren(...chips);
    input.style.height="auto";input.style.height=Math.min(input.scrollHeight,106)+"px";
  }
  input.oninput=renderTags;
  form.onsubmit=event=>{event.preventDefault();submit(input.value.trim());};
  async function submit(request,remove=null){
    if((remove===null && request.length<2) || pending)return;
    const current=new AbortController();
    pending=current;send.disabled=true;if(remove===null){input.value="";message(request,"question");}renderTags();
    status.textContent="Searching…";
    try{
      const response=await fetch("/api/ai-search/chat",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({request,conversation,remove_tag:remove}),signal:current.signal});
      if(response.status===410)conversation=null;
      if(!response.headers.get("Content-Type")?.includes("application/json"))throw Error("Chat is temporarily unavailable.");
      const data=await response.json();
      if(!response.ok)throw Error(data.error || "Search failed.");
      conversation=data.conversation;
      if(data.intent==="full_market"){applied=[];applyChatRows(null);}
      else if(data.intent==="search"){
        applied=data.tags.map((label,i)=>({label,id:data.tag_ids[i]}));
        applyChatRows(data.listings);
        if(!byId("bounds").checked && clusters.getBounds().isValid())byId("fit-map").click();
        message(data.filters.join(" · ")+" — "+number.format(visible.length)+" shown"+(data.truncated?" from a limited sample.":"."),"reply");
      }else if(data.intent==="table"){
        message(data.filters.join(" · "),"reply");displayTable(data);
      }else if(data.message)message(data.message,"reply");
      if(data.operation)await analyseListingSample(log,visible,data.operation,data.measure);
      log.scrollTop=log.scrollHeight;status.textContent="";
    }catch(error){
      if(!current.signal.aborted){status.textContent=error.message;if(remove===null && !input.value)input.value=request;}
    }finally{if(pending===current){pending=null;send.disabled=false;renderTags();}}
  };
  input.onkeydown=e=>{
    if(e.key==="Enter" && !e.shiftKey && !e.isComposing){e.preventDefault();form.requestSubmit();}
  };
  byId("filters").addEventListener("reset",()=>{
    pending?.abort();pending=null;conversation=null;chatRows=null;send.disabled=false;
    input.value="";applied=[];renderTags();log.replaceChildren();status.textContent="";
  });
})();
