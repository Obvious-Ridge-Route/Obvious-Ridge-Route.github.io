// ?sky-debug on any page: a small meter for checking smoothness in a real browser, with its
// extensions and other tabs. While scrolling it shows the frame rate, frames that ran late,
// the worst gap between frames, long animation frames with the script that caused the
// longest one, and how the sky is drawing. Loaded only when the parameter is present.

export function startDebug() {
  const root = document.documentElement;
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText =
    'position:fixed;right:12px;bottom:12px;z-index:9999;padding:8px 10px;border-radius:8px;background:rgba(0,0,0,.8);color:#d8ecff;font:12px/1.45 ui-monospace,Menlo,monospace;white-space:pre;pointer-events:none';
  document.body.append(box);

  const frames = [];
  let late = 0;
  let worst = 0;
  let total = 0;
  let longFrames = 0;
  let longest = 0;
  let culprit = '';
  let last = 0;
  let shown = 0;
  let display = 1000 / 60;

  if ('PerformanceObserver' in window && PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longFrames += 1;
        if (entry.duration > longest) {
          longest = entry.duration;
          const script = [...(entry.scripts ?? [])].sort((a, b) => b.duration - a.duration)[0];
          culprit = script ? `${script.sourceFunctionName || script.invoker || 'script'} (${(script.sourceURL || 'inline').split('/').pop()})` : 'rendering';
        }
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  }

  const tick = (now) => {
    const gap = now - last;
    last = now;
    if (gap > 0 && gap < 250) {
      frames.push(now);
      total += 1;
      display = Math.min(display, Math.max(gap, 4));
      if (gap > display * 1.6) late += 1;
      worst = Math.max(worst, gap);
    }
    while (frames.length && now - frames[0] > 1000) frames.shift();
    if (now - shown > 250) {
      shown = now;
      const canvas = document.querySelector('[data-sky]');
      const ratio = canvas && canvas.clientWidth ? (canvas.width / canvas.clientWidth).toFixed(2) : '-';
      const sky = root.classList.contains('no-sky') ? 'photo (no WebGL)' : root.dataset.sky || 'loading';
      const drawn = document.querySelector('[data-sky-stage]')?.classList.contains('is-drawn') ? 'canvas' : 'images';
      box.textContent = [
        `frames  ${frames.length} a second`,
        `late    ${late} of ${total}`,
        `worst   ${worst.toFixed(1)} ms`,
        `long    ${longFrames}${longFrames ? `, longest ${Math.round(longest)} ms: ${culprit}` : ''}`,
        `sky     ${sky}, quality ${root.dataset.skyQuality ?? '-'}, ${ratio}x, mountain in ${drawn}`,
      ].join('\n');
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
