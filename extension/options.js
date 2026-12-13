const $ = (id) => document.getElementById(id);
const ALL = { origins: ['<all_urls>'] };
const lines = (t) => [...new Set(t.split('\n').map((l) => l.trim()).filter(Boolean))];
const hostOf = (l) => { try { return new URL(/:\/\//.test(l) ? l : `https://${l}`).hostname.replace(/^www\./, ''); } catch { return ''; } };
const note = (t) => { $('saved').textContent = t; clearTimeout(note.t); note.t = setTimeout(() => { $('saved').textContent = ''; }, 2500); };
const save = async (o) => { await chrome.storage.local.set(o); note('已保存。'); };

async function paintPermission() {
  const on = await chrome.permissions.contains(ALL);
  $('perm').textContent = on ? '已开启，点此关闭' : '开启';
  $('perm').onclick = async () => { await (on ? chrome.permissions.remove(ALL) : chrome.permissions.request(ALL)); paintPermission(); };
}
(async () => {
  const s = await chrome.storage.local.get(LT.DEFAULTS);
  const langs = () => Object.entries(LT.LANGS).map(([v, [label]]) => new Option(label, v));
  $('target').replaceChildren(...langs()); $('inputTarget').replaceChildren(...langs());
  for (const k of ['model', 'imageModel']) $(k).add(new Option(s[k], s[k]));
  for (const k of ['target', 'mode', 'style', 'scope', 'model', 'imageModel', 'hoverKey', 'inputTarget']) { $(k).value = s[k]; $(k).onchange = () => save({ [k]: $(k).value }); }
  for (const k of ['hover', 'selection', 'ball', 'subtitles', 'input']) { $(k).checked = s[k]; $(k).onchange = () => save({ [k]: $(k).checked }); }
  for (const k of ['always', 'never', 'comics']) {
    $(k).value = s[k].join('\n');
    $(k).onchange = () => { const v = [...new Set(lines($(k).value).map(hostOf).filter(Boolean))]; $(k).value = v.join('\n'); save({ [k]: v }); };
  }
  for (const [label, code] of Object.values(LT.LANGS)) {
    const l = document.createElement('label'), c = document.createElement('input');
    c.type = 'checkbox'; c.value = code; c.checked = s.alwaysLangs.includes(code);
    c.onchange = () => save({ alwaysLangs: [...document.querySelectorAll('#alwaysLangs input:checked')].map((x) => x.value) });
    l.append(label, c); $('alwaysLangs').append(l);
  }
  $('glossary').value = s.glossary.map((p) => p.join('=')).join('\n');
  $('glossary').onchange = () => {
    const all = lines($('glossary').value);
    const ok = all.map((l) => l.split('=').map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]);
    save({ glossary: ok }).then(() => { if (ok.length < all.length) note(`有 ${all.length - ok.length} 行格式不对，没有保存。`); });
  };
  for (const c of await chrome.commands.getAll()) {
    if (!c.description) continue;
    const tr = $('keys').insertRow(); tr.insertCell().textContent = c.description; tr.insertCell().textContent = c.shortcut || '未设置';
  }
  $('shortcuts').onclick = () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  paintPermission();
  const r = await chrome.runtime.sendMessage({ type: 'models' });
  if (r.error) return note(LT.explain(r.error));
  for (const k of ['model', 'imageModel']) { $(k).replaceChildren(...[...new Set([s[k], ...r.value])].map((n) => new Option(n, n))); $(k).value = s[k]; }
})();
