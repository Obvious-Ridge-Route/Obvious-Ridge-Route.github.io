// Ripples on the night sky. Clicking or tapping anywhere drops into a small water surface on
// the graphics card, and the sky behind the page bends through it: the stars, the Milky Way,
// and the Moon shift along each wave's slope, and the crests catch a little moonlight. The
// meteors, the haze, the mountain, and the page itself stay sharp. A trail behind a moving
// mouse is also built in but off, because it keeps the page drawing for as long as the mouse
// moves; ?sky-trail turns it on for a visit, to compare.
//
// The surface is the two-state wave from Hugo Elias's "2D Water", the model behind
// jquery.ripples, Evan Wallace's WebGL Water, and the three.js water example: each cell
// moves toward the sum of its four neighbours over two, less where it was a step ago, and
// keeps a little less than all of its height. The sky bends by the slope, never the height,
// so a ripple shows as thin travelling rings rather than a painted disc.
//
// Ripples are cheap to draw. While the water moves, sky.js paints the sky, stars, and Moon
// once into a picture, and each frame after that only steps the small surface and redraws
// that picture through it (LENS_FRAGMENT), a fraction of the cost of a scrolling frame.
//
// sky.js loads this only where ripples can run smoothly (ripplesAllowed in sky-math.js) and
// stops them for the visit if their frames start coming late (createLateFrameCheck).

export const RIPPLE = {
  // Square cells keep rings round. Larger screens get larger cells, not more of them.
  cellPx: 5,
  maxCells: 420,
  // A steady step rate keeps waves at one speed on every display, about 360 CSS pixels a
  // second, catching up at most four steps in a frame.
  stepsPerSecond: 120,
  maxStepsPerFrame: 4,
  // Each step keeps 97.5% of the height: a click's rings show for about a second and are
  // gone before quietMs. Once no drop has fallen for that long, the surface is cleared and
  // the sky stops redrawing.
  damping: 0.975,
  quietMs: 1600,
  // How far the sky shifts, in CSS pixels, for each unit of slope.
  shiftPx: 40,
  maxDropsPerStep: 4,
  maxQueued: 8,
  click: { radiusPx: 22, strength: 1.4 },
  move: { radiusPx: 16, minPx: 16, minMs: 40, strength: 0.6 },
};

export const RIPPLE_VERTEX = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// One step of the surface. The state texture holds the height now (r), a step ago (g), and
// the slope across (b) and up (a). Drops are cosine caps: x and y in cells, radius in
// cells, and strength (zero for an unused slot).
export const RIPPLE_FRAGMENT = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uState;
uniform vec2 uCells;
uniform float uDamping;
uniform vec4 uDrops[${RIPPLE.maxDropsPerStep}];
void main() {
  vec2 texel = 1.0 / uCells;
  vec4 state = texture2D(uState, vUv);
  float north = texture2D(uState, vUv + vec2(0.0, texel.y)).r;
  float south = texture2D(uState, vUv - vec2(0.0, texel.y)).r;
  float east = texture2D(uState, vUv + vec2(texel.x, 0.0)).r;
  float west = texture2D(uState, vUv - vec2(texel.x, 0.0)).r;
  float height = ((north + south + east + west) * 0.5 - state.g) * uDamping;
  vec2 cell = vUv * uCells;
  for (int i = 0; i < ${RIPPLE.maxDropsPerStep}; i++) {
    float d = length(cell - uDrops[i].xy) / max(uDrops[i].z, 1.0);
    if (d < 1.0) height += (0.5 + 0.5 * cos(d * 3.14159265)) * uDrops[i].w;
  }
  gl_FragColor = vec4(height, state.r, (east - west) * 0.5, (north - south) * 0.5);
}`;

// The sky picture seen through the water: shifted along the slope, with the slopes that face
// the light (and a little of every crest) catching moonlight. Where the water is calm, each
// pixel reads its own texel, so the sky looks exactly as it does without ripples.
export const LENS_FRAGMENT = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uWater;
uniform vec2 uShift;
uniform float uGlint;
void main() {
  vec2 slope = texture2D(uWater, vUv).ba;
  vec3 color = texture2D(uScene, vUv - slope * uShift).rgb;
  float glint = min(max(dot(slope, vec2(-0.6, 0.8)), 0.0) + 0.4 * length(slope), 0.25);
  gl_FragColor = vec4(color + vec3(0.5, 0.64, 0.95) * glint * uGlint, 1.0);
}`;

