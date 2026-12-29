# The connector (Cloudflare Worker)

`worker.js` is the code for the Worker **radcrafters-mail**. It does two jobs:

1. **Mail.** Emails the answers from the site's five questions, using Resend, and sends the person who wrote a copy.
2. **Client pages.** Sign-in by emailed code, client projects, and Shannon's desk. Client details live in a Cloudflare D1 database, never in this repository.

## Set up
1. Cloudflare: Workers & Pages > Create > Start with a Worker, named `radcrafters-mail`. Deploy, then Edit code, paste in `worker.js` and deploy again.
2. Worker > Settings > Variables and Secrets. Add two secrets: `RESEND_API_KEY` (a Resend key with sending access for radcrafters.com only) and `TURNSTILE_SECRET` (from the Turnstile widget).
3. D1 SQL database > Create database, named `radcrafters-clients`. Then Worker > Bindings > Add binding > D1 database, with the variable name `DB`. The tables make themselves.
4. Worker > Domains > add `api.radcrafters.com`. Sign-in only works from this address, because browsers won't keep someone signed in across unrelated ones.
5. The Worker's address and the Turnstile **site key** are public. They go on `#chat` in `index.html`, and at the top of `client/api.js`.

`/health` shows whether the secrets and the database are connected. Never put a secret in this repository.

## How sign-in works
- Codes are six digits, last 10 minutes, work once and allow five guesses. Limits: 5 an hour and 15 a day per email, 30 an hour per internet address.
- The button in "your page is ready" and "your agreement is ready" emails signs that person in. Each link works once, within 7 days, and only its fingerprint is stored. After that they use a code.
- The page says the same thing whether or not an email belongs to a client.
- Clients stay signed in for 30 days, Shannon for 7. Removing someone signs them out right away.
- Only `shannon@radcrafters.com` (`OWNER` in the code) can open the desk.

## How signing works
- Shannon writes the agreement on her desk and signs it first. That puts it on the client's page. Until the client signs, she can take it back.
- Only people at that client who are allowed to sign can sign. The page sends back a fingerprint (SHA-256) of the words it showed, so nobody can sign words they didn't see.
- Kept with each signature: the typed name, email, time, internet address, browser and the exact statement they agreed to. Both sides are emailed a full copy.
- Nothing here can edit an agreement once it's made. Removing a project or client does delete its agreements, so keep the emailed copies.

## How payments work
- Needs two more secrets: `STRIPE_SECRET_KEY` (a restricted key: write access to Checkout Sessions, read access to PaymentIntents and Charges) and `STRIPE_WEBHOOK_SECRET`. Test keys put everything in test mode, and the pages say so.
- In Stripe, send events to `https://api.radcrafters.com/stripe`: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.refunded`.
- Prices come from the database, never from the page. Each payment has one open checkout at a time, so it can't be paid twice.
- A payment only becomes paid when Stripe says so, by signed message or by asking Stripe directly.
- When an online payment clears, Shannon gets a note and the client's signers get a confirmation.
- Once the client has signed and paid what's due up front, the project moves to "The work" by itself. If nothing is due up front, signing moves it.
- At "Pre-Handoff Validation" (stage `try`), someone who can sign confirms that everything works (`validations`). Once that's done and everything is paid, the handoff opens by itself. Moving a project back to an earlier stage means they'll be asked again.

Optional variables: `MAIL_TO` (default shannon@radcrafters.com) and `MAIL_FROM` (default `Shannon at Radcrafters <shannon@radcrafters.com>`, so her profile photo shows).

## The shared list

- Each project has one list (`items`): things the client does or answers, things Shannon does, and requests the client sends in. Each item has its own `comments`.
- A client's answer, comment or request puts a flag on the item. It stays at the top of the desk until Shannon deals with it or clicks "Got it".
- Email goes out for answers, comments and requests, never for checking things off. After one email about a project, that person gets no more until they've looked (`looks`).
- Shannon's comments go to the people who can sign and pay, plus anyone who has written on that item, once they've signed in before.
- Private notes (`memos`) are only ever read by `GET /desk`.
- A pasted project can bring its lists along: `needs` (add `"ask": true` for a question), `plan` (Shannon's to-dos) and `did`.
- Lists from before version 10 lived inside the project's data. The Worker moves them over by itself the first time it runs.

## New requests

- The five questions are saved in `requests` as well as emailed. If saving fails, the email still goes out.
- Messages that read like a sales pitch (`PITCH`, a small score) go to the "aside" pile without an email. Nothing is deleted unless Shannon deletes it.
- "Make them a client" puts what they wrote into the new project's private notes and removes the request.
