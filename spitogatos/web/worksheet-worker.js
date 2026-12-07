"use strict";
importScripts("/vendor/sql-asm.js");

self.onmessage=async ({data})=>{
  let db;
  try{
    const SQL=await initSqlJs();
    db=new SQL.Database();
    db.run("CREATE TABLE listings ("+data.schema.join(",")+")");
    db.run("BEGIN");
    const insert=db.prepare("INSERT INTO listings VALUES ("+data.schema.map(()=>"?").join(",")+")");
    for(const row of data.rows)insert.run(row);
    insert.free();
    db.run("COMMIT");
    db.run("PRAGMA query_only=ON");
    const it=db.iterateStatements(data.query);
    const {value:stmt}=it.next();
    if(!stmt || !/^\s*(SELECT|WITH)\b/i.test(stmt.getSQL()))throw Error("Enter one SELECT or WITH query.");
    const columns=stmt.getColumnNames(), rows=[];
    let truncated=false;
    while(stmt.step()){
      if(rows.length===1000){truncated=true;break;}
      rows.push(stmt.get());
    }
    if(!it.next().done)throw Error("Run one statement at a time.");
    self.postMessage({columns,rows,truncated});
  }catch(error){self.postMessage({error:error.message || String(error)});}
  finally{db?.close();}
};
