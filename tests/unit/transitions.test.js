import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { initPageTransitions } from '../../assets/js/transitions.js';

const USER_AGENTS = {
  cursor: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Cursor/3.31.15 Chrome/150.0.7871.250 Electron/43.8.9 Safari/537.36',
  chrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
};

function stubWindow(userAgent) {
  const listeners = {};
  return {
    navigator: { userAgent },
    addEventListener: (type, listener) => (listeners[type] = listener),
    leave: (event) => listeners.pageswap?.(event),
    listening: () => 'pageswap' in listeners,
  };
}

const viewTransition = () => {
  const transition = { skipped: false, skipTransition: () => (transition.skipped = true) };
  return transition;
};

describe('page transitions', () => {
  it('skips them in Electron browsers such as Cursor, where the new page stayed unpainted', () => {
    const win = stubWindow(USER_AGENTS.cursor);
    initPageTransitions(win);
    const transition = viewTransition();
    win.leave({ viewTransition: transition });
    assert.equal(transition.skipped, true);
    assert.doesNotThrow(() => win.leave({ viewTransition: null }), 'a page change without a transition');
  });

  it('keeps them in Chrome, Edge, and Safari', () => {
    for (const name of ['chrome', 'edge', 'safari']) {
      const win = stubWindow(USER_AGENTS[name]);
      initPageTransitions(win);
      assert.equal(win.listening(), false, `${name} keeps its page transitions`);
    }
  });
});
