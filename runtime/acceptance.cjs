'use strict';
const fs=require('node:fs'),path=require('node:path');
const fail=message=>{throw Error(message)};
const local=name=>typeof name==='string'&&/^[\w.-]+(?:\/[\w.-]+)*$/.test(name)&&!name.split('/').some(p=>p==='.'||p==='..');
function validate(c,{real,digest,inside}){
 const a=c.acceptance;
 if(a?.schema!==1||a.dependencyMode!=='explicit-reviewed'||!a.assets||Array.isArray(a.assets)||!a.dependencies||
    !Array.isArray(a.cases)||!a.cases.length||new Set(a.cases).size!==a.cases.length||a.cases.some(name=>typeof name!=='string'||!name.trim()||/[\r\n]/.test(name)))fail('Complete approved acceptance assets, dependency manifest and named cases required');
 for(const [file,sha] of Object.entries(a.assets)){
  if(!local(file)||!/^([A-F0-9]{64})$/.test(sha)||!inside(c.projectRoot,real(path.resolve(c.projectRoot,file))))fail('Invalid acceptance asset: '+file);
 }
 const entries=c.checkArgs.slice(1);
 if(entries.some(file=>!Object.hasOwn(a.assets,file)))fail('Every approved test entry must be an acceptance asset');
 const visited=new Set();
 function visit(file){
  if(visited.has(file))return;visited.add(file);
  if(!Object.hasOwn(a.assets,file))fail('Unbound acceptance dependency: '+file);
  if(!/\.[cm]?js$/.test(file))return;
  const declared=a.dependencies[file];
  if(!declared||!Array.isArray(declared.assets)||!Array.isArray(declared.implementation)||
     declared.assets.some(name=>!Object.hasOwn(a.assets,name))||declared.implementation.some(name=>!local(name)||Object.hasOwn(a.assets,name)||name.startsWith('.')))fail('Explicit dependency classification required: '+file);
  // A bounded adapter, not a general JavaScript dependency resolver. Dynamic loading,
  // filesystem fixtures, packages and custom harnesses require a separately reviewed adapter.
  const text=fs.readFileSync(real(path.join(c.projectRoot,file)),'utf8');
  if(/\\u(?:\{[0-9a-f]+\}|[0-9a-f]{4})/i.test(text)||/[\[\]`]/.test(text)||
     /\b(?:eval|Function|createRequire|process|globalThis|global|module|arguments|constructor|__proto__|prototype|Reflect|Proxy|WebAssembly|Object|this|fetch|localStorage)\b|\bimport\s*[.(]/.test(text))fail('Unsupported dynamic acceptance harness: '+file);
  const imports=[...text.matchAll(/\brequire\s*\(\s*(['"])([^'"\r\n]+)\1\s*\)|\b(?:from|import)\s*(['"])([^'"\r\n]+)\3/g)].map(m=>m[2]||m[4]);
  const literalRequires=[...text.matchAll(/\brequire\s*\(\s*(['"])[^'"\r\n]+\1\s*\)/g)];
  if(literalRequires.length!==(text.match(/\brequire\b/g)||[]).length)fail('Unsupported computed acceptance dependency: '+file);
  const found=[];
  for(const name of imports){
   if(['node:test','node:assert','node:assert/strict'].includes(name))continue;
   if(!name.startsWith('.'))fail('Unsupported external acceptance dependency: '+name);
   const target=real(path.resolve(c.projectRoot,path.posix.dirname(file),name));
   if(!inside(c.projectRoot,target))fail('Acceptance dependency escapes project');
   const relative=path.relative(c.projectRoot,target).split(path.sep).join('/');
   if(!declared.assets.includes(relative)&&!declared.implementation.includes(relative))fail('Undeclared acceptance dependency: '+relative);
   if(digest(target)===undefined)fail('Missing acceptance dependency');
   found.push(relative);
  }
  if([...declared.assets,...declared.implementation].some(name=>!found.includes(name)))fail('Acceptance dependency manifest does not match imports: '+file);
  for(const name of declared.assets)visit(name);
 }
 for(const file of entries)visit(file);
 if(Object.keys(a.assets).some(file=>!visited.has(file)))fail('Unreachable acceptance verdict asset; dependency review is incomplete');
 return a;
}
function verifyTap(text,a){
 const number=name=>{const m=text.match(new RegExp('^# '+name+' (\\d+)\\s*$','m'));return m?Number(m[1]):null};
 const tests=number('tests'),pass=number('pass');
 if(!/^TAP version 13\r?$/m.test(text)||!tests||pass!==tests||['fail','cancelled','skipped','todo'].some(name=>number(name)!==0))fail('Approved Node cases did not all execute and pass');
 const names=[...text.matchAll(/^# Subtest: (.+)\r?$/gm)].map(m=>m[1].trim());
 for(const name of a.cases){
  if(names.filter(value=>value===name).length!==1||!text.split(/\r?\n/).some(line=>line.startsWith('ok ')&&line.slice(line.indexOf(' - ')+3)===name&&!/ # (?:SKIP|TODO)/.test(line)))fail('Approved acceptance case did not execute: '+name);
 }
 return {tests,pass,cases:a.cases};
}
module.exports={validate,verifyTap};
