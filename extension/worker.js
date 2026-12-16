importScripts('core.js');
importScripts('native.js');
importScripts('independent.js');
importScripts('independent-bridge.js');
importScripts('preview-store.js');
const C=PixivReady, KEY='managedJob', ALARM='pixiv-ready-expiry';
const COMPLETE='unacknowledged';
let tail=Promise.resolve();
async function completions(){return (await chrome.storage.session.get({[COMPLETE]:[]}))[COMPLETE];}
async function badge(list){try{await chrome.action.setBadgeBackgroundColor({color:'#167849'});await chrome.action.setBadgeText({text:list.length?String(Math.min(list.length,999)):''});}catch{}}
async function publish(list){await chrome.storage.session.set({[COMPLETE]:list});await badge(list);}
async function notifyDone(j){const list=await completions();if(list.some(x=>x.token===j.token))return;const entry={token:j.token,source:j.source,target:j.target,url:j.url,sourceUrl:j.sourceUrl,pages:j.pages,previewReady:j.independent?.stage==='ready'&&j.previewReady===true,detail:j.previewReady===true?`作品已就绪：全部 ${j.pages} 张常规显示规格图片已下载并验证。打开作品即可独立阅读；原网页无需等待。`:j.bitmapCount>0?`已完成预加载：全部 ${j.pages} 张作品图通过解码验证（含位图验证，显示时可能再次解码）。`:`已完成预加载：全部 ${j.pages} 张作品图已解码。`,state:'completed'};await publish([...list,entry]);
  try{await chrome.notifications.create('ready-'+j.token,{type:'basic',iconUrl:'icon.png',title:entry.previewReady?'Pixiv Ready · 作品已就绪':'Pixiv Ready · 已完成预加载',message:entry.detail,requireInteraction:true,buttons:[{title:'打开作品'},{title:'已完成（确认）'}]});}catch{}
  for(const id of new Set([j.source,j.target]))try{await chrome.tabs.sendMessage(id,{type:'STATUS',...entry,native:nativeReady});}catch{}
}
async function ack(entry){await publish((await completions()).filter(x=>x.token!==entry.token));if(entry.previewReady)await acknowledgePreview(entry.token);try{await chrome.notifications.clear('ready-'+entry.token);}catch{}for(const id of new Set([entry.source,entry.target]))try{await chrome.tabs.sendMessage(id,{type:'STATUS',state:'acknowledged',token:entry.token,url:entry.url});}catch{}}
async function openOriginal(entry){try{let t;try{t=await chrome.tabs.get(entry.target);}catch{}if(!t||!C.sameWork(t.url,entry.url)){if(!entry.previewReady||!C.artwork(entry.url))return false;t=await chrome.tabs.create({url:entry.url,active:true});}else await chrome.tabs.update(t.id,{active:true,autoDiscardable:true});try{await chrome.windows.update(t.windowId,{focused:true});}catch{}return true;}catch{return false;}}
async function openEntry(entry){return entry.previewReady?openPreview(entry.token):openOriginal(entry);}
async function finishIndependent(j){
  const p=j.independent;if(j.mode!=='click'||!p||p.stage!=='ready'||!Number.isInteger(p.total)||p.total<1||p.total>200||p.verified!==p.total||p.downloaded!==p.total)return false;
  const current=await get();if(current?.token!==j.token)return false;
  j.previewReady=true;j.pages=p.total;
  await retainPreview(j);await notifyDone(j);
  // Preserve the verified media after the active job ends. The completion owns its lifetime.
  await release(j,{keepIndependent:true});await record(j,'media-ready');
  if(await activeSource(j))try{await openPreview(j.token,j);}catch(e){console.warn('Pixiv Ready: preview auto-open failed',e);}
  return true;
}
async function finish(j){await notifyDone(j);if(await activeSource(j)){try{const t=await chrome.tabs.get(j.target);if(C.sameWork(t.url,j.url))await chrome.tabs.update(j.target,{active:true,autoDiscardable:true});}catch{}}await release(j);await record(j,'ready');}

