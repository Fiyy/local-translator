import * as pdfjs from './vendor/pdfjs/pdf.mjs';

const V = chrome.runtime.getURL('vendor/pdfjs/');
pdfjs.GlobalWorkerOptions.workerSrc = V + 'pdf.worker.mjs';
const T = globalThis.__localTranslator; // the same engine that translates web pages
const $ = (id) => document.getElementById(id);
const ERR = { BAD_BOOK: '这个电子书文件读不了，可能已损坏。', DRM_BOOK: '这本书有版权保护（DRM），无法打开。', BAD_FILE: '这个文件打不开。支持 PDF、EPUB、SRT、VTT、ASS、CBZ、ZIP 和图片。', BAD_ZIP: '这个压缩包读不了，可能已损坏。', LOCKED_ZIP: '这个压缩包有密码，请先解压再拖进来。', RAR: '不支持 RAR/CBR 和 7z。请先解压，再把文件夹拖进来。', NO_PICTURES: '里面没有找到图片。', NO_CUES: '没在这个文件里找到字幕。', NO_FETCH: '没能从网页取到这个 PDF。请先下载它，再用“打开文件”打开。' };
const explain = (e) => ERR[e.message] ?? LT.explain(e.message);
const status = (t) => { $('status').textContent = t; };

// ---------- paragraphs of a PDF page ----------
// A PDF only knows pieces of text at positions: join them into lines, then lines into paragraphs.
function blocksOf(items, viewport) {
  const lines = [];
  for (const it of items) {
    if (it.str === undefined) continue;
    const m = pdfjs.Util.transform(viewport.transform, it.transform);
    const size = Math.hypot(m[2], m[3]);
    if (!size || Math.abs(m[1]) > 0.02 * size || m[0] < 0) continue; // turned text stays as it is
    const x = m[4], y = m[5], w = it.width, l = lines.at(-1);
    if (!it.str.trim()) { if (l && it.str) l.space = true; continue; }
    const gap = l ? x - l.x1 : 0;
    const raised = l && size < l.size * 0.85 && Math.abs(y - l.y) < l.size * 0.6; // footnote marks and indices
    if (l && gap > -l.size * 0.6 && gap < Math.max(size, l.size) * 1.3 && (Math.abs(y - l.y) < l.size * 0.25 || raised)) {
      l.text += (l.space || gap > l.size * 0.18) && !/\s$/.test(l.text) ? ' ' + it.str : it.str;
      l.x1 = Math.max(l.x1, x + w); l.space = false;
      if (!raised) l.size = Math.max(l.size, size);
    } else lines.push({ text: it.str, x0: x, x1: x + w, y, size, font: it.fontName, space: false });
  }
  const blocks = [];
  for (const l of lines) {
    const b = blocks.at(-1), last = b?.lines.at(-1);
    let same = false;
    if (b) {
      const step = l.y - last.y;
      const short = last.x1 < b.x1 - b.size * 4; // the previous line stopped early
      const indent = l.x0 > last.x0 + l.size * 0.8 && last.x0 < b.x0 + l.size * 0.5;
      const centred = Math.abs((l.x0 + l.x1) / 2 - (last.x0 + last.x1) / 2) < l.size * 0.6;
      same = Math.abs(l.size - b.size) < b.size * 0.12 && step > l.size * 0.6 && step < l.size * 1.9
        && (!b.step || Math.abs(step - b.step) < l.size * 0.35)
        && l.x0 < b.x1 && l.x1 > b.x0
        && (centred || !(indent || (short && /[.!?:。！？：]["'”’)]?$/.test(last.text.trim()))))
        && !(l.font !== last.font && b.lines.length === 1 && Math.abs((l.x1 - l.x0) - (last.x1 - last.x0)) > 0.15 * Math.max(l.x1 - l.x0, last.x1 - last.x0)) // a heading above its text
        && !(b.lines.length === 1 && last.x0 > l.x0 + l.size * 1.5 && last.x1 < l.x1 - l.size * 4) // a short centred heading
        && !/^\s*([•▪◦‣–-]|\(?\d{1,2}[.)]|\[\d+\])\s/.test(l.text);
      if (same) b.step ??= step;
    }
    if (same) { b.lines.push(l); b.x0 = Math.min(b.x0, l.x0); b.x1 = Math.max(b.x1, l.x1); }
    else blocks.push({ lines: [l], x0: l.x0, x1: l.x1, size: l.size, step: null });
  }
  return blocks.map((b) => {
    let text = '';
    for (const l of b.lines) {
      const t = l.text.replace(/\s+/g, ' ').trim();
      if (/\p{L}[-­]$/u.test(text) && /^\p{Ll}/u.test(t)) text = text.slice(0, -1) + t; // a word split over two lines
      else text += (text && !(/\p{Script=Han}$/u.test(text) && /^\p{Script=Han}/u.test(t)) ? ' ' : '') + t;
    }
    const first = b.lines[0], last = b.lines.at(-1), mid = (l) => (l.x0 + l.x1) / 2;
    return {
      text, size: b.size, x: b.x0, y: first.y - b.size * 0.95, w: b.x1 - b.x0, h: last.y - first.y + b.size * 1.25,
      lead: Math.min(1.6, Math.max(1.25, (b.step ?? 0) / b.size)), one: b.lines.length === 1,
      centre: b.lines.length > 1 && b.lines.every((l) => Math.abs(mid(l) - mid(first)) < b.size) && b.lines.some((l) => l.x0 - b.x0 > b.size * 1.5 && b.x1 - l.x1 > b.size * 1.5),
    };
  }).filter((b) => !(b.one && (/^[\x21-\u024f]{1,4}$/.test(b.text) // pieces of formulas, and whole ones
    || (/[=√∑∏∫≤≥≈∈×÷]/.test(b.text) && (b.text.match(/\p{L}{3,}/gu) ?? []).length < 5))))
    .filter((b) => (b.text.match(/\p{L}/gu) ?? []).length >= Math.max(2, b.text.replace(/\s/g, '').length * 0.45)); // not numbers or formulas
}

// The paper colour behind a paragraph and the ink colour on it.
function coloursOf(img, b, k) {
  const x0 = Math.max(0, Math.round(b.x * k) - 2), y0 = Math.max(0, Math.round(b.y * k)), x1 = Math.min(img.width - 1, Math.round((b.x + b.w) * k) + 2), y1 = Math.min(img.height - 1, Math.round((b.y + b.h) * k));
  const count = new Map(), px = [];
  const stepX = Math.max(1, Math.floor((x1 - x0) / 160)), stepY = Math.max(1, Math.floor((y1 - y0) / 60));
  for (let y = y0; y <= y1; y += stepY) for (let x = x0; x <= x1; x += stepX) {
    const i = (y * img.width + x) * 4, c = [img.data[i], img.data[i + 1], img.data[i + 2]];
    px.push(c); const key = c.join(); count.set(key, (count.get(key) ?? 0) + 1);
  }
  if (!px.length) return ['#fff', '#000'];
  const bg = [...count].sort((a, z) => z[1] - a[1])[0][0].split(',').map(Number);
  const far = (c) => Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]);
  const ink = px.reduce((a, c) => (far(c) > far(a) ? c : a));
  return [`rgb(${bg})`, far(ink) > 150 ? `rgb(${ink})` : bg[0] + bg[1] + bg[2] > 380 ? '#000' : '#fff'];
}

// ---------- PDF ----------
let pdf = null, pages = [], watch = null, busy = 0, width = 0;
const WAIT = '翻译中…';
const only = () => $('mode').value === 'only';
function fit(div, max, height) {
  let lo = 5, hi = max;
  const fits = (px) => { div.style.fontSize = `${px}px`; return div.scrollHeight <= height + 1 && div.scrollWidth <= div.clientWidth + 1; };
  if (fits(hi)) return hi;
  for (let i = 0; i < 7; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  fits(lo);
  return lo;
}
async function translateBlock(p, b, div, gen) {
  if (!(await T.needsTranslation(b.text, $('target').value))) return div.remove();
  busy++; status(WAIT);
  try {
    const out = await T.translate(b.text, { target: $('target').value });
    if (gen !== p.gen || !div.isConnected) return;
    div.textContent = out; div.classList.remove('wait');
    div.style.background = b.bg;
    const full = b.size * p.scale, short = b.one && b.text.length < 20;
    if (short) div.style.whiteSpace = 'nowrap';
    if (fit(div, full, b.h * p.scale) < full * 0.75 && short) div.remove(); // a label in a figure with no room: keep the original
  } catch (e) {
    if (gen !== p.gen || !div.isConnected) return;
    status(explain(e));
    if (/PAUSED|OFFLINE|WORKER_STOPPED|CANCELLED/.test(e.message)) setTimeout(() => { if (gen === p.gen && div.isConnected) translateBlock(p, b, div, gen); }, 6000);
    else div.remove(); // the original shows through
  } finally { if (!--busy && $('status').textContent === WAIT) status(''); }
}
async function draw(p) {
  if (p.drawn) return;
  p.drawn = true;
  const gen = ++p.gen, page = p.page ??= await pdf.getPage(p.n);
  if (gen !== p.gen) return;
  p.base ??= page.getViewport({ scale: 1 });
  size(p);
  const ratio = Math.min(3, Math.max(1.5, devicePixelRatio));
  const viewport = page.getViewport({ scale: p.scale }), sharp = page.getViewport({ scale: p.scale * ratio });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(sharp.width); canvas.height = Math.floor(sharp.height);
  p.task = page.render({ canvas, viewport: sharp });
  try { await p.task.promise; } catch (e) { if (e.name !== 'RenderingCancelledException') status('这一页画不出来。'); return; }
  if (gen !== p.gen) return;
  const text = await page.getTextContent();
  if (gen !== p.gen) return;
  const src = p.el.children[0], dst = p.el.children[1];
  const copy = document.createElement('canvas'); copy.width = canvas.width; copy.height = canvas.height;
  const cx = copy.getContext('2d', { willReadFrequently: true }); cx.drawImage(canvas, 0, 0);
  const layer = document.createElement('div'); layer.className = 'textLayer';
  src.style.setProperty('--total-scale-factor', p.scale);
  src.replaceChildren(canvas, layer);
  new pdfjs.TextLayer({ textContentSource: text, container: layer, viewport }).render().catch(() => {});
  dst.replaceChildren(copy);
  const blocks = blocksOf(text.items, p.base);
  if (!blocks.length) { if (!text.items.some((i) => i.str?.trim())) status('这一页没有文字（可能是扫描件），无法翻译。'); return; }
  const pixels = cx.getImageData(0, 0, copy.width, copy.height);
  for (const b of blocks) {
    const [bg, ink] = coloursOf(pixels, b, p.scale * ratio); b.bg = bg;
    const div = document.createElement('div'); div.className = 'tr wait'; div.title = b.text;
    // A single short line may use the free space to its right, up to a little more than its own width.
    const w = b.one ? Math.min(b.w * 1.15 + b.size, p.base.width - b.x) : b.w;
    Object.assign(div.style, { left: `${b.x * p.scale - 1}px`, top: `${b.y * p.scale}px`, width: `${b.w * p.scale + 2}px`, height: `${b.h * p.scale}px`, color: ink, lineHeight: b.lead, textAlign: b.centre || (b.one && Math.abs(b.x + b.w / 2 - p.base.width / 2) < p.base.width * 0.015) ? 'center' : 'start' });
    if (b.one && w > b.w && $('target').value !== '中文') div.style.width = `${w * p.scale}px`;
    dst.append(div);
    translateBlock(p, b, div, gen);
  }
}
function clear(p) { p.gen++; p.drawn = false; p.task?.cancel(); p.task = null; p.el.children[0].replaceChildren(); p.el.children[1].replaceChildren(); }
function size(p) {
  const room = document.documentElement.clientWidth - 40;
  const base = p.base ?? pages[0].base;
  p.scale = Math.min(only() ? 1.7 : 2, (only() ? room : (room - 12) / 2) / base.width);
  for (const s of p.el.children) { s.style.width = `${Math.floor(base.width * p.scale)}px`; s.style.height = `${Math.floor(base.height * p.scale)}px`; }
}
function layout() {
  if (!pages.length) return;
  const here = pages.find((p) => p.el.getBoundingClientRect().bottom > 60) ?? pages[0];
  width = innerWidth; $('pdf').className = `notranslate${only() ? ' only' : ''}`;
  watch?.disconnect();
  for (const p of pages) { clear(p); size(p); }
  here.el.scrollIntoView(); scrollBy(0, -60);
  watch = new IntersectionObserver((es) => es.forEach((e) => { const p = pages[e.target.dataset.n - 1]; e.isIntersecting ? draw(p).catch((x) => status(explain(x))) : p.drawn && clear(p); }), { rootMargin: '60% 0px' });
  pages.forEach((p) => watch.observe(p.el));
}
async function openPdf(data) {
  const task = pdfjs.getDocument({
    data, useWasm: false, enableXfa: false, enableWebGPU: false, disableWorkerRendering: true,
    cMapUrl: V + 'cmaps/', standardFontDataUrl: V + 'standard_fonts/', wasmUrl: V + 'wasm/',
  });
  task.onPassword = (answer, reason) => {
    $('lock').hidden = false; $('pass').value = ''; $('pass').focus(); status(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD ? '密码不对。' : '');
    $('lock').onsubmit = (e) => { e.preventDefault(); $('lock').hidden = true; answer($('pass').value); $('pass').value = ''; };
  };
  pdf = await task.promise.catch(() => { throw new Error('BAD_FILE'); });
  const first = await pdf.getPage(1);
  pages = Array.from({ length: pdf.numPages }, (_, i) => {
    const el = document.createElement('section'); el.className = 'page'; el.dataset.n = i + 1;
    for (const c of ['src', 'dst']) { const s = document.createElement('div'); s.className = `sheet ${c}`; el.append(s); }
    return { n: i + 1, el, gen: 0, drawn: false };
  });
  pages[0].page = first; pages[0].base = first.getViewport({ scale: 1 });
  $('pdf').replaceChildren(...pages.map((p) => p.el));
  layout();
}

// ---------- EPUB: plain HTML, so the web page translator does the work ----------
let book = null, at = 0;
async function go(i, id) {
  if (i < 0 || i >= book.chapters.length) return;
  at = i; $('toc').value = i; $('prev').disabled = i === 0; $('next').disabled = i === book.chapters.length - 1;
  const content = await book.chapter(i, go);
  if (at !== i) return;
  await T.set({ on: false });
  $('book').replaceChildren(content);
  await T.set({ on: true, whole: true });
  const mark = id && document.getElementById('b-' + id);
  mark ? mark.scrollIntoView() : scrollTo(0, 0);
}
async function openBook(data) {
  book = await openEpub(data);
  if (book.title) $('name').textContent = book.title;
  $('toc').replaceChildren(...book.chapters.map((c, i) => new Option(c, i)));
  for (const b of ['toc', 'prev', 'next']) $(b).hidden = false;
  $('book').hidden = false;
  let i = 0; // skip a cover without text
  while (i < Math.min(3, book.chapters.length - 1) && !(await book.chapter(i, go)).textContent.trim()) i++;
  await go(i);
}

// ---------- files that are worked through from start to end: comics and subtitles ----------
let task = null; // { stop, redo, save }
const only2 = () => ($('comic').className = `notranslate${only() ? ' only' : ''}`);
const baseName = (n) => n.replace(/\.[^.]+$/, '');
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const RETRY = /PAUSED|OFFLINE|WORKER_STOPPED|CANCELLED/; // Ollama restarts itself after an update: wait, then go on
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
function controls(t) {
  task = t;
  $('export').hidden = $('pause').hidden = false; $('pause').textContent = '暂停';
  $('pause').onclick = () => { t.paused = !t.paused; $('pause').textContent = t.paused ? '继续' : '暂停'; t.tell(); if (!t.paused) t.work(); };
  $('export').onclick = async () => { $('export').disabled = true; try { await t.save(); } catch (e) { console.warn(e); status('导出失败。'); } finally { $('export').disabled = false; } };
}

// files: [{ name, read: () => bytes }]
const PICTURE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
function openComic(files, name) {
  files = files.filter((f) => PICTURE.test(f.name) && !/(^|\/)(__MACOSX\/|\.)/.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!files.length) throw new Error('NO_PICTURES');
  const urls = []; let gen = 0, running = false;
  const url = (b) => { const u = URL.createObjectURL(b); urls.push(u); return u; };
  const blob = async (p) => new Blob([await p.read()], { type: `image/${p.name.split('.').pop().toLowerCase().replace('jpg', 'jpeg')}` });
  const list = files.map((f, i) => {
    const el = document.createElement('section'); el.className = 'page'; el.dataset.n = i;
    for (const c of ['src', 'dst']) { const s = document.createElement('div'); s.className = `sheet ${c}`; el.append(s); }
    return { ...f, el, state: 'new', patch: null };
  });
  $('comic').replaceChildren(...list.map((p) => p.el)); only2();
  const t = {
    paused: false,
    tell() { const n = list.filter((p) => p.state !== 'new' && p.state !== 'busy').length, bad = list.filter((p) => p.state === 'failed').length; status(`${t.paused ? '已暂停，' : ''}已完成 ${n}/${list.length} 页${bad ? `，其中 ${bad} 页没译出来` : ''}`); },
    async work() {
      if (running) return;
      running = true;
      while (!t.paused && task === t) {
        const seen = list.findIndex((p) => p.el.getBoundingClientRect().bottom > 60), p = list.slice(Math.max(0, seen)).find((x) => x.state === 'new') ?? list.find((x) => x.state === 'new');
        if (!p) break;
        const mine = gen, dst = p.el.children[1], tag = document.createElement('div');
        p.state = 'busy'; tag.className = 'tag'; tag.textContent = WAIT; dst.append(tag);
        try {
          const r = await globalThis.__ltComic.read(await blob(p));
          if (mine === gen) { p.patch = r.patch; p.state = 'done'; show(p); }
        } catch (e) {
          if (mine === gen && task === t) {
            if (RETRY.test(e.message)) { p.state = 'new'; status(explain(e)); await pause(6000); } else { p.state = 'failed'; console.warn(p.name, e); }
          }
        }
        tag.remove();
        if (task === t) t.tell();
      }
      running = false;
    },
    redo() { gen++; globalThis.__ltComic.cancel(); for (const p of list) { p.state = 'new'; p.patch = null; p.el.querySelector('.patch')?.remove(); } t.work(); },
    stop() { look.disconnect(); globalThis.__ltComic.cancel(); urls.forEach((u) => URL.revokeObjectURL(u)); },
    async save() {
      const out = [];
      for (const [i, p] of list.entries()) {
        status(`正在导出 ${i + 1}/${list.length}…`);
        let data = await p.read(), ext = p.name.split('.').pop().toLowerCase();
        if (p.patch) {
          const a = await createImageBitmap(await blob(p)), b = await createImageBitmap(p.patch), cv = new OffscreenCanvas(a.width, a.height), cx = cv.getContext('2d');
          cx.fillStyle = '#fff'; cx.fillRect(0, 0, a.width, a.height); cx.drawImage(a, 0, 0); cx.drawImage(b, 0, 0, a.width, a.height); a.close(); b.close();
          data = new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer()); ext = 'jpg';
        }
        out.push([`${String(i + 1).padStart(4, '0')}.${ext}`, data]);
      }
      download(makeZip(out), `${baseName(name)}.${LT.LANGS[$('target').value][1]}.cbz`); t.tell();
    },
  };
  function show(p) {
    p.el.querySelector('.patch')?.remove();
    if (!p.patch || !p.loaded) return;
    const img = document.createElement('img'); img.className = 'patch'; img.alt = ''; img.src = url(p.patch); p.el.children[1].append(img);
  }
  const look = new IntersectionObserver((es) => es.forEach(async (e) => {
    const p = list[e.target.dataset.n];
    if (!e.isIntersecting || p.loaded) return;
    p.loaded = true;
    const u = url(await blob(p).catch(() => new Blob()));
    for (const s of p.el.children) { const img = document.createElement('img'); img.alt = p.name; img.onload = () => { s.style.minHeight = 0; }; img.src = u; s.prepend(img); }
    show(p);
  }), { rootMargin: '150% 0px' });
  list.forEach((p) => look.observe(p.el));
  controls(t); $('export').textContent = '导出 CBZ'; t.tell(); t.work();
}

function openSubs(data, name) {
  const { text, encoding } = Subs.decode(data, $('encoding').dataset.pick);
  const doc = Subs.parse(text), { cues } = doc;
  const ENCODINGS = { 'utf-8': 'UTF-8', gb18030: '简体中文 GBK', big5: '繁体中文 Big5', shift_jis: '日文 Shift-JIS', 'euc-kr': '韩文 EUC-KR', 'windows-1252': '西欧 1252', 'windows-1251': '俄文 1251', 'utf-16le': 'UTF-16' };
  $('encoding').hidden = encoding === 'utf-8' && !$('encoding').dataset.pick;
  $('encoding').replaceChildren(...Object.entries(ENCODINGS).map(([v, l]) => new Option(l, v))); $('encoding').value = encoding;
  $('encoding').onchange = () => { $('encoding').dataset.pick = $('encoding').value; open([new File([data], name)], true); };
  if (!cues.length) throw new Error('NO_CUES');
  const clock = (s) => [s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':');
  $('subs').tBodies[0].replaceChildren(...cues.map((c) => {
    const tr = document.createElement('tr');
    tr.insertCell().textContent = clock(c.start); tr.insertCell().textContent = c.source.join('\n');
    c.cell = tr.insertCell(); c.cell.className = 'wait'; c.cell.contentEditable = 'plaintext-only';
    c.cell.oninput = () => { c.out = c.cell.innerText.trim() || null; c.edited = true; c.cell.className = ''; };
    return tr;
  }));
  $('subs').hidden = false;
  let queue = Subs.groups(cues), gen = 0, running = 0;
  const t = {
    paused: false,
    tell() { const n = cues.filter((c) => c.done).length, bad = cues.filter((c) => c.failed).length; status(`${t.paused ? '已暂停，' : ''}已完成 ${n}/${cues.length} 条${bad ? `，其中 ${bad} 条没译出来` : n === cues.length ? '，可以直接修改译文再导出' : ''}`); },
    async work() {
      if (running) return;
      running = 2; await Promise.all([line(), line()]); running = 0;
      if (queue.length && !t.paused && task === t) t.work();
    },
    redo() { gen++; for (const c of cues) if (!c.edited) { c.out = null; c.done = c.failed = false; c.cell.textContent = ''; c.cell.className = 'wait'; } queue = Subs.groups(cues.filter((c) => !c.edited)); t.tell(); t.work(); },
    stop() {},
    save() {
      const out = doc.build(!only()), ext = { ass: /\.ssa$/i.test(name) ? 'ssa' : 'ass', vtt: 'vtt', srt: 'srt' }[doc.type];
      download(new Blob([doc.type === 'vtt' ? '' : '\ufeff', out], { type: 'text/plain' }), `${baseName(name)}.${LT.LANGS[$('target').value][1]}.${ext}`);
    },
  };
  async function line() {
    while (queue.length && !t.paused && task === t) {
      const group = queue.shift(), mine = gen, target = $('target').value, todo = [];
      for (const c of group) if (await T.needsTranslation(c.source.join(' '), target)) todo.push(c);
      let out = null, err = null;
      try { if (todo.length) out = await Subs.translateGroup(todo, T.translate, target); } catch (e) { err = e; }
      if (mine !== gen || task !== t) continue;
      if (err && RETRY.test(err.message)) { queue.unshift(group); status(explain(err)); await pause(6000); continue; }
      for (const c of group) {
        const i = todo.indexOf(c);
        c.done = true; c.failed = !!err && i >= 0;
        if (c.edited) continue;
        c.out = i >= 0 && out ? out[i] : null; c.cell.className = ''; c.cell.textContent = c.out ?? (c.failed ? '' : c.source.join('\n'));
      }
      t.tell();
    }
  }
  controls(t); $('export').textContent = '导出字幕'; t.tell(); t.work();
}

// ---------- opening ----------
async function open(files, again) {
  if (!files.length) return;
  const name = files[0].name;
  if (!again) delete $('encoding').dataset.pick;
  task?.stop(); task = null; $('comic').replaceChildren(); $('subs').tBodies[0].replaceChildren();
  $('subs').hidden = $('export').hidden = $('pause').hidden = $('encoding').hidden = true;
  await T.set({ on: false });
  watch?.disconnect(); pages = []; pdf?.destroy?.(); pdf = null; book = null;
  $('pdf').replaceChildren(); $('book').replaceChildren(); $('book').hidden = $('lock').hidden = true;
  for (const b of ['toc', 'prev', 'next']) $(b).hidden = true;
  $('name').textContent = name; document.title = name || document.title; $('drop').hidden = true; status('打开中…');
  try {
    const pictures = files.filter((f) => PICTURE.test(f.name));
    const data = pictures.length ? null : await files[0].arrayBuffer(), head = data ? String.fromCharCode(...new Uint8Array(data.slice(0, 1024))) : '';
    if (pictures.length) {
      const path = files[0].path ?? ''; // a folder gives its name to the result
      const title = path.includes('/') ? path.split('/')[0] : pictures.length > 1 ? `${baseName(name)} 等 ${pictures.length} 张` : name;
      $('name').textContent = title;
      openComic(pictures.map((f) => ({ name: f.path ?? f.name, read: async () => new Uint8Array(await f.arrayBuffer()) })), path.includes('/') ? title + '.x' : name);
    } else if (head.includes('%PDF')) await openPdf(data);
    else if (head.startsWith('PK')) {
      const zip = await openZip(data);
      if (zip.entries.has('META-INF/container.xml')) await openBook(data);
      else openComic([...zip.entries.keys()].map((n) => ({ name: n, read: () => zip.read(n) })), name);
    } else if (/^(Rar!|7z\xbc\xaf)/.test(head)) throw new Error('RAR');
    else if (/\.(srt|vtt|ass|ssa)$/i.test(name)) openSubs(data, name);
    else throw new Error('BAD_FILE');
    if (!busy && !task) status('');
  } catch (e) { console.warn(e); $('drop').hidden = false; status(explain(e)); }
}
// The tab that shows the PDF reads it again itself and passes the bytes on; this page may not go online.
function fromTab(tabId) {
  status('正在读取 PDF…');
  const port = chrome.tabs.connect(tabId, { name: 'pdf', frameId: 0 }), parts = [];
  let done = false;
  port.onMessage.addListener(async (m) => {
    if (m.part) parts.push(Uint8Array.from(atob(m.part), (c) => c.charCodeAt(0)));
    if (m.error) { done = true; status(explain(new Error('NO_FETCH'))); }
    if (m.end) { done = true; port.disconnect(); open([new File(parts, m.name)]); }
  });
  port.onDisconnect.addListener(() => { if (!done) status(explain(new Error('NO_FETCH'))); });
}

await T.ready;
const s = await chrome.storage.local.get(LT.DEFAULTS);
$('target').replaceChildren(...Object.entries(LT.LANGS).map(([v, [label]]) => new Option(label, v)));
$('target').value = s.target; $('mode').value = s.mode;
for (const k of ['target', 'mode']) $(k).onchange = () => chrome.storage.local.set({ [k]: $(k).value });
// Also when changed elsewhere, e.g. in the popup.
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local' || !(c.target || c.mode || c.model || c.glossary)) return;
  for (const k of ['target', 'mode']) if (c[k]) $(k).value = c[k].newValue;
  layout(); only2();
});
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && task && (c.target || c.glossary || (c.model && !$('subs').hidden) || (c.imageModel && $('subs').hidden))) task.redo();
});
$('open').onclick = () => $('file').click();
$('file').onchange = () => { open([...$('file').files]); $('file').value = ''; };
$('toc').onchange = () => go(+$('toc').value);
$('prev').onclick = () => go(at - 1);
$('next').onclick = () => go(at + 1);
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('over'); });
addEventListener('dragleave', () => document.body.classList.remove('over'));
addEventListener('drop', async (e) => { e.preventDefault(); document.body.classList.remove('over'); open(await dropped(e.dataTransfer)); });
// Also looks inside folders.
async function dropped(dt) {
  const out = [], plain = [...dt.files];
  async function walk(entry, path) {
    if (entry.isFile) { const f = await new Promise((a, b) => entry.file(a, b)); if (path) f.path = path + f.name; out.push(f); return; }
    const reader = entry.createReader();
    for (;;) { const part = await new Promise((a, b) => reader.readEntries(a, b)); if (!part.length) break; for (const x of part) await walk(x, `${path}${entry.name}/`); }
  }
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  try { for (const x of entries) await walk(x, ''); } catch { return plain; }
  return out.length ? out : plain;
}
let resizing = 0;
addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(() => { if (innerWidth !== width) layout(); }, 300); });
const tab = +new URLSearchParams(location.hash.slice(1)).get('tab');
if (tab) { history.replaceState(null, '', location.pathname); fromTab(tab); }
