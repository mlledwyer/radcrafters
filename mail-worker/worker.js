// Radcrafters connector (Cloudflare Worker "radcrafters-mail"). Two jobs:
// 1. Mail: takes the site's five questions, checks Cloudflare Turnstile (spam protection), then emails the answers through Resend.
//    The person who wrote gets a copy, so they have a record of what they sent.
//      POST /send
// 2. The client pages: sign-in by emailed code, projects, and Shannon's own page for looking after them.
//      POST /code /enter /link /leave /item /looked /validate /people /sign /tell /pay /paid /receipt      GET /me
//      POST /desk/client /desk/project /desk/item /desk/memo /desk/request /desk/remove /desk/agreement /desk/withdraw /desk/wording /desk/payment      GET /desk     (Shannon only)
//      POST /stripe    messages from Stripe, checked by signature
// GET /health shows what's connected.
// Secrets (set in Cloudflare, never in this file): RESEND_API_KEY, TURNSTILE_SECRET
// Secrets for payments: STRIPE_SECRET_KEY (a restricted key is best), STRIPE_WEBHOOK_SECRET. Until both are set, nobody can pay online.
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
    if (url.pathname === "/health") return reply({ ok: true, resend: !!env.RESEND_API_KEY, turnstile: !!env.TURNSTILE_SECRET, database: await alive(env), stripe: stripeMode(env), version: 14 });
    // Stripe isn't a browser, so it has no origin. Its signature is checked instead.
    if (url.pathname === "/stripe" && request.method === "POST") {
      try { return await fromStripe(request, env, ctx, reply); }
      catch (e) { console.log("stripe message", String(e)); return reply({ ok: false }, 500); }
    }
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
  const pitch = salesPitch(answers.map((a) => a[1]).concat(name, site).join("\n")), saved = await keepRequest(env, { name, email, site, answers, pitch });
  // A sales pitch waits on the desk without an email. If it couldn't be saved, the email goes out anyway, so nothing is ever lost.
  const sent = (pitch && saved) || await post(env, {
    from: env.MAIL_FROM || FROM, to: [me], reply_to: email,
    subject: `${name}: ${line(answers[0][1], 80)}`,
    text: `${text}\n\n---\nFrom the five questions on your site. Reply to this email to answer ${name}.`,
    html: page(`${name} needs a hand.`, "", rows, saved ? "Hit reply and it goes straight to them. It’s on your desk too, under New requests." : "Hit reply. It goes straight to them.")
  });
  if (!sent && !saved) return reply({ ok: false }, 502);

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

/* Reads like someone selling something? It has to be offering something, with one unmistakable selling phrase plus something else,
   so a client who says "my SEO person disappeared" isn't mistaken for one. */
