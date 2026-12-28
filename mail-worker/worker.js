// Radcrafters connector (Cloudflare Worker "radcrafters-mail"). Two jobs:
// 1. Mail: takes the site's five questions, checks Cloudflare Turnstile (spam protection), then emails the answers through Resend.
//    The person who wrote gets a copy, so they have a record of what they sent.
//      POST /send
// 2. The client pages: sign-in by emailed code, projects, and Shannon's own page for looking after them.
//      POST /code /enter /leave /tick /people      GET /me
//      POST /desk/client /desk/project /desk/remove GET /desk     (Shannon only)
// GET /health shows what's connected.
// Secrets (set in Cloudflare, never in this file): RESEND_API_KEY, TURNSTILE_SECRET
// Binding: DB, a D1 database. The tables are made automatically the first time they're needed.
// Optional variables: MAIL_TO, MAIL_FROM

const ALLOWED = ["https://new.radcrafters.com", "https://radcrafters.com", "https://www.radcrafters.com"];
const TO = "shannon@radcrafters.com";
const FROM = "Shannon at Radcrafters <shannon@radcrafters.com>";
const OWNER = "shannon@radcrafters.com";  // the one address that opens Shannon's own page

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    const headers = {
      "Access-Control-Allow-Origin": ALLOWED.includes(origin) ? origin : ALLOWED[1],
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Max-Age": "3600",
      "Cache-Control": "no-store",
      "Vary": "Origin",
      "Content-Type": "application/json"
    };
    const reply = (data, status = 200, extra) => new Response(JSON.stringify(data), { status, headers: { ...headers, ...extra } });
    if (request.method === "OPTIONS") return new Response(null, { headers });
    if (url.pathname === "/health") return reply({ ok: true, resend: !!env.RESEND_API_KEY, turnstile: !!env.TURNSTILE_SECRET, database: await alive(env), version: 4 });
    if (!ALLOWED.includes(origin)) return reply({ ok: false }, 403);
    try {
      if (url.pathname === "/send" && request.method === "POST") return await send(request, env, ctx, reply);
      return await portal(url, request, env, ctx, reply);
    } catch (e) { console.log("failed", url.pathname, String(e)); return reply({ ok: false }, 500); }
  }
};

const line = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, n);
const long = (v, n) => String(v == null ? "" : v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, n);
const esc = (v) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function send(request, env, ctx, reply) {
  if (!env.RESEND_API_KEY || !env.TURNSTILE_SECRET) return reply({ ok: false }, 503);
  const raw = await request.text();
  if (raw.length > 40000) return reply({ ok: false }, 413);
  let b;
  try { b = JSON.parse(raw); } catch (e) { return reply({ ok: false }, 400); }
  if (!b || typeof b !== "object") return reply({ ok: false }, 400);
  if (b.company) return reply({ ok: true });  // hidden field only bots fill in

  const name = line(b.name, 200), email = line(b.email, 200), site = line(b.site, 200);
  const answers = (Array.isArray(b.answers) ? b.answers : []).slice(0, 6).filter(Array.isArray).map((a) => [line(a[0], 200), long(a[1], 4000)]);
  if (!name || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email) || !answers.length) return reply({ ok: false }, 400);

  if (!(await human(request, env, b.token))) return reply({ ok: false, check: true }, 403);

  const rows = answers.concat([["Name", name], ["Email", email], ["Website", site || "Not given"]]);
  const text = rows.map(([k, v]) => `${k}\n${v}`).join("\n\n"), me = env.MAIL_TO || TO;
  const sent = await post(env, {
    from: env.MAIL_FROM || FROM, to: [me], reply_to: email,
    subject: `${name}: ${line(answers[0][1], 80)}`,
    text: `${text}\n\n---\nFrom the five questions on your site. Reply to this email to answer ${name}.`,
    html: page(`${name} needs a hand.`, "", rows, "Hit reply. It goes straight to them.")
  });
  if (!sent) return reply({ ok: false }, 502);

  // Their copy. If it can't be delivered, the request has still reached Shannon, so the site doesn't show an error.
  const copy = post(env, {
    from: env.MAIL_FROM || FROM, to: [email], reply_to: me,
    subject: "Got it. Here’s what you sent me.",
    text: `Got it, ${name}.\n\nYou can put this one down now. I’ll read it myself and write back to you here.\n\nThis is a copy of what you sent me, so you have it.\n\n${text}\n\n---\nWant to add something? Just reply. It comes straight to me.\n\nShannon, Radcrafters LLC\nLong Beach, California\n\nDidn’t send this? You can ignore it.`,
    html: page(`Got it, ${name}.`, p("You can put this one down now. I’ll read it myself and write back to you here.", 18) + p("This is a copy of what you sent me, so you have it.", 32), rows,
      "Want to add something? Just reply. It comes straight to me.<br><br>Shannon, Radcrafters LLC<br>Long Beach, California<br><br>Didn’t send this? You can ignore it.")
  });
  if (ctx && ctx.waitUntil) ctx.waitUntil(copy); else await copy;
  return reply({ ok: true });
}

