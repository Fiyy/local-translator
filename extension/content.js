(() => {
  if (globalThis.__localTranslator) return;
  globalThis.__localTranslator = true;

  const CLS = 'lt-translation';
  // Subtitles drawn by these sites. Selector: one caption line.
  const CAPTIONS = [
    [/(^|\.)youtube(-nocookie)?\.com$/, '.ytp-caption-window-container .caption-visual-line'],
    [/(^|\.)netflix\.com$/, '.player-timedtext-text-container'],
    [/(^|\.)udemy\.com$/, '[data-purpose="captions-cue-text"]'],
    [/(^|\.)(primevideo\.com|amazon\.[a-z.]+)$/, '.atvwebplayersdk-captions-text'],
  ];
  const SKIP = 'script,style,noscript,template,pre,textarea,input,select,option,svg,math,canvas,video,audio,iframe,object,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],[translate="no"],.notranslate,.ytp-caption-window-container,.player-timedtext,.' + CLS;
  const FRAME = 'nav,footer,[role="navigation"],[role="contentinfo"],button,[role="button"]'; // left out unless the whole page is wanted
  const INLINE = new Set(['inline', 'contents', 'ruby']);
  // Pages often make a styled word a little box (e.g. italics set to inline-block); with only words inside, it is still part of the sentence.
  const WORD_BOX = new Set(['inline-block', 'inline-flex', 'inline-grid']);
  const CHUNK = 1200;
  const AHEAD = 3, BEHIND = 0.5; // screens translated in advance, below and above; pixels, as percentages would count the whole page
  const ACTIVE = 3; // paragraphs handed over at a time; the rest can still change places
  const TOP = window === window.top;
  // content.css does not reach into shadow roots, so they get a short version.
  const SHADOW_CSS = `.${CLS}{display:block;margin:.25em 0 .4em;white-space:pre-wrap}.${CLS}[data-lt=line]{padding-left:.6em;border-left:2px solid #4a90d9}.${CLS}[data-lt=dashed]{text-decoration:underline dashed #4a90d9 1px}.${CLS}[data-lt=marker]{background:rgba(255,214,64,.28)}.${CLS}[data-lt=blur]{filter:blur(5px)}.${CLS}[data-lt=blur]:hover{filter:none}.${CLS}.lt-short{display:inline;margin:0 0 0 .4em;padding:0;border:0;opacity:.75}.${CLS}.lt-only{display:inline;margin:0;padding:0;border:0}`;

  let S = null, blocked = false;
  let on = false, whole = false, toEnd = false, lastError = '';
  let total = 0, done = 0;
  let port, ping, nextId = 1;
  const pending = new Map(); // request id -> {msg, resolve, reject, tries}
  let cache = new Map();     // target + text -> promise of translation
  let units = new Map();     // first node of a text run -> unit
  let waiting = new Map();   // element -> units waiting to scroll into view
  const saved = new Map();   // text node -> original text, while only the translation is shown
  const roots = new Map();   // shadow root -> style sheet we added
  let io, mo, timer, dirty = new Set();

  const tell = async (msg) => { const r = await chrome.runtime.sendMessage(msg); if (r?.error) throw new Error(r.error); return r?.value; };

  // ---------- talking to the worker ----------
  function connect() {
    port = chrome.runtime.connect({ name: 'translate' });
    port.onMessage.addListener((m) => {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error)) : p.resolve(m.out);
    });
    port.onDisconnect.addListener(() => {
      port = null;
      // The worker was restarted by Chrome: resend what was not answered.
      for (const [id, p] of pending) if (++p.tries > 3) { pending.delete(id); p.reject(new Error('WORKER_STOPPED')); }
      if (!pending.size) return;
      try { connect(); for (const p of pending.values()) port.postMessage(p.msg); }
      catch { for (const p of pending.values()) p.reject(new Error('WORKER_STOPPED')); pending.clear(); }
    });
    ping ??= setInterval(() => { if (pending.size) port?.postMessage({ ping: 1 }); }, 15000);
  }
  function request(text, o) {
    return new Promise((resolve, reject) => {
      if (!port) connect();
      const msg = { id: nextId++, text, ...o };
      pending.set(msg.id, { msg, resolve, reject, tries: 0 });
      port.postMessage(msg);
    });
  }
  function split(text) {
    if (text.length <= CHUNK) return [text];
    const out = [];
    let cur = '';
    for (const s of text.match(/[^.!?。！？]+[.!?。！？]*\s*/g) ?? [text]) {
      for (let i = 0; i < s.length; i += CHUNK) {
        const part = s.slice(i, i + CHUNK);
        if (cur && cur.length + part.length > CHUNK) { out.push(cur); cur = ''; }
        cur += part;
      }
    }
    if (cur) out.push(cur);
    return out;
  }
  function translate(text, { target = S.target, urgent = false, tagged = false, lines = false } = {}) {
    const key = `${target}|${tagged}|${lines}|${text}`;
    if (!cache.has(key)) {
      const p = Promise.all((lines ? [text] : split(text)).map((t) => request(t, { target, urgent, tagged, lines }))).then((r) => r.join(/中文|Japanese/.test(target) ? '' : ' '));
      const mine = cache;
      mine.set(key, p);
      p.catch(() => mine.delete(key));
    }
    return cache.get(key);
  }
  // Keeps line breaks, which the model would otherwise merge.
  const translateLines = async (text, o) => (await Promise.all(text.split('\n').map((l) => (/\p{L}/u.test(l) ? translate(l.trim(), o) : l.trim())))).join('\n');

  async function needsTranslation(text, target = S.target) {
    if (text.length < 2 || !/\p{L}/u.test(text) || /^\S+(:\/\/|@)\S+$/.test(text)) return false;
    const letters = text.match(/\p{L}/gu).length;
    const han = (text.match(/\p{Script=Han}/gu) ?? []).length;
    const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
    if (target === '中文') return kana || han / letters < 0.5;
    if (han / letters > 0.5 && target !== 'Japanese') return true;
    if (text.length < 20) return true;
    const { isReliable, languages } = await chrome.i18n.detectLanguage(text);
    return !(isReliable && languages[0]?.language === LT.LANGS[target]?.[1]);
  }

  // ---------- finding text ----------
  const own = (n) => (saved.has(n) && n.data === '' ? saved.get(n) : n.data);
  const skipped = (el) => el.matches(SKIP) || (!whole && on && el.matches(FRAME));
  const shadowOf = (el) => (el.localName.includes('-') || el.shadowRoot ? chrome.dom?.openOrClosedShadowRoot?.(el) ?? el.shadowRoot : null);
  // Such an element draws something else than its own text, e.g. <relative-time> shows "8h ago" for a date.
  const opaque = (el) => { const root = shadowOf(el); return !!root && !root.querySelector('slot'); };
  const textOf = (n) => (n.nodeType === 3 ? own(n) : n.nodeType !== 1 || n.matches(SKIP) || opaque(n) ? '' : [...n.childNodes].map(textOf).join(''));
  function textNodes(n, out = []) {
    if (n.nodeType === 3) out.push(n);
    else if (n.nodeType === 1 && !n.matches(SKIP) && !opaque(n)) n.childNodes.forEach((c) => textNodes(c, out));
    return out;
  }
  function isInline(el) {
    const d = getComputedStyle(el).display;
    if (!(INLINE.has(d) || WORD_BOX.has(d)) || ![...el.children].every((c) => c.matches(SKIP) || isInline(c))) return false;
    const root = shadowOf(el); // e.g. <relative-time> inside a sentence counts as a word
    return !root || (!!el.textContent.trim() && [...root.children].every((c) => c.matches(SKIP) || isInline(c)));
  }
  // Calls add(el, run) for each run of text directly inside el; deep also enters child blocks.
  function runs(el, add, deep) {
    let run = [];
    const flush = () => {
      const parts = run.filter((n) => textOf(n).trim());
      // Links in a menu sit side by side with nothing between them: translate each on its own.
      if (parts.length > 1 && !/^(P|BLOCKQUOTE|FIGCAPTION)$/.test(el.tagName) && parts.every((n) => n.nodeType === 1 && n.localName === 'a')) parts.forEach((n) => add(el, [n]));
      else if (parts.length) add(el, run);
      run = [];
    };
    for (const c of el.childNodes) {
      if (c.nodeType === 3) run.push(c);
      else if (c.nodeType !== 1 || c.classList.contains(CLS)) continue;
      else if (skipped(c)) { if (!INLINE.has(getComputedStyle(c).display)) flush(); }
      else if (isInline(c)) run.push(c);
      else { flush(); if (deep) runs(c, add, deep); }
    }
    flush();
    const root = deep && el.nodeType === 1 && shadowOf(el);
    if (root) { openRoot(root); runs(root, add, deep); }
  }
  function openRoot(root) {
    if (roots.has(root)) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(SHADOW_CSS);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    roots.set(root, sheet);
    if (on) mo.observe(root, { childList: true, subtree: true, characterData: true });
  }
  function closestAcross(el, sel) {
    for (let e = el; e; e = e.getRootNode().host) { const hit = e.closest?.(sel); if (hit) return hit; }
    return null;
  }
  function walk(el) {
    const from = el.nodeType === 11 ? el.host : el;
    if (closestAcross(from, SKIP) || (!whole && closestAcross(from, FRAME))) return;
    runs(el, addUnit, true);
  }
  function makeUnit(el, run) {
    let box = el.nodeType === 11 ? el.host : el;
    while (box.parentElement && getComputedStyle(box).display === 'contents') box = box.parentElement; // has no area of its own
    return { el: box, run: [...run], text: run.map(textOf).join('').replace(/\s+/g, ' ').trim() };
  }
  function addUnit(el, run) {
    const unit = makeUnit(el, run);
    if (!unit.text) return;
    const old = units.get(run[0]);
    if (old?.text === unit.text) return;
    if (old) remove(old);
    units.set(run[0], unit);
    if (toEnd) { near.add(unit); return void pump(); }
    if (!waiting.has(unit.el)) waiting.set(unit.el, []);
    waiting.get(unit.el).push(unit);
    io.unobserve(unit.el); io.observe(unit.el); // reports again even if it was already being watched
  }

  // ---------- what comes next ----------
  const near = new Set(); // paragraphs close enough to the screen
  let active = 0;
  // First what is on screen, from top to bottom, then what is below, then what is above.
  function nearest() {
    let best = null, least = Infinity;
    for (const u of near) {
      if (u.gone || !u.el.isConnected) { near.delete(u); continue; }
      const r = u.el.getBoundingClientRect();
      const cost = r.bottom <= 0 ? 2e6 - r.bottom : r.top < innerHeight ? Math.max(0, r.top) : 1e6 + r.top;
      if (cost < least) { least = cost; best = u; }
    }
    return best;
  }
  function pump() {
    while (on && active < ACTIVE) {
      const u = nearest();
      if (!u) return;
      near.delete(u);
      const list = waiting.get(u.el)?.filter((x) => x !== u && !x.gone) ?? [];
      if (list.length) waiting.set(u.el, list); else { waiting.delete(u.el); io.unobserve(u.el); }
      active++;
      show(u).finally(() => { active--; pump(); });
    }
  }

  // ---------- showing translations ----------
  function remove(unit) {
    unit.gone = true;
    unit.span?.remove();
    for (const n of unit.run.flatMap((r) => textNodes(r))) {
      if (saved.has(n) && n.data === '') n.data = saved.get(n);
      saved.delete(n);
    }
  }
  // Links become <s1>..</s1> for the model, and turn back into links afterwards.
  function withMarks(unit) {
    const links = [];
    const mark = (n) => {
      if (n.nodeType === 3) return own(n);
      if (n.nodeType !== 1 || n.matches(SKIP) || opaque(n)) return '';
      const inner = [...n.childNodes].map(mark).join('');
      if (n.localName !== 'a' || !n.href || !inner.trim()) return inner;
      links.push(n);
      return `<s${links.length}>${inner.trim()}</s${links.length}>${/\s$/.test(inner) ? ' ' : ''}`;
    };
    return { text: unit.run.map(mark).join('').replace(/\s+/g, ' ').trim(), links };
  }
  // Returns null when the model did not keep every marker exactly once.
  function linked(out, links) {
    const frag = document.createDocumentFragment();
    const seen = new Set();
    let at = 0;
    for (const m of out.matchAll(/<s(\d+)>(.*?)<\/s\1>/gs)) {
      const a = links[m[1] - 1];
      if (!a || seen.has(a)) return null;
      seen.add(a);
      frag.append(out.slice(at, m.index));
      const copy = document.createElement('a');
      copy.href = a.href; copy.className = a.className; copy.textContent = m[2];
      copy.addEventListener('click', (e) => { // let the page's own link do the work, unless a new tab is wanted
        if (e.ctrlKey || e.metaKey || e.shiftKey || !a.isConnected) return;
        e.preventDefault(); e.stopPropagation(); a.click();
      });
      frag.append(copy);
      at = m.index + m[0].length;
    }
    frag.append(out.slice(at));
    return seen.size === links.length && !/<\/?(s\d*|span|target|source)\b/i.test(frag.textContent) ? frag : null;
  }
  async function render(unit, urgent, live) {
    const only = S.mode === 'only';
    const parts = unit.run.filter((n) => textOf(n).trim());
    if (!parts.length) return;
    const single = parts.length === 1 && parts[0].nodeType === 1;
    let content = null, replace = only;
    if (only && !single && unit.text.length < CHUNK && !/<\/?s\d/.test(unit.text)) {
      const { text, links } = withMarks(unit);
      if (links.length) {
        content = linked(await translate(text, { tagged: true, urgent }).catch(() => ''), links);
        replace = !!content; // links would be lost: keep the original next to the translation
      }
    }
    content ??= await translate(unit.text, { urgent });
    const nodes = unit.run.flatMap((r) => textNodes(r)).filter((n) => own(n).trim());
    const last = nodes.at(-1);
    if (!live() || unit.gone || !last?.isConnected) return;
    if (content === unit.text) return;
    const span = document.createElement('span');
    span.className = CLS;
    if (replace) span.classList.add('lt-only');
    else if (unit.text.length < 25 && !/^(P|H[1-6])$/.test(unit.el.tagName)) span.classList.add('lt-short');
    span.dataset.lt = S.style;
    if (S.target === 'Arabic') span.dir = 'rtl';
    // Look like the text it belongs to, which may be a link coloured differently from its surroundings.
    const longest = nodes.reduce((x, y) => (own(y).length > own(x).length ? y : x));
    const color = getComputedStyle(longest.parentElement ?? unit.el).color;
    if (typeof content === 'string' && color !== getComputedStyle(unit.el).color) span.style.color = color;
    span.append(content); // text, or a fragment of text and links: model output can never become HTML
    if (replace) {
      // Only the text is emptied. The page keeps its own elements, so its scripts go on working.
      (single ? last : parts.at(-1)).after(span);
      for (const n of nodes) { saved.set(n, n.data || saved.get(n)); n.data = ''; }
    } else parts.at(-1).after(span);
    unit.span = span;
  }
  async function show(unit) {
    const session = units;
    const live = () => on && session === units;
    if (!(await needsTranslation(unit.text)) || !live()) return;
    total++;
    try { await render(unit, false, live); if (live()) { done++; lastError = ''; } }
    catch (e) {
      if (!live()) return;
      lastError = e.message;
      // Ollama updates and restarts itself now and then: try again instead of leaving gaps.
      if (/OFFLINE|WORKER_STOPPED/.test(e.message)) setTimeout(() => { if (live() && !unit.gone) { total--; show(unit); } }, 6000);
    }
    paintBall();
  }

  // ---------- whole page on / off ----------
  function start() {
    on = true; total = done = 0; lastError = '';
    clearHover();
    units = new Map(); waiting = new Map();
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        // Scrolled far away before its turn came: it waits until it is close again.
        for (const u of waiting.get(e.target) ?? []) e.isIntersecting ? near.add(u) : near.delete(u);
      }
      pump();
    }, { scrollMargin: `${Math.round(innerHeight * BEHIND)}px 0px ${Math.round(innerHeight * AHEAD)}px 0px` });
    mo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') { if (!(saved.has(r.target) && r.target.data === '') && r.target.parentNode) dirty.add(r.target.parentNode); }
        else if ([...r.addedNodes].some((n) => !n.classList?.contains(CLS))) dirty.add(r.target);
      }
      if (!dirty.size) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const d = dirty; dirty = new Set();
        for (let el of d) {
          while (el?.nodeType === 1 && el !== document.body && isInline(el)) el = el.parentNode; // a changed word: redo its paragraph
          if (el?.isConnected) walk(el);
        }
      }, 400);
    });
    walk(document.body);
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    paintBall();
  }
  function stop() {
    on = false; toEnd = false;
    io.disconnect(); mo.disconnect(); clearTimeout(timer); dirty.clear(); near.clear();
    for (const p of pending.values()) p.reject(new Error('CANCELLED'));
    pending.clear();
    port?.disconnect(); port = null; // also cancels queued work
    for (const u of units.values()) remove(u);
    for (const [n, text] of saved) if (n.data === '') n.data = text;
    saved.clear(); units = new Map(); waiting = new Map();
    for (const [root, sheet] of roots) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((x) => x !== sheet);
    roots.clear();
    paintBall();
  }
  function set(m) {
    if (!TOP && (innerWidth < 120 || innerHeight < 50)) return; // tracking and ad frames
    const wantWhole = m.whole ?? (on ? whole : S.scope === 'whole');
    if (m.on && on && wantWhole !== whole) stop();
    if (m.on && !on) { whole = wantWhole; start(); } else if (!m.on && on) stop();
    if (m.toEnd && on && !toEnd) { toEnd = true; const all = [...waiting.values()].flat(); waiting.clear(); io.disconnect(); all.forEach((u) => near.add(u)); pump(); }
  }

  // ---------- our own controls, in a closed shadow root that the page cannot read ----------
  const UI_CSS = `
    :host{all:initial} *{box-sizing:border-box;font:14px/1.6 system-ui,sans-serif}
    [hidden]{display:none!important}
    .ball{position:fixed;right:0;z-index:3;display:flex;align-items:center;gap:4px;opacity:.55;transition:opacity .15s}
    .ball:hover,.ball:focus-within{opacity:1}
    button{border:0;cursor:pointer;color:#fff;background:#1f6fc4} button:focus-visible{outline:2px solid #8ec1f5;outline-offset:1px}
    .main{width:38px;height:34px;border-radius:17px 0 0 17px;font-weight:600;touch-action:none}
    .main.on{background:#1c8a4c}.main.err{background:#b3392f}
    .more{display:none;gap:4px}.ball:hover .more,.ball:focus-within .more{display:flex}
    .more button{height:26px;padding:0 8px;border-radius:13px;font-size:12px;background:#44515f;white-space:nowrap}
    .pick{position:fixed;z-index:4;width:30px;height:30px;border-radius:8px;font-weight:600;box-shadow:0 2px 8px #0004}
    .panel{position:fixed;z-index:5;width:min(420px,calc(100vw - 16px));max-height:min(60vh,480px);display:flex;flex-direction:column;border-radius:10px;background:#fff;color:#1b1f24;box-shadow:0 6px 28px #0005;border:1px solid #0002}
    .head{display:flex;align-items:center;gap:6px;padding:8px 8px 8px 14px;color:#57606a;font-size:12px}.head span{flex:1}
    .head button{background:none;color:inherit;padding:2px 8px;border-radius:6px;font-size:12px}.head button:hover{background:#8882}
    .body{padding:0 14px 14px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
    .toast{position:fixed;z-index:6;padding:4px 12px;border-radius:8px;background:#1b1f24;color:#fff;font-size:13px;max-width:360px}
    .sub{position:fixed;z-index:2;text-align:center;pointer-events:none;transform:translateY(-100%)}
    .sub span{display:inline;padding:2px 8px;background:#000c;color:#fff;font-size:var(--s);line-height:1.5;box-decoration-break:clone;-webkit-box-decoration-break:clone;border-radius:3px}
    @media (prefers-color-scheme:dark){.panel{background:#22272e;color:#e6edf3;border-color:#fff2}.head{color:#9da7b3}}`;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;top:0!important;left:0!important;width:0!important;height:0!important;z-index:2147483647!important';
  const ui = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet(); sheet.replaceSync(UI_CSS); ui.adoptedStyleSheets = [sheet];
  const el = (tag, cls, text = '', parent = ui) => { const e = document.createElement(tag); e.className = cls; e.textContent = text; if (tag === 'button') e.type = 'button'; parent.append(e); return e; };
  const onClick = (b, fn) => b.addEventListener('click', (e) => { if (e.isTrusted) fn(e); }); // real clicks only, never ones faked by the page

  const ball = el('div', 'ball'), more = el('div', 'more', '', ball), main = el('button', 'main', '译', ball);
  const bMode = el('button', '', '', more), bComic = el('button', '', '漫画', more), bSide = el('button', '', '侧边栏', more), bHide = el('button', '', '隐藏', more);
  bComic.title = '翻译此页的漫画图片 / 恢复原图';
  bHide.title = '在这个页面隐藏，刷新后恢复。可在设置里彻底关闭。';
  const pick = el('button', 'pick', '译'), panel = el('div', 'panel');
  const head = el('div', 'head', '', panel), title = el('span', '', '', head);
  const copy = el('button', '', '复制', head), shut = el('button', '', '关闭', head);
  const body = el('div', 'body', '', panel), toast = el('div', 'toast'), sub = el('div', 'sub'), subText = el('span', '', '', sub);
  toast.setAttribute('role', 'status');
  ball.hidden = pick.hidden = panel.hidden = toast.hidden = sub.hidden = true;
  let ballOff = false;

  function paintBall() {
    ball.hidden = !TOP || !S?.ball || blocked || ballOff;
    if (ball.hidden) return;
    ball.style.top = `${S.ballY}vh`;
    main.className = 'main' + (on && lastError ? ' err' : on ? ' on' : '');
    main.title = on && lastError ? LT.explain(lastError) : on ? '恢复原文' : '翻译此页';
    bMode.textContent = S.mode === 'dual' ? '仅译文' : '双语';
  }
  let drag = null;
  main.addEventListener('pointerdown', (e) => { if (e.isTrusted) { drag = { y: e.clientY, moved: false }; main.setPointerCapture(e.pointerId); } });
  main.addEventListener('pointermove', (e) => {
    if (!drag || (!drag.moved && Math.abs(e.clientY - drag.y) < 5)) return;
    drag.moved = true;
    S.ballY = Math.round(Math.min(94, Math.max(2, ((e.clientY - 17) / innerHeight) * 100)));
    ball.style.top = `${S.ballY}vh`;
  });
  onClick(main, () => { const moved = drag?.moved; drag = null; tell(moved ? { type: 'ballY', y: S.ballY } : { type: 'toggle' }).catch(() => {}); });
  onClick(bMode, () => tell({ type: 'mode' }).catch(() => {}));
  onClick(bComic, () => tell({ type: 'comicToggle' }).catch(() => {}));
  onClick(bSide, () => tell({ type: 'side' }).catch(() => {}));
  onClick(bHide, () => { ballOff = true; paintBall(); });

  // ---------- selected text ----------
  let panelId = 0;
  function openPanel(t, text, rect) {
    title.textContent = t; body.textContent = text; panel.hidden = false; pick.hidden = true;
    const w = Math.min(420, innerWidth - 16);
    const r = rect ?? { left: (innerWidth - w) / 2, bottom: innerHeight * 0.2, top: innerHeight * 0.2 };
    panel.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    const below = Math.max(8, r.bottom + 8), fits = below + 180 < innerHeight;
    panel.style.top = fits ? `${below}px` : 'auto';
    panel.style.bottom = fits ? 'auto' : `${Math.min(innerHeight - 200, Math.max(8, innerHeight - r.top + 8))}px`;
    return ++panelId;
  }
  async function lookup(text, rect) {
    text = text.trim();
    const target = (await needsTranslation(text.replace(/\s+/g, ' '))) ? S.target : S.inputTarget;
    const id = openPanel('翻译中…', '', rect);
    let out, ok = true;
    try { out = await translateLines(text, { target, urgent: true }); } catch (e) { ok = false; out = LT.explain(e.message); }
    if (id !== panelId || panel.hidden) return;
    title.textContent = ok ? `译成${LT.LANGS[target]?.[0] ?? target}` : '没有译出来'; body.textContent = out;
  }
  function selected() {
    const sel = getSelection();
    const text = sel?.toString().trim() ?? '';
    if (!text || !/\p{L}/u.test(text) || text.length > 4000 || !sel.rangeCount) return null;
    const rects = sel.getRangeAt(0).getClientRects();
    return { text, rect: rects[rects.length - 1] ?? null };
  }
  onClick(pick, () => { const s = selected(); if (s) lookup(s.text, s.rect); });
  onClick(shut, () => { panel.hidden = true; });
  onClick(copy, async () => { await navigator.clipboard.writeText(body.textContent).catch(() => {}); copy.textContent = '已复制'; setTimeout(() => { copy.textContent = '复制'; }, 1200); });
  document.addEventListener('mouseup', (e) => {
    if (!e.isTrusted || e.button !== 0 || !S?.selection || blocked || e.composedPath().includes(host)) return;
    setTimeout(() => {
      const s = selected();
      pick.hidden = !s?.rect;
      if (!s?.rect) return;
      pick.style.left = `${Math.min(innerWidth - 38, s.rect.right + 4)}px`;
      pick.style.top = `${Math.min(innerHeight - 38, s.rect.bottom + 4)}px`;
    });
  }, true);
  document.addEventListener('mousedown', (e) => { if (!e.composedPath().includes(host)) pick.hidden = panel.hidden = true; }, true);
  addEventListener('scroll', () => { pick.hidden = true; }, { capture: true, passive: true });

  // ---------- hold a key and point at a paragraph ----------
  const hovered = new Map(); // element -> its units
  let mouse = null, held = false, holdTimer = 0, lastHover = null;
  function clearHover() { for (const us of hovered.values()) us.forEach(remove); hovered.clear(); }
  function pointed() {
    let e = document.elementFromPoint(mouse.x, mouse.y);
    for (let r = e && shadowOf(e); r; r = e && shadowOf(e)) { const inner = r.elementFromPoint(mouse.x, mouse.y); if (!inner || inner === e) break; e = inner; }
    while (e && e !== document.body && isInline(e)) e = e.parentElement ?? e.getRootNode().host;
    return e;
  }
  function hoverTranslate(first) {
    if (!mouse || on) return;
    const e = pointed();
    if (!e || e === host || closestAcross(e, SKIP) || (!first && e === lastHover)) return;
    lastHover = e;
    if (hovered.has(e)) { if (first) { hovered.get(e).forEach(remove); hovered.delete(e); } return; }
    const list = [];
    runs(e, (x, run) => list.push(makeUnit(x, run)), false);
    if (!list.length || list.reduce((n, u) => n + u.text.length, 0) > 8000) return;
    hovered.set(e, list);
    const root = e.getRootNode(); if (root !== document) openRoot(root);
    for (const u of list) {
      needsTranslation(u.text).then((y) => y && !on && render(u, true, () => !on))
        .catch((err) => { hovered.delete(e); if (err.message !== 'CANCELLED') say(LT.explain(err.message), { left: mouse.x, bottom: mouse.y }); });
    }
  }
  document.addEventListener('mousemove', (e) => { if (e.isTrusted) { mouse = { x: e.clientX, y: e.clientY }; if (held) hoverTranslate(false); } }, { capture: true, passive: true });
  const release = () => { clearTimeout(holdTimer); held = false; };
  document.addEventListener('mousedown', release, true);
  addEventListener('blur', release);
  document.addEventListener('keyup', (e) => { if (e.key === S?.hoverKey) release(); }, true);

  // ---------- text boxes: only when the user asks, never passwords ----------
  function say(text, rect, ms = 3500) {
    toast.textContent = text; toast.hidden = false;
    toast.style.left = `${Math.max(8, Math.min(rect?.left ?? 20, innerWidth - 370))}px`;
    toast.style.top = `${Math.max(8, Math.min((rect?.bottom ?? 20) + 6, innerHeight - 40))}px`;
    clearTimeout(say.t); if (ms) say.t = setTimeout(() => { toast.hidden = true; }, ms);
  }
  function editable(e) {
    if (!e || e.nodeType !== 1) return null;
    if (e.localName === 'textarea' || (e.localName === 'input' && /^(text|search)$/.test(e.type))) return e.readOnly || e.disabled ? null : e;
    if (!e.isContentEditable) return null;
    while (e.parentElement?.isContentEditable) e = e.parentElement;
    return e;
  }
  const boxText = (b) => (b.value ?? b.innerText).replace(/ /g, ' ');
  function focused() { let a = document.activeElement; while (a && shadowOf(a)?.activeElement) a = shadowOf(a).activeElement; return a; }
  async function translateBox(b) {
    const before = boxText(b), text = before.trim(), rect = b.getBoundingClientRect();
    if (!/\p{L}/u.test(text)) return;
    if (text.length > 4000) return say(LT.ERRORS.BAD_INPUT, rect);
    say('翻译中…', rect, 0);
    try {
      // Already in the language used for writing: turn it into the reading language instead.
      const target = (await needsTranslation(text, S.inputTarget)) ? S.inputTarget : S.target;
      const out = await translateLines(text, { target, urgent: true });
      if (!b.isConnected || boxText(b) !== before) return say('内容改动过，没有替换。', rect);
      b.focus();
      if (b.select) b.select(); else getSelection().selectAllChildren(b);
      document.execCommand('insertText', false, out); // like typing: the page notices, and Ctrl+Z works
      toast.hidden = true;
    } catch (e) { say(LT.explain(e.message), rect); }
  }
  let spaces = 0, spaceAt = 0;
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || !S) return;
    if (e.key === 'Escape') pick.hidden = panel.hidden = true;
    if (e.key === S.hoverKey && S.hover && !blocked) {
      // The short wait keeps Ctrl+C and similar from triggering it.
      if (!e.repeat) { release(); holdTimer = setTimeout(() => { held = true; hoverTranslate(true); }, 250); }
    } else release();
    if (e.key !== ' ' || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.repeat) { spaces = 0; return; }
    if (!S.input || blocked) return;
    spaces = e.timeStamp - spaceAt < 400 ? spaces + 1 : 1; spaceAt = e.timeStamp;
    if (spaces < 3) return;
    spaces = 0;
    const b = editable(e.composedPath()[0]);
    if (b && boxText(b).trim()) { e.preventDefault(); translateBox(b); }
  }, true);

  // ---------- video subtitles ----------
  const captionSel = CAPTIONS.find(([h]) => h.test(location.hostname))?.[1];
  let subNow = '', subBusy = false;
  function captionNow() {
    const video = [...document.querySelectorAll('video')].filter((v) => v.clientWidth > 200).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    if (!video) return null;
    const r = video.getBoundingClientRect();
    const clean = (s) => s.replace(/\s+/g, ' ').trim();
    if (captionSel) {
      const lines = [...document.querySelectorAll(captionSel)].filter((l) => l.textContent.trim());
      return { text: clean(lines.map((l) => l.textContent).join(' ')), r, bottom: Math.min(...lines.map((l) => l.getBoundingClientRect().top)) - 6 };
    }
    const tracks = [...video.textTracks].filter((t) => /subtitles|captions/.test(t.kind));
    const track = tracks.find((t) => t.mode === 'showing') ?? tracks.find((t) => t.mode === 'hidden' && t.activeCues?.length);
    if (!track?.cues) return { text: '', r };
    const cueText = (c) => clean(c.getCueAsHTML?.().textContent ?? c.text ?? '');
    const soon = [...track.cues].filter((c) => c.startTime > video.currentTime && c.startTime < video.currentTime + 20).slice(0, 5);
    soon.forEach((c) => { const t = cueText(c); if (t) needsTranslation(t).then((y) => y && translate(t)).catch(() => {}); }); // ready before they appear
    return { text: clean([...(track.activeCues ?? [])].map(cueText).join(' ')), r, bottom: r.top + r.height * 0.8 };
  }
  async function subtitleTick() {
    const want = S?.subtitles && !S.paused && !blocked ? captionNow() : null;
    subNow = want?.text ?? '';
    if (!subNow) { sub.hidden = true; return; }
    // Inside full screen only children of the full-screen element are drawn.
    const fs = document.fullscreenElement, home = fs && fs.localName !== 'video' ? fs : document.documentElement;
    if (host.parentNode !== home) home.append(host);
    sub.style.left = `${want.r.left + want.r.width * 0.08}px`; sub.style.width = `${want.r.width * 0.84}px`; sub.style.top = `${want.bottom}px`;
    sub.style.setProperty('--s', `${Math.max(14, Math.min(34, want.r.width / 42))}px`);
    if (subBusy) return;
    subBusy = true;
    try {
      // Automatic captions grow word by word: always go for the newest text, skip what is outdated.
      for (let t = ''; subNow && t !== subNow;) {
        t = subNow;
        const out = (await needsTranslation(t)) ? await translate(t, { urgent: true }) : '';
        subText.textContent = out; sub.hidden = !out || !subNow;
      }
    } catch { sub.hidden = true; } finally { subBusy = false; }
  }
  let subTimer = 0;
  const watchVideo = () => { if (!subTimer && document.querySelector('video')) subTimer = setInterval(() => { if (!document.hidden) subtitleTick(); }, 250); };
  document.addEventListener('playing', watchVideo, true);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && host.parentNode !== document.documentElement) document.documentElement.append(host); });

  // ---------- images ----------
  let lastImage = null;
  document.addEventListener('contextmenu', (e) => { const t = e.composedPath()[0]; lastImage = t.localName === 'img' ? t : null; }, true);
  async function imageRect() {
    if (!lastImage?.isConnected) return null;
    const r = lastImage.getBoundingClientRect();
    const x = Math.max(0, r.left), y = Math.max(0, r.top), w = Math.min(innerWidth, r.right) - x, h = Math.min(innerHeight, r.bottom) - y;
    if (w < 10 || h < 10) return null;
    host.style.setProperty('display', 'none', 'important'); // keep our own controls out of the picture
    setTimeout(() => host.style.removeProperty('display'), 400);
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    return { x, y, w, h, vw: innerWidth };
  }

  // ---------- start ----------
  const ready = (async () => {
    const r = await tell({ type: 'init' });
    S = r.settings; blocked = r.blocked;
    document.documentElement.append(host);
    paintBall(); watchVideo();
    if (r.auto) set({ on: true, ...(r.whole && { whole: true }) });
    else if (TOP && r.askLang) {
      const d = await chrome.i18n.detectLanguage(document.body?.innerText.slice(0, 3000) ?? '');
      const top = d.languages[0];
      if (top?.percentage > 50 && (await tell({ type: 'lang', lang: top.language.split('-')[0] }))) tell({ type: 'toggle' });
    }
  })();

  const look = () => JSON.stringify([S.target, S.mode, S.style]);
  async function handle(m) {
    await ready;
    if (m.type === 'set') set(m);
    else if (m.type === 'settings') {
      const was = look(), resumed = S.paused && !m.settings.paused;
      S = m.settings;
      cache = new Map(); // the model or the glossary may have changed; the worker keeps its own cache
      if (was !== look() || (resumed && on)) {
        clearHover();
        if (on) { const end = toEnd; stop(); start(); if (end) set({ on: true, whole, toEnd: true }); }
      }
      paintBall();
    } else if (m.type === 'lookup') lookup(m.text, selected()?.rect);
    else if (m.type === 'panel') openPanel(m.title, m.body, lastImage?.getBoundingClientRect());
    else if (m.type === 'input') { const b = document.hasFocus() && editable(focused()); if (b) translateBox(b); }
    else if (m.type === 'imageRect') return imageRect();
    return { on, whole, total, done, error: lastError, pdf: document.contentType === 'application/pdf' };
  }
  const MINE = new Set(['status', 'set', 'settings', 'lookup', 'panel', 'input', 'imageRect']);
  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (!MINE.has(m.type)) return; // in our reader page, messages meant for the worker arrive here too
    handle(m).then(reply, () => reply(null));
    return true;
  });

  // The reader page cannot go online, so the tab showing a PDF hands it over.
  chrome.runtime.onConnect.addListener(async (p) => {
    if (p.name !== 'pdf' || p.sender?.id !== chrome.runtime.id || document.contentType !== 'application/pdf') return;
    try {
      const res = await fetch(location.href, { cache: 'force-cache', credentials: 'same-origin' });
      if (!res.ok) throw new Error(res.status);
      const data = new Uint8Array(await res.arrayBuffer()), STEP = 3 * 1024 * 1024;
      for (let i = 0; i < data.length; i += STEP) {
        let bin = '';
        for (let k = i; k < Math.min(i + STEP, data.length); k += 32768) bin += String.fromCharCode(...data.subarray(k, Math.min(k + 32768, i + STEP)));
        p.postMessage({ part: btoa(bin) });
      }
      let name = location.pathname.split('/').pop(); try { name = decodeURIComponent(name); } catch {}
      p.postMessage({ end: true, name });
    } catch { p.postMessage({ error: true }); }
  });

  // For our own reader page; on websites this object lives in the extension's separate world, out of the page's reach.
  globalThis.__localTranslator = { ready, translate, needsTranslation, set: async (m) => { await ready; set(m); } };
})();