const PITCH = [
  [2, /white[\s-]?label/i], [2, /guest[\s-]?post/i], [2, /link[\s-]?building/i], [2, /domain authority|\bDA\s?\d{2}/], [2, /(#\s?1|first page|page one|page 1|top)( spot| position| ranking)?s? (on|of|in) google/i],
  [2, /\bwe('re| are)? (an? |the )?[\w\s,-]{0,40}(agency|company|firm|team) ((that|which|and we) (offer|provide|speciali[sz]e|help)|speciali[sz]ing|offering|providing)/i], [2, /\bwe('re| are) (an? |the )?[\w\s,-]{0,30}(seo|web|digital|marketing|software|it) [\w\s]{0,20}(agency|company|firm|team) based in/i], [2, /(free|no[\s-]cost|complimentary) (seo |website |site )?(audit|analysis|proposal|mock-?up)/i],
  [2, /(can|could|may|shall) (i|we) (send|share) (you )?(a |our |some |the )?(quote|pricing|price list|proposal|portfolio|packages|samples)/i], [2, /(outsourc\w+|offshore|dedicated) (partner|team|developers?|your|seo|web)/i],
  [1, /\bseo\b/i], [1, /backlinks?/i], [1, /\bwe (offer|provide|speciali[sz]e|help (businesses|companies|agencies|brands))/i], [1, /\bour (services|packages|experts|developers|seo team)/i],
  [1, /(came across|visited|reviewed|was (on|looking at)|found) your (web)?site/i], [1, /affordable|competitive (price|pricing|rates)|best price/i], [1, /(grow|boost|scale) your (business|sales|revenue|traffic|agency)/i],
  [1, /(increase|more|drive|organic) (your )?(organic )?(traffic|leads)/i], [1, /partnership|collaborat/i], [1, /lead generation|digital marketing|social media marketing/i], [1, /web (design|development) (services|company)|app development/i]
];
const OFFER = /\bwe (offer|provide|speciali[sz]e|help (businesses|companies|agencies|brands|you))|\bwe('re| are) [\w\s,-]{0,50}(agency|company|firm|team) [\w\s]{0,20}(offering|providing|speciali[sz]ing|based in)|(can|could|may|shall|let) (i|we|me|us) (send|share)|accept (paid )?(guest|sponsored)|free (seo |website |site )?(audit|analysis|proposal)|outsourc\w+ your/i;
const salesPitch = (t) => { const text = t.replace(/’/g, "'"); const hits = PITCH.filter((x) => x[1].test(text)).map((x) => x[0]); return OFFER.test(text) && hits.includes(2) && hits.reduce((a, b) => a + b, 0) >= 3; };
async function keepRequest(env, q) {
  if (!env.DB) return false;
  try {
    await tables(env);
    const r = await env.DB.prepare("INSERT INTO requests (id, name, email, site, answers, pile, sorted, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(random(8), q.name, q.email, q.site, JSON.stringify(q.answers), q.pitch ? "aside" : "new", q.pitch ? 1 : 0, Date.now()).run();
    return !!r.meta.changes;
  } catch (e) { console.log("request", String(e)); return false; }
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
const SITE = "https://radcrafters.com/client/";
const LINK = 7 * DAY;                         // how long an emailed sign-in link works, once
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
  // Nothing in this Worker can change an agreement's words after it's made. Signing only fills in the empty half.
  "CREATE TABLE IF NOT EXISTS agreements (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT NOT NULL, hash TEXT NOT NULL, status TEXT NOT NULL, from_name TEXT NOT NULL, from_at INTEGER NOT NULL, consent TEXT NOT NULL, signed_name TEXT, signed_email TEXT, signed_at INTEGER, signed_ip TEXT, signed_agent TEXT)",
  "CREATE TABLE IF NOT EXISTS wording (id TEXT PRIMARY KEY, body TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS notes (about TEXT NOT NULL, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE, at INTEGER NOT NULL)",
  // Money is whole cents. turn goes up whenever a checkout runs out or fails, so the next one is new.
  "CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, label TEXT NOT NULL, cents INTEGER NOT NULL, due TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'due', how TEXT, session TEXT, intent TEXT, turn INTEGER NOT NULL DEFAULT 0, failed INTEGER, paid_at INTEGER, created INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS payments_project ON payments (project_id)",
  "CREATE INDEX IF NOT EXISTS payments_intent ON payments (intent)",
  // Sign-in links sent by email. Only a fingerprint is kept, so the database can't be used to sign in.
  "CREATE TABLE IF NOT EXISTS links (hash TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE, project_id TEXT, used INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL)",
  // The shared list. side: whose turn it is. kind: something to do, or a question. status: open, done, request, extra or closed.
  // flag: something from the client that Shannon hasn't dealt with yet.
  "CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, side TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'do', text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', pos INTEGER NOT NULL DEFAULT 0, asked_by TEXT, answer TEXT, done_by TEXT, done_at INTEGER, done_text TEXT, flag TEXT, flag_who TEXT, flag_at INTEGER, created INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS items_project ON items (project_id)",
  "CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, owner INTEGER NOT NULL DEFAULT 0, person_id TEXT, who TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS comments_item ON comments (item_id)",
  // When each person last looked, and when they were last emailed about something new. who is a person's id, or 'owner'.
  "CREATE TABLE IF NOT EXISTS looks (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, who TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, pinged INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (project_id, who))",
  // Shannon's private notes. Only the desk ever reads this table.
  "CREATE TABLE IF NOT EXISTS memos (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, body TEXT NOT NULL)",
  // The client's confirmation, before the handoff, that everything's there and works. It keeps the words they agreed to.
  // void: the project went back to an earlier stage afterwards, so they'll be asked again. The old one stays as a record.
  "CREATE TABLE IF NOT EXISTS validations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, who TEXT NOT NULL, email TEXT NOT NULL, words TEXT NOT NULL, void INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS validations_one ON validations (project_id) WHERE void = 0",
  // What people send through the five questions. pile: new, or aside for sales pitches and anything Shannon puts there.
  "CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, site TEXT NOT NULL, answers TEXT NOT NULL, pile TEXT NOT NULL, sorted INTEGER NOT NULL DEFAULT 0, replied_at INTEGER, created INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS links_person ON links (person_id)",
  "CREATE INDEX IF NOT EXISTS notes_person ON notes (person_id, about)",
  "CREATE INDEX IF NOT EXISTS agreements_project ON agreements (project_id)",
  "CREATE INDEX IF NOT EXISTS codes_email ON codes (email, created)",
  "CREATE INDEX IF NOT EXISTS codes_ip ON codes (ip, created)",
  "CREATE INDEX IF NOT EXISTS people_client ON people (client_id)",
  "CREATE INDEX IF NOT EXISTS projects_client ON projects (client_id)",
  // Moves the lists from before version 10 into items. It all happens in one step, and finds nothing to do the next time.
  `INSERT OR IGNORE INTO items (id, project_id, side, kind, text, status, pos, done_by, done_at, created)
    SELECT n.value ->> 'id', p.id, 'them', 'do', n.value ->> 'text', CASE WHEN t.need IS NULL THEN 'open' ELSE 'done' END, n.key, t.who, t.at, p.created
    FROM projects p, json_each(p.data, '$.needs') n LEFT JOIN ticks t ON t.project_id = p.id AND t.need = n.value ->> 'id'`,
  `INSERT OR IGNORE INTO items (id, project_id, side, kind, text, status, pos, done_by, done_at, done_text, created)
    SELECT p.id || '-' || n.key, p.id, 'you', 'do', n.value ->> 'text', 'done', n.key, 'Shannon', p.created + n.key, COALESCE(n.value ->> 'when', ''), p.created
    FROM projects p, json_each(p.data, '$.did') n`,
  "UPDATE projects SET data = json_remove(data, '$.needs', '$.did') WHERE json_type(data, '$.needs') IS NOT NULL OR json_type(data, '$.did') IS NOT NULL"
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
  if (!get && path === "/link") return followLink(b, env, reply);
  if (!get && path === "/leave") {
    const t = token(request);
    if (t) await env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(await sha(t)).run();
    return reply({ ok: true }, 200, cookie("", 0));
  }

  // Everything past here needs someone signed in
  const me = await whoIs(request, env);
  if (!me) return reply({ ok: false, out: true }, 401);
  if (get && path === "/me") return showClient(url, me, env, reply);
  if (!get && path === "/item") return clientItem(b, me, env, ctx, reply);
  if (!get && path === "/validate") return validate(b, me, env, ctx, reply);
  if (!get && path === "/looked") return looked(b, me, env, reply);
  if (!get && path === "/people") return people(b, me, env, reply);
  if (!get && path === "/tell") return tell(b, me, request, env, reply);
  if (!get && path === "/sign") return sign(b, me, request, env, ctx, reply);
  if (!get && path === "/pay") return pay(b, me, request, env, reply);
  if (!get && path === "/paid") return paid(b, me, env, ctx, reply);
  if (!get && path === "/receipt") return receipt(b, me, env, reply);
  if (path.startsWith("/desk")) {
    if (!me.owner) return reply({ ok: false }, 403);
    if (get && path === "/desk") return showDesk(env, reply);
    if (!get && path === "/desk/client") return addClient(b, env, reply);
    if (!get && path === "/desk/project") return saveProject(b, env, reply);
    if (!get && path === "/desk/item") return deskItem(b, env, ctx, reply);
    if (!get && path === "/desk/memo") return saveMemo(b, env, reply);
    if (!get && path === "/desk/request") return deskRequest(b, env, reply);
    if (!get && path === "/desk/remove") return remove(b, env, reply);
    if (!get && path === "/desk/agreement") return offer(b, env, reply);
    if (!get && path === "/desk/withdraw") return withdraw(b, env, reply);
    if (!get && path === "/desk/payment") return deskPayment(b, env, ctx, reply);
    if (!get && path === "/desk/wording") return saveWording(b, env, reply);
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
    env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(now),
    env.DB.prepare("DELETE FROM links WHERE expires < ?").bind(now)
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

/* The button in an email signs that person in, once. It's as good as a code, because only their inbox has it. */
async function followLink(b, env, reply) {
  const k = String(b.k || ""), now = Date.now();
  if (!/^[0-9a-f]{64}$/.test(k)) return reply({ ok: false }, 400);
  const l = await env.DB.prepare("UPDATE links SET used = 1 WHERE hash = ? AND used = 0 AND expires > ? RETURNING person_id, project_id").bind(await sha(k), now).first();
  if (!l) return reply({ ok: false, over: true }, 410);
  const t = random(32);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (hash, person_id, owner, expires) VALUES (?, ?, 0, ?)").bind(await sha(t), l.person_id, now + STAY),
    env.DB.prepare("UPDATE people SET seen = ? WHERE id = ?").bind(now, l.person_id)
  ]);
  return reply({ ok: true, project: l.project_id }, 200, cookie(t, STAY / 1000));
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

/* A project as its client may see it. The handoff details don't leave the database for them until the handoff opens.
   The empty lists stay, because the page reads them. The desk doesn't use this: Shannon sees everything at every stage. */
const forClient = (p) => { const q = plain(p); return q.stage === "handoff" ? q : { ...q, data: { ...q.data, own: [], how: [], free: "" } }; };

async function showClient(url, me, env, reply) {
  // A client only ever sees their own page. Shannon can look at anyone's.
  const id = me.owner ? url.searchParams.get("client") || "" : me.client_id;
  if (!id) return reply({ ok: true, owner: true });
  const client = await env.DB.prepare("SELECT id, name FROM clients WHERE id = ?").bind(id).first();
  if (!client) return reply({ ok: false }, 404);
  const [who, projects, items, comments, looks, valid, papers, money] = await Promise.all([
    all(env.DB.prepare(PEOPLE + " WHERE client_id = ? ORDER BY created, rowid").bind(id)),
    all(env.DB.prepare("SELECT id, title, stage, data FROM projects WHERE client_id = ? ORDER BY created DESC, rowid DESC").bind(id)),
    all(env.DB.prepare(`${ITEMS} JOIN projects p ON p.id = i.project_id WHERE p.client_id = ? ORDER BY i.pos, i.created, i.rowid`).bind(id)),
    all(env.DB.prepare("SELECT c.id, c.item_id, c.owner, c.who, c.body, c.at FROM comments c JOIN items i ON i.id = c.item_id JOIN projects p ON p.id = i.project_id WHERE p.client_id = ? ORDER BY c.at, c.rowid").bind(id)),
    all(env.DB.prepare("SELECT project_id, at FROM looks WHERE who = ?").bind(me.owner ? "" : me.id)),
    all(env.DB.prepare(VALIDATED + " JOIN projects p ON p.id = v.project_id WHERE p.client_id = ? AND v.void = 0").bind(id)),
    all(env.DB.prepare("SELECT a.id, a.project_id, a.title, a.body, a.hash, a.status, a.from_name, a.from_at, a.consent, a.signed_name, a.signed_email, a.signed_at FROM agreements a JOIN projects p ON p.id = a.project_id WHERE p.client_id = ? AND a.status <> 'withdrawn' ORDER BY a.from_at DESC, a.rowid DESC").bind(id)),
    all(env.DB.prepare("SELECT m.id, m.project_id, m.label, m.cents, m.due, m.status, m.how, m.failed, m.paid_at FROM payments m JOIN projects p ON p.id = m.project_id WHERE p.client_id = ? ORDER BY m.created, m.rowid").bind(id))
  ]);
  return reply({
    ok: true, stripe: stripeMode(env), owner: me.owner, me: me.owner ? null : { id: me.id, name: me.name, role: me.role }, client,
    people: who.map((p) => { const { seen, ...rest } = plain(p); return rest; }),
    projects: projects.map((p) => ({ ...forClient(p), items: withComments(items, comments, p.id), valid: okOf(valid, p.id), looked: (looks.find((l) => l.project_id === p.id) || { at: 0 }).at, papers: papers.filter((a) => a.project_id === p.id), payments: money.filter((m) => m.project_id === p.id) }))
  });
}

/* ---------- The shared list ---------- */

const ITEMS = "SELECT i.id, i.project_id, i.side, i.kind, i.text, i.status, i.pos, i.asked_by, i.answer, i.done_by, i.done_at, i.done_text, i.created FROM items i";
const withComments = (items, comments, project) => items.filter((i) => i.project_id === project).map(({ project_id, ...i }) => ({ ...i, comments: comments.filter((c) => c.item_id === i.id).map(({ item_id, ...c }) => ({ ...c, owner: !!c.owner })) }));

/* A project pasted in from Claude can bring its lists with it: needs (theirs), plan (hers, still to do) and did (hers, done).
   Only into a project whose list is still empty, so pasting twice doesn't double it. */
function importList(d, project, env) {
  const now = Date.now(), rows = [], take = (k) => (d && Array.isArray(d[k]) ? d[k] : []).slice(0, 60).filter((x) => x && long(x.text, 2000));
  take("needs").forEach((x) => rows.push({ side: "them", kind: x.ask ? "ask" : "do", text: long(x.text, 2000), status: "open" }));
  take("plan").forEach((x) => rows.push({ side: "you", kind: "do", text: long(x.text, 2000), status: "open" }));
  take("did").forEach((x) => rows.push({ side: "you", kind: "do", text: long(x.text, 2000), status: "done", by: "Shannon", at: now + rows.length, when: line(x.when, 60) }));
  if (!rows.length) return [];
  return [env.DB.prepare(`INSERT INTO items (id, project_id, side, kind, text, status, pos, done_by, done_at, done_text, created)
    SELECT ?1 || '-' || j.key, p.id, j.value ->> 'side', j.value ->> 'kind', j.value ->> 'text', j.value ->> 'status', j.key, j.value ->> 'by', j.value ->> 'at', j.value ->> 'when', ?3
    FROM projects p, json_each(?4) j WHERE p.id = ?2 AND NOT EXISTS (SELECT 1 FROM items WHERE project_id = ?2)`).bind(random(6), project, now, JSON.stringify(rows))];
}

const ITEM = "SELECT i.*, p.title AS project, p.stage, p.client_id, c.name AS client FROM items i JOIN projects p ON p.id = i.project_id JOIN clients c ON c.id = p.client_id WHERE i.id = ?";
const say = (env, item, me, body, now) => env.DB.prepare("INSERT INTO comments (id, item_id, owner, person_id, who, body, at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(random(8), item, me.owner ? 1 : 0, me.owner ? null : me.id, me.name, body, now);
const flag = (env, item, what, who, now) => env.DB.prepare("UPDATE items SET flag = ?, flag_who = ?, flag_at = ? WHERE id = ?").bind(what, who, now, item);

const VALID = "I’ve checked the work. Everything we agreed on is here, and it works the way we need.";
const VALIDATED = "SELECT v.project_id, v.who, v.words, v.at FROM validations v";
const okOf = (list, project) => { const v = list.find((x) => x.project_id === project); return v ? { who: v.who, words: v.words, at: v.at } : null; };

/* Someone who can sign for the client confirms it all works. With everything paid, that opens the handoff. */
async function validate(b, me, env, ctx, reply) {
  if (me.owner || me.role !== "lead") return reply({ ok: false }, 403);
  if (b.agree !== true) return reply({ ok: false }, 400);
  const p1 = await env.DB.prepare("SELECT p.id, p.title, p.stage, c.name AS client FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ? AND p.client_id = ?").bind(String(b.project || ""), me.client_id).first();
  if (!p1) return reply({ ok: false }, 404);
  const now = Date.now();
  const r = await env.DB.prepare("INSERT OR IGNORE INTO validations (id, project_id, who, email, words, at) SELECT ?1, id, ?3, ?4, ?5, ?6 FROM projects WHERE id = ?2 AND stage = 'try'").bind(random(8), p1.id, me.name, me.email, VALID, now).run();
  if (!r.meta.changes) return reply({ ok: false, late: true }, 409);
  const opened = await openHandoff(env, p1.id), next = opened ? "The handoff is open, and everything in it is theirs." : "The handoff opens once the last payment clears.";
  const rows = [["Project", `${p1.title}, ${p1.client}`], ["Confirmed by", `${me.name} (${me.email})`], ["When", when(now)], ["In these words", VALID]], list = rows.map((q) => q.join(": ")).join("\n"), end = "Shannon, Radcrafters LLC, Long Beach, California";
  const yours = opened ? "Your handoff is open, and everything in it is yours." : "The last step is the final payment. Once it clears, your handoff opens.", link = `<a href="${SITE}" style="color:inherit;font-weight:700">Go to your page</a>`;
  ctx.waitUntil(Promise.all([
    post(env, { from: env.MAIL_FROM || FROM, to: [env.MAIL_TO || TO], reply_to: me.email, subject: `Validated: ${p1.title}, ${p1.client}`, text: `${me.name} says everything looks right.\n\n${next}\n\n${list}`, html: page("Everything looks right.", p(esc(`${me.name} checked it all. ${next}`), 28), rows, "Keep this email. It’s your record that they checked it.") }),
    post(env, { from: env.MAIL_FROM || FROM, to: [me.email], reply_to: env.MAIL_TO || TO, subject: `You confirmed it all works: ${p1.title}`, text: `Hi ${me.name.split(" ")[0]},\n\nThank you for checking everything. ${yours}\n\nHere’s a record for you.\n\n${list}\n\n${SITE}\n\n${end}`, html: page("Thank you for checking.", p(esc(`Hi ${me.name.split(" ")[0]},`), 16) + p(esc(`${yours} Here’s a record for you.`) + " " + link, 28), rows, "Questions? Just reply. It comes straight to me.<br>" + end) })
  ]));
  return reply({ ok: true, opened });
}

/* What a client can do on their own list: check things off, answer, comment, and ask for something new */
async function clientItem(b, me, env, ctx, reply) {
  if (me.owner) return reply({ ok: false }, 403);
  const now = Date.now(), text = long(b.text, 4000);
  // Plenty for a real person, and it stops a stuck page or a prank from filling the list.
  if (b.act === "say" || b.act === "ask" || b.act === "answer") {
    if (!text) return reply({ ok: false }, 400);
    const busy = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM comments WHERE person_id = ?1 AND at > ?2) + (SELECT COUNT(*) FROM items i JOIN projects p ON p.id = i.project_id WHERE p.client_id = ?3 AND i.asked_by IS NOT NULL AND i.created > ?2) AS n").bind(me.id, now - 60 * MIN, me.client_id).first();
    if (busy.n >= 60) return reply({ ok: false, wait: true }, 429);
  }
  if (b.act === "ask") {
    const p = await env.DB.prepare("SELECT p.id, p.title AS project, p.stage, c.name AS client FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ? AND p.client_id = ? AND p.stage <> 'agreement'").bind(String(b.project || ""), me.client_id).first();
    if (!p) return reply({ ok: false }, 404);
    const id = random(8);
    await env.DB.prepare("INSERT INTO items (id, project_id, side, text, status, pos, asked_by, flag, flag_who, flag_at, created) VALUES (?1, ?2, 'you', ?3, 'request', ?4, ?5, 'asked', ?5, ?4, ?4)").bind(id, p.id, text, now, me.name).run();
    ctx.waitUntil(tellShannon(env, p.id, p, me, "asked for something", "", text));
    return reply({ ok: true, id });
  }
  const i = await env.DB.prepare(ITEM).bind(String(b.id || "")).first();
  if (!i || i.client_id !== me.client_id || i.stage === "agreement") return reply({ ok: false }, 404);
  const theirs = i.side === "them", done = (r) => (r.meta.changes ? reply({ ok: true }) : reply({ ok: false, late: true }, 409));
  if (b.act === "tick" && theirs && i.kind === "do") {
    // Checking something off is quiet. It shows on the desk, but doesn't send an email or cover up a comment she hasn't seen.
    return done(await env.DB.prepare("UPDATE items SET status = 'done', done_by = ?1, done_at = ?2, flag_who = CASE WHEN flag IS NULL THEN ?1 ELSE flag_who END, flag_at = CASE WHEN flag IS NULL THEN ?2 ELSE flag_at END, flag = COALESCE(flag, 'ticked') WHERE id = ?3 AND status = 'open'").bind(me.name, now, i.id).run());
  }
  if (b.act === "untick" && theirs && i.kind === "do") {
    return done(await env.DB.prepare("UPDATE items SET status = 'open', done_by = NULL, done_at = NULL, flag = CASE WHEN flag = 'ticked' THEN NULL ELSE flag END WHERE id = ? AND status = 'done'").bind(i.id).run());
  }
  if (b.act === "answer" && theirs && i.kind === "ask") {
    if (i.answer === text && i.status === "done") return reply({ ok: true });
    await env.DB.prepare("UPDATE items SET answer = ?1, status = 'done', done_by = ?2, done_at = ?3, flag = 'answered', flag_who = ?2, flag_at = ?3 WHERE id = ?4").bind(text, me.name, now, i.id).run();
    ctx.waitUntil(tellShannon(env, i.project_id, i, me, "answered you", i.text, text));
    return reply({ ok: true });
  }
  if (b.act === "say") {
    await env.DB.batch([say(env, i.id, me, text, now), flag(env, i.id, i.status === "request" ? "asked" : "said", me.name, now)]);
    ctx.waitUntil(tellShannon(env, i.project_id, i, me, "left a comment", i.text, text));
    return reply({ ok: true });
  }
  if (b.act === "drop") return done(await env.DB.prepare("DELETE FROM items WHERE id = ? AND status = 'request' AND NOT EXISTS (SELECT 1 FROM comments WHERE item_id = items.id AND owner = 1)").bind(i.id).run());
  return reply({ ok: false }, 400);
}

/* What Shannon can do. Anything she does with an item also clears its flag, because she's dealt with it. */
async function deskItem(b, env, ctx, reply) {
  const now = Date.now(), text = long(b.text, 4000), me = { owner: true, name: "Shannon" };
  if (b.act === "add") {
    if (!text) return reply({ ok: false }, 400);
    const side = b.side === "you" ? "you" : "them", id = random(8);
    const r = await env.DB.prepare("INSERT INTO items (id, project_id, side, kind, text, pos, created) SELECT ?1, id, ?3, ?4, ?5, ?6, ?6 FROM projects WHERE id = ?2 AND (SELECT COUNT(*) FROM items WHERE project_id = ?2) < 500").bind(id, String(b.project || ""), side, side === "them" && b.kind === "ask" ? "ask" : "do", text.slice(0, 2000), now).run();
    return r.meta.changes ? reply({ ok: true, id }) : reply({ ok: false }, 404);
  }
  if (b.act === "order") {
    const ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 500).map(String);
    await env.DB.prepare("UPDATE items SET pos = (SELECT j.key FROM json_each(?1) j WHERE j.value = items.id) WHERE project_id = ?2 AND id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(ids), String(b.project || "")).run();
    return reply({ ok: true });
  }
  const i = await env.DB.prepare(ITEM).bind(String(b.id || "")).first();
  if (!i) return reply({ ok: false, late: true }, 404);
  const set = async (sql, ...v) => { await env.DB.prepare(`UPDATE items SET ${sql}${sql ? ", " : ""}flag = NULL, flag_who = NULL, flag_at = NULL WHERE id = ?`).bind(...v, i.id).run(); return reply({ ok: true }); };
  const waiting = i.status === "request" || i.status === "extra";
  if (b.act === "ok") return set("");
  if (b.act === "check" && i.status === "open") return set("status = 'done', done_by = 'Shannon', done_at = ?, done_text = NULL", now);
  if (b.act === "reopen" && (i.status === "done" || i.status === "closed")) return i.status === "closed" ? set("status = 'request'") : set("status = 'open', done_by = NULL, done_at = NULL, done_text = NULL");
  if (b.act === "take" && waiting) return set("status = 'open', side = 'you', pos = ?", now);
  if (b.act === "close" && waiting) return set("status = 'closed', done_at = ?", now);
  if (b.act === "edit") {
    if (!text) return reply({ ok: false }, 400);
    await env.DB.prepare("UPDATE items SET text = ? WHERE id = ?").bind(text.slice(0, 2000), i.id).run();
    return reply({ ok: true });
  }
  if (b.act === "remove") { await env.DB.prepare("DELETE FROM items WHERE id = ?").bind(i.id).run(); return reply({ ok: true }); }
  if (b.act === "say" || (b.act === "extra" && i.status === "request")) {
    if (!text) return reply({ ok: false }, 400);
    await env.DB.batch([say(env, i.id, me, text, now), env.DB.prepare("UPDATE items SET status = ?, flag = NULL, flag_who = NULL, flag_at = NULL WHERE id = ?").bind(b.act === "extra" ? "extra" : i.status, i.id)]);
    ctx.waitUntil(tellThem(env, i, text));
    return reply({ ok: true });
  }
  return reply({ ok: false, late: true }, 409);
}

/* What Shannon does with a request: answer it, put it aside, bring it back, or delete it */
async function deskRequest(b, env, reply) {
  if (b.act === "empty") { await env.DB.prepare("DELETE FROM requests WHERE pile = 'aside'").run(); return reply({ ok: true }); }
  const q = await env.DB.prepare("SELECT * FROM requests WHERE id = ?").bind(String(b.id || "")).first();
  if (!q) return reply({ ok: false, late: true }, 404);
  if (b.act === "aside" || b.act === "back") await env.DB.prepare("UPDATE requests SET pile = ?, sorted = 0 WHERE id = ?").bind(b.act === "aside" ? "aside" : "new", q.id).run();
  else if (b.act === "delete") await env.DB.prepare("DELETE FROM requests WHERE id = ?").bind(q.id).run();
  else if (b.act === "reply") {
    const text = long(b.text, 8000), hi = `Hi ${q.name.split(" ")[0]},`, foot = "Just reply. It comes straight to me.<br><br>Shannon, Radcrafters LLC<br>Long Beach, California", said = JSON.parse(q.answers);
    if (!text) return reply({ ok: false }, 400);
    const sent = await post(env, {
      from: env.MAIL_FROM || FROM, to: [q.email], reply_to: env.MAIL_TO || TO, subject: "About what you sent me",
      text: `${hi}\n\n${text}\n\nShannon\n\n---\nWhat you sent me\n\n${said.map((a) => a.join("\n")).join("\n\n")}\n\n---\n${foot.replace(/<br>/g, "\n")}`,
      html: page("Thanks for writing.", p(esc(hi), 16) + `<p style="margin:0 0 24px;white-space:pre-wrap;overflow-wrap:anywhere">${esc(text)}</p>` + p("Shannon", 32) + p("<b>What you sent me</b>", 16), said, foot, text.slice(0, 120))
    });
    if (!sent) return reply({ ok: false }, 502);
    await env.DB.prepare("UPDATE requests SET replied_at = ?, pile = 'new' WHERE id = ?").bind(Date.now(), q.id).run();
  } else return reply({ ok: false }, 400);
  return reply({ ok: true });
}

async function saveMemo(b, env, reply) {
  const r = await env.DB.prepare("INSERT OR REPLACE INTO memos (project_id, body) SELECT id, ? FROM projects WHERE id = ?").bind(long(b.body, 20000), String(b.project || "")).run();
  return r.meta.changes ? reply({ ok: true }) : reply({ ok: false }, 404);
}

async function looked(b, me, env, reply) {
  if (me.owner) return reply({ ok: true });
  await env.DB.prepare("INSERT INTO looks (project_id, who, at) SELECT id, ?1, ?2 FROM projects WHERE id = ?3 AND client_id = ?4 ON CONFLICT (project_id, who) DO UPDATE SET at = excluded.at").bind(me.id, Date.now(), String(b.project || ""), me.client_id).run();
  return reply({ ok: true });
}

/* One email when there's something new, then no more until they've looked. If it can't be sent, the next one gets to try. */
async function nudge(env, project, who, build) {
  const now = Date.now();
  const r = await env.DB.prepare("INSERT INTO looks (project_id, who, pinged) VALUES (?1, ?2, ?3) ON CONFLICT (project_id, who) DO UPDATE SET pinged = ?3 WHERE pinged <= at").bind(project, who, now).run();
  if (!r.meta.changes) return;
  let sent = false;
  try { sent = await post(env, await build()); } catch (e) { console.log("nudge", String(e)); }
  if (!sent) await env.DB.prepare("UPDATE looks SET pinged = 0 WHERE project_id = ? AND who = ? AND pinged = ?").bind(project, who, now).run();
}
const QUOTE = (t) => `<p style="margin:0 0 24px;padding:2px 0 2px 16px;border-left:4px solid #39FF14;white-space:pre-wrap;overflow-wrap:anywhere">${esc(t)}</p>`;
const BUTTON = (link, label) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 28px"><tr><td bgcolor="#39FF14" style="background-color:#39FF14"><a href="${esc(link)}" style="display:inline-block;padding:18px 26px;font:700 20px/1.2 ${SANS};letter-spacing:-.4px;color:#0C1618;text-decoration:none">${esc(label)}</a></td></tr></table>`;

const tellShannon = (env, project, i, me, did, about, words) => nudge(env, project, "owner", () => {
  const title = `${me.name} ${did}.`, where = `${i.client}, ${i.project}`, link = `${SITE}desk.html#p=${project}`, more = "There may be more by the time you look. I won’t email again about this project until you’ve opened your desk.";
  return {
    from: env.MAIL_FROM || FROM, to: [env.MAIL_TO || TO], reply_to: me.email, subject: `${me.name} ${did}: ${line(about || words, 70)}`,
    text: `${title}\n\n${where}${about ? `\n\n${about}` : ""}\n\n“${words}”\n\nAnswer it on your desk, so it stays with the project:\n${link}\n\n${more}`,
    html: page(title, p(esc(where), 16) + (about ? p(`<b>${esc(about)}</b>`, 12) : "") + QUOTE(words) + BUTTON(link, "Open your desk") + p(esc(more), 16), [], "Answer it on your desk, so it stays with the project.")
  };
});

/* Goes to whoever signs and pays, plus anyone who has written about this item, once they've signed in at least once */
async function tellThem(env, i, words) {
  if (i.stage === "agreement") return;
  const people = await all(env.DB.prepare("SELECT id, name, email FROM people WHERE client_id = ?1 AND seen IS NOT NULL AND (role = 'lead' OR id IN (SELECT person_id FROM comments WHERE item_id = ?2))").bind(i.client_id, i.id));
  await Promise.all(people.map((x) => nudge(env, i.project_id, x.id, async () => {
    const key = random(32), link = `${SITE}#k=${key}`;
    await env.DB.prepare("INSERT INTO links (hash, person_id, project_id, expires) VALUES (?, ?, ?, ?)").bind(await sha(key), x.id, i.project_id, Date.now() + LINK).run();
    const hi = `Hi ${x.name.split(" ")[0]},`, intro = `I left you a note about “${line(i.text, 200)}”.`, after = "The button signs you in by itself. It works once, within 7 days, and it’s only for you, so please don’t forward this email.";
    return {
      from: env.MAIL_FROM || FROM, to: [x.email], reply_to: env.MAIL_TO || TO, subject: `A note about ${i.project}`,
      text: `${hi}\n\n${intro}\n\n“${words}”\n\nRead it and write back:\n${link}\n\n${after.replace("button", "link")}\n\nShannon, Radcrafters LLC, Long Beach, California`,
      html: page("I left you a note.", p(esc(hi), 16) + p(esc(intro), 16) + QUOTE(words) + BUTTON(link, "Read it and write back") + p(esc(after), 16), [], "Shannon, Radcrafters LLC, Long Beach, California", words.slice(0, 120))
    };
  })));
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
  // Her front page shows everything that's new, so opening it counts as looking.
  await env.DB.prepare("UPDATE looks SET at = ? WHERE who = 'owner'").bind(Date.now()).run();
  const [clients, who, projects, items, comments, memos, papers, notes, money, requests, valid, wording] = await Promise.all([
    all(env.DB.prepare("SELECT id, name FROM clients ORDER BY created DESC, rowid DESC")),
    all(env.DB.prepare(PEOPLE + " ORDER BY created, rowid")),
    all(env.DB.prepare("SELECT id, client_id, title, stage, data FROM projects ORDER BY created DESC, rowid DESC")),
    all(env.DB.prepare("SELECT * FROM items ORDER BY pos, created, rowid")),
    all(env.DB.prepare("SELECT id, item_id, owner, who, body, at FROM comments ORDER BY at, rowid")),
    all(env.DB.prepare("SELECT project_id, body FROM memos")),
    all(env.DB.prepare("SELECT * FROM agreements WHERE status <> 'withdrawn' ORDER BY from_at DESC, rowid DESC")),
    all(env.DB.prepare("SELECT about, person_id, MAX(at) AS at FROM notes GROUP BY about, person_id")),
    all(env.DB.prepare("SELECT id, project_id, label, cents, due, status, how, failed, paid_at, created, COALESCE(session LIKE 'cs_test_%', 0) AS test FROM payments ORDER BY created, rowid")),
    all(env.DB.prepare("SELECT * FROM requests ORDER BY created DESC, rowid DESC LIMIT 300")),
    all(env.DB.prepare(VALIDATED + " WHERE v.void = 0")),
    env.DB.prepare("SELECT body FROM wording WHERE id = 'project'").first()
  ]);
  const told = (about, person) => Math.max(0, ...notes.filter((n) => n.about === about && (!person || n.person_id === person)).map((n) => n.at)) || null;
  return reply({ ok: true, stripe: stripeMode(env), wording: wording ? wording.body : WORDING, own: !!wording, requests: requests.map((q) => ({ ...q, answers: JSON.parse(q.answers) })), clients: clients.map((c) => ({
    ...c, people: who.filter((p) => p.client_id === c.id).map((p) => ({ ...plain(p), told: told("invite", p.id) })),
    projects: projects.filter((p) => p.client_id === c.id).map((p) => ({ ...plain(p), items: withComments(items, comments, p.id), valid: okOf(valid, p.id), memo: (memos.find((m) => m.project_id === p.id) || { body: "" }).body, told: told("list:" + p.id), asked: told("validate:" + p.id), papers: papers.filter((a) => a.project_id === p.id).map((a) => ({ ...a, told: told(a.id) })), payments: money.filter((m) => m.project_id === p.id) }))
  })) });
}

async function addClient(b, env, reply) {
  const name = line(b.name, 120), person = line(b.person, 120), email = line(b.email, 200).toLowerCase(), title = line(b.title, 120);
  if (!name || !person || !title || !EMAIL.test(email)) return reply({ ok: false }, 400);
  if (email === OWNER || await env.DB.prepare("SELECT id FROM people WHERE email = ?").bind(email).first()) return reply({ ok: false, taken: true }, 409);
  const id = random(8), now = Date.now(), project = random(8);
  // Made from a request? What they wrote goes into the project's private notes, and the request has done its job.
  const q = b.request ? await env.DB.prepare("SELECT * FROM requests WHERE id = ?").bind(String(b.request)).first() : null;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO clients (id, name, created) VALUES (?, ?, ?)").bind(id, name, now),
    env.DB.prepare("INSERT INTO people (id, client_id, name, email, role, created) VALUES (?, ?, ?, ?, 'lead', ?)").bind(random(8), id, person, email, now),
    env.DB.prepare("INSERT INTO projects (id, client_id, title, stage, data, created) VALUES (?, ?, ?, 'agreement', ?, ?)").bind(project, id, title, JSON.stringify(clean({})), now),
    ...(q ? [
      env.DB.prepare("INSERT INTO memos (project_id, body) VALUES (?, ?)").bind(project, `What they sent on ${new Date(q.created).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "long" })}${q.site ? `\nWebsite: ${q.site}` : ""}\n\n${JSON.parse(q.answers).map((a) => a.join("\n")).join("\n\n")}`),
      env.DB.prepare("DELETE FROM requests WHERE id = ?").bind(q.id)
    ] : [])
  ]);
  return reply({ ok: true, id });
}

/* Only these fields are ever kept, whatever is sent */
function clean(d) {
  const list = (v, keys) => (Array.isArray(v) ? v : []).slice(0, 60).map((r) => Object.fromEntries(keys.map(([k, n]) => [k, long(r && r[k], n)]))).filter((r) => r[keys[0][0]]);
  const deal = d.deal && typeof d.deal === "object" ? d.deal : {};
  return {
    deal: Object.fromEntries(["what", "done", "cost", "fix", "own"].map((k) => [k, long(deal[k], 2000)])),
    own: list(d.own, [["what", 200], ["name", 200], ["login", 200], ["renews", 100]]),
    how: list(d.how, [["title", 200], ["steps", 6000]]),
    free: line(d.free, 100)
  };
}

async function saveProject(b, env, reply) {
  // "was" is the stage the desk had on screen. If she didn't change it, a step that opened by itself in the meantime stays open.
  const title = line(b.title, 120), stage = STAGES.includes(b.stage) ? b.stage : null;
  if (!title || !stage) return reply({ ok: false }, 400);
  const data = clean(b.data && typeof b.data === "object" ? b.data : {}), json = JSON.stringify(data);
  if (b.id) {
    const id = String(b.id);
    const r = await env.DB.batch([
      ...importList(b.data, id, env),
      // Back to work? Then what they confirmed may no longer be true, so they'll be asked again.
      ...(stage !== b.was && (stage === "agreement" || stage === "work") ? [env.DB.prepare("UPDATE validations SET void = 1 WHERE project_id = ?").bind(id)] : []),
      env.DB.prepare("UPDATE projects SET title = ?1, stage = CASE WHEN ?2 = ?5 THEN stage ELSE ?2 END, data = ?3 WHERE id = ?4").bind(title, stage, json, id, String(b.was || ""))
    ]);
    return r.pop().meta.changes ? reply({ ok: true, id, data }) : reply({ ok: false }, 404);
  }
  const id = random(8);
  const r = await env.DB.prepare("INSERT INTO projects (id, client_id, title, stage, data, created) SELECT ?1, id, ?3, ?4, ?5, ?6 FROM clients WHERE id = ?2").bind(id, String(b.client || ""), title, stage, json, Date.now()).run();
  return r.meta.changes ? reply({ ok: true, id, data }) : reply({ ok: false }, 404);
}

async function remove(b, env, reply) {
  const table = b.client ? "clients" : "projects", id = String(b.client || b.project || "");
  // Close any checkout that's still open, so nobody can pay for something that's gone
  const open = await all(env.DB.prepare(`SELECT session FROM payments WHERE status = 'due' AND session IS NOT NULL AND project_id IN (SELECT id FROM projects WHERE ${b.client ? "client_id" : "id"} = ?)`).bind(id));
  for (const o of open) await stripe(env, `checkout/sessions/${o.session}/expire`, {}).catch(() => {});
  const r = await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
  return r.meta.changes ? reply({ ok: true }) : reply({ ok: false }, 404);
}

/* ---------- Agreements ---------- */

/* The starting point for every project agreement. Shannon can replace it from her desk, and edits each one before it goes out. */
const WORDING = `This agreement is between {client} (“you”) and Radcrafters LLC (“I” or “me”). It covers one project: {project}.

# What I’ll do
{what}

# What “done” means
{done}

# What it costs
{cost}

If you’d like something that isn’t described here, I’ll tell you what it costs before I start, and we’ll both agree to it in writing.

# Outside costs
Things like domains, hosting and software are separate, and you pay those companies directly. I’ll never buy anything for you without asking.

# What I need from you
Access to the accounts involved, answers when I have questions, and one person who can make decisions. If I’m waiting on something from you, the timing moves with it.

# Who owns it
{own}

Once you’ve paid in full, everything I made for this project belongs to you, including the code. Two things work differently. Anything made by someone else, such as a plugin or a font, stays under its own license. And I keep the general tools and know-how I bring to every job, but you can keep using whatever part of them is in your project, forever, at no extra cost.

# If something breaks
{fix}

That covers anything I built or changed that doesn’t work the way we agreed. It doesn’t cover changes made by someone else, or problems at another company.

# Keeping things private
I’ll only use your logins, customer information and business details to do this project, and I won’t share them with anyone who doesn’t need them for it. When it’s done, you can remove my access.

# Stopping early
Either of us can stop at any time by telling the other in writing. You pay for the work done up to that day, and I hand over everything you’ve paid for. If you’ve paid for more than I’ve done, I’ll refund the difference.

# If something goes wrong
I’ll do this work with care, but I can’t promise that other companies’ services will always work. Apart from the price of the work itself, the most either of us can owe the other is the total price of this project, and neither of us owes the other for lost profits or lost business. This doesn’t limit anything the law says can’t be limited.

# The legal part
California law applies. This is the whole agreement about this project, and it replaces anything we said before. Any change has to be agreed in writing by both of us.`;

const CONSENT = (client) => `I’ve read this agreement, I’m allowed to sign it for ${client}, and I agree to sign it online. My typed name counts as my signature.`;
const NAME = /\p{L}.*\p{L}/u;
const fill = (title, body) => title + "\n\n" + body;

/* Shannon signs first, by putting it on the client's page. Any earlier one that nobody signed is taken back. */
async function offer(b, env, reply) {
  const title = line(b.title, 120), body = long(b.body, 40000), name = line(b.name, 120);
  if (!title || body.length < 40 || !NAME.test(name) || b.agree !== true) return reply({ ok: false }, 400);
  if (/\{[a-z]+\}/.test(body)) return reply({ ok: false, blanks: true }, 400);
  const p = await env.DB.prepare("SELECT p.id, c.name AS client FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ?").bind(String(b.project || "")).first();
  if (!p) return reply({ ok: false }, 404);
  const id = random(8);
  await env.DB.batch([
    env.DB.prepare("UPDATE agreements SET status = 'withdrawn' WHERE project_id = ? AND status = 'sent'").bind(p.id),
    env.DB.prepare("INSERT INTO agreements (id, project_id, title, body, hash, status, from_name, from_at, consent) VALUES (?, ?, ?, ?, ?, 'sent', ?, ?, ?)").bind(id, p.id, title, body, await sha(fill(title, body)), name, Date.now(), CONSENT(p.client))
  ]);
  return reply({ ok: true, id });
}

async function withdraw(b, env, reply) {
  const r = await env.DB.prepare("UPDATE agreements SET status = 'withdrawn' WHERE id = ? AND status = 'sent'").bind(String(b.id || "")).run();
  return r.meta.changes ? reply({ ok: true }) : reply({ ok: false, late: true }, 409);
}

async function saveWording(b, env, reply) {
  if (b.reset) { await env.DB.prepare("DELETE FROM wording WHERE id = 'project'").run(); return reply({ ok: true }); }
  const body = long(b.body, 40000);
  if (body.length < 40) return reply({ ok: false }, 400);
  await env.DB.prepare("INSERT OR REPLACE INTO wording (id, body) VALUES ('project', ?)").bind(body).run();
  return reply({ ok: true });
}

/* The client signs. The page sends back the fingerprint of the words it showed, so nobody can sign something they didn't see. */
async function sign(b, me, request, env, ctx, reply) {
  if (me.owner || me.role !== "lead") return reply({ ok: false }, 403);
  const name = line(b.name, 120), now = Date.now();
  if (b.agree !== true || !NAME.test(name)) return reply({ ok: false }, 400);
  const a = await env.DB.prepare(`UPDATE agreements SET status = 'signed', signed_name = ?1, signed_email = ?2, signed_at = ?3, signed_ip = ?4, signed_agent = ?5
    WHERE id = ?6 AND hash = ?7 AND status = 'sent' AND project_id IN (SELECT id FROM projects WHERE client_id = ?8) RETURNING *`)
    .bind(name, me.email, now, line(request.headers.get("CF-Connecting-IP"), 60), line(request.headers.get("User-Agent"), 300), String(b.id || ""), String(b.hash || ""), me.client_id).first();
  if (!a) return reply({ ok: false, changed: true }, 409);
  const where = await env.DB.prepare("SELECT p.title AS project, c.name AS client FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ?").bind(a.project_id).first();
  where.started = await startWork(env, a.project_id);
  ctx.waitUntil(Promise.all([[me.email, env.MAIL_TO || TO], [env.MAIL_TO || TO, me.email]].map(([to, back]) => post(env, signedMail(env, a, where, to, back)))));
  return reply({ ok: true, at: now });
}

const when = (t) => new Date(t).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "long", timeStyle: "short" }) + " Pacific";
function signedMail(env, a, where, to, back) {
  const mine = to === (env.MAIL_TO || TO);
  const intro = mine ? `${a.signed_name} signed the agreement for ${where.project}.${where.started ? " Nothing is due yet, so it’s moved to The work." : ""} Here’s your copy.` : "Thank you. Here’s your copy, word for word. It’s also on your project page whenever you need it.";
  const record = [`For Radcrafters LLC: ${a.from_name}, ${when(a.from_at)}`, `For ${where.client}: ${a.signed_name} (${a.signed_email}), ${when(a.signed_at)}`, `They agreed to this: “${a.consent}”`, `Fingerprint of the words above: ${a.hash}`];
  const words = a.body.split(/\n{2,}/).map((part) => {
    const m = /^# (.*)\n?([\s\S]*)$/.exec(part), text = m ? m[2] : part;
    return (m ? `<p style="margin:12px 0 4px;font:700 20px/1.3 ${SANS};letter-spacing:-.4px">${esc(m[1])}</p>` : "") + (text ? `<p style="margin:0 0 18px;white-space:pre-wrap;overflow-wrap:anywhere">${esc(text)}</p>` : "");
  }).join("");
  const rule = '<div style="height:3px;line-height:3px;font-size:0;background-color:#39FF14;margin:0 0 24px">&nbsp;</div>';
  const body = p(esc(intro), 28) + rule + `<p style="margin:0 0 18px;font:700 26px/1.2 ${SANS};letter-spacing:-.8px">${esc(a.title)}</p>` + words + rule
    + `<p style="margin:0 0 12px;font:700 20px/1.3 ${SANS};letter-spacing:-.4px">Signed</p>` + record.map((t) => `<p style="margin:0 0 12px;overflow-wrap:anywhere">${esc(t)}</p>`).join("");
  const foot = mine ? "Keep this email. It’s your record that they signed." : "Keep this email somewhere safe. Questions? Just reply. It comes straight to me.<br>Shannon, Radcrafters LLC, Long Beach, California";
  return {
    from: env.MAIL_FROM || FROM, to: [to], reply_to: back, subject: `Signed: ${a.title}, ${where.project}`,
    text: `We’re both signed.\n\n${intro}\n\n---\n\n${fill(a.title, a.body.replace(/^# /gm, ""))}\n\n---\n\nSigned\n${record.join("\n")}\n\n---\n${foot.replace("<br>", "\n")}`,
    html: page("We’re both signed.", body, [], foot, `${a.title}, ${where.project}`)
  };
}

/* ---------- Payments ---------- */

const stripeMode = (env) => (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET ? "off" : /^[rs]k_live_/.test(env.STRIPE_SECRET_KEY) ? "live" : "test");
// A checkout opened while testing can't be found with live keys, so it's treated as if it had run out.
const leftover = (env, m) => stripeMode(env) === "live" && /^cs_test_/.test(m.session || "");
const dollars = (cents) => "$" + (cents / 100).toLocaleString("en-US", cents % 100 ? { minimumFractionDigits: 2 } : {});

/* Calls Stripe. A body means POST, sent the way Stripe wants it: a[b][0]=c */
async function stripe(env, path, body, once) {
  const form = new URLSearchParams();
  const add = (k, v) => { if (v == null) return; if (typeof v === "object") for (const x in v) add(k ? `${k}[${x}]` : x, v[x]); else form.append(k, String(v)); };
  if (body) add("", body);
  const r = await fetch("https://api.stripe.com/v1/" + path, {
    method: body ? "POST" : "GET", body: body ? form.toString() : undefined,
    headers: { Authorization: "Bearer " + env.STRIPE_SECRET_KEY, "Stripe-Version": "2024-06-20", ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(once ? { "Idempotency-Key": once } : {}) }
  });
  const d = await r.json();
  if (!r.ok) { console.log("stripe", path.split("/")[0], r.status, d.error && d.error.code, d.error && d.error.message); throw new Error("stripe " + r.status); }
  return d;
}

const MONEY = "SELECT m.*, p.title AS project, p.stage, p.client_id, c.name AS client FROM payments m JOIN projects p ON p.id = m.project_id JOIN clients c ON c.id = p.client_id WHERE m.id = ?";

/* Opens Stripe's checkout for one payment. The amount always comes from the database, never from the page. */
async function pay(b, me, request, env, reply) {
  if (me.owner || me.role !== "lead") return reply({ ok: false }, 403);
  if (stripeMode(env) === "off") return reply({ ok: false, off: true }, 503);
  const m = await env.DB.prepare(MONEY).bind(String(b.payment || "")).first();
  if (!m || m.client_id !== me.client_id) return reply({ ok: false }, 404);
  if (m.status !== "due") return reply({ ok: false, done: true }, 409);
  const signed = await env.DB.prepare("SELECT id FROM agreements WHERE project_id = ? AND status = 'signed' LIMIT 1").bind(m.project_id).first();
  if (!signed || (m.due === "works" && STAGES.indexOf(m.stage) < 2)) return reply({ ok: false, early: true }, 409);
  let turn = m.turn;
  if (m.session) {
    // One payment only ever has one open checkout, so two people can't both pay it.
    const s = leftover(env, m) ? { status: "expired" } : await stripe(env, "checkout/sessions/" + m.session);
    if (s.status === "open") return reply({ ok: true, url: s.url });
    if (s.status === "complete" && !m.failed) return reply({ ok: false, done: true }, 409);
    turn = m.turn + 1;
    await env.DB.prepare("UPDATE payments SET session = NULL, failed = NULL, turn = ? WHERE id = ? AND turn = ? AND status = 'due'").bind(turn, m.id, m.turn).run();
  }
  const page = request.headers.get("Origin") + "/client/project.html", tag = { payment: m.id, from: "radcrafters" };
  const s = await stripe(env, "checkout/sessions", {
    mode: "payment", client_reference_id: m.id, metadata: tag, payment_intent_data: { metadata: tag, description: `${m.project}: ${m.label}` },
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: m.cents, product_data: { name: `${m.project}: ${m.label}` } } }],
    success_url: `${page}?paid=${m.id}#agreement`, cancel_url: `${page}#agreement`
  }, `radcrafters-${m.id}-${turn}`);
  const kept = await env.DB.prepare("UPDATE payments SET session = ? WHERE id = ? AND status = 'due' AND turn = ?").bind(s.id, m.id, turn).run();
  if (!kept.meta.changes) { await stripe(env, `checkout/sessions/${s.id}/expire`, {}).catch(() => {}); return reply({ ok: false, done: true }, 409); }
  return reply({ ok: true, url: s.url });
}