async function human(request, env, token) {
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: String(token || ""), remoteip: request.headers.get("CF-Connecting-IP") || undefined })
  });
  return !!(await r.json()).success;
}

async function post(env, message) {
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify(message)
    });
    if (!r.ok) console.log("resend", r.status, (await r.text()).slice(0, 500));
    return r.ok;
  } catch (e) { console.log("resend", String(e)); return false; }
}

const MONO = "'DM Mono',Menlo,Consolas,'Courier New',monospace", SANS = "'Hanken Grotesk','Helvetica Neue',Helvetica,Arial,sans-serif";
const p = (t, gap) => `<p style="margin:0 0 ${gap}px">${t}</p>`;

// Light by default. Mail apps that allow it (Apple Mail, some Outlooks) switch to the dark version with the reader's settings.
function page(title, intro, rows, foot, peek = "") {
  const box = (css, body) => `<tr><td class="b" bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:3px solid #0C1618;border-radius:12px;color:#0C1618;${css}">${body}</td></tr>`;
  const gap = '<tr><td height="8" style="height:8px;font-size:0;line-height:0">&nbsp;</td></tr>';
  const list = rows.map(([k, v]) => `<p class="m" style="margin:0 0 4px;font:400 14px/20px ${MONO};color:#56656A">${esc(k)}</p><p style="margin:0 0 24px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word">${esc(v)}</p>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>Radcrafters</title>
<style>:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){.w{background-color:#0C1618!important}.b{background-color:#0C1618!important;border-color:#F3F6F6!important;color:#F3F6F6!important}.m{color:#A9B8BB!important}}
@media (max-width:480px){.b{padding-left:22px!important;padding-right:22px!important}}</style></head>
<body class="w" style="margin:0;padding:0;background-color:#FFFFFF">${peek ? `<div style="display:none;max-height:0;overflow:hidden">${esc(peek)}</div>` : ""}
<table class="w" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="background-color:#FFFFFF"><tr><td align="center" style="padding:48px 16px 56px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;border-collapse:separate">
${box(`padding:26px 32px;font:500 24px/28px ${MONO};letter-spacing:-1px`, 'radcrafters<span style="background-color:#39FF14;color:#39FF14">&#9608;</span>')}${gap}
${box(`padding:44px 32px 24px;font:400 17px/27px ${SANS}`, `<h1 style="margin:0 0 ${intro ? 18 : 28}px;font:700 38px/1.05 ${SANS};letter-spacing:-1.5px;overflow-wrap:anywhere">${esc(title)}</h1>${intro}${list}`)}${gap}
${box(`padding:26px 32px;font:400 14px/22px ${MONO}`, foot)}
</table></td></tr></table></body></html>`;
}


/* ---------- The client pages ---------- */

const MIN = 60000, DAY = 86400000;
const STAY = 30 * DAY, OWNER_STAY = 7 * DAY;  // how long a device stays signed in
const TRIES = 5;                              // guesses per code
const STAGES = ["agreement", "work", "try", "handoff"];
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

const TABLES = [
  "CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER)",
  "CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, title TEXT NOT NULL, stage TEXT NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ticks (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, need TEXT NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (project_id, need))",
  "CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, person_id TEXT REFERENCES people(id) ON DELETE CASCADE, owner INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS codes (ticket TEXT PRIMARY KEY, email TEXT NOT NULL, ip TEXT NOT NULL, hash TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS codes_email ON codes (email, created)",
  "CREATE INDEX IF NOT EXISTS codes_ip ON codes (ip, created)",
  "CREATE INDEX IF NOT EXISTS people_client ON people (client_id)",
  "CREATE INDEX IF NOT EXISTS projects_client ON projects (client_id)"
];
let ready = null;
const tables = (env) => ready || (ready = env.DB.batch(TABLES.map((t) => env.DB.prepare(t))).catch((e) => { ready = null; throw e; }));
async function alive(env) {
  if (!env.DB) return false;
  try { await tables(env); return true; } catch (e) { console.log("database", String(e)); return false; }
}

const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
const random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (v) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
/* Keyed with a secret that only Cloudflare holds, so a copy of the database can't be used to work out a code */
async function seal(env, v) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("radcrafters-portal:" + env.TURNSTILE_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(v)));
}
function sixDigits() {
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= 4294000000);  // keeps every code equally likely
  return String(n[0] % 1000000).padStart(6, "0");
}
const cookie = (value, seconds) => ({ "Set-Cookie": `__Host-rc=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict` });
const token = (request) => (/(?:^|;\s*)__Host-rc=([0-9a-f]{64})(?:;|$)/.exec(request.headers.get("Cookie") || "") || [])[1];

