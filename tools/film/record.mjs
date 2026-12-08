// End-to-end demo film of the Digital Twin, recorded from the local server with a GPU-backed headless Chrome.
//   node tools/film/record.mjs [out.mp4]
// Captions and cards are drawn in the page itself, so the film uses the app's own type; frames come from the DevTools
// screencast (JPEG q92) with their real timestamps and are re-timed to a constant 30 fps by ffmpeg.
import { chromium } from 'playwright';
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';

const OUT = process.argv[2] || join(homedir(), 'Desktop', 'Toronto Map', 'digital-twin-demo.mp4');
const FR = join(homedir(), '.twin-film'); rmSync(FR, { recursive: true, force: true }); mkdirSync(FR, { recursive: true });
const RENDER = join(homedir(), 'Desktop', 'Toronto Map', 'toronto_golden_hour_v2.png');
const render = existsSync(RENDER) ? 'data:image/png;base64,' + readFileSync(RENDER).toString('base64') : '';

const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addInitScript(() => { try { localStorage.setItem('lb.met', 'true'); localStorage.setItem('lb.sideClosed', 'false'); } catch {} });
const p = await ctx.newPage();
await p.goto('http://localhost:8787/?film#300,300,4200,340,40');
await p.waitForFunction(() => window.__twin, null, { timeout: 60000 }); await p.evaluate(() => window.__twin.clock.setLight(15.5)); // daylight, whatever the hour of recording await p.waitForTimeout(9000);

// overlay: caption bottom-left of the map, full-screen cards
await p.evaluate(({ render }) => {
  const css = document.createElement('style'); css.textContent = `
  #fc{position:fixed;left:380px;bottom:44px;max-width:900px;z-index:99;color:#f3efe6;font-family:'Instrument Sans',system-ui;transition:opacity .6s;opacity:0;text-shadow:0 2px 18px rgba(0,0,0,.65)}
  #fc.full{left:60px} #fc b{display:block;font:500 46px/1.1 Newsreader,Georgia,serif;letter-spacing:-.01em} #fc span{display:block;margin-top:10px;font-size:22px;line-height:1.4;color:#e6dfd0;opacity:.92}
  #fk{position:fixed;inset:0;z-index:100;background:radial-gradient(ellipse at 50% 40%,#22303a,#11171c 70%);color:#f3efe6;font-family:'Instrument Sans',system-ui;display:flex;flex-direction:column;justify-content:center;padding:0 160px;opacity:0;transition:opacity .8s;pointer-events:none}
  #fk h1{font:500 92px/1 Newsreader,Georgia,serif;margin:0 0 18px} #fk h2{font:500 44px/1.1 Newsreader,Georgia,serif;margin:0 0 28px;color:#e9c97f}
  #fk p{font-size:26px;line-height:1.5;margin:0 0 10px;color:#ddd5c4;max-width:1300px} #fk .k{color:#e9c97f;font-size:20px;letter-spacing:.14em;text-transform:uppercase;margin-bottom:22px}
  #fk ul{columns:2;column-gap:70px;font-size:22px;line-height:1.55;color:#e6dfd0;padding-left:22px;margin:0} #fk li{break-inside:avoid;margin-bottom:6px} #fk li b{color:#fff}
  #fk .row{display:flex;gap:60px;align-items:center} #fk img{width:900px;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.5);animation:kb 14s ease-out forwards} @keyframes kb{from{transform:scale(1)}to{transform:scale(1.06)}}
  #fk pre{font:20px/1.5 ui-monospace,Menlo,monospace;color:#cfe3d9;background:rgba(255,255,255,.05);padding:22px 26px;border-radius:10px;margin:0}`;
  document.head.append(css);
  const c = document.createElement('div'); c.id = 'fc'; const k = document.createElement('div'); k.id = 'fk'; document.body.append(c, k);
  const w = window; w.__render = render;
  w.cap = (t, s, full) => { c.style.opacity = '0'; setTimeout(() => { c.innerHTML = t ? `<b>${t}</b>${s ? `<span>${s}</span>` : ''}` : ''; c.classList.toggle('full', !!full); c.style.opacity = t ? '1' : '0'; }, 350); };
  w.card = (html) => { if (html) { k.innerHTML = html; k.style.opacity = '1'; } else k.style.opacity = '0'; };
  const r = w.__twin.en.rig; let job = 0;
  w.orbit = (pose, secs, daz, ddist = 0) => { const id = ++job, t0 = performance.now(); const f = () => { if (id !== job) return; const u = Math.min(1, (performance.now() - t0) / (secs * 1000)), e = u * u * (3 - 2 * u); Object.assign(r.goal, pose, { az: pose.az + daz * e, dist: pose.dist + ddist * e }); if (u < 1) requestAnimationFrame(f); }; r.flyTo(pose, 1.2); setTimeout(f, 1300); };
  w.fly = (pose, T) => { job++; r.flyTo(pose, T); };
  w.side = (open) => { const hd = document.querySelector('.side-handle'); if (hd && document.body.classList.contains('side-closed') === open) hd.click(); };
}, { render });

