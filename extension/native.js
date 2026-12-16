// Service-worker-only bridge. No website, URL, cookie, or executable command crosses it.
const PANEL_FAILURES='panelFailures', PANEL_HOST='com.pixivready.panel.v041', PANEL_RETRY='pixiv-ready-panel-retry';
let nativePort=null, nativeReady=false, nativeRetryAt=0, nativeError='', nativeSnapshot='', nativePhase='idle', nativeLastAck=0, nativeStarted=0, nativeSeq=0, nativeAckSeq=0;
const nativeEvents=[];
function panelLog(event){nativeEvents.push({at:new Date().toISOString(),event});if(nativeEvents.length>40)nativeEvents.shift();}
async function panelFailures(){return (await chrome.storage.session.get({[PANEL_FAILURES]:[]}))[PANEL_FAILURES];}
async function retainFailure(j,state,detail){
  if(!j||j.mode==='hover')return;
  const list=await panelFailures();
  if(list.some(x=>x.token===j.token))return;
  await chrome.storage.session.set({[PANEL_FAILURES]:[...list,{token:j.token,source:j.source,target:j.target,url:j.url,sourceUrl:j.sourceUrl,state,detail,terminal:true}]});
}
async function panelItems(){
  const done=(await completions()).map(x=>({...x,terminal:true})), failed=await panelFailures(), j=await get();
  const items=[...done,...failed];
  if(j&&j.mode!=='hover'&&!items.some(x=>x.token===j.token))items.push({...j,state:j.mode==='expired'?'timeout':'loading',detail:j.mode==='expired'?(j.detail||'尚未确认全部图片就绪。'):(j.detail||'正在后台加载作品…')+(j.independent?'\n'+independentDetail(j):''),previewReady:j.independent?.stage==='ready',terminal:j.mode==='expired'});
  return items;
}
async function nativeAction(type,token){
  if(typeof token!=='string'||!['ACK','OPEN','CANCEL','ORIGINAL'].includes(type))return false;
  const e=(await panelItems()).find(x=>x.token===token);if(!e)return false;
  if(type==='OPEN')return openEntry(e);
  if(type==='ORIGINAL')return openOriginal(e);
  const j=await get();
  if(type==='CANCEL'&&j?.token===token&&j.mode==='click'){
    await release(j,{close:true,notice:'cancelled'});await record(j,'cancelled');return true;
  }
  if(type==='ACK'&&e.terminal){
    if(j?.token===token&&j.mode==='expired')await release(j,{close:false});
    if(e.state==='completed')await ack(e);
    const failed=await panelFailures();await chrome.storage.session.set({[PANEL_FAILURES]:failed.filter(x=>x.token!==token)});
    return true;
  }
  return false;
}
// Explicit global toolbar fallback; never insert an inert panel into a webpage.
async function panelBadge(items){
  const count=items.filter(x=>x.terminal).length;
  const text=count?String(Math.min(count,999)):items.length?(nativeReady?'…':'!'):'';
  try{await chrome.action.setBadgeBackgroundColor({color:!nativeReady&&items.length?'#b45309':count?'#167849':'#285b85'});await chrome.action.setBadgeText({text});if(chrome.action.setTitle)await chrome.action.setTitle({title:items.length&&!nativeReady?'Pixiv Ready：面板未连接，点击此处管理任务':'Pixiv Ready · 任务管理'});}catch{}
}
async function disconnectNative(p,reason){
  if(nativePort!==p)return;
  nativePort=null;nativeReady=false;nativePhase='disconnected';nativeError=String(reason||'本地面板已断开').slice(0,300);nativeSnapshot='';nativeRetryAt=Date.now()+30000;panelLog('disconnect: '+nativeError);
  try{p.disconnect();}catch{}
  const items=await panelItems();await panelBadge(items);
  if(items.length){await chrome.alarms.create(PANEL_RETRY,{when:nativeRetryAt});try{await chrome.notifications.create('panel-disconnected',{type:'basic',iconUrl:'icon.png',title:'Pixiv Ready · 面板未连接',message:'预加载任务仍在运行或待确认。点击 Chrome 扩展图标管理任务、重试连接。'});}catch{}}
}
async function pauseNative(){await chrome.storage.session.set({panelPaused:true});const p=nativePort;nativePort=null;nativeReady=false;nativePhase='paused';nativeError='面板已手动退出；点击连接 / 重试恢复。';panelLog('paused');try{p?.disconnect();}catch{}await chrome.alarms.clear(PANEL_RETRY);await panelBadge(await panelItems());}
async function reconnectNative(){await chrome.storage.session.remove('panelPaused');if(nativePort){const p=nativePort;nativePort=null;nativeReady=false;nativePhase='idle';try{p.disconnect();}catch{}}nativeRetryAt=0;await syncNative(true);}
async function nativeTick(){
  const items=await panelItems();
  if(!items.length&&!nativePort){await chrome.alarms.clear(PANEL_RETRY);return;}
  if(nativePort&&((!nativeReady&&Date.now()-nativeStarted>=25000)||(nativeReady&&Date.now()-nativeLastAck>=65000))){await disconnectNative(nativePort,'面板握手或心跳超时');return;}
  if(nativePort&&nativePhase!=='starting'){try{nativePort.postMessage({type:'PING'});}catch(e){await disconnectNative(nativePort,'心跳发送失败');return;}}
  await syncNative();
  if(nativePort)await chrome.alarms.create(PANEL_RETRY,{when:Date.now()+30000});
}
async function syncNative(force=false){
  const items=await panelItems();await panelBadge(items);
  if(!chrome.runtime.connectNative)return;
  if((await chrome.storage.session.get('panelPaused')).panelPaused){nativeReady=false;nativePhase='paused';await chrome.alarms.clear(PANEL_RETRY);return;}
  if(!force&&!items.length&&!nativePort){await chrome.alarms.clear(PANEL_RETRY);return;}
  if(!nativePort&&(force||Date.now()>=nativeRetryAt)){
    try{
      const p=chrome.runtime.connectNative(PANEL_HOST);nativePort=p;nativeReady=false;nativePhase='starting';nativeStarted=Date.now();nativeSnapshot='';nativeSeq=0;nativeAckSeq=0;panelLog('connect requested');
      p.onMessage.addListener(m=>serial(async()=>{
        if(nativePort!==p||!m||typeof m!=='object')return;
        if(m.type==='READY'){
          if(m.protocol!==2||m.version!=='0.4.1'){await disconnectNative(p,'面板版本不匹配，请重新安装 0.4.1');return;}
          if(nativePhase!=='starting')return;
          nativePhase='applying';nativeSnapshot='';panelLog('READY 0.4.1');await syncNative();return;
        }
        if(m.type==='APPLIED'&&nativePhase!=='starting'&&Number.isInteger(m.seq)&&m.seq>nativeAckSeq&&m.seq<=nativeSeq){nativeAckSeq=m.seq;nativeLastAck=Date.now();if(!nativeReady)panelLog('snapshot applied');nativeReady=true;nativePhase='connected';nativeError='';await panelBadge(await panelItems());return;}
        if(m.type==='PONG'&&nativeReady){nativeLastAck=Date.now();return;}
        if(m.type==='EXIT'&&nativeReady){await pauseNative();return;}
        if(!nativeReady||m.type!=='ACTION'||typeof m.requestId!=='string'||m.requestId.length>64)return;
        let ok=false;try{ok=await nativeAction(m.action,m.token);}catch{panelLog('action exception');}
        panelLog('action '+(['ACK','OPEN','CANCEL'].includes(m.action)?m.action:'invalid')+' '+(ok?'ok':'failed'));
        try{p.postMessage({type:'RESULT',requestId:m.requestId,ok});}catch{await disconnectNative(p,'操作回执发送失败');}
      }));
      p.onDisconnect.addListener(()=>{const err=chrome.runtime.lastError?.message||'本地面板连接已断开';serial(()=>disconnectNative(p,err));});
      await chrome.alarms.create(PANEL_RETRY,{when:Date.now()+30000});
    }catch(e){nativeError=String(e).slice(0,300);nativePhase='disconnected';nativeRetryAt=Date.now()+30000;panelLog('connect exception');await chrome.alarms.create(PANEL_RETRY,{when:nativeRetryAt});}
  }
  if(nativePort&&nativePhase!=='starting'){
    const payload=items.map(x=>({token:x.token,state:x.state,detail:String(x.detail||'').slice(0,240),terminal:x.terminal===true}));
    const key=JSON.stringify(payload);if(key!==nativeSnapshot){const p=nativePort;try{p.postMessage({type:'SNAPSHOT',seq:++nativeSeq,items:payload});nativeSnapshot=key;}catch{await disconnectNative(p,'状态发送失败');}}
  }else if(items.length&&!nativePort){await chrome.alarms.create(PANEL_RETRY,{when:Math.max(Date.now()+1000,nativeRetryAt)});}
}
