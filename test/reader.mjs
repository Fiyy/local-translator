// The PDF and EPUB reader. The files in fixtures/ come from make_fixtures.py.
import fs from 'node:fs';
import path from 'node:path';
import { launch, root, sleep, until, HAN, PAGE } from './harness.mjs';

const fix = (n) => path.join(root, 'test', 'fixtures', n);
const h = await launch({ '/': '<p>x', '/files/rivers.pdf': { type: 'application/pdf', body: fs.readFileSync(fix('rivers.pdf')) } });
const { check, run, cdp } = h;
try {
  const rd = await h.open(`chrome-extension://${h.id}/reader.html`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false }, rd);
  await sleep(1500);
  const load = async (name, s = rd) => {
    const { root: doc } = await cdp('DOM.getDocument', {}, s);
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: doc.nodeId, selector: '#file' }, s);
    await cdp('DOM.setFileInputFiles', { nodeId, files: [fix(name)] }, s);
  };
  const st = () => run(rd, `document.getElementById('status').textContent`);
  const blocks = (n = 1, s = rd) => run(s, `[...document.querySelectorAll('.page[data-n="${n}"] .tr')].map(d=>({src:d.title,out:d.classList.contains('wait')?'':d.textContent,fits:d.scrollHeight<=d.clientHeight+2,align:d.style.textAlign,color:d.style.color,bg:d.style.background}))`);
  const ready = (n = 1, s = rd) => until(async () => { const b = await blocks(n, s); return b.length > 0 && b.every((x) => x.out); }, 60000);

  // PDF
  await load('rivers.pdf');
  check('pdf opens and translates', await ready(), await st());
  const b = await blocks();
  check('status line cleared', await until(async () => (await st()) === '', 3000), await st());
  check('paragraphs joined, columns kept apart', b.some((x) => x.src === 'Rivers shape the land slowly. Over thousands of years they cut valleys, carry sand to the sea and feed the plains on both sides of their banks.') && b.some((x) => x.src.startsWith('Floods are') && x.src.endsWith('single night.')) && b.some((x) => x.src === 'PREAMBLE TEXT') && b.length === 7, JSON.stringify(b.map((x) => x.src.slice(0, 30))));
  check('translated into chinese, and it fits', b.every((x) => HAN.test(x.out) && x.fits), b.map((x) => x.out).join(' | '));
  check('formula and turned text left alone', !b.some((x) => /mc2|margin/.test(x.src)));
  check('only centred text is centred', b.filter((x) => x.align === 'center').map((x) => x.src).join() === 'PREAMBLE TEXT', b.filter((x) => x.align === 'center').map((x) => x.src).join());
  const t = b.find((x) => x.src.startsWith('How Rivers'));
  check('colours follow the page', t?.color === 'rgb(255, 255, 255)' && /rgb\(2\d, 5\d, 10\d\)/.test(t?.bg), `${t?.color} on ${t?.bg}`);
  check('far pages wait', (await blocks(12)).length === 0 && !/page number 12/.test(h.sent()));
  check('original text can be selected', await run(rd, `document.querySelector('.page .textLayer').textContent.includes('Rivers shape the land')`));
  await h.shot(rd, 'pdf.png');
  await run(rd, `document.querySelector('.page[data-n="12"]').scrollIntoView()`);
  check('page 12 translated after scrolling', await ready(12), (await blocks(12))[0]?.out);
  check('first page freed meanwhile', await until(() => run(rd, `!document.querySelector('.page[data-n="1"] canvas')`), 5000));
  await run(rd, `(()=>{const m=document.getElementById('mode');m.value='only';m.onchange()})()`); await sleep(1500);
  check('only-translation view', await run(rd, `getComputedStyle(document.querySelector('.sheet.src')).display==='none'`) && (await ready(12)));
  await run(rd, `(()=>{const m=document.getElementById('mode');m.value='dual';m.onchange()})()`);

  await load('locked.pdf');
  check('asks for the password', await until(() => run(rd, `!document.getElementById('lock').hidden`), 8000));
  const unlock = (p) => run(rd, `document.getElementById('pass').value='${p}';document.getElementById('lock').requestSubmit()`);
  await unlock('wrong'); check('wrong password reported', await until(async () => /密码不对/.test(await st()), 5000));
  await unlock('test'); check('opens with the password', await ready());
  check('password not kept', await run(rd, `document.getElementById('pass').value===''`));
  await load('scan.pdf'); check('scanned page explained', await until(async () => /扫描件/.test(await st()), 10000), await st());

  // PDF shown in a tab
  const tab = await h.open(`http://localhost:${PAGE}/files/rivers.pdf`); await sleep(3000);
  const opt = await h.open(`chrome-extension://${h.id}/options.html`, true); await sleep(500);
  const r = await run(opt, `(async()=>{const t=(await chrome.tabs.query({})).find(t=>t.url?.endsWith('rivers.pdf'));return chrome.runtime.sendMessage({type:'toggle',tabId:t.id})})()`);
  await sleep(3000);
  const { targetInfos } = await cdp('Target.getTargets');
  const other = targetInfos.filter((x) => x.type === 'page' && x.url.includes('reader.html') && x.targetId !== h.targets.get(rd))[0];
  check('pdf tab opens in the reader', !!other, JSON.stringify(r));
  if (other) { const o = await h.attach(other.targetId); check('pdf from a tab translated', await ready(1, o), await run(o, `document.getElementById('name').textContent+' '+document.getElementById('status').textContent`)); }

  // EPUB
  await cdp('Page.bringToFront', {}, rd);
  await load('book.epub');
  const tr = () => run(rd, `[...document.querySelectorAll('#book .lt-translation')].map(e=>e.textContent).join(' | ')`);
  check('book opens at the first chapter with text', await until(() => run(rd, `document.querySelector('#book h1')?.textContent.startsWith('Arrival')`), 10000), await run(rd, `document.getElementById('name').textContent+' / '+[...document.getElementById('toc').options].map(o=>o.text).join()`));
  check('book translated', await until(async () => (await tr()).split('|').length >= 3 && HAN.test(await tr())), await tr());
  check('pictures from the book shown', await until(() => run(rd, `(i=>i.length===1&&i[0].naturalWidth>0)(document.querySelectorAll('#book img'))`), 5000));
  check('book scripts, frames and web pictures dropped', await run(rd, `!window.pwned&&!document.querySelector('#book script,#book iframe,#book [onclick],#book [href^="javascript"]')`) && h.leaks === 0);
  await h.shot(rd, 'epub.png');
  await run(rd, `[...document.querySelectorAll('#book a')].find(a=>a.textContent==='the note').click()`);
  check('link to another chapter', await until(async () => /Storm/.test(await run(rd, `document.querySelector('#book h1').textContent`)) && HAN.test(await tr()), 20000), await tr());
  await load('drm.epub'); check('protected book explained', await until(async () => /DRM/.test(await st()), 5000));
  await load('../run.mjs'); check('other files refused', await until(async () => /打不开/.test(await st()), 5000));

  const lock = `Promise.all([fetch('http://localhost:${PAGE}/leak'),fetch('http://localhost:${PAGE}/leak',{mode:'no-cors',method:'POST',body:'x'}),new Promise((a,b)=>{const i=new Image();i.onload=a;i.onerror=b;i.src='http://localhost:${PAGE}/leak.png'})].map(p=>p.then(()=>'reached',()=>'blocked'))).then(String)`;
  check('reader locked to Ollama', (await run(rd, lock)) === 'blocked,blocked,blocked' && h.leaks === 0, `${h.leaks} hits`);
} catch (e) { h.failed++; console.log('ERROR', e.stack); }
await h.finish();
