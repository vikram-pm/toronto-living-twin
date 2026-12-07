// quick check: how many frames per second the screencast delivers from a GPU-backed headless Chrome
import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader=false'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto('http://localhost:8787/?film#24900,62700,2400,140,32'); await p.waitForTimeout(12000);
const s = await p.context().newCDPSession(p); let n = 0;
s.on('Page.screencastFrame', async (f) => { n++; await s.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
await s.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
await p.evaluate(() => { const r = (window).__twin.en.rig; const t0 = performance.now(); const f = () => { r.goal.az = 140 + (performance.now() - t0) / 100; if (performance.now() - t0 < 6000) requestAnimationFrame(f); }; f(); });
await p.waitForTimeout(5000); console.log('fps', n / 5);
console.log(await p.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); const d = gl.getExtension('WEBGL_debug_renderer_info'); return gl.getParameter(d.UNMASKED_RENDERER_WEBGL); }));
await b.close();
