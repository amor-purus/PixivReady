/* Session-scoped verified-media ownership. All callers run in the worker's serial queue.
 * Keep unacknowledged notices and their cached bytes independently of the active job.
 * Acknowledgement removes the notice, not an open reader's backing data. */
const PREVIEWS='verifiedPreviews', MAX_RETAINED_PREVIEWS=4;
async function previewEntries(){return (await chrome.storage.session.get({[PREVIEWS]:[]}))[PREVIEWS];}
async function previewEntry(token){return (await previewEntries()).find(e=>e.token===token);}
async function savePreviews(entries){await chrome.storage.session.set({[PREVIEWS]:entries});}
function previewUrl(token){return chrome.runtime.getURL('viewer.html')+'#'+token;}
async function retainPreview(j){
  const list=await previewEntries();if(list.some(e=>e.token===j.token))return;
  if(list.length>=MAX_RETAINED_PREVIEWS)throw Error('preview slot limit');
  await savePreviews([...list,{token:j.token,url:j.url,target:j.target,pages:j.independent.total,bytes:j.independent.bytes,viewerTab:null,acknowledged:false}]);
}
async function acknowledgePreview(token){
  const list=await previewEntries(),e=list.find(x=>x.token===token);if(!e)return;
  if(e.viewerTab!=null){e.acknowledged=true;await savePreviews(list);return;}
  await savePreviews(list.filter(x=>x.token!==token));await deletePreview(token);
}
async function dropViewer(id,url){
  const list=await previewEntries(),e=list.find(x=>x.viewerTab===id);if(!e||url===previewUrl(e.token)||url==='about:blank')return;
  if(e.acknowledged){await savePreviews(list.filter(x=>x!==e));await deletePreview(e.token);}
  else{e.viewerTab=null;await savePreviews(list);}
}
async function openPreview(token,autoSource=null){
  const list=await previewEntries(),e=list.find(x=>x.token===token);if(!e)return false;
  let tab;try{if(e.viewerTab!=null)tab=await chrome.tabs.get(e.viewerTab);}catch{}
  if(!tab||(tab.url!==previewUrl(token)&&tab.pendingUrl!==previewUrl(token))){
    // Creation is inactive, so the reader cannot steal focus before its lease is persisted.
    if(autoSource&&!await activeSource(autoSource))return false;
    const opts={url:previewUrl(token),active:false};if(autoSource){const source=await chrome.tabs.get(autoSource.source);opts.windowId=source.windowId;opts.index=source.index+1;}
    tab=await chrome.tabs.create(opts);e.viewerTab=tab.id;await savePreviews(list);
  }
  if(autoSource&&!await activeSource(autoSource))return true;
  await chrome.tabs.update(tab.id,{active:true});if(!autoSource)try{await chrome.windows.update(tab.windowId,{focused:true});}catch{}
  return true;
}
