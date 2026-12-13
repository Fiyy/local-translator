// Throwaway Chrome profile + a local relay that stands in for Ollama's port, so traffic can be recorded and delayed.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const RELAY = 11534, PAGE = 11535;
export const root = path.resolve(import.meta.dirname, '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (fn, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; };
export const HAN = /\p{Script=Han}/u;

// ship: load the real extension unchanged, in a profile that never saw the test copy.
export async function launch(pages, { ship = false } = {}) {
  const h = { failed: 0, seen: [], delayNext: 0, down: false, leaks: 0 };
  h.check = (name, ok, info = '') => { if (!ok) h.failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + String(info).slice(0, 300) : ''}`); };
  h.sent = () => h.seen.map((s) => s.body).join('\n');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-test-'));
  const relay = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    h.seen.push({ url: req.url, origin: req.headers.origin, body: body.toString() });
    if (h.down) return res.destroy();
    const d = h.delayNext; h.delayNext = 0; if (d) await sleep(d);
    try {
      const r = await fetch('http://127.0.0.1:11434' + req.url, { method: req.method, headers: { 'Content-Type': 'application/json' }, body: req.method === 'POST' ? body : undefined });
      res.writeHead(r.status, { 'Content-Type': 'application/json' }); res.end(await r.text());
    } catch { res.destroy(); }
  }).listen(RELAY, '127.0.0.1');
  const page = http.createServer((q, r) => {
    if (q.url.startsWith('/leak')) h.leaks++;
    const p = pages[q.url.split('?')[0]] ?? pages['/'];
    r.writeHead(200, { 'Content-Type': p.type ?? 'text/html' }); r.end(p.body ?? p);
  }).listen(PAGE, '127.0.0.1');

  // Test copy: same code, relay port, plus site access already granted (headless cannot answer Chrome's question).
  const ext = path.join(tmp, 'ext');
  fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });
  for (const f of ['background.js', 'manifest.json']) { const p = path.join(ext, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replaceAll('11434', String(RELAY))); }
  const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'))); mf.host_permissions.push('<all_urls>');
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));

  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${path.join(tmp, 'profile')}`, '--no-first-run', '--autoplay-policy=no-user-gesture-required', '--window-size=1000,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let n = 0, buf = ''; const wait = new Map();
  chrome.stdio[4].on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\0')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = wait.get(m.id); if (w) { wait.delete(m.id); m.error ? w[1](new Error(m.error.message)) : w[0](m.result); } } });
  const cdp = h.cdp = (method, params = {}, sessionId) => new Promise((a, b) => { wait.set(++n, [a, b]); chrome.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0'); });
  h.attach = async (targetId) => (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  h.open = async (url, background) => { const { targetId } = await cdp('Target.createTarget', { url, background }); const s = await h.attach(targetId); h.targets.set(s, targetId); return s; };
  h.targets = new Map();
  h.run = async (s, expression) => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed'); return r.result.value; };
  h.load = async (p) => (await cdp('Extensions.loadUnpacked', { path: p })).id;
  h.id = await h.load(ship ? path.join(root, 'extension') : ext);
  h.worker = async () => { const { targetInfos } = await cdp('Target.getTargets'); return h.attach(targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(h.id)).targetId); };

  // Real (trusted) input, as from a person.
  h.mouse = (s, type, x, y, o = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...o }, s);
  h.click = async (s, x, y, button = 'left') => { await h.mouse(s, 'mouseMoved', x, y); await h.mouse(s, 'mousePressed', x, y, { button, clickCount: 1 }); await h.mouse(s, 'mouseReleased', x, y, { button, clickCount: 1 }); };
  h.key = async (s, key, code, vk, text, modifiers = 0) => { await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text, modifiers }, s); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }, s); };
  h.spaces = async (s) => { for (let i = 0; i < 3; i++) await h.key(s, ' ', 'Space', 32, ' '); };
  h.box = (s, sel) => h.run(s, `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
  h.tr = (s, sel) => h.run(s, `[...document.querySelectorAll('${sel} .lt-translation, ${sel} > .lt-translation')].map(e=>e.textContent).join('|')`);
  // Reads our controls, which sit in a closed shadow root: only the debugger can see them.
  h.ui = async (s, cls) => {
    const { root: doc } = await cdp('DOM.getDocument', { depth: -1, pierce: true }, s);
    let hit = null;
    const go = (x) => { const a = x.attributes ?? []; const c = a[a.indexOf('class') + 1]; if (x.shadowRootType === 'closed') x.ours = true; if (a.includes('class') && c?.split(' ')[0] === cls) hit ??= x; [...(x.shadowRoots ?? []), ...(x.children ?? [])].forEach(go); };
    go(doc);
    if (!hit) return null;
    const { object } = await cdp('DOM.resolveNode', { nodeId: hit.nodeId }, s);
    const r = await cdp('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true, functionDeclaration: 'function(){const r=this.getBoundingClientRect();return {hidden:this.hidden,text:this.textContent,cls:this.className,x:r.left+r.width/2,y:r.top+r.height/2}}' }, s);
    return r.result.value;
  };
  h.shot = async (s, name) => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, s)).data, 'base64')); };
  h.close = async () => {
    try { await cdp('Browser.close'); } catch {}
    relay.close(); page.close(); relay.closeAllConnections(); page.closeAllConnections();
    await sleep(1500); chrome.kill();
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch {}
  };
  h.finish = async () => {
    await h.close();
    console.log(h.failed ? `${h.failed} failed` : 'all passed');
    process.exit(h.failed ? 1 : 0);
  };
  return h;
}
