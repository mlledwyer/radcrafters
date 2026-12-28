# Mail connector (Cloudflare Worker)

`worker.js` is the code for the Worker **radcrafters-mail**. It emails the answers from the site's five questions, using Resend, and sends the person who wrote a copy.

## Set up
1. Cloudflare: Workers & Pages > Create > Start with a Worker, named `radcrafters-mail`. Deploy, then Edit code, paste in `worker.js` and deploy again.
2. Worker > Settings > Variables and Secrets. Add two secrets: `RESEND_API_KEY` (a Resend key with sending access for radcrafters.com only) and `TURNSTILE_SECRET` (from the Turnstile widget).
3. The Worker's address and the Turnstile **site key** are public. They go on `#chat` in `index.html`, as `data-endpoint` and `data-sitekey`. Until both are there, the site says it's a preview and sends nothing.

`/health` shows whether both secrets are set. Never put a secret in this repository.

Optional variables: `MAIL_TO` (default shannon@radcrafters.com) and `MAIL_FROM` (default `Shannon at Radcrafters <shannon@radcrafters.com>`, so her profile photo shows).
