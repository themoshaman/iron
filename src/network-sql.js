'use strict';
const fs=require('node:fs'),path=require('node:path');
const J=require('./network-json');
function validateDatabase(config,base){
  if(!config||typeof config!=='object'||Array.isArray(config)||typeof config.file!=='string'||!config.statements||Array.isArray(config.statements)||typeof config.statements!=='object'||Object.keys(config).some(k=>!['file','statements','write'].includes(k))||config.write!==undefined&&typeof config.write!=='boolean')throw Error('Invalid database profile.');
  const file=fs.realpathSync(path.resolve(base,config.file));
  if(!fs.statSync(file).isFile())throw Error('Database must be an existing file.');
  // Existing idle rollback-journal DB only. A WAL or hot journal can create or
  // recover sidecar state merely by opening; that is not a compile-time grant.
  const header=Buffer.alloc(100),fd=fs.openSync(file,'r');
  try{if(fs.readSync(fd,header)!==100||header.subarray(0,16).toString('binary')!=='SQLite format 3\0'||header[18]!==1||header[19]!==1)throw Error('Expected an initialized rollback-journal SQLite database.');}finally{fs.closeSync(fd);}
  if(['-wal','-shm','-journal'].some(ext=>fs.existsSync(file+ext)))throw Error('Database has live/recovery sidecars; use an idle rollback-journal copy.');
  const statements=Object.create(null);
  for(const [alias,spec] of Object.entries(config.statements)){
    if(!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(alias)||!spec||typeof spec!=='object'||Object.keys(spec).some(k=>!['kind','sql'].includes(k))||!['read','write'].includes(spec.kind)||typeof spec.sql!=='string'||spec.sql.length>4096)throw Error('Invalid SQL statement profile.');
    if(spec.kind==='write'&&!config.write)throw Error('Write statement requires explicit database write grant.');
    statements[alias]=Object.freeze({kind:spec.kind,sql:spec.sql});
  }
  if(!Object.keys(statements).length||Object.keys(statements).length>128)throw Error('Expected 1–128 named SQL statements.');
  return Object.freeze({file,write:config.write===true,statements:Object.freeze(statements)});
}
function openDatabase(config,{validateOnly=false}={}){
  const {DatabaseSync,constants:C}=require('node:sqlite');
  const {file}=config;
  const db=new DatabaseSync(file,{readOnly:validateOnly||config.write!==true,allowExtension:false,enableForeignKeyConstraints:true,timeout:2000});
  const specs=new Map(), safeFunctions=new Set(['abs','avg','coalesce','count','glob','hex','ifnull','iif','instr','json','json_array','json_extract','json_object','json_type','length','like','lower','ltrim','max','min','nullif','replace','round','rtrim','substr','sum','total','trim','typeof','unicode','upper']);
  let closed=false;
  function prepare(alias,spec){
    if(!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(alias)||!spec||typeof spec!=='object'||Object.keys(spec).some(k=>!['kind','sql'].includes(k))||!['read','write'].includes(spec.kind)||typeof spec.sql!=='string'||spec.sql.length>4096)throw Error('Invalid SQL statement profile.');
    const write=spec.kind==='write';
    if(write&&!config.write)throw Error('Write statement requires explicit database write grant.');
    // Limit statement grammar to single read or DML; schema and connection mutation denied.
    if(write?!/^\s*(insert\s+into|update|delete\s+from)\b/i.test(spec.sql):!/^\s*select\b/i.test(spec.sql))throw Error('Only a single SELECT or explicitly granted INSERT/UPDATE/DELETE statement is allowed.');
    const readActions=new Set([C.SQLITE_SELECT,C.SQLITE_READ,C.SQLITE_RECURSIVE]);
    const writeAction=write?(/^\s*insert/i.test(spec.sql)?C.SQLITE_INSERT:/^\s*update/i.test(spec.sql)?C.SQLITE_UPDATE:C.SQLITE_DELETE):null;
    let mutationSeen=false;
    db.setAuthorizer((action,a,b,database,trigger)=>{
      if(trigger)return C.SQLITE_DENY; // no implicit trigger execution in this adapter
      if(action===C.SQLITE_FUNCTION)return safeFunctions.has(String(b).toLowerCase())?C.SQLITE_OK:C.SQLITE_DENY;
      if(database&&database!=='main')return C.SQLITE_DENY;
      if(action===C.SQLITE_READ&&String(a).toLowerCase().startsWith('sqlite_'))return C.SQLITE_DENY;
      if(readActions.has(action))return C.SQLITE_OK;
      if(write&&action===writeAction&&typeof a==='string'&&!a.toLowerCase().startsWith('sqlite_')){mutationSeen=true;return C.SQLITE_OK;}
      return C.SQLITE_DENY;
    });
    const stmt=db.prepare(spec.sql);
    if(spec.sql.slice(stmt.sourceSQL.length).trim())throw Error('Multiple SQL statements are not permitted.');
    if(write&&!mutationSeen)throw Error('Expected an explicitly authorized mutation.');
    if(write&&stmt.columns().length)throw Error('Use a read statement for returned rows; write RETURNING is unsupported.');
    stmt.setReadBigInts(true);
    stmt.setAllowBareNamedParameters(false);
    stmt.setAllowUnknownNamedParameters(false);
    specs.set(alias,{kind:spec.kind,stmt});
  }
  try{
    db.exec('PRAGMA trusted_schema=OFF;');
    if(typeof db.enableDefensive==='function')db.enableDefensive(true);
    // Prepare separately on invocation so reprepare triggers the correct authorization too.
    for(const [alias,spec] of Object.entries(config.statements)){prepare(alias,spec);specs.get(alias).stmt.close?.();}
    if(!specs.size)throw Error('At least one named SQL statement is required.');
  }catch(e){db.close();throw e;}

  function resultValue(v){
    if(typeof v==='bigint'){const n=Number(v);if(!Number.isSafeInteger(n))throw Error('SQL integer outside exact JSON range.');return n;}
    if(v===null||typeof v==='string'||typeof v==='number'&&Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v)))return v;
    throw Error('Unsupported SQL result type; BLOB results require a host-owned conversion.');
  }
  function run(kind,[alias,raw]){
    if(closed)throw Error('Database closed.');
    if(!specs.has(alias)||specs.get(alias).kind!==kind)throw Error('SQL statement not granted for this operation.');
    const a=params(raw);
    prepare(alias,config.statements[alias]);const {stmt}=specs.get(alias);
    try{
      if(kind==='write'){const r=stmt.run(...a);const n=Number(r.changes);if(!Number.isSafeInteger(n))throw Error('SQLite change count outside exact range.');return n;}
      const rows=[];
      const columns=stmt.columns().map(c=>c.name);
      if(new Set(columns).size!==columns.length)throw Error('Duplicate SQL column name; use explicit aliases.');
      for(const row of stmt.iterate(...a)){
        if(rows.length>=128)throw Error('SQL row limit exceeded.');
        const out=Object.create(null);
        for(const key of columns)out[key]=resultValue(row[key]);
        rows.push(out);J.encode(rows);
      }
      return J.encode(rows);
    }finally{stmt.close?.();}
  }
  const result={handlers:{'SQLite.query':a=>run('read',a),'SQLite.exec':a=>run('write',a)},close(){if(!closed){closed=true;db.close();}}};
  if(validateOnly)result.close();
  return result;
}
function params(s){
  const a=J.parse(s);
  if(!Array.isArray(a)||a.length>128||a.some(v=>v!==null&&!['number','string'].includes(typeof v)))throw Error('Expected a JSON array of scalar SQL parameters (null, number, text).');
  return a.map(v=>Number.isSafeInteger(v)?BigInt(v):v);
}
module.exports={openDatabase,validateDatabase,params};