/* When someone comes back from checkout, ask Stripe how it went instead of taking the page's word for it. */
async function paid(b, me, env, ctx, reply) {
  if (stripeMode(env) === "off") return reply({ ok: false, off: true }, 503);
  const m = await env.DB.prepare(MONEY).bind(String(b.payment || "")).first();
  if (!m || (!me.owner && m.client_id !== me.client_id)) return reply({ ok: false }, 404);
  if (m.status === "due" && m.session && !m.failed && !leftover(env, m)) await settle(await stripe(env, "checkout/sessions/" + m.session), env, ctx);
  return reply({ ok: true, now: (await env.DB.prepare("SELECT status FROM payments WHERE id = ?").bind(m.id).first()).status });
}

/* Stripe's receipt links run out, so each click gets a new one. */
async function receipt(b, me, env, reply) {
  if (stripeMode(env) === "off") return reply({ ok: false, off: true }, 503);
  const m = await env.DB.prepare(MONEY).bind(String(b.payment || "")).first();
  if (!m || !m.intent || (!me.owner && m.client_id !== me.client_id)) return reply({ ok: false }, 404);
  const i = await stripe(env, `payment_intents/${m.intent}?expand[]=latest_charge`), link = i.latest_charge && i.latest_charge.receipt_url;
  return link ? reply({ ok: true, url: link }) : reply({ ok: false }, 404);
}

