/* Draws an agreement as a branded PDF, right here in the browser, so it looks the same for everyone.
   The PDF tools and fonts load only when someone asks for one. */
const pdfTools = (() => {
  const at = '../assets/pdf/';
  let loading = null;
  const script = (f) => new Promise((ok, no) => { const s = el('script', { src: at + f }); s.onload = ok; s.onerror = no; document.head.append(s); });
  const font = async (f) => { const r = await fetch(at + f); if (!r.ok) throw new Error(f); return r.arrayBuffer(); };
  return () => loading || (loading = Promise.all([font('sans.ttf'), font('bold.ttf'), font('mono.ttf'), font('logo.ttf'), script('pdf-lib.min.js'), script('fontkit.umd.min.js')]).catch((e) => { loading = null; throw e; }));
})();

async function agreementPdf(a, client, project) {
  const files = await pdfTools();
  const { PDFDocument, rgb, setCharacterSpacing } = PDFLib;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const [sans, bold, mono, logo] = await Promise.all(files.slice(0, 4).map((f) => doc.embedFont(f, { subset: true })));
  const known = new Set(sans.getCharacterSet()), knownMono = new Set(mono.getCharacterSet());
  if ([...(a.body + a.title + client + project + a.from_name + (a.signed_name || ''))].some((c) => c !== '\n' && !known.has(c.codePointAt(0)))) throw new Error('letters');

  const INK = rgb(12 / 255, 22 / 255, 24 / 255), GREEN = rgb(57 / 255, 1, 20 / 255), W = 612, H = 792, L = 54, R = W - 54, COL = 200, FLOOR = 66;
  const name = a.title + ', ' + client;
  doc.setTitle(name); doc.setAuthor('Radcrafters LLC'); doc.setSubject(project); doc.setLanguage('en-US');

  let page, y;
  const wide = (t, f, size, track = 0) => f.widthOfTextAtSize(t, size) + track * [...t].length;
  const put = (t, x, yy, f, size, track = 0) => {
    page.pushOperators(setCharacterSpacing(track));
    page.drawText(t, { x, y: yy, font: f, size, color: INK });
  };
  const rule = (yy, x = L, thick = 1.5) => page.drawRectangle({ x, y: yy, width: R - x, height: thick, color: INK });
  /* Rounded box, the way the site draws them. y is the top edge. */
  const box = (x, top, w, h, fill) => {
    const r = 9, p = `M${r},0 H${w - r} Q${w},0 ${w},${r} V${h - r} Q${w},${h} ${w - r},${h} H${r} Q0,${h} 0,${h - r} V${r} Q0,0 ${r},0 Z`;
    page.drawSvgPath(p, { x, y: top, borderColor: INK, borderWidth: 2, color: fill });
  };
  const wrap = (text, f, size, max, track = 0) => {
    const out = [];
    text.split('\n').forEach((para) => {
      let line = '';
      para.split(/\s+/).filter(Boolean).forEach((word) => {
        const next = line ? line + ' ' + word : word;
        if (wide(next, f, size, track) <= max) { line = next; return; }
        if (line) { out.push(line); line = ''; }
        /* A word longer than the line, like a web address, gets broken */
        while (wide(word, f, size, track) > max) { let n = word.length - 1; while (n > 1 && wide(word.slice(0, n), f, size, track) > max) n--; out.push(word.slice(0, n)); word = word.slice(n); }
        line = word;
      });
      out.push(line);
    });
    return out;
  };
  const mark = (x, yy, size) => { put('radcrafters', x, yy, logo, size, -size * 0.05); page.drawRectangle({ x: x + wide('radcrafters', logo, size, -size * 0.05) + size * 0.06, y: yy - size * 0.2, width: size * 0.56, height: size * 1.02, color: GREEN }); };
  const add = () => { page = doc.addPage([W, H]); y = H - 48; };

  /* First page: logo, title, and what this is at a glance */
  add();
  mark(L, y - 16, 21);
  const status = a.signed_name ? 'Signed ' + day(a.signed_at) : 'Ready to sign';
  put(status, R - wide(status, mono, 9.5), y - 13, mono, 9.5);
  y -= 64;
  wrap(a.title, bold, 50, R - L, -2.6).forEach((t) => { put(t, L - 2, y - 34, bold, 50, -2.6); y -= 48; });
  y -= 14;
  const half = (R - L - 6) / 2, cells = [['Client', client], ['Project', project]].map(([k, v]) => [k, wrap(v, bold, 15, half - 36, -0.4)]);
  const tall = 46 + Math.max(...cells.map((c) => c[1].length)) * 18;
  cells.forEach(([k, lines], i) => {
    const x = L + i * (half + 6);
    box(x, y, half, tall);
    put(k, x + 18, y - 23, mono, 9);
    lines.forEach((t, n) => put(t, x + 18, y - 43 - n * 18, bold, 15, -0.4));
  });
  y -= tall + 24;

  /* Measured first, so the last section can stay with them */
  const plainFont = (t) => ([...t].every((c) => knownMono.has(c.codePointAt(0))) ? mono : sans);
  const who = [['For ' + client, a.signed_name, a.signed_at], ['For Radcrafters LLC', a.from_name, a.from_at]].map(([k, n, t]) => ({ k: wrap(k, mono, 9, half - 36), n: wrap(n || 'Not signed yet', n ? bold : sans, n ? 21 : 13, half - 36, n ? -0.8 : 0), done: !!n, t: n ? 'Signed online, ' + day(t) : '' }));
  const sh = 54 + Math.max(...who.map((w) => w.k.length * 12 + w.n.length * 23));
  const record = a.signed_name ? [`${a.signed_name} signed as ${a.signed_email} and agreed to this statement: “${a.consent}”`, 'Fingerprint of these words: ' + a.hash] : ['Fingerprint of these words: ' + a.hash];
  const small = record.map((t) => ({ f: plainFont(t), lines: wrap(t, plainFont(t), 7.5, R - L) })), rh = small.reduce((n, l) => n + l.lines.length * 11 + 5, 0), signRoom = sh + rh + 14;

  /* The words: headings on the left, what they mean on the right, like the site */
  const SIZE = 10.5, LEAD = 15, room = R - COL;
  const parts = a.body.split(/\n{2,}/).reduce((all, chunk) => {
    const m = /^# (.*)\n?([\s\S]*)$/.exec(chunk);
    if (m) all.push({ head: m[1], text: m[2] ? [m[2]] : [] });
    else if (all.length) all[all.length - 1].text.push(chunk); else all.push({ head: '', text: [chunk] });
    return all;
  }, []);
  parts.forEach((s, n) => {
    const lead = !s.head, x = lead ? L : COL, size = lead ? 13.5 : SIZE, step = lead ? 20 : LEAD;
    const head = s.head ? wrap(s.head, bold, 12.5, COL - L - 18, -0.3) : [];
    const lines = s.text.flatMap((t, i) => (i ? [null] : []).concat(wrap(t, sans, size, lead ? R - L : room)));
    const need = Math.max(head.length * 16, lines.reduce((sum, t) => sum + (t === null ? 7 : step), 0)) + 24;
    /* Keep a section whole when it fits on a page, and never leave the signatures alone on one */
    const tail = n === parts.length - 1 ? signRoom : 0;
    if (y - need - tail < FLOOR && need + tail < H - 54 - FLOOR) add();
    if (!lead) { rule(y); y -= 20; }
    const top = y;
    head.forEach((t, i) => put(t, L, top - i * 16, bold, 12.5, -0.3));
    lines.forEach((t) => {
      if (t === null) { y -= 7; return; }
      if (y < FLOOR) { add(); y -= 12; }
      put(t, x, y - (lead ? 4 : 0), sans, size); y -= step;
    });
    if (page && y > top - head.length * 16 && lines.length) y = Math.min(y, top - head.length * 16);
    y -= lead ? 14 : 4;
  });

  /* Signatures stay together, never split from each other */
  if (y - signRoom < FLOOR) add(); else y -= 4;
  who.forEach((w, i) => {
    const x = L + i * (half + 6);
    box(x, y, half, sh, w.done ? GREEN : undefined);
    let yy = y - 24;
    w.k.forEach((t) => { put(t, x + 18, yy, mono, 9); yy -= 12; });
    yy -= 14;
    w.n.forEach((t) => { put(t, x + 18, yy, w.done ? bold : sans, w.done ? 21 : 13, w.done ? -0.8 : 0); yy -= 23; });
    if (w.t) put(w.t, x + 18, y - sh + 17, sans, 9.5);
  });
  y -= sh + 16;
  small.forEach(({ f, lines }) => { lines.forEach((t) => { put(t, L, y, f, 7.5); y -= 11; }); y -= 5; });

  /* Every page says whose it is and where you are in it */
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    rule(54, L, 1.5);
    const count = `Page ${i + 1} of ${pages.length}`;
    let left = name;
    const nf = plainFont(name);
    while (wide(left, nf, 8.5) > R - L - 190) left = left.slice(0, -2).trimEnd() + '…';
    if (i) mark(L, 36, 10.5);
    put(left, i ? L + 92 : L, 36, nf, 8.5);
    put(count, R - wide(count, mono, 8.5), 36, mono, 8.5);
  });
  return doc.save();
}
