"use strict";
const analyseListingSample=(()=>{
  const measures={
    asking_price:["Asking price (€)",r=>r.price>0?r.price:null],
    price_per_m2:["Asking price (€/m²)",r=>r.price>0 && r.area>0?r.price/r.area:null],
    size_m2:["Floor area (m²)",r=>r.area>0?r.area:null],
    beds:["Bedrooms",r=>r.beds]
  };
  let library;
  function loadPlotly(){
    if(!library)library=new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.src="/vendor/plotly-basic.min.js";
      script.onload=()=>resolve(window.Plotly);
      script.onerror=()=>{library=null;script.remove();reject(Error("The chart library could not load. Try again."));};
      document.head.append(script);
    });
    return library;
  }
  async function analyse(output, rows, operation, measure){
    if(operation==="count"){
      output.append(el("p","",number.format(rows.length)+" listings in this sample."));
      return;
    }
    const [label,read]=measures[measure];
    const values=rows.map(read).filter(Number.isFinite).sort((a,b)=>a-b);
    const n=values.length;
    output.append(el("p","muted",label+" · "+number.format(n)+" usable values from "+number.format(rows.length)+" listings"));
    if(!n)return;
    if(operation==="summary"){
      const median=(values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2;
      output.append(el("p","","Mean "+number.format(values.reduce((a,b)=>a+b,0)/n)+" · Median "+number.format(median)));
      return;
    }
    const plot=await loadPlotly();
    const chart=el("div","cell-chart");
    output.append(chart);
    const cdf=operation==="cdf";
    let trace={type:"histogram",x:values,marker:{color:"#91d6be"}};
    if(cdf){
      const x=[values[0]],y=[0];
      values.forEach((v,i)=>{if(i===n-1 || v!==values[i+1]){x.push(v);y.push((i+1)/n);}});
      trace={type:"scatter",mode:"lines",x,y,line:{shape:"hv",color:"#91d6be"},hovertemplate:"%{x:,.2f} · %{y:.1%}<extra></extra>"};
    }
    await plot.newPlot(chart,[trace],{height:270,autosize:true,margin:{l:55,r:18,b:50,t:26},
      paper_bgcolor:"#1b2024",plot_bgcolor:"#1b2024",font:{color:"#d9e5df"},
      xaxis:{title:{text:label}},yaxis:cdf?{title:{text:"Cumulative share"},tickformat:".0%",range:[0,1.02]}:{title:{text:"Listings"}}},
      {responsive:true,displaylogo:false});
  }
  return analyse;
})();
