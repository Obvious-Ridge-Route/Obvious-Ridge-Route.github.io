// Page changes animate with CSS view-transitions (main.css). Electron's built-in browsers,
// such as Cursor's, leave the new page unpainted after a cross-document view-transition: in
// Cursor 3.31 (Electron 43, Chrome 150), a click between pages froze for 12 to 49 seconds,
// while the same click without one painted the new page in 124 ms. There, pages change
// without one. (Avoid the bare class-like word for it here: Tailwind scans this file.)
export function initPageTransitions(win = window) {
  if (!/\bElectron\//.test(win.navigator.userAgent)) return;
  win.addEventListener('pageswap', (event) => event.viewTransition?.skipTransition());
}
