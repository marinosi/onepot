"use strict";
(()=>{
  const schema=["id TEXT","neighbourhood TEXT","property_type TEXT","beds INTEGER","size_m2 REAL","floor_level REAL","built_year INTEGER","building_age INTEGER","advertised_top_floor INTEGER","asking_price REAL","ask_per_m2 REAL","estimated_ask REAL","ask_gap_pct REAL","similarity_score REAL"];
  const examples={
    browse:"SELECT id, neighbourhood, property_type, beds, size_m2,\n       asking_price, ROUND(ask_per_m2) AS eur_per_m2\nFROM listings\nORDER BY asking_price IS NULL, asking_price;",
    quartile:"WITH flats AS (\n  SELECT * FROM listings\n  WHERE property_type = 'Apartment' AND beds = 2 AND ask_per_m2 IS NOT NULL\n), ranked AS (\n  SELECT *, PERCENT_RANK() OVER (ORDER BY ask_per_m2) AS price_rank FROM flats\n)\nSELECT id, neighbourhood, size_m2, asking_price, ROUND(ask_per_m2) AS eur_per_m2\nFROM ranked WHERE price_rank <= 0.25 ORDER BY ask_per_m2;",
    summary:"SELECT neighbourhood, COUNT(*) AS listings,\n       ROUND(AVG(ask_per_m2)) AS mean_eur_per_m2\nFROM listings GROUP BY neighbourhood ORDER BY listings DESC;"
  };
  const editor=byId("sql-text");
  editor.value=examples.browse;
  byId("sql-columns").textContent=schema.join(", ");
  let worker=null,timer=null,result=null,shown=0;
  function stop(){
    clearTimeout(timer);
    worker?.terminate();
    worker=null;
    byId("sql-run").disabled=!feed;
    byId("sql-stop").hidden=true;
  }
  function reset(){
    stop();
    result=null;shown=0;
    byId("sql-results").replaceChildren();
    byId("sql-more").hidden=true;
  }
  function scope(){
    const hadResults=!!worker || !!result;
    reset();
    byId("sql-scope").textContent="listings · "+number.format(matches.length)+" rows · "+(aiSelection?"AI search"+(market.polygon?" · Drawn area":""):marketName(market))+(reference?" · similarity filter":"")+(byId("top-only").checked?" · top-floor filter":"")+(rangeRanks?" · selected CDF range":"");
    byId("sql-status").textContent=hadResults?"Selection changed. Run the query for these listings.":"";
  }
  function appendRows(){
    const body=byId("sql-results").querySelector("tbody");
    const page=result.rows.slice(shown,shown+50);
    for(const values of page){
      const tr=el("tr");
      values.forEach((value,index)=>{
        const cell=el("td");
        const r=result.columns[index]==="id" && byListing.get(String(value));
        if(r)cell.append(makeButton(String(value),()=>{
          choose(r,true);byId("brief").scrollIntoView({block:"start"});
        }));
        else cell.textContent=value===null?"NULL":String(value);
        tr.append(cell);
      });
      body.append(tr);
    }
    shown+=page.length;
    byId("sql-more").hidden=shown>=result.rows.length;
  }
  function run(){
    if(!feed)return;
    reset();
    const query=editor.value.trim();
    if(!query){byId("sql-status").textContent="Enter a query.";return;}
    try{
      worker=new Worker("/worksheet-worker.js");
      const active=worker;
      worker.onmessage=({data})=>{
        if(active!==worker)return;
        stop();
        if(data.error){byId("sql-status").textContent=data.error;return;}
        result=data;
        const table=el("table"),head=table.createTHead().insertRow();
        for(const col of data.columns)head.append(el("th","",col));
        table.createTBody();byId("sql-results").append(table);
        appendRows();
        byId("sql-status").textContent=data.truncated?"First 1,000 result rows. Narrow your query to see more.":number.format(data.rows.length)+" result rows.";
      };
      worker.onerror=()=>{if(worker===active){stop();byId("sql-status").textContent="The SQL engine could not complete the query."; }};
      const year=Number(feed.scraped_at.slice(0,4));
      const rows=matches.map(r=>{
        const f=evidence(r);
        return [r.id,r.location,propertyType(r),r.beds,r.area,f.floor,f.age,f.age!=null?year-f.age:null,
          f.top?1:null,r.price>0?r.price:null,unitAsk(r),valuation?.rows[r.id]?.[0],askGap(r),scores.get(r.id)].map(v=>v??null);
      });
      byId("sql-status").textContent="Running query…";byId("sql-stop").hidden=false;
      worker.postMessage({schema,rows,query});
      timer=setTimeout(()=>{stop();byId("sql-status").textContent="Query stopped after 20 seconds.";},20000);
    }catch(e){stop();byId("sql-status").textContent=e.message;}
  }
  document.addEventListener("desk-selection",scope);
  if(market)scope();
  byId("open-sheet").onclick=()=>{
    const panel=byId("worksheet");panel.open=true;panel.scrollIntoView({block:"start"});editor.focus({preventScroll:true});
  };
  byId("sql-example").onchange=e=>{reset();editor.value=examples[e.target.value];byId("sql-status").textContent="";};
  byId("sql-run").onclick=run;
  byId("sql-stop").onclick=()=>{stop();byId("sql-status").textContent="Query cancelled.";};
  byId("sql-more").onclick=appendRows;
  editor.onkeydown=e=>{if(e.key==="Enter" && (e.ctrlKey||e.metaKey)){e.preventDefault();run();}};
})();

