"""Real Chromium integration against synthetic Pixiv pages; no live site/network.
Run: xvfb-run -a python tests/browser_test.py (requires playwright, Chromium).
"""
import asyncio, tempfile, pathlib, base64, json, os, time
from playwright.async_api import async_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ2sAAAAASUVORK5CYII=')
BASE='https://www.pixiv.net'
HOME=BASE+'/en/'
results=[]
def record(name):
    results.append(name); print('PASS',name,flush=True)
async def main():
    async with async_playwright() as p:
      with tempfile.TemporaryDirectory() as profile:
        ext=str(ROOT/'extension')
        ctx=await p.chromium.launch_persistent_context(profile, executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),headless=True, ignore_default_args=['--disable-extensions'], args=['--no-sandbox',f'--disable-extensions-except={ext}',f'--load-extension={ext}','--disable-background-networking'], viewport={'width':1200,'height':800})
        gate=asyncio.Event(); main_requests=[]
        async def route(r):
          u=r.request.url
          if 'i.pximg.net' in u:
            main_requests.append(u)
            if '101_p0' in u: await gate.wait()
            if '102_p0' in u: return await r.fulfill(status=404,body='bad')
            return await r.fulfill(status=200,content_type='image/png',body=PNG)
          if u==HOME:
            return await r.fulfill(content_type='text/html',body='<html><body><a id="a101" href="/en/artworks/101">slow work</a><br><a id="a102" href="/en/artworks/102">broken work</a><br><a id="a103" href="/en/artworks/103">ready work</a><br><a id="a104" href="/en/artworks/104">thumbnail only</a></body></html>')
          if '/ajax/illust/' in u and u.endswith('/pages'):
            id=u.split('/')[-2]
            return await r.fulfill(json={'error':False,'body':[{'urls':{'original':f'https://i.pximg.net/img-original/img/x/{id}_p0.png'}}]})
          if '/ajax/illust/' in u:
            id=u.rsplit('/',1)[1]
            return await r.fulfill(json={'error':False,'body':{'id':id,'illustType':0,'pageCount':1}})
          if '/artworks/' in u:
            id=u.rsplit('/',1)[1]; path='c/250x250_80_a2/img-master' if id=='104' else 'img-master'
            return await r.fulfill(content_type='text/html',body=f'<html><body><h1>Artwork {id}</h1><img style="width:400px;height:400px" src="https://i.pximg.net/{path}/img/2026/01/01/00/00/00/{id}_p0_master1200.png"></body></html>')
          return await r.fulfill(status=404,body='not found')
        print('Browser started',flush=True); await ctx.route('**/*',route)
        src=ctx.pages[0]; await src.goto(HOME,timeout=10000);print('Fixture opened',flush=True);await src.bring_to_front();await asyncio.sleep(.4)
        workers=ctx.service_workers
        if not workers: workers=[await ctx.wait_for_event('serviceworker',timeout=10000)]
        sw=workers[0]
        async def job(): return await sw.evaluate("async()=> (await chrome.storage.session.get('managedJob')).managedJob||null")
        async def active(): return await sw.evaluate("async()=> (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0]?.url")
        async def until(fn, timeout=12):
          t=time.monotonic()+timeout
          while time.monotonic()<t:
            v=await fn()
            if v:return v
            await asyncio.sleep(.1)
          raise AssertionError('timed out')
        async def active_is(u):return (await active())==u
        async def no_job():return not await job()
        async def target_loaded():return any('101_p0' in u for u in main_requests)
        await src.locator('#a101').click();await until(target_loaded);await asyncio.sleep(1.2)
        assert await active()==HOME and (await job())['mode']=='click';record('Slow image: source remains active during loading')
        gate.set();await until(lambda:active_is(BASE+'/en/artworks/101'));await until(no_job);record('Decoded image: automatic foreground switch')
        await src.bring_to_front();await src.locator('#a102').click();await asyncio.sleep(3)
        assert await active()==HOME and (await job())['mode']=='click';record('Broken image: no false automatic switch')
        await sw.evaluate("async()=>{const j=(await chrome.storage.session.get('managedJob')).managedJob;await chrome.storage.session.set({managedJob:{...j,deadline:Date.now()-1}})}")
        async def expired():return (await job() or {}).get('mode')=='expired'
        await until(expired);assert await active()==HOME;record('Timeout: stays on source and allows explicit fallback')
        # Open manually using the browser's target tab, equivalent to selecting its tab.
        broken=next(x for x in ctx.pages if '/artworks/102' in x.url);await broken.bring_to_front();assert (await job())['mode']=='expired';record('Manual tab selection: no false completion')
        await src.bring_to_front();await src.locator('#a104').click();await asyncio.sleep(2.5);assert await active()==HOME;record('Thumbnail-only page: no false ready signal')
        await src.locator('#a103').click();await until(lambda:active_is(BASE+'/en/artworks/103'));await until(no_job);record('New click replaces pending job and opens correct work')
        # Hover job: verify it stays background, then reuse on click.
        await src.bring_to_front();await sw.evaluate("()=>chrome.storage.session.remove('lastHover')");await src.locator('#a103').hover();
        async def hovered():return (await job() or {}).get('mode')=='hover'
        await until(hovered);j=await job();await asyncio.sleep(2);assert await active()==HOME;record('Hover preloading: no unsolicited foreground switch')
        await src.locator('#a103').click();await until(lambda:active_is(BASE+'/en/artworks/103'));await until(no_job);record('Hover then click: prepared tab activated')
        await ctx.close()
    print(json.dumps({'passed':len(results),'cases':results},ensure_ascii=False,indent=2))
if __name__=='__main__':asyncio.run(main())
