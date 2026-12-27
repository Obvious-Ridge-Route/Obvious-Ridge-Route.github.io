import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ROOT, contrast, read } from '../helpers.js';

const require = createRequire(import.meta.url);
const { colors } = require('../../tailwind.config.cjs').theme.extend;

describe('compiled stylesheet', () => {
  it('matches the Tailwind sources (run `npm run build:css` after editing templates or src/styles)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orr-css-'));
    const output = join(dir, 'site.css');
    try {
      execFileSync(join(ROOT, 'node_modules/.bin/postcss'), ['src/styles/main.css', '--output', output, '--no-map'], {
        cwd: ROOT,
        stdio: 'pipe',
      });
      const fresh = readFileSync(output, 'utf8');
      const committed = read('assets/css/site.css');
      assert.ok(fresh === committed, 'assets/css/site.css is out of date. Run `npm run build:css` and commit the result.');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('includes the glass, sheen, and reduced-motion rules', () => {
    const css = read('assets/css/site.css');
    for (const selector of ['.glass', '.sheen', '.reveal-ready', '.hero__ridge', '.steps']) {
      assert.ok(css.includes(selector), `missing ${selector}`);
    }
    assert.match(css, /backdrop-filter:blur\(18px\)/);
    assert.match(css, /prefers-reduced-motion:reduce/);
    assert.match(css, /prefers-reduced-transparency:reduce/);
  });

  it('sweeps no highlight across panels or buttons', () => {
    const css = read('assets/css/site.css');
    assert.doesNotMatch(css, /@keyframes sheen/);
    assert.doesNotMatch(css, /\.sheen:after/);
    assert.doesNotMatch(read('assets/js/site.js'), /sheen/);
  });

  it('pins the night sky to the full screen height, with the photo as the fallback', () => {
    const css = read('assets/css/site.css');
    assert.match(css, /\.sky-stage\{display:none\}/, 'the sky stays hidden without JavaScript');
    assert.match(css, /height:100vh;height:100lvh/, 'use 100lvh with a 100vh fallback, so the ridge stays on the bottom edge');
    assert.match(css, /\.js:not\(\.no-sky\) \.sky-stage\{/, 'the sky shows only when the script has not fallen back');
    assert.match(css, /\.sky-stage__ridge\{[^}]*bottom:0/, 'the mountain sits on the bottom edge');
    assert.match(css, /@media print\{[^@]*\.sky-stage\{display:none!important\}/, 'printed pages leave the sky out');
    assert.doesNotMatch(css, /transition:[^;}]*backdrop-filter/, 'never animate backdrop-filter');
  });

  it('starts the mountain in the light the sky gives it, so it never flares and darkens as the sky starts', () => {
    const css = read('assets/css/site.css');
    assert.match(css, /\.sky-stage__mountain\{filter:brightness\(\.24\)/, 'dimmed behind text on inner pages');
    assert.match(css, /body:has\(\.hero\) \.sky-stage__mountain\{filter:brightness\(\.8\)\}/, 'starlight under the homepage hero');
    assert.match(css, /\.sky-stage__glow\{[^}]*opacity:\.28/, 'the glow starts dimmed too');
  });

  it('keeps scrolling free of repaints', () => {
    const css = read('assets/css/site.css');
    assert.match(css, /\.sky-stage\.is-drawn \.sky-stage__glow,\.sky-stage\.is-drawn \.sky-stage__mountain\{mix-blend-mode:normal;visibility:hidden\}/, 'the canvas takes over the mountain and glow');
    assert.match(css, /@supports \(\(animation-timeline:view\(\)\) and \(animation-range:entry\)\)\{@media \(min-width:900px\)\{\.agentic\{view-timeline:--agentic block\}/, 'the steps rail fills on the compositor where it can');
    assert.doesNotMatch(css.match(/@keyframes pulse\{[^@]*/)?.[0] ?? '', /box-shadow/, 'the launch badge pulse animates transform and opacity only');
  });

  it('cross-fades between pages, with the header held still and the sky stage left unnamed', () => {
    const css = read('assets/css/site.css');
    assert.match(css, /@view-transition\{navigation:auto\}/);
    assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{@view-transition\{navigation:none\}\}/, 'reduced motion turns it off');
    assert.match(css, /\.site-header\{view-transition-name:site-header\}/, 'the header holds still, above the gliding images');
    assert.doesNotMatch(css, /\.sky-stage[^{]*\{[^}]*view-transition-name/, 'a named sky stage would draw over the content');
    assert.match(css, /::view-transition-new\(\.shot\),::view-transition-old\(\.shot\)\{[^}]*object-fit:cover/, 'gliding images keep their proportions');
    assert.match(css, /\.sky-quick \.sky-stage__sky\{transition-duration:\.3s\}/, 'the stars come back quickly between pages');
  });

  it('plays the example agent run with opacity and transform only, and shows it whole without the script', () => {
    const css = read('assets/css/site.css');
    for (const name of ['run-line', 'run-flag', 'steps-rail']) {
      const frames = css.match(new RegExp(`@keyframes ${name}\\{(.*?\\})\\}`))?.[1];
      assert.ok(frames, `missing @keyframes ${name}`);
      for (const property of frames.match(/[a-z-]+(?=:)/g)) assert.ok(['opacity', 'transform'].includes(property), `${name} animates ${property}`);
    }
    assert.match(css, /\.run\[data-run-ready\] \.run__line,\.run\[data-run-ready\] \.run__status\{opacity:0\}/, 'lines hide only once the script arms the run');
  });

  it('lets moonlight follow the pointer on glass by transform alone, for fine pointers only', () => {
    const css = read('assets/css/site.css');
    const block = css.match(/@media \(hover:hover\) and \(pointer:fine\)\{\.glass\.sheen:before\{([^}]*)\}/);
    assert.ok(block, 'the glow belongs to screens with a fine pointer');
    const glow = block[1];
    assert.match(glow, /transform:translate3d\(var\(--glow-x,0\),var\(--glow-y,0\),0\)/, 'the glow moves by transform');
    assert.match(glow, /transition:opacity \.45s ease(;|$)/, 'only its opacity transitions, so it never sweeps in');
    assert.match(glow, /z-index:-1/, 'it sits behind the panel content');
    assert.match(css, /\.glass\.sheen\.is-lit:before\{opacity:1;will-change:transform\}/, 'only the lit panel gets its own layer');
    assert.match(css, /prefers-reduced-motion:reduce\)\{[^@]*\.glass\.sheen:before(,[^{]*)?\{display:none\}/, 'reduced motion turns it off');
  });
});

describe('color tokens', () => {
  it('keep body text readable on the page and on solid panels (WCAG AA)', () => {
    for (const background of [colors.ground, colors.panel]) {
      assert.ok(contrast(colors.ink, background) >= 7, `ink on ${background}`);
      assert.ok(contrast(colors.muted, background) >= 4.5, `muted on ${background}: ${contrast(colors.muted, background).toFixed(2)}`);
      assert.ok(contrast(colors.accent, background) >= 4.5, `accent on ${background}`);
    }
  });
});
