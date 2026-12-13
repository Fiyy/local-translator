const $ = (id) => document.getElementById(id);
const PART = 1200;
let run = 0, port = null;

// Lines stay lines; a very long line is cut at sentence ends.
function parts(line) {
  const out = [''];
  for (const s of line.match(/[^.!?。！？]+[.!?。！？]*\s*|[.!?。！？]+\s*/g) ?? [line]) {
    for (let i = 0; i < s.length; i += PART) {
      const p = s.slice(i, i + PART);
      if (out.at(-1).length + p.length > PART) out.push('');
      out[out.length - 1] += p;
    }
  }
  return out;
}
function go() {
  const id = ++run, target = $('target').value;
  port?.disconnect(); // cancels the previous text
  const lines = $('text').value.split('\n').map((l) => parts(l).map((p) => ({ src: p.trim(), out: /\p{L}/u.test(p) ? null : p.trim() })));
  const jobs = lines.flat().filter((j) => j.out === null);
  const paint = () => { $('out').textContent = lines.map((l) => l.map((j) => j.out ?? '…').join(/中文|Japanese/.test(target) ? '' : ' ')).join('\n'); };
  paint();
  if (!jobs.length) { $('status').textContent = ''; return; }
  const mine = port = chrome.runtime.connect({ name: 'translate' });
  const ping = setInterval(() => mine.postMessage({ ping: 1 }), 15000);
  let left = jobs.length;
  const end = (text) => { clearInterval(ping); if (id === run) $('status').textContent = text; };
  $('status').textContent = '翻译中…';
  mine.onMessage.addListener((m) => {
    if (id !== run) return;
    if (m.error) { run++; $('status').textContent = LT.explain(m.error); clearInterval(ping); mine.disconnect(); return; }
    jobs[m.id].out = m.out; paint();
    if (!--left) { end(''); mine.disconnect(); }
  });
  mine.onDisconnect.addListener(() => { if (left && id === run) end(LT.ERRORS.WORKER_STOPPED); clearInterval(ping); });
  jobs.forEach((j, i) => mine.postMessage({ id: i, text: j.src, target, urgent: true }));
}
(async () => {
  const s = await chrome.storage.local.get(LT.DEFAULTS);
  $('target').replaceChildren(...Object.entries(LT.LANGS).map(([v, [label]]) => new Option(label, v)));
  $('target').value = s.target;
  $('go').onclick = go;
  $('text').onkeydown = (e) => { if (e.key === 'Enter' && e.ctrlKey) go(); };
  $('copy').onclick = async () => { await navigator.clipboard.writeText($('out').textContent); $('status').textContent = '已复制。'; };
  $('swap').onclick = () => { $('text').value = $('out').textContent; $('target').value = $('target').value === s.target ? s.inputTarget : s.target; go(); };
})();
