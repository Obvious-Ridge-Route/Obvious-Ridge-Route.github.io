import { initContactForm } from './contact.js';
import { onScrollFrame, requestFrame } from './frame.js';
import { initGlassGlow } from './glow.js';
import { activeStepCount, isStacked, scrollProgress, stackedActiveCount } from './steps.js';
import { initPageTransitions } from './transitions.js';

const root = document.documentElement;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const desktop = window.matchMedia('(min-width: 768px)');

function initHeader() {
  const header = document.querySelector('[data-header]');
  if (!header) return;
  onScrollFrame({ write: (view) => header.classList.toggle('is-scrolled', view.scrollY > 8) });
}

function initMenu() {
  const toggle = document.querySelector('[data-menu-toggle]');
  const menu = document.querySelector('[data-menu]');
  if (!toggle || !menu) return;

  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
  const setOpen = (open, { returnFocus = false } = {}) => {
    toggle.setAttribute('aria-expanded', String(open));
    menu.hidden = !open;
    if (!open && returnFocus) toggle.focus();
  };

  toggle.addEventListener('click', () => setOpen(!isOpen()));
  menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) setOpen(false, { returnFocus: true });
  });
  document.addEventListener('click', (event) => {
    if (isOpen() && !menu.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
  });
  desktop.addEventListener('change', (event) => {
    if (event.matches) setOpen(false);
  });
}

function inViewport(element) {
  const rect = element.getBoundingClientRect();
  return rect.top < window.innerHeight && rect.bottom > 0;
}

function initReveal() {
  const items = [...document.querySelectorAll('[data-reveal]')];
  if (!items.length || reduceMotion.matches || !('IntersectionObserver' in window)) return;

  // Anything already on screen stays put; only content below the fold animates in.
  items.filter(inViewport).forEach((item) => item.classList.add('is-visible'));
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
  );
  items.filter((item) => !item.classList.contains('is-visible')).forEach((item) => observer.observe(item));
  root.classList.add('reveal-ready');
}

function initSheenOnce() {
  const panels = document.querySelectorAll('[data-sheen-once]');
  if (!panels.length || reduceMotion.matches || !('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-sheening');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.35 },
  );
  panels.forEach((panel) => observer.observe(panel));
}

// The four Agentic AI steps light up in order as the band scrolls through the viewport.
function initSteps() {
  const list = document.querySelector('[data-steps]');
  if (!list) return;
  const steps = [...list.querySelectorAll('[data-step]')];
  const rail = document.querySelector('[data-steps-progress]');
  const band = list.closest('.agentic') ?? list;

  if (reduceMotion.matches) {
    steps.forEach((step) => step.classList.add('is-active'));
    rail?.style.setProperty('--progress', '1');
    return;
  }

  // Where scroll-driven animations work, CSS fills the rail on wide screens (main.css).
  const cssRail = window.CSS?.supports?.('(animation-timeline: view()) and (animation-range: entry)') ?? false;
  let near = true;
  let lit = -1;
  let filled = '';
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      near = entry.isIntersecting;
    }, { rootMargin: '50% 0px' }).observe(band);
  }

  list.setAttribute('data-steps-ready', '');
  onScrollFrame({
    read: () => (near ? { tops: steps.map((step) => step.getBoundingClientRect().top), band: band.getBoundingClientRect() } : null),
    write: (view, measured) => {
      if (!measured) return;
      const stacked = isStacked(measured.tops);
      let count;
      let progress;
      if (stacked) {
        count = stackedActiveCount(measured.tops, view.viewportHeight);
        progress = count / steps.length;
      } else {
        progress = scrollProgress(measured.band.top, measured.band.height, view.viewportHeight);
        count = activeStepCount(progress, steps.length);
      }
      if (count !== lit) {
        steps.forEach((step, index) => step.classList.toggle('is-active', index < count));
        lit = count;
      }
      if (rail && !(cssRail && !stacked)) {
        const value = progress.toFixed(3);
        if (value !== filled) rail.style.setProperty('--progress', value);
        filled = value;
      }
    },
  });
}

// The example agent run plays once, when half of it is in view, and again on request
// (main.css). Without the script, or with reduced motion, every line simply shows.
function initRuns() {
  const runs = document.querySelectorAll('[data-run]');
  if (!runs.length || reduceMotion.matches || !('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-running');
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.5 },
  );
  for (const run of runs) {
    run.setAttribute('data-run-ready', '');
    observer.observe(run);
    const again = run.querySelector('[data-run-again]');
    if (!again || !run.getAnimations) continue;
    again.hidden = false;
    again.addEventListener('click', () => {
      run.classList.add('is-running');
      for (const animation of run.getAnimations({ subtree: true })) {
        animation.cancel();
        animation.play();
      }
    });
  }
}

function initParallax() {
  const layer = document.querySelector('[data-parallax]');
  if (!layer || reduceMotion.matches) return;
  const sky = document.querySelector('[data-sky-stage]');
  let shown = null;
  onScrollFrame({
    write: (view) => {
      // The hero photo is hidden while the live sky shows, so it needs no updates then.
      if (sky && !root.classList.contains('no-sky')) return;
      const shift = desktop.matches ? Math.min(view.scrollY, 900) * 0.06 : 0;
      if (shift === shown) return;
      shown = shift;
      layer.style.transform = shift ? `translate3d(0, ${shift.toFixed(1)}px, 0)` : '';
    },
  });
}

// Arriving from another page of the site, as the pages cross-fade.
function arrivedFromSite() {
  try {
    return document.referrer !== '' && new URL(document.referrer).origin === window.location.origin;
  } catch {
    return false;
  }
}

// The live night sky loads after the page has, so it never delays the first view. Moving
// between pages, it fades back in quickly instead of slowly (main.css).
function initSky() {
  if (!document.querySelector('[data-sky-stage]')) return;
  if (arrivedFromSite()) root.classList.add('sky-quick');
  const start = () =>
    import('./sky.js')
      .then((sky) => sky.startSky())
      .catch(() => root.classList.add('no-sky'));
  const whenIdle = () => ('requestIdleCallback' in window ? window.requestIdleCallback(start, { timeout: 1200 }) : setTimeout(start, 150));
  if (document.readyState === 'complete') whenIdle();
  else window.addEventListener('load', whenIdle, { once: true });
}

function init() {
  initPageTransitions();
  initHeader();
  initMenu();
  initReveal();
  initSheenOnce();
  initGlassGlow({ onScrollFrame, requestFrame });
  initSteps();
  initRuns();
  initParallax();
  initContactForm();
  initSky();
  if (new URLSearchParams(window.location.search).has('sky-debug')) {
    import('./sky-debug.js').then((debug) => debug.startDebug()).catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