// The surface's cells for a canvas of this size in CSS pixels.
export function cellsFor(cssWidth, cssHeight) {
  const cellPx = Math.max(RIPPLE.cellPx, Math.max(cssWidth, cssHeight) / RIPPLE.maxCells);
  return {
    cellPx,
    cssHeight,
    width: Math.max(2, Math.ceil(cssWidth / cellPx)),
    height: Math.max(2, Math.ceil(cssHeight / cellPx)),
  };
}

// Which ripple a pointer event makes, if any. Clicks and taps work at the quality governor's
// top two levels. The mouse trail needs `trail`, a mouse or pen, and full quality.
export function rippleFor(event, { trail, finePointer, level }) {
  if (event.type === 'pointerdown') return event.isPrimary && event.button === 0 && level <= 1 ? 'click' : null;
  if (event.type === 'pointermove') return trail && event.pointerType !== 'touch' && finePointer && level === 0 ? 'move' : null;
  return null;
}

// A moving pointer drops into the water only after it has travelled far enough and enough
// time has passed, and a quicker move drops harder. Returns the strength, or 0 for no drop.
export function createMoveThrottle({ minPx, minMs, strength }) {
  let last = null;
  return (x, y, time) => {
    if (!last) {
      last = { x, y, time };
      return 0;
    }
    const distance = Math.hypot(x - last.x, y - last.y);
    const elapsed = time - last.time;
    if (distance < minPx || elapsed < minMs) return 0;
    last = { x, y, time };
    return strength * Math.min(1, 0.35 + distance / Math.max(elapsed, 1) / 2);
  };
}

// Ripples stay on only while their frames keep time. A frame is late when it takes over 1.6
// times the display's frame time, counted as at least 1/60 s, so a fast display that drops
// to 60 frames a second still passes. Once a quarter of the last 40 rippling frames are
// late, ripples stop for the visit.
export function createLateFrameCheck({ frames = 40, share = 0.25 } = {}) {
  const intervals = [];
  const late = [];
  let lateCount = 0;
  return (interval) => {
    if (!(interval > 0) || interval > 250) return true;
    intervals.push(interval);
    if (intervals.length > 120) intervals.shift();
    const display = Math.max(1000 / 60, Math.min(...intervals));
    const isLate = interval > display * 1.6;
    late.push(isLate);
    lateCount += isLate ? 1 : 0;
    if (late.length > frames) lateCount -= late.shift() ? 1 : 0;
    return !(late.length === frames && lateCount >= frames * share);
  };
}