function serial(fn){const p=tail.then(async()=>{try{return await fn();}finally{try{await syncNative();}catch(e){console.warn('Pixiv Ready panel:',e);}}});tail=p.catch(e=>console.warn('Pixiv Ready:',e));return p;}
async function get(){return (await chrome.storage.session.get(KEY))[KEY]||null;}
async function put(j){await chrome.storage.session.set({[KEY]:j}); await chrome.alarms.create(ALARM,{when:j.deadline});}
async function tell(j,state,detail=''){try{await chrome.tabs.sendMessage(j.source,{type:'STATUS',token:j.token,state,detail,url:j.url,native:nativeReady});}catch{}}
async function release(j,{close=false,notice='',keepIndependent=false}={}){
  stopIndependent(j,keepIndependent);
  if(notice&&notice!=='done')await retainFailure(j,notice,notice==='cancelled'?'任务已取消或被新任务替代。':notice==='closed'?'任务已结束，未确认全部图片就绪。':'未确认全部图片就绪。');
  await chrome.storage.session.remove(KEY);await chrome.alarms.clear(ALARM);
  if(close){try{const t=await chrome.tabs.get(j.target);if(!t.active) await chrome.tabs.remove(j.target);else await chrome.tabs.update(j.target,{autoDiscardable:true});}catch{}}
  else {try{await chrome.tabs.update(j.target,{autoDiscardable:true});}catch{}}
  if(notice)await tell(j,notice);
}
async function settings(){return chrome.storage.local.get({enabled:true,hover:true,accelerate:true,diagnostics:true,experiment:'independent'});}
async function record(j,outcome,now=Date.now()){
  if(!j.clickAt||!j.diagnostics)return;
  try{if(!(await settings()).diagnostics)return;const {samples=[]}=await chrome.storage.local.get({samples:[]});
    const sample={version:chrome.runtime.getManifest?.().version||'0.5.2',outcome,accelerated:j.accelerate===true,variant:['manifest','independent'].includes(j.variant)?j.variant:'baseline',hoverHit:j.startedByHover===true,clickWaitMs:Math.max(0,now-j.clickAt),jobMs:Math.max(0,now-j.created),preloadMs:Math.max(0,j.clickAt-j.created),...C.cleanMetrics({...j.metrics,...independentMetrics(j)})};
    await chrome.storage.local.set({samples:[...samples.slice(-199),sample]});
  }catch(e){console.warn('Pixiv Ready: diagnostic write failed',e);}
}
async function activeSource(j){try{const t=await chrome.tabs.get(j.source);const w=await chrome.windows.get(t.windowId);return t.active&&w.focused&&C.sourceUrl(t.url)===j.sourceUrl;}catch{return false;}}
async function activate(j,manual=false){
  if(!manual&&!await activeSource(j)){await tell(j,'available','图片已就绪；点击打开即可切换，不会自动抢占当前页面。');return false;}
  if(manual){try{const source=await chrome.tabs.get(j.source);if(C.sourceUrl(source.url)!==j.sourceUrl)return false;}catch{return false;}}
  let t;try{t=await chrome.tabs.get(j.target);}catch{await release(j,{notice:'closed'});return false;}
  if(!manual&&!C.sameWork(t.url,j.url)){await tell(j,'timeout','目标页面已改变，请手动检查。');return false;}
  await chrome.tabs.update(j.target,{active:true,autoDiscardable:true});if(manual){try{await chrome.windows.update(t.windowId,{focused:true});}catch{}}const switchedAt=Date.now();await release(j,{notice:'done'});await record(j,manual?'manual':'ready',switchedAt);return true;
}
async function expire(j){
  if(j.mode==='click'&&j.independent?.stage==='ready'&&await finishIndependent(j))return;
  if(j.mode==='hover'||j.mode==='expired'){await release(j,{close:true,notice:j.mode==='expired'?'closed':''});return;}
  stopIndependent(j,true);await record(j,'timeout');if(j.independent&&!['ready','failed'].includes(j.independent.stage))j.independent={...j.independent,stage:'failed',reason:'任务超时'};j.clickAt=null;j.mode='expired';j.detail='尚未确认图片就绪。可手动打开或确认此状态。'+(j.independent?.stage==='failed'?'\n'+independentDetail(j):'');j.deadline=Date.now()+120000;await put(j);await tell(j,'timeout',j.detail);
}
async function start(m,s){
  const a=C.artwork(m.url), source=s.tab?.id, src=C.sourceUrl(s.url);if(!a||source==null||!src||C.sameWork(src,a.url))return {ok:false};
  const prefs=await settings();if(!prefs.enabled||(m.type==='HOVER'&&!prefs.hover))return {ok:false};
  const sourceTab=await chrome.tabs.get(source);if(!sourceTab.active||C.sourceUrl(sourceTab.url)!==src)return {ok:false};
  let j=await get();const click=m.type==='OPEN';
  if(j&&j.mode!=='expired'&&j.source===source&&j.sourceUrl===src&&j.url===a.url){
    if(click){j.clickAt=j.clickAt||Date.now();j.mode='click';j.deadline=Date.now()+180000;await put(j);await tell(j,'loading','正在确认目标作品图片…');ensureIndependent(j);}
    return {ok:true};
  }
  if(j&&!click&&(j.mode!=='hover'||Date.now()-j.created<8000))return {ok:false};
  if(j){await release(j,{close:true,notice:'cancelled'});await record(j,'superseded');}
  if(!click){const {lastHover=0}=await chrome.storage.session.get('lastHover');if(Date.now()-lastHover<8000)return {ok:false};await chrome.storage.session.set({lastHover:Date.now()});}
  const created=Date.now();
  let t;try{t=await chrome.tabs.create({url:a.url,active:false,windowId:sourceTab.windowId,openerTabId:source,index:sourceTab.index+1});}catch(e){if(click)await retainFailure({token:crypto.randomUUID(),source,sourceUrl:src,target:null,url:a.url,mode:'click'},'closed','无法创建后台标签页，未完成预加载。');return {ok:false};}
  j={token:crypto.randomUUID(),source,sourceUrl:src,target:t.id,url:a.url,mode:click?'click':'hover',created,clickAt:click?created:null,startedByHover:!click,accelerate:prefs.accelerate,variant:prefs.accelerate?C.strategy(prefs.experiment):'baseline',diagnostics:prefs.diagnostics,deadline:Date.now()+(click?180000:30000)};
  try{await put(j);await chrome.tabs.update(t.id,{autoDiscardable:false});}catch(e){await release(j,{close:true,notice:'closed'});throw e;}
  if(click){await tell(j,'loading','正在后台加载作品…');ensureIndependent(j);}return {ok:true};
}
async function handle(m,s){
  if(!m)return {ok:false};
  const popup=s.url===chrome.runtime.getURL?.('popup.html');
  const viewer=s.url?.split('#')[0]===chrome.runtime.getURL?.('viewer.html');
  if(popup&&m.type==='PREVIEW_OPEN')return {ok:await openPreview(m.token)};
  if(viewer&&['PREVIEW_INFO','PREVIEW_ORIGINAL'].includes(m.type)){const e=await previewEntry(m.token);if(!e||e.viewerTab!==s.tab?.id)return {ok:false};if(m.type==='PREVIEW_INFO')return {ok:true,pages:e.pages,url:e.url};return {ok:await openOriginal({...e,previewReady:true})};}
  const site=s.frameId===0&&s.url?.startsWith('https://www.pixiv.net/');
  if(!popup&&!site)return {ok:false};
  if(popup&&m.type==='PANEL_RETRY'){nativeRetryAt=0;await reconnectNative();return {ok:true};}
  if(popup&&m.type==='PANEL_PAUSE'){await pauseNative();return {ok:true};}
  if(popup&&m.type==='PANEL_ACTION')return {ok:await nativeAction(m.action,m.token)};
  if(['STATE','ACK','OPEN_READY'].includes(m.type)){
    const list=(await completions()).filter(x=>popup||(s.tab?.id===x.source&&C.sourceUrl(s.url)===x.sourceUrl)||(s.tab?.id===x.target&&C.sameWork(s.url,x.url)));
    if(m.type==='STATE'){const j=await get();const job=site&&j?.source===s.tab?.id&&j.sourceUrl===C.sourceUrl(s.url)&&j.mode!=='hover'&&!list.some(x=>x.token===j.token)?{token:j.token,url:j.url,state:j.mode==='expired'?'timeout':'loading',detail:j.mode==='expired'?'尚未确认图片就绪。':j.detail||'正在后台加载作品…'}:null;return {ok:true,completed:list,job,native:nativeReady,nativeError:popup?nativeError:undefined,nativePhase:popup?nativePhase:undefined,panelEvents:popup?nativeEvents.slice():undefined,panelItems:popup?await panelItems():undefined};}
    const entry=list.find(x=>x.token===m.token);if(!entry)return {ok:false};
    if(m.type==='ACK'){await ack(entry);return {ok:true};}return {ok:await openEntry(entry)};
  }
  if(!site)return {ok:false};
  if(m.type==='OPEN'||m.type==='HOVER')return start(m,s);
  let j=await get();if(!j)return {managed:false};
  if(Date.now()>=j.deadline){await expire(j);j=await get();if(!j)return {managed:false};}
  if(m.type==='PROBE'&&s.tab?.id===j.target){
    if(!C.sameWork(s.url,j.url))return {managed:false};
    ensureIndependent(j);
    if(j.independent?.stage==='ready'&&await finishIndependent(j))return {managed:false};
    if(j.diagnostics)j.metrics=C.cleanMetrics(m.metrics);
    if(j.mode==='click'){
      if(m.ready===true&&Number.isInteger(m.pages)&&m.pages>0){j.pages=m.pages;j.bitmapCount=Number.isInteger(m.bitmapCount)&&m.bitmapCount>0?m.bitmapCount:0;await finish(j);return {managed:false};}
      else if(Date.now()-(j.lastNotice||0)>1000){j.lastNotice=Date.now();j.detail=String(m.detail||'正在检测图片…').slice(0,120);await put(j);await tell(j,'loading',j.detail);}
    }
    return {managed:true,expired:j.mode==='expired',accelerate:j.accelerate===true,diagnostics:j.diagnostics===true,variant:j.variant,clicked:j.mode==='click'};
  }
  if(s.tab?.id!==j.source||C.sourceUrl(s.url)!==j.sourceUrl||m.token!==j.token)return {ok:false};
  if(m.type==='CANCEL'){await release(j,{close:true,notice:'cancelled'});await record(j,'cancelled');return {ok:true};}
  if(m.type==='NOW'){if(j.mode==='click'){return {ok:await openEntry(j)};}return {ok:await activate(j,true)};}
  return {ok:false};
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{serial(()=>handle(m,s)).then(reply,e=>reply({ok:false,error:String(e)}));return true;});
chrome.alarms.onAlarm.addListener(a=>{if(a.name===PANEL_RETRY){serial(nativeTick);return;}if(a.name===ALARM)serial(async()=>{const j=await get();if(j){if(Date.now()>=j.deadline)await expire(j);else await chrome.alarms.create(ALARM,{when:j.deadline});}});});
chrome.tabs.onRemoved.addListener(id=>serial(async()=>{await dropViewer(id);const j=await get();if(!j)return;if(id===j.source){if(j.mode==='hover'){await release(j,{close:true});await record(j,'source-closed');}}else if(id===j.target){await release(j,{notice:'closed'});await record(j,'target-closed');}}));
// Selecting a target manually must not terminate its readiness probe.
chrome.tabs.onActivated.addListener(()=>{});
chrome.tabs.onUpdated.addListener((id,change)=>{if(!change.url)return;serial(async()=>{await dropViewer(id,change.url);const j=await get();if(!j)return;if(id===j.source&&C.sourceUrl(change.url)!==j.sourceUrl){if(j.mode==='hover'){await release(j,{close:true,notice:'cancelled'});await record(j,'source-navigated');}}else if(id===j.target&&!C.sameWork(change.url,j.url)&&change.url!=='about:blank'){if(j.mode==='hover')await release(j,{close:true});else{stopIndependent(j);await record(j,'redirect');delete j.independent;j.clickAt=null;j.mode='expired';j.detail='目标页面发生跳转，无法确认作品已就绪。';j.deadline=Date.now()+120000;await put(j);await tell(j,'timeout',j.detail);}}});});
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&(changes.enabled||changes.hover))serial(async()=>{const p=await settings();const j=await get();if(j&&(!p.enabled||(!p.hover&&j.mode==='hover'))){await release(j,{close:true,notice:'cancelled'});await record(j,'disabled');}});});

chrome.notifications?.onButtonClicked.addListener((id,index)=>serial(async()=>{const e=(await completions()).find(x=>'ready-'+x.token===id);if(!e)return;if(index===1)await ack(e);else if(index===0)await openEntry(e);}));
chrome.notifications?.onClicked.addListener(id=>serial(async()=>{const e=(await completions()).find(x=>'ready-'+x.token===id);if(e)await openEntry(e);}));

chrome.runtime.onStartup?.addListener(()=>serial(cleanPreviewCaches));
chrome.runtime.onInstalled?.addListener(()=>serial(cleanPreviewCaches));
