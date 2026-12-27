'use strict';
const fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
function setup(out){
  fs.mkdirSync(out,{mode:0o700});
  const file=path.join(out,'catalog.sqlite'),db=new DatabaseSync(file);
  try{db.exec("CREATE TABLE books(title TEXT NOT NULL); INSERT INTO books VALUES('IRON in practice'),('IRON in practice'),('Foundry guide');");}finally{db.close();}
  fs.copyFileSync(path.join(__dirname,'catalog.iron'),path.join(out,'catalog.iron'),fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(out,'services.json'),JSON.stringify({format:'IRON-SERVICES/1',database:{file:'catalog.sqlite',statements:{matches:{kind:'read',sql:'SELECT count(*) AS matches FROM books WHERE title=?'}}}},null,2)+'\n',{flag:'wx'});
}
if(require.main===module){try{if(process.argv.length!==3)throw Error('Usage: node apps/foundry-service/setup.js NEW_DIRECTORY');setup(process.argv[2]);}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={setup};
