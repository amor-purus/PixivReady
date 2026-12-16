"""Chromium extension integration with synthetic artwork metadata and image bytes.
No real Pixiv account, artwork or network request is needed. Requires Playwright/Chromium.
"""
import asyncio, tempfile, pathlib, base64, os, time, io
from PIL import Image
from playwright.async_api import async_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
HOME='https://www.pixiv.net/en/'
b=io.BytesIO(); Image.new('RGB',(16,12),'#3b82f6').save(b,format='PNG'); PNG=base64.b64encode(b.getvalue()).decode()
async def main():
    async with async_playwright() as p:
        with tempfile.TemporaryDirectory() as profile:
            ext=str(ROOT/'extension')
            ctx=await p.chromium.launch_persistent_context(profile,executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),headless=True,ignore_default_args=['--disable-extensions'],args=['--no-sandbox',f'--disable-extensions-except={ext}',f'--load-extension={ext}','--disable-background-networking'])
            try:
                async def route(r):
                    u=r.request.url
                    if u==HOME: return await r.fulfill(content_type='text/html',body='<a id="work" href="/en/artworks/101">work</a> <a id="animation" href="/en/artworks/102">animation</a>')
                    if u.startswith('https://www.pixiv.net/en/artworks/'): return await r.fulfill(content_type='text/html',body='<h1>Normal original page</h1>')
                    return await r.abort()
                await ctx.route('https://**/*',route)
                sw=ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker',timeout=7000)
                await sw.evaluate(r'''data=>{const bytes=Uint8Array.from(atob(data),x=>x.charCodeAt(0));globalThis.testCalls=[];globalThis.testRelease=null;globalThis.fetch=async(u,o)=>{testCalls.push(u);if(u.includes('/ajax/illust/')){const m=u.match(/illust\/(\d+)/),id=m[1];if(u.endsWith('/pages'))return Response.json({error:false,body:[0,1].map(i=>({urls:{regular:`https://i.pximg.net/img-master/img/x/${id}_p${i}_master1200.png`}}))});return Response.json({error:false,body:{id,illustType:id==='102'?2:0,pageCount:2}});}if(u.startsWith('https://i.pximg.net/')){if(!globalThis.testGate)globalThis.testGate=new Promise(r=>globalThis.testRelease=r);await testGate;return new Response(bytes,{headers:{'Content-Type':'image/png'}});}throw Error('unexpected URL');};}''',PNG)
                src=ctx.pages[0];await src.goto(HOME,timeout=10000);await src.bring_to_front();await asyncio.sleep(.5)
                async def until(fn):
                    deadline=time.monotonic()+12
                    while time.monotonic()<deadline:
                        if await fn():return
                        await asyncio.sleep(.1)
                    raise AssertionError('condition timed out')
                await src.locator('#work').hover();await asyncio.sleep(.8);assert await sw.evaluate('()=>testCalls.length')==0;assert len(ctx.pages)==1
                await src.locator('#work').click()
                async def started():return await sw.evaluate('()=>!!testRelease')
                await until(started);assert len(ctx.pages)==1;await sw.evaluate('()=>testRelease()')
                async def reader_ready():return any('/viewer.html#' in x.url for x in ctx.pages)
                await until(reader_ready);reader=next(x for x in ctx.pages if '/viewer.html#' in x.url);await reader.locator('img').nth(1).wait_for();await reader.wait_for_function('()=>Array.from(document.images).every(i=>i.complete&&i.naturalWidth>0)')
                assert len(ctx.pages)==2 and not any('/artworks/101' in x.url for x in ctx.pages);assert await sw.evaluate("async()=> (await chrome.storage.session.get('unacknowledged')).unacknowledged[0].pages") == 2
                print('PASS explicit click, independent-only download, real reader, no speculative tab',flush=True)
                await src.bring_to_front();await src.locator('#animation').click()
                async def fallback():return any('/artworks/102' in x.url for x in ctx.pages)
                await until(fallback);assert await sw.evaluate("async()=> (await chrome.storage.session.get('panelFailures')).panelFailures.some(x=>x.state==='timeout')")
                print('PASS unsupported animation falls back without false readiness',flush=True)
            finally: await ctx.close()
if __name__=='__main__':asyncio.run(main())
