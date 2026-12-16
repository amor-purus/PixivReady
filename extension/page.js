(() => {
  const C=PixivReady;let prefs={enabled:false,hover:false},hoverTimer,hoverAnchor;
  const alive=()=>{try{return !!chrome.runtime.id;}catch{return false;}};
  const send=m=>Promise.resolve().then(()=>chrome.runtime.sendMessage(m));
  chrome.storage.local.get({enabled:true,hover:true}).then(x=>prefs=x).catch(()=>{});
  chrome.storage.onChanged.addListener((ch,area)=>{if(area==='local'){for(const k of ['enabled','hover'])if(ch[k])prefs[k]=ch[k].newValue??true;if(!prefs.enabled||!prefs.hover)clearTimeout(hoverTimer);}});
  function link(e){const a=e.composedPath().find(n=>n instanceof HTMLAnchorElement);if(!a||a.hasAttribute('download')||(a.target&&a.target!=='_self'&&a.target!=='_blank'))return null;const p=C.artwork(a.href);return p&&!C.sameWork(location.href,p.url)?{a,...p}:null;}
  window.addEventListener('pointerover',e=>{if(!alive()||!prefs.enabled||!prefs.hover||document.visibilityState!=='visible'||e.pointerType==='touch'||e.buttons)return;const l=link(e);if(!l||l.a===hoverAnchor)return;clearTimeout(hoverTimer);hoverAnchor=l.a;hoverTimer=setTimeout(()=>{if(prefs.enabled&&prefs.hover&&hoverAnchor===l.a&&l.a.isConnected&&document.visibilityState==='visible')send({type:'HOVER',url:l.url}).catch(()=>{});},650);},true);
  window.addEventListener('pointerout',e=>{if(hoverAnchor&&!hoverAnchor.contains(e.relatedTarget)){clearTimeout(hoverTimer);hoverAnchor=null;}},true);
  // No DOM panel: the global toolbar is the explicit fallback when native hosting fails.
  window.addEventListener('click',e=>{if(!alive()||!prefs.enabled||!C.eligibleClick(e))return;const l=link(e);if(!l)return;e.preventDefault();e.stopImmediatePropagation();clearTimeout(hoverTimer);hoverAnchor=null;const origin=location.href;
    send({type:'OPEN',url:l.url}).then(r=>{if(r?.ok===false&&location.href===origin&&document.visibilityState==='visible')location.assign(l.url);}).catch(()=>{if(!alive()&&location.href===origin&&document.visibilityState==='visible')location.assign(l.url);});
  },true);
  // Probe the real document; never treat window.load or img.complete alone as success.
  const decoded=new WeakMap();let signature='',stableSince=0,expected=null,metadataFailed=false,expanded=new WeakSet(),media=null,mediaFailed=false,resources=null,variant='baseline',clicked=false,scheduler=null,decodeActive=0,bitmapActive=0;
  let wakeProbe=()=>{};
  const metrics={promoted:0,preloadStarted:0,preloadLoaded:0,preloadMatched:0,preloadFailed:0,preloadPeak:0};let acceleration=false,diagnostics=false,mainSrc='';
  const mark=k=>{if(diagnostics&&metrics[k]===undefined)metrics[k]=Math.round(performance.now());};
  function promote(id){if(!acceleration)return;metrics.promoted+=C.prioritize(document.images,id,i=>variant==='independent'&&clicked?true:inViewport(i,i.getBoundingClientRect()));}
  function snapshot(){
    if(!diagnostics)return undefined;
    const nav=performance.getEntriesByType('navigation')[0];
    if(nav?.domContentLoadedEventEnd>0)metrics.domMs=nav.domContentLoadedEventEnd;
    if(nav?.loadEventEnd>0)metrics.loadMs=nav.loadEventEnd;
    if(mainSrc){const es=performance.getEntriesByName(mainSrc,'resource');const e=es.at(-1);if(e){metrics.mainResourceMs=e.duration;metrics.mainResourceEndMs=e.responseEnd;}else{delete metrics.mainResourceMs;delete metrics.mainResourceEndMs;}}
    const entries=performance.getEntriesByType('resource');metrics.resourceCount=entries.length;
    const id=C.artwork(location.href)?.id,artEntries=entries.filter(e=>id&&C.artworkImage(e.name,id)!==null);
    metrics.artResourceEntries=artEntries.length;metrics.artRepeatedEntries=artEntries.length-new Set(artEntries.map(e=>e.name)).size;
    const known=artEntries.filter(e=>e.encodedBodySize>0);metrics.timingKnownCount=known.length;metrics.timingUnknownCount=artEntries.length-known.length;metrics.timingKnownBytes=known.reduce((a,e)=>a+e.encodedBodySize,0);
    if(artEntries.length)metrics.artResourceWindowMs=Math.max(...artEntries.map(e=>e.responseEnd))-Math.min(...artEntries.map(e=>e.startTime));
    if(scheduler){Object.assign(metrics,scheduler.stats());const present=new Set(Array.from(document.images,i=>C.sourceUrl(actualSrc(i))));metrics.preloadMatched=[...scheduler.loaded].filter(u=>present.has(u)).length;metrics.preloadVisibleEntries=entries.filter(e=>scheduler.seen.has(e.name)).length;}

    return C.cleanMetrics(metrics);
  }
  function actualSrc(i){return i.currentSrc||i.src||'';}
  function inViewport(i,r){return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth&&getComputedStyle(i).visibility!=='hidden'&&getComputedStyle(i).display!=='none';}
  // Keep physical in-flight counts until promises actually settle. Never retry a pending operation.
  // A bitmap proves pixels can be produced from this exact loaded element, not that its compositor cache is warm.
  function checkDecode(i,src){
    if(!i.complete||!i.naturalWidth||!i.naturalHeight||!src){decoded.delete(i);return false;}
    let d=decoded.get(i);const now=performance.now(),w=i.naturalWidth,h=i.naturalHeight;
    if(d?.src!==src||d.w!==w||d.h!==h){d={src,w,h,ok:false,nativeAttempts:0,bitmapAttempts:0,created:now};decoded.set(i,d);}
    const current=()=>decoded.get(i)===d&&actualSrc(i)===src&&i.complete&&i.naturalWidth===w&&i.naturalHeight===h;
    if(d.ok)return true;
    const hidden=document.visibilityState==='hidden';
    const nativeStalled=d.nativePending&&now-d.nativeStart>=1500;
    const nativeExhausted=d.nativeAttempts>=2&&!d.nativePending;
    const bitmapEligible=typeof createImageBitmap==='function'&&w*h<=16000000;
    if(bitmapEligible&&bitmapActive<1&&!d.bitmapPending&&d.bitmapAttempts<1&&
       (nativeExhausted||(hidden&&(nativeStalled||d.nativeFailed||(decodeActive>=4&&now-d.created>=1500))))){
      d.bitmapAttempts++;d.bitmapPending=true;bitmapActive++;metrics.bitmapStarted=(metrics.bitmapStarted||0)+1;
      mark('firstBitmapStartMs');
      Promise.resolve().then(()=>{if(!current())throw Error('changed');return createImageBitmap(i);}).then(b=>{
        try{if(current()&&b.width>0&&b.height>0){d.ok=true;d.proof='bitmap';metrics.bitmapSucceeded=(metrics.bitmapSucceeded||0)+1;mark('firstBitmapDoneMs');}}
        finally{b.close();}
      },()=>{metrics.bitmapFailed=(metrics.bitmapFailed||0)+1;}).finally(()=>{d.bitmapPending=false;bitmapActive--;wakeProbe();});
    }
    if(!d.nativePending&&!d.bitmapPending&&d.nativeAttempts<2&&decodeActive<4&&(!d.nativeFailed||now-d.nativeEnd>=500)){
      d.nativeAttempts++;d.nativePending=true;d.nativeStart=now;decodeActive++;metrics.decodePeak=Math.max(metrics.decodePeak||0,decodeActive);mark('firstNativeStartMs');
      Promise.resolve().then(()=>i.decode()).then(()=>{if(current()){d.ok=true;d.proof='native';mark('firstNativeDoneMs');}},()=>{d.nativeFailed=true;metrics.decodeFailures=(metrics.decodeFailures||0)+1;}).finally(()=>{d.nativePending=false;d.nativeEnd=performance.now();decodeActive--;wakeProbe();});
    }
    if(nativeStalled&&!d.stallRecorded){d.stallRecorded=true;metrics.nativeStalls=(metrics.nativeStalls||0)+1;}
    return d.ok;
  }
  function imageRequest(url,done,policy){const i=new Image();if(policy)i.referrerPolicy=policy;let ended=false;const clear=()=>{clearTimeout(timer);i.onload=i.onerror=null;};const finish=ok=>{if(ended)return;ended=true;clear();if(!ok)i.removeAttribute('src');done(ok);};const timer=setTimeout(()=>finish(false),12000);i.onload=()=>finish(i.naturalWidth>0);i.onerror=()=>finish(false);i.fetchPriority='low';i.src=url;return ()=>{if(ended)return;ended=true;clear();i.removeAttribute('src');};}
  function schedule(id){
    if(variant!=='manifest'||!clicked||!resources||media?.type===2||!media||media.count!==resources.length||resources.length<2)return;
    const images=Array.from(document.images),first=images.find(i=>C.artworkImage(actualSrc(i),id)===0&&inViewport(i,i.getBoundingClientRect()));
    // Match actual browser-selected size and default request policy before warming other pages.
    if(!first||!resources[0].regular||C.sourceUrl(actualSrc(first))!==resources[0].regular||first.crossOrigin!=null)return;
    const present=new Set(images.map(i=>C.sourceUrl(actualSrc(i)))),presentPages=new Set(images.map(i=>C.artworkImage(actualSrc(i),id)).filter(n=>n!==null));
    if(!scheduler)scheduler=C.makeScheduler({request:(url,done)=>imageRequest(url,done,first.referrerPolicy),onUpdate:()=>wakeProbe()});
    const candidates=resources.slice(1).filter(p=>!presentPages.has(p.index)).map(p=>p.regular).filter(Boolean);
    scheduler.pump(candidates,present);
  }

  async function loadPageCount(id){try{const r=await fetch('/ajax/illust/'+id+'/pages',{credentials:'same-origin',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('HTTP');const data=await r.json();expected=C.expectedPages(data,id);if(expected===null)throw Error('schema');resources=C.manifest(data,id);metrics.manifestPages=expected;mark('metadataMs');}catch{metadataFailed=true;}finally{wakeProbe();}}
  async function loadMediaType(id){try{const r=await fetch('/ajax/illust/'+id,{credentials:'same-origin',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('HTTP');media=C.mediaType(await r.json(),id);if(!media)throw Error('schema');metrics.mediaType=media.type;mark('typeMs');}catch{mediaFailed=true;}finally{wakeProbe();}}
  function expandAll(id){if(expected===null||expected<=1)return;
    const independent=variant==='independent'&&clicked;const art=Array.from(document.images).filter(i=>C.artworkImage(actualSrc(i),id)!==null&&(independent||i.getBoundingClientRect().width>0));if(diagnostics)metrics.pageElements=new Set(art.map(i=>C.artworkImage(actualSrc(i),id))).size;const present=new Set(art.map(i=>C.artworkImage(actualSrc(i),id)));if(Array.from({length:expected},(_,i)=>i).every(i=>present.has(i)))return;
    const first=art.find(i=>C.artworkImage(actualSrc(i),id)===0);if(!first)return;const root=first.closest('main,article')||document.querySelector('main');if(!root)return;
    const candidates=Array.from(root.querySelectorAll('button,[role="button"]')).filter(b=>C.expandLabel(b.textContent||b.getAttribute('aria-label'))&&!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&(independent?!b.hidden&&!b.closest('[hidden],[aria-hidden="true"]')&&getComputedStyle(b).display!=='none':b.getBoundingClientRect().width>0&&b.getBoundingClientRect().height>0)&&getComputedStyle(b).visibility!=='hidden');
    if(diagnostics)metrics.expandFound=candidates.length;if(candidates.length===1&&!expanded.has(candidates[0])){expanded.add(candidates[0]);if(diagnostics)metrics.expandClicked=(metrics.expandClicked||0)+1;candidates[0].click();}
  }
  function probe(id){
    const fail=detail=>{signature='';stableSince=0;delete metrics.allDecodedMs;delete metrics.readyMs;return {ready:false,detail};};
    promote(id);
    if(media?.type===2)return fail('动图暂未支持完整帧验证，请手动打开（不会误报完成）。');
    schedule(id);
    if(expected!==null&&media&&media.count===expected)expandAll(id);
    if(diagnostics){const i=Array.from(document.images).find(i=>C.artworkImage(actualSrc(i),id)===0&&inViewport(i,i.getBoundingClientRect()));if(i){const src=actualSrc(i);if(mainSrc!==src){mainSrc=src;for(const k of ['firstMainMs','mainDownloadedMs','mainDecodedMs','allDecodedMs','readyMs'])delete metrics[k];}mark('firstMainMs');if(i.complete&&i.naturalWidth){mark('mainDownloadedMs');if(decoded.get(i)?.ok&&decoded.get(i)?.src===src)mark('mainDecodedMs');}}}
    if(document.readyState!=='complete')return fail('正在等待网页结构和初始资源…');
    if(document.fonts&&document.fonts.status!=='loaded')return fail('正在等待字体…');
    if(!media)return fail(mediaFailed?'无法核实作品类型，不能确认全部完成。':'正在核实作品类型…');
    if(expected!==null&&media.count!==expected)return fail('作品类型与图片清单数量不一致，不能确认完成。');
    if(expected===null)return fail(metadataFailed?'无法核实作品总图数，不能确认全部完成。':'正在核实作品总图数…');
    const selected=[];let main=false;const pages=new Set(),decodedPages=new Set();
    for(const i of document.images){const src=actualSrc(i),page=C.artworkImage(src,id),r=i.getBoundingClientRect(),visible=inViewport(i,r);const displayed=r.width>0&&r.height>0&&getComputedStyle(i).visibility!=='hidden';if(page!==null&&displayed){pages.add(page);if(page===0)main=true;}if((page!==null&&displayed)||visible){if(i.loading==='lazy')i.loading='eager';if(src||i.hasAttribute('src')||i.hasAttribute('srcset'))selected.push({i,src,page});}}
    if(!main)return fail('等待首张正式作品图进入首屏（不把缩略图当作完成）…');
    // Artwork first, so unrelated viewport assets cannot occupy every decode slot first.
    selected.sort((a,b)=>(a.page===null?Infinity:a.page)-(b.page===null?Infinity:b.page));
    let count=0,bitmapCount=0;const downloadedPages=new Set();
    for(const x of selected){if(x.page!==null&&x.i.complete&&x.i.naturalWidth>0)downloadedPages.add(x.page);
      if(checkDecode(x.i,x.src)){count++;if(decoded.get(x.i)?.proof==='bitmap')bitmapCount++;if(x.page!==null)decodedPages.add(x.page);if(x.page===0&&x.src===mainSrc)mark('mainDecodedMs');}}
    const downloaded=[...downloadedPages].filter(i=>i<expected).length,verified=[...decodedPages].filter(i=>i<expected).length;
    if(diagnostics){metrics.selected=selected.length;metrics.decoded=count;metrics.artDownloaded=downloaded;metrics.artVerified=verified;metrics.bitmapProofs=bitmapCount;if(downloaded===expected)mark('allDownloadedMs');}

    if(!Array.from({length:expected},(_,i)=>i).every(i=>pages.has(i)&&decodedPages.has(i)))return fail(`作品图：下载 ${downloaded}/${expected}，解码验证 ${verified}/${expected}。${downloaded===expected?"正在后台验证像素…":"正在展开并加载…"}`);
    if(count!==selected.length)return fail(`作品图 ${expected}/${expected} 张，首屏图片已解码 ${count}/${selected.length}。`);
    const sig=JSON.stringify(selected.map(x=>[x.src,x.i.naturalWidth,x.i.naturalHeight,x.page]));const now=performance.now();if(sig!==signature){delete metrics.readyMs;delete metrics.allDecodedMs;mark('allDecodedMs');signature=sig;stableSince=now;return {ready:false,detail:'图片已解码，正在确认页面稳定…'};}
    if(now-stableSince>=700){mark('readyMs');if(diagnostics)metrics.readyWhileHidden=document.visibilityState==='hidden'?1:0;}
    return {ready:now-stableSince>=700,pages:expected,bitmapCount,detail:'图片已解码，正在确认页面稳定…'};
  }
  async function monitor(){const a=C.artwork(location.href);if(!a)return;let res;
    try{for(let i=0;i<3;i++){res=await send({type:'PROBE',ready:false,detail:'正在准备后台页面…'});if(res?.managed||document.visibilityState==='visible')break;await new Promise(r=>setTimeout(r,200));}}catch{return;}
    if(!res?.managed||res.expired)return;
    acceleration=res.accelerate===true;diagnostics=res.diagnostics===true;variant=res.variant||'baseline';clicked=res.clicked===true;loadPageCount(a.id);loadMediaType(a.id);
    let wake=null, dirty=false, last=0;
    wakeProbe=()=>{dirty=true;if(wake)wake();};
    const notify=()=>{dirty=true;if(wake&&performance.now()-last>=80)wake();};
    const visibility=()=>{metrics.visibilityChanges=(metrics.visibilityChanges||0)+1;if(document.visibilityState==='visible')mark('firstForegroundMs');wakeProbe();};
    const observer=new MutationObserver(notify);
    observer.observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['src','srcset','loading']});
    window.addEventListener('load',notify,true);window.addEventListener('error',notify,true);
    document.addEventListener('visibilitychange',visibility);document.fonts?.addEventListener('loadingdone',notify);
    if(document.visibilityState==='visible')mark('firstForegroundMs');mark('monitorStartMs');
    try{while(C.sameWork(location.href,a.url)){
      dirty=false;const now=performance.now();if(last&&diagnostics)metrics.maxProbeGapMs=Math.max(metrics.maxProbeGapMs||0,now-last);last=now;const p=probe(a.id);res=await send({type:'PROBE',...p,metrics:snapshot()});
      if(!res?.managed||res.expired)return;
      clicked=res.clicked===true;
      if(dirty&&performance.now()-last>=80)continue;
      await new Promise(r=>{let timer;wake=()=>{clearTimeout(timer);wake=null;r();};timer=setTimeout(wake,dirty?80:300);});
    }}catch{}finally{scheduler?.stop();observer.disconnect();window.removeEventListener('load',notify,true);window.removeEventListener('error',notify,true);document.removeEventListener('visibilitychange',visibility);document.fonts?.removeEventListener('loadingdone',notify);wake=null;wakeProbe=()=>{};}

  }
  monitor();
})();
