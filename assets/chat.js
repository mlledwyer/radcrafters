(() => {
  const box = document.getElementById('chat');
  /* Where answers are sent. Empty means preview: nothing is sent, and the chat says so. */
  const KEY = box.dataset.sitekey || '', ENDPOINT = KEY ? box.dataset.endpoint || '' : '';
  let token = '', widget = null, loading = null;
  /* Cloudflare Turnstile: a spam check that stays out of sight unless it needs a click. Loaded only when someone is about to send. */
  const load = () => loading || (loading = new Promise((ok, no) => {
    const t = document.createElement('script');
    t.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    t.onload = ok; t.onerror = () => { loading = null; t.remove(); no(new Error('blocked')); };
    document.head.append(t);
  }));
  const guard = (spot, err) => load().then(() => {
    if (!spot.isConnected) return;
    widget = turnstile.render(spot, { sitekey: KEY, theme: 'dark', appearance: 'interaction-only', callback: (t) => { token = t; if (s.busy === 'wait') { s.busy = false; send(); } }, 'expired-callback': () => { token = ''; }, 'error-callback': () => { token = ''; } });
  }).catch(() => { err.textContent = 'The spam check didn’t load. If you use an ad blocker, please allow this page and reload it.'; });
  const cats = {
    broken: { pick: 'Something’s broken', re: /brok|down|not work|n.t work|error|stopp|fail|crash/i, say: 'That’s stressful, especially when it’s something you count on. You don’t need to know why it’s broken.', ask: 'What happens when you try to use it?' },
    mess: { pick: 'Something’s a mess', re: /mess|chaos|disorgani|tangle/i, say: 'Messes usually build up a little at a time. They can be untangled the same way.', ask: 'What’s the part that drives you crazy?' },
    hand: { pick: 'We do it all by hand', re: /by hand|manual|every (day|week|month)|retyp|copy|paste/i, say: 'That adds up. If you can explain the steps, there’s a good chance something else can do them.', ask: 'Walk me through it. What do you do, start to finish?' },
    move: { pick: 'We need to move or switch something', re: /mov(e|ing)|switch|migrat|transfer/i, say: 'It feels scary because so much is attached to it. The trick is listing everything first, then moving it in the right order.', ask: 'What are you moving, and what are you afraid will break?' },
    make: { pick: 'We need something that doesn’t exist yet', re: /doesn.t exist|build|need a |need an |wish|new /i, say: 'I like these. You don’t need to know how it would work, just what you wish it did.', ask: 'If you had it tomorrow, what would it do for you?' },
    unknown: { pick: 'I don’t even know what to call it', re: /$^/, say: 'That’s fine. Figuring out what it is counts as my job.', ask: 'When did you last think, somebody needs to deal with this?' }
  };
  const touch = ['Website', 'Online store', 'Email', 'Domain', 'Spreadsheets', 'Another app', 'Not sure'];
  const when = { 'Yesterday': 'Understood. I’ll put that at the top.', 'In the next few weeks': 'Good. That gives us some room.', 'There’s a date': '', 'No rush, I’m just tired of it': 'Being tired of it is reason enough.' };
  const fresh = () => ({ a: [], long: false, stage: 'ask', draft: '', multi: [], needDate: false, error: '' });
  const s = { ...fresh(), name: '', email: '', site: '', trap: '', busy: false };

  const el = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const k in props) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), props[k]);
      else if (k === 'text') e.textContent = props[k];
      else e.setAttribute(k, props[k]);
    }
    e.append(...kids.filter(Boolean));
    return e;
  };
  const cat = () => {
    const t = s.a[0] || '', keys = Object.keys(cats);
    return cats[keys.find((k) => cats[k].pick === t) || ['hand', 'move', 'broken', 'mess', 'make'].find((k) => cats[k].re.test(t)) || 'unknown'];
  };
  const go = (next) => { Object.assign(s, next); render(true); };

  function answer(v) {
    if (!s.long && s.a.length === 4 && v === 'There’s a date' && !s.needDate) return go({ needDate: true, draft: '' });
    const a = s.a.concat(s.needDate ? 'There’s a date: ' + v : v);
    go({ a, draft: '', multi: [], needDate: false, stage: a.length >= (s.long ? 1 : 5) ? 'contact' : 'ask' });
  }
  function back() {
    const n = s.a.length;
    if (s.stage === 'review') go({ stage: 'contact', error: '' });
    else if (s.needDate) go({ needDate: false, draft: '' });
    else if (!n) go(fresh());
    else go({ a: s.a.slice(0, -1), stage: 'ask', draft: n === 2 || n === 4 || s.long ? s.a[n - 1] : '', multi: n === 3 ? s.a[2].split(', ') : [], error: '' });
  }
  const summary = () => (s.long ? ['The thing'] : ['What’s going on', cat().ask, 'What it touches', 'What would be different', 'Off your mind by']).map((k, i) => [k, s.a[i] || 'Skipped']);

  async function send() {
    if (s.busy === true) return;
    if (!ENDPOINT) return go({ stage: 'sent', error: '' });
    const btn = box.querySelector('.big'), err = box.querySelector('.err'), backBtn = box.querySelector('.bar button');
    const settle = (text) => { s.busy = false; btn.textContent = 'Hand it over'; if (backBtn) backBtn.hidden = false; err.textContent = text; };
    err.textContent = ''; btn.textContent = 'Handing it over'; if (backBtn) backBtn.hidden = true;
    if (!token) {
      if (s.busy === 'wait') return;
      s.busy = 'wait';
      setTimeout(() => { if (s.busy === 'wait') settle('The spam check is taking a while. If you see a box to tick, tick it, then try again.'); }, 12000);
      return;
    }
    s.busy = true;
    const mine = token; token = '';
    try {
      const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: s.name.trim(), email: s.email.trim(), site: s.site.trim(), answers: summary(), company: s.trap, token: mine }) });
      if (!r.ok) throw new Error(String(r.status));
      s.busy = false; go({ stage: 'sent' });
    } catch (e) {
      settle('That didn’t go through. Nothing is lost. Please try again.');
      try { turnstile.reset(widget); } catch (x) {}
    }
  }

  function render(focus) {
    const n = s.a.length, c = cat(), lines = [];
    const say = (t) => lines.push([t, '']), them = (t) => lines.push(['> ' + (t || 'Skipped'), 'me']);
    let picks = [];
    if (s.stage === 'review') say('Here’s what I’ll get. Anything you want to change?');
    else if (s.stage === 'sent' && ENDPOINT) {
      say('Got it, ' + s.name.trim() + '. You can put this one down now.');
      say('I’ll read it myself and write back to ' + s.email.trim() + '.');
    } else if (s.stage === 'sent') {
      say('This is a preview, so nothing was sent.');
      say('On the finished site, this is where it says: “Got it, ' + s.name.trim() + '. You can put this one down now.”');
    } else if (s.long) {
      say('Go for it. As messy as you like. Just leave out any passwords.');
      if (n) { them(s.a[0]); say('Thank you. That’s plenty to start with.'); }
    } else {
      say('Hi. You’re in the right place, even if you can’t quite explain it yet.');
      say('What’s going on?');
      if (!n) picks = Object.values(cats).map((k) => k.pick);
      if (n > 0) { them(s.a[0]); say(c.say); say(c.ask); }
      if (n > 1) { them(s.a[1]); say('Thank you. That helps a lot.'); say('What does it touch? Pick as many as you like.'); if (n === 2) picks = touch; }
      if (n > 2) { them(s.a[2]); say(s.a[2] === 'Not sure' ? 'Not sure is a fine answer. I’ll find out.' : 'Got it.'); say('If I handed it back finished, what would be different for you?'); }
      if (n > 3) { them(s.a[3]); say(s.a[3] ? 'Then that’s what done means.' : 'No problem. We can work that out together.'); say('Last one. When do you want this off your mind?'); if (n === 4 && !s.needDate) picks = Object.keys(when); }
      if (s.needDate) { them('There’s a date'); say('Good to know. When is it?'); }
      if (n > 4) { them(s.a[4]); say(when[s.a[4]] || 'Got it. I’ll keep that in mind from the start.'); }
    }
    if (s.stage === 'contact') say('Who am I writing back to?');

    const asking = s.stage === 'ask', many = asking && !s.long && n === 2, writing = asking && (s.long || n === 1 || n === 3);
    const log = el('div', { class: 'log', role: 'log', 'aria-label': 'Conversation', tabindex: '0' }, ...lines.map(([t, k]) => el('p', { class: k, text: t })));
    if (s.stage === 'review') {
      const who = [s.name, s.email, s.site].map((x) => x.trim()).filter(Boolean).join(', ');
      log.append(el('dl', {}, ...summary().concat([['Write back to', who]]).map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v })))));
    }
    const progress = s.stage === 'sent' ? (ENDPOINT ? 'Handed over' : 'Preview only') : s.stage === 'review' ? 'Look it over' : s.stage === 'contact' ? 'Almost done' : s.long ? 'In your own words' : 'Question ' + (n + 1) + ' of 5';
    const canBack = s.stage !== 'sent' && (n || s.long);
    const parts = [el('div', { class: 'bar' }, el('span', { text: progress }), canBack ? el('button', { type: 'button', class: 'plain', text: 'Go back', onclick: back }) : null), log];

    const next = el('button', { type: 'button', class: 'send', onclick: () => answer(s.multi.length ? touch.filter((x) => s.multi.includes(x)).join(', ') : 'Not sure') });
    if (picks.length) {
      const btns = picks.map((label) => el('button', { type: 'button', text: label, onclick: () => {
        if (!many) return answer(label);
        s.multi = s.multi.includes(label) ? s.multi.filter((x) => x !== label) : label === 'Not sure' ? [label] : s.multi.filter((x) => x !== 'Not sure').concat(label);
        mark();
      } }));
      const mark = () => {
        btns.forEach((b) => b.setAttribute('aria-pressed', String(s.multi.includes(b.textContent))));
        next.textContent = s.multi.length ? 'Next' : 'Not sure, keep going';
      };
      if (many) mark();
      parts.push(el('div', { class: 'picks', role: 'group', 'aria-label': 'Quick answers' }, ...btns));
    }
    const submit = (e) => { e.preventDefault(); const v = s.draft.trim(); if (v) answer(v); };
    const type = (k) => (e) => { s[k] = e.target.value; };
    if (writing) {
      const t = el('textarea', { rows: s.long ? 10 : 4, maxlength: 4000, 'aria-label': s.long ? 'Write it all out' : 'Your answer', placeholder: s.long ? 'Start anywhere' : n === 1 ? 'As messy as you like. No passwords, please.' : 'Type here', oninput: type('draft') });
      t.value = s.draft;
      parts.push(el('form', { class: 'long', onsubmit: submit }, t, el('button', { class: 'send', text: 'Next' })));
    } else if (asking && !many) {
      const i = el('input', { type: 'text', maxlength: 500, 'aria-label': 'Your answer', placeholder: picks.length ? 'or type it' : 'Type here', oninput: type('draft') });
      i.value = s.draft;
      parts.push(el('form', { class: 'line', onsubmit: submit }, el('label', {}, el('span', { 'aria-hidden': 'true', text: '>' }), i), el('button', { class: 'send', text: 'Next' })));
    }
    if (many) parts.push(next);
    if (s.stage === 'contact') {
      const field = (label, k, props) => { const i = el('input', { maxlength: 200, ...props, oninput: type(k) }); i.value = s[k]; return el('label', {}, label, i); };
      const err = el('p', { class: 'err', role: 'alert' });
      const check = (e) => {
        e.preventDefault();
        if (!s.name.trim()) err.textContent = 'What should I call you?';
        else if (!/^\S+@\S+\.\S+$/.test(s.email.trim())) err.textContent = 'That email doesn’t look quite right.';
        else go({ stage: 'review', error: '' });
      };
      parts.push(el('form', { class: 'who', novalidate: '', onsubmit: check },
        el('div', { class: 'two' }, field('Your name', 'name', { type: 'text', autocomplete: 'name' }), field('Your email', 'email', { type: 'email', autocomplete: 'email' })),
        field('Your website, if you have one', 'site', { type: 'text', inputmode: 'url', autocomplete: 'url' }),
        el('div', { class: 'trap', 'aria-hidden': 'true' }, el('input', { type: 'text', tabindex: '-1', autocomplete: 'off', oninput: type('trap') })),
        err, el('button', { class: 'send', text: 'Look it over' })));
    }
    if (s.stage === 'review') {
      const err = el('p', { class: 'err', role: 'alert' }), spot = el('div', {});
      parts.push(err, spot, el('button', { type: 'button', class: 'send big', text: 'Hand it over', onclick: send }));
      if (ENDPOINT) { token = ''; setTimeout(() => guard(spot, err)); }
    }
    const way = asking && !n && !s.long ? ['I’d rather just write it all out', () => go({ ...fresh(), long: true })]
      : asking && !s.long && n === 3 ? ['Skip this one', () => answer('')]
      : s.stage === 'sent' ? ['Hand over something else', () => go(fresh())] : null;
    if (way) parts.push(el('button', { type: 'button', class: 'plain way', text: way[0], onclick: way[1] }));
    box.replaceChildren(...parts);
    log.scrollTop = s.stage === 'review' ? 0 : log.scrollHeight;
    if (focus) log.focus({ preventScroll: true });
  }
  render(false);
})();
