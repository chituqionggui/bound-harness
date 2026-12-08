'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex').toUpperCase();
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const digest=p=>hash(fs.readFileSync(p));
function atomic(p,v){const t=p+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(t,JSON.stringify(v,null,2)+'\n',{flag:'wx'});const f=fs.openSync(t,'r+');try{fs.fsyncSync(f)}finally{fs.closeSync(f)};fs.renameSync(t,p)}
function fail(message){throw Error(message)}
function inside(root,p){const r=path.relative(root,p);return !r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r)}
function real(input){
 const full=path.resolve(input),root=path.parse(full).root;
 let current=root;
 for(const name of path.relative(root,full).split(path.sep).filter(Boolean)){
  current=path.join(current,name);
  let stat;try{stat=fs.lstatSync(current)}catch(error){if(error.code==='ENOENT')continue;throw error}
  if(stat.isSymbolicLink()||(current===full&&fs.realpathSync.native(current).toLowerCase()!==current.toLowerCase()))fail('Reparse/symlink path refused: '+current);
 }
 return full;
}
function inventory(root,skip=()=>false){
 const files=Object.create(null);
 function walk(directory){
  for(const entry of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
   const file=path.join(directory,entry.name);
   const relative=path.relative(root,file).split(path.sep).join('/');
   if(skip(relative))continue;
   const stat=fs.lstatSync(file);
   if(stat.isSymbolicLink()||stat.isFile()&&stat.nlink!==1)fail('Linked project entry refused: '+relative);
   if(stat.isDirectory())walk(file);
   else if(stat.isFile()&&!stat.isSymbolicLink())files[relative]=digest(file);
   else fail('Unsupported project entry: '+relative);
  }
 }
 walk(root);
 return files;
}

module.exports={hash,read,digest,atomic,fail,inside,real,inventory};
