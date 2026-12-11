// Fixture-only, independent real Chrome acceptance for the four-state landing page.
// No live login and no port 3000.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer, connect } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import esbuild from '../node_modules/esbuild/lib/main.js';
import { root, loadFixture } from './core.mjs';
import { prepareReport, buildLoginPage } from '../node/index.mjs';

const failures=[], measurements=[], errors=[];
function check(name, fn) { try { fn(); console.log('PASS '+name); } catch(e) { failures.push({name,error:e.message}); console.error('FAIL '+name+': '+e.message); } }
const dir=await mkdtemp('/tmp/report-login-browser-');
const report=prepareReport({files:await loadFixture()}).report;
const second=prepareReport({files:await loadFixture('multigold')}).report;
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1kAAAAASUVORK5CYII=';
/* 恢复态用的账号头像：只放行米哈游 CDN，另一个故意给非白名单域名。 */
const avatar='https://upload-bbs.miyoushe.com/upload/fixture-avatar.png';
const instrument=`(()=>{const intervals=new Set(),set=window.setInterval.bind(window),clear=window.clearInterval.bind(window);window.setInterval=(...a)=>{const id=set(...a);intervals.add(id);return id;};window.clearInterval=id=>{intervals.delete(id);return clear(id);};window.__intervals=intervals;})();`;
const entry=`import React,{StrictMode,useState} from 'react';import {createRoot} from 'react-dom/client';
import {ZzzStatsApp} from ${JSON.stringify(resolve(root,'packages/report-ui/src/login.jsx'))};
const records={a:{starts:[],subscriptions:[],reports:[]},b:{starts:[],subscriptions:[],reports:[]},c:{starts:[],subscriptions:[],reports:[]},d:{starts:[],subscriptions:[],reports:[]},e:{starts:[],subscriptions:[],reports:[]},replacement:{starts:[],subscriptions:[],reports:[]}};window.__syncDone=false;
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {resolve,reject,promise};}
const adapters=Object.fromEntries(Object.keys(records).map(name=>[name,{start({signal}){const d=deferred();records[name].starts.push({...d,signal});return d.promise;},subscribe(runId,event,connection){const s={runId,event,connection,active:true,stops:0};records[name].subscriptions.push(s);if(window.__syncDone)event({type:'done',data:{seq:1}});return ()=>{s.active=false;s.stops++;};},getReport(runId,{signal}){const d=deferred();records[name].reports.push({...d,signal,runId});return d.promise;}}]));
const reactRoot=createRoot(document.getElementById('host'));window.__completions=[];
const RESTORED=${JSON.stringify(report).replace(/</g,'\\u003c')};
const GOOD={nickname:'绳匠C',uid:'10000003',avatar:${JSON.stringify(avatar)}};
const BAD={nickname:'绳匠D',uid:'10000004',avatar:'https://tracker.example.com/pixel.png'};
function App(){const [key,setKey]=useState(0),[show,setShow]=useState(true),[replacement,setReplacement]=useState(false),[late,setLate]=useState(null);window.__fixture={records,replaceAdapter:()=>setReplacement(true),remount:()=>setKey(x=>x+1),hide:()=>setShow(false),show:()=>setShow(true),unmount:()=>reactRoot.unmount(),emit:(name,type,data,index=-1)=>records[name].subscriptions.at(index).event({type,data}),connection:(name,value)=>records[name].subscriptions.at(-1).connection(value),restoreLate:()=>setLate({report:RESTORED,account:BAD})};return <><section id="a">{show&&<ZzzStatsApp key={key} adapter={replacement?adapters.replacement:adapters.a} onComplete={(r,c)=>window.__completions.push({name:'a',runId:c.runId,nick:r?.meta?.nickname})}/>}</section><section id="b"><ZzzStatsApp adapter={adapters.b} onComplete={(r,c)=>window.__completions.push({name:'b',runId:c.runId,nick:r?.meta?.nickname})}/></section>{/* c：首帧就带着上一次同步（宿主恢复的快路径） */}<section id="c"><ZzzStatsApp adapter={adapters.c} initialReport={RESTORED} initialAccount={GOOD}/></section>{/* d/e：恢复结果异步到达（zzz_resume / IndexedDB 都比首帧晚） */}<section id="d"><ZzzStatsApp adapter={adapters.d} initialReport={late?.report??null} initialAccount={late?.account??null}/></section><section id="e"><ZzzStatsApp adapter={adapters.e} initialReport={late?.report??null} initialAccount={late?.account??null}/></section></>;}
reactRoot.render(<StrictMode><App/></StrictMode>);`;
const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:resolve(root,'packages/report-ui'),sourcefile:'login-fixture.jsx',loader:'jsx'},bundle:true,write:false,outfile:'login-fixture.js',format:'iife',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}});
const js=bundle.outputFiles.find(x=>x.path.endsWith('.js')).text, css=bundle.outputFiles.find(x=>x.path.endsWith('.css')).text;
await writeFile(resolve(dir,'strict.html'),`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Login fixture host</title><style>body{margin:0}${css}</style></head><body><div id="host"></div><script>${instrument}</script><script>${js.replace(/<\/script/gi,'<\\/script')}</script></body></html>`);
/*
 * 生产入口（`buildLoginPage`）只做静态契约断言：四态根节点、扫码 CTA、真报表挂载点是
 * `ZzzReport` 自己（首页内嵌档案区），不再是「整页替换」。
 */