const cdp = await ctx.newCDPSession(p); let n = 0; const times = [];
let lastT = -1; // keep at most ~31 frames a second: the film is 30 fps, so the rest only fill the disk
cdp.on('Page.screencastFrame', async (f) => { const t = f.metadata.timestamp; if (t - lastT >= 1 / 31) { lastT = t; writeFileSync(join(FR, String(n).padStart(6, '0') + '.jpg'), Buffer.from(f.data, 'base64')); times.push(t); n++; } try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {} });
const W = (s) => p.waitForTimeout(s * 1000), E = (f, a) => p.evaluate(f, a);
const click = async (name) => { try { await p.getByRole('button', { name, exact: true }).first().click({ timeout: 4000 }); } catch (e) { console.warn('no button', name); } };
const tab = async (name) => { const t = p.locator('#ui button.ib', { hasText: name }).first(); try { await t.click({ timeout: 4000 }); } catch { console.warn('no tab', name); } };

await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });

// 1 — title over the city
await E(() => { window.side(false); window.orbit({ x: 300, z: 300, dist: 4200, az: 330, tilt: 36 }, 14, 40); window.card(`<div class="k">Personal project · Vikram Seenivasan</div><h1>Digital Twin</h1><h2>A product manager’s case study · Toronto &amp; Niagara Falls</h2><p>A live 3D city for climate risk and disaster management — open data, real feeds and real physics, in the browser.</p>`); });
await W(5);
await E(() => window.card(`<div class="k">The product problem</div><h2>Risk and response live in separate silos</h2><p>Flood maps, snow plans, outage reports and loan books rarely meet, and almost none show what a response plan changes.</p><ul><li><b>Credit-risk analyst</b>: which mortgaged buildings sit in flood water, and the dollar exposure</li><li><b>Emergency planner</b>: what a storm, outage or fire does to people and roads, hour by hour</li><li><b>Residents and media</b>: a plain view of what happens and why</li><li><b>Vision</b>: see the consequences and compare responses before it happens</li><li><b>My role</b>: product manager, end to end, from discovery and scope to launch</li></ul>`)); await W(9);
await E(() => window.card(null)); await W(1);
await E(() => window.cap('Toronto, built from open data', 'Terrain, every building, road, rail line and shoreline — baked from OpenStreetMap, Overture Maps and elevation data into compressed 3D tiles.', true)); await W(8);

// 2 — live city
await E(() => { window.side(true); window.orbit({ x: 90, z: 380, dist: 1300, az: 320, tilt: 36 }, 12, 30); }); await tab('Live city');
await E(() => window.cap('Live, right now', 'TTC, GO trains, ferries and flights move from real-time feeds; street traffic is simulated. Weather and lake level are live.')); await W(11);

