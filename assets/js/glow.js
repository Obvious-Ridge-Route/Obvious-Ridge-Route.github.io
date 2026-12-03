// Moonlight on glass: on screens with a fine pointer, a soft glow follows the pointer across
// the glass panel under it (main.css). It moves only between scrolls. A scroll turns it off
// with one class change, and pointer moves wait until scrolling settles, so nothing writes
// styles on every scroll frame.

const SETTLE_MS = 200;

// The glow's offset inside a panel, in whole pixels so sub-pixel moves change nothing.
export function glowOffset(rect, clientX, clientY) {
  return { x: Math.round(clientX - rect.left), y: Math.round(clientY - rect.top) };
}

export function initGlassGlow({ onScrollFrame, requestFrame }) {
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  if (!finePointer.matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  let lit = null;
  let pending = null;
  let shown = '';
  let lastScrollY = window.scrollY;
  let scrolledAt = -Infinity;

  const light = (panel) => {
    if (panel === lit) return;
    lit?.classList.remove('is-lit');
    lit = panel;
    shown = '';
  };

  document.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType === 'touch' || event.timeStamp - scrolledAt < SETTLE_MS) return;
      pending = { x: event.clientX, y: event.clientY, target: event.target };
      requestFrame();
    },
    { passive: true },
  );
  document.documentElement.addEventListener('pointerleave', () => {
    pending = null;
    light(null);
  });

  onScrollFrame({
    read: (view) => {
      if (view.scrollY !== lastScrollY) {
        lastScrollY = view.scrollY;
        scrolledAt = view.time;
        pending = null;
        return { scrolled: true };
      }
      if (!pending) return null;
      const panel = pending.target.closest?.('.glass.sheen') ?? null;
      const found = { panel, offset: panel ? glowOffset(panel.getBoundingClientRect(), pending.x, pending.y) : null };
      pending = null;
      return found;
    },
    write: (view, found) => {
      if (!found) return;
      if (found.scrolled) {
        light(null);
        return;
      }
      light(found.panel);
      if (!found.panel) return;
      const value = `${found.offset.x},${found.offset.y}`;
      if (value === shown) return;
      shown = value;
      found.panel.style.setProperty('--glow-x', `${found.offset.x}px`);
      found.panel.style.setProperty('--glow-y', `${found.offset.y}px`);
      found.panel.classList.add('is-lit');
    },
  });
}
