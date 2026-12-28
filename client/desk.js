/* Shannon's page: add clients, choose who can sign in, and keep each project up to date. */
(() => {
  const app = document.getElementById('app');
  document.getElementById('who').textContent = 'Your desk';
  let clients = [], open = null, unsaved = false, wording = '', own = false;
  addEventListener('beforeunload', (e) => { if (unsaved) e.preventDefault(); });

  const input = (label, value, props) => { const i = el(props && props.rows ? 'textarea' : 'input', { ...(props && props.rows ? {} : { type: 'text' }), autocomplete: 'off', 'data-1p-ignore': true, 'data-lpignore': 'true', 'data-bwignore': true, ...props, value: value || '' }); return { i, box: el('label', { class: props && props.cls }, label, i) }; };

  function adder() {
    const f = { name: input('Business name', '', { maxlength: 120 }), title: input('What’s the project called?', '', { maxlength: 120, placeholder: 'Moving your email' }), person: input('Who’s your main person there?', '', { maxlength: 120 }), email: input('Their email', '', { type: 'email', maxlength: 200 }) };
    const err = el('p', { class: 'err', role: 'alert' });
    return el('details', { class: 'more', open: !clients.length }, el('summary', { text: 'Add a client' }), el('form', { class: 'fill', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const v = Object.fromEntries(Object.keys(f).map((k) => [k, f[k].i.value.trim()]));
      if (!v.name || !v.title || !v.person) { err.textContent = 'Please fill in all four.'; return; }
      if (!/^\S+@\S+\.\S+$/.test(v.email)) { err.textContent = 'That email doesn’t look quite right.'; return; }
      const r = await call('/desk/client', v);
      if (r.ok) { open = r.id; await get(); note('Added. They can sign in now, but they won’t get an email until you send them the link.'); }
      else if (!gone(r)) err.textContent = r.taken ? 'That email is already set up for a client.' : OOPS;
    } }, f.name.box, f.title.box, f.person.box, f.email.box, err, el('button', { class: 'act', text: 'Add them' })));
  }

  /* A list you can add to: each row is a few boxes */
  function rows(title, items, fields, add) {
    const holder = el('div', { class: 'rowset' }), live = [];
    const put = (v, focus) => {
      const boxes = fields.map(([k, label, props]) => [k, input(label, v[k], props)]);
      const rec = { id: v.id, read: () => ({ id: v.id, ...Object.fromEntries(boxes.map(([k, b]) => [k, b.i.value])) }) };
      const node = el('div', { class: 'row n' + fields.length }, boxes.map(([, b]) => b.box), v.ticked ? el('p', { class: 'ticked', text: v.ticked }) : null, el('button', { type: 'button', class: 'plain', text: 'Remove', onclick: () => { live.splice(live.indexOf(rec), 1); node.remove(); unsaved = true; } }));
      live.push(rec); holder.append(node);
      if (focus) boxes[0][1].i.focus();
    };
    items.forEach((v) => put(v));
    return { read: () => live.map((r) => r.read()), box: el('fieldset', {}, el('legend', { text: title }), holder, el('button', { type: 'button', class: 'plain', text: add, onclick: () => { put({}, true); unsaved = true; } })) };
  }

  function project(c, p) {
    const x = p.data, title = input('Project name', p.title, { maxlength: 120 });
    const stage = el('select', {}, [['agreement', '1. Agreement: they see what we agreed'], ['work', '2. Working: they see what I’ve done'], ['try', '3. Your turn: it works and they’re trying it'], ['handoff', '4. Handed off: it’s all theirs']].map(([v, t]) => el('option', { value: v, text: t })));
    stage.value = p.stage;
    const deal = Object.fromEntries([['what', 'What I’ll do'], ['done', 'What “done” means'], ['cost', 'What it costs'], ['fix', 'If something breaks'], ['own', 'Who owns it']].map(([k, l]) => [k, input(l, x.deal[k], { rows: 2, maxlength: 2000 })]));
    const when = (n) => { const t = p.ticks.find((k) => k.need === n.id); return t ? 'Ticked by ' + t.who + ', ' + new Date(t.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : ''; };
    const needs = rows('What I need from you', x.needs.map((n) => ({ ...n, ticked: when(n) })), [['text', 'Something for them to do', { maxlength: 500 }]], 'Add something they need to do');
    const did = rows('What I’ve done', x.did, [['text', 'What you did', { maxlength: 500 }], ['when', 'When', { maxlength: 60, placeholder: 'January 12' }]], 'Add something you’ve done');
    const own = rows('What you own', x.own, [['what', 'What', { maxlength: 200 }], ['name', 'In whose name', { maxlength: 200 }], ['login', 'Where the keys are kept', { maxlength: 200 }], ['renews', 'Renews', { maxlength: 100 }]], 'Add something they own');
    const how = rows('How to do things', x.how, [['title', 'What it’s for', { maxlength: 200 }], ['steps', 'The steps', { rows: 4, maxlength: 6000 }]], 'Add a how-to');
    const free = input('Fixes are free until', x.free, { maxlength: 100, placeholder: 'January 30' });
    const err = el('p', { class: 'err', role: 'alert' });
    const form = el('form', { class: 'fill edit', autocomplete: 'off', novalidate: true, oninput: () => { unsaved = true; }, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!title.i.value.trim()) { err.textContent = 'It needs a name.'; return; }
      const body = { title: title.i.value, stage: stage.value, data: { deal: Object.fromEntries(Object.keys(deal).map((k) => [k, deal[k].i.value])), needs: needs.read(), did: did.read(), own: own.read(), how: how.read(), free: free.i.value } };
      const r = await call('/desk/project', p.id ? { id: p.id, ...body } : { client: c.id, ...body });
      if (r.ok) { unsaved = false; await get(); note('Saved. They’ll see it the next time they open the page.'); }
      else if (!gone(r)) err.textContent = OOPS + ' Your changes are still here.';
    } }, title.box, el('label', {}, 'Where it is now', stage),
    el('fieldset', {}, el('legend', { text: 'The agreement, in short' }), Object.values(deal).map((f) => f.box)), needs.box, did.box, own.box,
    el('p', { class: 'warn', text: 'Only say where the keys are kept, like the name of their vault. Never the keys themselves.' }), how.box, free.box, err,
    el('div', { class: 'acts' }, el('button', { class: 'act', text: 'Save it' }), p.id ? sure('Remove this project', p.papers.some((a) => a.status === 'signed') ? 'Yes, remove it and its signed agreement' : 'Yes, remove it for good', async () => { const r = await call('/desk/remove', { project: p.id }); if (r.ok) { unsaved = false; await get(); note('Removed.'); } else if (!gone(r)) note(OOPS); }) : null));
    return form;
  }

  /* The agreement for one project: write it up, sign it, put it on their page */
  function papers(c, p) {
    const sent = p.papers.find((a) => a.status === 'sent'), signed = p.papers.filter((a) => a.status === 'signed'), lead = c.people.find((x) => x.role === 'lead');
    const box = el('div', { class: 'papers' }, el('h4', { text: 'The agreement to sign' }));
    signed.forEach((a) => box.append(el('p', {}, el('b', { text: 'Signed by ' + a.signed_name }), `, ${day(a.signed_at)}, from ${a.signed_email}.`), el('details', { class: 'more' }, el('summary', { text: 'Read it' }), paper(a, c.name), el('p', { class: 'keep fine', text: `Signed from ${a.signed_ip || 'an unknown address'}\n${a.signed_agent}\nFingerprint: ${a.hash}` })), el('p', {}, printer(a, c.name, p.title))));
    if (sent) {
      box.append(el('p', { text: `On their page since ${day(sent.from_at)}. Not signed yet.` }), el('details', { class: 'more' }, el('summary', { text: 'Read it' }), paper(sent, c.name)), el('div', { class: 'acts' },
        lead ? el('a', { href: writeTo(lead.email, 'The agreement for ' + p.title, `Hi ${lead.name.split(' ')[0]},\n\nThe agreement is ready for you. It’s everything we talked about, in writing. You can read it and sign it on your project page:\n\n${location.origin}/client/\n\nIf anything looks off, tell me and I’ll fix it before you sign.\n\n`), text: 'Tell them it’s ready' }) : null,
        sure('Take it back', 'Yes, take it back', async () => { const r = await call('/desk/withdraw', { id: sent.id }); if (r.ok || r.late) { await get(); note(r.ok ? 'It’s off their page.' : 'They signed it before you could take it back.'); } else if (!gone(r)) note(OOPS); })));
      return box;
    }
    const spot = el('div', {}), start = el('button', { type: 'button', class: signed.length ? 'plain' : 'act', text: signed.length ? 'Write up another one' : 'Write it up', onclick: () => {
      const g = p.data.deal, need = [['what', 'What I’ll do'], ['done', 'What “done” means'], ['cost', 'What it costs'], ['fix', 'If something breaks'], ['own', 'Who owns it']].filter(([k]) => !g[k] && wording.includes('{' + k + '}')).map((x) => x[1]);
      if (unsaved) return note('Save the project first, so the agreement uses your latest words.');
      if (need.length) return note('Fill these in under “The agreement, in short” and save first: ' + need.join(', ') + '.');
      const v = { client: c.name, project: p.title, ...g };
      const title = input('What to call it', 'Project agreement', { maxlength: 120 }), body = input('Read it all the way through, and change anything you like', wording.replace(/\{([a-z]+)\}/g, (m, k) => v[k] || m), { rows: 24, maxlength: 40000 });
      const ok = el('input', { type: 'checkbox' }), name = input('Type your full name to sign', '', { maxlength: 120, autocomplete: 'name' }), err = el('p', { class: 'err', role: 'alert' });
      start.hidden = true;
      spot.replaceChildren(el('form', { class: 'signs', novalidate: true, oninput: () => { unsaved = true; }, onsubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        if (!ok.checked) { err.textContent = 'Please check the box first.'; return; }
        const r = await call('/desk/agreement', { project: p.id, title: title.i.value, body: body.i.value, name: name.i.value, agree: true });
        if (r.ok) { unsaved = false; await get(); note('Signed by you, and on their page. They won’t get an email until you tell them it’s ready.'); }
        else if (!gone(r)) err.textContent = r.blanks ? 'There’s still a blank to fill in. Look for words in {curly brackets}.' : r.status === 400 ? 'It needs a title, the words and your full name.' : OOPS;
      } }, title.box, body.box, el('p', { class: 'fine', text: 'A line that starts with # becomes a heading.' }), el('label', { class: 'tick' }, ok, el('span', { text: 'I’ve read this and I’m signing it for Radcrafters LLC.' })), name.box, err, el('div', { class: 'acts' }, el('button', { class: 'act', text: 'Sign it and put it on their page' }), el('button', { type: 'button', class: 'plain', text: 'Never mind', onclick: () => { unsaved = false; spot.replaceChildren(); start.hidden = false; } }))));
    } });
    box.append(el('p', {}, start), spot);
    return box;
  }

  function standard() {
    const w = input('Your standard project agreement', wording, { rows: 24, maxlength: 40000 }), err = el('p', { class: 'err', role: 'alert' });
    return el('section', { class: 'part' }, el('details', { class: 'more' }, el('summary', { text: 'Your standard agreement' }), el('form', { class: 'signs', oninput: () => { unsaved = true; }, onsubmit: async (e) => {
      e.preventDefault();
      const r = await call('/desk/wording', { body: w.i.value });
      if (r.ok) { unsaved = false; await get(); note('Saved. New agreements will start from this.'); } else if (!gone(r)) err.textContent = OOPS;
    } }, el('p', { text: 'Every new agreement starts from this. The words in {curly brackets} fill themselves in from the project. Changing it doesn’t change anything you’ve already sent.' }), w.box, err, el('div', { class: 'acts' }, el('button', { class: 'act', text: 'Save it' }), own ? sure('Go back to the original', 'Yes, replace mine', async () => { const r = await call('/desk/wording', { reset: true }); if (r.ok) { unsaved = false; await get(); note('Back to the original.'); } else if (!gone(r)) note(OOPS); }) : null))));
  }

  const LABEL = { agreement: 'Agreement', work: 'Working', try: 'Their turn', handoff: 'Handed off' };
  function draw() {
    const c = clients.find((x) => x.id === open);
    const top = el('section', { class: 'hero' }, el('h1', { text: clients.length ? 'Who needs you today?' : 'Add your first client.' }), el('p', { text: 'Only you can see this page.' }));
    const list = clients.length ? el('section', { class: 'part' }, el('h2', { text: 'Clients' }), el('ul', { class: 'clients' }, clients.map((x) => el('li', {}, el('button', { type: 'button', 'aria-expanded': String(x.id === open), onclick: () => {
      if (unsaved && !confirm('You have changes you haven’t saved. Leave them behind?')) return;
      unsaved = false; open = x.id === open ? null : x.id; draw();
      const y = document.getElementById('client'); if (y) y.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } }, el('b', { text: x.name }), el('span', { text: x.projects.map((p) => p.title + ': ' + LABEL[p.stage]).join(', ') || 'No project yet' })))))) : null;
    const one = c ? el('section', { class: 'part', id: 'client' }, el('h2', { text: c.name }), el('p', {}, el('a', { href: 'project.html?client=' + c.id, text: 'See what they see' })),
      el('h3', { text: 'Who can sign in' }), peopleList(c.people, { client: c.id, edit: true, seen: true, reload: async () => { if (unsaved && !confirm('You have changes to the project you haven’t saved. Leave them behind?')) return; unsaved = false; await get(); } }),
      c.projects.map((p) => [el('h3', { text: p.title }), project(c, p), wording ? papers(c, p) : null]),
      el('details', { class: 'more' }, el('summary', { text: 'Start another project' }), project(c, { title: '', stage: 'agreement', ticks: [], data: { deal: {}, needs: [], did: [], own: [], how: [], free: '' } })),
      el('p', { class: 'end' }, sure('Remove ' + c.name, 'Yes, remove them and everything here for good', async () => { const r = await call('/desk/remove', { client: c.id }); if (r.ok) { open = null; unsaved = false; await get(); note('Removed. Nobody there can sign in anymore.'); } else if (!gone(r)) note(OOPS); }))) : null;
    app.replaceChildren(...[top, el('section', { class: 'part' }, adder()), list, one, clients.length && wording ? standard() : null].filter(Boolean));
  }
  async function get() {
    const r = await call('/desk');
    if (gone(r)) return;
    if (r.status === 403) return location.replace('project.html');
    if (!r.ok) return app.replaceChildren(el('section', { class: 'hero' }, el('h1', { text: 'That didn’t load.' }), el('p', {}, el('button', { type: 'button', class: 'act', text: 'Try again', onclick: get }))));
    clients = r.clients; wording = r.wording; own = r.own; clients.forEach((c) => c.projects.forEach((p) => { p.papers = p.papers || []; })); draw();
  }
  get();
})();