const built=buildLoginPage();
check('node buildLoginPage ships the four-state app with a real report slot',()=>{assert.ok(built.includes('zzz-login-root'));assert.ok(built.includes('/api/report?runId='));assert.ok(built.includes('zzz-report'));assert.ok(!built.includes('location.assign'));});
const httpFixture=`window.__http={requests:[],sources:[]};window.fetch=async(url,options={})=>{window.__http.requests.push({url,method:options.method,aborted:options.signal?.aborted});return {ok:true,json:async()=>String(url).includes('/api/start')?{runId:'http-fixture'}:{report:${JSON.stringify(report).replace(/</g,'\\u003c')}}};};window.EventSource=class{constructor(url){this.url=url;this.listeners=new Map();this.closed=false;window.__http.sources.push(this);}addEventListener(t,f){const a=this.listeners.get(t)||[];a.push(f);this.listeners.set(t,a);}removeEventListener(t,f){this.listeners.set(t,(this.listeners.get(t)||[]).filter(x=>x!==f));}close(){this.closed=true;}emit(t,d){for(const f of this.listeners.get(t)||[])f({data:d===undefined?'':JSON.stringify(d)});}};`;
await writeFile(resolve(dir,'node-login.html'),built.replace('<script>','<script>'+instrument+httpFixture));
const reservation=createServer();await new Promise(r=>reservation.listen(0,'127.0.0.1',r));const port=reservation.address().port;await new Promise(r=>reservation.close(r));assert.ok(port!==3000&&port!==9222);
const profile=resolve(dir,'chrome-profile');const chrome=spawn(process.env.CHROME_PATH??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-sandbox','--disable-gpu','--no-first-run','--no-default-browser-check',`--user-data-dir=${profile}`,`--remote-debugging-port=${port}`,'about:blank'],{stdio:['ignore','ignore','pipe']});
let logs='',ws,nextId=0;chrome.stderr.on('data',b=>logs+=b);const exited=once(chrome,'exit'),pending=new Map();
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=15000){const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await delay(30);}throw new Error('Timeout '+label);}
async function send(method,params={}){return new Promise((res,rej)=>{const id=++nextId,timer=setTimeout(()=>{pending.delete(id);rej(new Error('CDP timeout '+method));},20000);pending.set(id,{res,rej,timer});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const x=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(x.exceptionDetails)throw new Error(x.exceptionDetails.exception?.description??x.exceptionDetails.text);return x.result.value;}
async function settle(){await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,30))))');}
async function action(code){await evaluate(code);await settle();}
/*
 * 入口按钮按 testid 点，不按文案：文案是产品用语，会随宣传语调整（本轮已因此挂过一次）。
 */