async function portal(url, request, env, ctx, reply) {
  if (!env.DB || !env.TURNSTILE_SECRET || !env.RESEND_API_KEY) return reply({ ok: false, off: true }, 503);
  const path = url.pathname, get = request.method === "GET";
  let b = {};
  if (!get) {
    if (request.method !== "POST") return reply({ ok: false }, 405);
    const raw = await request.text();
    if (raw.length > 300000) return reply({ ok: false }, 413);
    try { b = JSON.parse(raw); } catch (e) { return reply({ ok: false }, 400); }
    if (!b || typeof b !== "object" || Array.isArray(b)) return reply({ ok: false }, 400);
  }
  await tables(env);
  if (!get && path === "/code") return askCode(b, request, env, ctx, reply);
  if (!get && path === "/enter") return enter(b, env, reply);
  if (!get && path === "/leave") {
    const t = token(request);
    if (t) await env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(await sha(t)).run();
    return reply({ ok: true }, 200, cookie("", 0));
  }

  // Everything past here needs someone signed in
  const me = await whoIs(request, env);
  if (!me) return reply({ ok: false, out: true }, 401);
  if (get && path === "/me") return showClient(url, me, env, reply);
  if (!get && path === "/tick") return tick(b, me, env, reply);
  if (!get && path === "/people") return people(b, me, env, reply);
  if (path.startsWith("/desk")) {
    if (!me.owner) return reply({ ok: false }, 403);
    if (get && path === "/desk") return showDesk(env, reply);
    if (!get && path === "/desk/client") return addClient(b, env, reply);
    if (!get && path === "/desk/project") return saveProject(b, env, reply);
    if (!get && path === "/desk/remove") return remove(b, env, reply);
  }
  return reply({ ok: false }, 404);
}

async function askCode(b, request, env, ctx, reply) {
  const email = line(b.email, 200).toLowerCase();
  if (!EMAIL.test(email)) return reply({ ok: false }, 400);
  if (!(await human(request, env, b.token))) return reply({ ok: false, check: true }, 403);
  const now = Date.now(), ticket = random(32), ip = await seal(env, "ip:" + (request.headers.get("CF-Connecting-IP") || ""));
  const person = email === OWNER ? { id: null } : await env.DB.prepare("SELECT id FROM people WHERE email = ?").bind(email).first();
  const code = sixDigits(), key = await sha(ticket);
  // Counting and saving happen in one step, so a burst of requests can't slip past the limits.
  const saved = await env.DB.prepare(`INSERT INTO codes (ticket, email, ip, hash, created) SELECT ?1, ?2, ?3, ?4, ?5
    WHERE (SELECT COUNT(*) FROM codes WHERE email = ?2 AND created > ?5 - 3600000) < 5
      AND (SELECT COUNT(*) FROM codes WHERE email = ?2 AND created > ?5 - 86400000) < 15
      AND (SELECT COUNT(*) FROM codes WHERE ip = ?3 AND created > ?5 - 3600000) < 30`)
    .bind(key, email, ip, person ? await seal(env, key + ":" + code) : "", now).run();
  if (!saved.meta.changes) return reply({ ok: false, wait: true }, 429);
  const later = [env.DB.batch([
    env.DB.prepare("DELETE FROM codes WHERE created < ?").bind(now - DAY),
    env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(now)
  ]).catch((e) => console.log("tidy", String(e)))];
  if (person) later.push(post(env, codeMail(env, email, code)));
  ctx.waitUntil(Promise.all(later));
  // The answer is the same whether or not the email belongs to a client, so nobody can use this page to find out who the clients are.
  return reply({ ok: true, ticket });
}

