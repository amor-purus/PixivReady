const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../extension/page.js'),'utf8');
const origin='https://www.pixiv.net/en/', url='https://www.pixiv.net/en/artworks/123';
function deferred(){let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};}
function fixture({reply=async()=>({ok:true}),code=source}={}){
  const pref=deferred(),messages=[],nav=[],warnings=[];let click,changed;
  class Anchor{constructor(href=url,target='',download=false){Object.assign(this,{href,target,download});}hasAttribute(n){return n==='download'&&this.download;}}
  const location={href:origin,assign(u){nav.push(u);}};
  const document={visibilityState:'visible'};
  const C={eligibleClick:e=>e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&!e.defaultPrevented,artwork:u=>/^https:\/\/www\.pixiv\.net\/en\/artworks\/\d+$/.test(u)?{url:u}:null,sameWork:(a,b)=>a===b};
  const chrome={runtime:{id:'test',sendMessage(m){messages.push(m);return reply(m);}},storage:{local:{get:()=>pref.promise},onChanged:{addListener(fn){changed=fn;}}}};
  vm.runInNewContext(code,{PixivReady:C,chrome,window:{addEventListener(n,fn){if(n==='click')click=fn;}},HTMLAnchorElement:Anchor,location,document,console:{warn:(...args)=>warnings.push(args)}});
  function event(o={}){let prevented=0,stopped=0;const e={button:0,composedPath:()=>[{},new Anchor()],preventDefault(){prevented++;},stopImmediatePropagation(){stopped++;},...o};const result=click(e);return {result,get prevented(){return prevented;},get stopped(){return stopped;}};}
  return {pref,messages,nav,warnings,location,document,chrome,Anchor,event,change:v=>changed({enabled:{newValue:v}},'local')};
}
async function flush(){await Promise.resolve();await Promise.resolve();}
test('early click reaches authoritative worker before settings resolve',async()=>{const f=fixture(),e=f.event();assert.equal(e.prevented,1);assert.equal(e.stopped,1);await e.result;assert.equal(f.messages.length,1);assert.equal(f.messages[0].startupPending,true);assert.deepEqual(f.nav,[]);});
test('known disabled setting leaves native navigation untouched',async()=>{const f=fixture();f.pref.resolve({enabled:false});await flush();const e=f.event();await e.result;assert.equal(e.prevented,0);assert.equal(f.messages.length,0);});
test('stale initialization snapshot cannot undo disabled change',async()=>{const f=fixture();f.change(false);f.pref.resolve({enabled:true});await flush();const e=f.event();await e.result;assert.equal(e.prevented,0);assert.equal(f.messages.length,0);});
test('stale initialization snapshot cannot undo enabled change',async()=>{const f=fixture();f.change(true);f.pref.resolve({enabled:false});await flush();await f.event().result;assert.equal(f.messages.length,1);assert.equal(f.messages[0].startupPending,false);});
test('storage failure does not permanently disable click handling',async()=>{const f=fixture();f.pref.reject(Error('storage'));await flush();await f.event().result;assert.equal(f.messages.length,1);});
test('worker rejection restores original navigation once',async()=>{const f=fixture({reply:async()=>({ok:false})});await f.event().result;assert.deepEqual(f.nav,[url]);});
test('transport error falls back without leaking URL in logs',async()=>{const f=fixture({reply:async()=>{throw Error(url);}});await f.event().result;assert.deepEqual(f.nav,[url]);assert.doesNotMatch(JSON.stringify(f.warnings),/https:/);});
test('no fallback if source changed or is hidden',async()=>{for(const change of [f=>f.location.href=url,f=>f.document.visibilityState='hidden']){const d=deferred(),f=fixture({reply:()=>d.promise}),e=f.event();change(f);d.resolve({ok:false});await e.result;assert.deepEqual(f.nav,[]);}});
test('older rejection cannot navigate over a newer click',async()=>{const d=deferred();let n=0;const f=fixture({reply:()=>++n===1?d.promise:Promise.resolve({ok:true})});const old=f.event();await f.event().result;d.resolve({ok:false});await old.result;assert.deepEqual(f.nav,[]);});
test('modified, middle, non-anchor, download, non-artwork, same-artwork and custom target remain native',async()=>{const f=fixture();const cases=[{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},{button:1},{defaultPrevented:true},{composedPath:()=>[{}]},{composedPath:()=>[new f.Anchor(url,'',true)]},{composedPath:()=>[new f.Anchor('https://example.com/')]},{composedPath:()=>[new f.Anchor(url,'named')]}];for(const o of cases){const e=f.event(o);await e.result;assert.equal(e.prevented,0);}f.location.href=url;const e=f.event();await e.result;assert.equal(e.prevented,0);assert.equal(f.messages.length,0);});
test('invalidated extension leaves native navigation untouched',async()=>{const f=fixture();f.chrome.runtime.id=undefined;const e=f.event();await e.result;assert.equal(e.prevented,0);assert.equal(f.messages.length,0);});
test('v0.6.0 startup guard reproduces an unhandled early click; v0.6.1 handles it',async()=>{const baseline=source.replace('let enabled=null, revision=0, intent=0','let enabled=false, revision=0, intent=0');const old=fixture({code:baseline}),now=fixture();const e=old.event();await e.result;assert.equal(e.prevented,0);assert.equal(old.messages.length,0);const n=now.event();await n.result;assert.equal(n.prevented,1);assert.equal(now.messages.length,1);});