async function clickTestId(name,id){await action(`(function(){var b=document.querySelector('#${name} [data-testid=${id}]');if(!b)throw Error('Missing ${id}');if(b.disabled)throw Error('Disabled ${id}');b.click();})()`);}
async function emit(name,type,data,index=-1){await action(`window.__fixture.emit(${JSON.stringify(name)},${JSON.stringify(type)},${JSON.stringify(data)},${index})`);}
async function state(name='a'){return evaluate(`(()=>{const r=document.querySelector('#${name}');if(!r)return null;const q=s=>r.querySelector(s),box=e=>{if(!e)return null;const b=e.getBoundingClientRect();return {width:b.width,height:b.height,display:getComputedStyle(e).display};};return {text:r.innerText,phase:q('[data-testid=zzz-stats-app]')?.getAttribute('data-phase'),duo:!!q('.zzz-login-duo'),qr:q('.zzz-login-qr')?.getAttribute('src'),mask:box(q('.zzz-login-mask')),filter:q('.zzz-login-qr')?getComputedStyle(q('.zzz-login-qr')).filter:null,countdown:q('[data-testid=qr-countdown]')?.textContent,syncbar:box(q('[data-testid=sync-bar]')),report:!!q('[data-testid=zzz-report]'),nick:q('[data-testid=nick]')?.textContent,duoNick:q('[data-testid=duo-nick]')?.textContent,meAvatar:q('.zzz-login-duo-right .zzz-login-duo-slot img')?.getAttribute('src'),meInitial:!!q('.zzz-login-duo-right .zzz-login-duo-initial'),demoTabs:r.querySelectorAll('[data-testid=demo-tab]').length,buttons:[...r.querySelectorAll('button')].filter(b=>b.getBoundingClientRect().width>0&&getComputedStyle(b).display!=='none').map(b=>b.textContent),start:!!q('[data-testid=start-scan]'),cancel:!!q('[data-testid=cancel-link]'),reissue:!!q('[data-testid=reissue-qr]'),update:!!q('[data-testid=update-report]'),prev:!!q('[data-testid=agent-prev]'),spinner:box(q('.zzz-login-spinner')),alert:q('[role=alert]')?.textContent,intervals:window.__intervals.size};})()`);}
async function counts(){return evaluate(`Object.fromEntries(Object.entries(window.__fixture.records).map(([n,r])=>[n,{starts:r.starts.length,reports:r.reports.length,subscriptions:r.subscriptions.length,active:r.subscriptions.filter(s=>s.active).length,aborted:r.starts.map(s=>s.signal.aborted),reportAborted:r.reports.map(s=>s.signal.aborted),stops:r.subscriptions.map(s=>s.stops)}]))`);}
async function resolveStart(name,runId,index=-1){await action(`window.__fixture.records.${name}.starts.at(${index}).resolve({runId:${JSON.stringify(runId)}})`);}
async function resolveReport(name,value,index=-1){await action(`window.__fixture.records.${name}.reports.at(${index}).resolve(${JSON.stringify(value)})`);}
async function geometry(label){const m=await evaluate('({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,height:innerHeight,scrollHeight:document.documentElement.scrollHeight})');measurements.push({name:label,...m});check(label+' actual viewport/no horizontal overflow',()=>assert.ok(m.scrollWidth<=m.width,`${m.scrollWidth} > ${m.width}`));}
/*
 * 布局契约（只量几何，不量文案）：左右两列共用同一条头像轨道、同一条名字基线，
 * 随机图标必须落在连线正中央。四态切换时这些值都不许变。
 */