async function enter(b, env, reply) {
  const ticket = String(b.ticket || ""), code = String(b.code || "").replace(/\s/g, "");
  if (!/^[0-9a-f]{64}$/.test(ticket) || !/^\d{6}$/.test(code)) return reply({ ok: false }, 400);
  const now = Date.now(), key = await sha(ticket);
  // The guess is counted before it's checked, so trying many at once doesn't help.
  const row = await env.DB.prepare("UPDATE codes SET tries = tries + 1 WHERE ticket = ? AND used = 0 AND tries < ? AND created > ? RETURNING email, hash, tries").bind(key, TRIES, now - 10 * MIN).first();
  if (!row) return reply({ ok: false, over: true }, 410);
  const wrong = () => reply({ ok: false, left: TRIES - row.tries }, 401);
  if (!row.hash || row.hash !== await seal(env, key + ":" + code)) return wrong();
  const owner = row.email === OWNER, person = owner ? null : await env.DB.prepare("SELECT id FROM people WHERE email = ?").bind(row.email).first();
  if (!owner && !person) return wrong();
  const once = await env.DB.prepare("UPDATE codes SET used = 1 WHERE ticket = ? AND used = 0").bind(key).run();
  if (!once.meta.changes) return reply({ ok: false, over: true }, 410);
  const t = random(32), stay = owner ? OWNER_STAY : STAY;
  await env.DB.prepare("INSERT INTO sessions (hash, person_id, owner, expires) VALUES (?, ?, ?, ?)").bind(await sha(t), owner ? null : person.id, owner ? 1 : 0, now + stay).run();
  if (person) await env.DB.prepare("UPDATE people SET seen = ? WHERE id = ?").bind(now, person.id).run();
  return reply({ ok: true, owner }, 200, cookie(t, stay / 1000));
}

async function whoIs(request, env) {
  const t = token(request);
  if (!t) return null;
  const r = await env.DB.prepare("SELECT s.owner, p.id, p.name, p.email, p.role, p.client_id FROM sessions s LEFT JOIN people p ON p.id = s.person_id WHERE s.hash = ? AND s.expires > ?").bind(await sha(t), Date.now()).first();
  if (!r) return null;
  if (r.owner) return { owner: true, name: "Shannon", role: "lead" };
  return r.id ? { ...r, owner: false } : null;
}

const all = async (q) => (await q.all()).results;
const PEOPLE = "SELECT id, client_id, name, email, role, seen FROM people";
const plain = (p) => { const { client_id, data, ...rest } = p; return data === undefined ? rest : { ...rest, data: JSON.parse(data) }; };

async function showClient(url, me, env, reply) {
  // A client only ever sees their own page. Shannon can look at anyone's.
  const id = me.owner ? url.searchParams.get("client") || "" : me.client_id;
  if (!id) return reply({ ok: true, owner: true });
  const client = await env.DB.prepare("SELECT id, name FROM clients WHERE id = ?").bind(id).first();
  if (!client) return reply({ ok: false }, 404);
  const [who, projects, ticks] = await Promise.all([
    all(env.DB.prepare(PEOPLE + " WHERE client_id = ? ORDER BY created, rowid").bind(id)),
    all(env.DB.prepare("SELECT id, title, stage, data FROM projects WHERE client_id = ? ORDER BY created DESC, rowid DESC").bind(id)),
    all(env.DB.prepare("SELECT t.project_id, t.need FROM ticks t JOIN projects p ON p.id = t.project_id WHERE p.client_id = ?").bind(id))
  ]);
  return reply({
    ok: true, owner: me.owner, me: me.owner ? null : { id: me.id, name: me.name, role: me.role }, client,
    people: who.map((p) => { const { seen, ...rest } = plain(p); return rest; }),
    projects: projects.map((p) => ({ ...plain(p), ticks: ticks.filter((t) => t.project_id === p.id).map((t) => t.need) }))
  });
}

