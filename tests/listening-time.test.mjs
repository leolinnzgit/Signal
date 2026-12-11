import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
const source=await readFile(new URL('../app/listening-time.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {ListeningTimeRecorder,formatListeningDuration,listeningTimeStorageKey,startOfLocalMonth}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));

function storage(){const map=new Map();return {getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value),map};}
function server(){
 const stored=new Map();let online=true,token='csrf',csrfCalls=0,posts=0;
 const fetcher=async(path,options={})=>{
  if(!online)throw new Error('offline');
  assert.equal(options.credentials,'same-origin');
  if(path==='/api/auth/csrf'){csrfCalls++;return Response.json({token});}
  if(options.method==='POST'){
   posts++;
   if(options.headers['X-XSRF-TOKEN']!==token)return new Response(null,{status:400});
   const {reports}=JSON.parse(options.body);
   for(const report of reports)if(!stored.has(report.id))stored.set(report.id,report);
   return Response.json({accepted:reports.map(report=>report.id)});
  }
  const since=Date.parse(new URL(path,'https://signal.test').searchParams.get('since'));
  const sum=(filter)=>{let recordedMs=0,browserMs=0;for(const r of stored.values())if(filter(r)){if(r.kind==='recorded')recordedMs+=r.milliseconds;else browserMs+=r.milliseconds;}return {recordedMs,browserMs,totalMs:recordedMs+browserMs};};
  const first=Math.min(...[...stored.values()].map(r=>r.startedAt));
  return Response.json({since:new Date(since).toISOString(),period:sum(r=>r.startedAt>=since),allTime:sum(()=>true),trackingSince:Number.isFinite(first)?new Date(first).toISOString():null});
 };
 return {fetcher,stored,setOnline:v=>online=v,rotateToken:()=>token='rotated',csrfCalls:()=>csrfCalls,posts:()=>posts};
}
let serial=0;const ids=()=>(++serial).toString(16).padStart(32,'0');

test('continuous playback is split into one-minute slices and uploaded exactly once',async()=>{
 let now=Date.UTC(2026,11,12,1);const api=server(),disk=storage();
 const recorder=new ListeningTimeRecorder(disk,api.fetcher,()=>now,ids);
 const start=now;for(let i=0;i<10;i++){now=start+(i+1)*15_000;recorder.add('recorded',start+i*15_000,15_000);}
 assert.equal(recorder.unsynced().recordedMs,150_000);
 await recorder.sync();
 const uploaded=[...api.stored.values()];
 assert.deepEqual(uploaded.map(s=>s.milliseconds),[60_000,60_000],'Only closed slices upload while playback may continue');
 now+=10_000;await recorder.sync();
 assert.equal([...api.stored.values()].reduce((a,s)=>a+s.milliseconds,0),150_000,'An idle open slice is sealed and uploaded');
 assert.equal(recorder.unsynced().totalMs,0);
 await recorder.sync();assert.equal(api.stored.size,3,'Retries never duplicate time');
});

test('offline time survives reloads, other tabs keep their slices, and tokens refresh',async()=>{
 let now=Date.UTC(2026,11,12,2);const api=server(),disk=storage();
 const tabA=new ListeningTimeRecorder(disk,api.fetcher,()=>now,ids),tabB=new ListeningTimeRecorder(disk,api.fetcher,()=>now,ids);
 api.setOnline(false);
 tabA.add('recorded',now,30_000);tabB.add('browser',now,20_000);tabA.seal();tabB.seal();
 await tabA.sync();assert.equal(tabA.unsynced().totalMs,50_000,'Offline uploads keep time on the device');
 const reopened=new ListeningTimeRecorder(disk,api.fetcher,()=>now,ids);
 assert.deepEqual(reopened.unsynced(),{recordedMs:30_000,browserMs:20_000,totalMs:50_000});
 api.setOnline(true);await reopened.sync();assert.equal(api.stored.size,2);api.rotateToken();
 reopened.add('recorded',now+60_000,5_000);reopened.seal();await reopened.sync();
 assert.equal(api.stored.size,2,'A rejected anti-forgery token keeps the slice for a retry');
 await reopened.sync();assert.equal(api.stored.size,3);assert.equal(api.csrfCalls(),2);
});

test('keepalive uploads use only a cached token and the summary includes unsent time',async()=>{
 let now=Date.UTC(2026,11,20);const firstStart=now;const api=server(),disk=storage();
 const recorder=new ListeningTimeRecorder(disk,api.fetcher,()=>now,ids);
 recorder.add('browser',firstStart,40_000);
 await recorder.sync({keepalive:true});assert.equal(api.posts(),0,'No token has been fetched yet');
 now=firstStart+60_000;await recorder.sync();assert.equal(api.stored.size,1);
 now=firstStart+150_000;recorder.add('recorded',firstStart+60_000,90_000);
 await recorder.sync({keepalive:true});
 assert.equal(api.stored.size,3,'Hiding the page seals and sends the open slice');
 api.setOnline(false);now=firstStart+212_000;recorder.add('recorded',firstStart+200_000,12_000);api.setOnline(true);
 const original=api.fetcher;let blockPost=true;
 const summary=await new ListeningTimeRecorder(disk,async(path,options)=>blockPost&&options?.method==='POST'?new Response(null,{status:503}):original(path,options),()=>firstStart+300_000,ids).summary(new Date(Date.UTC(2026,11,1)));
 assert.equal(summary.period.recordedMs,102_000);assert.equal(summary.period.browserMs,40_000);assert.equal(summary.period.totalMs,142_000);
 assert.equal(summary.trackingSince,new Date(firstStart).toISOString());
 blockPost=false;
});

test('corrupt storage and impossible slices are ignored, and durations are readable',async()=>{
 const now=Date.UTC(2026,11,12);const api=server(),disk=storage();
 disk.setItem(listeningTimeStorageKey,'{broken');
 const recorder=new ListeningTimeRecorder(disk,api.fetcher,()=>now,ids);
 assert.equal(recorder.unsynced().totalMs,0);
 disk.setItem(listeningTimeStorageKey,JSON.stringify([{id:'f'.repeat(32),kind:'recorded',startedAt:now-90*86_400_000,milliseconds:1000,touchedAt:0},{id:'nope',kind:'recorded',startedAt:now,milliseconds:1,touchedAt:0}]));
 await recorder.sync();assert.equal(api.posts(),0);assert.equal(disk.getItem(listeningTimeStorageKey),'[]');
 recorder.add('recorded',now,0);recorder.add('recorded',NaN,10);assert.equal(recorder.unsynced().totalMs,0);
 assert.equal(formatListeningDuration(0),'0 min');assert.equal(formatListeningDuration(30_000),'Under 1 min');assert.equal(formatListeningDuration(5*60_000),'5 min');
 assert.equal(formatListeningDuration(3_600_000),'1 h');assert.equal(formatListeningDuration(4_380_000),'1 h 13 min');
 const month=startOfLocalMonth(new Date(2026,11,12,8));assert.equal(month.getDate(),1);assert.equal(month.getHours(),0);
});
