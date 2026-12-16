// Intercept only ordinary, explicit artwork clicks; no hovering, scrolling or probing.
(() => {
  const C=PixivReady;let enabled=null, revision=0, intent=0;
  const alive=()=>{try{return !!chrome.runtime.id;}catch{return false;}};
  chrome.storage.onChanged.addListener((ch,area)=>{if(area==='local'&&ch.enabled){revision++;enabled=ch.enabled.newValue??true;}});
  const initialRevision=revision;
  chrome.storage.local.get({enabled:true}).then(p=>{if(revision===initialRevision)enabled=p.enabled===true;}).catch(()=>{});
  window.addEventListener('click',async e=>{
    if(!alive()||!C.eligibleClick(e))return;
    const a=e.composedPath().find(n=>n instanceof HTMLAnchorElement);
    if(!a||a.hasAttribute('download')||(a.target&&a.target!=='_self'&&a.target!=='_blank'))return;
    const p=C.artwork(a.href);if(!p||C.sameWork(location.href,p.url))return;
    const current=++intent;if(enabled===false)return;
    const origin=location.href, startupPending=enabled===null;e.preventDefault();e.stopImmediatePropagation();
    // The worker checks the authoritative setting even while this page is initializing.
    try{const r=await chrome.runtime.sendMessage({type:'OPEN',url:p.url,startupPending});if(r?.ok)return;console.warn('Pixiv Ready: click rejected');}catch{console.warn('Pixiv Ready: click message unavailable');}
    if(current===intent&&location.href===origin&&document.visibilityState==='visible')location.assign(p.url);
  },true);
})();
