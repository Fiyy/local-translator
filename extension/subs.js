// Subtitle files: SRT, WebVTT and ASS/SSA. Only the spoken text changes; times, styles and all other lines stay byte for byte.
(() => {
  const STAMP = String.raw`(?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3}`;
  const TIMES = new RegExp(String.raw`^\s*(${STAMP})\s*-->\s*(${STAMP})`);
  const seconds = (s) => s.replace(',', '.').split(':').reduce((t, x) => t * 60 + +x, 0);

  // Old files are often not UTF-8, and do not say so.
  function decode(buffer, encoding) {
    const b = new Uint8Array(buffer);
    const as = (e, fatal = false) => new TextDecoder(e, { fatal }).decode(b);
    if (encoding) return { text: as(encoding), encoding };
    if (b[0] === 0xff && b[1] === 0xfe) return { text: as('utf-16le'), encoding: 'utf-16le' };
    if (b[0] === 0xfe && b[1] === 0xff) return { text: as('utf-16be'), encoding: 'utf-16be' };
    try { return { text: as('utf-8', true), encoding: 'utf-8' }; } catch {}
    // Accented letters stand alone between plain ones; Asian characters come in pairs and rows.
    let high = 0, alone = 0, low = 0;
    for (let i = 0; i < b.length; i++) if (b[i] > 127) { high++; if (b[i] < 0xc0) low++; if (!(b[i - 1] > 127) && !(b[i + 1] > 127)) alone++; }
    if (alone > high * 0.5) return { text: as('windows-1252'), encoding: 'windows-1252' };
    if (low < high * 0.04) return { text: as('windows-1251'), encoding: 'windows-1251' };
    const share = (text, re) => (text.match(re) ?? []).length / Math.max(1, (text.match(/[^\x00-\x7f]/g) ?? []).length);
    const tests = [['shift_jis', /[ぁ-んァ-ヶ]/g, 0.25], ['euc-kr', /[이다는을가에하고지나요어아니그]/g, 0.12], ['gb18030', /[的是不我你了在有这他们么吗就来说好一人]/g, 0.06], ['big5', /[的是不我你了在有這他們麼嗎就來說好一人]/g, 0.06]];
    const [guess] = tests.find(([e, common, least]) => share(as(e), common) > least) ?? ['gb18030'];
    return { text: as(guess), encoding: guess };
  }

  // Returns { cues, build }. A cue knows its text as separate lines only where two people speak.
  function parse(text) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r\n|\n|\r/);
    const ass = /^\s*\[Script Info\]/mi.test(text) || /^Dialogue:/m.test(text);
    const cues = [];
    const put = (start, end, from, to, raw, prefix = '') => {
      const wrap = raw.match(/^((?:\{[^}]*\}|<[^>]+>)*)([\s\S]*?)((?:<\/[^>]+>)*)$/); // position and italics around the whole cue are kept
      const tags = (x) => (x.match(/<\/?\w+/g) ?? []).map((t) => t.replace(/[</]/g, '')).filter((t) => t !== 'v');
      if (tags(wrap[1]).length !== tags(wrap[3]).length) { const [, pos, rest] = raw.match(/^((?:\{[^}]*\})*)([\s\S]*)$/); wrap[1] = pos; wrap[2] = rest; wrap[3] = ''; } // only a part is in italics
      const inner = wrap[2].replace(/\{[^}]*\}|<[^>]*>/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
      const rows = inner.split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (!rows.some((r) => /\p{L}/u.test(r)) || /\\p[1-9]/.test(wrap[1])) return; // music notes and drawings
      const talk = rows.length > 1 && rows.filter((r) => /^[-–—‐]/.test(r)).length > 1;
      const joint = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(inner) ? '' : ' ';
      cues.push({ start, end, from, to, prefix, open: wrap[1], close: wrap[3], raw: wrap[2], source: talk ? rows : [rows.join(joint)], out: null });
    };
    if (ass) {
      let fields = null, events = false;
      lines.forEach((l, i) => {
        if (/^\s*\[/.test(l)) events = /^\s*\[Events\]/i.test(l);
        else if (events && /^Format:/i.test(l)) fields = l.slice(7).split(',').map((x) => x.trim().toLowerCase());
        else if (/^Dialogue:/i.test(l)) {
          const f = fields ?? 'layer,start,end,style,name,marginl,marginr,marginv,effect,text'.split(',');
          const parts = l.slice(9).split(','), n = f.length - 1;
          if (parts.length <= n) return;
          const raw = parts.slice(n).join(',');
          put(seconds(parts[f.indexOf('start')].trim()), seconds(parts[f.indexOf('end')].trim()), i, i + 1, raw, l.slice(0, l.length - raw.length));
        }
      });
    } else {
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(TIMES);
        if (!m) continue;
        let to = i + 1;
        while (to < lines.length && lines[to].trim() && !TIMES.test(lines[to])) to++;
        if (TIMES.test(lines[to] ?? '') && /^\d+$/.test(lines[to - 1].trim())) to--; // no empty line before the next number
        put(seconds(m[1]), seconds(m[2]), i + 1, to, lines.slice(i + 1, to).join('\n'));
        i = to - 1;
      }
    }
    const web = /^\ufeff?WEBVTT/.test(text);
    const safe = (s) => (web ? s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : ass ? s.replace(/[{}]/g, '') : s).replace(/-->/g, '→');
    function build(both) {
      const out = [...lines];
      for (const c of cues) {
        if (!c.out) continue;
        const br = ass ? '\\N' : '\n', said = c.out.split('\n').map((x) => x.trim()).filter(Boolean).map(safe).join(br);
        out[c.from] = c.prefix + c.open + said + (both ? br + c.raw : '') + c.close;
        for (let i = c.from + 1; i < c.to; i++) out[i] = null;
      }
      return out.filter((l) => l !== null).join(eol);
    }
    return { cues, build, type: ass ? 'ass' : web ? 'vtt' : 'srt' };
  }

  // Neighbouring cues go to the model together, so that a sentence spread over several of them makes sense.
  function groups(cues) {
    const out = []; let cur = [], size = 0;
    for (const c of cues) {
      const last = cur.at(-1), len = c.source.join('').length;
      const stop = last && /[.!?。！？…♪"”」』)\]]$/.test(last.source.at(-1));
      if (last && (c.start - last.end > 5 || size + len > 900 || cur.length >= 14 || (cur.length >= 7 && stop))) { out.push(cur); cur = []; size = 0; }
      cur.push(c); size += len;
    }
    if (cur.length) out.push(cur);
    return out;
  }

  // The model sometimes moves the words of one line into its neighbour. An empty line or a number in the wrong place gives it away.
  function strayed(rows, got) {
    const bad = new Set(), nums = (t) => t.match(/\d+/g) ?? [];
    rows.forEach((r, i) => {
      if (/\p{L}/u.test(r) && !/[\p{L}\p{N}]/u.test(got[i])) { bad.add(i); bad.add(i ? i - 1 : 1); }
      for (const n of nums(r)) {
        if (nums(got[i]).includes(n)) continue;
        const at = got.findIndex((g, k) => k !== i && nums(g).includes(n) && !nums(rows[k]).includes(n));
        if (at >= 0) { bad.add(i); bad.add(at); }
      }
      // Much shorter than usual for its length, next to one that is much longer.
      const share = (k) => got[k].length / Math.max(1, rows[k].length), usual = got.join('').length / rows.join('').length;
      if (r.length > 12 && share(i) < usual * 0.4) for (const k of [i - 1, i + 1]) if (rows[k] && share(k) > usual * 1.5) { bad.add(i); bad.add(k); }
    });
    return new Set([...bad].filter((i) => i < rows.length));
  }

  // translate(text, options) -> translation. Every cue must get its own text back, or the times would no longer fit.
  async function translateGroup(group, translate, target) {
    const rows = group.flatMap((c) => c.source);
    let got = null;
    if (rows.length > 1) {
      got = (await translate(rows.join('\n'), { target, lines: true })).split('\n').map((x) => x.trim()).filter(Boolean);
      if (got.length !== rows.length) {
        const marked = await translate(rows.map((r, i) => `<s${i + 1}>${r.replace(/[<>]/g, '')}</s${i + 1}>`).join(''), { target, tagged: true }).catch((e) => { if (/PAUSED|OFFLINE|CANCELLED|WORKER/.test(e.message)) throw e; return ''; });
        got = [...marked.matchAll(/<s(\d+)>(.*?)<\/s\1>/gs)].filter((m, i) => +m[1] === i + 1).map((m) => m[2].replace(/\s+/g, ' ').trim());
        if (got.length !== rows.length || got.some((x) => !x)) got = null;
      }
    }
    got ??= await Promise.all(rows.map((r) => translate(r, { target })));
    const bad = strayed(rows, got);
    if (rows.length > 1) await Promise.all([...bad].map(async (n) => { got[n] = await translate(rows[n], { target }); }));
    let i = 0;
    return group.map((c) => c.source.map(() => got[i++]).join('\n'));
  }
  globalThis.Subs = { decode, parse, groups, translateGroup };
})();
