(() => {
  const root = document.documentElement, $ = (id) => document.getElementById(id);

  /* dark mode */
  const sw = $('dark');
  const show = () => sw.setAttribute('aria-checked', String(root.dataset.theme === 'dark'));
  sw.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('rc-theme', root.dataset.theme); } catch (e) {}
    show();
  });
  show();

  /* marquee */
  const mqs = $('mqs'), mqb = $('mqb');
  mqb.addEventListener('click', () => { mqb.textContent = mqs.classList.toggle('held') ? 'Keep scrolling' : 'Pause'; });

  /* wires and typing panel */
  const jobs = [
    { label: 'Office email', result: 'Working', ask: 'our email is a mess', say: ['Looking at how it’s set up.', 'Three old accounts and one wrong setting.', 'Fixed. Everyone’s mail is arriving.'] },
    { label: 'Checkout', result: 'Working', ask: 'nobody can check out', say: ['Trying it the way a customer would.', 'Shipping was never switched on.', 'Fixed. Orders are going through.'] },
    { label: 'Domain', result: 'Moved', ask: 'we’re scared to switch domains', say: ['Listing everything attached to it.', 'Moving it all in the right order.', 'Moved. Nothing went missing.'] },
    { label: 'Passwords', result: 'Yours', ask: 'the person with the passwords left', say: ['Finding every account.', 'Putting them in your name.', 'Done. You have the keys.'] },
    { label: 'Weekly report', result: 'Automatic', ask: 'we do this by hand every week', say: ['Watching how you do it now.', 'Building something that does it for you.', 'Done. It runs without you.'] }
  ];
  const paths = [
    [0,60,140,60,110,330,230,290,170,40,280,70,350,240,450,180],
    [0,120,110,120,170,20,250,130,130,300,240,320,370,60,450,60],
    [0,180,90,180,70,40,190,60,310,330,210,250,350,300,450,300],
    [0,240,130,240,150,90,110,160,290,200,310,90,380,120,450,120],
    [0,300,70,300,230,340,270,220,140,110,230,160,370,240,450,240]
  ];
  const len = (j) => j.ask.length * 55 + 500 + j.say.length * 1100 + 1500;
  const total = jobs.reduce((n, j) => n + len(j), 0) + 100;
  const typedEl = $('typed'), cur = $('cur'), says = $('says'), ctl = $('ctl');
  const W = jobs.map((j, i) => {
    const y = paths[i][1] / 360 * 100;
    const l = document.createElement('span'), o = document.createElement('div');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    l.textContent = j.label;
    l.style.top = o.style.top = `calc(${y}% - 12px)`;
    o.append(document.createElement('i'), document.createElement('span'));
    o.lastChild.textContent = j.result;
    p.setAttribute('stroke-width', 3);
    p.setAttribute('vector-effect', 'non-scaling-stroke');
    $('labels').append(l); $('outs').append(o); $('wsvg').append(p);
    return { l, o, p };
  });
  let raf = 0, sayKey = '', over = false;

  function draw(t) {
    over = t >= total;
    let at = 0, typed = '', lines = [], blink = true;
    jobs.forEach((j, i) => {
      const local = t - at, L = len(j);
      if (local >= 0 && local < L) {
        typed = j.ask.slice(0, Math.floor(local / 55));
        if (typed.length === j.ask.length) blink = false;
        const since = local - j.ask.length * 55 - 500;
        lines = j.say.filter((x, k) => since >= k * 1100);
      }
      const raw = Math.max(0, Math.min(1, (local - (L - 1500) + 1100) / 900));
      const p = raw * raw * (3 - 2 * raw), y = paths[i][1], ok = p >= 1;
      const n = paths[i].map((v, k) => k % 2 ? v + (y - v) * p : v);
      const c = ok ? 'var(--ink)' : 'var(--red)', w = W[i];
      w.p.setAttribute('d', 'M' + n.slice(0, 2).join(' ') + 'C' + n.slice(2, 8).join(' ') + 'S' + n.slice(8, 12).join(' ') + 'S' + n.slice(12).join(' '));
      w.p.style.stroke = c;
      w.l.style.color = c;
      w.o.firstChild.style.borderTop = ok ? '3px solid var(--ink)' : '3px dotted var(--faint)';
      w.o.lastChild.style.visibility = ok ? '' : 'hidden';
      at += L;
    });
    if (over) { typed = 'anything else you’ve been dreading?'; lines = []; }
    typedEl.textContent = typed;
    cur.hidden = !blink;
    const key = lines.join('|');
    if (key !== sayKey) {
      sayKey = key;
      says.replaceChildren(...lines.map((x) => { const p = document.createElement('p'); p.textContent = x; return p; }));
    }
    ctl.textContent = over ? 'Play it again' : 'Skip to the end';
  }
  const finish = () => { cancelAnimationFrame(raf); draw(total); };
  function play() {
    cancelAnimationFrame(raf);
    const s = performance.now();
    const step = (now) => { const t = Math.max(0, now - s); draw(t); if (t < total) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  }
  ctl.addEventListener('click', () => over ? play() : finish());
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  calm.addEventListener('change', () => { if (calm.matches) finish(); });
  calm.matches ? finish() : play();
})();
