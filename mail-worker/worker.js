// Radcrafters mail connector (Cloudflare Worker "radcrafters-mail").
// Takes the site's five questions, checks Cloudflare Turnstile (spam protection), then emails the answers through Resend.
// The person who wrote gets a copy, so they have a record of what they sent.
//   POST /send     used by the site
//   GET  /health   shows whether both secrets are set
// Secrets (set in Cloudflare, never in this file): RESEND_API_KEY, TURNSTILE_SECRET
// Optional variables: MAIL_TO, MAIL_FROM

const ALLOWED = ["https://new.radcrafters.com", "https://radcrafters.com", "https://www.radcrafters.com"];
const TO = "shannon@radcrafters.com";
const FROM = "Shannon at Radcrafters <shannon@radcrafters.com>";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    const headers = {
      "Access-Control-Allow-Origin": ALLOWED.includes(origin) ? origin : ALLOWED[1],
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
      "Content-Type": "application/json"
    };
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
    if (request.method === "OPTIONS") return new Response(null, { headers });
    if (url.pathname === "/health") return reply({ ok: true, resend: !!env.RESEND_API_KEY, turnstile: !!env.TURNSTILE_SECRET, version: 3 });
    if (url.pathname !== "/send" || request.method !== "POST") return reply({ ok: false }, 404);
    if (!ALLOWED.includes(origin)) return reply({ ok: false }, 403);
    try { return await send(request, env, ctx, reply); }
    catch (e) { console.log("send failed", String(e)); return reply({ ok: false }, 500); }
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

  const check = await (await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: String(b.token || ""), remoteip: request.headers.get("CF-Connecting-IP") || undefined })
  })).json();
  if (!check.success) return reply({ ok: false, check: true }, 403);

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
function page(title, intro, rows, foot) {
  const box = (css, body) => `<tr><td class="b" bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:3px solid #0C1618;border-radius:12px;color:#0C1618;${css}">${body}</td></tr>`;
  const gap = '<tr><td height="8" style="height:8px;font-size:0;line-height:0">&nbsp;</td></tr>';
  const list = rows.map(([k, v]) => `<p class="m" style="margin:0 0 4px;font:400 14px/20px ${MONO};color:#56656A">${esc(k)}</p><p style="margin:0 0 24px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word">${esc(v)}</p>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>Radcrafters</title>
<style>:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){.w{background-color:#0C1618!important}.b{background-color:#0C1618!important;border-color:#F3F6F6!important;color:#F3F6F6!important}.m{color:#A9B8BB!important}}
@media (max-width:480px){.b{padding-left:22px!important;padding-right:22px!important}}</style></head>
<body class="w" style="margin:0;padding:0;background-color:#FFFFFF">
<table class="w" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="background-color:#FFFFFF"><tr><td align="center" style="padding:48px 16px 56px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;border-collapse:separate">
${box(`padding:26px 32px;font:500 24px/28px ${MONO};letter-spacing:-1px`, 'radcrafters<span style="background-color:#39FF14;color:#39FF14">&#9608;</span>')}${gap}
${box(`padding:44px 32px 24px;font:400 17px/27px ${SANS}`, `<h1 style="margin:0 0 ${intro ? 18 : 28}px;font:700 38px/1.05 ${SANS};letter-spacing:-1.5px;overflow-wrap:anywhere">${esc(title)}</h1>${intro}${list}`)}${gap}
${box(`padding:26px 32px;font:400 14px/22px ${MONO}`, foot)}
</table></td></tr></table></body></html>`;
}
