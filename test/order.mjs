// In which order a long page is translated: the screen first, then some screens ahead, and no work on what was skipped.
import { launch, sleep, until, HAN, PAGE } from './harness.mjs';
const N = 200, p = (i, s = '') => `<p id="${s}p${i}" style="height:80px;margin:0">Paragraph number ${i} of the ${s || 'long'} report describes another small village.</p>`;
const many = (s) => Array.from({ length: N }, (_, i) => p(i, s)).join('');
const h = await launch({ '/': `<!doctype html><html lang="en"><body style="margin:0">${many('')}</body></html>`,
  '/box': `<!doctype html><html lang="en"><body style="margin:0"><div id="box" style="height:700px;overflow:auto">${many('boxed')}</div></body></html>` });
const { check, run, cdp } = h;
try {
  const pop = await h.open(`chrome-extension://${h.id}/popup.html`, true);
  const go = async (path) => {
    const pg = await h.open(`http://localhost:${PAGE}${path}`); await cdp('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false }, pg); await sleep(1200);
    h.seen.length = 0;
    await run(pop, `(async()=>{const t=(await chrome.tabs.query({})).find(t=>t.url?.endsWith('${PAGE}${path}'));return chrome.runtime.sendMessage({type:'toggle',tabId:t.id})})()`);
    return pg;
  };
  const sent = () => h.seen.flatMap((s) => s.body.match(/Paragraph number (\d+)/)?.[1] ?? []).map(Number);
  const still = async () => { let n = -1; while (n !== sent().length) { n = sent().length; await sleep(2500); } };
  const pg = await go('/');
  await until(() => sent().length >= 10); const first = sent().slice(0, 10);
  check('the screen comes first, top to bottom', first.every((n) => n <= 10) && first[0] <= 1, first.join());
  await still(); const a = sent();
  check('about three screens ahead without scrolling, and no more', Math.max(...a) >= 25 && Math.max(...a) <= 45, `up to ${Math.max(...a)}`);
  // Jump far down, then further before that part is done.
  await run(pg, 'scrollTo(0,100*80)'); await sleep(700); const before = sent().length;
  await run(pg, 'scrollTo(0,170*80)'); await until(() => sent().length > before + 8);
  const b = sent().slice(before, before + 9), top = await run(pg, `Math.floor(document.querySelectorAll('p').length&&[...document.querySelectorAll('p')].findIndex(e=>e.getBoundingClientRect().bottom>0))`);
  check('after a jump the new screen goes first', b.slice(3).every((n) => n >= top), `screen starts at ${top}: ${b.join()}`);
  await still(); check('skipped part left for later', sent().filter((n) => n > 50 && n < 98).length === 0 && sent().filter((n) => n >= 100 && n < 150).length < 12, String(sent().filter((n) => n > 50 && n < 150)));
  await run(pg, 'scrollTo(0,75*80)'); check('and done when coming back', await until(async () => HAN.test(await h.tr(pg, '#p78')), 20000));
  await cdp('Target.closeTarget', { targetId: h.targets.get(pg) }); await sleep(1500);
  const box = await go('/box'); await still();
  check('ahead inside a scrolling box too', Math.max(...sent()) >= 20 && Math.max(...sent()) < 60, `up to ${Math.max(...sent())}`);
} catch (e) { h.failed++; console.log('ERROR', e.stack); }
await h.finish();
