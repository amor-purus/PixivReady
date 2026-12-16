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
    const out={};for(const k of ['independentTotal','independentDownloaded','independentVerified','independentBytes','independentPeak','independentReadyMs','independentFailed','independentErrorCode','independentErrorPage','independentErrorPhase','independentHTTP','independentRetries']){
      const n=m?.[k];if(typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=(k==='independentBytes'?2**40:600000))out[k]=Math.round(n);
    }return out;
  }
  function mediaType(payload,id){
    if(payload?.error!==false||String(payload.body?.id??payload.body?.illustId)!==id)return null;
    const t=payload.body.illustType,n=payload.body.pageCount;
    return [0,1,2].includes(t)&&Number.isInteger(n)&&n>0&&n<=1000?{type:t,count:n}:null;
  }
  globalThis.PixivReady={artwork,sameWork,sourceUrl,artworkImage,filenameIdentity,eligibleClick,cleanMetrics,mediaType};
})();
