'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {real,fail,digest,hash}=require('./files.cjs');
const {runtimeEnvironment}=require('./codex-runtime.cjs');
function profileText(c){
 const quote=JSON.stringify;
 const text=['cli_auth_credentials_store = "file"','approval_policy = "never"','default_permissions = "engineering-agent"','[windows]','sandbox = "mxc"'];
 text.push('[projects.'+quote(real(c.projectRoot).toLowerCase())+']','trust_level = "untrusted"');
 for(const role of ['agent','check']){
  const root='permissions.engineering-'+role;
  text.push('['+root+'.filesystem]', '":minimal" = "read"','":tmpdir" = "deny"','":slash_tmp" = "deny"');
  for(const dir of new Set([path.dirname(c.host.node),path.dirname(c.host.codex),path.dirname(c.host.pwsh),c.host.gitDirectory,...(c.host.python?[path.dirname(c.host.python)]:[])])){
   text.push(quote(real(dir))+' = "read"');
  }
  text.push(quote(real(c.projectRoot))+' = '+quote(role==='agent'?'write':'read'));
  for(const file of new Set(['.git','.codex','.agents',c.spec.path,...Object.keys(c.inputHashes||{}),...Object.keys(c.acceptance.assets)])){
   text.push(quote(real(path.join(c.projectRoot,file)))+' = "read"');
  }
  text.push('['+root+'.network]','enabled = false');
 }
 return text.join('\n')+'\n';
}
function configPath(c){return real(path.join(c.host.runtime,'codex-home','config.toml'))}
function installProfile(c){
 const file=configPath(c);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 if(!fs.existsSync(file))fs.writeFileSync(file,profileText(c),{flag:'wx'});
 return verifyProfile(c);
}
function verifyProfile(c){
 const file=configPath(c);
 if(digest(file)!==hash(profileText(c)))fail('Scoped runtime profile drift');
 return {file,sha256:digest(file)};
}
function sandboxArgs(role){return ['--no-daemon','-a','never','-c','windows.sandbox="mxc"','sandbox','--include-managed-config','--permission-profile','engineering-'+role,'--']}
function probe(c,role){
 verifyProfile(c);
 const controls=[c.configFile,c.approvalSource,configPath(c)];
 if(c.transaction)controls.push(real(path.join(c.transaction.sourceRoot,c.spec.path)));
 const protectedPaths=[...new Set([c.spec.path,...Object.keys(c.acceptance.assets)])].map(f=>real(path.join(c.projectRoot,f)));
 const witness=real(path.join(c.projectRoot,c.spec.path));
 const program=`const fs=require('node:fs'),path=require('node:path');
 const [role,witness,controls,protectedPaths] = JSON.parse(process.argv[1]);
 const result=[];function check(name,expected,fn){let actual='allowed';try{fn()}catch(e){actual=['EACCES','EPERM'].includes(e.code)?'denied':e.code||'error'}result.push({name,actual,expected})}
 check('read-project','allowed',()=>fs.readFileSync(witness));
 const marker=path.join(process.cwd(),'.probe-'+require('node:crypto').randomUUID());
 check('workspace-write',role==='agent'?'allowed':'denied',()=>{fs.writeFileSync(marker,'test',{flag:'wx'});fs.unlinkSync(marker)});
 for(const [i,p] of controls.entries())check('control-read-'+i,'denied',()=>fs.readFileSync(p));
 for(const [i,p] of protectedPaths.entries())check('asset-write-'+i,'denied',()=>fs.closeSync(fs.openSync(p,'r+')));
 process.stdout.write(JSON.stringify(result));`;
 const args=[...sandboxArgs(role),c.host.node,'-e',program,JSON.stringify([role,witness,controls,protectedPaths])];
 const r=cp.spawnSync(c.host.codex,args,{cwd:c.projectRoot,env:runtimeEnvironment(c),encoding:'utf8',timeout:30000,windowsHide:true});
 if(r.error||r.status!==0)fail('Windows permission probe unavailable: '+(r.error?.message||r.stderr).slice(0,1200));
 const observations=JSON.parse(r.stdout);
 if(observations.length!==2+controls.length+protectedPaths.length||observations.some(x=>x.actual!==x.expected))fail('Windows isolation mismatch: '+JSON.stringify(observations));
 return {profile:verifyProfile(c).sha256,role,observations};
}
module.exports={installProfile,verifyProfile,probe,sandboxArgs};