/* The one place an online payment becomes paid. Safe to run many times for the same checkout. */
async function settle(s, env, ctx) {
  const id = s.metadata && s.metadata.from === "radcrafters" && s.metadata.payment;
  if (!id || s.status !== "complete") return;
  const m = await env.DB.prepare(MONEY).bind(id).first();
  const good = s.payment_status === "paid";
  if (!m || s.id !== m.session || s.currency !== "usd" || s.amount_total !== m.cents) {
    // Money that doesn't match anything still has to be seen by a person.
    if (good && !(m && m.status === "paid" && m.intent === s.payment_intent)) ctx.waitUntil(word(env, "A payment needs a look", `${dollars(s.amount_total || 0)} came in through Stripe, but it doesn’t match a payment on your desk. It may be for something you removed. Please check it in Stripe.`));
    return;
  }
  if (!good) {
    const r = await env.DB.prepare("UPDATE payments SET status = 'processing', how = 'stripe', intent = ?, failed = NULL WHERE id = ? AND status = 'due' AND failed IS NULL").bind(s.payment_intent, id).run();
    if (r.meta.changes) ctx.waitUntil(word(env, `${m.client} is paying by bank`, `${dollars(m.cents)} for ${m.project} (${m.label}) is on its way from their bank. It usually takes a few business days. I’ll write again when it clears.`));
    return;
  }
  const r = await env.DB.prepare("UPDATE payments SET status = 'paid', how = 'stripe', intent = ?, paid_at = ?, failed = NULL WHERE id = ? AND status IN ('due', 'processing')").bind(s.payment_intent, Date.now(), id).run();
  if (!r.meta.changes) return;
  const started = await startWork(env, m.project_id), opened = !started && await openHandoff(env, m.project_id), check = !started && !opened && await onlyCheckLeft(env, m.project_id);
  ctx.waitUntil(thanks(env, m, started, opened, check));
  ctx.waitUntil(word(env, `${m.client} paid ${dollars(m.cents)}`, `That’s for ${m.project} (${m.label}).${opened ? " It was the last payment, so their handoff is open now." : ""}${check ? " It was the last payment. The handoff opens once they confirm that everything looks right." : ""}${started ? " Their project has moved to The work." : ""}`));
}

