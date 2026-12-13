// Subtitle files and comics. The comic part needs gemma4:12b and takes some minutes.
import fs from 'node:fs';
import path from 'node:path';
import { launch, root, sleep, until, HAN, PAGE } from './harness.mjs';

const fix = (n) => path.join(root, 'test', 'fixtures', n);
const png = (n) => ({ type: 'image/png', body: fs.readFileSync(fix(n)) });
// localhost and 127.0.0.1 count as two sites, so the second picture is one the page may not read.
const h = await launch({ '/': '<p>x', '/en.png': png('comic-en.png'), '/ja.png': png('comic-ja.png'),
  '/comic': `<!doctype html><body style="margin:0"><p id="t">Chapter one</p><img id="a" src="/en.png" style="display:block;width:600px;padding:10px;border:3px solid red"><img id="b" src="http://127.0.0.1:${PAGE}/ja.png" style="display:block;width:600px"><img src="/en.png" width="80">` });
const { check, run, cdp } = h;
try {
  const down = fs.mkdtempSync(path.join(process.env.TEMP, 'lt-down-'));
  await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: down });
  const rd = await h.open(`chrome-extension://${h.id}/reader.html`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false }, rd);
  await sleep(1500);
  const load = async (...names) => {
    const { root: doc } = await cdp('DOM.getDocument', {}, rd);
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: doc.nodeId, selector: '#file' }, rd);
    await cdp('DOM.setFileInputFiles', { nodeId, files: names.map(fix) }, rd);
  };
  const st = () => run(rd, `document.getElementById('status').textContent`);
  const done = (n, ms = 60000) => until(async () => (await st()).startsWith(`已完成 ${n}/${n}`), ms);
  const save = async (name) => { await run(rd, `document.getElementById('export').click()`); const f = path.join(down, name); await until(() => fs.existsSync(f), 20000); await sleep(300); return fs.existsSync(f) ? fs.readFileSync(f) : Buffer.alloc(0); };
  const mode = (v) => run(rd, `(()=>{const m=document.getElementById('mode');m.value='${v}';m.onchange()})()`);
  const cells = () => run(rd, `[...document.querySelectorAll('#subs tr')].map(r=>[...r.cells].slice(1).map(c=>c.textContent))`);

  // ---------- subtitles ----------
  await load('talk.srt');
  check('srt translated', await done(5), await st());
  let c = await cells();
  check('every cue has its own chinese text', c.length === 5 && c.every((x) => HAN.test(x[1])), JSON.stringify(c));
  check('two speakers stay on two lines', c[2][1].split('\n').length === 2, c[2][1]);
  check('chinese cue left alone', c[4][1] === c[4][0]);
  check('sentence over two cues sent together', /said\\nthe night before/.test(h.sent()));
  await mode('only'); await sleep(300);
  let out = (await save('talk.zh.srt')).toString('utf8');
  const src = fs.readFileSync(fix('talk.srt'), 'utf8');
  const frame = (s) => s.replace('\ufeff', '').split('\r\n').filter((l) => /^\d+$|-->|♪|^$/.test(l)).join('|');
  check('srt numbers, times and music kept', frame(out) === frame(src), frame(out));
  check('no half-open italics', (out.match(/<i>/g) ?? []).length === (out.match(/<\/i>/g) ?? []).length, out.match(/.*<i>.*/)?.[0] ?? '');
  check('translation only, position kept', !/Nobody told/.test(out) && /\{\\an8\}\p{Script=Han}/u.test(out), out.slice(-160));
  await mode('dual'); await sleep(300);
  await run(rd, `(()=>{const c=document.querySelectorAll('#subs tr')[4-1].cells[2];c.textContent='我改过的译文';c.dispatchEvent(new Event('input'))})()`);
  fs.rmSync(path.join(down, 'talk.zh.srt'));
  out = (await save('talk.zh.srt')).toString('utf8');
  check('both languages, with my correction', /我改过的译文\r?\nNobody told me/.test(out), out.slice(-160));
  await load('talk.vtt'); check('vtt translated', await done(2), await st());
  out = (await save('talk.zh.vtt')).toString('utf8');
  check('vtt header, note, cue settings and escapes kept', /^WEBVTT - sample\n\nNOTE keep this comment\n\nintro\n00:01\.000 --> 00:03\.500 line:80% align:center\n/.test(out) && !/&(?!amp;|lt;|gt;)/.test(out) && HAN.test(out), out);
  await load('talk.ass'); check('ass translated', await done(2), await st());
  out = (await save('talk.zh.ass')).toString('utf8');
  check('ass styles, drawing and comments kept', out.includes('{\\p1}m 0 0 l 100 0 100 100{\\p0}') && out.includes('Translator note, do not touch') && /Default,,0,0,0,,\{\\an8\\fad\(200,200\)\}[^\n]*\p{Script=Han}[^\n]*\\NThe train leaves at six,\\Nso don't be late\./u.test(out), out.split('[Events]')[1]);
  await load('sjis.srt'); check('old japanese encoding recognised', await done(2) && (await cells())[0][0].startsWith('彼が来る前に'), JSON.stringify(await cells()));
  await load('talk.srt'); await done(5); h.down = true;
  const target = (v) => run(rd, `(()=>{const m=document.getElementById('target');m.value='${v}';m.onchange()})()`);
  await target('Spanish'); check('waits while ollama is away', await until(async () => /Ollama/.test(await st()), 8000), await st());
  h.down = false; check('and goes on by itself, in the new language', await done(5) && /\b(ella|que|noche)\b/i.test((await cells())[1][1] + (await cells())[3][1]), JSON.stringify(await cells()));
  await target('中文');

  if (process.env.SUBS) await h.finish();
  // ---------- comic files ----------
  await load('comic.cbz');
  const pages = () => run(rd, `[...document.querySelectorAll('#comic .page')].map(p=>[p.querySelector('img')?.alt,!!p.querySelector('.patch')])`);
  check('cbz translated', await done(3, 400000), await st());
  await run(rd, 'scrollTo(0,document.body.scrollHeight)'); await sleep(800);
  check('pages in order, only those with text changed', JSON.stringify(await pages()) === '[["ch1/page1.png",true],["ch1/page2.png",true],["ch1/page10.png",false]]', JSON.stringify(await pages()));
  const w = await h.worker();
  const found = await run(w, `chrome.storage.session.get().then(o=>Object.values(o).filter(v=>v.items?.length).map(v=>v.items.map(i=>({o:i.original,t:i.text,rough:!!i.rough,x:i.x/v.w,y:i.y/v.h,w:i.w/v.w,h:i.h/v.h}))))`);
  const at = (i, x, y) => x > i.x && x < i.x + i.w && y > i.y && y < i.y + i.h;
  const all = found.flat();
  check('text read, translated and found in its bubble', all.length === 4 && all.every((i) => HAN.test(i.t) && !i.rough) && all.some((i) => /NIGHT/i.test(i.o) && at(i, 0.5, 0.13)) && all.some((i) => /待って/.test(i.o) && at(i, 0.525, 0.68)), JSON.stringify(all));
  await run(rd, 'scrollTo(0,0)'); await sleep(500); await h.shot(rd, 'comic-reader.png');
  const cbz = await save('comic.zh.cbz');
  fs.writeFileSync(path.join(down, 'check.cbz'), cbz);
  const { execFileSync } = await import('node:child_process');
  const listing = execFileSync('python', ['-c', "import sys,zipfile,io;from PIL import Image;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print([(n,Image.open(io.BytesIO(z.read(n))).size) for n in z.namelist()])", path.join(down, 'check.cbz')]).toString().trim();
  check('exported cbz opens', listing === "[('0001.jpg', (800, 1000)), ('0002.jpg', (800, 1000)), ('0003.png', (800, 1000))]", listing);
  await load('comic-en.png', 'comic-ja.png'); check('loose pictures', await done(2, 200000) && (await pages()).every((p) => p[1]), await st());
  check('reader never went online', h.leaks === 0);

  // ---------- comics on a web page ----------
  const pg = await h.open(`http://localhost:${PAGE}/comic`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false }, pg); await sleep(1500);
  const before = await run(pg, 'document.body.innerHTML');
  const tell = (msg, frame) => run(rd, `(async()=>{const t=(await chrome.tabs.query({})).find(t=>t.url?.endsWith('/comic'));return ${frame ? `chrome.tabs.sendMessage(t.id,${JSON.stringify(msg)},{frameId:0})` : `chrome.runtime.sendMessage({...${JSON.stringify(msg)},tabId:t.id})`}})()`);
  await tell({ type: 'comicToggle' });
  check('both page pictures translated, small one skipped', await until(async () => { const s = await tell({ type: 'comicStatus' }, 1); return s.done === 2 && s.total === 2; }, 400000), JSON.stringify(await tell({ type: 'comicStatus' }, 1)));
  check('page itself untouched', (await run(pg, 'document.body.innerHTML')) === before);
  await h.shot(pg, 'comic-page.png'); await run(pg, 'scrollTo(0,700)'); await sleep(700); await h.shot(pg, 'comic-page2.png');
  const overlays = async () => { // our layer sits in a closed shadow root: only the debugger can see it
    const { root: doc } = await cdp('DOM.getDocument', { depth: -1, pierce: true }, pg); const out = [];
    const go = (x, inside) => { if (inside && x.localName === 'canvas') out.push(x.nodeId); [...(x.shadowRoots ?? [])].forEach((r) => go(r, true)); (x.children ?? []).forEach((y) => go(y, inside)); }; go(doc, false);
    return Promise.all(out.map(async (nodeId) => { const { object } = await cdp('DOM.resolveNode', { nodeId }, pg); return (await cdp('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true, functionDeclaration: 'function(){const r=this.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(Math.round)}' }, pg)).result.value; }));
  };
  const want = await run(pg, `['a','b'].map(i=>{const r=document.getElementById(i).getBoundingClientRect(),d=i==='a'?13:0;return [r.x+d,r.y+d,r.width-2*d,r.height-2*d].map(Math.round)})`);
  check('laid exactly over the pictures while scrolling', JSON.stringify(await overlays()) === JSON.stringify(want), `${JSON.stringify(await overlays())} ${JSON.stringify(want)}`);
  await tell({ type: 'comicToggle' }); await sleep(300);
  check('originals back', (await overlays()).length === 0 && !(await tell({ type: 'comicStatus' }, 1)).on);
  await run(rd, `chrome.storage.local.set({comics:['localhost']})`); await cdp('Page.reload', {}, pg);
  check('chosen site translates by itself', await until(async () => (await tell({ type: 'comicStatus' }, 1).catch(() => null))?.done === 2, 300000));
  fs.rmSync(down, { recursive: true, force: true });
} catch (e) { h.failed++; console.log('ERROR', e.stack); }
await h.finish();
