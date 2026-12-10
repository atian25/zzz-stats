// Independent, fixture-only Chrome CDP acceptance. Owns its Chrome PID/profile/port.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer, connect } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import esbuild from '../node_modules/esbuild/lib/main.js';
import { runCore, root, loadFixture } from './core.mjs';
import { prepareReport, buildReport } from '../node/index.mjs';

const measurements=[], failures=[];
const check=(name,fn)=>{try {fn();console.log('PASS '+name);}catch(e){failures.push({name,error:e.message});console.error('FAIL '+name+': '+e.message);}};
const {files,result,assets,built}=await runCore();
const dir=await mkdtemp('/tmp/report-ui-independent-');
await writeFile(resolve(dir,'report.html'),built.html);
const second=prepareReport({files:await loadFixture('multigold')}).report;
const updated=structuredClone(result.report);
updated.meta.nickname='更新fixture';updated.meta.uid='10000002';
updated.versionFilters=[...updated.versionFilters,'4'];
updated.charSummary=updated.charSummary.slice(0,2);
updated.kpi[0].value='9876';
for(const c of updated.charts){const r=structuredClone(c.rounds.at(-1));r.version='4.0';r.sort+=100000;r.recordTime+=100000;c.rounds.push(r);c.winRate.push(77);}
for(const d of Object.values(updated.details)){for(const key of ['all','merged'])if(d[key]?.length){const row=structuredClone(d[key][0]);row.version='4.0';row.sort+=100000;row.recordTime+=100000;d[key].unshift(row);}}
const empty=structuredClone(result.report);empty.charts=[];empty.channels=[];empty.charSummary=[];empty.details={};empty.tags=[];empty.versionFilters=[];
const encoded=JSON.stringify({reports:[result.report,second],updated,empty}).replace(/</g,'\\u003c');
const instrument=`(() => {
 const records=[], originalAdd=EventTarget.prototype.addEventListener,originalRemove=EventTarget.prototype.removeEventListener;
 EventTarget.prototype.addEventListener=function(type,fn,opts){const cap=typeof opts==='boolean'?opts:!!opts?.capture;const relevant=this===window||this===document||this instanceof Element&&!!this.closest('.zzz-report');if(relevant&&!records.some(r=>r.target===this&&r.type===type&&r.fn===fn&&r.cap===cap))records.push({target:this,type,fn,cap,active:true});else {const r=records.find(r=>r.target===this&&r.type===type&&r.fn===fn&&r.cap===cap);if(r)r.active=true;}return originalAdd.call(this,type,fn,opts);};
 EventTarget.prototype.removeEventListener=function(type,fn,opts){const cap=typeof opts==='boolean'?opts:!!opts?.capture;for(const r of records)if(r.target===this&&r.type===type&&r.fn===fn&&r.cap===cap)r.active=false;return originalRemove.call(this,type,fn,opts);};
 const observers=new Set(), NativeRO=window.ResizeObserver;
 window.ResizeObserver=class extends NativeRO{constructor(fn){super(fn);this.live=false;observers.add(this);}observe(...a){this.live=true;return super.observe(...a);}disconnect(){this.live=false;return super.disconnect();}};
 window.__resources={records,observers,instances:new Set(),snapshot(){return {instances:[...this.instances].filter(ec=>!ec.isDisposed()).length,trackedInstances:this.instances.size,observers:[...observers].filter(x=>x.live).length,reportListeners:records.filter(r=>r.active&&r.target!==window&&r.target!==document).length,globals:records.filter(r=>r.active&&(r.target===window||r.target===document)).map(r=>r.type).sort()};}};
})();`;
const entry=`import React,{StrictMode,useState} from 'react';
import {createRoot} from 'react-dom/client';
import Core from 'echarts-for-react/lib/core.js';
import {ZzzReport} from ${JSON.stringify(resolve(root,'packages/report-ui/src/index.jsx'))};
const C=Core.default??Core, old=C.prototype.getEchartsInstance;
C.prototype.getEchartsInstance=function(){const ec=old.call(this);if(ec)window.__resources.instances.add(ec);return ec;};
const data=JSON.parse(document.getElementById('fixture-data').textContent);
const reactRoot=createRoot(document.getElementById('host'));
window.__privacyEvents=[];const onPrivacy=value=>window.__privacyEvents.push(value);
window.__resources.baseline=window.__resources.snapshot();
function App(){const [reports,setReports]=useState(data.reports);window.__fixture={update:()=>setReports(r=>[data.updated,r[1]]),empty:()=>setReports(r=>[data.empty,r[1]]),reset:()=>setReports(data.reports),unmount:()=>reactRoot.unmount()};return <><section id="a"><ZzzReport report={reports[0]} onPrivacyChange={onPrivacy}/></section><section id="b"><ZzzReport report={reports[1]}/></section></>;}
reactRoot.render(<StrictMode><App/></StrictMode>);`;
const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:resolve(root,'packages/report-ui'),sourcefile:'strict-fixture.jsx',loader:'jsx'},bundle:true,write:false,outfile:'strict.js',format:'iife',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}});
const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
await writeFile(resolve(dir,'strict.html'),`<!doctype html><html><head><meta charset="utf-8"><title>Fixture host title</title><style>body{margin:0}${css}</style></head><body><div id="host"></div><script>${instrument}</script><script id="fixture-data" type="application/json">${encoded}</script><script>${js.replace(/<\/script/gi,'<\\/script')}</script></body></html>`);
for(let i=0;i<3;i++){const start=performance.now();buildReport({files});measurements.push({name:'fresh-buildReport',iteration:i,ms:Math.round(performance.now()-start)});}
const reservation=createServer();await new Promise(r=>reservation.listen(0,'127.0.0.1',r));const port=reservation.address().port;await new Promise(r=>reservation.close(r));assert.notEqual(port,3000);assert.notEqual(port,9222);
const profile=resolve(dir,'chrome-profile');
const chrome=spawn(process.env.CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-sandbox','--disable-gpu','--no-first-run','--no-default-browser-check',`--user-data-dir=${profile}`,`--remote-debugging-port=${port}`,'about:blank'],{stdio:['ignore','ignore','pipe']});
let chromeLogs='';chrome.stderr.on('data',b=>chromeLogs+=b);
let ws,exitPromise=once(chrome,'exit'),nextId=0;const pending=new Map(),errors=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,msg,timeout=15000){const start=Date.now();while(Date.now()-start<timeout){const val=await fn();if(val)return val;await sleep(50);}throw new Error('Timeout: '+msg);}
async function send(method,params={}){const id=++nextId;return new Promise((res,rej)=>{const timer=setTimeout(()=>{pending.delete(id);rej(new Error('CDP timeout '+method));},20000);pending.set(id,{res,rej,timer});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;}
async function settle(){await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,100))))');}
async function click(selector){assert.ok(await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`),selector);await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);await settle();}
async function snapshot(prefix=''){return evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(prefix||'[data-testid="zzz-report"]')});const q=s=>r.querySelector(s),qa=s=>[...r.querySelectorAll(s)],box=e=>{if(!e)return null;const b=e.getBoundingClientRect();return {width:b.width,height:b.height,x:b.x,y:b.y};};return {summary:qa('.detail-char').length,names:qa('.detail-char-name').map(e=>e.textContent),avatars:qa('.detail-char-portraits').filter(e=>e.textContent.includes('影')).length,weapons:qa('.detail-char-portraits').filter(e=>e.textContent.includes('精炼')).length,rows:qa('.detail-row:not(.pity-row)').length,versions:qa('.detail-ver').map(e=>e.textContent),meta:q('[data-testid="chart-meta"]').textContent,kpi:qa('.kpi .v').map(e=>e.textContent),svg:box(q('.main-chart svg')),shell:box(q('[data-testid="chart"]')),chartPressed:qa('.chart-filters button').map(e=>e.getAttribute('aria-pressed')),detailPressed:qa('.detail-filter-group button').map(e=>e.getAttribute('aria-pressed')),eye:q('[data-testid="eye"]').dataset.state,nick:q('[data-testid="nick"]').textContent,uid:q('[data-testid="uid"]').textContent,title:document.title,width:innerWidth,scrollWidth:document.documentElement.scrollWidth};})()`);}
try {
 await until(async()=>{try{return await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();}catch{return false;}},'own Chrome start');
 const target=await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})).json();ws=new WebSocket(target.webSocketDebuggerUrl);await once(ws,'open');
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.rej(new Error(JSON.stringify(m.error))):p.res(m.result);}}else if(m.method==='Runtime.exceptionThrown')errors.push({kind:'exception',value:m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text});else if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')errors.push({kind:'console',value:m.params.args.map(a=>a.value??a.description).join(' ')});});
 await send('Runtime.enable');await send('Page.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:pathToFileURL(resolve(dir,'report.html')).href});
 await until(()=>evaluate('!!document.querySelector(".main-chart svg")'),'standalone SVG');await settle();
 let s=await snapshot();measurements.push({name:'standalone-1440',...s});
 check('standalone SVG real nonzero dimensions',()=>{assert.ok(s.svg.width>100&&s.svg.height>100);assert.equal(s.svg.width,s.shell.width);});
 check('baseline summary 39 = 26 avatars + 13 weapons',()=>{assert.equal(s.summary,39);assert.equal(s.avatars,26);assert.equal(s.weapons,13);assert.deepEqual(s.names,result.report.charSummary.map(c=>c.name));});
 const axes=await evaluate('[...document.querySelectorAll(".main-chart svg text")].map(x=>x.textContent)');measurements.push({name:'rendered-axis-text',values:axes.filter(x=>/^\d+(%?)$/.test(x))});
 check('rendered fixed 180 and 100% axes',()=>{assert.ok(axes.includes('180'));assert.ok(axes.includes('100%'));});
 await click('.detail-chars-filters [data-type="weapon"]');s=await snapshot();check('weapon chip off => 26 avatars',()=>assert.equal(s.summary,26));
 await click('.detail-chars-filters [data-type="avatar"]');s=await snapshot();check('both chips off reset to both 39',()=>assert.equal(s.summary,39));
 await click('.detail-chars-filters [data-type="avatar"]');s=await snapshot();check('avatar chip off => 13 weapons',()=>{assert.equal(s.summary,13);assert.equal(s.weapons,13);});await click('.detail-chars-filters [data-type="avatar"]');
 const original=await snapshot();await click('.chart-filters button');s=await snapshot();check('chart versions independent of detail and summary',()=>{assert.notEqual(s.meta,original.meta);assert.deepEqual(s.versions,original.versions);assert.equal(s.summary,39);});
 const chartFiltered=s.meta;await click('.detail-filter-group button');s=await snapshot();check('detail versions independent of chart and summary',()=>{assert.equal(s.meta,chartFiltered);assert.ok(s.rows<original.rows);assert.equal(s.summary,39);});
 await click('.chart-filters button');await click('.detail-filter-group button');
 const before=(await snapshot()).svg;await click('[data-testid="collapse-chart"]');const collapsed=await evaluate('(()=>{const e=document.querySelector("[data-testid=chart-main]");return {display:getComputedStyle(e).display,height:e.getBoundingClientRect().height};})()');await click('[data-testid="collapse-chart"]');s=await snapshot();measurements.push({name:'collapse-restore',before,collapsed,after:s.svg});check('collapse/restore actual geometry',()=>{assert.equal(collapsed.height,0);assert.deepEqual(s.svg,before);});
 const privacy=[];for(let i=0;i<4;i++){privacy.push(await snapshot());if(i<3)await click('[data-testid="eye"]');}measurements.push({name:'privacy-cycle',values:privacy.map(x=>({eye:x.eye,nick:x.nick,uid:x.uid,title:x.title}))});check('privacy cycle 0/1/2/0',()=>{assert.deepEqual(privacy.map(x=>x.eye),['0','1','2','0']);assert.ok(privacy[1].uid.includes('*'));assert.ok(!privacy[1].nick.includes('*'));assert.ok(privacy[2].nick.includes('*'));assert.equal(privacy[3].uid,privacy[0].uid);});
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await settle();s=await snapshot();measurements.push({name:'standalone-390',...s});measurements.push({name:'narrow-overflow-elements',elements:await evaluate('[...document.querySelectorAll(".zzz-report *")].map(e=>({tag:e.tagName,cls:e.className?.baseVal??e.className,left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,width:e.getBoundingClientRect().width})).filter(e=>e.right>390||e.left<0).slice(0,30)')});check('narrow true 390px viewport and no horizontal overflow',()=>{assert.equal(s.width,390);assert.ok(s.scrollWidth<=390);assert.ok(s.svg.width>100&&s.svg.height>100);});
  /*
   * UP 池汇总标题必须排在两个类型 chip 之前。窄屏若给标题单独写 order，它会排到
   * 默认 order 0 的筛选组后面，读成「代理人 专武 UP 池汇总」。只比 x，不加截图。
   */
  const headOrder=await evaluate(`(function(){var h=document.querySelector('.detail-chars-head');var t=h.querySelector('.detail-chars-title');var c=h.querySelector('.chip');return {titleX:t.getBoundingClientRect().x,chipX:c.getBoundingClientRect().x,titleText:t.textContent.trim()};})()`);
  check('narrow 390px summary title precedes type chips',()=>assert.ok(headOrder.titleX<headOrder.chipX&&headOrder.titleText.includes('UP 池汇总'),`title x=${headOrder.titleX} chip x=${headOrder.chipX} text=${headOrder.titleText}`));

 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await send('Page.navigate',{url:pathToFileURL(resolve(dir,'strict.html')).href});
 await until(()=>evaluate('document.querySelectorAll(".main-chart svg").length===2'),'StrictMode dual SVG');await settle();
 const resourceMounted=await evaluate('window.__resources.snapshot()');measurements.push({name:'strict-mounted',resources:resourceMounted});check('StrictMode two actual live ECharts instances',()=>assert.equal(resourceMounted.instances,2));
 await evaluate('window.__privacyEvents=[];const eye=document.querySelector("#a [data-testid=eye]");eye.click();eye.click();');await settle();const batchedPrivacy=await snapshot('#a .zzz-report'),privacyEvents=await evaluate('window.__privacyEvents');measurements.push({name:'same-task-double-privacy',eye:batchedPrivacy.eye,nick:batchedPrivacy.nick,uid:batchedPrivacy.uid,events:privacyEvents});check('same-task double privacy click masks both and callback ends at 2',()=>{assert.equal(batchedPrivacy.eye,'2');assert.ok(batchedPrivacy.nick.includes('*'));assert.ok(batchedPrivacy.uid.includes('*'));assert.equal(privacyEvents.at(-1),2);});await click('#a [data-testid="eye"]');
 const b=await snapshot('#b .zzz-report');await click('#a [data-testid="eye"]');await click('#a .chart-filters button');await click('#a .detail-filter-group button');await click('#a .detail-chars-filters [data-type="weapon"]');
 const bAfter=await snapshot('#b .zzz-report');check('two reports do not share privacy/filter/type state',()=>{const semantic=x=>{const copy=structuredClone(x);if(copy.svg)delete copy.svg.y;if(copy.shell)delete copy.shell.y;return copy;};assert.deepEqual(semantic(bAfter),semantic(b));});check('host title untouched',()=>assert.equal(bAfter.title,'Fixture host title'));
 await click('#a .chart-filters button');await click('#a .detail-filter-group button');await click('#a .detail-chars-filters [data-type="weapon"]');
 await evaluate('window.__fixture.reset()');await settle();
 await evaluate('document.querySelector("#a .detail-char").dispatchEvent(new MouseEvent("mouseover",{bubbles:true,clientX:100,clientY:200}))');await settle();const tip=await evaluate('!!document.querySelector("#a [role=tooltip]")');check('fixture tooltip actually exercised',()=>assert.equal(tip,true));
 await evaluate('window.__fixture.update()');await settle();s=await snapshot('#a .zzz-report');measurements.push({name:'report-update',...s});check('report data updates nickname/KPI/summary',()=>{assert.equal(s.nick,'更新fixture');assert.equal(s.summary,2);assert.ok(s.kpi[0].includes('9876'));});
 check('report update newly added version visible by default',()=>{assert.ok(s.versions.includes('v4.0'));assert.ok(s.chartPressed.every(x=>x==='true'));assert.ok(s.detailPressed.every(x=>x==='true'));});
 const liveOptions=await evaluate('[...window.__resources.instances].filter(ec=>!ec.isDisposed()).map(ec=>({host:ec.getDom().closest("section[id]").id,axes:ec.getOption().yAxis.map(a=>({min:a.min??0,max:a.max})),wins:ec.getOption().series.find(s=>s.name==="winRate").data}))');measurements.push({name:'updated-live-echarts-options',options:liveOptions});check('actual ECharts updated data and fixed axes',()=>{const a=liveOptions.find(x=>x.host==='a');assert.deepEqual(a.axes,[{min:0,max:180},{min:0,max:100}]);assert.equal(a.wins.at(-1)[1],77);assert.equal(a.wins.length,31);});
 await evaluate('window.__fixture.empty()');await settle();s=await snapshot('#a .zzz-report');measurements.push({name:'empty-report',...s});check('empty report renders without chart and summary',()=>{assert.equal(s.svg,null);assert.equal(s.summary,0);});
 await evaluate('window.__fixture.reset()');await settle();await until(()=>evaluate('window.__resources.snapshot().instances===2'),'remounted charts');
 await evaluate('document.querySelector("#a .detail-char").dispatchEvent(new MouseEvent("mouseover",{bubbles:true,clientX:100,clientY:200}))');await settle();const tipBeforeUnmount=await evaluate('!!document.querySelector("#a [role=tooltip]")');check('tooltip active before unmount',()=>assert.equal(tipBeforeUnmount,true));
 await evaluate('window.__fixture.unmount()');await settle();const after=await evaluate('({after:window.__resources.snapshot(),baseline:window.__resources.baseline})');measurements.push({name:'unmount-resource-instrumentation',...after});check('unmount disposes chart instances',()=>assert.equal(after.after.instances,0));check('unmount disconnects ResizeObservers',()=>assert.equal(after.after.observers,0));check('unmount removes chart/tooltip native listeners',()=>assert.equal(after.after.reportListeners,0));check('unmount returns window/document listeners to host baseline',()=>assert.deepEqual(after.after.globals,after.baseline.globals));
 check('console errors and uncaught exceptions zero',()=>assert.deepEqual(errors,[]));measurements.push({name:'browser-console',errors});
} catch(e) {failures.push({name:'harness',error:e.stack});console.error(e.stack);} finally {
 ws?.close();for(const p of pending.values()){clearTimeout(p.timer);p.rej(new Error('Chrome closed'));}pending.clear();
 if(chrome.exitCode===null&&chrome.signalCode===null){chrome.kill('SIGTERM');const ended=await Promise.race([exitPromise.then(()=>true),sleep(3000).then(()=>false)]);if(!ended){chrome.kill('SIGKILL');await exitPromise;}}
 check('own Chrome PID gone',()=>assert.throws(()=>process.kill(chrome.pid,0),e=>e.code==='ESRCH'));
 const portClosed=await new Promise(r=>{const socket=connect(port,'127.0.0.1');socket.once('error',e=>r(e.code==='ECONNREFUSED'));socket.once('connect',()=>{socket.destroy();r(false);});});check('own Chrome CDP port released',()=>assert.equal(portClosed,true));
assert.equal(resolve(profile),resolve(dir,'chrome-profile'));assert.ok(dir.startsWith('/tmp/report-ui-independent-'));/* Chrome 退出瞬间仍在写 profile，Linux 上会撞 ENOTEMPTY；用 rm 自带的退避重试兜住。 */await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
 measurements.push({name:'chrome-cleanup',pid:chrome.pid,port,portClosed,signal:chrome.signalCode,exit:chrome.exitCode});
 await writeFile(resolve(dir,'evidence.json'),JSON.stringify({dir,measurements,failures},null,2));console.log(JSON.stringify({dir,measurements,failures},null,2));process.exitCode=failures.length?1:0;
}