// The surface: two half-float textures that take turns as the state and the next step.
// `program` is the compiled program for the shaders above; texture unit 3 belongs to it.
function createSurface(gl, program, triangle, bindAttribute) {
  const stepMs = 1000 / RIPPLE.stepsPerSecond;
  const textures = [gl.createTexture(), gl.createTexture()];
  const framebuffers = [gl.createFramebuffer(), gl.createFramebuffer()];
  const drops = new Float32Array(RIPPLE.maxDropsPerStep * 4);
  let field = null;
  let current = 0;
  let queue = [];
  let lastDropAt = -Infinity;
  let lastStepAt = 0;
  let carry = 0;
  let calm = true;

  function clear() {
    gl.clearColor(0, 0, 0, 0);
    for (const framebuffer of framebuffers) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    queue = [];
    lastStepAt = 0;
    carry = 0;
    calm = true;
  }

  return {
    get texture() {
      return textures[current];
    },

    // False when this graphics card can't draw into half-float textures.
    resize(cssWidth, cssHeight) {
      const next = cellsFor(cssWidth, cssHeight);
      const same = field && next.width === field.width && next.height === field.height;
      field = next;
      if (same) return true;
      gl.activeTexture(gl.TEXTURE3);
      for (let i = 0; i < 2; i += 1) {
        gl.bindTexture(gl.TEXTURE_2D, textures[i]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, field.width, field.height, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[i]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, textures[i], 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          return false;
        }
      }
      clear();
      return true;
    },

    // A drop at x, y in CSS pixels from the canvas's top left.
    drop(x, y, radiusPx, strength, now) {
      queue.push([x / field.cellPx, (field.cssHeight - y) / field.cellPx, radiusPx / field.cellPx, strength]);
      if (queue.length > RIPPLE.maxQueued) queue.shift();
      lastDropAt = now;
      calm = false;
    },

    // True while the water moves. Once it has been quiet for quietMs it is cleared, so the
    // next ripple starts from calm water.
    running(now) {
      if (calm) return false;
      if (now - lastDropAt <= RIPPLE.quietMs) return true;
      clear();
      return false;
    },

    // Advances the water to `now`. The caller binds the framebuffer and viewport it needs next.
    step(now) {
      carry = Math.min(carry + (lastStepAt ? now - lastStepAt : stepMs), stepMs * RIPPLE.maxStepsPerFrame);
      lastStepAt = now;
      let count = Math.floor(carry / stepMs);
      if (count === 0 && queue.length) count = 1;
      carry = Math.max(0, carry - count * stepMs);
      if (count === 0) return;
      gl.disable(gl.BLEND);
      gl.useProgram(program.program);
      bindAttribute(gl, program.attribute('aPos'), triangle, 2);
      gl.viewport(0, 0, field.width, field.height);
      gl.activeTexture(gl.TEXTURE3);
      gl.uniform1i(program.uniforms.uState, 3);
      gl.uniform2f(program.uniforms.uCells, field.width, field.height);
      gl.uniform1f(program.uniforms.uDamping, RIPPLE.damping);
      for (let i = 0; i < count; i += 1) {
        drops.fill(0);
        queue.splice(0, RIPPLE.maxDropsPerStep).forEach((drop, slot) => drops.set(drop, slot * 4));
        gl.uniform4fv(program.uniforms['uDrops[0]'], drops);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[1 - current]);
        gl.bindTexture(gl.TEXTURE_2D, textures[current]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        current = 1 - current;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },

    dispose() {
      textures.forEach((texture) => gl.deleteTexture(texture));
      framebuffers.forEach((framebuffer) => gl.deleteFramebuffer(framebuffer));
      calm = true;
    },
  };
}

// Starts the water under the sky canvas and listens for the pointer. The listeners are
// passive, so they never delay a click or a scroll, and they read only the pointer's
// position, clamped to the canvas. `programs` holds the compiled step and lens shaders.
// Returns null when this graphics card can't run it.
export function startRipples({ gl, canvas, programs, triangle, bindAttribute, level, redraw, trail = false }) {
  const surface = createSurface(gl, programs.step, triangle, bindAttribute);
  const { lens } = programs;
  const shift = new Float32Array(2);
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  const moved = createMoveThrottle(RIPPLE.move);
  const onTime = createLateFrameCheck();
  let box = null;
  let frameAt = 0;

  const onPointer = (event) => {
    const kind = rippleFor(event, { trail, finePointer: finePointer.matches, level: level() });
    if (!kind) return;
    const x = Math.min(Math.max(event.clientX - box.left, 0), box.width);
    const y = Math.min(Math.max(event.clientY - box.top, 0), box.height);
    const strength = kind === 'click' ? RIPPLE.click.strength : moved(x, y, event.timeStamp);
    if (!strength) return;
    surface.drop(x, y, RIPPLE[kind].radiusPx, strength, performance.now());
    redraw();
  };

  const water = {
    // Fits the water to the canvas; false when it can't be drawn at this size.
    resize() {
      box = canvas.getBoundingClientRect();
      shift.set([RIPPLE.shiftPx / Math.max(box.width, 1), RIPPLE.shiftPx / Math.max(box.height, 1)]);
      return surface.resize(box.width, box.height);
    },
    running: (now) => surface.running(now),
    // Steps the water to `now` and draws `scene`, the sky picture, through it onto the
    // canvas. `glint` scales the moonlight on the crests.
    bend(now, scene, glint, width, height) {
      surface.step(now);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.BLEND);
      gl.useProgram(lens.program);
      bindAttribute(gl, lens.attribute('aPos'), triangle, 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, surface.texture);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, scene);
      gl.uniform1i(lens.uniforms.uWater, 3);
      gl.uniform1i(lens.uniforms.uScene, 4);
      gl.uniform2fv(lens.uniforms.uShift, shift);
      gl.uniform1f(lens.uniforms.uGlint, glint);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, null);
    },
    // Called on each frame while the water moves; false once ripples should stop.
    keepsTime(now) {
      const ok = !frameAt || onTime(now - frameAt);
      frameAt = now;
      return ok;
    },
    rest() {
      frameAt = 0;
    },
    stop() {
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('pointerdown', onPointer);
      surface.dispose();
    },
  };

  if (!water.resize()) {
    surface.dispose();
    return null;
  }
  window.addEventListener('pointermove', onPointer, { passive: true });
  window.addEventListener('pointerdown', onPointer, { passive: true });
  return water;
}
