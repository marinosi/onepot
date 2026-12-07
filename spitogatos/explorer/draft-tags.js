export function draftTags(text){
    const result=[];
    for(const [pattern,label] of [
      [/\bpenthouses?\b/i,"Penthouses"],[/\bapartments?\b/i,"Apartments"],
      [/\bmaisonettes?\b/i,"Maisonettes"],[/\bstudios?\b/i,"Studios"],
      [/\b(?:pagkrati|pangrati|pagrati)\b|παγκράτι/i,"Pagkrati"],[/\bmets\b|μετς/i,"Mets"]
    ])if(pattern.test(text))result.push(label);
    const amount="(?:€\\s*)?([0-9]+(?:[.,][0-9]+)*\\s*[km]?)(?:\\s*(?:€|euros?))?";
    const range=text.match(new RegExp("(?:between|from)\\s+"+amount+"\\s*(?:and|to|[-–])\\s*"+amount,"i"));
    const format=v=>"€"+v.replace(/\s/g,"").toLowerCase();
    const priced=m=>/[€]|\d\s*[km]\b|euros?/i.test(m) || /\d{4}/.test(m);
    if(range && priced(range[0]))result.push("Price "+format(range[1])+"–"+format(range[2]));
    else{
      for(const [words,op] of [["up to|at most|no more than|<=","≤"],["under|below|less than|<","<"],["at least|>=","≥"],["over|above|more than|>",">"]]){
        const m=text.match(new RegExp("(?:"+words+")\\s*"+amount,"i"));
        if(m && priced(m[0]) && !result.some(t=>t.startsWith("Price "+op)))result.push("Price "+op+" "+format(m[1]));
      }
    }
    const beds=text.match(/\b(\d+)\s*(?:bedrooms?|beds?)\b/i);
    if(beds)result.push(beds[1]+" bedrooms");
    return result;
  }
