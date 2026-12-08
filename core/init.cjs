'use strict';
const fs=require('node:fs'),path=require('node:path');
const {real,inside,digest,read,inventory,fail}=require('./files.cjs');
const {roots}=require('./transaction.cjs');
function init(file){
 const input=read(real(file));
 if(input.schema!==1||!Array.isArray(input.files)||!input.scopeSource||!Array.isArray(input.cases)||!input.cases.length)fail('Initialization recipe incomplete');
 const resolve=p=>real(path.resolve(path.dirname(real(file)),p));
 const source=resolve(input.sourceRoot),working=resolve(input.projectRoot),control=resolve(input.controlRoot),runtime=resolve(input.runtime),scope=resolve(input.scopeSource);
 const paths=[source,working,control,runtime];
 for(const [i,p] of paths.entries())for(const q of paths.slice(i+1))if(inside(p,q)||inside(q,p))fail('Overlapping project/control/runtime roots');
 if(fs.existsSync(control)||fs.existsSync(working))fail('Initialization requires fresh control and workspace paths');
 const configFile=path.join(control,'batch.json'),asset=path.join(control,'cases.json'),sourceFiles=inventory(source,n=>n==='.git');
 if(JSON.stringify([...input.files].sort())!==JSON.stringify(Object.keys(sourceFiles).sort())||input.files.some(n=>/(?:^|\/)(?:\.env(?:\.|$)|auth\.json$|id_(?:rsa|ed25519)$)|\.(?:pem|pfx|key)$/i.test(n)))fail('Review and enumerate the project files before copying; credential-like paths refused');
 const host={runtime,gitDirectory:resolve(input.host.gitDirectory)};
 for(const key of ['node','pwsh','codex',...(input.adapter==='python-json'?['python']:[])]){
  host[key]=resolve(input.host[key]);host[key+'Sha256']=digest(host[key]);
 }
 const bound=Object.fromEntries((input.protectedInputs||[]).map(n=>[n,sourceFiles[n]]));
 if(!sourceFiles[input.spec]||Object.values(bound).some(v=>!v))fail('Missing proposed protected input');
 const c={schema:2,verificationOnly:input.verificationOnly===true,projectRoot:working,controlRoot:control,approvalSource:scope,approvalSourceSha256:digest(scope),host,remote:false,publish:false,allowLocalCommit:false,writePaths:input.writePaths,units:input.units,context:input.context,spec:{path:input.spec,sha256:sourceFiles[input.spec]},protectedInputs:input.protectedInputs||[],inputHashes:bound,limits:{topLevelCalls:8,totalWallSeconds:7200,singleWallSeconds:1800,repairRounds:2,...input.limits},transaction:{sourceRoot:source,baseline:sourceFiles,promotePaths:input.promotePaths},verification:{adapter:input.adapter,entry:input.entry,asset:'cases.json',version:input.version,timeoutSeconds:15,cases:input.cases.map(x=>x.id)},acceptance:{assets:{}},checkArgs:[],nativeRuntimePaths:input.nativeRuntimePaths||[]};
 if(input.localGit){
  if(input.allowLocalCommit!==true)fail('Explicit local commit authority required');
  c.localGit=input.localGit;
  c.allowLocalCommit=true;
 }
 roots({...c,configFile});
 fs.mkdirSync(control,{recursive:true});fs.writeFileSync(asset,JSON.stringify({schema:1,cases:input.cases},null,2)+'\n',{flag:'wx'});c.verification.assetSha256=digest(asset);
 fs.writeFileSync(configFile,JSON.stringify(c,null,2)+'\n',{flag:'wx'});
 return {status:'DRAFT',configFile,sha256:digest(configFile),scopeSource:scope};
}
module.exports={init};
