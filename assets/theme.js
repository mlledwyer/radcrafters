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
