// One sentence with styled words inside stays one translation, whatever the page makes those words.
import { launch, sleep, until, HAN, PAGE } from './harness.mjs';
const cases = {
  ib: `The imperative changes from ‘<em style="display:inline-block">sustainable development</em>’ to ‘<em style="display:inline-block">national security</em>’, but the method stays the same.`,
  flex: `Readers who follow the <span style="display:inline-flex">long debate</span> will notice the same pattern again.`,
  note: `Analysts expect a European war with Russia by 2030<sup style="display:inline-block"><a href="#n1" style="display:inline-block">1</a></sup>.`,
  quote: `The method is to <span class="q" style="display:inline-block">“</span>set an ethic nobody can challenge<span class="q" style="display:inline-block">”</span> and then settle financially.`,
  slot: `The committee will <x-word>publish</x-word> its findings next spring.`,
};
const body = Object.entries(cases).map(([k, v]) => `<p id="${k}">${v}</p>`).join('');
const h = await launch({ '/': `<!doctype html><html lang="en"><meta charset="utf-8"><body>${body}
<div id="menu"><a style="display:inline-block" href="#">Home</a><a style="display:inline-block" href="#">Pricing</a><a style="display:inline-block" href="#">About us</a></div>
<script>customElements.define('x-word',class extends HTMLElement{constructor(){super();this.attachShadow({mode:'open'}).innerHTML='<b><slot></slot></b>'}})</script></body></html>` });
const { check, run } = h;
try {
  const pg = await h.open(`http://localhost:${PAGE}/`);
  const pop = await h.open(`chrome-extension://${h.id}/popup.html`, true); await sleep(1500);
  await run(pop, `(async()=>{const t=(await chrome.tabs.query({})).find(t=>t.url?.includes('${PAGE}'));return chrome.runtime.sendMessage({type:'toggle',tabId:t.id})})()`);
  await until(() => run(pg, `[...document.querySelectorAll('p')].every(p=>p.querySelector('.lt-translation'))`), 90000);
  await sleep(2000);
  for (const k of Object.keys(cases)) {
    const n = await run(pg, `document.querySelectorAll('#${k} .lt-translation').length`), t = await h.tr(pg, '#' + k);
    check(`${k}: one translation for the whole sentence`, n === 1 && HAN.test(t), `${n}: ${t}`);
  }
  const m = await run(pg, `document.querySelectorAll('#menu .lt-translation').length`);
  check('menu links still one by one', m === 3, String(m));
} catch (e) { h.failed++; console.log('ERROR', e.stack); }
await h.finish();
