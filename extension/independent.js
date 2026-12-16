/* Independent media pipeline. Runs in the extension service worker, not Pixiv's tab.
 * Only explicit clicks; only validated regular display URLs from authenticated metadata.
 * No guessed URLs, originals, cookie reads, third-party upload, or automatic viewer navigation. */
(() => {
  const MAX_PAGE=16*1024*1024, MAX_TOTAL=128*1024*1024, MAX_COUNT=200, MAX_PIXELS=16000000;
  const prefix='pixivready-preview-v043-';
  const cacheName=token=>prefix+token;
  const cacheKey=(token,i)=>`https://www.pixiv.net/__pixivready_local_only/${token}/${i}`;
  const assertLive=signal=>{if(signal?.aborted)throw Error('cancelled');};
  async function readBounded(response,limit,signal){
    if(!response.ok)throw Error('HTTP '+response.status);
    const len=Number(response.headers.get('content-length'));
    if(len>limit)throw Error('size limit');
    if(!response.body)throw Error('empty response');
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{while(true){assertLive(signal);const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('size limit');chunks.push(value);}}
    catch(e){try{await reader.cancel();}catch{}throw e;}finally{reader.releaseLock();}
    if(!size)throw Error('empty response');return new Blob(chunks,{type:response.headers.get('content-type')?.split(';')[0]||''});
  }
  async function getJSON(fetcher,url,signal){
    const s=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
    return JSON.parse(await (await readBounded(await fetcher(url,{credentials:'include',redirect:'error',signal:s,cache:'no-store'}),2*1024*1024,s)).text());
  }
  async function run({id,token,signal,fetcher=fetch,decode=createImageBitmap,cache,progress=()=>{}}){
    const C=PixivReady;
    if(!/^\d+$/.test(id)||!/^[-a-f0-9]{36}$/i.test(token))throw Error('invalid task');
    const stats={stage:'metadata',total:0,downloaded:0,verified:0,bytes:0,peak:0};
    const emit=async()=>{assertLive(signal);await progress({...stats});};
    await emit();
    const root='https://www.pixiv.net/ajax/illust/'+id;
    const [info,pages]=await Promise.all([getJSON(fetcher,root,signal),getJSON(fetcher,root+'/pages',signal)]);
    const media=C.mediaType(info,id), manifest=C.manifest(pages,id);
    if(!media||media.type===2||!manifest||media.count!==manifest.length||manifest.length>MAX_COUNT||manifest.some(p=>!p.regular))throw Error('unsupported or inconsistent manifest');
    stats.total=manifest.length;stats.stage='downloading';await emit();
    // The controller belongs to this run only. Stop the other request on a terminal failure.
    const local=new AbortController(), combined=AbortSignal.any([signal,local.signal]);
    let cursor=0, active=0, failure;
    const lane=async()=>{try{while(true){assertLive(combined);const n=cursor++;if(n>=manifest.length)return;
      const p=manifest[n], timeout=AbortSignal.any([combined,AbortSignal.timeout(20000)]);active++;stats.peak=Math.max(stats.peak,active);
      try{
        const r=await fetcher(p.regular,{credentials:'omit',redirect:'error',signal:timeout,cache:'default'});
        if(r.status!==200||r.headers.get('content-range'))throw Error('incomplete response HTTP '+r.status);
        if(!/^image\/(jpeg|png|webp|avif|gif)$/i.test(r.headers.get('content-type')?.split(';')[0]||''))throw Error('unexpected content type');
        const blob=await readBounded(r,MAX_PAGE,timeout);assertLive(timeout);
        // Reserve total bytes synchronously, before any await, so parallel requests cannot exceed the cache budget.
        if(stats.bytes+blob.size>MAX_TOTAL)throw Error('total cache limit');stats.bytes+=blob.size;stats.downloaded++;await emit();
        const b=await decode(blob);try{assertLive(combined);if(!b.width||!b.height||b.width*b.height>MAX_PIXELS)throw Error('invalid or oversized decoded image');}finally{b.close();}
        assertLive(combined);await cache.put(cacheKey(token,n),new Response(blob,{headers:{'Content-Type':blob.type}}));assertLive(combined);stats.verified++;await emit();
      }finally{active--;}
    }}catch(e){if(!failure)failure=e;local.abort();}};
    await Promise.all([lane(),lane()]);if(failure)throw failure;assertLive(signal);
    if(stats.verified!==stats.total)throw Error('incomplete media');stats.stage='ready';await emit();return {...stats};
  }
  globalThis.IndependentMedia={run,readBounded,cacheName,cacheKey,prefix,MAX_TOTAL};
})();