// 3 — climate risk
await tab('Flood risk'); await click('2019 record lake');
await E(() => { window.orbit({ x: -300, z: 1300, dist: 3400, az: 345, tilt: 30 }, 12, 20); window.cap('Flood risk · which loans would flood?', 'For lenders: Lake Ontario at its 2019 record with wind set-up, the mortgaged buildings in the water and the dollars exposed.'); }); await W(11);

// 4 — flood
await tab('Disaster drill'); await click('Flood'); await click('Hurricane Hazel');
await E(() => { window.orbit({ x: 2600, z: 300, dist: 3400, az: 300, tilt: 32 }, 16, 25); window.cap('Disaster drill · Hurricane Hazel, 1954', 'For emergency planners: Runoff by SCS curve number, sewers draining 20 mm/h, water pooling in the terrain; river peaks by the rational method and Manning’s equation. Toggle a response plan and compare.'); });
await W(1.5); await p.locator('.sc-play').first().click().catch(() => {}); await W(13);

// 5 — snowstorm
await click('Snowstorm'); await W(0.5); await p.locator('.sc-play').first().click().catch(() => {});
await E(() => { window.orbit({ x: 120, z: -820, dist: 1500, az: 0, tilt: 36 }, 11, 25); window.cap('Snowstorm', 'Plowing by the City’s service levels, tyre friction and stopping distance by road surface, roof loads against the Ontario Building Code.'); }); await W(10);

// 6 — power & emergency
await click('Power & emergency'); await W(0.5); await p.locator('.sc-play').first().click().catch(() => {});
await E(() => { window.orbit({ x: 0, z: 100, dist: 1900, az: 330, tilt: 36 }, 10, 25); window.cap('Power outage & evacuation', 'Dark signals as all-way stops, people from the exposure grid, walking out at SFPE flow rates.'); }); await W(9);

// 7 — CN Tower fire
await click('CN Tower fire'); await W(2.5); await click('Major incident at the pod'); await W(0.5); await p.locator('.sc-play').first().click().catch(() => {});
await E(() => window.cap('CN Tower fire — response', 't² design fire, sprinkler by Alpert ceiling jet, Zukoski smoke plume, Briggs plume rise downwind, falling glass and debris in the wind, elevator and stair evacuation, NFPA 1710 trucks and ambulances.')); await W(16);

// 8 — demolition
await click('Demolition'); await W(2.5); await p.locator('.sc-play').first().click().catch(() => {});
await E(() => window.cap('Demolition of a fictional tower', 'Floors crushing down against their resistance, rubble bulking, a ground dust surge and the dust puff on the live wind, with exclusion zones.')); await W(15);
await click('End scenario');

// 9 — to Niagara
await E(() => { window.side(false); window.cap('Niagara Falls — in the same scene', '110 km from downtown: both areas load together and the camera flies between them.', true); window.fly({ x: 24900, z: 62700, dist: 3800, az: 200, tilt: 40 }, 4); }); await W(6);
await E(() => { window.orbit({ x: 24808, z: 63197, dist: 1300, az: 170, tilt: 30 }, 16, 60); window.cap('Horseshoe Falls', 'The drop rebuilt from the mapped crest and gorge rims. Each curtain falls on its real ballistic path; foam rides a flow map; the mist plume drifts on the live wind.', true); }); await W(15);
await E(() => { window.orbit({ x: 25200, z: 62600, dist: 1300, az: 110, tilt: 22 }, 12, 40); window.cap('American Falls & the Maid of the Mist', 'Two tour boats run their routes into the spray.', true); }); await W(11);
await E(() => { window.orbit({ x: 25290, z: 62060, dist: 700, az: 150, tilt: 20 }, 12, 50); window.cap('Rainbow Bridge', 'Steel hingeless arch: 290 m span, two box ribs, spandrel columns, deck 62 m over the river.', true); }); await W(11);
await E(() => { window.orbit({ x: 24700, z: 62500, dist: 1500, az: 100, tilt: 22 }, 12, 40); window.cap('The Canadian side', 'Skylon Tower with its Yellow Bug elevators, the SkyWheel, and the Fallsview towers at their mapped heights.', true); }); await W(11);
await E(() => { window.orbit({ x: 25150, z: 58750, dist: 1500, az: 180, tilt: 32 }, 12, 50); window.cap('The Whirlpool', 'Whirlpool Rapids and the counterclockwise Whirlpool, the Aero Car on its cables, and the lower river at its own levels.', true); }); await W(11);

