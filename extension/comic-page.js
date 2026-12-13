// Comics on a web page: lays translated text over the pictures. The page's own pictures are never changed.
(() => {
  if (globalThis.__ltComic) return;
  const AHEAD = 4; // pictures prepared beyond the visible ones
  const TOP = window === window.top;

  // ---------- talking to the worker ----------
  let port = null, nextId = 1;
  const waiting = new Map();
  function connect() {
    port = chrome.runtime.connect({ name: 'comic' });
    port.onMessage.addListener((m) => { const p = waiting.get(m.id); if (!p) return; waiting.delete(m.id); m.error ? p.reject(new Error(m.error)) : p.resolve(m); });
    port.onDisconnect.addListener(() => { port = null; for (const p of waiting.values()) p.reject(new Error('WORKER_STOPPED')); waiting.clear(); });
  }
  setInterval(() => { if (waiting.size) port?.postMessage({ ping: 1 }); }, 15000); // keeps the worker awake
  const toBase64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(new Error('BAD_IMAGE')); r.readAsDataURL(blob); });
  // Resolves to { patch: transparent PNG or null, items }.
  async function read(blob) {
    const image = await toBase64(blob);
    if (!port) connect();
    const id = nextId++;
    const r = await new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); port.postMessage({ id, image }); });
    return { items: r.items, patch: r.patch ? new Blob([Uint8Array.from(atob(r.patch), (c) => c.charCodeAt(0))], { type: 'image/png' }) : null };
  }
  const cancel = () => { for (const p of waiting.values()) p.reject(new Error('CANCELLED')); waiting.clear(); port?.disconnect(); port = null; };
  globalThis.__ltComic = { read, cancel };
  if (location.protocol === 'chrome-extension:') return; // our reader only needs the part above

  // ---------- getting the pixels ----------
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:absolute!important;top:0!important;left:0!important;width:0!important;height:0!important;z-index:2147483646!important;pointer-events:none!important';
  const ui = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('canvas{position:absolute;pointer-events:none}.tag{position:absolute;padding:2px 8px;border-radius:6px;background:#1b1f24cc;color:#fff;font:12px/1.6 system-ui,sans-serif;white-space:nowrap}.flash{position:fixed;inset:0;background:#fff;overflow:hidden}.flash img{position:absolute;left:0;max-width:none;max-height:none}');
  ui.adoptedStyleSheets = [sheet];
  const frames = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const blobOf = (cv) => new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('NO_PIXELS'))), 'image/png'));

  async function pixels(el) {
    const w = el.naturalWidth ?? el.width, h = el.naturalHeight ?? el.height;
    try { // same site: take them directly
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(el, 0, 0, w, h);
      return await blobOf(cv);
    } catch {}
    if (el.localName !== 'img') throw new Error('NO_PIXELS');
    try { // another server that allows this page to read it; no cookies are sent
      const r = await fetch(el.currentSrc, { cache: 'force-cache', credentials: 'omit' });
      if (r.ok) { const b = await r.blob(); if (b.size) return b; }
    } catch {}
    return photograph(el, w, h);
  }
  // Last way: show the picture alone for a moment and take it from the screen. The file itself stays unreadable to us.
  async function photograph(el, w, h) {
    if (!TOP) throw new Error('NO_PIXELS');
    while (document.hidden) await pause(500);
    const dpr = devicePixelRatio, room = innerWidth;
    const wide = Math.min(room, w / dpr, Math.max(900 / dpr, (innerHeight * w) / h)), tall = (wide * h) / w, parts = Math.ceil(tall / innerHeight);
    if (parts > 30) throw new Error('NO_PIXELS');
    const box = document.createElement('div'), img = document.createElement('img');
    box.className = 'flash'; img.referrerPolicy = el.referrerPolicy; img.src = el.currentSrc; img.style.width = `${wide}px`; img.style.height = `${tall}px`;
    await img.decode().catch(() => { throw new Error('NO_PIXELS'); });
    box.append(img);
    let cv = null, cx, k;
    try {
      for (let i = 0; i < parts; i++) {
        img.style.top = `${-i * innerHeight}px`; ui.append(box);
        let shot = null;
        for (let n = 0; !shot; n++) {
          await frames();
          const r = await chrome.runtime.sendMessage({ type: 'grab' });
          if (r?.value) shot = r.value;
          else if (n > 5) throw new Error(r?.error === 'HIDDEN' ? 'HIDDEN' : 'NO_PIXELS');
          else { box.remove(); await pause(600); ui.append(box); } // Chrome allows two a second
        }
        if (i < parts - 1) box.remove();
        const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(shot.split(',')[1]), (c) => c.charCodeAt(0))]));
        if (!cv) { k = bmp.width / innerWidth; cv = document.createElement('canvas'); cv.width = Math.round(wide * k); cv.height = Math.round(tall * k); cx = cv.getContext('2d'); }
        cx.drawImage(bmp, 0, 0, cv.width, bmp.height, 0, Math.round(i * innerHeight * k), cv.width, bmp.height);
      }
    } finally { box.remove(); }
    return blobOf(cv);
  }

  // ---------- pictures on the page ----------
  let on = false, busy = false, timer = 0, all = new Map(), lastError = ''; // element -> { key, state, canvas, tag }
  const keyOf = (el) => (el.localName === 'img' ? el.currentSrc : 'canvas') + `|${el.naturalWidth ?? el.width}x${el.naturalHeight ?? el.height}`;
  function wanted(el) {
    const w = el.naturalWidth ?? el.width, h = el.naturalHeight ?? el.height;
    if (w < 350 || h < 300 || (el.localName === 'img' && !el.complete)) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 280 && r.height >= 220 && w / h < 4 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  }
  function drop(s) { s.canvas?.remove(); s.tag?.remove(); s.state = 'gone'; }
  function scan() {
    for (const [el, s] of all) if (!el.isConnected || keyOf(el) !== s.key) { drop(s); all.delete(el); }
    for (const el of document.querySelectorAll('img,canvas')) if (!all.has(el) && wanted(el)) all.set(el, { el, key: keyOf(el), state: 'new' });
  }
  // The part of the element its picture really covers, and what its scrolling parents leave of it.
  function spot(el) {
    const r = el.getBoundingClientRect(), c = getComputedStyle(el), n = (p) => parseFloat(c[p]) || 0;
    const fx = r.width / (el.offsetWidth || r.width), fy = r.height / (el.offsetHeight || r.height);
    let x = r.left + (n('borderLeftWidth') + n('paddingLeft')) * fx, y = r.top + (n('borderTopWidth') + n('paddingTop')) * fy;
    let w = r.width - (n('borderLeftWidth') + n('borderRightWidth') + n('paddingLeft') + n('paddingRight')) * fx, h = r.height - (n('borderTopWidth') + n('borderBottomWidth') + n('paddingTop') + n('paddingBottom')) * fy;
    const iw = el.naturalWidth ?? el.width, ih = el.naturalHeight ?? el.height;
    if (/contain|cover|scale-down/.test(c.objectFit)) {
      const k = (c.objectFit === 'cover' ? Math.max : Math.min)(w / iw, h / ih, ...(c.objectFit === 'scale-down' ? [1] : []));
      x += (w - iw * k) / 2; y += (h - ih * k) / 2; w = iw * k; h = ih * k;
    }
    const cut = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      if (getComputedStyle(p).overflow === 'visible') continue;
      const q = p.getBoundingClientRect(); cut.l = Math.max(cut.l, q.left); cut.t = Math.max(cut.t, q.top); cut.r = Math.min(cut.r, q.right); cut.b = Math.min(cut.b, q.bottom);
    }
    return { x, y, w, h, clip: `inset(${[cut.t - y, x + w - cut.r, y + h - cut.b, cut.l - x].map((v) => `${Math.max(0, v)}px`).join(' ')})`, shown: cut.r > cut.l && cut.b > cut.t && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) };
  }
  function settle() {
    const o = host.getBoundingClientRect();
    for (const s of all.values()) {
      if (!s.canvas && !s.tag) continue;
      const p = spot(s.el);
      for (const e of [s.canvas, s.tag]) if (e) { e.style.display = p.shown ? '' : 'none'; e.style.left = `${p.x - o.left}px`; e.style.top = `${p.y - o.top}px`; }
      if (s.canvas) Object.assign(s.canvas.style, { width: `${p.w}px`, height: `${p.h}px`, clipPath: p.clip });
    }
  }
  function label(s, text) {
    if (!text) { s.tag?.remove(); s.tag = null; return; }
    if (!s.tag) { s.tag = document.createElement('div'); s.tag.className = 'tag'; ui.append(s.tag); }
    s.tag.textContent = text; settle();
  }
  // First what is on screen, then what comes next when reading on.
  function next() {
    const fresh = [], ready = [];
    for (const s of all.values()) {
      const r = s.el.getBoundingClientRect(), off = r.bottom < 0 ? null : Math.max(0, r.top - innerHeight);
      if (off === null) continue;
      if (s.state === 'new') fresh.push([off, r.top, s]); else if (off > 0) ready.push(s);
    }
    fresh.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return fresh[0] && (fresh[0][0] === 0 || ready.length < AHEAD) ? fresh[0][2] : null;
  }
  async function work() {
    if (busy) return;
    busy = true;
    try {
      for (let s = on && next(); s; s = on && next()) {
        s.state = 'busy'; label(s, '翻译中…');
        try {
          const r = await read(await pixels(s.el)), patch = r.patch && (await createImageBitmap(r.patch));
          if (s.state !== 'busy') continue;
          s.state = 'done'; lastError = ''; label(s, '');
          if (!patch) continue;
          s.canvas = document.createElement('canvas'); s.canvas.width = patch.width; s.canvas.height = patch.height;
          s.canvas.getContext('2d').drawImage(patch, 0, 0); patch.close(); ui.append(s.canvas); settle();
        } catch (e) {
          if (s.state !== 'busy') continue;
          if (e.message === 'CANCELLED' && !on) return;
          lastError = e.message; label(s, LT.explain(e.message));
          if (/OFFLINE|WORKER_STOPPED|HIDDEN|CANCELLED/.test(e.message)) { s.state = 'new'; await pause(6000); } else { s.state = 'failed'; setTimeout(() => label(s, ''), 8000); }
        }
      }
    } finally { busy = false; }
  }
  function tick() { if (!on) return; if (!host.isConnected) document.documentElement.append(host); scan(); settle(); work(); }
  function set(want) {
    if (want === on || (!TOP && (innerWidth < 300 || innerHeight < 200))) return;
    on = want;
    if (on) { document.documentElement.append(host); timer = setInterval(tick, 400); tick(); }
    else { clearInterval(timer); cancel(); all.forEach(drop); all.clear(); lastError = ''; host.remove(); }
  }
  addEventListener('scroll', () => on && settle(), { capture: true, passive: true });
  addEventListener('resize', () => on && settle());
  const status = () => { const l = [...all.values()]; return { on, total: l.length, done: l.filter((s) => s.state === 'done').length, error: lastError }; };
  chrome.runtime.onMessage.addListener((m, _s, reply) => {
    if (m.type === 'comic') set(!!m.on);
    else if (m.type === 'settings') {
      const look = JSON.stringify([m.settings.target, m.settings.paused]);
      if (on && set.look && look !== set.look) { set(false); set(true); }
      set.look = look; return;
    } else if (m.type !== 'comicStatus') return;
    reply(status());
  });
  chrome.runtime.sendMessage({ type: 'init' }).then((r) => { set.look = JSON.stringify([r.value.settings.target, r.value.settings.paused]); }, () => {});
})();
