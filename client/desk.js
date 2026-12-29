/* Shannon's page: a menu on the left, one thing at a time on the right. */
(() => {
  const app = document.getElementById('app');
  document.getElementById('who').textContent = 'Your desk';
  let clients = [], unsaved = false, wording = '', own = false, stripe = '', justSigned = '';
  addEventListener('beforeunload', (e) => { if (unsaved) e.preventDefault(); });

  const input = (label, value, props) => { const i = el(props && props.rows ? 'textarea' : 'input', { ...(props && props.rows ? {} : { type: 'text' }), autocomplete: 'off', 'data-1p-ignore': true, 'data-lpignore': 'true', 'data-bwignore': true, ...props, value: value || '' }); return { i, box: el('label', { class: props && props.cls }, label, i) }; };

  function adder() {
    const f = { name: input('Business name', '', { maxlength: 120 }), title: input('What’s the project called?', '', { maxlength: 120, placeholder: 'Moving your email' }), person: input('Who’s your main person there?', '', { maxlength: 120 }), email: input('Their email', '', { type: 'email', maxlength: 200 }) };
    const err = el('p', { class: 'err', role: 'alert' });
    return el('form', { class: 'fill', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const v = Object.fromEntries(Object.keys(f).map((k) => [k, f[k].i.value.trim()]));
      if (!v.name || !v.title || !v.person) { err.textContent = 'Please fill in all four.'; return; }
      if (!/^\S+@\S+\.\S+$/.test(v.email)) { err.textContent = 'That email doesn’t look quite right.'; return; }
      const r = await call('/desk/client', v);
      if (r.ok) { unsaved = false; see({ at: 'client', c: r.id }); await get(); note('Added. They can sign in now. Email them the link when you’re ready.'); }
      else if (!gone(r)) err.textContent = r.taken ? 'That email is already set up for a client.' : OOPS;
    } }, f.name.box, f.title.box, f.person.box, f.email.box, err, el('button', { class: 'act', text: 'Add them' }));
  }

  /* Sets up a client and their project from a block of text, so nobody has to fill in twenty boxes */
  function paster() {
    const t = input('Paste the whole block here', '', { rows: 8, maxlength: 60000, spellcheck: 'false' }), err = el('p', { class: 'err', role: 'alert' }), btn = el('button', { class: 'act', text: 'Set it up' });
    return el('details', { class: 'more' }, el('summary', { text: 'Paste a project from Claude' }), el('form', { class: 'signs', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const raw = t.i.value, a = raw.indexOf('{'), z = raw.lastIndexOf('}');
      let v = null;
      try { v = JSON.parse(raw.slice(a, z + 1)); } catch (x) {}
      const c = v && v.client, j = v && v.project;
      if (!c || !j || ![c.name, c.person, c.email, j.title].every((x) => typeof x === 'string' && x.trim())) { err.textContent = 'That doesn’t look like a whole project. Copy it again, from the first { to the last }.'; return; }
      btn.disabled = true; btn.textContent = 'Setting it up';
      const made = await call('/desk/client', { name: c.name, person: c.person, email: c.email, title: j.title });
      let ok = false;
      if (made.ok) {
        const all = await call('/desk'), mine = all.ok && all.clients.find((x) => x.id === made.id), one = mine && mine.projects[0];
        if (one) ok = (await call('/desk/project', { id: one.id, title: j.title, stage: j.stage || 'agreement', data: j.data || {} })).ok;
      }
      btn.disabled = false; btn.textContent = 'Set it up';
      if (made.ok) { unsaved = false; see({ at: 'client', c: made.id }); await get(); note(ok ? 'All set up. Read it over before you invite them. Nothing has been emailed.' : 'They’re added, but the project details didn’t save. Remove them and paste it again.'); }
      else if (!gone(made)) err.textContent = made.taken ? 'That email is already set up for another client. If it’s an old test, remove that one first, then try again.' : OOPS;
    } }, t.box, err, btn));
  }

  /* A list you can add to: each row is a few boxes */
  function rows(title, items, fields, add) {
    const holder = el('div', { class: 'rowset' }), live = [];
    const put = (v, focus) => {
      const boxes = fields.map(([k, label, props]) => [k, input(label, v[k], props)]);
      const rec = { id: v.id, read: () => ({ id: v.id, ...Object.fromEntries(boxes.map(([k, b]) => [k, b.i.value])) }) };
      const node = el('div', { class: 'row n' + fields.length }, boxes.map(([, b]) => b.box), el('button', { type: 'button', class: 'plain', text: 'Remove', onclick: () => { live.splice(live.indexOf(rec), 1); node.remove(); unsaved = true; } }));
      live.push(rec); holder.append(node);
      if (focus) boxes[0][1].i.focus();
    };
    items.forEach((v) => put(v));
    return { read: () => live.map((r) => r.read()), box: el('fieldset', {}, el('legend', { text: title }), holder, el('button', { type: 'button', class: 'plain', text: add, onclick: () => { put({}, true); unsaved = true; } })) };
  }

  /* Where the project is. One click moves it, and they see the change right away. */
  const STEPS = [['agreement', 'Agreement', 'They read it, sign it and pay'], ['work', 'The work', 'They see what you’ve done'], ['try', 'Your turn', 'It works, and they’re trying it'], ['handoff', 'The handoff', 'It’s all theirs']];
  function steps(p) {
    return el('div', { class: 'stages', role: 'group', 'aria-label': 'Where ' + p.title + ' is now' }, el('p', { text: 'It moves to The work by itself once they’ve signed and paid what’s due. You can also move it yourself.' }),
      el('div', {}, STEPS.map(([v, name, about], i) => el('button', { type: 'button', 'aria-pressed': String(v === p.stage), onclick: async (e) => {
        if (v === p.stage) return;
        if (unsaved) return note('Save your changes first, then move it.');
        e.currentTarget.disabled = true;
        const r = await call('/desk/project', { id: p.id, title: p.title, stage: v, data: p.data });
        if (r.ok) { folds.delete('move'); await get(); note('Moved to ' + name + '. They can see it now.'); }
        else { e.target.closest('button').disabled = false; if (!gone(r)) note(OOPS); }
      } }, el('b', { text: (i + 1) + '. ' + name }), el('span', { text: about })))));
  }

  /* Saves one part of a project and leaves the rest as it is */
  function saver(p, read, ...boxes) {
    const err = el('p', { class: 'err', role: 'alert' });
    return el('form', { class: 'fill edit', autocomplete: 'off', novalidate: true, oninput: () => { unsaved = true; }, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const { title = p.title, ...part } = read();
      if (!title.trim()) { err.textContent = 'It needs a name.'; return; }
      const r = await call('/desk/project', { id: p.id, title, stage: p.stage, was: p.stage, data: { ...p.data, ...part } });
      if (r.ok) { unsaved = false; await get(); note('Saved. They’ll see it the next time they open the page.'); }
      else if (!gone(r)) err.textContent = OOPS + ' Your changes are still here.';
    } }, ...boxes, err, el('div', { class: 'acts' }, el('button', { class: 'act slim', text: 'Save it' })));
  }
  function brief(p) {
    const deal = Object.fromEntries([['what', 'What I’ll do'], ['done', 'What “done” means'], ['cost', 'What it costs'], ['fix', 'If something breaks'], ['own', 'Who owns it']].map(([k, l]) => [k, input(l, p.data.deal[k], { rows: k === 'what' ? 6 : 2, maxlength: 2000, cls: 'whole' })]));
    const f = el('details', { class: 'more details', open: folds.has(p.id) || !p.data.deal.what, ontoggle: () => folds[f.open ? 'add' : 'delete'](p.id) }, el('summary', { text: 'The agreement, in short' }), saver(p, () => ({ deal: Object.fromEntries(Object.keys(deal).map((k) => [k, deal[k].i.value])) }), ...Object.values(deal).map((x) => x.box)));
    return f;
  }
  function keys(p) {
    const x = p.data;
    const own = rows('What they own', x.own, [['what', 'What', { maxlength: 200 }], ['name', 'In whose name', { maxlength: 200 }], ['login', 'Where the keys are kept', { maxlength: 200 }], ['renews', 'Renews', { maxlength: 100 }]], 'Add something they own');
    const how = rows('How to do things', x.how, [['title', 'What it’s for', { maxlength: 200 }], ['steps', 'The steps', { rows: 4, maxlength: 6000 }]], 'Add a how-to');
    const free = input('Fixes are free until', x.free, { maxlength: 100, placeholder: 'January 30' });
    return saver(p, () => ({ own: own.read(), how: how.read(), free: free.i.value }), el('p', { class: 'warn', text: 'Only say where the keys are kept, like the name of their vault. Never the keys themselves.' }), own.box, how.box, free.box);
  }

  /* The agreement for one project: write it up, sign it, put it on their page */
  function papers(c, p) {
    const sent = p.papers.find((a) => a.status === 'sent'), signed = p.papers.filter((a) => a.status === 'signed');
    const box = el('div', { class: 'papers' }, el('h3', { text: 'The agreement to sign' }));
    signed.forEach((a) => box.append(el('p', {}, el('b', { text: 'Signed by ' + a.signed_name }), `, ${day(a.signed_at)}, from ${a.signed_email}.`), el('details', { class: 'more' }, el('summary', { text: 'Read it' }), paper(a, c.name), el('p', { class: 'keep fine', text: `Signed from ${a.signed_ip || 'an unknown address'}\n${a.signed_agent}\nFingerprint: ${a.hash}` })), el('p', {}, printer(a, c.name, p.title))));
    if (sent) {
      const mail = mailer(sent.told ? 'Email them again' : 'Email them that it’s ready', { agreement: sent.id }, get);
      box.append(el('p', { text: `On their page since ${day(sent.from_at)}. Not signed yet.${sent.told ? ' Emailed ' + day(sent.told) + '.' : ''}` }), el('details', { class: 'more' }, el('summary', { text: 'Read it' }), paper(sent, c.name)), el('div', { class: 'acts' },
        mail.b,
        sure('Take it back', 'Yes, take it back', async () => { const r = await call('/desk/withdraw', { id: sent.id }); if (r.ok || r.late) { await get(); note(r.ok ? 'It’s off their page.' : 'They signed it before you could take it back.'); } else if (!gone(r)) note(OOPS); })), mail.spot);
      /* Right after signing, the email is ready to look over and send */
      if (justSigned === p.id) { justSigned = ''; mail.b.click(); }
      return box;
    }
    const spot = el('div', {}), start = el('button', { type: 'button', class: signed.length ? 'plain' : 'act', text: signed.length ? 'Write up another one' : 'Write it up', onclick: () => {
      const g = p.data.deal, need = [['what', 'What I’ll do'], ['done', 'What “done” means'], ['cost', 'What it costs'], ['fix', 'If something breaks'], ['own', 'Who owns it']].filter(([k]) => !g[k] && wording.includes('{' + k + '}')).map((x) => x[1]);
      if (unsaved) return note('Save the project first, so the agreement uses your latest words.');
      if (need.length) { const f = box.closest('.pane').querySelector('.details'); f.open = true; f.scrollIntoView(); }
      if (need.length) return note('Fill these in under “The agreement, in short” and save first: ' + need.join(', ') + '.');
      const v = { client: c.name, project: p.title, ...g };
      const title = input('What to call it', 'Project agreement', { maxlength: 120 }), body = input('Read it all the way through, and change anything you like', wording.replace(/\{([a-z]+)\}/g, (m, k) => v[k] || m), { rows: 24, maxlength: 40000 });
      const ok = el('input', { type: 'checkbox' }), name = input('Type your full name to sign', '', { maxlength: 120, autocomplete: 'name' }), err = el('p', { class: 'err', role: 'alert' });
      start.hidden = true;
      spot.replaceChildren(el('form', { class: 'signs', novalidate: true, oninput: () => { unsaved = true; }, onsubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        if (!ok.checked) { err.textContent = 'Please check the box first.'; return; }
        const r = await call('/desk/agreement', { project: p.id, title: title.i.value, body: body.i.value, name: name.i.value, agree: true });
        if (r.ok) { unsaved = false; justSigned = p.id; await get(); note('Signed by you, and on their page.'); }
        else if (!gone(r)) err.textContent = r.blanks ? 'There’s still a blank to fill in. Look for words in {curly brackets}.' : r.status === 400 ? 'It needs a title, the words and your full name.' : OOPS;
      } }, title.box, body.box, el('p', { class: 'fine', text: 'A line that starts with # becomes a heading.' }), el('label', { class: 'tick' }, ok, el('span', { text: 'I’ve read this and I’m signing it for Radcrafters LLC.' })), name.box, err, el('div', { class: 'acts' }, el('button', { class: 'act', text: 'Sign it and put it on their page' }), el('button', { type: 'button', class: 'plain', text: 'Never mind', onclick: () => { unsaved = false; spot.replaceChildren(); start.hidden = false; } }))));
    } });
    box.append(el('p', {}, start), spot);
    return box;
  }

  /* What they owe for one project */
  function money(c, p) {
    const box = el('div', { class: 'papers' });
    if (stripe === 'off') box.append(el('p', { text: 'Stripe isn’t connected yet, so they’ll see these but can’t pay online.' }));
    if (stripe === 'test') box.append(el('p', { class: 'strip2', text: 'Stripe is in test mode. No real money moves.' }));
    const act = async (body, done) => {
      if (unsaved && !confirm('You have changes to the project you haven’t saved. Leave them behind?')) return;
      const r = await call('/desk/payment', body);
      if (r.ok) { unsaved = false; await get(); note(r.opened ? 'Marked paid. That was the last one, so their handoff is open.' : r.started ? 'Marked paid. Their project has moved to The work.' : done); }
      else if (gone(r)) return;
      else if (r.late) { unsaved = false; await get(); note('That one just changed. Here’s where it is now.'); }
      else note(OOPS);
    };
    const WORDS = { paid: (m) => 'Paid ' + day(m.paid_at) + (m.how === 'other' ? ', marked by you' : ''), processing: () => 'On its way from their bank', refunded: () => 'Refunded', due: (m) => (m.failed ? 'Bank payment didn’t go through. ' : '') + (m.due === 'works' ? 'Asks for it at “3. Your turn”' : 'Asks for it once they’ve signed') };
    if (p.payments.length) box.append(el('ul', { class: 'pays' }, p.payments.map((m) => el('li', {}, el('div', {}, el('b', { text: m.label }), el('span', { text: WORDS[m.status](m) })), el('strong', { text: dollars(m.cents) }),
      el('div', { class: 'acts' }, m.status === 'due' ? [sure('Mark as paid', 'Yes, they paid another way', () => act({ act: 'mark', id: m.id }, 'Marked paid.')), sure('Remove', 'Yes, remove', () => act({ act: 'remove', id: m.id }, 'Removed.'))] : m.how === 'other' && m.status === 'paid' ? sure('Undo', 'Yes, it’s not paid', () => act({ act: 'unmark', id: m.id }, 'Back to unpaid.')) : m.how === 'stripe' && m.status !== 'processing' ? el('button', { type: 'button', class: 'plain', text: 'Receipt', onclick: () => openReceipt(m.id) }) : null)))));
    const first = !p.payments.length, amount = input(first ? 'Total price' : 'How much', '', { inputmode: 'decimal', maxlength: 12, placeholder: '2,500' }), label = first ? null : input('What it’s for', '', { maxlength: 80 });
    const split = el('select', {}, (first ? [['half', 'Half once they sign, half when it works'], ['now', 'All of it once they sign'], ['works', 'All of it when it works']] : [['now', 'Once they’ve signed'], ['works', 'When it works']]).map(([v, t]) => el('option', { value: v, text: t })));
    const err = el('p', { class: 'err', role: 'alert' });
    const form = el('form', { class: 'fill', autocomplete: 'off', novalidate: true, onsubmit: (e) => {
      e.preventDefault(); err.textContent = '';
      const raw = amount.i.value.replace(/[$,\s]/g, ''), cents = /^\d+(\.\d{1,2})?$/.test(raw) ? Math.round(raw * 100) : 0;
      if (cents < 100 || cents > 5000000 || (split.value === 'half' && cents < 200)) { err.textContent = 'Type an amount between $1 and $50,000, like 2,500.'; return; }
      if (label && !label.i.value.trim()) { err.textContent = 'Say what it’s for.'; return; }
      const half = Math.ceil(cents / 2), v = split.value;
      act({ act: 'add', project: p.id, payments: first ? (v === 'half' ? [{ label: 'First half', cents: half, due: 'now' }, { label: 'Last half', cents: cents - half, due: 'works' }] : [{ label: 'Full price', cents, due: v }]) : [{ label: label.i.value, cents, due: v }] }, 'Added.');
    } }, label ? label.box : null, amount.box, el('label', {}, first ? 'How it’s split' : 'When to ask for it', split), err, el('button', { class: 'act', text: first ? 'Set the price' : 'Add it' }));
    box.append(first ? form : el('details', { class: 'more' }, el('summary', { text: 'Add another payment' }), form));
    return box;
  }

  const folds = new Set();

  /* ---------- The list, from her side ---------- */
  const FLAGS = { said: 'commented', answered: 'answered', ticked: 'checked this off', asked: 'asked for this' };
  const EXTRA = 'This one’s outside what we agreed, so I’ll send you a price before I start. No rush, and no pressure.';
  const leave = () => !unsaved || confirm('You have changes to the project you haven’t saved. Leave them behind?');
  async function item(body, id, done) {
    if (!leave()) return { ok: false, stay: true };
    const r = await call('/desk/item', body);
    if (r.ok || r.late) { unsaved = false; await get(); backTo(id || r.id); note(r.late ? 'That one just changed. Here’s where it is now.' : done); return null; }
    return r;
  }
  const tap = (label, body, id, done) => { const b = el('button', { type: 'button', class: 'plain', text: label, onclick: async () => { b.disabled = true; const r = await item(body, id, done); b.disabled = false; if (r && !r.stay && !gone(r)) note(OOPS); } }); return b; };

  function tasks(c, p) {
    const box = el('div', { class: 'list' });
    if (!p.items) { box.append(el('p', { class: 'strip2', text: 'Add the newest worker.js in Cloudflare to use the shared list.' })); return box; }
    const row = (i, group) => {
      const done = i.status === 'done', asks = i.status === 'request', extra = i.status === 'extra', at = group ? group.indexOf(i) : -1;
      const check = !asks && !extra && i.status !== 'closed' ? el('input', { type: 'checkbox', checked: done, onchange: async () => { check.disabled = true; const r = await item({ act: check.checked ? 'check' : 'reopen', id: i.id }, i.id, done ? 'Back on the list.' : i.side === 'you' ? 'Done. It’s under Done now.' : 'Checked off.'); if (r) { check.disabled = false; check.checked = done; if (!r.stay && !gone(r)) note(OOPS); } } }) : null;
      const move = (to) => { const ids = group.map((x) => x.id); ids.splice(at, 1); ids.splice(to, 0, i.id); return { act: 'order', project: p.id, ids }; };
      const reply = writer('say:' + i.id, { open: i.comments.length || i.flag ? 'Write back' : 'Comment', label: 'Your comment', send: 'Send it', about: p.stage === 'agreement' ? 'They’ll see this once the work opens.' : 'They’ll see this on their page. It’s emailed to them too, unless one is already waiting for them.', run: (text) => item({ act: 'say', id: i.id, text }, i.id, 'Sent.') });
      const more = asks ? writer('extra:' + i.id, { open: 'That’s extra', value: EXTRA, label: 'What to tell them', send: 'Send it', about: 'This tells them it’s extra. Change the words however you like.', run: (text) => item({ act: 'extra', id: i.id, text }, i.id, 'Sent. It’s marked as extra.') }) : null;
      const edit = writer('edit:' + i.id, { open: 'Edit', value: i.text, rows: 2, label: 'The words', send: 'Save it', run: (text) => item({ act: 'edit', id: i.id, text }, i.id, 'Saved.'), more: [
        at > 0 ? tap('Move up', move(at - 1), i.id, 'Moved up.') : null, at >= 0 && at < group.length - 1 ? tap('Move down', move(at + 1), i.id, 'Moved down.') : null,
        sure('Remove', i.comments.length || i.answer ? 'Yes, remove it and what was written' : 'Yes, remove it', async () => { const r = await item({ act: 'remove', id: i.id }, null, 'Removed.'); if (r && !r.stay && !gone(r)) note(OOPS); })] });
      const meta = done ? (i.done_text == null ? (i.answer ? 'Answered by ' : 'Checked off by ') + i.done_by + ', ' + short(i.done_at) : i.done_text) : i.asked_by ? 'Asked by ' + i.asked_by + ', ' + short(i.created) + (extra ? '. Extra: they’re waiting for a price' : i.status === 'closed' ? '. Answered' : '') : i.kind === 'ask' ? 'Waiting for an answer' : '';
      /* One line each. The buttons come out when she asks for them, or when something needs her. */
      const key = 'it' + i.id, busy = i.flag || asks || extra, shown = busy || folds.has(key) || ['say:', 'edit:', 'extra:'].some((k) => drafts.has(k + i.id) || unfolded.has(k + i.id));
      const inside = el('div', { class: 'inside2', hidden: !shown }, talk(i, (x) => x.owner), el('div', { class: 'acts' }, asks || extra ? tap('Add it to your list', { act: 'take', id: i.id }, i.id, 'Added to your list.') : null, more && more.btn, reply.btn, asks || extra ? tap('It’s answered', { act: 'close', id: i.id }, i.id, 'Marked as answered.') : null, i.status === 'closed' ? tap('Open it again', { act: 'reopen', id: i.id }, i.id, 'It’s open again.') : null, edit.btn), reply.form, more && more.form, edit.form);
      const n = i.comments.length, words = n ? n + (n === 1 ? ' comment' : ' comments') : 'Options';
      const tog = busy ? null : el('button', { type: 'button', class: 'plain tog', 'aria-expanded': String(shown), 'aria-label': words + ' for: ' + i.text, text: words, onclick: () => { const on = inside.hidden; inside.hidden = !on; tog.setAttribute('aria-expanded', String(on)); folds[on ? 'add' : 'delete'](key); } });
      return el('li', { class: 'item' + (i.flag ? ' new' : ''), id: 'i-' + i.id, tabindex: '-1' },
        i.flag ? el('p', { class: 'flag' }, el('b', { text: i.flag_who + ' ' + FLAGS[i.flag] }), tap('Got it', { act: 'ok', id: i.id }, i.id, 'Cleared.')) : null,
        el('div', { class: 'line1' }, check ? el('label', { class: 'need' }, check, el('span', { text: i.text })) : el('p', { class: 'what keep' }, linked(i.text)), tog),
        el('div', { class: check ? 'under in' : 'under' }, i.answer ? el('p', { class: 'keep said' }, linked(i.answer)) : null, meta ? el('p', { class: 'byline', text: meta }) : null, inside));
    };
    const adder = (side, label) => {
      const key = 'add:' + side + p.id, i = input(label, drafts.get(key), { maxlength: 2000, oninput: () => { i.i.value ? drafts.set(key, i.i.value) : drafts.delete(key); } }), ask = el('input', { type: 'checkbox' }), err = el('p', { class: 'err', role: 'alert' });
      return el('form', { class: 'fill quick', autocomplete: 'off', novalidate: true, onsubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        const text = i.i.value.trim();
        if (!text) { err.textContent = 'Type something first.'; return; }
        drafts.delete(key);
        const r = await item({ act: 'add', project: p.id, side, kind: ask.checked ? 'ask' : 'do', text }, null, 'Added.');
        if (r) { drafts.set(key, text); if (!r.stay && !gone(r)) err.textContent = OOPS; }
        else { const n = document.querySelector('[data-add="' + side + '"] input'); if (n) n.focus({ preventScroll: true }); }
      }, 'data-add': side }, i.box, el('button', { class: 'act slim', text: 'Add it' }), side === 'them' ? el('label', { class: 'tick' }, ask, 'It’s a question, so give them a box to answer in') : null, err);
    };
    const ul = (items) => el('ul', { class: 'items' }, items);
    const part = (title, items, empty, ...rest) => el('section', { class: 'col' }, el('h3', {}, title), items.length ? ul(items) : empty ? el('p', { class: 'fine', text: empty }) : null, ...rest);
    const all = p.items, asks = all.filter((i) => i.status === 'request' || i.status === 'extra' || (i.status === 'closed' && i.flag)), them = all.filter((i) => i.side === 'them'), need = them.filter((i) => i.status === 'open'), mine = all.filter((i) => i.side === 'you' && i.status === 'open');
    const got = them.filter((i) => i.status === 'done'), did = all.filter((i) => i.side === 'you' && i.status === 'done').sort((a, b) => b.done_at - a.done_at), closed = all.filter((i) => i.status === 'closed' && !i.flag);
    /* Something they've just dealt with stays in view until she's seen it */
    const late = did.filter((i) => i.flag), fresh = got.filter((i) => i.flag), past = did.length + got.length + closed.length;
    box.append(el('div', { class: 'pills', role: 'group', 'aria-label': 'Which items to show' }, [['', 'To do'], ['done', 'Done (' + past + ')']].map(([k, t]) => el('button', { type: 'button', 'aria-pressed': String((view.show || '') === k), text: t, onclick: () => { if (!leave()) return; unsaved = false; view.show = k; draw(); } }))));
    if (view.show === 'done') {
      box.append(el('div', { class: 'cols' }, part('What you’ve done', did.map((i) => row(i)), 'Nothing yet.'), part('What they’ve done', got.map((i) => row(i)), 'Nothing yet.'), closed.length ? part('Questions you’ve answered', closed.map((i) => row(i))) : null));
      return box;
    }
    const mail = need.length && p.stage !== 'agreement' ? mailer(p.told ? 'Email them this list again' : 'Email them this list', { project: p.id }, get) : null;
    if (asks.length || late.length) box.append(part(asks.length ? 'They asked for' : 'New on finished work', [...asks, ...late].map((i) => row(i))));
    box.append(el('div', { class: 'cols' },
      part('Your turn', mine.map((i) => row(i, mine)), 'Nothing on your list.', adder('you', 'Add something you’ll do')),
      part('Their turn', [...fresh.map((i) => row(i)), ...need.map((i) => row(i, need))], 'Nothing right now.', adder('them', 'Add something you need'), mail ? el('p', { class: 'acts' }, mail.b, p.told ? el('span', { class: 'fine', text: 'Emailed ' + short(p.told) }) : null) : null, mail ? mail.spot : null)));
    return box;
  }

  function memo(p) {
    if (p.memo == null) return el('p', { class: 'strip2', text: 'Add the newest worker.js in Cloudflare to use private notes.' });
    const w = writer('memo:' + p.id, { always: true, rows: 12, value: p.memo, label: 'Private notes', about: 'Only you can see these. Please don’t keep passwords here.', send: 'Save your notes', run: async (body) => {
      if (!leave()) return { ok: true };
      const r = await call('/desk/memo', { project: p.id, body });
      if (r.ok) { unsaved = false; await get(); note('Saved. Only you can see it.'); }
      return r;
    } });
    return w.form;
  }

  /* Everything the first two menu items need, from every client at once */
  function today() {
    const jobs = clients.flatMap((c) => c.projects.map((p) => ({ c, p, where: c.name + (c.projects.length > 1 ? ', ' + p.title : '') })));
    const line = (j, id, what, words, tab) => el('li', {}, el('button', { type: 'button', onclick: () => go({ at: 'client', c: j.c.id, p: j.p.id, tab: tab || 'work' }, id) }, el('b', { text: what }), words ? el('span', { class: 'cut', text: words }) : null, el('span', { class: 'where', text: what === j.c.name ? j.p.title : j.where })));
    const each = (j, test, make) => (j.p.items || []).filter(test).map(make);
    const news = jobs.flatMap((j) => each(j, (i) => i.flag, (i) => ({ at: i.flag_at, n: line(j, i.id, i.flag_who + ' ' + FLAGS[i.flag].replace(' this', ' something'), i.flag === 'answered' ? i.answer : i.flag === 'said' && i.comments.length ? i.comments[i.comments.length - 1].body : i.text) }))).sort((a, b) => b.at - a.at).map((x) => x.n);
    const wait = jobs.map((j) => { const n = each(j, (i) => i.side === 'them' && i.status === 'open', (i) => i).length, on = j.p.stage !== 'agreement', sign = j.p.papers.some((a) => a.status === 'sent'), owed = j.p.payments.filter((m) => m.status === 'due' && j.p.papers.some((a) => a.status === 'signed') && (m.due === 'now' || j.p.stage === 'try' || j.p.stage === 'handoff')).reduce((t, m) => t + m.cents, 0);
      const words = [sign ? 'Sign the agreement' : '', owed ? 'Pay ' + dollars(owed) : '', on && n ? (n === 1 ? '1 thing on their list' : n + ' things on their list') : ''].filter(Boolean); return words.length ? line(j, null, j.c.name, words.join('. '), sign ? 'agreement' : owed ? 'payments' : 'work') : null; }).filter(Boolean);
    const mine = jobs.filter((j) => j.p.stage !== 'agreement').flatMap((j) => each(j, (i) => i.side === 'you' && i.status === 'open', (i) => line(j, i.id, i.text, '')));
    return { news, wait, mine };
  }

  /* A new project only needs a name to start */
  function another(c) {
    const name = input('What’s the project called?', '', { maxlength: 120 }), err = el('p', { class: 'err', role: 'alert' });
    return el('details', { class: 'more' }, el('summary', { text: 'Start another project' }), el('form', { class: 'fill', autocomplete: 'off', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!name.i.value.trim()) { err.textContent = 'It needs a name.'; return; }
      if (unsaved && !confirm('You have changes you haven’t saved. Leave them behind?')) return;
      const r = await call('/desk/project', { client: c.id, title: name.i.value, stage: 'agreement', data: {} });
      if (r.ok) { unsaved = false; see({ at: 'client', c: c.id, p: r.id }); await get(); note('Added. They’ll see it the next time they open the page.'); } else if (!gone(r)) err.textContent = OOPS;
    } }, name.box, err, el('button', { class: 'act', text: 'Add it' })));
  }

  function standard() {
    const w = input('Your standard project agreement', wording, { rows: 24, maxlength: 40000 }), err = el('p', { class: 'err', role: 'alert' });
    return el('form', { class: 'signs', oninput: () => { unsaved = true; }, onsubmit: async (e) => {
      e.preventDefault();
      const r = await call('/desk/wording', { body: w.i.value });
      if (r.ok) { unsaved = false; await get(); note('Saved. New agreements will start from this.'); } else if (!gone(r)) err.textContent = OOPS;
    } }, el('p', { text: 'Every new agreement starts from this. The words in {curly brackets} fill themselves in from the project. Changing it doesn’t change anything you’ve already sent.' }), w.box, err, el('div', { class: 'acts' }, el('button', { class: 'act', text: 'Save it' }), own ? sure('Go back to the original', 'Yes, replace mine', async () => { const r = await call('/desk/wording', { reset: true }); if (r.ok) { unsaved = false; await get(); note('Back to the original.'); } else if (!gone(r)) note(OOPS); }) : null));
  }

  const LABEL = { agreement: 'Agreement', work: 'The work', try: 'Their turn', handoff: 'Handed off' };

  /* ---------- Where she is: one menu item, and inside a project, one tab ---------- */
  const TABS = [['work', 'The work'], ['agreement', 'Agreement'], ['payments', 'Payments'], ['handoff', 'The handoff'], ['notes', 'Notes'], ['setup', 'People and settings']];
  let view = { at: 'activity' };
  const address = (v) => (v.at !== 'client' ? '#' + v.at : v.p ? '#p=' + v.p + '&t=' + (v.tab || '') : '#c=' + v.c);
  function place() {
    const h = location.hash, m = /^#p=([0-9a-f]+)(?:&t=(\w*))?$/.exec(h), n = /^#c=([0-9a-f]+)$/.exec(h);
    if (m) { const c = clients.find((x) => x.projects.some((p) => p.id === m[1])); return c ? { at: 'client', c: c.id, p: m[1], tab: m[2] } : { at: 'activity' }; }
    if (n) return { at: 'client', c: n[1] };
    return { at: ['mine', 'clients', 'add', 'wording'].includes(h.slice(1)) ? h.slice(1) : 'activity' };
  }
  /* Remembers the place in the address, so refresh and the back button work */
  function see(v) { view = v; if (address(v) !== location.hash) history.pushState(null, '', address(v)); }
  function go(v, id) {
    if (!leave()) return;
    unsaved = false; folds.delete('move'); see(v); fly(false); draw();
    const n = id && document.getElementById('i-' + id);
    if (n) { n.scrollIntoView({ block: 'center' }); backTo(id); }
    else { scrollTo(0, 0); const t = app.querySelector('.pane h1'); if (t) t.focus({ preventScroll: true }); }
    if (v.at === 'activity' || v.at === 'mine') get();
  }
  addEventListener('popstate', () => {
    if (!leave()) { history.pushState(null, '', address(view)); return; }
    unsaved = false; view = place(); draw(); scrollTo(0, 0);
  });

  /* The list of clients that slides out of the menu */
  let away;
  function fly(on) { clearTimeout(away); const f = document.getElementById('fly'); if (f) f.hidden = !on; }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fly(false); });

  function menu(now) {
    const b = (at, text, n) => el('button', { type: 'button', 'aria-current': view.at === at ? 'page' : null, onclick: () => go({ at }) }, el('span', { text }), n ? el('em', { text: String(n), 'aria-label': n + (at === 'activity' ? ' new' : ' to do') }) : null);
    const news = (c) => c.projects.reduce((t, p) => t + (p.items || []).filter((i) => i.flag).length, 0), here = view.at === 'client' && clients.find((c) => c.id === view.c);
    const pop = clients.length ? el('div', { id: 'fly', hidden: true }, clients.map((c) => el('button', { type: 'button', 'aria-current': here === c ? 'true' : null, onclick: () => go({ at: 'client', c: c.id }) }, el('span', { text: c.name }), news(c) ? el('em', { text: String(news(c)) }) : null))) : null;
    const over = (on) => (e) => { if (e.pointerType !== 'mouse') return; clearTimeout(away); if (on) fly(true); else away = setTimeout(() => fly(false), 250); };
    return el('nav', { class: 'side', 'aria-label': 'Your desk' }, el('div', { class: 'stick' }, b('activity', 'Client activity', now.news.length), b('mine', 'Your list', now.mine.length),
      el('div', { class: 'has', onpointerenter: over(true), onpointerleave: over(false) }, b('clients', 'Clients'), pop), here ? el('button', { type: 'button', class: 'sub', 'aria-current': 'page', onclick: () => go({ at: 'client', c: here.id }), text: here.name }) : null,
      el('hr'), b('add', 'Add a client'), wording ? b('wording', 'Standard agreement') : null));
  }

  /* One client: which project, where it is, then a tab at a time */
  function client(c) {
    const p = c.projects.find((x) => x.id === view.p) || c.projects[0], people = el('div', {}, el('h3', { text: 'Who can sign in' }), peopleList(c.people, { client: c.id, edit: true, seen: true, reload: async () => { if (!leave()) return; unsaved = false; await get(); } }));
    const drop = el('div', { class: 'danger' }, sure('Remove ' + c.name, 'Yes, remove them and everything here for good', async () => { const r = await call('/desk/remove', { client: c.id }); if (r.ok) { unsaved = false; see({ at: 'clients' }); await get(); note('Removed. Nobody there can sign in anymore.'); } else if (!gone(r)) note(OOPS); }));
    const top = (...more) => el('header', { class: 'phead' }, el('div', { class: 'bar1' }, el('h1', { tabindex: '-1', text: c.name }), el('a', { href: 'project.html?client=' + c.id, text: 'See what they see' })), ...more);
    if (!p) return [top(), another(c), people, drop];
    view.p = p.id;
    const tab = TABS.some(([k]) => k === view.tab) ? view.tab : p.stage === 'agreement' ? 'agreement' : 'work'; view.tab = tab;
    history.replaceState(null, '', address(view));
    const goes = [p.papers.some((a) => a.status === 'signed') ? 'its signed agreement' : '', p.payments.some((m) => m.status !== 'due') ? 'its payment history' : ''].filter(Boolean), flags = (p.items || []).filter((i) => i.flag).length;
    const move = el('details', { class: 'move', open: folds.has('move'), ontoggle: () => folds[move.open ? 'add' : 'delete']('move') }, el('summary', {}, el('span', { text: 'Now at: ' + (STEPS.findIndex((x) => x[0] === p.stage) + 1) + '. ' + STEPS.find((x) => x[0] === p.stage)[1] }), el('u', { text: 'Change' })), steps(p));
    const name = input('Project name', p.title, { maxlength: 120 });
    const body = {
      work: () => tasks(c, p),
      agreement: () => [wording ? papers(c, p) : null, brief(p)],
      payments: () => (stripe ? money(c, p) : null),
      handoff: () => keys(p),
      notes: () => memo(p),
      setup: () => [people, el('h3', { text: 'This project' }), saver(p, () => ({ title: name.i.value }), name.box), another(c), el('div', { class: 'danger' }, sure('Remove this project', goes.length ? 'Yes, remove it, along with ' + goes.join(' and ') : 'Yes, remove it for good', async () => {
        const r = await call('/desk/remove', { project: p.id });
        if (r.ok) { unsaved = false; see({ at: 'client', c: c.id }); await get(); note('Removed ' + p.title + '.'); } else if (!gone(r)) note(OOPS);
      })), drop]
    }[tab]();
    return [top(c.projects.length > 1 ? el('div', { class: 'pills', role: 'group', 'aria-label': 'Projects' }, c.projects.map((x) => el('button', { type: 'button', 'aria-pressed': String(x === p), text: x.title, onclick: () => go({ at: 'client', c: c.id, p: x.id }) }))) : el('p', { class: 'fine', text: p.title }), move,
      el('nav', { class: 'tabs2', 'aria-label': p.title }, TABS.map(([k, t]) => el('button', { type: 'button', 'aria-current': k === tab ? 'page' : null, onclick: () => go({ at: 'client', c: c.id, p: p.id, tab: k }) }, el('span', { text: t }), k === 'work' && flags ? el('em', { text: String(flags) }) : null)))),
      el('div', { class: 'tab' }, body)];
  }

  function draw() {
    const now = today(), head = (t, about) => el('header', { class: 'phead' }, el('h1', { tabindex: '-1', text: t }), about ? el('p', { text: about }) : null);
    const list = (items, empty) => (items.length ? el('ul', { class: 'clients' }, items) : el('p', { class: 'fine', text: empty }));
    if (!clients.length && view.at !== 'wording') view = { at: 'add' };
    const c = view.at === 'client' && clients.find((x) => x.id === view.c);
    if (view.at === 'client' && !c) view = { at: 'clients' };
    const body = c ? client(c) : {
      activity: () => [head('Client activity'), el('section', { class: 'col' }, el('h3', { text: 'New from your clients' }), list(now.news, 'Nothing new. Nobody needs you right now.')), el('section', { class: 'col' }, el('h3', { text: 'Waiting on them' }), list(now.wait, 'You’re not waiting on anyone.'))],
      mine: () => [head('Your list', 'Everything you’ve said you’ll do, for every client.'), list(now.mine, 'Nothing on your list.')],
      clients: () => [head('Clients'), list(clients.map((x) => el('li', {}, el('button', { type: 'button', onclick: () => go({ at: 'client', c: x.id }) }, el('b', { text: x.name }), el('span', { class: 'where', text: x.projects.map((p) => p.title + ': ' + LABEL[p.stage]).join(', ') || 'No project yet' })))), '')],
      add: () => [head(clients.length ? 'Add a client' : 'Add your first client'), adder(), paster()],
      wording: () => [head('Standard agreement'), standard()]
    }[view.at]();
    const old = document.getElementById('fly'), out = old && !old.hidden && old.matches(':hover');
    app.replaceChildren(el('div', { class: 'dash' }, menu(now), el('div', { class: 'pane' }, body)));
    if (out) fly(true);
    document.title = (c ? c.name : app.querySelector('.pane h1').textContent) + ': Your desk';
  }
  let first = true;
  async function get() {
    const r = await call('/desk');
    if (gone(r)) return;
    if (r.status === 403) return location.replace('project.html');
    if (!r.ok) return app.replaceChildren(el('section', { class: 'hero' }, el('h1', { text: 'That didn’t load.' }), el('p', {}, el('button', { type: 'button', class: 'act', text: 'Try again', onclick: get }))));
    clients = r.clients; wording = r.wording; own = r.own; stripe = r.stripe; clients.forEach((c) => c.projects.forEach((p) => { p.papers = p.papers || []; p.payments = p.payments || []; }));
    if (first) view = place();
    draw();
    if (first) { first = false; const t = view.tab, p = view.at === 'client' && view.p, on = p && clients.flatMap((c) => c.projects).find((x) => x.id === p), i = on && (on.items || []).find((x) => x.flag); if (i && t === 'work') { const n = document.getElementById('i-' + i.id); if (n) n.scrollIntoView({ block: 'center' }); } }
  }
  get();
})();