/* Once they've signed and paid whatever is due up front, the work starts by itself. A bank payment has to clear first. */
async function startWork(env, project) {
  const r = await env.DB.prepare("UPDATE projects SET stage = 'work' WHERE id = ?1 AND stage = 'agreement' AND EXISTS (SELECT 1 FROM agreements WHERE project_id = ?1 AND status = 'signed') AND NOT EXISTS (SELECT 1 FROM payments WHERE project_id = ?1 AND due = 'now' AND status IN ('due', 'processing'))").bind(project).run();
  return !!r.meta.changes;
}

/* All paid, but they haven't confirmed that it works yet */
const onlyCheckLeft = async (env, project) => !!(await env.DB.prepare("SELECT id FROM projects WHERE id = ?1 AND stage = 'try' AND NOT EXISTS (SELECT 1 FROM validations WHERE project_id = ?1 AND void = 0) AND NOT EXISTS (SELECT 1 FROM payments WHERE project_id = ?1 AND status IN ('due', 'processing'))").bind(project).first());

/* The handoff opens by itself once they've confirmed that everything works and it's all paid. */
async function openHandoff(env, project) {
  const r = await env.DB.prepare("UPDATE projects SET stage = 'handoff' WHERE id = ?1 AND stage = 'try' AND EXISTS (SELECT 1 FROM validations WHERE project_id = ?1 AND void = 0) AND NOT EXISTS (SELECT 1 FROM payments WHERE project_id = ?1 AND status IN ('due', 'processing'))").bind(project).run();
  return !!r.meta.changes;
}