async function tick(b, me, env, reply) {
  if (me.owner) return reply({ ok: false }, 403);
  const p = await env.DB.prepare("SELECT id, data FROM projects WHERE id = ? AND client_id = ?").bind(String(b.project || ""), me.client_id).first();
  if (!p || !JSON.parse(p.data).needs.some((n) => n.id === b.need)) return reply({ ok: false }, 404);
  if (b.on) await env.DB.prepare("INSERT OR REPLACE INTO ticks (project_id, need, who, at) VALUES (?, ?, ?, ?)").bind(p.id, b.need, me.name, Date.now()).run();
  else await env.DB.prepare("DELETE FROM ticks WHERE project_id = ? AND need = ?").bind(p.id, b.need).run();
  return reply({ ok: true });
}

/* Add, change or remove who can sign in. Leads can do this for their own business, Shannon for anyone's. */
async function people(b, me, env, reply) {
  if (me.role !== "lead") return reply({ ok: false }, 403);
  const client = me.owner ? String(b.client || "") : me.client_id, role = b.role === "lead" ? "lead" : "team";
  if (b.act === "add") {
    const name = line(b.name, 120), email = line(b.email, 200).toLowerCase();
    if (!name || !EMAIL.test(email)) return reply({ ok: false }, 400);
    if (email === OWNER) return reply({ ok: false, taken: true }, 409);
    if (!(await env.DB.prepare("SELECT id FROM clients WHERE id = ?").bind(client).first())) return reply({ ok: false }, 404);
    const id = random(8);
    const r = await env.DB.prepare("INSERT OR IGNORE INTO people (id, client_id, name, email, role, created) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT COUNT(*) FROM people WHERE client_id = ?2) < 25").bind(id, client, name, email, role, Date.now()).run();
    return r.meta.changes ? reply({ ok: true, id }) : reply({ ok: false, taken: true }, 409);
  }
  const p = await env.DB.prepare("SELECT id, role FROM people WHERE id = ? AND client_id = ?").bind(String(b.id || ""), client).first();
  if (!p) return reply({ ok: false }, 404);
  // Someone always has to be able to sign and pay. Removing a person deletes their sign-ins with them, so they're out right away.
  const others = "(SELECT COUNT(*) FROM people WHERE client_id = ?2 AND role = 'lead' AND id <> ?1) > 0";
  const r = b.act === "remove" ? await env.DB.prepare(`DELETE FROM people WHERE id = ?1 AND client_id = ?2 AND (role <> 'lead' OR ${others})`).bind(p.id, client).run()
    : b.act === "role" ? await env.DB.prepare(`UPDATE people SET role = ?3 WHERE id = ?1 AND client_id = ?2 AND (?3 = 'lead' OR role <> 'lead' OR ${others})`).bind(p.id, client, role).run()
    : null;
  if (!r) return reply({ ok: false }, 400);
  return r.meta.changes ? reply({ ok: true }) : reply({ ok: false, last: true }, 409);
}

async function showDesk(env, reply) {
  const [clients, who, projects, ticks] = await Promise.all([
    all(env.DB.prepare("SELECT id, name FROM clients ORDER BY created DESC, rowid DESC")),
    all(env.DB.prepare(PEOPLE + " ORDER BY created, rowid")),
    all(env.DB.prepare("SELECT id, client_id, title, stage, data FROM projects ORDER BY created DESC, rowid DESC")),
    all(env.DB.prepare("SELECT project_id, need, who, at FROM ticks"))
  ]);
  return reply({ ok: true, clients: clients.map((c) => ({
    ...c, people: who.filter((p) => p.client_id === c.id).map(plain),
    projects: projects.filter((p) => p.client_id === c.id).map((p) => ({ ...plain(p), ticks: ticks.filter((t) => t.project_id === p.id).map(plain) }))
  })) });
}

