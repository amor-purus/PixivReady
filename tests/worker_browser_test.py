"""Real Chromium extension-worker integration with synthetic responses, not live Pixiv."""
import asyncio, tempfile, pathlib, os, json, base64, io
from PIL import Image
from playwright.async_api import async_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
b=io.BytesIO();Image.new('RGB',(16,12),'#3b82f6').save(b,format='PNG');png=base64.b64encode(b.getvalue()).decode()
async def main():
 async with async_playwright() as p:
  with tempfile.TemporaryDirectory() as profile:
   ext=str(ROOT/'extension')
   ctx=await p.chromium.launch_persistent_context(profile,executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),headless=True,ignore_default_args=['--disable-extensions'],args=['--no-sandbox',f'--disable-extensions-except={ext}',f'--load-extension={ext}','--disable-background-networking'])
   try:
    sw=ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker',timeout=7000)
    print('Worker:',sw.url,flush=True)
    result=await sw.evaluate('''async data=>{
      const token=crypto.randomUUID(),id='123',url=i=>`https://i.pximg.net/img-master/img/x/123_p${i}_master1200.png`;
      const name=IndependentMedia.cacheName(token),cache=await caches.open(name),events=[],bytes=Uint8Array.from(atob(data),x=>x.charCodeAt(0));
      const fetcher=async(u)=>u.endsWith('/pages')?Response.json({error:false,body:[0,1].map(i=>({urls:{original:`https://i.pximg.net/img-original/img/x/123_p${i}.png`,regular:url(i)}}))}):u.endsWith('/123')?Response.json({error:false,body:{id,illustType:0,pageCount:2}}):new Response(bytes,{headers:{'Content-Type':'image/png'}});
      try{const s=await IndependentMedia.run({id,token,signal:new AbortController().signal,fetcher,cache,progress:p=>events.push(p)});const r=await cache.match(IndependentMedia.cacheKey(token,1));const bitmap=await createImageBitmap(await r.blob());const dims=[bitmap.width,bitmap.height];bitmap.close();return {stats:s,dims,events:events.map(x=>x.stage),rules:await chrome.declarativeNetRequest.getEnabledRulesets()};}finally{await caches.delete(name);}
    }''',png)
    assert result['stats']['verified']==2 and result['dims']==[16,12] and 'pixivready_media' in result['rules'],result
    print('PASS actual Chromium service worker, Blob decode, CacheStorage read/write, enabled DNR ruleset:',json.dumps(result,ensure_ascii=False),flush=True)
   finally: await ctx.close()
if __name__=='__main__':asyncio.run(main())
