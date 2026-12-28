// Radcrafters mail connector (Cloudflare Worker "radcrafters-mail").
// Takes the site's five questions, checks Cloudflare Turnstile (spam protection), then emails the answers through Resend.
//   POST /send     used by the site
//   GET  /health   shows whether both secrets are set
// Secrets (set in Cloudflare, never in this file): RESEND_API_KEY, TURNSTILE_SECRET
// Optional variables: MAIL_TO, MAIL_FROM

const ALLOWED = ["https://new.radcrafters.com", "https://radcrafters.com", "https://www.radcrafters.com"];
const TO = "shannon@radcrafters.com";
const FROM = "Radcrafters <hello@radcrafters.com>";

export default {
  async fetch(request, env) {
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
    if (url.pathname === "/health") return reply({ ok: true, resend: !!env.RESEND_API_KEY, turnstile: !!env.TURNSTILE_SECRET, version: 1 });
    if (url.pathname !== "/send" || request.method !== "POST") return reply({ ok: false }, 404);
    if (!ALLOWED.includes(origin)) return reply({ ok: false }, 403);
    try { return await send(request, env, reply); }
    catch (e) { console.log("send failed", String(e)); return reply({ ok: false }, 500); }
  }
};

const line = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, n);
const long = (v, n) => String(v == null ? "" : v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, n);
const esc = (v) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function send(request, env, reply) {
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
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM || FROM, to: [env.MAIL_TO || TO], reply_to: email,
      subject: `${name}: ${line(answers[0][1], 80)}`,
      text: rows.map(([k, v]) => `${k}\n${v}`).join("\n\n") + `\n\n---\nFrom the five questions on your site. Reply to this email to answer ${name}.`,
      html: html(name, rows)
    })
  });
  if (!r.ok) { console.log("resend", r.status, (await r.text()).slice(0, 500)); return reply({ ok: false }, 502); }
  return reply({ ok: true });
}

function html(name, rows) {
  const MONO = "'DM Mono',Menlo,Consolas,'Courier New',monospace", SANS = "'Hanken Grotesk','Helvetica Neue',Helvetica,Arial,sans-serif";
  const box = (css, body) => `<tr><td bgcolor="#F3F6F6" style="background-color:#F3F6F6;border-radius:12px;color:#0C1618;${css}">${body}</td></tr>`;
  const gap = '<tr><td height="6" style="height:6px;font-size:0;line-height:0">&nbsp;</td></tr>';
  const list = rows.map(([k, v]) => `<p style="margin:0 0 4px;font:400 14px/20px ${MONO};color:#56656A">${esc(k)}</p><p style="margin:0 0 24px;white-space:pre-wrap;overflow-wrap:anywhere">${esc(v)}</p>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:0;background-color:#0C1618">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0C1618"><tr><td align="center" style="padding:10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
${box(`padding:20px 28px;font:500 22px/26px ${MONO};letter-spacing:-1px`, 'radcrafters<span style="background-color:#39FF14;color:#39FF14">&#9608;</span>')}${gap}
${box(`padding:32px 28px 12px;font:400 17px/26px ${SANS}`, `<h1 style="margin:0 0 28px;font:700 34px/1.05 ${SANS};letter-spacing:-1px">${esc(name)} needs a hand.</h1>${list}`)}${gap}
${box(`padding:18px 28px;font:400 14px/22px ${MONO}`, "Hit reply. It goes straight to them.")}
</table></td></tr></table></body></html>`;
}
