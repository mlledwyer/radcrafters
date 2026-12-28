# Radcrafters

The Radcrafters website: plain HTML, CSS and JavaScript, hosted on GitHub Pages. Anything on `main` is live.

- `index.html`: the homepage
- `assets/site.js`: dark mode, wires, typing panel, marquee
- `assets/chat.js`: the five questions
- `mail-worker/`: emails the answers (runs on Cloudflare, not here)
- `client/`: a sample client page with a made-up client, not connected to anything

This repository is public. Never add passwords, keys or client details.

## Before launch

- Connect the chat to email (see `mail-worker/README.md`)
- Remove the `noindex` line from every page
- Remove or replace the sample client pages
- Change `CNAME` from `new.radcrafters.com` to `radcrafters.com`
- Redirect the old blog links

Fonts: DM Mono and Hanken Grotesk, both under the SIL Open Font License.