/* Tells everyone who signs and pays for the client that the money arrived. No sign-in link in this one, because people forward these to their bookkeeper. */
async function thanks(env, m, started, opened, check) {
  const test = stripeMode(env) === "test", there = SITE;
  const people = await all(env.DB.prepare("SELECT name, email FROM people WHERE client_id = ? AND role = 'lead' AND seen IS NOT NULL").bind(m.client_id));
  const next = started ? "That’s everything I need to begin, so your project has moved to The work." : opened ? "That was the last payment. Your handoff is open, and everything in it is yours." : check ? "That was the last payment. One step left: go to your page, check everything over and tell me it looks right. Then the handoff opens." : "";
  const rows = [["Amount", dollars(m.cents)], ["For", `${m.project} (${m.label})`], ["Paid", new Date().toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "long" })], ["Paid to", "Radcrafters LLC"]];
  const where = "Your receipt is on your project page, under Agreement and payments.", note = "This is a test. No real money moved.";
  await Promise.all(people.map((x) => {
    const hi = `Hi ${x.name.split(" ")[0]},`, got = `Your payment of ${dollars(m.cents)} came through. Thank you.`;
    const link = `<a href="${there}" style="color:inherit;font-weight:700">Go to your page</a>`;
    return post(env, {
      from: env.MAIL_FROM || FROM, to: [x.email], reply_to: env.MAIL_TO || TO, subject: `${test ? "Test: " : ""}I got your payment of ${dollars(m.cents)}`,
      text: [hi, got, next, rows.map((q) => q.join(": ")).join("\n"), where, there, test ? note : "", "Questions? Just reply. It comes straight to me.", "Shannon, Radcrafters LLC, Long Beach, California"].filter(Boolean).join("\n\n"),
      html: page("Paid. Thank you.", p(esc(hi), 16) + p(esc(got), 16) + (next ? p(esc(next), 16) : "") + p(esc(where) + " " + link, test ? 16 : 28) + (test ? p(`<b>${note}</b>`, 28) : ""), rows, "Questions? Just reply. It comes straight to me.<br>Shannon, Radcrafters LLC, Long Beach, California", got)
    });
  }));
}

