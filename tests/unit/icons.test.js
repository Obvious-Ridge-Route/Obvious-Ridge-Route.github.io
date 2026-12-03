import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exists, read } from '../helpers.js';

// The bounds of every point in the mark's paths, control points included. The paths use
// absolute commands only (M, L, H, V, C, Z).
function markBounds(svg) {
  const xs = [];
  const ys = [];
  for (const [, d] of svg.matchAll(/<path d="([^"]+)"[^>]*fill="white"/g)) {
    assert.doesNotMatch(d, /[mlhvcsqtaz]/, 'relative path commands would break the bounds');
    let command = '';
    const tokens = d.match(/[MLHVCZ]|-?\d*\.?\d+/g);
    for (let i = 0; i < tokens.length; ) {
      if (/[MLHVCZ]/.test(tokens[i])) command = tokens[i++];
      else if (command === 'H') xs.push(Number(tokens[i++]));
      else if (command === 'V') ys.push(Number(tokens[i++]));
      else {
        xs.push(Number(tokens[i++]));
        ys.push(Number(tokens[i++]));
      }
    }
  }
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

describe('tab icon', () => {
  const svg = read('assets/favicon.svg');
  const [x, y, w, h] = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);

  it('is a square tile covered edge to edge', () => {
    assert.equal(w, h, 'the icon should be square');
    const tile = svg.match(/<rect ([^>]+)\/>/)[1];
    const attr = (name) => Number(tile.match(new RegExp(`\\b${name}="([^"]+)"`))[1]);
    assert.deepEqual([attr('x'), attr('y'), attr('width'), attr('height')], [x, y, w, h]);
  });

  it('draws the logo mark large enough to read in a tab', () => {
    const mark = markBounds(svg);
    assert.ok((mark.maxY - mark.minY) / h >= 0.75, 'the mark should fill at least three quarters of the height');
    const middle = (a, b) => (a + b) / 2;
    assert.ok(Math.abs(middle(mark.minX, mark.maxX) - (x + w / 2)) < 0.05 * w, 'center the mark across');
    assert.ok(Math.abs(middle(mark.minY, mark.maxY) - (y + h / 2)) < 0.05 * h, 'center the mark down');
  });

  it('ships the rendered fallbacks', () => {
    assert.ok(exists('favicon.ico'), 'run python3 scripts/make_icons.py');
    assert.ok(exists('assets/apple-touch-icon.png'));
  });
});
