# Notes for coding agents

Read `README.md` first. It explains the structure, how to add or launch a project, the search and AI-assistant files, and how the site deploys.

## Rules

- Edit content in `_data/*.yml`, not in templates, unless the layout itself changes. `llms.txt`, `llms-full.txt`, and the structured data are generated from the same data; do not hand-write their content.
- After changing a template, a Tailwind class, or `src/styles/main.css`, run `npm run build:css` and commit `assets/css/site.css`.
- Run `npm run test:unit`, build the site (`npm run build` or `npm run docker:build`), then run `npm run test:site`. Do not commit with failing tests.
- GitHub Pages runs its own Jekyll 3.10 with a fixed plugin list. Do not add `_plugins/`, Sass, or gems the `github-pages` gem does not include. Keep `theme: null` in `_config.yml`. Jekyll 3 include parameters cannot take filters; assign first.
- Keep the professional voice: no slang (including crypto shorthand such as anon, fren, or degen) or profanity, and no claims the work does not show. Industry terms such as blockchain, crypto, DeFi, DAO, and NFT are fine. Agentic AI development stays the lead capability and the first featured project.
- Security claims about agentic work stay within the confirmed facts in the `_data/agentic.yml` header comment. Add certifications, hosting, or encryption claims only after the owner confirms them.
- Some client agreements forbid naming the client or describing its workflows or results in marketing. The `/agentic-ai` page describes our general method and names no client. Add a client, its workflows, or its results to the site, the code, commit messages, or pull requests only after the owner confirms the client has agreed.
- Keep the night ridge in the hero and the dark glass theme. Do not animate `backdrop-filter`, and keep the reduced-motion and reduced-transparency fallbacks working.
- Page transitions: never give the sky stage, `main`, or the footer a `view-transition-name`; named groups draw above the page's own snapshot, so the sky would cover the content. Name only elements that sit above the content (the header) or move between pages (project images), and keep each name unique on a page. Keep the Electron skip in `assets/js/transitions.js`: Electron browsers such as Cursor's leave the new page unpainted after a cross-document transition.
- The night sky behind the ridge (README "Night sky") runs on every page from tonight's full darkness at the top to sunrise at the bottom, for the visitor's time zone. Keep the photo fallback (`no-sky`), redraw only on scroll and resize (and for the second a meteor takes to cross after scrolling passes it), and keep text over the mountain at WCAG AA. Never write page styles on every scroll frame: run scroll work through `assets/js/frame.js` (reads before writes), draw scroll-linked visuals in the sky canvas or with CSS scroll-driven animations, animate only `transform` and `opacity`, and keep the mountain's lighting in the shader. Regenerate `assets/sky/` with `sh scripts/sky-docker.sh` and the ridge layers with `python3 scripts/cut_ridge.py`; do not hand-edit them or `_data/ridge.yml`. New sky sources need a credit in `CREDITS.txt`.
- Images go through `scripts/optimize_image.py`, stay under 500 KB, and need descriptive alt text. Every project needs an `og.jpg` link preview. The tab and home-screen icons come from `assets/favicon.svg` through `scripts/make_icons.py`.
- Never link to a client's unlaunched preview site; use `launch_url` until it is live.
- Keep titles at 70 characters or fewer and descriptions between 50 and 160, and bump `last_modified_at` on pages whose content changes.
- Add a row to the Agent update log at the end of `README.md` describing the change and how you verified it.
