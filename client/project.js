/* A client's project page: a short menu, and one thing at a time. What's here comes from the Worker, and only for someone who is signed in. */
(() => {
  const app = document.getElementById('app'), ME = 'shannon@radcrafters.com';
  const asked = new URLSearchParams(location.search).get('client');
  let d = null, which = 0, checking = new URLSearchParams(location.search).get('paid'), wanted = new URLSearchParams(location.search).get('p');

  const AT = { agreement: 0, work: 1, try: 2, handoff: 3 }, NOW = ['Agreement', 'The work', 'Pre-Handoff Validation', 'Final Handoff'];
  const sec = (title, ...body) => el('section', { class: 'col' }, title ? el('h3', { text: title }) : null, ...body);
  const table = (label, heads, rows) => el('div', { class: 'wide' }, el('table', { 'aria-label': label }, el('thead', {}, el('tr', {}, heads.map((h) => el('th', { scope: 'col', text: h })))),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c, i) => el(i ? 'td' : 'th', { scope: i ? null : 'row', text: c || '' })))))));
  function agreement(p, at) {
    const g = p.data.deal, rows = [['What I’ll do', g.what], ['What “done” means', g.done], ['What it costs', g.cost], ['If something breaks', g.fix], ['Who owns it', g.own]].filter((r) => r[1]);
    const open = waiting(p), done = p.papers.filter((a) => a.status === 'signed');
    return [
      at === 0 && !done.length ? ['Let’s get this off your mind.', open ? 'Here’s what we talked about, in writing. Take your time, and tell me if anything looks off.' : 'Here’s the short version of what we talked about. If anything looks off, tell me and I’ll fix it.'] : ['What we agreed.', 'It stays here, so neither of us has to remember.'],
      p.payments.length ? payments(p, at, !!done.length) : null,
      open ? signing(p, open) : null,
      done.length ? sec('Signed', done.map((a) => [el('p', { text: `${a.title}. Signed by ${a.signed_name} on ${day(a.signed_at)}. This is the one that counts.` }), el('details', { class: 'more' }, el('summary', { text: 'Read it' }), paper(a, d.client.name)), el('p', {}, printer(a, d.client.name, p.title))])) : null,
      p.valid ? sec('Validated', el('p', { text: 'Confirmed by ' + p.valid.who + ' on ' + day(p.valid.at) + ': “' + p.valid.words + '”' })) : null,
      sec('The short version', rows.length ? el('dl', { class: 'deal' }, rows.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v })))) : el('p', { text: 'I’m still writing this up. I’ll let you know when it’s ready.' }))
    ];
  }

  /* What's owed and what's paid. The button goes to Stripe's own checkout, so card numbers never touch this site. */
  function payments(p, at, signed, only) {
    const lead = !d.owner && d.me.role === 'lead', whose = d.people.filter((x) => x.role === 'lead').map((x) => x.name).join(' or ');
    const box = el('section', { class: 'col', id: 'pay' }, el('h3', { text: 'Payments' }));
    if (d.stripe === 'test') box.append(el('p', { class: 'strip2', text: 'Test mode. No real money moves.' }));
    box.append(el('ul', { class: 'pays' }, (only || p.payments).map((m) => {
      const early = m.due === 'works' && at < 2, words = m.status === 'paid' ? 'Paid ' + day(m.paid_at) : m.status === 'refunded' ? 'Refunded' : m.status === 'processing' ? 'On its way from your bank. This usually takes a few business days.' : early ? 'Due when it works' : !signed ? 'Sign first, then pay' : 'Ready to pay';
      const btn = m.status === 'due' && !early && signed && lead && d.stripe && d.stripe !== 'off' ? el('button', { type: 'button', class: 'act', text: 'Pay ' + dollars(m.cents), onclick: async () => {
        btn.disabled = true; btn.textContent = 'One second';
        const r = await call('/pay', { payment: m.id });
        if (r.ok && /^https:\/\//.test(r.url)) { location.href = r.url; return; }
        btn.disabled = false; btn.textContent = 'Pay ' + dollars(m.cents);
        if (gone(r)) return;
        if (r.done) { checking = m.id; check(); } else note(r.off ? 'Online payment isn’t switched on yet. I’ll send you the details.' : OOPS);
      } }) : null;
      return el('li', {}, el('div', {}, el('b', { text: m.label }), el('span', { text: words }), m.failed && m.status === 'due' ? el('span', { class: 'hot', text: 'Your bank payment didn’t go through. Please try again, or write to me.' }) : null), el('strong', { text: dollars(m.cents) }),
        el('div', { class: 'end' }, btn, (m.status === 'paid' || m.status === 'refunded') && m.how === 'stripe' ? el('button', { type: 'button', class: 'plain', text: 'See the receipt', onclick: () => openReceipt(m.id) }) : null));
    })));
    const due = p.payments.some((m) => m.status === 'due');
    if (due && !lead) box.append(el('p', { class: 'fine', text: whose + ' can pay this.' }));
    else if (due) box.append(el('p', { class: 'fine', text: 'You’ll pay on Stripe’s secure page. I never see your card or bank number.' }));
    return box;
  }

  /* Back from checkout: wait for Stripe to confirm, then say so */
  async function check() {
    const id = checking; checking = null;
    at = 'agreement'; history.replaceState(null, '', location.pathname + (asked ? '?client=' + encodeURIComponent(asked) : '') + '#agreement');
    note('Checking your payment.');
    for (let i = 0; i < 6; i++) {
      const r = await call('/paid', { payment: id });
      if (gone(r)) return;
      if (r.ok && r.now !== 'due') { await get(); note(r.now === 'processing' ? 'Thank you. It’s on its way from your bank.' : 'Paid. Thank you.'); return; }
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    await get(); note('It isn’t showing as paid yet. If you did pay, this page will catch up by itself.');
  }

  /* The full agreement, then the signature. Only people who can sign for the business get the form. */
  function signing(p, a) {
    const box = el('section', { class: 'col', id: 'sign' }, el('h3', { text: 'The agreement' }), paper(a, d.client.name), el('p', {}, printer(a, d.client.name, p.title)));
    if (d.owner || d.me.role !== 'lead') {
      const who = d.people.filter((x) => x.role === 'lead').map((x) => x.name).join(' or ');
      box.append(el('p', { class: 'strip2', text: who + ' can sign this one.' }));
      return box;
    }
    const ok = el('input', { type: 'checkbox' }), name = el('input', { type: 'text', autocomplete: 'name', maxlength: 120 }), err = el('p', { class: 'err', role: 'alert' }), btn = el('button', { class: 'act', text: 'Sign it' });
    box.append(el('form', { class: 'signs', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!ok.checked) { err.textContent = 'Please check the box first.'; return; }
      if (!/\p{L}.*\p{L}/u.test(name.value)) { err.textContent = 'Type your full name to sign.'; return; }
      btn.disabled = true; btn.textContent = 'Signing';
      const r = await call('/sign', { id: a.id, hash: a.hash, name: name.value, agree: true });
      btn.disabled = false; btn.textContent = 'Sign it';
      if (r.ok) { at = 'turn'; history.replaceState(null, '', '#turn'); await get(); scrollTo(0, 0); note('Signed. We’ll both get a copy by email.'); }
      else if (r.changed) { await get(); note('This agreement changed while you were reading it. Please look over the newest one.'); }
      else if (!gone(r)) err.textContent = OOPS;
    } }, el('label', { class: 'tick' }, ok, el('span', { text: a.consent })), el('label', {}, 'Type your full name to sign', name), err, btn,
    el('p', { class: 'fine' }, 'We’ll both get a copy by email. Want to change something, or sign on paper instead? ', el('a', { href: writeTo(ME, 'The agreement for ' + p.title), text: 'Just tell me.' }))));
    return box;
  }

  /* ---------- The list we both work from ---------- */
  const waiting = (p) => p.papers.find((a) => a.status === 'sent');
  const lead = () => d.owner || d.me.role === 'lead';
  /* What counts as new is measured from when they opened the page, so a note doesn't disappear while they're reading it */
  const since = {}, unread = (p, i) => { const c = i.comments[i.comments.length - 1]; return !d.owner && !d.old && c && c.owner && c.at > since[p.id]; };
  const can = () => !d.owner && !d.old, mine = (c) => !c.owner && d.me && c.who === d.me.name;
  const act = async (body, id, done) => {
    const r = await call('/item', body);
    if (r.ok) { await get(); backTo(id || r.id); if (done) note(done); return null; }
    if (r.late || r.status === 404) { await get(); note('That one just changed. Here’s where it is now.'); return null; }
    return r;
  };
  const row = (p, i, main, more) => {
    const w = can() ? writer('say:' + i.id, { open: i.comments.length ? 'Write back' : 'Comment', label: 'Your comment', send: 'Send it', run: (text) => act({ act: 'say', id: i.id, text }, i.id, 'Sent.') }) : { btn: null, form: null };
    return el('li', { class: 'item', id: 'i-' + i.id, tabindex: '-1' }, main, talk(i, mine, d.owner ? null : since[p.id]), w.btn || more ? el('div', { class: 'acts' }, w.btn, more) : null, w.form);
  };
  const lines = (items) => el('ul', { class: 'items' }, items);
  const need = (p, i) => {
    const done = i.status === 'done', who = done ? el('p', { class: 'byline', text: (i.kind === 'ask' && i.answer ? 'Answered by ' : 'Checked off by ') + (mine({ who: i.done_by }) ? 'you' : i.done_by) + ', ' + short(i.done_at) }) : null;
    if (i.kind === 'ask') {
      const w = can() && writer('answer:' + i.id, { always: !done, open: done && i.answer ? 'Change the answer' : null, value: i.answer, label: i.text, send: done ? 'Save it' : 'Send your answer', run: (text) => act({ act: 'answer', id: i.id, text }, i.id, 'Got it. Thank you.') });
      return row(p, i, [el('p', { class: 'what', text: i.text }), i.answer ? el('p', { class: 'keep said' }, linked(i.answer)) : null, who, w ? w.form : null], w ? w.btn : null);
    }
    const box = el('input', { type: 'checkbox', checked: done, disabled: !can(), onchange: async () => {
      box.disabled = true;
      const r = await act({ act: box.checked ? 'tick' : 'untick', id: i.id }, i.id, done ? 'Back on your list.' : 'Checked off. You’ll find it in Project tasks, under Complete.');
      if (r) { box.disabled = false; box.checked = done; if (!gone(r)) note(OOPS); }
    } });
    return row(p, i, [el('label', { class: 'need' }, box, el('span', { text: i.text })), who]);
  };
  const request = (p, i) => {
    const back = i.comments.some((c) => c.owner), words = i.status === 'extra' ? 'This one’s extra. You’ll get a price before I start.' : i.status === 'closed' ? 'Answered' : back ? 'I wrote back' : 'I’ll get back to you';
    return row(p, i, [el('p', { class: 'what keep' }, linked(i.text)), el('p', { class: 'byline', text: (mine({ who: i.asked_by }) ? 'You' : i.asked_by) + ', ' + short(i.created) + '. ' + words })],
      can() && i.status === 'request' && !back ? sure('Take it back', 'Yes, take it back', async () => { const r = await act({ act: 'drop', id: i.id }, null, 'Taken back.'); if (r && !gone(r)) note(OOPS); }) : null);
  };
  const doing = (p, i) => row(p, i, [el('p', { class: 'what', text: i.text }), i.asked_by ? el('p', { class: 'byline', text: 'You asked for this' }) : null]);
  const did = (p, i) => row(p, i, el('div', { class: 'did' }, el('p', { class: 'what', text: i.text }), el('p', { class: 'byline', text: i.done_text == null ? short(i.done_at) : i.done_text }), i.asked_by ? el('p', { class: 'byline', text: 'You asked for this' }) : null));
  const REQ = ['request', 'extra', 'closed'], show = (p, i) => (REQ.includes(i.status) ? request : i.side === 'them' ? need : i.status === 'done' ? did : doing)(p, i);

  /* Everything that needs them, and nothing else */
  function todo(p, at) {
    const signed = p.papers.some((a) => a.status === 'signed');
    const sign = lead() ? waiting(p) : null, pay = signed && lead() ? p.payments.filter((m) => m.status === 'due' && (m.due === 'now' || at > 2 || (at === 2 && p.valid !== null))) : [];
    const todo = at ? p.items.filter((i) => i.side === 'them' && i.status === 'open') : [], notes = at ? p.items.filter((i) => unread(p, i) && !todo.includes(i)) : [];
    return { sign, pay, todo, notes, n: (sign ? 1 : 0) + pay.length + todo.length + notes.length };
  }
  function turn(p, at) {
    const t = todo(p, at), quiet = !t.n;
    const head = at === 2 && p.valid ? ['Thank you for checking.', t.pay.length ? 'The last step is the final payment. Once it clears, your handoff opens.' : p.payments.some((m) => m.status === 'processing') ? 'Your bank payment is on its way. Once it clears, your handoff opens.' : 'I’ll open your handoff shortly.'] : quiet ? ['Nothing needed from you.', at === 0 ? (waiting(p) ? 'There’s an agreement to sign, and it’s with ' + leads() + '.' : p.papers.length ? 'You’re all signed. I’ll write to you when there’s something new.' : 'I’m still writing up what we talked about. I’ll write to you when it’s ready.') : at === 3 ? 'It’s all yours. Everything you own is under The handoff.' : at === 2 ? 'There’s one last thing to do, under Pre-handoff validation.' : 'I’m on it. I’ll write to you if I need anything.'] : ['Needed from you.', t.n === 1 ? 'There’s one thing here for you.' : 'There are ' + t.n + ' things here for you.'];
    return [head,
      t.sign ? el('section', { class: 'col call' }, el('h3', { text: 'Your agreement is ready' }), el('p', { text: 'Take your time with it. If anything looks off, tell me before you sign.' }), el('button', { type: 'button', class: 'act', text: 'Read it and sign', onclick: () => go('agreement') })) : null,
      t.pay.length ? payments(p, at, true, t.pay) : null,
      t.notes.length ? sec('New from me', lines(t.notes.map((i) => show(p, i)))) : null,
      t.todo.length ? sec(t.sign || t.pay.length || t.notes.length ? 'What I need from you' : null, lines(t.todo.map((i) => need(p, i)))) : null
    ];
  }

  /* Before the handoff: does everything look right? It takes two clicks, because it goes on the record. */
  function verdict(p, ok) {
    const off = el('button', { type: 'button', class: 'plain', text: 'Something’s off', onclick: () => go('ask') });
    if (!ok) return el('section', { class: 'col call' }, el('h3', { text: 'Does everything look right?' }), el('p', { text: p.valid === null ? leads() + ' can confirm it. If you notice something, tell me.' : 'If something’s missing or feels off, tell me.' }), el('div', { class: 'acts' }, off));
    const yes = d.owner ? null : sure('Everything looks right', 'Yes, I’ve checked everything', async () => {
      const r = await call('/validate', { project: p.id, agree: true });
      if (r.ok) { at = r.opened ? 'handoff' : 'turn'; history.replaceState(null, '', '#' + at); await get(); scrollTo(0, 0); note('Thank you. We’ll both get a copy by email.'); }
      else if (r.late) { await get(); note('That just changed. Here’s where it is now.'); }
      else if (!gone(r)) note(OOPS);
    });
    if (yes) yes.classList.add('yes');
    return el('section', { class: 'col call' }, el('h3', { text: 'Does everything look right?' }), p.data.deal.done ? [el('p', { class: 'fine', text: 'What we said “done” means' }), el('p', { class: 'keep', text: p.data.deal.done })] : null,
      el('p', {}, 'By confirming, you’re saying: ', el('b', { text: '“I’ve checked the work. Everything we agreed on is here, and it works the way we need.”' })), el('div', { class: 'acts' }, yes, off));
  }

  const validation = (p) => [['It’s ready for you to check.', 'Check that everything we agreed on is here and works the way you need. Tell me if anything’s missing or feels off.'], verdict(p, p.valid === null && lead())];

  function work(p, at) {
    const head = ['Project tasks', at === 3 ? 'A record of the work, in case anyone ever asks.' : 'What I’m doing now, and what’s finished.'];
    const now = p.items.filter((i) => i.side === 'you' && i.status === 'open'), past = p.items.filter((i) => i.side === 'you' && i.status === 'done').sort((a, b) => b.done_at - a.done_at), yours = p.items.filter((i) => i.side === 'them' && i.status === 'done').sort((a, b) => b.done_at - a.done_at);
    const which = seen == null ? (now.length || !(past.length + yours.length) ? 'now' : 'done') : seen;
    const pills = el('div', { class: 'pills', role: 'group', 'aria-label': 'Which items to show' }, [['now', 'In process'], ['done', 'Complete (' + (past.length + yours.length) + ')']].map(([k, t]) => el('button', { type: 'button', 'aria-pressed': String(which === k), text: t, onclick: () => { seen = k; draw(); } })));
    return [head, el('div', { class: 'list' }, pills, which === 'now' ? (now.length ? lines(now.map((i) => doing(p, i))) : el('p', { text: at === 3 ? 'It’s all complete.' : 'Nothing in process right now. I’ll add things here as I go.' }))
      : past.length || yours.length ? el('div', { class: yours.length && past.length ? 'cols' : null }, past.length ? sec('What I’ve done', lines(past.map((i) => did(p, i)))) : null, yours.length ? sec('What you’ve done', lines(yours.map((i) => need(p, i)))) : null) : el('p', { text: 'I’ll add things here as I finish them.' }))];
  }

  function ask(p) {
    const asks = p.items.filter((i) => REQ.includes(i.status)).sort((a, b) => b.created - a.created);
    const w = can() && writer('ask:' + p.id, { always: true, rows: 5, label: 'What do you need?', about: 'If it’s outside what we agreed, I’ll tell you the price before I start. Paste a link if you have files to share, and please don’t send passwords here.', send: 'Send it to me', run: (text) => act({ act: 'ask', project: p.id, text }, null, 'Got it. I’ll write back to you here.') });
    return [['Ask me anything.', 'A question, an idea, something that feels off. Tell me the way you’d tell a friend.'],
      el('section', { class: 'col', id: 'ask' }, w ? w.form : el('p', { class: 'fine', text: 'This is where they write to you.' })),
      asks.length ? sec('What you’ve asked me', lines(asks.map((i) => request(p, i)))) : null];
  }

  const leads = () => d.people.filter((x) => x.role === 'lead').map((x) => x.name).join(' or ');
  const people = () => [['Users.', 'Everyone here can sign in and see the whole project.'], el('section', { class: 'col' }, peopleList(d.people, { me: d.me && d.me.id, client: d.client.id, edit: !d.owner && d.me.role === 'lead', reload: get }))];

  function handoff(p) {
    const own = p.data.own, how = p.data.how;
    return [['It’s yours.', 'Everything here belongs to you. You don’t need me to run it, and you don’t have to think about it again.'],
      own.length ? sec('What you own', table('What you own', ['What', 'In whose name', 'Where the login is', 'Renews'], own.map((o) => [o.what, o.name, o.login, o.renews])), el('p', { class: 'fine', text: 'For your safety, passwords are never kept on this page.' })) : null,
      how.length ? sec('How to do things', how.map((h) => el('details', { class: 'more' }, el('summary', { text: h.title }), el('p', { class: 'keep', text: h.steps })))) : null,
      sec('If something breaks', el('p', { text: (p.data.free ? 'Fixes are free until ' + p.data.free + '. After that, ' : '') + 'I’ll tell you what it costs before I touch anything.' }), el('div', { class: 'acts' }, el('button', { type: 'button', class: 'act', text: 'Something broke', onclick: () => go('ask') }), el('a', { href: '../#tell', text: 'Start something new' })))
    ];
  }

  /* ---------- The menu, and the one panel that's open ---------- */
  let at = null, seen = null;
  const PAGES = { turn: [0, turn], work: [1, work], ask: [1, ask], validate: [2, validation], agreement: [0, agreement], handoff: [3, handoff], people: [0, people] };
  const place = () => (PAGES[location.hash.slice(1)] ? location.hash.slice(1) : null);
  /* Validation is only there while Shannon is asking for it */
  const opened = (k, p) => AT[p.stage] >= PAGES[k][0] && (k !== 'validate' || (p.stage === 'try' && !p.valid));
  function go(to) {
    at = to; if (location.hash !== '#' + to) history.pushState(null, '', '#' + to);
    draw(); scrollTo(0, 0);
    const h = app.querySelector('.pane h1'); if (h) h.focus({ preventScroll: true });
  }
  addEventListener('popstate', () => { if (d) { at = place(); draw(); scrollTo(0, 0); } });

  function draw() {
    document.getElementById('who').textContent = d.client.name;
    const p = d.projects[which];
    if (!p) return app.replaceChildren(el('section', { class: 'hero' }, el('h1', { text: 'Nothing here yet.' }), el('p', { text: 'I’m still setting up your project. I’ll write to you when it’s ready.' })));
    const stage = AT[p.stage], n = todo(p, stage).n;
    /* They land on whatever needs them. If nothing does, they see how it's going, or the handoff once it's open. */
    if (!at || !opened(at, p)) at = opened('validate', p) ? 'validate' : n || !stage || p.valid && stage === 2 ? 'turn' : stage === 3 ? 'handoff' : 'work';
    const b = (k, text, count) => (!opened(k, p) ? null : el('button', { type: 'button', 'aria-current': at === k ? 'page' : null, onclick: () => go(k) }, el('span', { text }), count ? el('em', { text: String(count), 'aria-label': count + ' for you' }) : null));
    const [[title, intro], ...parts] = PAGES[at][1](p, stage);
    app.replaceChildren(...[
      d.owner ? el('p', { class: 'strip' }, 'This is what ' + d.client.name + ' sees. ', el('a', { href: 'desk.html#p=' + p.id, text: 'Back to your desk' })) : null,
      el('div', { class: 'dash' },
        el('div', { class: 'left' }, hello(d.owner ? (d.people.find((x) => x.role === 'lead') || d.client).name : d.me.name), el('nav', { class: 'side', 'aria-label': 'Your project' }, el('div', { class: 'stick' }, b('handoff', 'The handoff'), b('work', 'Project tasks'), b('turn', 'Needed from you', n), b('validate', 'Pre-handoff validation', p.valid === null && lead() ? 1 : 0), opened('ask', p) ? [el('hr'), b('ask', 'Questions and requests')] : null, el('hr'), b('people', 'Users'), b('agreement', p.payments.length ? 'Agreement and payments' : 'Agreement')))),
        el('div', { class: 'pane' }, el('header', { class: 'phead' },
          d.projects.length > 1 ? el('div', { class: 'pills', role: 'group', 'aria-label': 'Your projects' }, d.projects.map((x, i) => el('button', { type: 'button', text: x.title, 'aria-pressed': String(i === which), onclick: () => { which = i; at = null; seen = null; history.replaceState(null, '', location.pathname + location.search); draw(); } }))) : null,
          el('ol', { class: 'track', 'aria-label': 'Where the project is' }, NOW.map((t, i) => el('li', { class: i < stage || stage === 3 ? 'is-past' : i === stage ? 'is-here' : null, 'aria-current': i === stage ? 'step' : null }, t))),
          d.projects.length > 1 ? null : el('p', { class: 'fine now', text: p.title }), el('h1', { tabindex: '-1', text: title }), el('p', { text: intro })), ...parts.filter(Boolean)))
    ].filter(Boolean));
    document.title = p.title + ': Radcrafters';
    if (!d.owner && !d.old && stage && ['turn', 'work', 'ask'].includes(at)) call('/looked', { project: p.id });
  }

  /* Until the newest worker.js is in Cloudflare, the older lists still show. They just can't be changed. */
  const before = (p) => [...p.data.needs.map((n) => ({ id: n.id, side: 'them', kind: 'do', text: n.text, status: 'open', comments: [] })), ...p.data.did.map((n, i) => ({ id: 'd' + i, side: 'you', kind: 'do', text: n.text, status: 'done', done_at: i, done_text: n.when, comments: [] }))];
  const stuck = () => app.replaceChildren(el('section', { class: 'hero' }, el('h1', { text: 'That didn’t load.' }), el('p', { text: 'Your project is fine. Try again, and if it still won’t load, write to me.' }), el('p', {}, el('button', { type: 'button', class: 'act', text: 'Try again', onclick: () => location.reload() }))));
  async function get() {
    const r = await call('/me' + (asked ? '?client=' + encodeURIComponent(asked) : ''));
    if (gone(r)) return;
    if (r.ok && !r.client) return location.replace('desk.html');
    if (!r.ok) return stuck();
    r.projects.forEach((p) => { p.papers = p.papers || []; p.payments = p.payments || []; if (!p.items) { r.old = true; p.items = before(p); } if (since[p.id] == null) since[p.id] = p.looked || 0; });
    d = r;
    if (at === null) at = place();
    if (wanted) { which = Math.max(0, d.projects.findIndex((p) => p.id === wanted)); wanted = null; }
    try { draw(); } catch (e) { console.error(e); stuck(); return; }
    if (checking) check();
  }
  get();
})();
