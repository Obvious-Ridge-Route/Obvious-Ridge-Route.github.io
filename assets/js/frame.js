// One requestAnimationFrame for all scroll-linked work. Every task reads the page before any
// task writes, so no task forces layout for another, and the page height is measured only
// when it changes instead of on every frame.

const tasks = [];
const reads = [];
const view = { scrollY: 0, viewportHeight: 0, scrollHeight: 0, time: 0 };
let queued = false;

function measure() {
  view.scrollHeight = document.documentElement.scrollHeight;
}

function run(time) {
  queued = false;
  view.scrollY = window.scrollY;
  view.viewportHeight = window.innerHeight;
  view.time = time;
  for (let i = 0; i < tasks.length; i += 1) reads[i] = tasks[i].read ? tasks[i].read(view) : undefined;
  for (let i = 0; i < tasks.length; i += 1) tasks[i].write?.(view, reads[i]);
}

export function requestFrame() {
  if (queued) return;
  queued = true;
  window.requestAnimationFrame(run);
}

function remeasure() {
  measure();
  requestFrame();
}

// `task` has an optional read(view) and a write(view, whatever read returned). Both run on
// every frame in which the page scrolled, resized, or someone called requestFrame().
export function onScrollFrame(task) {
  if (!tasks.length) {
    measure();
    window.addEventListener('scroll', requestFrame, { passive: true });
    window.addEventListener('resize', remeasure);
    if ('ResizeObserver' in window) new ResizeObserver(remeasure).observe(document.documentElement);
  }
  tasks.push(task);
  requestFrame();
}
