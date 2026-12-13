// Everything beyond page translation: hover, selection, text boxes, only-translation, frames, shadow DOM, subtitles, images.
// IMAGE=1 also runs the image test (loads the 7.6 GB vision model).
import { launch, sleep, until, HAN, PAGE } from './harness.mjs';

const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>f</title><body style="margin:20px;font:16px/1.5 sans-serif">
<nav><a href="#">Home</a></nav>
<p id="hov">The library opens at nine in the morning on weekdays.</p>
<p id="sel">Remember to water the plants twice a week.</p>
<p id="link">Read the <a id="a1" href="#guide">installation guide</a> before you open a <a id="a2" href="#bug">bug report</a>.</p>
<p id="term">The committee tabled the proposal yesterday.</p>
<x-card id="card"></x-card>
<textarea id="ta" rows="2" cols="60"></textarea><br><input id="pw" type="password"><br>
<div id="ce" contenteditable="true" style="border:1px solid;min-height:30px"></div>
<iframe id="fr" src="http://127.0.0.1:${PAGE}/frame" width="500" height="80"></iframe>
<canvas id="cv" width="420" height="90"></canvas><img id="img" width="420" height="90">
<script>
customElements.define('x-card', class extends HTMLElement { constructor(){ super(); this.attachShadow({mode:'open'}).innerHTML='<p>This card lives inside a shadow tree.</p>'; } });
const c=document.getElementById('cv').getContext('2d'); c.fillStyle='#fff'; c.fillRect(0,0,420,90); c.fillStyle='#000'; c.font='26px sans-serif'; c.fillText('Wet floor. Please',14,36); c.fillText('use the other door.',14,70);
document.getElementById('img').src=document.getElementById('cv').toDataURL(); document.getElementById('cv').remove();
window.clicked=''; document.getElementById('a1').addEventListener('click',e=>{window.clicked='guide'});
</script></body></html>`;
const frame = `<!doctype html><html lang="en"><body><p id="in">Text inside a frame from another site.</p></body></html>`;
const video = `<!doctype html><html lang="en"><meta charset="utf-8"><body><video id="v" width="640" height="360" muted></video><script>
(async()=>{const c=document.createElement('canvas');c.width=64;c.height=36;const x=c.getContext('2d');const rec=new MediaRecorder(c.captureStream(20));const b=[];rec.ondataavailable=e=>b.push(e.data);
const t=setInterval(()=>{x.fillStyle='hsl('+Date.now()%360+',50%,50%)';x.fillRect(0,0,64,36)},50);rec.start();setTimeout(()=>rec.stop(),2500);rec.onstop=()=>{clearInterval(t);const v=document.getElementById('v');v.src=URL.createObjectURL(new Blob(b,{type:'video/webm'}));v.loop=true;const tt=v.addTextTrack('subtitles','en','en');tt.mode='showing';tt.addCue(new VTTCue(0,100,'We have to leave before the storm arrives.'));v.play()}})()</script></body></html>`;

const h = await launch({ '/': html, '/frame': frame, '/video': video });
const { check, run, cdp } = h;
try {
  const opt = await h.open(`chrome-extension://${h.id}/options.html`, true);
  const pg = await h.open(`http://localhost:${PAGE}/`);
  await cdp('Page.bringToFront', {}, pg);
  await until(async () => !!(await h.ui(pg, 'main')), 8000);
  const cfg = async (o) => { await run(opt, `chrome.storage.local.set(${JSON.stringify(o)})`); await sleep(500); };
  const center = async (sel) => { const b = await h.box(pg, sel); return [b.x + 60, b.y + b.h / 2]; };
  const ctrl = (type) => cdp('Input.dispatchKeyEvent', { type, key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers: type === 'keyDown' ? 2 : 0 }, pg);
  const before = await run(pg, 'document.body.innerHTML');

  check('floating button shown', (await h.ui(pg, 'ball'))?.hidden === false);
  check('page cannot see our controls', await run(pg, `[...document.documentElement.children].every(e=>!e.shadowRoot)`));

  // hover
  await h.mouse(pg, 'mouseMoved', ...(await center('#hov')));
  await ctrl('keyDown'); await h.key(pg, 'c', 'KeyC', 67, undefined, 2); await sleep(500); await ctrl('keyUp');
  check('Ctrl+C does not trigger hover', (await h.tr(pg, '#hov')) === '');
  await ctrl('keyDown');
  check('hover + Ctrl translates one paragraph', await until(async () => HAN.test(await h.tr(pg, '#hov')), 20000), await h.tr(pg, '#hov'));
  await ctrl('keyUp');
  check('hover touches nothing else', (await h.tr(pg, '#sel')) === '');
  await ctrl('keyDown'); await sleep(500); await ctrl('keyUp');
  check('hover again removes it', (await run(pg, 'document.body.innerHTML')) === before);

  // selection
  const s = await h.box(pg, '#sel');
  await h.mouse(pg, 'mousePressed', s.x + 1, s.y + 12, { button: 'left', clickCount: 1 });
  await h.mouse(pg, 'mouseMoved', s.x + 290, s.y + 12, { button: 'left', buttons: 1 });
  await h.mouse(pg, 'mouseReleased', s.x + 290, s.y + 12, { button: 'left', clickCount: 1 });
  await sleep(300);
  const pick = await h.ui(pg, 'pick');
  check('button after selecting', pick?.hidden === false);
  await h.click(pg, pick.x, pick.y);
  check('selection translated', await until(async () => HAN.test((await h.ui(pg, 'body'))?.text ?? ''), 20000), (await h.ui(pg, 'body')).text);
  await h.shot(pg, 'selection.png');
  await h.key(pg, 'Escape', 'Escape', 27);
  check('Escape closes the panel', (await h.ui(pg, 'panel')).hidden);

  // text boxes
  const type = async (sel, text) => { await run(pg, `document.querySelector('${sel}').focus()`); await cdp('Input.insertText', { text }, pg); };
  const val = (sel) => run(pg, `(e=>e.value??e.innerText)(document.querySelector('${sel}'))`);
  await type('#pw', 'hunter2 secret'); await h.spaces(pg); await sleep(800);
  check('password box ignored', !/hunter2/.test(h.sent()) && (await val('#pw')).startsWith('hunter2 secret'));
  await type('#ta', '明天下午三点开会，请提前准备好材料。');
  const n0 = h.seen.length;
  await run(pg, `for(let i=0;i<3;i++)document.querySelector('#ta').dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))`); await sleep(600);
  check('key presses faked by the page are ignored', h.seen.length === n0);
  await h.spaces(pg);
  check('three spaces translate a text box', await until(async () => /meeting|materials/i.test(await val('#ta')) && !HAN.test(await val('#ta')), 20000), await val('#ta'));
  await type('#ce', '谢谢你的帮助。'); await h.spaces(pg);
  check('rich text box translated', await until(async () => /thank/i.test(await val('#ce')), 20000), await val('#ce'));
  await run(pg, `document.querySelector('#ce').textContent='';document.querySelector('#ta').value='';document.querySelector('#pw').value='';document.activeElement.blur()`);

  // only the translation, links kept, glossary, shadow DOM, frame
  const clean = await run(pg, 'document.body.innerHTML');
  await cfg({ mode: 'only', glossary: [['tabled', '搁置']] });
  const main = await h.ui(pg, 'main'); await h.click(pg, main.x, main.y);
  const text = (sel) => run(pg, `document.querySelector('${sel}').innerText`);
  check('only translation shown', await until(async () => { const t = await text('#hov'); return HAN.test(t) && !/library/.test(t); }), await text('#hov'));
  check('links kept in translation', await until(() => run(pg, `document.querySelectorAll('#link .lt-translation a').length===2`)), await run(pg, `document.querySelector('#link .lt-translation')?.innerHTML`));
  await run(pg, `document.querySelector('#link .lt-translation a[href$="guide"]').click()`);
  check('translated link works like the original', (await run(pg, 'window.clicked+location.hash')) === 'guide#guide');
  check('glossary used', await until(async () => /搁置/.test(await text('#term'))), await text('#term'));
  check('shadow DOM translated', await until(() => run(pg, `/\\p{Script=Han}/u.test(document.querySelector('#card').shadowRoot.querySelector('.lt-translation')?.textContent??'')`)));
  // The frame is another site, so it lives in its own target.
  const { targetInfos } = await cdp('Target.getTargets');
  const fr = targetInfos.find((t) => t.type === 'iframe' && t.url.includes('/frame'));
  const fs = fr && (await h.attach(fr.targetId));
  const inFrame = () => (fs ? h.tr(fs, '#in') : run(pg, `''`));
  check('other-site frame translated', await until(async () => HAN.test(await inFrame())), await inFrame());
  await h.shot(pg, 'only.png');
  await cfg({ mode: 'dual' });
  check('switch to bilingual keeps the original', await until(async () => { const t = await text('#hov'); return HAN.test(t) && /library/.test(t); }));
  const m2 = await h.ui(pg, 'main'); await h.click(pg, m2.x, m2.y); await sleep(500);
  check('restore is exact', (await run(pg, 'document.body.innerHTML')) === clean);
  check('shadow DOM restored', await run(pg, `document.querySelector('#card').shadowRoot.innerHTML==='<p>This card lives inside a shadow tree.</p>'&&!document.querySelector('#card').shadowRoot.adoptedStyleSheets.length`));

  // image
  if (process.env.IMAGE) {
    await run(pg, `document.querySelector('#img').scrollIntoView({block:'center'})`);
    const b = await h.box(pg, '#img');
    await h.click(pg, b.x + 50, b.y + 40, 'right');
    const t0 = Date.now();
    run(await h.worker(), `chrome.tabs.query({url:'http://localhost:${PAGE}/*'}).then(([t])=>translateImage(t,0))`).catch((e) => console.log(e.message));
    check('image text translated', await until(async () => /Wet floor/i.test((await h.ui(pg, 'body')).text) && HAN.test((await h.ui(pg, 'body')).text), 240000), `${Math.round((Date.now() - t0) / 1000)}s ${(await h.ui(pg, 'body')).text.replace(/\n/g, ' / ')}`);
    await h.shot(pg, 'image.png');
  }

  // automatic translation and "never"
  await cfg({ always: ['localhost'], never: [] });
  await cdp('Page.reload', {}, pg); await sleep(1000);
  check('always-translate site starts by itself', await until(async () => HAN.test(await h.tr(pg, '#hov')), 20000));
  await cfg({ always: [], never: ['localhost'] });
  await cdp('Page.reload', {}, pg); await sleep(2000);
  check('never-site left alone', (await h.ui(pg, 'ball'))?.hidden === true && (await h.tr(pg, '#hov')) === '');
  await cfg({ never: [], alwaysLangs: ['en'] });
  await cdp('Page.reload', {}, pg); await sleep(1000);
  check('always-translate language starts by itself', await until(async () => HAN.test(await h.tr(pg, '#hov')), 20000));
  await cfg({ alwaysLangs: [] });

  // subtitles
  const vid = await h.open(`http://localhost:${PAGE}/video`);
  await cdp('Page.bringToFront', {}, vid);
  check('video subtitles translated', await until(async () => { const u = await h.ui(vid, 'sub'); return u && !u.hidden && HAN.test(u.text); }, 30000), (await h.ui(vid, 'sub'))?.text);
  await h.shot(vid, 'video.png');

  // side panel and options
  const side = await h.open(`chrome-extension://${h.id}/sidepanel.html`);
  await sleep(500);
  await run(side, `document.getElementById('text').value='First line.\\n\\nLa segunda línea es española.';document.getElementById('go').click()`);
  check('side panel keeps lines', await until(async () => { const t = await run(side, `document.getElementById('out').textContent`); return !t.includes('…') && t.split('\n').length === 3 && HAN.test(t); }, 20000), await run(side, `document.getElementById('out').textContent`));
  await run(opt, `(()=>{const a=document.getElementById('always');a.value='https://www.elpais.com/espana/\\nlemonde.fr';a.onchange();const g=document.getElementById('glossary');g.value='Transformer=Transformer 模型\\nbroken';g.onchange()})()`); await sleep(400);
  const st = await run(opt, `chrome.storage.local.get(['always','glossary'])`);
  check('options saved', st.always.join() === 'elpais.com,lemonde.fr' && st.glossary.length === 1, JSON.stringify(st));
  await cdp('Emulation.setDeviceMetricsOverride', { width: 760, height: 1500, deviceScaleFactor: 1, mobile: false }, opt);
  await cdp('Page.bringToFront', {}, opt); await h.shot(opt, 'options.png');
} catch (e) { h.failed++; console.log('ERROR', e.stack); }
await h.finish();