async function addClient(b, env, reply) {
  const name = line(b.name, 120), person = line(b.person, 120), email = line(b.email, 200).toLowerCase(), title = line(b.title, 120);
  if (!name || !person || !title || !EMAIL.test(email)) return reply({ ok: false }, 400);
  if (email === OWNER || await env.DB.prepare("SELECT id FROM people WHERE email = ?").bind(email).first()) return reply({ ok: false, taken: true }, 409);
  const id = random(8), now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO clients (id, name, created) VALUES (?, ?, ?)").bind(id, name, now),
    env.DB.prepare("INSERT INTO people (id, client_id, name, email, role, created) VALUES (?, ?, ?, ?, 'lead', ?)").bind(random(8), id, person, email, now),
    env.DB.prepare("INSERT INTO projects (id, client_id, title, stage, data, created) VALUES (?, ?, ?, 'agreement', ?, ?)").bind(random(8), id, title, JSON.stringify(clean({})), now)
  ]);
  return reply({ ok: true, id });
}

/* Only these fields are ever kept, whatever is sent */
function clean(d) {
  const list = (v, keys) => (Array.isArray(v) ? v : []).slice(0, 60).map((r) => Object.fromEntries(keys.map(([k, n]) => [k, long(r && r[k], n)]))).filter((r) => r[keys[0][0]]);
  const deal = d.deal && typeof d.deal === "object" ? d.deal : {};
  return {
    deal: Object.fromEntries(["what", "done", "cost", "fix", "own"].map((k) => [k, long(deal[k], 2000)])),
    needs: list(d.needs, [["text", 500], ["id", 40]]).map((n) => ({ text: n.text, id: /^[0-9a-f]{12}$/.test(n.id) ? n.id : random(6) })),
    did: list(d.did, [["text", 500], ["when", 60]]),
    own: list(d.own, [["what", 200], ["name", 200], ["login", 200], ["renews", 100]]),
    how: list(d.how, [["title", 200], ["steps", 6000]]),
    free: line(d.free, 100)
  };
}

async function saveProject(b, env, reply) {
  const title = line(b.title, 120), stage = STAGES.includes(b.stage) ? b.stage : null;
  if (!title || !stage) return reply({ ok: false }, 400);
  const data = clean(b.data && typeof b.data === "object" ? b.data : {}), json = JSON.stringify(data);
  if (b.id) {
    const id = String(b.id);
    const r = await env.DB.batch([
      env.DB.prepare("UPDATE projects SET title = ?, stage = ?, data = ? WHERE id = ?").bind(title, stage, json, id),
      env.DB.prepare("DELETE FROM ticks WHERE project_id = ? AND need NOT IN (SELECT value FROM json_each(?))").bind(id, JSON.stringify(data.needs.map((n) => n.id)))
    ]);
    return r[0].meta.changes ? reply({ ok: true, id, data }) : reply({ ok: false }, 404);
  }
  const id = random(8);
  const r = await env.DB.prepare("INSERT INTO projects (id, client_id, title, stage, data, created) SELECT ?1, id, ?3, ?4, ?5, ?6 FROM clients WHERE id = ?2").bind(id, String(b.client || ""), title, stage, json, Date.now()).run();
  return r.meta.changes ? reply({ ok: true, id, data }) : reply({ ok: false }, 404);
}

async function remove(b, env, reply) {
  const table = b.client ? "clients" : "projects", id = String(b.client || b.project || "");
  const r = await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
  return r.meta.changes ? reply({ ok: true }) : reply({ ok: false }, 404);
}

function codeMail(env, to, code) {
  const foot = "Questions? Just reply. It comes straight to me.";
  const body = p("Here’s your code. Type it into the page you just left.", 28)
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#39FF14" style="background-color:#39FF14;border-radius:8px;padding:26px 10px;font:500 44px/1 ${MONO};letter-spacing:4px;color:#0C1618">${code}</td></tr></table>`
    + `<p style="margin:28px 0 14px">It works for 10 minutes, and only once.</p>` + p("Didn’t ask for this? You can ignore it. Nobody gets in without the code, and I’ll never ask you for it.", 16);
  return {
    from: env.MAIL_FROM || FROM, to: [to], reply_to: env.MAIL_TO || TO, subject: `Your code is ${code}`,
    text: `Come on in.\n\nYour code is ${code}. Type it into the page you just left.\n\nIt works for 10 minutes, and only once.\n\nDidn’t ask for this? You can ignore it. Nobody gets in without the code, and I’ll never ask you for it.\n\n---\n${foot}\nShannon, Radcrafters LLC, Long Beach, California`,
    html: page("Come on in.", body, [], foot + "<br>Shannon, Radcrafters LLC, Long Beach, California", "It works for 10 minutes.")
  };
}
