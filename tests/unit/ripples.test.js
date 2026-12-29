import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';
import { LENS_FRAGMENT, RIPPLE, RIPPLE_FRAGMENT, cellsFor, createLateFrameCheck, createMoveThrottle, rippleFor } from '../../assets/js/ripples.js';
import { ripplesAllowed } from '../../assets/js/sky-math.js';
import { read } from '../helpers.js';

// The step shader in RIPPLE_FRAGMENT, cell for cell on the CPU, to check RIPPLE's constants.
function waterOf(width, height) {
  return { width, height, now: new Float32Array(width * height), before: new Float32Array(width * height) };
}

function step(water, drops = []) {
  const { width, height, now, before } = water;
  const at = (x, y) => now[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
  const next = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let h = ((at(x, y + 1) + at(x, y - 1) + at(x + 1, y) + at(x - 1, y)) * 0.5 - before[y * width + x]) * RIPPLE.damping;
      for (const [dx, dy, radius, strength] of drops) {
        const d = Math.hypot(x + 0.5 - dx, y + 0.5 - dy) / Math.max(radius, 1);
        if (d < 1) h += (0.5 + 0.5 * Math.cos(d * Math.PI)) * strength;
      }
      next[y * width + x] = h;
    }
  }
  water.before = now;
  water.now = next;
}

const energy = (water) => water.now.reduce((total, h) => total + h * h, 0);
const highest = (water) => water.now.reduce((top, h) => Math.max(top, Math.abs(h)), 0);

describe('when ripples run', () => {
  const allowed = { webgl2: true, floatTargets: true, reduceMotion: false, saveData: false };

  it('needs WebGL 2 with half-float targets, and stays off for less motion or less data', () => {
    assert.equal(ripplesAllowed(allowed), true);
    for (const off of [{ webgl2: false }, { floatTargets: false }, { reduceMotion: true }, { saveData: true }]) {
      assert.equal(ripplesAllowed({ ...allowed, ...off }), false, JSON.stringify(off));
    }
  });

  it('ripples on a click or tap at the quality governor\'s top two levels', () => {
    const down = (extra = {}) => ({ type: 'pointerdown', isPrimary: true, button: 0, pointerType: 'mouse', ...extra });
    assert.equal(rippleFor(down(), { finePointer: true, level: 0 }), 'click');
    assert.equal(rippleFor(down({ pointerType: 'touch' }), { finePointer: false, level: 1 }), 'click');
    assert.equal(rippleFor(down(), { finePointer: true, level: 2 }), null, 'not once the governor steps down twice');
    assert.equal(rippleFor(down({ button: 2 }), { finePointer: true, level: 0 }), null, 'not on a right click');
    assert.equal(rippleFor(down({ isPrimary: false }), { finePointer: false, level: 0 }), null, 'not for a second finger');
  });

  it('leaves the mouse trail off unless ?sky-trail asks for it', () => {
    const move = (extra = {}) => ({ type: 'pointermove', isPrimary: true, button: -1, pointerType: 'mouse', ...extra });
    assert.equal(rippleFor(move(), { finePointer: true, level: 0 }), null);
    assert.equal(rippleFor(move(), { trail: true, finePointer: true, level: 0 }), 'move');
    assert.equal(rippleFor(move({ pointerType: 'touch' }), { trail: true, finePointer: true, level: 0 }), null, 'a finger scrolling is not a trail');
    assert.equal(rippleFor(move(), { trail: true, finePointer: false, level: 0 }), null);
    assert.equal(rippleFor(move(), { trail: true, finePointer: true, level: 1 }), null, 'only at full quality');
    assert.match(read('assets/js/sky.js'), /trail: params\.has\('sky-trail'\)/);
  });

  it('loads only after the sky starts, never in the first download', () => {
    const sky = read('assets/js/sky.js');
    assert.match(sky, /import\('\.\/ripples\.js'\)/);
    assert.doesNotMatch(sky, /^import .*ripples/m);
    assert.doesNotMatch(read('assets/js/site.js'), /ripples/);
    assert.ok(gzipSync(read('assets/js/ripples.js'), { level: 9 }).length <= 6 * 1024, 'ripples.js stays under 6 KB compressed');
  });
});

