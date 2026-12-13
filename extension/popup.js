const $ = (id) => document.getElementById(id);
const ALL = { origins: ['<all_urls>'] };
let tab, site = '';

async function ask(msg) {
  const r = await chrome.runtime.sendMessage(msg);
  if (r.error) throw new Error(r.error);
  return r.value;
}
function render(s) {
  $('go').textContent = s?.on ? '恢复原文' : '翻译此页';
  if (s?.error) $('status').textContent = LT.explain(s.error);
  else if (s?.on) $('status').textContent = s.done < s.total ? `翻译中 ${s.done}/${s.total}` : `已翻译 ${s.done} 段，往下滚动会继续`;
  else if (s) $('status').textContent = '';
}
let comicOn = false;
function renderComic(s) {
  comicOn = !!s?.on;
  $('comic').textContent = comicOn ? '恢复漫画原图' : '翻译漫画';
  if (comicOn) $('status').textContent = s.error ? LT.explain(s.error) : `漫画：已完成 ${s.done}/${s.total} 张，往下滚动会继续`;
}
const refresh = async () => {
  await chrome.tabs.sendMessage(tab.id, { type: 'status' }, { frameId: 0 }).then(render, () => {});
  await chrome.tabs.sendMessage(tab.id, { type: 'comicStatus' }, { frameId: 0 }).then(renderComic, () => {});
};
const save = (key) => () => chrome.storage.local.set({ [key]: $(key).value });
async function act(type) {
  try { render(await ask({ type, tabId: tab.id })); }
  catch { $('status').textContent = '这个页面不允许翻译（例如 Chrome 设置页或应用商店）。'; }
}

async function init() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const s = await chrome.storage.local.get(LT.DEFAULTS);
  $('target').replaceChildren(...Object.entries(LT.LANGS).map(([v, [label]]) => new Option(label, v)));
  $('target').value = s.target; $('mode').value = s.mode;
  $('model').add(new Option(s.model, s.model));
  for (const k of ['target', 'mode', 'model']) $(k).onchange = save(k);

  try { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) site = u.hostname.replace(/^www\./, ''); } catch {}
  $('site').disabled = !site;
  $('site').value = s.always.includes(site) ? 'always' : s.never.includes(site) ? 'never' : '';
  const allowed = await chrome.permissions.contains(ALL);
  $('grant').hidden = allowed;
  $('site').onchange = async () => {
    const choice = $('site').value;
    // Ask first: Chrome only allows the question right after a click.
    if (choice === 'always' && !(await chrome.permissions.request(ALL))) { $('site').value = ''; $('status').textContent = '没有授权，无法自动翻译。'; return; }
    const now = await chrome.storage.local.get(LT.DEFAULTS);
    const next = Object.fromEntries(['always', 'never'].map((k) => [k, [...now[k].filter((x) => x !== site), ...(choice === k ? [site] : [])]]));
    await chrome.storage.local.set(next);
    $('status').textContent = '已保存，刷新网页后生效。';
  };
  $('allow').onclick = async () => { if (await chrome.permissions.request(ALL)) { $('grant').hidden = true; $('status').textContent = '已开启。'; } };
  $('go').onclick = () => act('toggle');
  $('whole').onclick = () => act('whole');
  $('comicsRow').hidden = !site; $('comics').checked = s.comics.includes(site);
  $('comics').onchange = async () => {
    const want = $('comics').checked;
    if (want && !(await chrome.permissions.request(ALL))) { $('comics').checked = false; $('status').textContent = '没有授权，无法自动翻译。'; return; }
    const { comics } = await chrome.storage.local.get(LT.DEFAULTS);
    await chrome.storage.local.set({ comics: [...comics.filter((x) => x !== site), ...(want ? [site] : [])] });
    if (want && !comicOn) $('comic').click();
  };
  $('comic').onclick = async () => {
    try { renderComic(await ask({ type: 'comicToggle', tabId: tab.id })); }
    catch { $('status').textContent = '这个页面不允许翻译（例如 Chrome 设置页或应用商店）。'; }
  };
  $('side').onclick = () => { chrome.sidePanel.open({ windowId: tab.windowId }); window.close(); };
  const paintPower = (p) => { $('power').checked = p.on; $('memory').textContent = !p.on ? (p.vram ? '正在释放…' : '已关闭，不占显存') : p.vram ? `占显存 ${(p.vram / 2 ** 30).toFixed(1)} GB` : '待命，不占显存'; };
  let switching = false;
  const lookPower = () => switching || ask({ type: 'power' }).then((p) => switching || paintPower(p), () => { $('memory').textContent = 'Ollama 没在运行'; });
  $('power').checked = !s.paused;
  $('power').onchange = async () => {
    switching = true; $('memory').textContent = $('power').checked ? '' : '正在释放…';
    await ask({ type: 'power', on: $('power').checked }).then(paintPower, () => {});
    switching = false; lookPower();
  };
  lookPower(); setInterval(lookPower, 2000);
  $('reader').onclick = () => ask({ type: 'reader' }).then(() => window.close());
  $('options').onclick = () => chrome.runtime.openOptionsPage();
  await refresh();
  setInterval(refresh, 500);
  try {
    const names = await ask({ type: 'models' });
    $('model').replaceChildren(...[...new Set([s.model, ...names])].map((n) => new Option(n, n)));
    $('model').value = s.model;
    if (!names.includes(s.model)) $('status').textContent = LT.explain('NO_MODEL');
  } catch (e) { $('status').textContent = LT.explain(e.message); }
}
init();
