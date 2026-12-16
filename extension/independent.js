/* Independent media pipeline. Runs in the extension service worker, not Pixiv's tab.
 * Only explicit clicks; only validated regular display URLs from authenticated metadata.
 * No guessed URLs, originals, cookie reads, third-party upload, or access-limit bypass. */
(() => {
  const MAX_PAGE=16*1024*1024, MAX_TOTAL=128*1024*1024, MAX_COUNT=200, MAX_PIXELS=16000000;
  const prefix='pixivready-preview-v043-'; // Compatible cache key; ownership is session-scoped.
  const cacheName=token=>prefix+token;
  const cacheKey=(token,i)=>`https://www.pixiv.net/__pixivready_local_only/${token}/${i}`;
  const assertLive=signal=>{if(signal?.aborted)throw signal.reason?.name==='TimeoutError'?signal.reason:Error('cancelled');};
  // Stable codes, no server message, resource URL, or private metadata in diagnostics.
  const ERR=Object.freeze({INFO:1,ANIMATION:2,PAGES:3,COUNT:4,LIMIT:5,URL:6,IDENTITY:7,HTTP:8,NETWORK:9,TIMEOUT:10,RESPONSE:11,DECODE:12,CACHE:13,UNKNOWN:14,SLOTS:15});
  function failure(code,message,{page=0,status=0}={}){const e=Error(message);e.mediaCode=code;e.mediaPage=page;e.mediaStatus=status;return e;}
  function diagnosis(e){return {phase:[1,2].includes(e?.mediaPhase)?e.mediaPhase:(e?.mediaPage>0?3:0),code:Object.values(ERR).includes(e?.mediaCode)?e.mediaCode:ERR.UNKNOWN,page:Number.isInteger(e?.mediaPage)&&e.mediaPage>=1&&e.mediaPage<=MAX_COUNT?e.mediaPage:0,status:Number.isInteger(e?.mediaStatus)&&e.mediaStatus>=100&&e.mediaStatus<=599?e.mediaStatus:0};}
  function explain(e){const d=diagnosis(e),prefix=d.page?`第 ${d.page} 张：`:d.phase===1?'作品信息：':d.phase===2?'图片清单：':'';return prefix+({1:'作品信息无效或无法识别',2:'动图暂不支持独立阅读，请打开原网页播放',3:'图片清单为空或格式异常',4:'作品总图数与清单不一致',5:'超过资源预算',6:'常规显示图片地址缺失或格式不支持',7:'图片身份或顺序与作品不一致',8:'HTTP '+d.status,9:'网络请求失败',10:'网络请求超时',11:'响应不完整或不是图片',12:'图片解码验证失败',13:'本地缓存写入失败',14:'网络或验证失败',15:'本地预览已满，请确认旧通知并关闭旧阅读器'}[d.code]);}
  // Regular image identity is sufficient; an unavailable original must not prevent viewing.
  // An identifiable contradictory original is still rejected. Never synthesize an image URL.
  function resolveManifest(info,pages,id){
    const C=PixivReady, media=C.mediaType(info,id);
    if(!media)throw failure(ERR.INFO,'manifest: invalid artwork metadata');
    if(media.type===2)throw failure(ERR.ANIMATION,'manifest: animation unsupported');
    if(media.count>MAX_COUNT)throw failure(ERR.LIMIT,'manifest: count limit');
    if(pages?.error!==false||!Array.isArray(pages.body)||!pages.body.length)throw failure(ERR.PAGES,'manifest: invalid pages');
    if(pages.body.length!==media.count)throw failure(ERR.COUNT,'manifest: inconsistent count');
    return pages.body.map((row,index)=>{
      const page=index+1, orig=row?.urls?.original;
      // If original can be identified as this work but gives another index, reject contradiction.
      if(typeof orig==='string'){
        const origIndex=C.artworkImage(orig,id);
        if(origIndex!==null&&origIndex!==index)throw failure(ERR.IDENTITY,'manifest: original index conflict',{page});
        // A recognized original for another work is also contradictory.
        try{const u=new URL(orig);const m=C.filenameIdentity(u.pathname.split('/').pop());if(u.host==='i.pximg.net'&&m&&m.id!==id)throw failure(ERR.IDENTITY,'manifest: original work conflict',{page});}catch(e){if(e?.mediaCode)throw e;}
      }
      let regular=row?.urls?.regular;
      if(row&&typeof row==='object'&&(regular==null||regular==='')&&media.count===1)regular=info.body?.urls?.regular;
      let u;try{u=new URL(regular);}catch{throw failure(ERR.URL,'manifest: display URL missing',{page});}
      if(u.protocol!=='https:'||u.host!=='i.pximg.net'||u.username||u.password||!u.pathname.startsWith('/img-master/'))throw failure(ERR.URL,'manifest: unsupported display URL',{page});
      if(C.artworkImage(regular,id)!==index)throw failure(ERR.IDENTITY,'manifest: display identity mismatch',{page});
      return {index,regular:C.sourceUrl(regular)};
    });
  }
  // A bounded retry only for transient server/timeout failures. Never retry access denial or rate limits.
  function delay(ms,signal){return new Promise((resolve,reject)=>{assertLive(signal);const stop=()=>{clearTimeout(timer);reject(Error('cancelled'));};const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);signal.addEventListener('abort',stop,{once:true});});}
  async function requestWithRetry(operation,signal,budget,page=0){
    for(let attempt=0;;attempt++){
      assertLive(signal);
      try{return await operation();}catch(e){
        assertLive(signal);
        if(attempt===0&&budget.left>0&&(e?.retryable===true||e?.name==='TimeoutError')){budget.left--;budget.used++;await delay(300,signal);continue;}
        if(e?.mediaCode)throw e;
        if(e?.name==='TimeoutError')throw failure(ERR.TIMEOUT,'request timeout',{page});
        if(e?.name==='TypeError'||e?.name==='AbortError')throw failure(ERR.NETWORK,'network request failed',{page});
        throw e;
      }
    }
  }
  function httpFailure(response,page=0){try{void response.body?.cancel().catch(()=>{});}catch{}const e=failure(ERR.HTTP,'HTTP '+response.status,{page,status:response.status});e.retryable=[502,503,504].includes(response.status)&&!response.headers.get('retry-after');return e;}

  async function readBounded(response,limit,signal){
    if(!response.ok)throw httpFailure(response);
    const len=Number(response.headers.get('content-length'));
    if(len>limit){try{void response.body?.cancel().catch(()=>{});}catch{}throw Error('size limit');}
    if(!response.body)throw Error('empty response');
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{while(true){assertLive(signal);const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('size limit');chunks.push(value);}}
    catch(e){try{await reader.cancel();}catch{}throw e;}finally{reader.releaseLock();}
    if(!size)throw Error('empty response');return new Blob(chunks,{type:response.headers.get('content-type')?.split(';')[0]||''});
  }
  async function getJSON(fetcher,url,signal,budget,code){
    try{return await requestWithRetry(async()=>{
      const s=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
      const response=await fetcher(url,{credentials:'include',redirect:'error',signal:s,cache:'no-store'});
      if(!response.ok)throw httpFailure(response);
      let blob;try{blob=await readBounded(response,2*1024*1024,s);}catch(e){if(s.reason?.name==='TimeoutError')throw s.reason;if(e?.message==='size limit')throw failure(ERR.LIMIT,'metadata size limit');if(e?.message==='empty response')throw failure(code,'manifest: empty metadata');throw e;}
      try{return JSON.parse(await blob.text());}catch{throw failure(code,'manifest: invalid JSON');}
    },signal,budget);}catch(e){e.mediaPhase=code===ERR.INFO?1:2;throw e;}
  }
  async function run({id,token,signal,fetcher=fetch,decode=createImageBitmap,cache,progress=()=>{}}){
    const C=PixivReady;
    if(!/^\d+$/.test(id)||!/^[-a-f0-9]{36}$/i.test(token))throw Error('invalid task');
    const stats={stage:'metadata',total:0,downloaded:0,verified:0,bytes:0,peak:0,retries:0};
    const budget={left:3,used:0};
    const emit=async()=>{assertLive(signal);stats.retries=budget.used;await progress({...stats});};
    await emit();
    const root='https://www.pixiv.net/ajax/illust/'+id;
    const metadataController=new AbortController(), metadataSignal=AbortSignal.any([signal,metadataController.signal]);
    // Attach rejection handler immediately; recognize unsupported animation even if /pages fails.
    const pagesPromise=getJSON(fetcher,root+'/pages',metadataSignal,budget,ERR.PAGES).then(value=>({value}),error=>({error}));
    let manifest;
    try{
      const info=await getJSON(fetcher,root,metadataSignal,budget,ERR.INFO);
      const media=C.mediaType(info,id);
      if(!media)throw failure(ERR.INFO,'manifest: invalid artwork metadata');
      if(media.type===2)throw failure(ERR.ANIMATION,'manifest: animation unsupported');
      if(media.count>MAX_COUNT)throw failure(ERR.LIMIT,'manifest: count limit');
      const pages=await pagesPromise;if(pages.error)throw pages.error;
      manifest=resolveManifest(info,pages.value,id);
    }catch(e){metadataController.abort();await pagesPromise; e.mediaRetries=budget.used;throw e;}
    stats.total=manifest.length;stats.stage='downloading';await emit();
    // The controller belongs to this run only. Stop the other request on a terminal failure.
    const local=new AbortController(), combined=AbortSignal.any([signal,local.signal]);
    let cursor=0, active=0, terminalError;
    const lane=async()=>{try{while(true){assertLive(combined);const n=cursor++;if(n>=manifest.length)return;
      const p=manifest[n],page=n+1;active++;stats.peak=Math.max(stats.peak,active);
      try{
        const blob=await requestWithRetry(async()=>{
          const timeout=AbortSignal.any([combined,AbortSignal.timeout(20000)]);
          const r=await fetcher(p.regular,{credentials:'omit',redirect:'error',signal:timeout,cache:'default'});
          if(!r.ok)throw httpFailure(r,page);
          if(r.status!==200||r.headers.get('content-range')){try{void r.body?.cancel().catch(()=>{});}catch{}throw failure(ERR.RESPONSE,'incomplete response HTTP '+r.status,{page,status:r.status});}
          if(!/^image\/(jpeg|png|webp|avif|gif)$/i.test(r.headers.get('content-type')?.split(';')[0]||'')){try{void r.body?.cancel().catch(()=>{});}catch{}throw failure(ERR.RESPONSE,'unexpected content type',{page});}
          try{const b=await readBounded(r,MAX_PAGE,timeout);assertLive(timeout);return b;}catch(e){if(e?.name==='TimeoutError'||timeout.reason?.name==='TimeoutError')throw timeout.reason||e;if(e?.message==='size limit')throw failure(ERR.LIMIT,'size limit',{page});if(e?.message==='empty response')throw failure(ERR.RESPONSE,'empty response',{page});throw e;}
        },combined,budget,page);
        // Reserve total bytes synchronously, before any await, so parallel requests cannot exceed the cache budget.
        if(stats.bytes+blob.size>MAX_TOTAL)throw failure(ERR.LIMIT,'total cache limit',{page});stats.bytes+=blob.size;stats.downloaded++;await emit();
        let b;try{b=await decode(blob);}catch(e){throw failure(ERR.DECODE,'decode failed: '+String(e?.message||''),{page});}try{assertLive(combined);if(!b.width||!b.height||b.width*b.height>MAX_PIXELS)throw failure(ERR.LIMIT,'invalid or oversized decoded image',{page});}finally{b.close();}
        assertLive(combined);try{await cache.put(cacheKey(token,n),new Response(blob,{headers:{'Content-Type':blob.type}}));}catch(e){throw failure(ERR.CACHE,'cache write failed: '+String(e?.message||''),{page});}assertLive(combined);stats.verified++;await emit();
      }finally{active--;}
    }}catch(e){if(!terminalError)terminalError=e;local.abort();}};
    await Promise.all([lane(),lane()]);if(terminalError){terminalError.mediaRetries=budget.used;throw terminalError;}assertLive(signal);
    if(stats.verified!==stats.total)throw Error('incomplete media');stats.stage='ready';await emit();return {...stats};
  }
  globalThis.IndependentMedia={run,readBounded,cacheName,cacheKey,prefix,MAX_TOTAL,ERR,diagnosis,explain,resolveManifest};
})();
