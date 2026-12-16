/* Worker integration. Network work runs outside the serialized control/notification queue. */
let independentTask=null;
function independentDetail(j){
  const p=j.independent;if(!p)return '';
  if(p.stage==='metadata')return '独立：获取资源清单。';
  if(p.stage==='failed')return '独立路径未完成（'+(p.reason||'请求失败')+'）；原网页继续。';
  if(p.stage==='ready')return `独立：${p.verified}/${p.total} 张已验证；扩展菜单可看预览。`;
  return `独立下载 ${p.downloaded}/${p.total}，验证 ${p.verified}/${p.total}。`;
}
function independentReason(e){const m=String(e?.message||'');return /^HTTP (401|403|404|429|5\d\d)$/.test(m)?m: /limit|oversized/.test(m)?'超过资源预算':/unsupported|manifest/.test(m)?'作品类型或清单不支持':/content type|incomplete response|empty response/.test(m)?'响应不完整或非图片':'网络或验证失败';}
function independentMetrics(j){const p=j.independent;if(!p)return {};return {independentTotal:p.total||0,independentDownloaded:p.downloaded||0,independentVerified:p.verified||0,independentBytes:p.bytes||0,independentPeak:p.peak||0,independentFailed:p.stage==='failed'?1:0,...(p.readyMs!=null?{independentReadyMs:p.readyMs}:{})};}
function deletePreview(token){if(typeof caches==='undefined')return Promise.resolve();return caches.delete(IndependentMedia.cacheName(token)).catch(()=>{});}
function stopIndependent(j,keepReady=false){if(!j)return;if(keepReady&&j.independent?.stage==='ready')return;
  if(independentTask?.token===j.token){const t=independentTask;independentTask=null;t.controller.abort();t.promise.finally(()=>deletePreview(j.token)).catch(()=>{});}else void deletePreview(j.token);
}
function ensureIndependent(j){
  if(j.mode!=='click'||j.variant!=='independent'||typeof caches==='undefined'||typeof createImageBitmap!=='function'||['ready','failed'].includes(j.independent?.stage)||independentTask?.token===j.token)return;
  const controller=new AbortController(), token=j.token, id=C.artwork(j.url)?.id;if(!id)return;
  const task={token,controller,promise:null};independentTask=task;
  const progress=p=>serial(async()=>{if(controller.signal.aborted)return;const current=await get();if(current?.token!==token||current.mode!=='click')return;
    current.independent={...p,...(p.stage==='ready'?{readyMs:Date.now()-current.created}:{})};await put(current);});
  task.promise=(async()=>{try{await deletePreview(token);if(controller.signal.aborted)return;const cache=await caches.open(IndependentMedia.cacheName(token));await IndependentMedia.run({id,token,signal:controller.signal,cache,progress});}
    catch(e){await deletePreview(token);if(!controller.signal.aborted)await serial(async()=>{const current=await get();if(current?.token!==token||current.mode!=='click')return;current.independent={...current.independent,stage:'failed',reason:independentReason(e)};await put(current);});}
    finally{if(controller.signal.aborted)await deletePreview(token);if(independentTask===task)independentTask=null;}})();
  task.promise.catch(()=>{});
}
async function cleanPreviewCaches(){if(typeof caches==='undefined')return;const j=await get();for(const name of await caches.keys())if(name.startsWith(IndependentMedia.prefix)&&(!j||name!==IndependentMedia.cacheName(j.token)))await caches.delete(name);}