/* A short note to Shannon */
const word = (env, title, text) => post(env, {
  from: env.MAIL_FROM || FROM, to: [env.MAIL_TO || TO], subject: (stripeMode(env) === "test" ? "Test: " : "") + title,
  text: `${title}\n\n${text}${stripeMode(env) === "test" ? "\n\nThis is a test. No real money moved." : ""}`,
  html: page(title, p(esc(text), 16) + (stripeMode(env) === "test" ? p("<b>This is a test. No real money moved.</b>", 16) : ""), [], "From your client pages. The details are in Stripe.")
});

async function fromStripe(request, env, ctx, reply) {
  if (stripeMode(env) === "off") return reply({ ok: false }, 503);
  const raw = await request.text(), parts = (request.headers.get("Stripe-Signature") || "").split(",").map((x) => x.trim().split("="));
  const t = (parts.find((x) => x[0] === "t") || [])[1], given = parts.filter((x) => x[0] === "v1").map((x) => x[1] || "");
  if (!/^\d+$/.test(t || "") || Math.abs(Date.now() / 1000 - t) > 300) return reply({ ok: false }, 400);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  let real = false;
  for (const g of given) if (/^[0-9a-f]{64}$/.test(g) && await crypto.subtle.verify("HMAC", key, Uint8Array.from(g.match(/../g), (x) => parseInt(x, 16)), new TextEncoder().encode(t + "." + raw))) real = true;
  if (!real) return reply({ ok: false }, 400);
  await tables(env);
  const e = JSON.parse(raw), o = e.data && e.data.object;
  if (!o || e.livemode !== (stripeMode(env) === "live")) return reply({ ok: true });
  if (e.type === "checkout.session.completed" || e.type === "checkout.session.async_payment_succeeded") await settle(o, env, ctx);
  if (e.type === "checkout.session.async_payment_failed" && o.metadata && o.metadata.from === "radcrafters") {
    const r = await env.DB.prepare("UPDATE payments SET status = 'due', how = NULL, intent = NULL, failed = ? WHERE id = ? AND session = ? AND status IN ('due', 'processing') AND failed IS NULL").bind(Date.now(), String(o.metadata.payment || ""), o.id).run();
    const m = r.meta.changes && await env.DB.prepare(MONEY).bind(o.metadata.payment).first();
    if (m) ctx.waitUntil(word(env, `${m.client}’s bank payment didn’t go through`, `${dollars(m.cents)} for ${m.project} (${m.label}) didn’t clear. Their page is asking for it again, so you may want to write to them.`));
  }
  if (e.type === "charge.refunded" && o.refunded && o.payment_intent) await env.DB.prepare("UPDATE payments SET status = 'refunded' WHERE intent = ? AND status = 'paid'").bind(o.payment_intent).run();
  return reply({ ok: true });
}

