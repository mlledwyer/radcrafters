/* Light and dark mode. Follows the visitor's own setting until they use the switch, which is remembered. */
(() => {
  const root = document.documentElement, sw = document.getElementById('dark'), sys = matchMedia('(prefers-color-scheme: dark)');
  const own = () => (sys.matches ? 'dark' : 'light');
  const show = () => sw.setAttribute('aria-checked', String(root.dataset.theme === 'dark'));
  sw.addEventListener('click', () => {
    const next = root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    /* Back to matching their setting? Then go back to following it. */
    try { if (next === own()) localStorage.removeItem('rc-theme'); else localStorage.setItem('rc-theme', next); } catch (e) {}
    show();
  });
  sys.addEventListener('change', () => {
    let kept = null;
    try { kept = localStorage.getItem('rc-theme'); } catch (e) {}
    if (!kept) { root.dataset.theme = own(); show(); }
  });
  show();
})();

/* Colorway picker: a tab on the right edge, also remembered. Green is the default, so it needs no attribute. */
(() => {
  const root = document.documentElement;
  const ways = [['green', 'Neon green', '#39FF14'], ['pink', 'Hot pink', '#D6006C'], ['violet', 'Electric violet', '#5B21FF'], ['red', 'Red', '#C92A12']];
  const box = document.createElement('div');
  box.className = 'cw';
  box.innerHTML = '<button type="button" aria-expanded="false" aria-controls="ways" title="Pick a color"><i></i></button><fieldset id="ways" hidden><legend>Pick a color</legend>' +
    ways.map(([k, n, c]) => `<label><input type="radio" name="way" value="${k}"><i style="--c:${c}"></i><span>${n}</span></label>`).join('') + '</fieldset>';
  document.body.append(box);
  const tab = box.firstChild, panel = box.lastChild;
  const now = () => ways.find((w) => w[0] === root.dataset.color) || ways[0];
  const show = () => {
    const w = now();
    tab.setAttribute('aria-label', `Pick a color. Now: ${w[1]}`);
    panel.querySelector(`[value=${w[0]}]`).checked = true;
  };
  const open = (on) => { panel.hidden = !on; tab.setAttribute('aria-expanded', String(on)); };
  tab.addEventListener('click', () => open(panel.hidden));
  panel.addEventListener('change', (e) => {
    const k = e.target.value;
    if (k === 'green') delete root.dataset.color; else root.dataset.color = k;
    try { localStorage.setItem('rc-color', k); } catch (x) {}
    show();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { open(false); tab.focus(); } });
  document.addEventListener('pointerdown', (e) => { if (!box.contains(e.target)) open(false); });
  show();
})();

/* The footer year follows the visitor's own clock, but never goes back before 2026 */
document.querySelectorAll('.yr').forEach((y) => { y.textContent = Math.max(2026, new Date().getFullYear()); });

/* Time: the logo's greeting, the clock in the footer, and both clocks beside the five questions.
   Read from the visitor's device. Nothing is looked up or sent. */
(() => {
  const LA = 'America/Los_Angeles';
  const clock = (d, zone) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  /* How far ahead of Long Beach the visitor is, in minutes */
  const stamp = (d, zone) => {
    const p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(d).forEach((x) => { p[x.type] = +x.value; });
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60000;
  };
  const say = (mins) => {
    const m = ((mins % 1440) + 1440) % 1440, h = Math.floor(m / 60), r = m % 60;
    if (!r && h === 12) return 'noon';
    if (!r && h === 0) return 'midnight';
    return (h % 12 || 12) + (r ? ':' + String(r).padStart(2, '0') : '') + (h < 12 ? ' AM' : ' PM');
  };
  const greet = (h) => (h < 5 || h >= 22 ? 'Up late?' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');
  const box = document.getElementById('clock');
  let was = '';
  function tick() {
    const d = new Date(), hello = ' ' + greet(d.getHours());
    document.querySelectorAll('.logo em').forEach((e) => { if (e.textContent !== hello) { e.textContent = hello; e.style.setProperty('--n', hello.length); } });
    document.querySelectorAll('.here').forEach((e) => { e.textContent = clock(d, LA) + ' in Long Beach, CA'; });
    if (!box) return;
    const ahead = stamp(d) - stamp(d, LA), mine = clock(d, LA), yours = clock(d);
    if (was === mine + yours) return;
    was = mine + yours;
    const cells = ahead ? [['Long Beach', mine], ['You', yours]] : [['Long Beach, same as you', mine]];
    const dl = document.createElement('dl');
    cells.forEach(([k, v]) => {
      const w = document.createElement('div'), t = document.createElement('dt'), x = document.createElement('dd');
      t.textContent = k; x.textContent = v; w.append(t, x); dl.append(w);
    });
    const p = document.createElement('p');
    p.textContent = 'I’m usually around 9 to 5 on weekdays' + (ahead ? `, which is ${say(540 + ahead)} to ${say(1020 + ahead)} your time` : '') + '. Write any time.';
    box.replaceChildren(dl, p);
  }
  try { tick(); setInterval(tick, 5000); } catch (e) {}
})();
