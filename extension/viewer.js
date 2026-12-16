(async()=>{
  const token=location.hash.slice(1), status=document.getElementById('status'), root=document.getElementById('images'), urls=[];
  window.addEventListener('pagehide',()=>{for(const u of urls)URL.revokeObjectURL(u);},{once:true});
  try{
    if(!/^[-a-f0-9]{36}$/i.test(token))throw Error('invalid');
    const info=await chrome.runtime.sendMessage({type:'PREVIEW_INFO',token});if(!info?.ok||!Number.isInteger(info.pages)||info.pages<1||info.pages>200)throw Error('expired');
    const original=document.getElementById('original'),u=new URL(info.url);if(u.origin!=='https://www.pixiv.net')throw Error('invalid');original.href=u.href;original.hidden=false;original.target='_blank';original.rel='noopener noreferrer';original.addEventListener('click',async e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();try{const r=await chrome.runtime.sendMessage({type:'PREVIEW_ORIGINAL',token});if(!r?.ok)window.open(u.href,'_blank','noopener,noreferrer');}catch{window.open(u.href,'_blank','noopener,noreferrer');}});
    const cacheName=IndependentMedia.cacheName(token);
    for(let i=0;i<info.pages;i++){
      const r=await caches.match(IndependentMedia.cacheKey(token,i),{cacheName});if(!r)throw Error('missing');const b=await r.blob(),url=URL.createObjectURL(b);urls.push(url);const f=document.createElement('figure'),img=document.createElement('img'),cap=document.createElement('figcaption');img.alt='作品图片 '+(i+1);img.loading=i<2?'eager':'lazy';img.src=url;cap.textContent=`${i+1} / ${info.pages}`;f.append(img,cap);root.append(f);
    }
    status.textContent=`已从本地读取 ${info.pages}/${info.pages} 张图片；浏览器显示时可能再次解码。`;
  }catch{status.textContent='预览资源已清理或不可用，请打开 Pixiv 原网页。';}
})();
