import assert from 'node:assert/strict';
import { createHttpAdapter } from '../src/http-adapter.js';
const requests=[]; const stored=new Map(); const instances=[];
class Stream {
  constructor(url) { this.url=url; this.listeners=new Map();instances.push(this); }
  addEventListener(type,fn) { this.listeners.set(type,fn); }
  removeEventListener(type) { this.listeners.delete(type); }
  close() { this.closed=true; }
}
const adapter=createHttpAdapter({ baseUrl:'/zzz', EventSource:Stream, crypto:{randomUUID:()=> 'test-session'}, sessionStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v)}, fetch:async (url,options)=>{requests.push({url,options});return {ok:true,json:async()=> url.includes('start')?{runId:'r1'}:{report:{schema:'test'}}};} });
assert.equal((await adapter.start()).runId,'r1');await adapter.start();
assert.equal(requests[0].options.headers['x-zzz-session'],requests[1].options.headers['x-zzz-session']);
const events=[],connections=[];const unsub=adapter.subscribe('r 1',e=>events.push(e),e=>connections.push(e));
assert.match(instances[0].url,/r%201/);
instances[0].listeners.get('qr')({data:JSON.stringify({dataUrl:'fake',ttlMs:10,seq:1})});
instances[0].listeners.get('error')({});
assert.equal(events[0].type,'qr');assert.equal(connections[0],'reconnecting');
unsub();assert.equal(instances[0].closed,true);assert.equal(instances[0].listeners.size,0);
assert.equal((await adapter.getReport('r1')).schema,'test');
console.log('HTTP/SSE adapter: start/session isolation/events/reconnect/disposal/report passed');