describe('the water surface', () => {
  it('uses square cells, a little larger on big screens rather than more of them', () => {
    for (const [width, height] of [[1512, 945], [390, 844], [5120, 2880], [1, 1]]) {
      const cells = cellsFor(width, height);
      assert.ok(cells.cellPx >= RIPPLE.cellPx);
      assert.ok(Math.max(cells.width, cells.height) <= RIPPLE.maxCells, `${width}x${height}`);
      assert.ok(cells.width * cells.cellPx >= width && cells.height * cells.cellPx >= height, 'covers the canvas');
    }
    assert.deepEqual(cellsFor(1512, 945), { cellPx: 5, cssHeight: 945, width: 303, height: 189 });
  });

  it('drops up to RIPPLE.maxDropsPerStep at a time, as the shader expects', () => {
    assert.match(RIPPLE_FRAGMENT, new RegExp(`uniform vec4 uDrops\\[${RIPPLE.maxDropsPerStep}\\]`));
    assert.ok(RIPPLE.maxQueued >= RIPPLE.maxDropsPerStep);
  });

  it('spreads a click into a ring that is gone before the surface clears', () => {
    const water = waterOf(121, 121);
    const radius = RIPPLE.click.radiusPx / RIPPLE.cellPx;
    step(water, [[60.5, 60.5, radius, RIPPLE.click.strength]]);
    let peak = energy(water);
    let top = 0;
    const steps = Math.round((RIPPLE.quietMs / 1000) * RIPPLE.stepsPerSecond);
    for (let i = 1; i < steps; i += 1) {
      step(water);
      peak = Math.max(peak, energy(water));
      top = Math.max(top, highest(water));
      if (i === 24) {
        const row = Array.from(water.now.subarray(60 * 121, 61 * 121), Math.abs);
        const crest = row.indexOf(Math.max(...row.slice(60)), 60) - 60;
        assert.ok(crest > radius * 2, `after a fifth of a second the crest has moved out (${crest} cells)`);
      }
    }
    assert.ok(top < 3, `the water stays calm enough to read through (${top.toFixed(2)})`);
    assert.ok(energy(water) < peak * 0.01, `under 1% of its energy is left when the surface clears (${((energy(water) / peak) * 100).toFixed(2)}%)`);
  });

  it('keeps rings symmetric, so they look round', () => {
    const water = waterOf(81, 81);
    step(water, [[40.5, 40.5, 4, 1]]);
    for (let i = 0; i < 20; i += 1) step(water);
    for (let k = 1; k < 30; k += 1) {
      assert.ok(Math.abs(water.now[40 * 81 + 40 + k] - water.now[(40 + k) * 81 + 40]) < 1e-4, `across and up match at ${k} cells`);
    }
  });

  it('shows the sky unchanged where the water is calm', () => {
    assert.match(LENS_FRAGMENT, /texture2D\(uScene, vUv - slope \* uShift\)/);
    assert.match(LENS_FRAGMENT, /precision highp float/, 'full precision, so a calm pixel reads its own texel');
  });
});

describe('the mouse trail throttle', () => {
  it('drops only after the pointer travels far enough and enough time passes', () => {
    const drop = createMoveThrottle(RIPPLE.move);
    assert.equal(drop(0, 0, 0), 0, 'the first position only sets the start');
    assert.equal(drop(RIPPLE.move.minPx / 2, 0, 200), 0, 'too short a move');
    const first = drop(RIPPLE.move.minPx * 2, 0, 200);
    assert.ok(first > 0);
    assert.equal(drop(RIPPLE.move.minPx * 6, 0, 200 + RIPPLE.move.minMs / 2), 0, 'too soon after the last drop');
  });

  it('drops harder for a quicker move, up to RIPPLE.move.strength', () => {
    const slow = createMoveThrottle(RIPPLE.move);
    slow(0, 0, 0);
    const fast = createMoveThrottle(RIPPLE.move);
    fast(0, 0, 0);
    const gentle = slow(20, 0, 400);
    const quick = fast(400, 0, 50);
    assert.ok(quick > gentle);
    assert.equal(quick, RIPPLE.move.strength);
  });
});

describe('the late-frame check', () => {
  it('stays on while frames keep time at 60 or 120 frames a second', () => {
    for (const interval of [16.7, 8.3]) {
      const onTime = createLateFrameCheck();
      for (let i = 0; i < 200; i += 1) assert.ok(onTime(interval), `${interval} ms frames`);
    }
  });

  it('lets a 120 Hz display draw ripples at 60 frames a second', () => {
    const onTime = createLateFrameCheck();
    for (let i = 0; i < 100; i += 1) onTime(8.3);
    for (let i = 0; i < 200; i += 1) assert.ok(onTime(16.7));
  });

  it('stops ripples once a quarter of the last 40 frames come late', () => {
    const onTime = createLateFrameCheck();
    for (let i = 0; i < 40; i += 1) onTime(16.7);
    let on = true;
    let frames = 0;
    while (on && frames < 40) {
      on = onTime(frames % 3 === 0 ? 40 : 16.7);
      frames += 1;
    }
    assert.equal(on, false);
  });

  it('ignores pauses such as a hidden tab', () => {
    const onTime = createLateFrameCheck();
    for (let i = 0; i < 40; i += 1) onTime(16.7);
    for (let i = 0; i < 40; i += 1) assert.ok(onTime(1000));
  });
});