// 10 — night: illumination and fireworks
await E(() => { window.__twin.clock.setLight(21.97); window.fly({ x: 24960, z: 62820, dist: 1150, az: 150, tilt: 12 }, 3); window.cap('10 p.m. — illumination and fireworks', 'Shells fired to burst at their apogee, stars slowing under air drag and drifting on the wind; the falls lit in changing colours.', true); });
await W(3); await E(() => window.__twin.fireworks.start()); await W(20);
await E(() => { window.cap(null); window.__twin.fireworks.stop(); window.__twin.clock.setLight(15.5); }); await W(1);

// 11 — OpenUSD & Blender
await E(() => window.card(`<div class="k">OpenUSD &amp; Blender</div><div class="row">${window.__render ? `<img src="${window.__render}">` : ''}<div><pre>toronto.usda   root stage · Y-up · metres
  defaultPrim /Toronto   kind = assembly
  subLayers
    terrain.usdc    /Toronto/Terrain/g_x_y
    water.usdc      /Toronto/Water/w_x_y
    buildings.usdc  /Toronto/Buildings/b_x_y
  UsdGeom.Mesh · displayColor primvars
  UsdShade · UsdPreviewSurface looks</pre>
<p style="margin-top:24px">The same baked tiles export to OpenUSD: one layer per source composed by sublayers, so each can be swapped or overridden. Blender imports the stage and renders downtown at golden hour in Cycles.</p></div></div>`)); await W(12);

// 12 — product decisions and close
await E(() => window.card(`<div class="k">Product decisions</div><ul>
<li><b>Prioritised</b>: loan-book flood view first, then snow, outage and evacuation, then showcase scope</li>
<li><b>Principles</b>: physics not guesses, assumptions on screen, the response is the product</li>
<li><b>Design</b>: NN/g heuristic review: modes named for the task and who it serves, labelled tools, AA contrast</li>
<li><b>Responsible limits</b>: response planning only, public data, a synthetic loan book</li>
<li><b>Success measures</b>: analyst time to find exposed loans, best plan picked after one comparison</li>
<li><b>Quality</b>: 62 automated tests and a real-browser check on every change</li>
<li><b>Cost</b>: physics runs in the browser, near-zero cost per user</li>
<li><b>Next</b>: always-on hosting, validation against TRCA mapping, tests with real users</li>
<li><b>Built with</b>: Three.js, TypeScript, Node, Python, OpenUSD, Blender, directed with an AI coding partner</li></ul>`)); await W(12);
await E(() => window.card(`<div class="k">Personal project · Vikram Seenivasan</div><h1>Digital Twin</h1><p>The live demo runs on a local server.</p><h2 style="font-size:36px;margin-top:20px">Live demo available on request</h2>`)); await W(6);

await cdp.send('Page.stopScreencast'); await b.close();
// re-time to constant 30 fps
const lines = ['ffconcat version 1.0']; for (let i = 0; i < n; i++) { const d = i + 1 < n ? Math.max(0.001, times[i + 1] - times[i]) : 1 / 30; lines.push(`file '${String(i).padStart(6, '0')}.jpg'`, `duration ${d.toFixed(4)}`); }
writeFileSync(join(FR, 'list.ffconcat'), lines.join('\n'));
const tmp = OUT.replace(/\.mp4$/, '.part.mp4');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(FR, 'list.ffconcat'), '-vf', 'fps=30,scale=1920:1080,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-maxrate', '4M', '-bufsize', '8M', '-movflags', '+faststart', tmp], { stdio: 'inherit' });
execFileSync('mv', [tmp, OUT]); console.log('frames', n, 'seconds', (times[n - 1] - times[0]).toFixed(1), '->', OUT);
