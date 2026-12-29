/* Shared by the sign-in, project and desk pages. Everything private lives behind the Worker, never in this site. */
const API = 'https://api.radcrafters.com';
const TURNSTILE = '0x4AAAAAAHGPx2rvRbMIIO70';

async function call(path, body) {
  let r;
  try {
    r = await fetch(API + path, body
      ? { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { credentials: 'include' });
  } catch (e) { return { ok: false, status: 0 }; }
  let d = {};
  try { d = await r.json(); } catch (e) {}
  return { ...d, ok: r.ok && !!d.ok, status: r.status };
}

/* Builds elements with plain text only, so nothing typed into a project can ever run as code. */
function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k in props || {}) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else if (k === 'value' || k === 'checked') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return e;
}

let noteTimer;
function note(text) {
  const n = document.getElementById('note');
  n.textContent = text; n.hidden = false;
  clearTimeout(noteTimer); noteTimer = setTimeout(() => { n.hidden = true; }, 5000);
}
const OOPS = 'That didn’t go through. Please try again.';
const writeTo = (to, subject, body) => 'mailto:' + encodeURIComponent(to).replace('%40', '@') + '?subject=' + encodeURIComponent(subject) + (body ? '&body=' + encodeURIComponent(body) : '');

/* A button that asks once more before it does something that can't be undone */
function sure(label, ask, run) {
  const b = el('button', { type: 'button', class: 'plain', text: label });
  let armed = false, t;
  const rest = () => { armed = false; b.textContent = label; b.classList.remove('hot'); };
  b.addEventListener('click', async () => {
    if (!armed) { armed = true; b.textContent = ask; b.classList.add('hot'); t = setTimeout(rest, 6000); return; }
    clearTimeout(t); rest(); b.disabled = true;
    await run();
    b.disabled = false;
  });
  return b;
}

const outButton = document.getElementById('out');
if (outButton) outButton.addEventListener('click', async () => {
  const r = await call('/leave', {});
  if (r.ok) location.replace('./'); else note(OOPS);
});
/* Signed out elsewhere, removed, or the 30 days are up */
const gone = (r) => { if (r.status === 401) { location.replace('./'); return true; } return false; };

const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const dollars = (cents) => '$' + (cents / 100).toLocaleString('en-US', cents % 100 ? { minimumFractionDigits: 2 } : {});
/* Opens Stripe's receipt. The tab opens first, so browsers don't block it. */
async function openReceipt(id) {
  const tab = window.open('', '_blank');
  const r = await call('/receipt', { payment: id });
  if (r.ok && /^https:\/\//.test(r.url)) { if (tab) { tab.opener = null; tab.location = r.url; } else location.href = r.url; return; }
  if (tab) tab.close();
  if (!gone(r)) note('I couldn’t get that receipt. Please try again.');
}
/* An agreement's words, with both signatures. "# " starts a heading. */
function paper(a, client) {
  const words = a.body.split(/\n{2,}/).flatMap((part) => {
    const m = /^# (.*)\n?([\s\S]*)$/.exec(part), text = m ? m[2] : part;
    return [m ? el('h4', { text: m[1] }) : null, text ? el('p', { class: 'keep', text }) : null];
  });
  const line = (who, name, t) => el('div', {}, el('dt', { text: who }), el('dd', {}, name ? [el('b', { text: name }), 'Signed online, ' + day(t)] : 'Not signed yet'));
  return el('article', { class: 'paper' }, el('h3', { text: a.title }), words, el('dl', { class: 'names' }, line('For ' + client, a.signed_name, a.signed_at), line('For Radcrafters LLC', a.from_name, a.from_at)));
}
/* Hands over the branded PDF. If a name uses letters the brand fonts don't have, or the tools can't load, it prints plainly instead. */
const printer = (a, client, project) => {
  const label = 'Download the PDF', b = el('button', { type: 'button', class: 'plain', text: label });
  b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = 'Making it';
    try {
      const url = URL.createObjectURL(new Blob([await agreementPdf(a, client, project)], { type: 'application/pdf' }));
      const link = el('a', { href: url, download: `${a.title} ${client}`.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() + '.pdf' });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      console.error(e);
      const old = document.getElementById('print'); if (old) old.remove();
      document.body.append(el('div', { id: 'print' }, el('p', { class: 'mark' }, 'radcrafters', el('i')), paper(a, client), el('p', { class: 'keep', text: 'Fingerprint of these words: ' + a.hash })));
      print();
    }
    b.disabled = false; b.textContent = label;
  });
  return b;
};