(()=>{
  const form=byId("ai-search-form");
  const input=byId("ai-search-request");
  const status=byId("ai-status");
  const generate=byId("ai-prepare");
  const run=byId("ai-run");
  const preview=byId("ai-preview");
  const clear=byId("ai-clear");
  let plan=null, requestVersion=0;

  async function post(path,body){
    const response=await fetch("/api/ai-search/"+path,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify(body)
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"AI search is temporarily unavailable.");
    return data;
  }

  function clearPreview(){
    requestVersion++;
    plan=null;
    run.hidden=true;
    preview.hidden=true;
  }

  function clearSearch(){
    const hadSelection=!!aiSelection;
    clearPreview();
    input.value="";
    status.textContent="";
    clear.hidden=true;
    if(hadSelection)setAISelection(null);
  }
  clear.addEventListener("click",clearSearch);
  document.addEventListener("desk-clear-search",clearSearch);
  input.addEventListener("input",()=>{
    clearPreview();
    status.textContent="";
  });

  form.addEventListener("submit",async event=>{
    event.preventDefault();
    clearPreview();
    const version=requestVersion;
    clear.disabled=generate.disabled=input.readOnly=true;
    status.textContent="Preparing query…";
    try{
      const data=await post("prepare",{request:input.value});
      if(version!==requestVersion)return;
      if(data.intent!=="search"){
        status.textContent=data.message;
        return;
      }
      plan=data.plan;
      byId("ai-query").textContent=data.sql;
      byId("ai-parameters").textContent=data.parameters.map((value,index)=>
        "$"+(index+1)+" = "+JSON.stringify(value)).join(" · ");
      preview.hidden=false;
      preview.open=true;
      run.hidden=false;
      status.textContent="Ready to run against the full listings database.";
    }catch(error){
      if(version===requestVersion)status.textContent=error.message;
    }finally{
      clear.disabled=generate.disabled=input.readOnly=false;
    }
  });

  run.addEventListener("click",async ()=>{
    if(!plan)return;
    const version=requestVersion;
    clear.disabled=run.disabled=generate.disabled=input.readOnly=true;
    status.textContent="Running on bacon…";
    try{
      const data=await post("run",{plan});
      if(version!==requestVersion)return;
      setAISelection(data.listings);
      clear.hidden=false;
      preview.open=false;
      status.textContent=data.truncated
        ?"The first "+number.format(data.listings.length)+" results are on the map and in the listings below. Add filters to narrow the search."
        :number.format(data.listings.length)+" matching listings.";
    }catch(error){
      if(version===requestVersion)status.textContent=error.message;
    }finally{
      clear.disabled=run.disabled=generate.disabled=input.readOnly=false;
    }
  });
})();
