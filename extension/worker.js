importScripts('core.js');
importScripts('native.js');
importScripts('independent.js');
importScripts('independent-bridge.js');
importScripts('preview-store.js');
const C=PixivReady, KEY='managedJob', ALARM='pixiv-ready-expiry', COMPLETE='unacknowledged';
let tail=Promise.resolve();
function serial(fn){const p=tail.then(async()=>{try{return await fn();}finally{try{await syncNative();}catch(e){console.warn('Pixiv Ready panel:',e);}}});tail=p.catch(e=>console.warn('Pixiv Ready:',e));return p;}
async function get(){return (await chrome.storage.session.get(KEY))[KEY]||null;}
async function put(j){await chrome.storage.session.set({[KEY]:j});await chrome.alarms.create(ALARM,{when:j.deadline});}
async function completions(){return (await chrome.storage.session.get({[COMPLETE]:[]}))[COMPLETE];}
async function publish(list){await chrome.storage.session.set({[COMPLETE]:list});}
async function settings(){return chrome.storage.local.get({enabled:true,diagnostics:true});}
async function record(j,outcome){
  if(!j.diagnostics)return;
  try{if(!(await settings()).diagnostics)return;const {samples=[]}=await chrome.storage.local.get({samples:[]});
    await chrome.storage.local.set({samples:[...samples.slice(-199),{version:'0.6.1',outcome,clickWaitMs:Math.max(0,Date.now()-j.created),...C.cleanMetrics(independentMetrics(j))}]});
  }catch(e){console.warn('Pixiv Ready: diagnostic write failed',e);}
}
// Fixed labels and a boolean only; never store artwork IDs, URLs or sender metadata.
const CLICK_RESULTS=new Set(['accepted','existing','invalid','disabled','source-missing','source-changed','unsupported','error']);
async function recordClick(m,result){
  try{if(!(await settings()).diagnostics)return;const {clickSamples=[]}=await chrome.storage.local.get({clickSamples:[]});
    await chrome.storage.local.set({clickSamples:[...clickSamples.slice(-199),{version:'0.6.1',outcome:CLICK_RESULTS.has(result)?result:'error',startupPending:m.startupPending===true}]});
  }catch{console.warn('Pixiv Ready: click diagnostic write failed');}
}
async function activeSource(j){try{const t=await chrome.tabs.get(j.source),w=await chrome.windows.get(t.windowId);return t.active&&w.focused&&C.sourceUrl(t.url)===j.sourceUrl;}catch{return false;}}
async function release(j,{notice='',detail='',keepIndependent=false}={}){
  stopIndependent(j,keepIndependent);
  if(notice)await retainFailure(j,notice,detail||'已取消。');
  await chrome.storage.session.remove(KEY);await chrome.alarms.clear(ALARM);
}
async function ack(e){await publish((await completions()).filter(x=>x.token!==e.token));if(e.previewReady)await acknowledgePreview(e.token);}
async function openOriginal(e,auto=false){
  if(!C.artwork(e.url))return false;
  try{
    // Never create or activate a fallback merely because a background task failed.
    if(auto&&!await activeSource(e))return false;
    let t;try{if(e.target!=null)t=await chrome.tabs.get(e.target);}catch{}
    if(!t||!C.sameWork(t.url,e.url)){
      const opts={url:e.url,active:false};let s;try{s=await chrome.tabs.get(e.source);}catch{}
      if(s){opts.windowId=s.windowId;opts.index=s.index+1;opts.openerTabId=s.id;}
      t=await chrome.tabs.create(opts);
      const failures=await panelFailures(),stored=failures.find(x=>x.token===e.token);
      if(stored){stored.target=t.id;await chrome.storage.session.set({[PANEL_FAILURES]:failures});}
      const previews=await previewEntries(),preview=previews.find(x=>x.token===e.token);if(preview){preview.target=t.id;await savePreviews(previews);}
    }
    if(auto&&!await activeSource(e))return true;
    await chrome.tabs.update(t.id,{active:true});if(!auto)try{await chrome.windows.update(t.windowId,{focused:true});}catch{}
    return true;
  }catch{return false;}
}
async function openEntry(e){
  if(e.previewReady)return openPreview(e.token);
  const j=await get();if(j?.token===e.token){if(!await openOriginal(j))return false;await release(j);await record(j,'manual');return true;}
  return openOriginal(e);
}
async function finishIndependent(j){
  const p=j.independent;if(!p||p.stage!=='ready'||!Number.isInteger(p.total)||p.total<1||p.total>200||p.verified!==p.total||p.downloaded!==p.total)return false;
  if((await get())?.token!==j.token)return false;
  j.pages=p.total;j.previewReady=true;
  await retainPreview(j);const list=await completions();
  if(!list.some(x=>x.token===j.token))await publish([...list,{token:j.token,source:j.source,sourceUrl:j.sourceUrl,url:j.url,pages:p.total,previewReady:true,state:'completed',detail:`${p.total}/${p.total} 张已验证，可以阅读。`}]);
  await release(j,{keepIndependent:true});await record(j,'media-ready');
  if(await activeSource(j))try{await openPreview(j.token,j);}catch(e){console.warn('Pixiv Ready: reader open failed',e);}
  return true;
}
async function fallbackOriginal(j){
  const reason=j.independent?.reason||'独立阅读不可用';
  await release(j,{notice:'timeout',detail:reason+'。可打开原网页。'});await record(j,'fallback');
  await openOriginal(j,true);
}
async function expire(j){
  if(j.independent?.stage==='ready'&&await finishIndependent(j))return;
  j.independent={...j.independent,stage:'failed',reason:'加载超时',errorCode:10};
  await fallbackOriginal(j);
}
async function start(m,s){
  const a=C.artwork(m.url),source=s.tab?.id,src=C.sourceUrl(s.url);if(!a||source==null||!src||C.sameWork(src,a.url))return {ok:false,reason:'invalid'};
  const prefs=await settings();if(!prefs.enabled)return {ok:false,reason:'disabled'};
  let tab;try{tab=await chrome.tabs.get(source);}catch{return {ok:false,reason:'source-missing'};}if(!tab.active||C.sourceUrl(tab.url)!==src)return {ok:false,reason:'source-changed'};
  // Unsupported environments keep ordinary navigation rather than intercepting a click indefinitely.
  if(typeof caches==='undefined'||typeof createImageBitmap!=='function')return {ok:false,reason:'unsupported'};
  let j=await get();if(j&&j.source===source&&j.sourceUrl===src&&j.url===a.url){ensureIndependent(j);return {ok:true,reason:'existing'};}
  if(j){await release(j,{notice:'cancelled',detail:'已被新任务替代。'});await record(j,'superseded');}
  const created=Date.now();j={token:crypto.randomUUID(),source,sourceUrl:src,url:a.url,created,deadline:created+180000,diagnostics:prefs.diagnostics};
  await put(j);ensureIndependent(j);return {ok:true,reason:'accepted'};
}
async function handle(m,s){
  if(!m)return {ok:false};
  const popup=s.url===chrome.runtime.getURL('popup.html'),viewer=s.url?.split('#')[0]===chrome.runtime.getURL('viewer.html');
  if(viewer&&['PREVIEW_INFO','PREVIEW_ORIGINAL'].includes(m.type)){const e=await previewEntry(m.token);if(!e||e.viewerTab!==s.tab?.id)return {ok:false};if(m.type==='PREVIEW_INFO')return {ok:true,pages:e.pages,url:e.url};return {ok:await openOriginal(e)};}
  if(popup){
    if(m.type==='PANEL_RETRY'){nativeRetryAt=0;await reconnectNative();return {ok:true};}
    if(m.type==='PANEL_PAUSE'){await pauseNative();return {ok:true};}
    if(m.type==='PANEL_ACTION')return {ok:await nativeAction(m.action,m.token)};
    if(m.type==='STATE'){const j=await get();if(j){if(j.independent?.stage==='ready'&&await finishIndependent(j)){}else if(Date.now()>=j.deadline)await expire(j);else ensureIndependent(j);}return {ok:true,native:nativeReady,nativeError,nativePhase,panelEvents:nativeEvents.slice(),panelItems:await panelItems()};}
    return {ok:false};
  }
  if(s.frameId===0&&s.url?.startsWith('https://www.pixiv.net/')&&m.type==='OPEN'){
    let r;try{r=await start(m,s);}catch(e){await recordClick(m,'error');throw e;}
    await recordClick(m,r.reason);return r;
  }
  return {ok:false};
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{serial(()=>handle(m,s)).then(reply,e=>reply({ok:false,error:String(e)}));return true;});
chrome.alarms.onAlarm.addListener(a=>{if(a.name===PANEL_RETRY){serial(nativeTick);return;}if(a.name===ALARM)serial(async()=>{const j=await get();if(j){if(Date.now()>=j.deadline)await expire(j);else await chrome.alarms.create(ALARM,{when:j.deadline});}});});
chrome.tabs.onRemoved.addListener(id=>serial(()=>dropViewer(id)));
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.url)serial(()=>dropViewer(id,change.url));});
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.enabled)serial(async()=>{const j=await get();if(j&&!(await settings()).enabled){await release(j,{notice:'cancelled'});await record(j,'disabled');}});});
chrome.runtime.onStartup?.addListener(()=>serial(cleanPreviewCaches));
chrome.runtime.onInstalled?.addListener(()=>serial(cleanPreviewCaches));