async function layout(){return evaluate(`(()=>{const box=s=>{const e=document.querySelector(s);if(!e)return null;const b=e.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2,t:b.top,w:b.width,h:b.height};};return {avatar:box('.zzz-login-duo-avatar'),slot:box('.zzz-login-duo-right .zzz-login-duo-slot'),nameL:box('.zzz-login-duo-person .zzz-login-duo-name'),nameR:box('.zzz-login-duo-right .zzz-login-duo-name'),shuffle:box('.zzz-login-duo-shuffle'),bridge:box('.zzz-login-duo-bridge'),card:box('.zzz-login-duo')};})()`);}
function checkAlign(label,m){check(label,()=>{for(const k of ['avatar','slot','shuffle','bridge','card'])assert.ok(m[k],'missing '+k);assert.ok(Math.abs(m.avatar.w-m.slot.w)<=1,`avatar/slot width ${m.avatar.w}/${m.slot.w}`);assert.ok(Math.abs(m.avatar.y-m.slot.y)<=1,`avatar/slot center y ${m.avatar.y}/${m.slot.y}`);if(m.nameL&&m.nameR)assert.ok(Math.abs(m.nameL.t-m.nameR.t)<=1,`name row top ${m.nameL.t}/${m.nameR.t}`);assert.ok(Math.abs(m.shuffle.x-m.bridge.x)<=1,`shuffle x ${m.shuffle.x}/${m.bridge.x}`);});}
async function duoHeight(name='a'){return evaluate(`document.querySelector('#${name} .zzz-login-duo')?.getBoundingClientRect().height ?? null`);}
try{
 await until(async()=>{try{return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok;}catch{return false;}},'own Chrome');
 const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})).json();ws=new WebSocket(target.webSocketDebuggerUrl);await once(ws,'open');
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.rej(new Error(JSON.stringify(m.error))):p.res(m.result);}}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);else if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')errors.push(m.params.args.map(a=>a.value??a.description).join(' '));});
 await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:pathToFileURL(resolve(dir,'strict.html')).href});await until(()=>evaluate('!!window.__fixture'),'StrictMode mount');await settle();
 let c=await counts();check('StrictMode dual mounts do not auto-start',()=>{assert.equal(c.a.starts,0);assert.equal(c.b.starts,0);});
 let s=await state('a');check('idle shows the duo card with the associate CTA and no demo tabs without demo data',()=>{assert.equal(s.phase,'idle');assert.equal(s.duo,true);assert.equal(s.start,true);assert.equal(s.qr,undefined);assert.equal(s.demoTabs,0);assert.equal(s.report,false);assert.equal(s.intervals,0);assert.ok(!/AWAITING LINK|SIGNAL LINKED|CONNECTING|SYNCING/.test(s.text));assert.ok(!/[{}]/.test(s.text),'no stray JSX characters');});
 await geometry('strict-intro-1440');const idleCardH=await duoHeight('a');
 const beforeB=await state('b');await clickTestId('a','start-scan');c=await counts();check('StrictMode one click starts exactly once',()=>assert.equal(c.a.starts,1));await resolveStart('a','a-1');
 await emit('a','stage',{seq:1,label:'申请二维码'});await emit('a','qr',{seq:2,dataUrl:png,ttlMs:7200});s=await state();measurements.push({name:'sdk-ttl-7200',...s});
 check('inline QR takes over the proxy slot with the SDK 7.2s TTL',()=>{assert.equal(s.phase,'scanning');assert.equal(s.qr,png);assert.match(s.countdown,/有效期 00:0[78]/);assert.equal(s.mask,null);assert.equal(s.cancel,true);assert.equal(s.start,false);assert.equal(s.intervals,1);});
 const scanCardH=await duoHeight('a');
 /*
  * 卡片高度：把头像换成二维码不许把页面顶动。
  * 余量给到 8px —— 中间问候语 idle 是三行、扫码态是两行，文案长度本身就会差几像素
  * （真实代理人下更多），那不是「跳」；头像轨道的几何另由 `checkAlign()` 断言。
  */
 check('idle→scanning keeps the card height (avatar swap does not move the page)',()=>assert.ok(Math.abs(idleCardH-scanCardH)<=8,`${idleCardH} vs ${scanCardH}`));
 await action('new Promise(r=>setTimeout(r,1100))');s=await state();check('real countdown decreases',()=>assert.match(s.countdown,/有效期 00:0[5-7]/));
 await action("window.__fixture.connection('a','reconnecting')");s=await state();check('reconnect is nonfatal and keeps the QR visible',()=>{assert.equal(s.alert,undefined);assert.equal(s.qr,png);assert.equal(s.cancel,true);});
 await emit('a','stage',{seq:3,label:'全新扫码后阶段'});s=await state();measurements.push({name:'postscan-card',...s});
 check('unknown postscan stage swaps the QR for the proxy slot and shows sync progress',()=>{assert.equal(s.phase,'syncing');assert.equal(s.qr,undefined);assert.equal(s.mask,null);assert.equal(s.countdown,undefined);assert.ok(s.syncbar.width>0);assert.equal(s.intervals,0);assert.equal(s.cancel,false);assert.equal(s.update,false);});
 await emit('a','account',{seq:5,nickname:'合成绳匠',uid:'10000001',Cookie:'COOKIE_SENTINEL',token:'TOKEN_SENTINEL'});s=await state();
 check('unknown credentials never reach the page',()=>assert.ok(!/COOKIE_SENTINEL|TOKEN_SENTINEL/.test(s.text)));
 const settledText=s.text;await emit('a','account',{seq:5,nickname:'重复',uid:'10000002'});await emit('a','stage',{seq:1,label:'重放'});s=await state();
 check('seq duplicate and old replay do not append or roll back',()=>{assert.equal(s.text,settledText);assert.ok(!s.text.includes('重复'));assert.ok(!s.text.includes('重放'));});
 await emit('a','done',{seq:7,url:'https://never-navigate.invalid/'});c=await counts();check('done fetches report once, unsubscribes once',()=>{assert.equal(c.a.reports,1);assert.equal(c.a.active,0);assert.deepEqual(c.a.stops,[1]);});
 await resolveReport('a',report);s=await state();check('done -> getReport -> real report mounted in the landing archive',()=>{assert.equal(s.phase,'unlocked');assert.equal(s.report,true);assert.equal(s.nick,report.meta.nickname);assert.equal(s.intervals,0);});
 const completions=await evaluate('window.__completions');check('actual onComplete exactly once',()=>assert.deepEqual(completions,[{name:'a',runId:'a-1',nick:report.meta.nickname}]));
 const afterB=await state('b');check('two instance state isolation',()=>assert.equal(afterB.text,beforeB.text));
 /*
  * 刷新后的恢复态（宿主的快路径）：`initialReport` + `initialAccount` 首帧就该是
  * 「刚同步完」的样子——档案在下面、顶部绳匠格是同一个头像与昵称，而不是退回示例/空入口。
  */
 let restoredState=await state('c');c=await counts();measurements.push({name:'restored-first-frame',state:restoredState});
 check('restored report mounts unlocked with the runner avatar',()=>{assert.equal(restoredState.phase,'unlocked');assert.equal(restoredState.report,true);assert.equal(restoredState.duoNick,'绳匠C');assert.equal(restoredState.meAvatar,avatar);assert.equal(restoredState.start,false);});
 check('restored report never touches the adapter',()=>{assert.equal(c.c.starts,0);assert.equal(c.c.subscriptions,0);assert.equal(c.c.reports,0);assert.equal(restoredState.intervals,0);});
 /*
  * 恢复结果是**异步**到达的（宿主等 `zzz_resume`、浏览器等 IndexedDB）：
  * 空着的页面要补上，已经在扫码的流程不许被顶掉。
  */
 await clickTestId('e','start-scan');await resolveStart('e','e-1');await emit('e','qr',{seq:1,dataUrl:png,ttlMs:8000});
 await action('window.__fixture.restoreLate()');await settle();
 restoredState=await state('d');measurements.push({name:'restored-late',state:restoredState});
 check('late restore fills the empty page with report + identity',()=>{assert.equal(restoredState.phase,'unlocked');assert.equal(restoredState.report,true);assert.equal(restoredState.duoNick,'绳匠D');});
 check('restored avatar from a non-CDN host is dropped to the initial',()=>{assert.equal(restoredState.meAvatar,undefined);assert.equal(restoredState.meInitial,true);});
 const busyE=await state('e');
 check('late restore never hijacks a flow already running',()=>{assert.equal(busyE.phase,'scanning');assert.equal(busyE.qr,png);assert.equal(busyE.report,false);assert.equal(busyE.duoNick,undefined);});
 await clickTestId('e','cancel-link');s=await state('e');check('cancelling the restored instance leaves no timers behind',()=>{assert.equal(s.phase,'idle');assert.equal(s.intervals,0);});
 await clickTestId('b','start-scan');await resolveStart('b','b-1');await emit('b','qr',{seq:1,dataUrl:png});s=await state('b');check('missing SDK TTL yields no invented countdown',()=>assert.ok(!/00:\d\d/.test(s.countdown??'')));
 await emit('b','qr',{seq:2,dataUrl:png,ttlMs:1100});await action('new Promise(r=>setTimeout(r,2200))');s=await state('b');measurements.push({name:'expired-qr',...s});
 check('TTL expires, timer stops, reissue stays available',()=>{assert.match(s.countdown,/二维码已过期/);assert.equal(s.reissue,true);assert.equal(s.intervals,0);});
 const metaBox=await evaluate(`(()=>{const e=document.querySelector('#b .zzz-login-duo-meta');if(!e)return null;const r=e.getBoundingClientRect();return {h:r.height,w:r.width};})()`);
 check('expired QR meta stays on one line (icons instead of text buttons)',()=>assert.ok(metaBox&&metaBox.h<28,JSON.stringify(metaBox)));
 await emit('b','qr',{seq:3,dataUrl:png,ttlMs:4500});s=await state('b');check('fresh QR clears expiry and restarts countdown',()=>{assert.match(s.countdown,/有效期 00:0[45]/);assert.equal(s.mask,null);assert.equal(s.reissue,false);assert.equal(s.intervals,1);});
 await emit('b','error',{seq:4,message:'模拟采集失败'});s=await state('b');check('error keeps the dimmed QR, stops timer/spinner, keeps a way out',()=>{assert.match(s.alert,/模拟采集失败/);assert.ok(s.mask.width>0);assert.equal(s.spinner,null);assert.equal(s.intervals,0);assert.equal(s.cancel,true);});
 await clickTestId('b','cancel-link');await clickTestId('b','start-scan');await resolveStart('b','b-2');await emit('b','qr',{seq:1,dataUrl:png,ttlMs:8000});await emit('b','cancelled',{seq:2,reason:'fixture取消'});s=await state('b');check('cancel stops subscription/timer/spinner',()=>{assert.equal(s.phase,'idle');assert.equal(s.qr,undefined);assert.equal(s.spinner,null);assert.equal(s.alert,undefined);assert.equal(s.intervals,0);});
 // 已解锁后重新授权：新的 run 中途换掉 adapter，旧的那个 getReport 必须被 abort 且不许落地。
 await clickTestId('a','update-report');await resolveStart('a','a-2');await emit('a','done',{seq:1});c=await counts();check('re-auth fetches a second report',()=>assert.equal(c.a.reports,2));await action('window.__fixture.replaceAdapter()');c=await counts();s=await state();
 measurements.push({name:'adapter-prop-change',counts:c,state:s});check('adapter change aborts/unsubscribes old run',()=>{assert.equal(c.a.active,0);assert.equal(c.a.aborted.at(-1),true);assert.equal(c.a.reportAborted[1],true);});
 const startBtnShown=await evaluate("!!document.querySelector('#a [data-testid=start-scan]')");
 check('adapter change resets QR/timer and never auto-starts',()=>{assert.equal(s.phase,'idle');assert.equal(s.qr,undefined);assert.equal(s.intervals,0);assert.equal(c.replacement.starts,0);assert.ok(startBtnShown);});
 await resolveReport('a',second,1);s=await state();check('late getReport cannot render after adapter change',()=>{assert.equal(s.report,false);assert.equal(s.phase,'idle');});
 await clickTestId('a','start-scan');await resolveStart('replacement','adapter-new');c=await counts();check('adapter change permits user restart with new transport',()=>assert.equal(c.replacement.active,1));
 await emit('replacement','error',{seq:1,message:'end'});await action('window.__syncDone=true');await action(`document.querySelector('#a [data-testid=cancel-link]').click()`);await settle();
 await clickTestId('a','start-scan');await resolveStart('replacement','synchronous-done');c=await counts();check('synchronous subscribe done unsubscribes and fetches exactly once',()=>{assert.equal(c.replacement.reports,1);assert.equal(c.replacement.active,0);assert.equal(c.replacement.stops.at(-1),1);});
 await resolveReport('replacement',second);s=await state();check('synchronous done renders the report',()=>{assert.equal(s.phase,'unlocked');assert.equal(s.report,true);assert.equal(s.nick,second.meta.nickname);});
 await action('window.__syncDone=false');await clickTestId('a','update-report');await resolveStart('replacement','reused-no-qr');
 await emit('replacement','stage',{seq:1,label:'复用本次会话的登录态'});await emit('replacement','stage',{seq:2,label:'开始取数'});s=await state();measurements.push({name:'reused-session-no-qr',state:s});
 check('session reuse without QR has no blank mask/countdown or timer',()=>{assert.equal(s.phase,'syncing');assert.equal(s.qr,undefined);assert.equal(s.mask,null);assert.equal(s.countdown,undefined);assert.equal(s.intervals,0);assert.match(s.text,/正在整理我们的相遇记录/);assert.ok(!s.buttons.includes('重新建立通讯'));});
 await emit('replacement','done',{seq:3});await resolveReport('replacement',report);s=await state();c=await counts();check('session reuse stage -> done retrieves and renders report',()=>{assert.equal(s.phase,'unlocked');assert.equal(s.nick,report.meta.nickname);assert.equal(c.replacement.reports,2);assert.equal(c.replacement.active,0);});
 await emit('replacement','error',{seq:4,message:'stop'});await action(`document.querySelector('#a [data-testid=cancel-link]')?.click()`);await settle();
 await clickTestId('a','update-report');const pendingStart=(await counts()).replacement.starts-1;await action('window.__fixture.remount()');await clickTestId('a','start-scan');
 await resolveStart('replacement','a-NEW');await resolveStart('replacement','a-STALE',pendingStart);c=await counts();check('late start after unmount/remount cannot subscribe or replace new run',()=>assert.equal(c.replacement.aborted[pendingStart],true));
 const ids=await evaluate('window.__fixture.records.replacement.subscriptions.map(s=>s.runId)');check('stale start never subscribed',()=>{assert.ok(!ids.includes('a-STALE'));assert.equal(ids.at(-1),'a-NEW');});
 await emit('replacement','qr',{seq:1,dataUrl:png,ttlMs:99000});await geometry('strict-qr-1440');await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await settle();await geometry('strict-qr-390');
 await action('window.__fixture.hide()');let resources=await counts();s=await state();measurements.push({name:'unmount-active-run',counts:resources,intervals:s?.intervals});
 check('unmount aborts active run, unsubscribes, timer zero',()=>{assert.equal(resources.replacement.active,0);assert.equal(resources.replacement.aborted.at(-1),true);assert.equal(s?.phase,undefined);assert.equal(s?.intervals,0);});
 await action('window.__fixture.show()');await action('window.__fixture.unmount()');const finalTimers=await evaluate('window.__intervals.size');check('all app unmount actual timers zero',()=>assert.equal(finalTimers,0));
 // Production node page: real HTTP adapter with browser-injected fake transport.
 await send('Page.navigate',{url:pathToFileURL(resolve(dir,'node-login.html')).href});await until(()=>evaluate('!!document.querySelector("[data-testid=start-scan]")'),'node page mount');await settle();
 const initialHttp=await evaluate('({requests:window.__http.requests.length,sources:window.__http.sources.length})');check('node actual no automatic HTTP/SSE',()=>assert.deepEqual(initialHttp,{requests:0,sources:0}));await geometry('node-intro-390');
 checkAlign('idle: avatar / associate slot share one row track, wire icon centered',await layout());
 await action('document.querySelector("[data-testid=start-scan]").click()');await until(()=>evaluate('window.__http.sources.length===1'),'node fake SSE');await action(`window.__http.sources[0].emit('qr',{seq:1,dataUrl:${JSON.stringify(png)},ttlMs:6500})`);await geometry('node-qr-390');
 checkAlign('scanning: QR replaces the slot in place, centers still aligned',await layout());
 await action("window.__http.sources[0].emit('error')");const hint=await evaluate('({text:document.body.innerText,alert:!!document.querySelector("[role=alert]")})');check('node reconnect is nonfatal',()=>{assert.equal(hint.alert,false);assert.ok(!/失败：/.test(hint.text));});
 await action("window.__http.sources[0].emit('account',{seq:2,nickname:'合成绳匠',uid:'10000001'});window.__http.sources[0].emit('done',{seq:3});");await until(()=>evaluate('!!document.querySelector(".main-chart svg")'),'node full ZzzReport');await settle();
 await geometry('node-report-390');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await settle();await geometry('node-report-1440');
 checkAlign('linked: both avatars shrink equally and stay center-aligned',await layout());
 const real=await evaluate(`(()=>{const svg=document.querySelector('.main-chart svg').getBoundingClientRect();return {svg:{width:svg.width,height:svg.height},summary:document.querySelectorAll('.detail-char').length,phase:document.querySelector('[data-testid=zzz-stats-app]').getAttribute('data-phase'),requests:window.__http.requests,sseClosed:window.__http.sources[0].closed,intervals:window.__intervals.size};})()`);
 measurements.push({name:'node-full-workflow',...real});
 check('node page done renders actual full report (39 summary, nonzero SVG)',()=>{assert.equal(real.phase,'unlocked');assert.equal(real.summary,39);assert.ok(real.svg.width>100&&real.svg.height>100);assert.equal(real.requests.length,2);assert.match(real.requests[1].url,/api\/report\?runId=http-fixture/);assert.equal(real.sseClosed,true);assert.equal(real.intervals,0);});
 check('all browser console errors and uncaught exceptions zero',()=>assert.deepEqual(errors,[]));
}catch(e){failures.push({name:'harness',error:e.stack});console.error(e.stack);}finally{
 ws?.close();for(const p of pending.values()){clearTimeout(p.timer);p.rej(new Error('Chrome closed'));}pending.clear();if(chrome.exitCode===null&&chrome.signalCode===null){chrome.kill('SIGTERM');if(!await Promise.race([exited.then(()=>true),delay(3000).then(()=>false)])){chrome.kill('SIGKILL');await exited;}}
 check('owned Chrome PID gone',()=>assert.throws(()=>process.kill(chrome.pid,0),e=>e.code==='ESRCH'));const portClosed=await new Promise(r=>{const s=connect(port,'127.0.0.1');s.once('error',e=>r(e.code==='ECONNREFUSED'));s.once('connect',()=>{s.destroy();r(false);});});check('owned CDP port released',()=>assert.equal(portClosed,true));assert.equal(resolve(profile),resolve(dir,'chrome-profile'));assert.ok(dir.startsWith('/tmp/report-login-browser-'));/*
 * Chrome 退出瞬间还在往 profile 里写（Local State / Default 下的缓存），
 * `rm` 会在 Linux 上撞 `ENOTEMPTY`（CI 实测，断言全过了却在收尾挂掉，整个回归因此变红）。
 * `maxRetries` 是 Node `rm` 自带的退避重试，正好对付这种「刚删完又冒出文件」。
 */await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});measurements.push({name:'cleanup',pid:chrome.pid,port,portClosed});const evidence={dir,measurements,failures,errors};await writeFile(resolve(dir,'evidence.json'),JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));process.exitCode=failures.length?1:0;
}
