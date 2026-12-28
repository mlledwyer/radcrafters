/* Sample only: nothing here signs, sends or charges anything. */
(() => {
  const q = (s) => document.querySelector(s), note = q('#note');
  let timer;
  document.addEventListener('click', (e) => {
    if (!e.target.closest('a[href="#paper"], button[type="button"]')) return;
    e.preventDefault();
    note.textContent = 'This is a sample, so that one doesn’t do anything yet.';
    note.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { note.hidden = true; }, 4000);
  });
  const form = q('form[data-sign]');
  if (form) form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = q('[data-name]').value.trim(), err = q('[role=alert]');
    if (!q('[data-ok]').checked) err.textContent = 'Please check the box first.';
    else if (name.length < 3) err.textContent = 'Type your full name to sign.';
    else {
      q('[data-signedname]').textContent = name;
      document.querySelectorAll('[data-when]').forEach((x) => { x.hidden = x.dataset.when !== 'signed'; });
    }
  });
})();
