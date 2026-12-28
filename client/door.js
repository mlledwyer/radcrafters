/* Preview only: no email is sent and any six numbers work. The real check has to happen on a server. */
(() => {
  const $ = (id) => document.getElementById(id), mail = $('mail'), code = $('code');
  mail.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('email').value.trim(), err = mail.querySelector('.err');
    if (!/^\S+@\S+\.\S+$/.test(v)) { err.textContent = 'That email doesn’t look quite right.'; return; }
    err.textContent = '';
    $('sent').textContent = 'If ' + v + ' has a project with me, a code is on its way. It works for 10 minutes.';
    mail.hidden = true; code.hidden = false; $('digits').focus();
  });
  code.addEventListener('submit', (e) => {
    e.preventDefault();
    if (/^\d{6}$/.test($('digits').value.replace(/\s/g, ''))) location.href = 'start.html';
    else code.querySelector('.err').textContent = 'It should be six numbers.';
  });
  $('other').addEventListener('click', () => { code.hidden = true; mail.hidden = false; $('digits').value = ''; code.querySelector('.err').textContent = ''; $('email').focus(); });
})();
