/* Pure helpers, shared by page and service worker. */
(() => {
  function artwork(url) {
    try {
      const u = new URL(url);
      if (u.origin !== 'https://www.pixiv.net' || u.username || u.password) return null;
      const m = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?artworks\/(\d+)\/?$/i.exec(u.pathname);
      return m ? {id: m[1], url: u.href.split('#')[0]} : null;
    } catch { return null; }
  }
  function sameWork(a,b) { const x=artwork(a),y=artwork(b); return !!(x && y && x.id===y.id); }
  function sourceUrl(u) { try {const x=new URL(u); x.hash='';return x.href;} catch{return '';}}
  // Recognize the legacy name and the observed optional 32-hex asset identifier.
  function filenameIdentity(name) {
    const m=/^(\d+)(?:-[a-f0-9]{32})?_p(\d+)(?:_[a-z0-9]+)*\.(?:jpe?g|png|webp|avif|gif)$/i.exec(name);
    if(!m || !Number.isSafeInteger(Number(m[2])))return null;
    return {id:m[1],index:Number(m[2])};
  }
  function artworkImage(url,id) {
    try {
      const u=new URL(url);
      if (u.protocol!=='https:' || u.host!=='i.pximg.net' || u.username || u.password) return null;
      const crop=/^\/c\/(\d+)x(\d+)(?:_[a-z0-9]+)*\/img-master\//i.exec(u.pathname);
      if (!/^\/(?:img-original|img-master)\//.test(u.pathname) && !(crop && Math.min(Number(crop[1]),Number(crop[2]))>=540)) return null;
      const name=u.pathname.split('/').pop();
      if (/(?:_square|_custom)\d+\./i.test(name)) return null;
      const m=filenameIdentity(name);
      return m && m.id===id ? m.index : null;
    } catch{return null;}
  }
  function eligibleClick(e) {return e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&!e.defaultPrevented;}
  // Strictly bounded numeric diagnostics; never copy resource URLs or arbitrary strings.
  function cleanMetrics(m) {
    const out={};for(const k of ['domMs','loadMs','firstMainMs','mainDownloadedMs','mainDecodedMs','allDecodedMs','readyMs','mainResourceMs','mainResourceEndMs','resourceCount','promoted','selected','decoded','metadataMs','manifestPages','preloadStarted','preloadLoaded','preloadFailed','preloadMatched','preloadPeak','decodePeak','typeMs','mediaType','preloadDurationMs','preloadVisibleEntries','timingKnownBytes','timingKnownCount','timingUnknownCount','artResourceEntries','artRepeatedEntries','artResourceWindowMs','firstNativeStartMs','firstNativeDoneMs','firstBitmapStartMs','firstBitmapDoneMs','bitmapStarted','bitmapSucceeded','bitmapFailed','bitmapProofs','nativeStalls','decodeFailures','artDownloaded','artVerified','allDownloadedMs','visibilityChanges','firstForegroundMs','readyWhileHidden','monitorStartMs','maxProbeGapMs','independentTotal','independentDownloaded','independentVerified','independentBytes','independentPeak','independentReadyMs','independentFailed','independentErrorCode','independentErrorPage','independentErrorPhase','independentHTTP','independentRetries','pageElements','expandFound','expandClicked']){
      const n=m?.[k];if(typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=(['timingKnownBytes','independentBytes'].includes(k)?2**40:600000))out[k]=Math.round(n);
    }return out;
  }
  function prioritize(images,id,viewport) {
    let count=0;
    for(const i of images){const src=i.currentSrc||i.src||'';const page=artworkImage(src,id);if(page===null||!viewport(i))continue;
      if(page===0&&i.fetchPriority!=='high'){i.fetchPriority='high';count++;}
      // Only already-present, visible-area artwork elements, not speculative URLs.
      if(i.loading==='lazy'){i.loading='eager';count++;}
    }return count;
  }
  function expectedPages(payload,id){
    if(payload?.error!==false||!Array.isArray(payload.body)||!payload.body.length||payload.body.length>1000)return null;
    return payload.body.every((p,index)=>artworkImage(p?.urls?.original,id)===index)?payload.body.length:null;
  }
  function expandLabel(text){return ['すべて見る','全て見る','全部見る','查看全部','查看所有','查看全部图片','查看所有图片','顯示全部','查看全部圖片','檢視全部','Show all','View all','See all'].includes(String(text||'').trim().replace(/\s+/g,' '));}
  // Only use exact server-provided display URLs, never synthesize or request originals.
  function manifest(payload,id){
    const n=expectedPages(payload,id);if(n===null)return null;
    return payload.body.map((p,index)=>({index,regular:artworkImage(p.urls.regular,id)===index&&new URL(p.urls.regular).pathname.startsWith('/img-master/')?sourceUrl(p.urls.regular):null}));
  }
  function mediaType(payload,id){
    if(payload?.error!==false||String(payload.body?.id??payload.body?.illustId)!==id)return null;
    const t=payload.body.illustType,n=payload.body.pageCount;
    return [0,1,2].includes(t)&&Number.isInteger(n)&&n>0&&n<=1000?{type:t,count:n}:null;
  }
  function strategy(mode,random=Math.random){return mode==='independent'?'independent':mode==='baseline'?'baseline':mode==='compare'?(random()<.5?'baseline':'manifest'):'manifest';}
  // Conservative controller: an exploratory request window, not a bandwidth estimator.
  function makeScheduler({limit=8,request,now=()=>performance.now(),onUpdate=()=>{}}){
    const seen=new Set(),active=new Map(),loaded=new Set();let stopped=false,cap=2,fast=0,failed=0,peak=0,duration=0,first=null;
    const stats=()=>({preloadStarted:seen.size,preloadLoaded:loaded.size,preloadFailed:failed,preloadPeak:peak,preloadDurationMs:duration});
    function pump(items,present){
      if(stopped)return;
      for(const url of items){if(active.size>=cap||seen.size>=limit)break;if(!url||seen.has(url)||present.has(url))continue;
        const start=now();if(first===null)first=start;seen.add(url);const task={};active.set(url,task);peak=Math.max(peak,active.size);
        const done=ok=>{if(active.get(url)!==task)return;active.delete(url);if(stopped)return;const elapsed=now()-start;duration=Math.max(0,now()-first);if(ok){loaded.add(url);if(elapsed<=1200&&++fast>=3){cap=Math.min(3,cap+1);fast=0;}else if(elapsed>3000){cap=1;fast=0;}else if(elapsed>1200)fast=0;}else{failed++;cap=1;fast=0;}onUpdate();};
        try{task.cancel=request(url,done);}catch{done(false);}
      }
    }
    function stop(){stopped=true;const tasks=[...active.values()];active.clear();for(const t of tasks)try{t.cancel?.();}catch{}}
    return {pump,stop,stats,loaded,seen};
  }
  globalThis.PixivReady={artwork,sameWork,sourceUrl,artworkImage,filenameIdentity,eligibleClick,cleanMetrics,prioritize,expectedPages,expandLabel,manifest,mediaType,strategy,makeScheduler};
})();
