import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// A stand-in page: frame.js needs only the scroll position, the page height, events, and
// animation frames.
const listeners = {};
const frames = [];
globalThis.window = {
  scrollY: 120,
  innerHeight: 900,
  addEventListener: (type, listener) => {
    (listeners[type] ??= []).push(listener);
  },
  requestAnimationFrame: (callback) => frames.push(callback),
};
globalThis.document = { documentElement: { scrollHeight: 5000 } };

const { onScrollFrame, requestFrame } = await import('../../assets/js/frame.js');
const flush = (time) => {
  const queued = frames.splice(0);
  queued.forEach((callback) => callback(time));
  return queued.length;
};

describe('shared scroll frame', () => {
  it('runs every read before any write, in one animation frame', () => {
    const order = [];
    onScrollFrame({ read: () => order.push('a reads') && 'a', write: (view, value) => order.push(`a writes ${value}`) });
    onScrollFrame({ read: () => order.push('b reads') && 'b', write: () => order.push('b writes') });
    requestFrame();
    requestFrame();
    assert.equal(flush(16), 1, 'one animation frame for every request');
    assert.deepEqual(order, ['a reads', 'b reads', 'a writes a', 'b writes']);
  });

  it('hands every task the scroll position, and measures the page height only when it changes', () => {
    let seen;
    onScrollFrame({ write: (view) => (seen = { ...view }) });
    window.scrollY = 640;
    document.documentElement.scrollHeight = 6200;
    listeners.scroll.forEach((listener) => listener());
    flush(33);
    assert.equal(seen.scrollY, 640);
    assert.equal(seen.scrollHeight, 5000, 'not measured again on scroll');
    listeners.resize.forEach((listener) => listener());
    flush(50);
    assert.equal(seen.scrollHeight, 6200);
    assert.equal(seen.time, 50);
  });
});
