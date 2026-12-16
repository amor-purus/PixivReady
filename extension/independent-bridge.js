/* Worker integration. Network work runs outside the serialized control/notification queue. */
let independentTask=null;
function independentDetail(j){
  const p=j.independent;if(!p)return '';
  if(p.stage==='metadata')return '独立：获取资源清单。';
  if(p.stage==='failed')return '独立路径未完成（'+(p.reason||'请求失败')+'）；原网页继续。';
  if(p.stage==='ready')return `独立：${p.verified}/${p.total} 张已验证；作品可独立阅读。`;
  return `独立下载 ${p.downloaded}/${p.total}，验证 ${p.verified}/${p.total}。`;
}
function independentReason(e){if(e?.mediaCode)return IndependentMedia.explain(e);const m=String(e?.message||'');return /^HTTP (401|403|404|429|5\d\d)$/.test(m)?m: m==='preview slot limit'?'本地预览已满，请确认旧通知并关闭旧阅读器':/limit|oversized/.test(m)?'超过资源预算':/unsupported|manifest/.test(m)?'作品类型或清单不支持':/content type|incomplete response|empty response/.test(m)?'响应不完整或非图片':'网络或验证失败';}
function independentMetrics(j){const p=j.independent;if(!p)return {};return {independentTotal:p.total||0,independentDownloaded:p.downloaded||0,independentVerified:p.verified||0,independentBytes:p.bytes||0,independentPeak:p.peak||0,independentFailed:p.stage==='failed'?1:0,independentErrorCode:p.errorCode||0,independentErrorPage:p.errorPage||0,independentErrorPhase:p.errorPhase||0,independentHTTP:p.httpStatus||0,independentRetries:p.retries||0,...(p.readyMs!=null?{independentReadyMs:p.readyMs}:{})};}
function deletePreview(token){if(typeof caches==='undefined')return Promise.resolve();return caches.delete(IndependentMedia.cacheName(token)).catch(()=>{});}
function stopIndependent(j,keepReady=false){if(!j)return;if(keepReady&&j.independent?.stage==='ready')return;
  if(independentTask?.token===j.token){const t=independentTask;independentTask=null;t.controller.abort();t.promise.finally(()=>deletePreview(j.token)).catch(()=>{});}else void deletePreview(j.token);
}
function ensureIndependent(j){
  if(j.mode!=='click'||j.variant!=='independent'||typeof caches==='undefined'||typeof createImageBitmap!=='function'||['ready','failed'].includes(j.independent?.stage)||independentTask?.token===j.token)return;
  const controller=new AbortController(), token=j.token, id=C.artwork(j.url)?.id;if(!id)return;
  const task={token,controller,promise:null};independentTask=task;
  const progress=p=>serial(async()=>{if(controller.signal.aborted)return;const current=await get();if(current?.token!==token||current.mode!=='click')return;if(Date.now()>=current.deadline){await expire(current);return;}
    current.independent={...p,...(p.stage==='ready'?{readyMs:Date.now()-current.created}:{})};await put(current);if(p.stage==='ready')await finishIndependent(current);});
  task.promise=(async()=>{try{if((await previewEntries()).length>=MAX_RETAINED_PREVIEWS)throw Object.assign(Error('preview slot limit'),{mediaCode:IndependentMedia.ERR.SLOTS});await deletePreview(token);if(controller.signal.aborted)return;const cache=await caches.open(IndependentMedia.cacheName(token));await IndependentMedia.run({id,token,signal:controller.signal,cache,progress});}
    catch(e){await deletePreview(token);if(!controller.signal.aborted)await serial(async()=>{const current=await get();if(current?.token!==token||current.mode!=='click')return;const d=IndependentMedia.diagnosis(e);current.independent={...current.independent,stage:'failed',reason:independentReason(e),errorCode:d.code,errorPage:d.page,errorPhase:d.phase,httpStatus:d.status,retries:Number.isInteger(e?.mediaRetries)?Math.min(3,Math.max(0,e.mediaRetries)):(current.independent?.retries||0)};await put(current);});}
    finally{if(controller.signal.aborted)await deletePreview(token);if(independentTask===task)independentTask=null;}})();
  task.promise.catch(()=>{});
}
async function cleanPreviewCaches(){if(typeof caches==='undefined')return;const j=await get(),entries=await previewEntries(),keep=new Set(entries.map(e=>IndependentMedia.cacheName(e.token)));if(j)keep.add(IndependentMedia.cacheName(j.token));for(const name of await caches.keys())if(name.startsWith(IndependentMedia.prefix)&&!keep.has(name))await caches.delete(name);}