/* Shannon's side: set the price, take one off, or mark one paid that came in another way */
async function deskPayment(b, env, ctx, reply) {
  const cents = (v) => (Number.isInteger(v) && v >= 100 && v <= 5000000 ? v : 0);
  if (b.act === "add") {
    const list = (Array.isArray(b.payments) ? b.payments : []).slice(0, 12).map((x) => ({ label: line(x && x.label, 80), cents: cents(x && x.cents), due: x && x.due === "works" ? "works" : "now" }));
    if (!list.length || list.some((x) => !x.label || !x.cents)) return reply({ ok: false }, 400);
    if (!(await env.DB.prepare("SELECT id FROM projects WHERE id = ?").bind(String(b.project || "")).first())) return reply({ ok: false }, 404);
    await env.DB.batch(list.map((x) => env.DB.prepare("INSERT INTO payments (id, project_id, label, cents, due, created) VALUES (?, ?, ?, ?, ?, ?)").bind(random(8), b.project, x.label, x.cents, x.due, Date.now())));
    return reply({ ok: true });
  }
  const m = await env.DB.prepare(MONEY).bind(String(b.id || "")).first();
  if (!m) return reply({ ok: false }, 404);
  if (b.act === "unmark") {
    const r = await env.DB.prepare("UPDATE payments SET status = 'due', how = NULL, paid_at = NULL WHERE id = ? AND status = 'paid' AND how = 'other'").bind(m.id).run();
    return r.meta.changes ? reply({ ok: true }) : reply({ ok: false, late: true }, 409);
  }
  if ((b.act !== "remove" && b.act !== "mark") || m.status !== "due") return reply({ ok: false, late: true }, 409);
  if (m.session && !m.failed && stripeMode(env) !== "off" && !leftover(env, m)) {
    // Close their checkout first. If it can't be closed because they've just paid, leave the payment alone.
    const s = await stripe(env, "checkout/sessions/" + m.session);
    if (s.status === "open") await stripe(env, `checkout/sessions/${m.session}/expire`, {});
    if (s.status === "complete") { await settle(s, env, ctx); return reply({ ok: false, late: true }, 409); }
  }
  const r = b.act === "remove" ? await env.DB.prepare("DELETE FROM payments WHERE id = ? AND status = 'due'").bind(m.id).run()
    : await env.DB.prepare("UPDATE payments SET status = 'paid', how = 'other', paid_at = ?, failed = NULL WHERE id = ? AND status = 'due'").bind(Date.now(), m.id).run();
  if (!r.meta.changes) return reply({ ok: false, late: true }, 409);
  const started = b.act === "mark" && await startWork(env, m.project_id), opened = b.act === "mark" && !started && await openHandoff(env, m.project_id);
  return reply({ ok: true, opened, started });
}

/* ---------- Short notes that bring someone to their page ---------- */

/* Sends "your page is ready" to one person, or "your agreement is ready" to everyone who can sign it.
   With look: true it sends nothing and hands back the exact words, so they can be read first. */
async function tell(b, me, request, env, reply) {
  if (me.role !== "lead") return reply({ ok: false }, 403);
  const site = request.headers.get("Origin") + "/client/";
  let people, about, words, project = null;
  if (b.agreement) {
    if (!me.owner) return reply({ ok: false }, 403);
    const a = await env.DB.prepare("SELECT a.id, a.project_id, p.title, p.client_id FROM agreements a JOIN projects p ON p.id = a.project_id WHERE a.id = ? AND a.status = 'sent'").bind(String(b.agreement)).first();
    if (!a) return reply({ ok: false, late: true }, 409);
    people = await all(env.DB.prepare("SELECT id, name, email FROM people WHERE client_id = ? AND role = 'lead' ORDER BY created, rowid").bind(a.client_id));
    about = a.id; project = a.project_id;
    words = { subject: `Your agreement is ready: ${a.title}`, title: "It’s ready when you are.", lines: [`The agreement for “${a.title}” is on your project page. It’s everything we talked about, in writing.`, "Take your time with it. If anything looks off, reply to this email and I’ll fix it before you sign."], button: "Read it and sign" };
  } else if (b.validate) {
    if (!me.owner) return reply({ ok: false }, 403);
    const x = await env.DB.prepare("SELECT id, title, client_id FROM projects WHERE id = ?1 AND stage = 'try' AND NOT EXISTS (SELECT 1 FROM validations WHERE project_id = ?1 AND void = 0)").bind(String(b.validate)).first();
    if (!x) return reply({ ok: false, none: true }, 409);
    people = await all(env.DB.prepare("SELECT id, name, email FROM people WHERE client_id = ? AND role = 'lead' ORDER BY created, rowid").bind(x.client_id));
    about = "validate:" + x.id; project = x.id;
    words = { subject: `It’s ready for you to check: ${x.title}`, title: "It’s ready for you to check.", lines: [`The work on “${x.title}” is finished. Please look it over and make sure everything we agreed on is there and works the way you need.`, "If it all looks right, there’s a button to tell me so. If something’s missing or feels off, tell me and I’ll fix it before we hand it over."], button: "Check it over" };
  } else if (b.project) {
    if (!me.owner) return reply({ ok: false }, 403);
    const x = await env.DB.prepare("SELECT id, title, client_id FROM projects WHERE id = ? AND stage <> 'agreement'").bind(String(b.project)).first();
    const list = x && await all(env.DB.prepare("SELECT text FROM items WHERE project_id = ? AND side = 'them' AND status = 'open' ORDER BY pos, created, rowid").bind(x.id));
    if (!x || !list.length) return reply({ ok: false, none: true }, 409);
    people = await all(env.DB.prepare("SELECT id, name, email FROM people WHERE client_id = ? AND role = 'lead' ORDER BY created, rowid").bind(x.client_id));
    about = "list:" + x.id; project = x.id;
    const one = list.length === 1;
    words = { subject: one ? `One thing I need for ${x.title}` : `${list.length} things I need for ${x.title}`, title: one ? "I need one thing from you." : `I need ${list.length} things from you.`, lines: [`${one ? "This is" : "These are"} on your project page, where you can check ${one ? "it" : "them"} off, answer me or ask a question.`, ...list.map((i) => "• " + line(i.text, 300))], button: "Go to your list" };
  } else {
    people = await all(env.DB.prepare("SELECT p.id, p.name, p.email, c.name AS client FROM people p JOIN clients c ON c.id = p.client_id WHERE p.id = ? AND (?2 = '' OR p.client_id = ?2)").bind(String(b.person || ""), me.owner ? "" : me.client_id));
    about = "invite";
    words = { subject: "Your project page is ready", title: "Your project has a home.", lines: [`${me.owner ? "" : `${me.name} added you. `}Everything for ${people[0] ? people[0].client : ""} is in one place: what we agreed, what’s happening now, and what’s yours when it’s done.`], button: "Go to your page" };
  }
  if (!people.length) return reply({ ok: false }, 404);
  const after = "The button signs you in by itself. It works once, within 7 days, and it’s only for you, so please don’t forward this email.", later = `After that, go to ${site.replace("https://", "").replace(/\/$/, "")} and type in this email address. I’ll send you a code.`;
  const text = (name, link) => `Hi ${name.split(" ")[0]},\n\n${words.lines.join("\n\n")}\n\n${words.button}:\n${link}\n\n${after.replace("button", "link")}\n\n${later}\n\nShannon`;
  if (b.look) return reply({ ok: true, to: people.map((x) => x.name + ", " + x.email), subject: words.subject, text: text(people[0].name, "[their own sign-in link]") });

  const now = Date.now();
  let sent = 0, held = 0;
  for (const x of people) {
    // Three a day for each person is plenty. Counting and saving happen together, so double clicks can't get past it.
    const row = await env.DB.prepare("INSERT INTO notes (about, person_id, at) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM notes WHERE about = ?1 AND person_id = ?2 AND at > ?3 - 86400000) < 3").bind(about, x.id, now).run();
    if (!row.meta.changes) { held++; continue; }
    const key = random(32), link = `${site}#k=${key}`;
    await env.DB.prepare("INSERT INTO links (hash, person_id, project_id, expires) VALUES (?, ?, ?, ?)").bind(await sha(key), x.id, project, now + LINK).run();
    const button = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 28px"><tr><td bgcolor="#39FF14" style="background-color:#39FF14"><a href="${esc(link)}" style="display:inline-block;padding:18px 26px;font:700 20px/1.2 ${SANS};letter-spacing:-.4px;color:#0C1618;text-decoration:none">${esc(words.button)}</a></td></tr></table>`;
    const body = p(esc(`Hi ${x.name.split(" ")[0]},`), 16) + words.lines.map((t) => p(esc(t), 16)).join("") + button + p(esc(after), 16) + p(esc(later), 16);
    const ok = await post(env, { from: env.MAIL_FROM || FROM, to: [x.email], reply_to: env.MAIL_TO || TO, subject: words.subject, text: text(x.name, link), html: page(words.title, body, [], "Questions? Just reply. It comes straight to me.<br>Shannon, Radcrafters LLC, Long Beach, California", words.lines[0]) });
    if (ok) sent++; else await env.DB.prepare("DELETE FROM notes WHERE about = ? AND person_id = ? AND at = ?").bind(about, x.id, now).run();
  }
  return sent ? reply({ ok: true, sent }) : held ? reply({ ok: false, wait: true }, 429) : reply({ ok: false }, 502);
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