/* The form for adding someone, and the list of who can sign in. Used on both pages. */
const ROLES = { lead: 'Signs, pays and sees everything', team: 'Sees everything and asks for help, but can’t sign or pay' };
/* Shows the exact email first, then sends it from the site. No mail app needed. */
function mailer(label, what, sent) {
  const spot = el('div', { class: 'letter', hidden: true });
  const shut = () => { spot.hidden = true; spot.replaceChildren(); b.hidden = false; };
  const b = el('button', { type: 'button', class: 'plain', text: label, onclick: async () => {
    b.disabled = true;
    const r = await call('/tell', { ...what, look: true });
    b.disabled = false;
    if (!r.ok) { if (!gone(r)) note(r.late ? 'That agreement isn’t waiting anymore. Refresh the page to see where it is.' : r.status === 404 ? 'This needs the newest worker.js in Cloudflare.' : OOPS); return; }
    const go = el('button', { type: 'button', class: 'act', text: 'Send it', onclick: async () => {
      go.disabled = true; go.textContent = 'Sending it';
      const x = await call('/tell', what);
      go.disabled = false; go.textContent = 'Send it';
      if (x.ok) { shut(); await sent(); note('Sent.'); }
      else if (!gone(x)) note(x.wait ? 'They’ve had three of these today. Try again tomorrow, or write to them yourself.' : OOPS);
    } });
    b.hidden = true; spot.hidden = false;
    spot.replaceChildren(el('dl', {}, [['To', r.to.join('\n')], ['Subject', r.subject]].map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { class: 'keep', text: v })))), el('p', { class: 'keep', text: r.text }), el('div', { class: 'acts' }, go, el('button', { type: 'button', class: 'plain', text: 'Never mind', onclick: shut })));
    go.focus({ preventScroll: true });
  } });
  return { b, spot };
}
function peopleList(list, o) {
  const act = async (body, done) => {
    const r = await call('/people', { client: o.client, ...body });
    if (r.ok) { await o.reload(); note(done); }
    else if (!gone(r)) note(r.last ? 'Someone has to be able to sign and pay. Give that to another person first.' : OOPS);
  };
  const rows = list.map((p) => { const mail = o.edit ? mailer(p.told ? 'Email the link again' : 'Email them the link', { person: p.id }, o.reload) : null; return el('li', {}, el('b', { text: p.name + (o.me === p.id ? ' (you)' : '') }), el('span', {}, ROLES[p.role], el('br'), p.email, o.seen ? el('br') : null, o.seen ? (p.seen ? 'Last signed in ' + new Date(p.seen).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : 'Hasn’t signed in yet' + (p.told ? '. Emailed ' + day(p.told) : '')) : null),
    o.edit ? el('div', { class: 'acts' },
      mail.b,
      el('button', { type: 'button', class: 'plain', text: p.role === 'lead' ? 'Don’t let them sign or pay' : 'Let them sign and pay', onclick: () => act({ act: 'role', id: p.id, role: p.role === 'lead' ? 'team' : 'lead' }, 'Changed.') }),
      sure('Remove', 'Yes, remove', () => act({ act: 'remove', id: p.id }, p.name + ' can’t sign in anymore.'))) : null, mail ? mail.spot : null); });
  const ul = el('ul', { class: 'who' }, rows);
  if (!o.edit) return [ul];
  const name = el('input', { type: 'text', maxlength: 120, autocomplete: 'off' }), email = el('input', { type: 'email', maxlength: 200, autocomplete: 'off' });
  const role = el('input', { type: 'checkbox' }), err = el('p', { class: 'err', role: 'alert' });
  const form = el('form', { class: 'fill', novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!name.value.trim()) { err.textContent = 'What’s their name?'; return; }
    if (!/^\S+@\S+\.\S+$/.test(email.value.trim())) { err.textContent = 'That email doesn’t look quite right.'; return; }
    const r = await call('/people', { act: 'add', client: o.client, name: name.value, email: email.value, role: role.checked ? 'lead' : 'team' });
    if (r.ok) { await o.reload(); note('Added. You can email them the link when you’re ready.'); }
    else if (!gone(r)) err.textContent = r.taken ? 'That email can’t be added. It may already be set up.' : OOPS;
  } }, el('label', {}, 'Their name', name), el('label', {}, 'Their email', email), el('label', { class: 'tick' }, role, 'They can sign and pay'), err, el('button', { class: 'act', text: 'Add them' }));
  return [ul, el('details', { class: 'more' }, el('summary', { text: 'Add someone' }), form)];
}

