// Deterministic regressions for the independent C review. Only loopback and
// temporary fixtures; the actual gateway, hooks, SQLite and TS mod are exercised.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gatewayFixture } from './stop-gateway-fixture.mjs';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), T = mkdtempSync('/tmp/stop-regressions-');
const CLI = join(ROOT,'mcp-server/remote/cli.js'), HOOK = join(ROOT,'mcp-server/remote/bridge-hook.js');
const json = (p,v) => writeFileSync(p,JSON.stringify(v));
const read = (p,d=null) => { try { return JSON.parse(readFileSync(p,'utf8')); } catch { return d; } };
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const until = async(fn,ms=12000) => { const end=Date.now()+ms; do { const v=await fn(); if(v)return v; await sleep(50); }while(Date.now()<end); return null; };
const exited = p => p.exitCode !== null || p.signalCode !== null;
const children=[], queues=[], failures=[];
function fixture(name) {
  const dir=join(T,name); for(const p of ['', 'bin','home','claude','codex','postbud/work','postbud/mod']) mkdirSync(join(dir,p),{recursive:true});
  writeFileSync(join(dir,'stop-e2e-fixture'),'test');
  const env={PATH:`${dir}/bin:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, STOP_E2E_ROOT:dir,
    NODE_OPTIONS:`--require ${JSON.stringify(join(ROOT,'test/remote-stop-isolation.cjs'))}`, CMCP_REMOTE_DIR:dir,
    CMCP_REMOTE_TEST:'1', CMCP_REMOTE_KEYCHAIN:'0', CMCP_REMOTE_TEST_STORE_KEY:randomBytes(32).toString('hex'),
    CMCP_STATE_DIR:join(dir,'state'), CMCP_CLAUDE_PROJECTS:join(dir,'claude'), CMCP_CODEX_SESSIONS:join(dir,'codex'),
    CMCP_CLAUDE_SETTINGS:join(dir,'home/settings.json'), CMCP_POSTBUD_DIR:join(dir,'postbud'), CMCP_CLAUDE_BIN:join(dir,'bin/claude'),
    CMCP_WHITEBOARD_DIR:join(dir,'board'), CMCP_STATUS_IKON:'0', CMCP_MONITOR_NOTIFY:'0', CLAUDE_CODE_ENTRYPOINT:'cli', CMCP_TEST_TRUST_HOOK:'1'};
  return {dir,env};
}
const base=fixture('base'); Object.assign(process.env,base.env); createRequire(import.meta.url)(join(ROOT,'test/remote-stop-isolation.cjs'));
const {Bridge}=await import('../mcp-server/remote/bridge.js');
const {remoteHold,signPayload}=await import('../mcp-server/remote/state.js');
const identity=await gatewayFixture();
function queue(c) { const b=new Bridge(c.dir);queues.push(b);return b; }
function enable(c,epoch=0) {
  json(join(c.dir,'status.json'),{...identity,stopEpochSeen:epoch,controlSeq:1,terminalUntil:Date.now()+60000});
  json(join(c.dir,'control.json'),signPayload(randomBytes(32),{seq:1,stopEpoch:epoch,remoteEnabled:true,terminalUntil:Date.now()+60000}));
}
function stop(c,epoch=1) { json(join(c.dir,'control.json'),{payload:Buffer.from(JSON.stringify({seq:2,stopEpoch:epoch,remoteEnabled:false,terminalUntil:0})).toString('base64')}); }
const SID='12345678-1234-4234-8234-123456789012', LEGACY='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function approved(b,action='fixture action') {
  b.register({agent:'claude',sessionId:SID,cwd:b.dir,waitMinutes:0});
  const a=b.requestApproval({sessionId:SID,action}); b.decideApproval({id:a.id,decision:'approve',actionSha:a.action_sha,words:'Yes'});
  const d=b.send({sessionId:SID,instruction:action,approvalId:a.id});b.linkApproval(a.id,d.id);return {a,d};
}
async function test(label, fn) {
  if(process.env.STOP_CHECK && !label.includes(process.env.STOP_CHECK)) return;
  try { const {ok,...details}=await fn(); console.log(`${ok?'OK  ':'DUMP'} ${label} ${JSON.stringify(details)}`);if(!ok)failures.push(label); }
  catch(e){ console.log(`DUMP ${label} ${JSON.stringify({error:e.stack})}`);failures.push(label); }
}
function command(c,args,input) {
  const p=spawn(process.execPath,['--no-warnings',...args],{env:c.env,stdio:['pipe','pipe','pipe']});children.push(p);
  let stdout='',stderr='';p.stdout.on('data',d=>stdout+=d);p.stderr.on('data',d=>stderr+=d);p.stdin.end(input||'');
  return new Promise((resolve,reject)=>{p.on('error',reject);p.on('close',code=>resolve({code,stdout,stderr}));});
}
function stubs(c) {
  const live=join(c.dir,'live.json'),calls=join(c.dir,'calls.jsonl');json(live,[]);
  writeFileSync(join(c.dir,'bin/claude'),`#!${process.execPath}
const fs=require('node:fs'),a=process.argv.slice(2),f=${JSON.stringify(live)},log=${JSON.stringify(calls)};
const read=()=>JSON.parse(fs.readFileSync(f,'utf8'));
if(a[0]==='agents'){console.log(JSON.stringify(read()));process.exit(0)}
fs.appendFileSync(log,JSON.stringify(a)+'\\n');
if(a.includes('--bg')){
 const sessionId=a[a.indexOf(a.includes('--resume')?'--resume':'--session-id')+1];
 fs.writeFileSync(f,JSON.stringify([...read(),{sessionId,name:a[a.indexOf('-n')+1],cwd:process.cwd(),kind:'background',status:'idle',pid:400001,startedAt:Date.now()}]));
 // C + K1 (#722, K1 round 2 F2): a postbud start counts only once the NEW postbud has checked the queue, so a started postbud
 // (not a resumed chat) does what a real postbud's mod does first - the real hook's postbud-poll on this fixture's queue
 if(!a.includes('--resume'))require('node:child_process').spawnSync(process.execPath,['--no-warnings',${JSON.stringify(HOOK)},'postbud-poll'],{env:${JSON.stringify(c.env)},stdio:'ignore',timeout:10000});
}else if(a[0]==='stop'){
 const marker=${JSON.stringify(join(c.dir,'fail-once'))};
 if(fs.existsSync(marker)){fs.unlinkSync(marker);process.exit(1)}
 if(fs.existsSync(${JSON.stringify(join(c.dir,'fail-always'))}))process.exit(1);
 fs.writeFileSync(f,JSON.stringify(read().filter(x=>x.sessionId!==a[1])));
}else process.exit(2);
`,{mode:0o755});
  return {live,calls,logs:()=>existsSync(calls)?readFileSync(calls,'utf8').trim().split('\n').map(JSON.parse):[]};
}
async function gateway(c) {
  const key=randomBytes(32);json(join(c.dir,'config.json'),{port:0,tunnel:{mode:'none'},postbud:{onDemand:false},whiteboard:{controlBoard:false},projectRoots:[c.dir]});
  json(join(c.dir,'control.json'),signPayload(key,{seq:1,stopEpoch:0,remoteEnabled:true,terminalUntil:Date.now()+60000}));
  const p=spawn(process.execPath,['--no-warnings',CLI,'serve','--control-stdin'],{env:c.env,stdio:['pipe','ignore','pipe']});children.push(p);
  let stderr='';p.stderr.on('data',d=>stderr+=d);p.stdin.write(key.toString('hex')+'\n');
  const st=await until(()=>{if(exited(p))throw new Error(stderr);const s=read(join(c.dir,'status.json'));return s?.pid===p.pid&&s.remoteEnabled&&s.terminalUntil>Date.now()&&s;},60_000);   // the start is a precondition, not a timing under test: 60 s like remote-stop-fix4.mjs
  if(!st)throw new Error(`gateway did not start within 60 s: ${stderr}`);
  return {p,st,close:async()=>{p.stdin.end();if(!await until(()=>exited(p),25000))throw new Error('shutdown timeout');return p.exitCode;}};
}
try {
await test('H1 STOP between approval read and delivery update',()=>{
  const c=fixture('race');enable(c);const b=queue(c),{a,d}=approved(b);
  const original=b.approval.bind(b);let hit=false;
  b.approval=id=>{const r=original(id);if(!hit){hit=true;stop(c)}return r;};
  const got=b.claim(SID,'mod',process.pid);
  const details={returned:got?.status||null,delivery:b.delivery(d.id).status,approval:original(a.id).status};
  return {ok:!got&&details.delivery==='failed'&&details.approval==='expired',...details};
});
await test('H1 consumer rejects mod-held prompt after STOP',async()=>{
  const c=fixture('held');enable(c);const b=queue(c),{a,d}=approved(b);b.claim(SID,'mod',process.pid);stop(c);
  const r=await command(c,[HOOK,'claude-prompt'],JSON.stringify({session_id:SID,prompt:`Instruction from the owner (Computer MCP bridge, delivery #${d.id}): action`}));
  const done=b.modDone(d.id,process.pid);
  return {ok:r.code===2&&!done&&b.approval(a.id).status==='expired',exit:r.code,done,approval:b.approval(a.id).status};
});
await test('H1 actual mod cancels queued prompt at consumer',async()=>{
  const source=stripTypeScriptTypes(readFileSync(join(ROOT,'mcp-server/remote/bridge-mod/hooks/register.ts'),'utf8'));
  const {register}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const handlers={},calls=[];let valid=true,execute=0,release,claimed=false;
  register((name,fn)=>handlers[name]=fn);
  const $={session:{id:async()=>SID},plugin:{root:'/fixture'},env:{get:async()=>'/fixture'},fs:{read:async()=>{throw Error()},exists:async()=>true},
    clock:{now:async()=>100000,every:()=>{}},process:{run:async(args)=>{const a=args.slice(3);calls.push(a);return {exitCode:0,stdout:JSON.stringify(a[0]==='mod-poll'?{registered:true,delivery:claimed?null:(claimed=true,{id:1,text:'Instruction (Computer MCP bridge, delivery #1): fixture'})}:a[0]==='mod-validate'||a[0]==='mod-enter'?(valid?{ok:true}:{ok:false,revoked:true}):{})};}},
    prompt:{submit:async(e)=>{await new Promise(r=>release=r);return handlers['prompt.submit']?handlers['prompt.submit']($,e,async e=>{execute++;return e;}):(execute++,e);}}};
  await handlers['session.start']($,{isInteractive:true,cwd:'/fixture'},async e=>e);await until(()=>release);
  valid=false;release();await until(()=>calls.some(a=>a[0]==='mod-drop'||a[0]==='mod-done'));
  return {ok:execute===0&&calls.some(a=>a[0]==='mod-drop'),executed:execute,calls};
});
await test('H1 Node STOP writer shares bridge claim lock',async()=>{
  const c=fixture('node-lock');enable(c);const b=queue(c);b.db.exec('BEGIN IMMEDIATE');
  const task=command(c,['--input-type=module','-e',`import {writeStopUnsigned} from ${JSON.stringify(join(ROOT,'mcp-server/remote/state.js'))};writeStopUnsigned();`]);
  await sleep(300);const locked=JSON.parse(Buffer.from(read(join(c.dir,'control.json')).payload,'base64')).stopEpoch;
  b.db.exec('COMMIT');const r=await task;const after=JSON.parse(Buffer.from(read(join(c.dir,'control.json')).payload,'base64')).stopEpoch;
  return {ok:locked===0&&after===1&&r.code===0,whileClaimLocked:locked,afterRelease:after,exit:r.code};
});
await test('H1 old control file cannot lower durable revocation epoch',async()=>{
  const c=fixture('epoch-rollback');enable(c);const b=queue(c);b.observeStop(8);
  const {a}=approved(b);
  const r=await command(c,['--input-type=module','-e',`import {writeStopUnsigned} from ${JSON.stringify(join(ROOT,'mcp-server/remote/state.js'))};writeStopUnsigned();`]);
  const epoch=JSON.parse(Buffer.from(read(join(c.dir,'control.json')).payload,'base64')).stopEpoch;
  return {ok:r.code===0&&epoch===9&&b.approval(a.id).status==='expired',epoch,approval:b.approval(a.id).status};
});
await test('H2 live reused PID cannot validate stale status',()=>{
  const c=fixture('pid');enable(c);json(join(c.dir,'status.json'),{...identity,pid:process.pid,runId:'old-run'});
  const hold=remoteHold(c.dir);return {ok:hold==='Computer MCP Remote is closed',hold};
});
await test('H3 stdin EOF revokes unused approval before exit',async()=>{
  const c=fixture('eof');stubs(c);const b=queue(c),g=await gateway(c),{a}=approved(b);
  const exit=await g.close();return {ok:exit===0&&b.approval(a.id).status==='expired',exit,approval:b.approval(a.id).status};
});
await test('H4 new gateway reaps verified legacy postbud despite fresh heartbeat',async()=>{
  const c=fixture('legacy'),s=stubs(c),b=queue(c);
  json(s.live,[{sessionId:LEGACY,name:'computer-mcp-postbud',cwd:join(c.dir,'postbud/work'),kind:'background',pid:400002,startedAt:1},{sessionId:OTHER,name:'ordinary-chat',cwd:join(c.dir,'postbud/work'),kind:'background'}]);
  json(join(c.dir,'postbud/mod/local.json'),{postbud:true,remoteDir:c.dir,postbudCwd:join(c.dir,'postbud/work')});b.postbudBeat();
  const g=await gateway(c),live=read(s.live);await g.close();
  return {ok:live.length===1&&live[0].sessionId===OTHER,live};
});
await test('H4 startup reaps durable ownership without pending work',async()=>{
  const c=fixture('durable'),s=stubs(c),b=queue(c),g=await gateway(c);
  b.register({agent:'claude',sessionId:SID,cwd:c.dir});const d=b.send({sessionId:SID,instruction:'fixture'});
  await command(c,[HOOK,'postbud-resume',SID]);
  b.db.prepare("UPDATE deliveries SET status='confirmed' WHERE id=?").run(d.id);
  g.p.kill('SIGKILL');await until(()=>exited(g.p));
  const before=read(s.live).length,g2=await gateway(c),live=read(s.live);await g2.close();
  return {ok:before===1&&live.length===0&&!!b.session(SID),before,live,registered:!!b.session(SID)};
});
await test('H4 gateway launch replaces verified stale postbud',async()=>{
  const c=fixture('stale-cli'),s=stubs(c),b=queue(c);enable(c);
  json(s.live,[{sessionId:LEGACY,name:'computer-mcp-postbud',cwd:join(c.dir,'postbud/work'),kind:'background',pid:400002,startedAt:1}]);
  json(join(c.dir,'postbud/mod/local.json'),{postbud:true,remoteDir:c.dir,postbudCwd:join(c.dir,'postbud/work')});
  const r=await command(c,[CLI,'bridge','postbud','start','--gateway-session',SID]);
  return {ok:r.code===0&&read(s.live).length===1&&read(s.live)[0].sessionId===SID,exit:r.code,output:r.stdout.trim()};
});
await test('H4 stop failure retried and termination verified',async()=>{
  const c=fixture('stop-retry'),s=stubs(c),b=queue(c),g=await gateway(c);b.register({agent:'claude',sessionId:SID,cwd:c.dir});b.send({sessionId:SID,instruction:'fixture'});
  const launched=await command(c,[HOOK,'postbud-resume',SID]);writeFileSync(join(c.dir,'fail-once'),'1');
  const exit=await g.close(),stops=s.logs().filter(a=>a[0]==='stop');
  return {ok:exit===0&&stops.length===2&&read(s.live).length===0,exit,stops,launch:launched.code};
});
await test('H4 persistent stop failure is nonzero and keeps ownership',async()=>{
  const c=fixture('stop-fails'),s=stubs(c),b=queue(c),g=await gateway(c);b.register({agent:'claude',sessionId:SID,cwd:c.dir});b.send({sessionId:SID,instruction:'fixture'});
  await command(c,[HOOK,'postbud-resume',SID]);writeFileSync(join(c.dir,'fail-always'),'1');const exit=await g.close();
  return {ok:exit===1&&b.ownedBackground().length===1&&read(s.live).length===1,exit,owned:b.ownedBackground().length,stops:s.logs().filter(a=>a[0]==='stop').length};
});
await test('H5 cached open and wake claims fail after STOP',()=>{
  const c=fixture('cached');enable(c);const b=queue(c),{d}=approved(b);stop(c);
  const opened=b.claimOpen(SID,'postbud'),woke=b.claimWake(d.id);return {ok:!opened&&!woke,opened,woke};
});
await test('H5 real cached hook requests honor STOP Terminal and mod-off',async()=>{
  const results=[];
  for (const condition of ['STOP','Terminal','mod-off']) {
    const c=fixture('hook-gate-'+condition);enable(c);const b=queue(c);
    b.register({agent:'claude',sessionId:SID,cwd:c.dir});const d=b.send({sessionId:SID,instruction:'plain fixture'});
    if(condition==='STOP')stop(c);
    if(condition==='Terminal')json(join(c.dir,'control.json'),signPayload(randomBytes(32),{seq:2,stopEpoch:0,remoteEnabled:true,terminalUntil:0}));
    if(condition==='mod-off')writeFileSync(join(c.dir,'mod-off'),'1');
    const open=await command(c,[HOOK,'postbud-claim-open',SID]),wake=await command(c,[HOOK,'postbud-claim',String(d.id)]);
    results.push({condition,opened:JSON.parse(open.stdout).ok,woke:JSON.parse(wake.stdout).ok});
  }
  return {ok:results.every(r=>r.opened===false&&r.woke===false),results};
});
await test('H5 close reaps resumed background only and retains registration',async()=>{
  const c=fixture('resume'),s=stubs(c),b=queue(c),g=await gateway(c);
  json(s.live,[{sessionId:OTHER,name:'ordinary-chat',cwd:c.dir,kind:'background'}]);b.register({agent:'claude',sessionId:SID,cwd:c.dir});b.send({sessionId:SID,instruction:'fixture'});
  const launch=await command(c,[HOOK,'postbud-resume',SID]);const before=read(s.live);const exit=await g.close(),live=read(s.live),registered=!!b.session(SID);
  return {ok:launch.code===0&&before.length===2&&exit===0&&live.length===1&&live[0].sessionId===OTHER&&registered,live,registered,exit};
});
await test('H5 replacement instance is never reaped',async()=>{
  const c=fixture('replacement'),s=stubs(c),b=queue(c),g=await gateway(c);b.register({agent:'claude',sessionId:SID,cwd:c.dir});b.send({sessionId:SID,instruction:'fixture'});
  await command(c,[HOOK,'postbud-resume',SID]);const replacement={...read(s.live)[0],pid:400999,startedAt:999};json(s.live,[replacement]);
  await g.close();return {ok:read(s.live).length===1&&s.logs().every(a=>a[0]!=='stop'),live:read(s.live)};
});
await test('M1 pending Codex duplicate retries the existing delivery',async()=>{
  const {RemoteTools}=await import('../mcp-server/remote/tools.js');
  const c=fixture('codex');enable(c);const b=queue(c);b.register({agent:'codex',sessionId:SID});
  b.send({sessionId:SID,instruction:'fixture'});const d=b.send({sessionId:SID,instruction:'fixture'});
  const rt=new RemoteTools({});rt._bridge=b;let attempts=0;rt.codexDeliver=async()=>{attempts++;};
  await rt.reportDelivery(d,b.session(SID));b.db.prepare("UPDATE deliveries SET status='confirmed' WHERE id=?").run(d.id);
  await rt.reportDelivery({...d,status:'confirmed'},b.session(SID));return {ok:attempts===1,attempts};
});
await test('board unchanged epoch observation does not change queue state',()=>{
  const c=fixture('no-churn');enable(c);const b=queue(c);const before=JSON.stringify(b.db.prepare('SELECT * FROM orchestration').all());
  for(let i=0;i<4;i++)b.observeStop();const after=JSON.stringify(b.db.prepare('SELECT * FROM orchestration').all());return {ok:before===after,before,after};
});
}finally{
 for(const p of children)if(!exited(p)){try{p.kill('SIGKILL')}catch{}}
 for(const b of queues)b.close();rmSync(T,{recursive:true,force:true});
}
console.log(failures.length?`DUMPET STOP regressions: ${failures.length}`:'ALT BESTAAET: STOP regressions');process.exitCode=failures.length?1:0;
