/* Light and dark mode, shared by every page and remembered between visits */
(() => {
  const root = document.documentElement, sw = document.getElementById('dark');
  const show = () => sw.setAttribute('aria-checked', String(root.dataset.theme === 'dark'));
  sw.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('rc-theme', root.dataset.theme); } catch (e) {}
    show();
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
