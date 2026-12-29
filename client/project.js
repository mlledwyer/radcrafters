/* A client's project page. What's here comes from the Worker, and only for someone who is signed in. */
(() => {
  const app = document.getElementById('app'), ME = 'shannon@radcrafters.com';
  const asked = new URLSearchParams(location.search).get('client');
  let d = null, which = 0, checking = new URLSearchParams(location.search).get('paid'), wanted = new URLSearchParams(location.search).get('p');

  const TABS = [
    { id: 'agreement', name: 'Agreement and payments', from: 0, locked: '' },
    { id: 'work', name: 'The work', from: 1, locked: 'Opens when I start' },
    { id: 'handoff', name: 'The handoff', from: 3, locked: 'Opens when it works' }
  ];
  const AT = { agreement: 0, work: 1, try: 2, handoff: 3 };
  const tabFor = (at) => (at === 0 ? 'agreement' : at === 3 ? 'handoff' : 'work');
  const sec = (title, ...body) => el('section', { class: 'part' }, el('h2', { text: title }), ...body);
  const table = (label, heads, rows) => el('div', { class: 'wide' }, el('table', { 'aria-label': label }, el('thead', {}, el('tr', {}, heads.map((h) => el('th', { scope: 'col', text: h })))),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c, i) => el(i ? 'td' : 'th', { scope: i ? null : 'row', text: c || '' })))))));
  const list = (items) => el('ul', { class: 'lines' }, items.map((t) => el('li', {}, t)));
  const mailMe = (label, subject) => el('a', { class: 'act', href: writeTo(ME, subject), text: label });

  function agreement(p, at) {
    const g = p.data.deal, rows = [['What I’ll do', g.what], ['What “done” means', g.done], ['What it costs', g.cost], ['If something breaks', g.fix], ['Who owns it', g.own]].filter((r) => r[1]);
    const open = p.papers.find((a) => a.status === 'sent'), done = p.papers.filter((a) => a.status === 'signed');
    return [
      at === 0 ? ['Let’s get this off your mind.', open ? 'Here’s what we talked about, in writing. Take your time, and tell me if anything looks off.' : done.length ? 'It’s signed, and it’s here whenever you need it.' : 'Here’s the short version of what we talked about. If anything looks off, tell me and I’ll fix it.'] : ['What we agreed.', 'It stays here, so neither of us has to remember.'],
      sec('The short version', rows.length ? el('dl', { class: 'deal' }, rows.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v })))) : el('p', { text: 'I’m still writing this up. I’ll let you know when it’s ready.' })),
      open ? signing(p, open) : null,
      done.length ? sec('Signed', done.map((a) => [el('p', { text: `${a.title}. Signed by ${a.signed_name} on ${day(a.signed_at)}. This is the one that counts.` }), el('details', { class: 'more' }, el('summary', { text: 'Read it' }), paper(a, d.client.name)), el('p', {}, printer(a, d.client.name, p.title))])) : null,
      p.payments.length ? payments(p, at, !!done.length) : null,
      el('section', { class: 'part' }, el('h2', { text: 'Who can sign in' }), peopleList(d.people, { me: d.me && d.me.id, client: d.client.id, edit: !d.owner && d.me.role === 'lead', reload: get }))
    ];
  }

  /* What's owed and what's paid. The button goes to Stripe's own checkout, so card numbers never touch this site. */
  function payments(p, at, signed) {
    const lead = !d.owner && d.me.role === 'lead', whose = d.people.filter((x) => x.role === 'lead').map((x) => x.name).join(' or ');
    const box = el('section', { class: 'part', id: 'pay' }, el('h2', { text: 'Payments' }));
    if (d.stripe === 'test') box.append(el('p', { class: 'strip2', text: 'Test mode. No real money moves.' }));
    box.append(el('ul', { class: 'pays' }, p.payments.map((m) => {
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
    history.replaceState(null, '', location.pathname + (asked ? '?client=' + encodeURIComponent(asked) : '') + '#agreement');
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
    const box = el('section', { class: 'part', id: 'sign' }, el('h2', { text: 'The agreement' }), paper(a, d.client.name), el('p', {}, printer(a, d.client.name, p.title)));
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
      if (r.ok) { await get(); scrollTo(0, 0); note('Signed. We’ll both get a copy by email.'); }
      else if (r.changed) { await get(); note('This agreement changed while you were reading it. Please look over the newest one.'); }
      else if (!gone(r)) err.textContent = OOPS;
    } }, el('label', { class: 'tick' }, ok, el('span', { text: a.consent })), el('label', {}, 'Type your full name to sign', name), err, btn,
    el('p', { class: 'fine' }, 'We’ll both get a copy by email. Want to change something, or sign on paper instead? ', el('a', { href: writeTo(ME, 'The agreement for ' + p.title), text: 'Just tell me.' }))));
    return box;
  }

  /* The list we both work from */
  function work(p, at) {
    const head = at === 3 ? ['What I did.', 'A record of the work, in case anyone ever asks.'] : at === 2 ? ['It’s working. Your turn.', 'Give it a try, and tell me if anything feels off.'] : ['I’m on it.', 'What I’m doing, what I’ve done, and anything I need from you.'];
    const can = !d.owner && !d.old, mine = (c) => !c.owner && d.me && c.who === d.me.name;
    const act = async (body, id, done) => {
      const r = await call('/item', body);
      if (r.ok) { await get(); backTo(id || r.id); if (done) note(done); return null; }
      if (r.late || r.status === 404) { await get(); note('That one just changed. Here’s where it is now.'); return null; }
      return r;
    };
    const comment = (i, label) => (can ? writer('say:' + i.id, { open: label || (i.comments.length ? 'Write back' : 'Comment'), label: 'Your comment', send: 'Send it', run: (text) => act({ act: 'say', id: i.id, text }, i.id, 'Sent.') }) : { btn: null, form: null });
    const row = (i, main, o = {}) => { const c = comment(i, o.label); return el('li', { class: 'item', id: 'i-' + i.id, tabindex: '-1' }, main, talk(i, mine, d.owner ? null : p.looked), c.btn || o.more ? el('div', { class: 'acts' }, c.btn, o.more) : null, c.form); };
    const lines = (items) => el('ul', { class: 'items' }, items);

    const need = (i) => {
      const done = i.status === 'done', who = done ? el('p', { class: 'byline', text: (i.kind === 'ask' && i.answer ? 'Answered by ' : 'Checked off by ') + (mine({ who: i.done_by }) ? 'you' : i.done_by) + ', ' + short(i.done_at) }) : null;
      if (i.kind === 'ask') {
        const w = can && writer('answer:' + i.id, { always: !done, open: done && i.answer ? 'Change the answer' : null, value: i.answer, label: i.text, send: done ? 'Save it' : 'Send your answer', run: (text) => act({ act: 'answer', id: i.id, text }, i.id, 'Got it. Thank you.') });
        return row(i, [el('p', { class: 'what', text: i.text }), i.answer ? el('p', { class: 'keep said' }, linked(i.answer)) : null, who, w ? w.form : null], { more: w ? w.btn : null });
      }
      const box = el('input', { type: 'checkbox', checked: done, disabled: !can, onchange: async () => {
        box.disabled = true;
        const r = await act({ act: box.checked ? 'tick' : 'untick', id: i.id }, i.id);
        if (r) { box.disabled = false; box.checked = done; if (!gone(r)) note(OOPS); }
      } });
      return row(i, [el('label', { class: 'need' }, box, el('span', { text: i.text })), who]);
    };
    const asked = (i) => {
      const back = i.comments.some((c) => c.owner), words = i.status === 'extra' ? 'This one’s extra. You’ll get a price before I start.' : i.status === 'closed' ? 'Answered' : back ? 'I wrote back' : 'I’ll get back to you';
      return row(i, [el('p', { class: 'what keep' }, linked(i.text)), el('p', { class: 'byline', text: (mine({ who: i.asked_by }) ? 'You' : i.asked_by) + ', ' + short(i.created) + '. ' + words })],
        { more: can && i.status === 'request' && !back ? sure('Take it back', 'Yes, take it back', async () => { const r = await act({ act: 'drop', id: i.id }, null, 'Taken back.'); if (r && !gone(r)) note(OOPS); }) : null });
    };
    const them = p.items.filter((i) => i.side === 'them'), doing = p.items.filter((i) => i.side === 'you' && i.status === 'open'), did = p.items.filter((i) => i.side === 'you' && i.status === 'done').sort((a, b) => b.done_at - a.done_at);
    const asks = p.items.filter((i) => ['request', 'extra', 'closed'].includes(i.status)).sort((a, b) => b.created - a.created), by = (i) => (i.asked_by ? el('p', { class: 'byline', text: 'You asked for this' }) : null);
    const ask = can && writer('ask:' + p.id, { always: true, rows: 4, label: 'What do you need?', about: 'A question, an idea, something that feels off. If it’s outside what we agreed, I’ll tell you the price before I start. Paste a link if you have files to share, and please don’t send passwords here.', send: 'Send it to me', run: (text) => act({ act: 'ask', project: p.id, text }, null, 'Got it. I’ll write back to you here.') });
    return [head,
      them.length || at < 3 ? sec('What I need from you', them.length ? lines(them.map(need)) : el('p', { text: 'Nothing right now. I’ll let you know.' })) : null,
      doing.length ? sec('What I’m working on', lines(doing.map((i) => row(i, [el('p', { class: 'what', text: i.text }), by(i)])))) : null,
      asks.length ? sec('What you’ve asked me', lines(asks.map(asked))) : null,
      sec('What I’ve done', did.length ? lines(did.map((i) => row(i, el('div', { class: 'did' }, el('p', { class: 'what', text: i.text }), el('p', { class: 'byline', text: i.done_text == null ? short(i.done_at) : i.done_text }), by(i))))) : el('p', { text: 'I’ll add things here as I finish them.' })),
      ask ? el('section', { class: 'part', id: 'ask' }, el('h2', { text: at === 2 ? 'Something’s off?' : 'Need something else?' }), ask.form) : null
    ];
  }

  function handoff(p) {
    const own = p.data.own, how = p.data.how;
    return [['It’s yours.', 'Everything here belongs to you. You don’t need me to run it, and you don’t have to think about it again.'],
      own.length ? sec('What you own', table('What you own', ['What', 'In whose name', 'Where the login is', 'Renews'], own.map((o) => [o.what, o.name, o.login, o.renews])), el('p', { text: 'For your safety, passwords are never kept on this page.' })) : null,
      how.length ? sec('How to do things', how.map((h) => el('details', { class: 'more' }, el('summary', { text: h.title }), el('p', { class: 'keep', text: h.steps })))) : null,
      sec('If something breaks', el('p', { text: (p.data.free ? 'Fixes are free until ' + p.data.free + '. After that, ' : '') + 'I’ll tell you what it costs before I touch anything.' }), el('p', {}, mailMe('Something broke', 'Something broke: ' + p.title))),
      el('section', { class: 'newhere' }, el('h2', { text: 'Got something else?' }), el('a', { href: '../#tell', text: 'Tell me how I can help' }))
    ];
  }

  function draw() {
    document.getElementById('who').textContent = d.client.name;
    const p = d.projects[which];
    if (!p) return app.replaceChildren(el('section', { class: 'hero' }, el('h1', { text: 'Nothing here yet.' }), el('p', { text: 'I’m still setting up your project. I’ll write to you when it’s ready.' })));
    const at = AT[p.stage];
    let tab = TABS.find((t) => t.id === location.hash.slice(1) && at >= t.from) || TABS.find((t) => t.id === tabFor(at));
    const nav = el('nav', { class: 'tabs', 'aria-label': 'Your project' }, TABS.map((t) => {
      const now = tabFor(at) === t.id, open = at >= t.from;
      const words = [el('b', { text: t.name }), el('span', { text: !open ? t.locked : t.id === 'agreement' && p.papers.some((a) => a.status === 'sent') ? 'Ready to sign' : t.id === 'work' && open && fresh(p) ? (fresh(p) === 1 ? '1 new note' : fresh(p) + ' new notes') : now ? (at === 3 ? 'All yours' : at === 2 ? 'Your turn' : 'Happening now') : 'Done' })];
      return open ? el('a', { href: '#' + t.id, 'aria-current': t === tab ? 'page' : null }, words) : el('div', {}, words);
    }));
    const [[title, intro], ...parts] = (tab.id === 'agreement' ? agreement : tab.id === 'work' ? work : handoff)(p, at);
    app.replaceChildren(...[
      d.owner ? el('p', { class: 'strip' }, 'This is what ' + d.client.name + ' sees. ', el('a', { href: 'desk.html', text: 'Back to your desk' })) : null,
      d.projects.length > 1 ? el('nav', { class: 'which', 'aria-label': 'Your projects' }, d.projects.map((x, i) => el('button', { type: 'button', text: x.title, 'aria-pressed': String(i === which), onclick: () => { which = i; history.replaceState(null, '', location.pathname + location.search); draw(); } }))) : null,
      tab.id !== 'agreement' && !d.owner && d.me.role === 'lead' && p.papers.some((a) => a.status === 'sent') ? el('p', { class: 'strip' }, 'There’s an agreement waiting for you. ', el('a', { href: '#agreement', text: 'Read it and sign' })) : null,
      nav, el('section', { class: 'hero' }, el('p', { class: 'eyebrow', text: p.title }), el('h1', { text: title }), el('p', { text: intro })), ...parts].filter(Boolean));
    document.title = p.title + ': Radcrafters';
    if (tab.id === 'work' && !d.owner && !d.old) call('/looked', { project: p.id });
  }
  /* Until the newest worker.js is in Cloudflare, the older lists still show. They just can't be changed. */
  const before = (p) => [...p.data.needs.map((n) => ({ id: n.id, side: 'them', kind: 'do', text: n.text, status: 'open', comments: [] })), ...p.data.did.map((n, i) => ({ id: 'd' + i, side: 'you', kind: 'do', text: n.text, status: 'done', done_at: i, done_text: n.when, comments: [] }))];
  const fresh = (p) => (d.owner || d.old ? 0 : p.items.reduce((n, i) => n + i.comments.filter((c) => c.owner && c.at > p.looked).length, 0));
  const stuck = () => app.replaceChildren(el('section', { class: 'hero' }, el('h1', { text: 'That didn’t load.' }), el('p', { text: 'Your project is fine. Try again, and if it still won’t load, write to me.' }), el('p', {}, el('button', { type: 'button', class: 'act', text: 'Try again', onclick: () => location.reload() }))));
  async function get() {
    const r = await call('/me' + (asked ? '?client=' + encodeURIComponent(asked) : ''));
    if (gone(r)) return;
    if (r.ok && !r.client) return location.replace('desk.html');
    if (!r.ok) return stuck();
    r.projects.forEach((p) => { p.papers = p.papers || []; p.payments = p.payments || []; if (!p.items) { r.old = true; p.items = before(p); } });
    d = r;
    if (wanted) { which = Math.max(0, d.projects.findIndex((p) => p.id === wanted)); wanted = null; }
    try { draw(); } catch (e) { console.error(e); stuck(); return; }
    if (checking) check();
  }
  addEventListener('hashchange', () => { if (d) { draw(); scrollTo(0, 0); } });
  get();
})();
