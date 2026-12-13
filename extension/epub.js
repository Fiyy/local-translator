// Reads an EPUB (a zip of XHTML files) without any library, and rebuilds chapters from an allow-list of elements.
globalThis.openEpub = async (buffer) => {
  const { entries, read } = await openZip(buffer).catch(() => { throw new Error('BAD_BOOK'); });
  const utf8 = new TextDecoder();
  async function xml(name, type = 'application/xml') {
    const b = await read(name);
    if (!b) return null;
    const text = utf8.decode(b);
    const doc = new DOMParser().parseFromString(text, type); // inert: runs nothing and loads nothing
    return type !== 'text/html' && doc.querySelector('parsererror') ? new DOMParser().parseFromString(text, 'text/html') : doc;
  }
  const resolve = (href, base) => { const u = new URL(href, 'http://book/' + encodeURI(base)); return u.host === 'book' ? { path: decodeURIComponent(u.pathname.slice(1)), id: decodeURIComponent(u.hash.slice(1)) } : null; };
  const all = (doc, name) => [...doc.getElementsByTagNameNS('*', name)];

  // --- what the book contains, in order ---
  const opfPath = all(await xml('META-INF/container.xml') ?? document, 'rootfile')[0]?.getAttribute('full-path');
  const opf = opfPath && (await xml(opfPath));
  if (!opf) throw new Error('BAD_BOOK');
  const items = new Map(all(opf, 'item').map((i) => [i.id || i.getAttribute('id'), { path: resolve(i.getAttribute('href'), opfPath)?.path, type: i.getAttribute('media-type'), props: i.getAttribute('properties') ?? '' }]));
  const spine = all(opf, 'itemref').map((r) => items.get(r.getAttribute('idref'))?.path).filter((p) => entries.has(p));
  if (!spine.length) throw new Error('BAD_BOOK');
  const locked = new Set(all((await xml('META-INF/encryption.xml')) ?? new DOMParser().parseFromString('<x/>', 'text/xml'), 'CipherReference').map((c) => decodeURIComponent(c.getAttribute('URI') ?? '')));
  if (locked.has(spine[0]) || locked.has(spine.at(-1))) throw new Error('DRM_BOOK');

  const names = new Map();
  const nav = [...items.values()].find((i) => /\bnav\b/.test(i.props)), ncx = [...items.values()].find((i) => i.type === 'application/x-dtbncx+xml');
  const label = (href, base, text) => { const p = href && resolve(href, base)?.path; if (p && text?.trim() && !names.has(p)) names.set(p, text.trim().replace(/\s+/g, ' ')); };
  if (nav) all(await xml(nav.path), 'a').forEach((a) => label(a.getAttribute('href'), nav.path, a.textContent));
  else if (ncx) all(await xml(ncx.path), 'navPoint').forEach((n) => label(all(n, 'content')[0]?.getAttribute('src'), ncx.path, all(n, 'text')[0]?.textContent));

  // --- chapters ---
  const KEEP = new Set('p div section article aside h1 h2 h3 h4 h5 h6 em i strong b u s sub sup br hr ul ol li dl dt dd blockquote pre code table thead tbody tfoot tr td th caption figure figcaption span small cite q ruby rt rp'.split(' '));
  const DROP = new Set('script style link meta title head iframe object embed form input button video audio template'.split(' '));
  let urls = [];
  async function chapter(index, go) {
    urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
    const path = spine[index], doc = await xml(path, 'application/xhtml+xml');
    const images = [];
    function copy(from, to) {
      for (const n of from.childNodes) {
        if (n.nodeType === 3) { to.append(n.data); continue; }
        if (n.nodeType !== 1) continue;
        const tag = n.localName.toLowerCase();
        if (DROP.has(tag)) continue;
        let at = to;
        if (tag === 'img' || tag === 'image') {
          const src = n.getAttribute('src') ?? n.getAttribute('href') ?? n.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
          const p = src && resolve(src, path)?.path; // pictures from the web are never loaded
          if (p && entries.has(p)) { const img = document.createElement('img'); img.alt = n.getAttribute('alt') ?? ''; to.append(img); images.push([img, p]); }
          continue;
        }
        if (tag === 'a') {
          at = document.createElement('a');
          const href = n.getAttribute('href');
          let r = null; try { r = href && resolve(href, path); } catch {}
          if (r && spine.includes(r.path)) { at.href = '#'; at.addEventListener('click', (e) => { e.preventDefault(); go(spine.indexOf(r.path), r.id); }); }
          else if (/^https?:/i.test(href ?? '')) { at.href = href; at.target = '_blank'; at.rel = 'noreferrer noopener'; }
        } else if (KEEP.has(tag)) at = document.createElement(tag);
        if (at !== to) { const id = n.getAttribute('id'); if (id) at.id = 'b-' + id; to.append(at); } // the prefix keeps book ids away from ours
        copy(n, at);
      }
    }
    const out = document.createDocumentFragment();
    copy(all(doc, 'body')[0] ?? doc.documentElement, out);
    const types = { svg: 'image/svg+xml', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
    for (const [img, p] of images) {
      const b = await read(p).catch(() => null);
      if (!b) continue;
      img.src = URL.createObjectURL(new Blob([b], { type: types[p.split('.').pop().toLowerCase()] ?? 'image/jpeg' })); urls.push(img.src);
    }
    return out;
  }
  return { title: all(opf, 'title')[0]?.textContent.trim() ?? '', chapters: spine.map((p, i) => names.get(p) ?? `第 ${i + 1} 节`), chapter };
};
