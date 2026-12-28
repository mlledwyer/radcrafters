/* Sign-in: an email, then the six-digit code sent to it. The Worker does all the checking. */
(() => {
  const $ = (id) => document.getElementById(id), mail = $('mail'), code = $('code');
  const say = (form, t) => { form.querySelector('.err').textContent = t; };
  const inside = (owner) => location.replace(owner ? 'desk.html' : 'project.html');
  let ticket = '', pass = '', waiting = null, widget = null, loading = null;

  /* Came from the button in an email? That signs them in. Already signed in? Go straight there. */
  mail.hidden = true; $('wait').hidden = false;
  const key = (/^#k=([0-9a-f]{64})$/.exec(location.hash) || [])[1];
  (async () => {
    let spent = false;
    if (key) {
      history.replaceState(null, '', location.pathname);
      $('wait').textContent = 'One second. Letting you in.';
      const r = await call('/link', { k: key });
      if (r.ok) return location.replace('project.html' + (/^[0-9a-f]+$/.test(r.project || '') ? '?p=' + r.project + '#agreement' : ''));
      spent = true;
    }
    const me = await call('/me');
    if (me.ok) return inside(me.owner);
    $('wait').hidden = true; mail.hidden = false;
    if (spent) say(mail, 'That link has already been used, or it’s too old. Type your email and I’ll send you a code instead.');
  })();

  /* Cloudflare Turnstile keeps bots from sending codes. Out of sight unless it needs a click. */
  const guard = () => loading || (loading = new Promise((ok, no) => {
    const t = el('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit' });
    t.onload = ok; t.onerror = () => { loading = null; t.remove(); no(new Error('blocked')); };
    document.head.append(t);
  }).then(() => {
    widget = turnstile.render($('guard'), { sitekey: TURNSTILE, theme: 'dark', appearance: 'interaction-only',
      callback: (t) => { pass = t; if (waiting) waiting(); }, 'expired-callback': () => { pass = ''; }, 'error-callback': () => { pass = ''; } });
  }));
  const checked = () => new Promise((ok, no) => {
    if (pass) return ok();
    const t = setTimeout(() => { waiting = null; no(new Error('slow')); }, 15000);
    waiting = () => { clearTimeout(t); waiting = null; ok(); };
  });
  $('email').addEventListener('focus', () => guard().catch(() => {}));

  let busy = false;
  mail.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const v = $('email').value.trim(), btn = mail.querySelector('.go2');
    if (!/^\S+@\S+\.\S+$/.test(v)) return say(mail, 'That email doesn’t look quite right.');
    busy = true; say(mail, ''); btn.textContent = 'Sending it';
    let problem = '';
    try {
      await guard(); await checked();
      const mine = pass; pass = '';
      const r = await call('/code', { email: v, token: mine });
      turnstile.reset(widget);
      if (r.ok) {
        ticket = r.ticket;
        $('sent').textContent = 'If ' + v + ' is set up as a client, a code is on its way. It works for 10 minutes.';
        $('digits').value = ''; say(code, ''); mail.hidden = true; code.hidden = false; $('digits').focus();
      } else problem = r.wait ? 'That’s a lot of codes in a short time. Please use the newest one, or try again in an hour.' : r.check ? 'The spam check didn’t pass. Please try again.' : r.off ? 'Sign-in isn’t switched on yet. Please write to me instead.' : 'That didn’t go through. Please try again. (' + (r.status || 'no connection') + ')';
    } catch (x) {
      problem = x.message === 'slow' ? 'The spam check is taking a while. If you see a box to tick, tick it, then try again.' : 'The spam check didn’t load. If you use an ad blocker, please allow this page and reload it.';
    }
    say(mail, problem); btn.textContent = 'Send me a code'; busy = false;
  });

  code.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const v = $('digits').value.replace(/\D/g, '');
    if (v.length !== 6) return say(code, 'It should be six numbers.');
    busy = true; say(code, '');
    const r = await call('/enter', { ticket, code: v });
    busy = false;
    if (r.ok) return inside(r.owner);
    if (r.over || r.left === 0) say(code, 'That code won’t work anymore. Start over below to get a new one.');
    else if (r.left) say(code, 'That’s not it. Check the newest email from me. ' + (r.left === 1 ? 'One try left.' : r.left + ' tries left.'));
    else say(code, 'That didn’t go through. Please try again. (' + (r.status || 'no connection') + ')');
    $('digits').select();
  });
  $('other').addEventListener('click', () => { code.hidden = true; mail.hidden = false; ticket = ''; say(code, ''); $('email').focus(); });
})();
