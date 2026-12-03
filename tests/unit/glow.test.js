import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// A stand-in page with one glass panel and a fine pointer.
const listeners = {};
const writes = [];
const panel = {
  classList: { add: (name) => writes.push(`add ${name}`), remove: (name) => writes.push(`remove ${name}`) },
  style: { setProperty: (name, value) => writes.push(`${name} ${value}`) },
  getBoundingClientRect: () => ({ left: 100, top: 300 }),
};
const overPanel = { closest: (selector) => (selector === '.glass.sheen' ? panel : null) };
const overPage = { closest: () => null };
globalThis.window = { scrollY: 0, matchMedia: (query) => ({ matches: query.includes('pointer: fine') }) };
globalThis.document = {
  addEventListener: (type, listener) => (listeners[type] = listener),
  documentElement: { addEventListener: (type, listener) => (listeners[`page ${type}`] = listener) },
};

const { glowOffset, initGlassGlow } = await import('../../assets/js/glow.js');
let task;
let requested = 0;
initGlassGlow({ onScrollFrame: (registered) => (task = registered), requestFrame: () => (requested += 1) });
const frame = (scrollY, time) => task.write({ scrollY, time }, task.read({ scrollY, time }));
const move = (target, timeStamp, x = 160.4, y = 350.6) => listeners.pointermove({ pointerType: 'mouse', clientX: x, clientY: y, target, timeStamp });

describe('moonlight on glass', () => {
  it('places the glow in whole pixels inside the panel', () => {
    assert.deepEqual(glowOffset({ left: 100, top: 300 }, 160.4, 350.6), { x: 60, y: 51 });
  });

  it('lights the panel under the pointer, once per frame', () => {
    move(overPanel, 1000);
    move(overPanel, 1004);
    assert.equal(requested, 2, 'every move asks for a frame; frame.js runs one');
    frame(0, 1016);
    assert.deepEqual(writes.splice(0), ['--glow-x 60px', '--glow-y 51px', 'add is-lit']);
    move(overPanel, 1020, 160.2, 350.9);
    frame(0, 1033);
    assert.deepEqual(writes.splice(0), [], 'a sub-pixel move changes nothing');
  });

  it('turns off with one change when the page scrolls, then writes nothing while it scrolls', () => {
    for (const [scrollY, time] of [[40, 1050], [80, 1066], [120, 1083], [160, 1100]]) frame(scrollY, time);
    assert.deepEqual(writes.splice(0), ['remove is-lit']);
  });

  it('waits for scrolling to settle before lighting again', () => {
    const before = requested;
    move(overPanel, 1150);
    assert.equal(requested, before, 'a move right after a scroll is ignored');
    move(overPanel, 1400);
    frame(160, 1416);
    assert.deepEqual(writes.splice(0), ['--glow-x 60px', '--glow-y 51px', 'add is-lit']);
  });

  it('fades out off the panel and when the pointer leaves the page', () => {
    move(overPage, 1500);
    frame(160, 1516);
    assert.deepEqual(writes.splice(0), ['remove is-lit']);
    move(overPanel, 1600);
    frame(160, 1616);
    writes.splice(0);
    listeners['page pointerleave']();
    assert.deepEqual(writes.splice(0), ['remove is-lit']);
  });
});
