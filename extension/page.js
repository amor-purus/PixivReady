// Intercept only ordinary, explicit artwork clicks; no hovering, scrolling or probing.
(() => {
  const C=PixivReady;let enabled=false;
  const alive=()=>{try{return !!chrome.runtime.id;}catch{return false;}};
  chrome.storage.local.get({enabled:true}).then(p=>{enabled=p.enabled;}).catch(()=>{});
  chrome.storage.onChanged.addListener((ch,area)=>{if(area==='local'&&ch.enabled)enabled=ch.enabled.newValue??true;});
  window.addEventListener('click',async e=>{
    if(!alive()||!enabled||!C.eligibleClick(e))return;
    const a=e.composedPath().find(n=>n instanceof HTMLAnchorElement);
    if(!a||a.hasAttribute('download')||(a.target&&a.target!=='_self'&&a.target!=='_blank'))return;
    const p=C.artwork(a.href);if(!p||C.sameWork(location.href,p.url))return;
    const origin=location.href;e.preventDefault();e.stopImmediatePropagation();
    try{const r=await chrome.runtime.sendMessage({type:'OPEN',url:p.url});if(r?.ok)return;}catch{}
    if(location.href===origin&&document.visibilityState==='visible')location.assign(p.url);
  },true);
})();