/* ---------- The shared list, used on both pages ---------- */

/* What someone is in the middle of typing, kept while the page redraws */
const drafts = new Map(), unfolded = new Set();
addEventListener('beforeunload', (e) => { if ([...drafts.values()].some((v) => v.trim())) e.preventDefault(); });
const short = (t) => new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
/* Web addresses become links. Everything else stays plain text. */
const linked = (text) => text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]’”])/).map((t, i) => (i % 2 ? el('a', { href: t, target: '_blank', rel: 'noopener noreferrer', text: t }) : t));
const talk = (item, mine, since) => (item.comments.length ? el('ul', { class: 'talk', 'aria-label': 'Comments' }, item.comments.map((c) => el('li', { class: c.owner ? 'hers' : null },
  el('p', { class: 'byline' }, el('b', { text: mine(c) ? 'You' : c.who }), ' ' + short(c.at), !mine(c) && since != null && c.at > since ? el('em', { text: 'New' }) : null), el('p', { class: 'keep' }, linked(c.body))))) : null);

/* A box to type in, folded behind a button. What's typed survives a redraw, and only clears once it's sent. */
function writer(key, o) {
  const box = el('textarea', { rows: o.rows || 3, maxlength: 4000, value: drafts.has(key) ? drafts.get(key) : o.value || '', 'aria-label': o.label, placeholder: o.hint, oninput: () => { box.value === (o.value || '') ? drafts.delete(key) : drafts.set(key, box.value); } });
  const err = el('p', { class: 'err', role: 'alert' }), go = el('button', { class: 'act slim', text: o.send });
  const form = el('form', { class: 'write', hidden: !(o.always || drafts.has(key) || unfolded.has(key)), novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!box.value.trim()) { err.textContent = 'Type something first.'; box.focus(); return; }
    go.disabled = true;
    const old = drafts.get(key); drafts.delete(key); unfolded.delete(key);
    const r = await o.run(box.value);
    go.disabled = false;
    if (r && !r.ok) { drafts.set(key, old == null ? box.value : old); if (!gone(r)) err.textContent = r.wait ? 'That’s a lot in one hour. Give it a little while, or write to me at shannon@radcrafters.com.' : r.late ? 'That one just changed. Refresh the page to see it.' : OOPS; }
  } }, o.about ? el('p', { class: 'fine', text: o.about }) : null, box, err, el('div', { class: 'acts' }, go, o.always ? null : el('button', { type: 'button', class: 'plain', text: 'Never mind', onclick: () => { drafts.delete(key); unfolded.delete(key); box.value = o.value || ''; err.textContent = ''; form.hidden = true; if (btn) { btn.hidden = false; btn.focus(); } } }), o.more));
  const btn = o.open ? el('button', { type: 'button', class: 'plain', text: o.open, hidden: !form.hidden, onclick: () => { unfolded.add(key); form.hidden = false; btn.hidden = true; box.focus(); } }) : null;
  return { btn, form };
}
/* After a redraw, puts the reader back on the thing they were working on */
const backTo = (id) => { const n = document.getElementById('i-' + id); if (n) n.focus({ preventScroll: true }); };

/* The hello above the menu. Same hours as the logo's greeting. */
const hello = (name) => { const h = new Date().getHours(), late = h < 5 || h >= 22; return el('div', { class: 'hi' }, el('span', { text: late ? 'Up late,' : h < 12 ? 'Good morning,' : h < 17 ? 'Good afternoon,' : 'Good evening,' }), el('b', { text: name.trim().split(/\s+/)[0] + (late ? '?' : '') })); };
