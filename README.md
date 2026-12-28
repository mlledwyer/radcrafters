# Radcrafters

The Radcrafters website: plain HTML, CSS and JavaScript, hosted on GitHub Pages. Anything on `main` is live.

- `index.html`: the homepage
- `about/`, `privacy/`, and one folder for each problem page
- `what-agentic-ai-actually-means-and-what-it-doesnt/`: the post kept from the old blog
- Other folders with only a short `index.html` send old blog links to the right place. Keep them.
- `assets/site.js`: wires, typing panel, marquee. `assets/chat.js`: the five questions. `assets/theme.js`: dark mode and the color picker
- `client/`: client sign-in, project pages and Shannon’s desk. The pages are empty shells. Everything private comes from the Worker after someone signs in.
- `mail-worker/`: emails the answers and runs the client pages (runs on Cloudflare, not here)

This repository is public. Never add passwords, keys or client details.

- `assets/pdf/`: fonts and tools (pdf-lib and fontkit, both MIT) for the agreement PDFs, loaded only when someone downloads one

Fonts: DM Mono and Hanken Grotesk, both under the SIL Open Font License.
