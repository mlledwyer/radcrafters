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

/* The form for adding someone, and the list of who can sign in. Used on both pages. */
const ROLES = { lead: 'Signs, pays and sees everything', team: 'Sees everything and asks for help, but can’t sign or pay' };
const hello = (p) => writeTo(p.email, 'Your project page is ready', `Hi ${p.name.split(' ')[0]},\n\nYour project page is ready. Go to ${location.origin}/client/ and type in this email address. You’ll get a six-digit code to sign in with, so there’s no password to remember.\n\n`);
function peopleList(list, o) {
  const act = async (body, done) => {
    const r = await call('/people', { client: o.client, ...body });
    if (r.ok) { await o.reload(); note(done); }
    else if (!gone(r)) note(r.last ? 'Someone has to be able to sign and pay. Give that to another person first.' : OOPS);
  };
  const rows = list.map((p) => el('li', {}, el('b', { text: p.name + (o.me === p.id ? ' (you)' : '') }), el('span', {}, ROLES[p.role], el('br'), p.email, o.seen ? el('br') : null, o.seen ? (p.seen ? 'Last signed in ' + new Date(p.seen).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : 'Hasn’t signed in yet') : null),
    o.edit ? el('div', { class: 'acts' },
      el('a', { href: hello(p), text: 'Send the link' }),
      el('button', { type: 'button', class: 'plain', text: p.role === 'lead' ? 'Don’t let them sign or pay' : 'Let them sign and pay', onclick: () => act({ act: 'role', id: p.id, role: p.role === 'lead' ? 'team' : 'lead' }, 'Changed.') }),
      sure('Remove', 'Yes, remove', () => act({ act: 'remove', id: p.id }, p.name + ' can’t sign in anymore.'))) : null));
  const ul = el('ul', { class: 'who' }, rows);
  if (!o.edit) return [ul];
  const name = el('input', { type: 'text', maxlength: 120, autocomplete: 'off' }), email = el('input', { type: 'email', maxlength: 200, autocomplete: 'off' });
  const role = el('input', { type: 'checkbox' }), err = el('p', { class: 'err', role: 'alert' });
  const form = el('form', { class: 'fill', novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!name.value.trim()) { err.textContent = 'What’s their name?'; return; }
    if (!/^\S+@\S+\.\S+$/.test(email.value.trim())) { err.textContent = 'That email doesn’t look quite right.'; return; }
    const r = await call('/people', { act: 'add', client: o.client, name: name.value, email: email.value, role: role.checked ? 'lead' : 'team' });
    if (r.ok) { await o.reload(); note('Added. They won’t get an email until you send them the link.'); }
    else if (!gone(r)) err.textContent = r.taken ? 'That email can’t be added. It may already be set up.' : OOPS;
  } }, el('label', {}, 'Their name', name), el('label', {}, 'Their email', email), el('label', { class: 'tick' }, role, 'They can sign and pay'), err, el('button', { class: 'act', text: 'Add them' }));
  return [ul, el('details', { class: 'more' }, el('summary', { text: 'Add someone' }), form)];
}
