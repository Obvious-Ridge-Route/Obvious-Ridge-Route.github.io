// The live night sky behind the ridge: real stars, the Milky Way, planets, the Moon, meteors,
// and the Sun for the visitor's time zone, from full darkness at the top of the page to sunrise
// at the bottom, with the mountain and its glow drawn in the same canvas. Drawn with WebGL only
// when the page scrolls or resizes, and for the second a meteor takes to cross; it never writes
// page styles while scrolling. README "Night sky" explains the data; any failure puts the
// photo back.

import { onScrollFrame, requestFrame } from './frame.js';
import { DEG, horizontal, julianDate, localSiderealTime, moonIllumination, nightWindow, refraction, sunPosition } from './astro.js';
import { SHOWERS, alongPath, crossedMeteors, meteorPath, meteorSchedule, radiant, seedFor, solarLongitude } from './meteors.js';
import {
  apply,
  createEphemeris,
  createQualityGovernor,
  hueRotateMatrix,
  parseStars,
  project,
  resolvePlace,
  ripplesAllowed,
  saturateMatrix,
  scrollToTime,
  sepiaMatrix,
  skyMatrices,
  smoothstep,
  transpose,
  viewAzimuth,
  viewTangents,
} from './sky-math.js';

const root = document.documentElement;
const MOON_SCALE = 4; // drawn four times life size so it reads on screen; its position is exact
const MOON_RADIUS = 0.2725 * DEG; // mean angular radius, radians
const MOON_HALO = 21 * MOON_RADIUS; // the moonlit air around the Moon, sized apart from the disc
const MOON_SET = -(MOON_RADIUS * MOON_SCALE) / DEG - 0.2; // degrees: below this the whole drawn disc is under the horizon
const SUN_RADIUS = 0.2666 * DEG;
const SUN_SCALE = 3; // the Sun's bright core as it rises
const METEOR_COLOR = [1.0, 0.97, 0.9];
const FIREBALL_COLOR = [0.9, 1.0, 0.92]; // the brightest burn a little green
const PLANET_COLORS = {
  mercury: [0.95, 0.9, 0.84],
  venus: [1.0, 0.98, 0.92],
  mars: [1.0, 0.66, 0.46],
  jupiter: [1.0, 0.95, 0.86],
  saturn: [1.0, 0.9, 0.72],
};

const SKY_VERTEX = `
attribute vec2 aPos;
varying vec2 vNdc;
void main() {
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const SKY_FRAGMENT = `
precision highp float;
varying vec2 vNdc;
uniform vec2 uTan;
uniform mat3 uCamToJ2000;
uniform vec3 uZenith;
uniform vec3 uSun;
uniform float uSunAlt;
uniform vec3 uMoon;
uniform float uMoonSky;
uniform sampler2D uMilkyWayMap;
uniform float uMilkyWay;
uniform float uDither;
uniform vec4 uMoonDisc;

// Keep in step with skyTexCoord() in sky-math.js.
vec2 skyTexCoord(vec3 j) {
  float ra = degrees(atan(j.y, j.x));
  float dec = degrees(asin(clamp(j.z, -1.0, 1.0)));
  return vec2(fract(0.5 - ra / 360.0), (90.0 - dec) / 180.0);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec3 ray = normalize(vec3(vNdc * uTan, 1.0));
  float altDeg = degrees(asin(clamp(dot(ray, uZenith), -1.0, 1.0)));
  vec3 color = vec3(0.027, 0.031, 0.047);

  // Twilight gathers low on the Sun's side of the sky as the Sun nears the horizon.
  vec3 rayFlat = ray - dot(ray, uZenith) * uZenith;
  vec3 sunFlat = uSun - dot(uSun, uZenith) * uZenith;
  float toward = length(rayFlat) > 1e-4 && length(sunFlat) > 1e-4 ? dot(normalize(rayFlat), normalize(sunFlat)) * 0.5 + 0.5 : 0.5;
  float dusk = smoothstep(-18.0, -6.0, uSunAlt);
  float dawn = smoothstep(-9.0, 0.5, uSunAlt);
  float low = exp(-max(altDeg, 0.0) / mix(9.0, 24.0, dawn));
  color += vec3(0.05, 0.08, 0.17) * dusk * low * (0.3 + 0.7 * toward);
  color += vec3(0.78, 0.4, 0.2) * dawn * low * pow(toward, 3.0) * 0.55;

  // The Sun's glare, just below the horizon and as it rises.
  float sunAngle = acos(clamp(dot(ray, uSun), -1.0, 1.0));
  color += vec3(1.0, 0.72, 0.44) * smoothstep(-7.0, 1.0, uSunAlt) * (exp(-sunAngle * sunAngle / 0.006) * 0.8 + exp(-sunAngle / 0.4) * 0.16);

  // Moonlight lifts the sky a little, most near the Moon.
  float moonAngle = acos(clamp(dot(ray, uMoon), -1.0, 1.0));
  color += vec3(0.04, 0.055, 0.09) * uMoonSky * (0.35 + 0.65 * exp(-moonAngle / 0.6));

  // The Milky Way, fading into the thicker air near the horizon.
  // The Moon hides the Milky Way behind its disc; the air's own glow stays in front of it.
  if (uMilkyWay > 0.0) {
    vec3 glow = pow(texture2D(uMilkyWayMap, skyTexCoord(uCamToJ2000 * ray)).rgb, vec3(2.2));
    float open = uMoonDisc.z > 0.0 ? smoothstep(1.0 - uMoonDisc.w, 1.0, length(vNdc * uTan - uMoonDisc.xy) / uMoonDisc.z) : 1.0;
    color += glow * uMilkyWay * smoothstep(-1.0, 22.0, altDeg) * open;
  }

  // Never brighter than deep twilight, except right around the rising Sun, so text stays readable.
  float cap = 0.15 + 0.6 * dawn * exp(-sunAngle / 0.22);
  float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color *= min(1.0, cap / max(luminance, 1e-4));
  color += (hash(gl_FragCoord.xy) - 0.5) / 255.0 * uDither;
  gl_FragColor = vec4(color, 1.0);
}`;

// Scales a half-resolution sky pass up to the screen, dithering at full resolution. Used only
// on devices that can't keep up (createQualityGovernor in sky-math.js).
const UPSAMPLE_FRAGMENT = `
precision highp float;
varying vec2 vNdc;
uniform sampler2D uBackground;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec3 color = texture2D(uBackground, vNdc * 0.5 + 0.5).rgb;
  gl_FragColor = vec4(color + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;

// The mountain and the haze around the summit, cut out of the hero photo with premultiplied
// alpha. The mountain is lit with the CSS filter chain it used to carry (brightness, then
// sepia, saturate, and hue-rotate as matrices, clamped after each like CSS), sampled with
// Catmull-Rom when shown larger than its image so it stays as sharp as the browser's own
// scaling. The glow is screen-blended over the sky.
const LAYER_VERTEX = `
attribute vec2 aCorner;
uniform vec4 uRect;
varying vec2 vUv;
void main() {
  vUv = vec2(aCorner.x, 1.0 - aCorner.y);
  gl_Position = vec4(mix(uRect.xy, uRect.zw, aCorner), 0.0, 1.0);
}`;

const LAYER_FRAGMENT = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uImage;
uniform vec2 uSize;
uniform float uSharp;
uniform float uLit;
uniform float uBrightness;
uniform mat3 uSepia;
uniform mat3 uSaturate;
uniform mat3 uHue;
uniform float uOpacity;

vec4 catmullRom(vec2 uv) {
  vec2 position = uv * uSize;
  vec2 texel1 = floor(position - 0.5) + 0.5;
  vec2 f = position - texel1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (texel1 - 1.0) / uSize;
  vec2 t3 = (texel1 + 2.0) / uSize;
  vec2 t12 = (texel1 + w2 / w12) / uSize;
  vec4 c = texture2D(uImage, vec2(t0.x, t0.y)) * w0.x * w0.y
    + texture2D(uImage, vec2(t12.x, t0.y)) * w12.x * w0.y
    + texture2D(uImage, vec2(t3.x, t0.y)) * w3.x * w0.y
    + texture2D(uImage, vec2(t0.x, t12.y)) * w0.x * w12.y
    + texture2D(uImage, vec2(t12.x, t12.y)) * w12.x * w12.y
    + texture2D(uImage, vec2(t3.x, t12.y)) * w3.x * w12.y
    + texture2D(uImage, vec2(t0.x, t3.y)) * w0.x * w3.y
    + texture2D(uImage, vec2(t12.x, t3.y)) * w12.x * w3.y
    + texture2D(uImage, vec2(t3.x, t3.y)) * w3.x * w3.y;
  c = clamp(c, 0.0, 1.0);
  return vec4(min(c.rgb, vec3(c.a)), c.a);
}

void main() {
  vec4 texel = uSharp > 0.5 ? catmullRom(vUv) : texture2D(uImage, vUv);
  if (texel.a <= 0.0) discard;
  if (uLit < 0.5) {
    gl_FragColor = texel * uOpacity;
    return;
  }
  vec3 c = texel.rgb / texel.a;
  c = clamp(c * uBrightness, 0.0, 1.0);
  c = clamp(uSepia * c, 0.0, 1.0);
  c = clamp(uSaturate * c, 0.0, 1.0);
  c = clamp(uHue * c, 0.0, 1.0);
  gl_FragColor = vec4(c * texel.a, texel.a);
}`;

const STAR_VERTEX = `
attribute vec3 aDir;
attribute float aMag;
attribute vec3 aColor;
uniform mat3 uToCamera;
uniform vec3 uZenith;
uniform vec2 uTan;
uniform float uPixelRatio;
uniform float uLimit;
uniform float uScale;
uniform vec4 uMoonDisc;
varying vec3 vColor;
varying float vCore;
varying float vHalo;
varying float vSize;
varying float vSigma;
varying float vHaloSigma;

void hide() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = 0.0;
  vCore = 0.0;
  vHalo = 0.0;
  vSize = 1.0;
  vSigma = 1.0;
  vHaloSigma = 1.0;
  vColor = vec3(0.0);
}

void main() {
  vec3 c = uToCamera * aDir;
  float alt = asin(clamp(dot(c, uZenith), -1.0, 1.0));
  if (c.z <= 0.0 || alt < 0.0) { hide(); return; }
  // Behind the Moon, on its lit or dark side, as with the real Moon. uMoonDisc holds its center
  // and drawn radius on the camera plane and its soft edge as a share of the radius; the radius
  // is zero when the Moon is not drawn. The fragment shader clips the glow of stars near it.
  if (uMoonDisc.z > 0.0 && length(c.xy / c.z - uMoonDisc.xy) < uMoonDisc.z * (1.0 - uMoonDisc.w)) { hide(); return; }
  // More air to look through near the horizon dims and warms starlight.
  float airmass = 1.0 / (sin(alt) + 0.025);
  float mag = aMag + 0.22 * (airmass - 1.0);
  float flux = pow(10.0, -0.4 * (mag - uLimit));
  if (flux < 0.04) { hide(); return; }
  // Brightness on a log scale, as eyes and cameras see it: about 1 at the faintest
  // visible star and about 14 for Venus. Sizes are in device pixels.
  float b = log2(1.0 + flux);
  vCore = clamp(0.07 + 0.16 * b, 0.0, 1.0) * uScale * smoothstep(0.04, 0.6, flux);
  vSigma = (0.44 + 0.08 * b) * uPixelRatio;
  vHalo = clamp((b - 4.0) * 0.045, 0.0, 0.4) * uScale;
  vHaloSigma = (1.6 + 0.45 * b) * uPixelRatio;
  gl_PointSize = clamp(max(vSigma * 6.0, vHalo > 0.0 ? vHaloSigma * 5.0 : 0.0), 2.0, 64.0);
  vSize = gl_PointSize;
  vColor = mix(aColor, aColor * vec3(1.0, 0.8, 0.64), clamp((airmass - 2.0) / 12.0, 0.0, 0.7));
  gl_Position = vec4(c.x / c.z / uTan.x, c.y / c.z / uTan.y, 0.0, 1.0);
}`;

// Soft round points measured in screen pixels, so even the faintest star lights its center
// pixel, and falling to exactly zero at their edge, so nothing ever shows a square. Any glow
// that would land on the Moon is clipped with the Moon's own soft edge, so the Moon stays in
// front of every star and planet.
const STAR_FRAGMENT = `
precision highp float;
uniform vec2 uTan;
uniform vec2 uViewport;
uniform vec4 uMoonDisc;
varying vec3 vColor;
varying float vCore;
varying float vHalo;
varying float vSize;
varying float vSigma;
varying float vHaloSigma;
void main() {
  vec2 d = (gl_PointCoord - 0.5) * vSize;
  float r2 = dot(d, d);
  float edge2 = vSize * vSize * 0.25;
  if (r2 >= edge2) discard;
  float core = vCore * exp(-r2 / (2.0 * vSigma * vSigma));
  float halo = vHalo * exp(-r2 / (2.0 * vHaloSigma * vHaloSigma));
  float a = (core + halo) * (1.0 - smoothstep(0.6 * edge2, edge2, r2));
  if (uMoonDisc.z > 0.0) {
    vec2 plane = (gl_FragCoord.xy / uViewport * 2.0 - 1.0) * uTan;
    a *= smoothstep(1.0 - uMoonDisc.w, 1.0, length(plane - uMoonDisc.xy) / uMoonDisc.z);
  }
  gl_FragColor = vec4(vColor * a, a);
}`;

const DISK_VERTEX = `
attribute vec2 aCorner;
uniform vec2 uCenter;
uniform vec2 uRadius;
varying vec2 vP;
void main() {
  vP = aCorner;
  gl_Position = vec4(uCenter + aCorner * uRadius, 0.0, 1.0);
}`;

// The Moon: NASA's photo inside a round, anti-aliased edge, lit on the Sun's side and added to
// the sky. Like the real Moon it sits in front of the stars: the star and sky shaders leave out
// the stars, planets, and Milky Way behind its whole disc, while the air's glow stays in front.
// Its dark side shows that glow and a little earthshine, brightest when the Moon is a thin
// crescent, so it never looks black. In glow mode it draws a soft halo instead, for the Moon or
// the Sun, fading to zero before the quad's edge.
const DISK_FRAGMENT = `
precision mediump float;
varying vec2 vP;
uniform sampler2D uMoonMap;
uniform vec3 uLight;
uniform float uRotation;
uniform float uEdge;
uniform float uBrightness;
uniform float uEarthshine;
uniform vec3 uGlowColor;
uniform float uGlow;
void main() {
  float d = length(vP);
  if (uGlow > 0.0) {
    float a = (exp(-d * d * 9.0) * 0.6 + exp(-d * 4.0) * 0.4) * (1.0 - smoothstep(0.7, 1.0, d)) * uGlow;
    gl_FragColor = vec4(uGlowColor * a, a);
    return;
  }
  float mask = 1.0 - smoothstep(1.0 - uEdge, 1.0, d);
  if (mask <= 0.0) discard;
  vec3 n = vec3(vP, sqrt(max(0.0, 1.0 - d * d)));
  float lit = smoothstep(-0.06, 0.1, dot(n, uLight));
  float c = cos(uRotation);
  float s = sin(uRotation);
  vec2 uv = vec2(c * vP.x - s * vP.y, s * vP.x + c * vP.y) * 0.5 + 0.5;
  vec3 photo = texture2D(uMoonMap, vec2(uv.x, 1.0 - uv.y)).rgb;
  vec3 color = photo * (lit + uEarthshine) * uBrightness;
  gl_FragColor = vec4(color * mask, mask);
}`;

// A meteor: a thin quad from the tail of its streak to its head, in clip space, widest and
// brightest at the head and fading to nothing along the tail. Widths are in device pixels.
const METEOR_VERTEX = `
attribute vec2 aCorner;
uniform vec2 uTail;
uniform vec2 uHead;
uniform vec2 uHalfViewport;
uniform float uWidth;
varying vec2 vCorner;
void main() {
  vec2 tail = uTail * uHalfViewport;
  vec2 head = uHead * uHalfViewport;
  vec2 along = head - tail;
  vec2 across = vec2(-along.y, along.x) / max(length(along), 0.001);
  vec2 p = mix(tail, head, aCorner.x) + across * aCorner.y * uWidth * (0.35 + 0.65 * aCorner.x);
  vCorner = aCorner;
  gl_Position = vec4(p / uHalfViewport, 0.0, 1.0);
}`;

const METEOR_FRAGMENT = `
precision mediump float;
varying vec2 vCorner;
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  float a = uAlpha * vCorner.x * vCorner.x * exp(-vCorner.y * vCorner.y * 3.0);
  gl_FragColor = vec4(uColor * a, a);
}`;

// Starts every program compiling at once and checks none of them until all are done, so with
// KHR_parallel_shader_compile the GPU builds them in the background instead of freezing the
// page. ready() resolves with the linked programs.
function compilePrograms(gl, sources) {
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const built = Object.entries(sources).map(([name, [vertexSource, fragmentSource]]) => {
    const program = gl.createProgram();
    const shaders = [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]].map(([type, source]) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      return shader;
    });
    gl.linkProgram(program);
    return { name, program, shaders };
  });
  const done = () => !parallel || built.every(({ program }) => gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR));
  return {
    async ready() {
      while (!done()) await new Promise((resolve) => setTimeout(resolve, 16));
      const programs = {};
      for (const { name, program, shaders } of built) {
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const log = shaders.map((shader) => gl.getShaderInfoLog(shader)).filter(Boolean).join(' ');
          throw new Error(`${name} shader: ${log || gl.getProgramInfoLog(program) || 'link error'}`);
        }
        const uniforms = {};
        for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i += 1) {
          const { name: uniform } = gl.getActiveUniform(program, i);
          uniforms[uniform] = gl.getUniformLocation(program, uniform);
        }
        const locations = {};
        programs[name] = { program, uniforms, attribute: (attribute) => (locations[attribute] ??= gl.getAttribLocation(program, attribute)) };
      }
      return programs;
    },
  };
}

// A row-major 3x3 matrix into the column-major array WebGL expects, reusing `target`.
function flatInto(target, m) {
  [target[0], target[1], target[2]] = [m[0][0], m[1][0], m[2][0]];
  [target[3], target[4], target[5]] = [m[0][1], m[1][1], m[2][1]];
  [target[6], target[7], target[8]] = [m[0][2], m[1][2], m[2][2]];
  return target;
}

function buffer(gl, data, usage = gl.STATIC_DRAW) {
  const id = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, id);
  gl.bufferData(gl.ARRAY_BUFFER, data, usage);
  return id;
}

function bindAttribute(gl, location, id, size) {
  if (location < 0) return;
  gl.bindBuffer(gl.ARRAY_BUFFER, id);
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
}

const idle = () =>
  new Promise((resolve) => ('requestIdleCallback' in window ? window.requestIdleCallback(() => resolve(), { timeout: 300 }) : setTimeout(resolve, 16)));

const whenLoaded = (image) =>
  image.complete && image.naturalWidth > 0
    ? Promise.resolve()
    : new Promise((resolve, reject) => {
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', () => reject(new Error(`could not load ${image.src}`)), { once: true });
      });

// Decodes an image off the main thread where the browser can (createImageBitmap from a blob).
async function decodeImage(src, premultiply) {
  const response = await fetch(src);
  if (!response.ok) throw new Error(`could not load ${src}`);
  const blob = await response.blob();
  if ('createImageBitmap' in window) return createImageBitmap(blob, { premultiplyAlpha: premultiply ? 'premultiply' : 'none' });
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  await image.decode();
  return image;
}

function makeTexture(gl, source, { format, repeat = false, mipmaps = false, premultiply = false }) {
  const id = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, id);
  if (source) {
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, format, gl.UNSIGNED_BYTE, source);
    if (mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return id;
}

// The 4096-pixel Milky Way goes up in strips of rows while the page is not scrolling
// (`quiet` resolves then), so no upload ever lands in the middle of a scroll.
async function uploadInStrips(gl, source, quiet, rows = 128) {
  if (!('createImageBitmap' in window) || !('close' in source)) return makeTexture(gl, source, { format: gl.RGB, repeat: true });
  const id = makeTexture(gl, null, { format: gl.RGB, repeat: true });
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, source.width, source.height, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
  for (let y = 0; y < source.height; y += rows) {
    await quiet();
    await idle();
    const strip = await createImageBitmap(source, 0, y, source.width, Math.min(rows, source.height - y));
    gl.bindTexture(gl.TEXTURE_2D, id);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGB, gl.UNSIGNED_BYTE, strip);
    strip.close();
  }
  source.close();
  return id;
}

// The screen direction from one sky direction toward another, for orienting the Moon.
function screenDirection(from, to, tangents) {
  const dot = Math.max(-1, Math.min(1, from[0] * to[0] + from[1] * to[1] + from[2] * to[2]));
  const angle = Math.acos(dot);
  if (angle < 1e-6) return [0, 1];
  const t = Math.min(1, DEG / angle);
  const step = from.map((value, i) => value * (1 - t) + to[i] * t);
  const a = project(from, tangents);
  const b = project(step, tangents);
  if (!a || !b) return [0, 1];
  const dx = (b.x - a.x) * tangents[0];
  const dy = (b.y - a.y) * tangents[1];
  const length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
}

function parseNight(params, lon) {
  const value = params.get('sky-date');
  const match = value && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  // Local noon on that date, roughly, so the window is the night that follows it.
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12) - (lon / 15) * 3600000;
}

export async function startSky() {
  const stage = document.querySelector('[data-sky-stage]');
  const canvas = stage?.querySelector('[data-sky]');
  if (!stage || !canvas) return;
  const fail = (error) => {
    if (error) console.warn('Night sky unavailable; showing the photo.', error);
    root.classList.add('no-sky');
  };
  // WebGL 2 where available, for mipmaps on the mountain's odd-sized image; the shaders are
  // WebGL 1 GLSL, which both versions run.
  const options = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'low-power' };
  const gl = canvas.getContext('webgl2', options) ?? canvas.getContext('webgl', options);
  if (!gl) return fail();

  try {
    await run(stage, canvas, gl, fail);
  } catch (error) {
    fail(error);
  }
}

async function run(stage, canvas, gl, fail) {
  const params = new URLSearchParams(window.location.search);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const zone = params.get('sky-tz') || Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const saveData = navigator.connection?.saveData === true;
  const canRipple = ripplesAllowed({ webgl2, floatTargets: webgl2 && gl.getExtension('EXT_color_buffer_float') !== null, reduceMotion, saveData });
  const compiling = compilePrograms(gl, {
    sky: [SKY_VERTEX, SKY_FRAGMENT],
    upsample: [SKY_VERTEX, UPSAMPLE_FRAGMENT],
    points: [STAR_VERTEX, STAR_FRAGMENT],
    disk: [DISK_VERTEX, DISK_FRAGMENT],
    layer: [LAYER_VERTEX, LAYER_FRAGMENT],
    meteor: [METEOR_VERTEX, METEOR_FRAGMENT],
  });
  const [zones, starData] = await Promise.all([
    fetch(stage.dataset.skyZones).then((response) => (response.ok ? response.json() : null)).catch(() => null),
    fetch(stage.dataset.skyStars).then((response) => {
      if (!response.ok) throw new Error('stars.bin did not load');
      return response.arrayBuffer();
    }),
  ]);
  const { sky, upsample, points, disk, layer, meteor } = await compiling.ready();
  const place = resolvePlace(zone, zones);
  const fixedNight = parseNight(params, place.lon);
  const sunAzimuth = (ms) => {
    const jd = julianDate(ms);
    const sun = sunPosition(jd);
    return horizontal(sun.ra, sun.dec, localSiderealTime(jd, place.lon), place.lat).az;
  };
  let night = nightWindow(fixedNight ?? Date.now(), place.lat, place.lon);
  let sunrise = sunAzimuth(night.end);
  const stars = parseStars(starData);
  const mobile = window.matchMedia('(max-width: 767px)').matches;
  const starCount = mobile ? countBrighterThan(stars.magnitudes, 6.5) : stars.count;

  const positions = createEphemeris();
  const governor = createQualityGovernor();
  const triangle = buffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]));
  const quad = buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const corners = buffer(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
  const streak = buffer(gl, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]));
  const starBuffers = { dir: buffer(gl, stars.directions), mag: buffer(gl, stars.magnitudes), color: buffer(gl, stars.colors) };
  const planetBuffers = {
    dir: buffer(gl, new Float32Array(15), gl.DYNAMIC_DRAW),
    mag: buffer(gl, new Float32Array(5), gl.DYNAMIC_DRAW),
    color: buffer(gl, new Float32Array(Object.values(PLANET_COLORS).flat())),
  };
  const scratch = {
    planetDir: new Float32Array(15),
    planetMag: new Float32Array(5),
    camToJ2000: new Float32Array(9),
    toCamera: new Float32Array(9),
    sepia: new Float32Array(9),
    saturate: new Float32Array(9),
    hue: new Float32Array(9),
    moonDisc: new Float32Array(4),
  };
  let moonMap = null;
  let milkyWayMap = null;

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    fail(new Error('graphics context lost'));
  });

  const ridge = stage.querySelector('[data-sky-mountain]');
  const glow = stage.querySelector('[data-sky-glow]');
  const ridgeBox = stage.querySelector('.sky-stage__ridge');
  const clearHero = document.querySelector('.hero') !== null;
  let tangents = [1, 1];
  let pixelRatio = 1;
  let azimuth = 180;
  let level = 0;
  let background = null;
  let halfBackground = false;
  let dirty = true;
  // Tonight's meteors (scheduled once the sky shows), the ones burning now, and the sky time
  // last drawn, which tells which meteors' moments the scroll has just passed.
  let meteors = [];
  let burning = [];
  let lastSkyMs = null;
  // The page shows the mountain and glow as images until the canvas has faded in and their
  // textures are ready; from then on the canvas draws them and the images are hidden.
  let layers = null;
  let ownRidge = false;
  const rects = { mountain: null, glow: null };
  // The water (ripples.js) once started, whether it moved since the last frame, and, while it
  // moves, the sky picture it bends and when a frame last drew it.
  let ripples = null;
  let waves = false;
  let scene = null;
  let wavesAt = 0;

  function aim() {
    const box = ridgeBox.getBoundingClientRect();
    const peak = Number.parseFloat(getComputedStyle(ridgeBox).getPropertyValue('--ridge-peak-x')) || 0.5;
    const summitX = ((box.left + peak * box.width) / canvas.clientWidth) * 2 - 1;
    azimuth = viewAzimuth(sunrise, summitX, tangents);
  }

  // A layout rect as a quad in clip space, for the image layers, with its edges on whole
  // canvas pixels as the browser snaps an image's edges to device pixels.
  function toClip(rect, frame) {
    const [sx, sy] = [canvas.width / frame.width, canvas.height / frame.height];
    const left = Math.round((rect.left - frame.left) * sx);
    const right = Math.round((rect.right - frame.left) * sx);
    const top = Math.round((rect.top - frame.top) * sy);
    const bottom = Math.round((rect.bottom - frame.top) * sy);
    const clip = new Float32Array([(left / canvas.width) * 2 - 1, 1 - (bottom / canvas.height) * 2, (right / canvas.width) * 2 - 1, 1 - (top / canvas.height) * 2]);
    return { clip, height: rect.height };
  }

  // The canvas matches the screen's pixel density up to 3x, so the mountain, stars, and Moon
  // are as sharp as an image would be. On 3x screens the smooth twilight and Milky Way pass
  // draws at half that, still above the Milky Way map's own detail. Devices that can't keep
  // up step down from there (createQualityGovernor in sky-math.js).
  function resize() {
    const density = Math.min(window.devicePixelRatio || 1, 3);
    pixelRatio = density * (level >= 3 ? 0.625 : level >= 2 ? 0.75 : 1);
    halfBackground = density > 2 || level >= 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
    const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    tangents = viewTangents(width / height);
    aim();
    if (ridge && glow) {
      const frame = canvas.getBoundingClientRect();
      rects.mountain = toClip(ridge.getBoundingClientRect(), frame);
      rects.glow = toClip(glow.getBoundingClientRect(), frame);
      if (layers && ridge.currentSrc && ridge.currentSrc !== layers.mountain.src) loadLayers().catch(() => {});
    }
    dirty = true;
  }

  // An offscreen picture to draw into, reused while its size holds; `target` is freed.
  function renderTarget(target, width, height) {
    if (target?.width === width && target.height === height) return target;
    freeTarget(target);
    const texture = makeTexture(gl, null, { format: gl.RGBA });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { framebuffer, texture, width, height };
  }

  function freeTarget(target) {
    if (!target) return;
    gl.deleteFramebuffer(target.framebuffer);
    gl.deleteTexture(target.texture);
  }

  function ensureBackground() {
    background = renderTarget(background, Math.ceil(canvas.width / 2), Math.ceil(canvas.height / 2));
    return background;
  }

  async function loadLayers() {
    await Promise.all([whenLoaded(ridge), whenLoaded(glow)]);
    const load = async (image) => {
      const src = image.currentSrc || image.src;
      const source = await decodeImage(src, true);
      await quiet();
      const powerOfTwo = (n) => (n & (n - 1)) === 0;
      const mipmaps = webgl2 || (powerOfTwo(source.width) && powerOfTwo(source.height));
      const texture = makeTexture(gl, source, { format: gl.RGBA, premultiply: true, mipmaps });
      const layer = { texture, width: source.width, height: source.height, src };
      source.close?.();
      return layer;
    };
    const [mountain, haze] = await Promise.all([load(ridge), load(glow)]);
    if (layers) {
      gl.deleteTexture(layers.mountain.texture);
      gl.deleteTexture(layers.glow.texture);
    }
    layers = { mountain, glow: haze };
    dirty = true;
    requestFrame();
  }

  function draw(view, skyChanged = true) {
    if (gl.isContextLost()) return;
    const now = view.time ?? performance.now();
    const moving = ripples?.running(now) ?? false;
    if (!moving && scene) {
      freeTarget(scene);
      scene = null;
    }
    const lastScene = scene;
    if (moving) scene = renderTarget(scene, canvas.width, canvas.height);
    const paintSky = !moving || skyChanged || scene !== lastScene;
    const scrollable = view.scrollHeight - view.viewportHeight;
    const progress = reduceMotion || scrollable <= 0 ? 0 : view.scrollY / scrollable;
    const ms = scrollToTime(progress, night);
    const m = skyMatrices(ms, place, azimuth);
    const { lst } = m;
    const { sun, moon, planets } = positions(ms);
    const sunSeen = seen(sun, 0);
    const moonSeen = seen(moon, moon.parallax);
    const phase = moonIllumination(sun, moon);
    const moonUp = smoothstep(-2, 12, moonSeen.alt);
    const moonSky = phase.fraction * smoothstep(0, 25, moonSeen.alt);
    const twilight = smoothstep(-18, -3, sunSeen.alt);
    const limit = (7.5 - 1.6 * moonSky) * (1 - twilight) - 0.6 * twilight;
    const moonShown = moonMap !== null && moonSeen.alt > MOON_SET && phase.fraction > 0.01;
    const moonCenter = moonShown ? project(moonSeen.camera, tangents) : null;
    const moonRadius = Math.tan(MOON_RADIUS * MOON_SCALE) / Math.max(moonSeen.camera[2], 0.2);
    // The Moon's disc on the camera plane, for the sky, star, and Moon shaders alike: center,
    // drawn radius, and its soft edge as a share of the radius, about 1.5 pixels mid-view.
    const moonEdge = Math.min(0.5, 1.5 / Math.max(((Math.tan(MOON_RADIUS * MOON_SCALE) / tangents[1]) * canvas.height) / 2, 1));
    scratch.moonDisc.set(moonCenter ? [moonCenter.x * tangents[0], moonCenter.y * tangents[1], moonRadius, moonEdge] : [0, 0, 0, 0]);
    const toSun = screenDirection(moonSeen.camera, sunSeen.camera, tangents);
    const phaseAngle = phase.phaseAngle * DEG;
    const moonLight = [Math.sin(phaseAngle) * toSun[0], Math.sin(phaseAngle) * toSun[1], Math.cos(phaseAngle)];

    function seen(position, parallax) {
      const { alt, az } = horizontal(position.ra, position.dec, lst, place.lat);
      const topocentric = alt - parallax * Math.cos(alt * DEG);
      const apparentAlt = topocentric + refraction(topocentric);
      const enu = [Math.cos(apparentAlt * DEG) * Math.sin(az * DEG), Math.cos(apparentAlt * DEG) * Math.cos(az * DEG), Math.sin(apparentAlt * DEG)];
      return { alt: apparentAlt, camera: apply(m.camera, enu) };
    }

    // While the water moves, the sky, stars, and Moon are painted into `scene` only when the
    // sky itself changed; each frame then shows that picture through the water.
    const half = halfBackground;
    const picture = scene?.framebuffer ?? null;
    if (paintSky) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, half ? ensureBackground().framebuffer : picture);
      if (half) gl.viewport(0, 0, background.width, background.height);
      gl.disable(gl.BLEND);
      gl.useProgram(sky.program);
      bindAttribute(gl, sky.attribute('aPos'), triangle, 2);
      gl.uniform2fv(sky.uniforms.uTan, tangents);
      gl.uniform1f(sky.uniforms.uDither, half ? 0 : 1);
      gl.uniform4fv(sky.uniforms.uMoonDisc, scratch.moonDisc);
      gl.uniformMatrix3fv(sky.uniforms.uCamToJ2000, false, flatInto(scratch.camToJ2000, transpose(m.j2000ToCamera)));
      gl.uniform3fv(sky.uniforms.uZenith, m.zenith);
      gl.uniform3fv(sky.uniforms.uSun, sunSeen.camera);
      gl.uniform1f(sky.uniforms.uSunAlt, sunSeen.alt);
      gl.uniform3fv(sky.uniforms.uMoon, moonSeen.camera);
      gl.uniform1f(sky.uniforms.uMoonSky, moonSky);
      gl.uniform1f(sky.uniforms.uMilkyWay, milkyWayMap ? 0.11 * (1 - smoothstep(-19, -11, sunSeen.alt)) * (1 - 0.8 * moonSky) : 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, milkyWayMap);
      gl.uniform1i(sky.uniforms.uMilkyWayMap, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (half) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, picture);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(upsample.program);
        bindAttribute(gl, upsample.attribute('aPos'), triangle, 2);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, background.texture);
        gl.uniform1i(upsample.uniforms.uBackground, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(points.program);
      gl.uniformMatrix3fv(points.uniforms.uToCamera, false, flatInto(scratch.toCamera, m.j2000ToCamera));
      gl.uniform3fv(points.uniforms.uZenith, m.zenith);
      gl.uniform2fv(points.uniforms.uTan, tangents);
      gl.uniform1f(points.uniforms.uPixelRatio, pixelRatio);
      gl.uniform1f(points.uniforms.uLimit, limit);
      gl.uniform1f(points.uniforms.uScale, 1);
      gl.uniform4fv(points.uniforms.uMoonDisc, scratch.moonDisc);
      gl.uniform2f(points.uniforms.uViewport, canvas.width, canvas.height);
      bindAttribute(gl, points.attribute('aDir'), starBuffers.dir, 3);
      bindAttribute(gl, points.attribute('aMag'), starBuffers.mag, 1);
      bindAttribute(gl, points.attribute('aColor'), starBuffers.color, 3);
      gl.drawArrays(gl.POINTS, 0, starCount);

      planets.forEach((planet, i) => {
        scratch.planetDir.set(planet.j2000, i * 3);
        scratch.planetMag[i] = planet.magnitude;
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, planetBuffers.dir);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, scratch.planetDir);
      gl.bindBuffer(gl.ARRAY_BUFFER, planetBuffers.mag);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, scratch.planetMag);
      bindAttribute(gl, points.attribute('aDir'), planetBuffers.dir, 3);
      bindAttribute(gl, points.attribute('aMag'), planetBuffers.mag, 1);
      bindAttribute(gl, points.attribute('aColor'), planetBuffers.color, 3);
      gl.drawArrays(gl.POINTS, 0, planets.length);

      gl.useProgram(disk.program);
      bindAttribute(gl, disk.attribute('aCorner'), quad, 2);
      const drawDisk = (camera, radius, settings) => {
        const center = project(camera, tangents);
        if (!center) return null;
        const perspective = 1 / Math.max(camera[2], 0.2);
        const rx = (Math.tan(radius) * perspective) / tangents[0];
        const ry = (Math.tan(radius) * perspective) / tangents[1];
        gl.uniform2f(disk.uniforms.uCenter, center.x, center.y);
        gl.uniform2f(disk.uniforms.uRadius, rx, ry);
        gl.uniform1f(disk.uniforms.uGlow, settings.glow ?? 0);
        gl.uniform3fv(disk.uniforms.uGlowColor, settings.color ?? [0, 0, 0]);
        if (settings.edge !== undefined) gl.uniform1f(disk.uniforms.uEdge, settings.edge);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return { rx, ry };
      };

      // The Sun's own glow, once it is near the horizon at dawn.
      if (sunSeen.alt > -3) drawDisk(sunSeen.camera, SUN_RADIUS * 26, { glow: smoothstep(-3, 1, sunSeen.alt) * 0.9, color: [1.0, 0.82, 0.6] });
      if (sunSeen.alt > -1) drawDisk(sunSeen.camera, SUN_RADIUS * SUN_SCALE, { glow: 1, color: [1.0, 0.96, 0.86] });

      if (moonShown) {
        const moonBrightness = (0.35 + 0.65 * phase.fraction) * (1 - 0.5 * twilight) * smoothstep(-1, 6, moonSeen.alt) + 0.25;
        drawDisk(moonSeen.camera, MOON_HALO, { glow: 0.18 * phase.fraction * moonUp, color: [0.62, 0.7, 0.86] });
        const pole = apply(m.dateToCamera, [0, 0, 1]);
        const north = screenDirection(moonSeen.camera, pole, tangents);
        gl.uniform3fv(disk.uniforms.uLight, moonLight);
        gl.uniform1f(disk.uniforms.uRotation, Math.atan2(north[0], north[1]));
        gl.uniform1f(disk.uniforms.uBrightness, Math.min(1, moonBrightness));
        gl.uniform1f(disk.uniforms.uEarthshine, 0.02 + 0.12 * (1 - phase.fraction) ** 2);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, moonMap);
        gl.uniform1i(disk.uniforms.uMoonMap, 1);
        drawDisk(moonSeen.camera, MOON_RADIUS * MOON_SCALE, { edge: moonEdge });
      }
    }
    if (moving) {
      ripples.bend(now, scene.texture, 0.3 + 0.15 * moonSky, canvas.width, canvas.height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
    }

    // Meteors burn in the air, in front of the Moon and behind the ridge. Scrolling past a
    // meteor's moment starts it, at most two a frame and three at once. Each then plays on its
    // own clock for under a second, one of the two times the sky draws without a scroll; the
    // other is while a ripple fades.
    if (lastSkyMs !== null && ms !== lastSkyMs && level < 2) {
      const aloft = (dir) => dir[0] * m.zenith[0] + dir[1] * m.zenith[1] + dir[2] * m.zenith[2] > 0.035;
      for (const event of crossedMeteors(meteors, lastSkyMs, ms, 2)) {
        if (burning.length >= 3) break;
        const shower = SHOWERS[event.shower];
        const path = meteorPath(event, tangents, shower ? seen(radiant(shower, solarLongitude(m.jd)), 0).camera : null);
        if (path && aloft(path.start) && aloft(path.end)) burning.push({ event, path, start: now });
      }
    }
    lastSkyMs = ms;
    burning = burning.filter((each) => now - each.start < each.event.duration * 1000);
    if (burning.length) {
      gl.useProgram(meteor.program);
      bindAttribute(gl, meteor.attribute('aCorner'), streak, 2);
      gl.uniform2f(meteor.uniforms.uHalfViewport, canvas.width / 2, canvas.height / 2);
      for (const { event, path, start } of burning) {
        const age = (now - start) / (event.duration * 1000);
        const reach = 1 - (1 - age) ** 1.6;
        const head = project(alongPath(path, reach), tangents);
        const tail = project(alongPath(path, Math.max(0, reach - 0.45)), tangents);
        if (!head || !tail) continue;
        const brightness = Math.max(0.35, Math.min(1, 0.95 * 10 ** (-0.25 * (event.magnitude - 0.5))));
        gl.uniform2f(meteor.uniforms.uHead, head.x, head.y);
        gl.uniform2f(meteor.uniforms.uTail, tail.x, tail.y);
        gl.uniform1f(meteor.uniforms.uWidth, (0.8 + Math.max(0, 2.5 - event.magnitude) / 5.5) * pixelRatio);
        gl.uniform3fv(meteor.uniforms.uColor, event.magnitude < 0.5 ? FIREBALL_COLOR : METEOR_COLOR);
        gl.uniform1f(meteor.uniforms.uAlpha, brightness * smoothstep(0, 0.1, age) * (1 - smoothstep(0.6, 1, age)) * (1 - twilight));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      dirty = true;
      requestFrame();
    }
    if (moving) {
      waves = true;
      requestFrame();
    }

    // The mountain is lit by the Moon, darkens under starlight, and catches alpenglow as the
    // Sun rises. It dims to under a third behind the page's text, which keeps muted text at
    // 4.5:1 over the brightest moonlit snow. Only the homepage hero leaves it clear of text.
    const behindText = clearHero ? smoothstep(0.35, 0.95, view.scrollY / view.viewportHeight) : 1;
    const moonlight = phase.fraction * moonUp;
    const dawn = smoothstep(-8, 1, sunSeen.alt);
    const light = (0.8 + 0.2 * moonlight) * (1 - 0.7 * behindText) * (1 + 0.12 * dawn);
    const haze = (0.7 + 0.3 * moonlight) * (1 - 0.6 * behindText) * (1 - 0.4 * dawn);
    if (!ownRidge) {
      if (ridge) ridge.style.filter = `brightness(${light.toFixed(3)}) sepia(${(0.32 * dawn).toFixed(3)}) saturate(${(1 + 0.7 * dawn).toFixed(3)}) hue-rotate(${(-22 * dawn).toFixed(1)}deg)`;
      if (glow) glow.style.opacity = haze.toFixed(3);
      return;
    }

    gl.useProgram(layer.program);
    bindAttribute(gl, layer.attribute('aCorner'), corners, 2);
    gl.activeTexture(gl.TEXTURE2);
    gl.uniform1i(layer.uniforms.uImage, 2);
    const drawLayer = (image, rect, { lit, sharp, opacity }) => {
      gl.bindTexture(gl.TEXTURE_2D, image.texture);
      gl.uniform4fv(layer.uniforms.uRect, rect.clip);
      gl.uniform2f(layer.uniforms.uSize, image.width, image.height);
      gl.uniform1f(layer.uniforms.uSharp, sharp && rect.height * pixelRatio > image.height * 1.02 ? 1 : 0);
      gl.uniform1f(layer.uniforms.uLit, lit);
      gl.uniform1f(layer.uniforms.uOpacity, opacity);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
    drawLayer(layers.glow, rects.glow, { lit: 0, sharp: false, opacity: haze });
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(layer.uniforms.uBrightness, light);
    gl.uniformMatrix3fv(layer.uniforms.uSepia, false, flatInto(scratch.sepia, sepiaMatrix(0.32 * dawn)));
    gl.uniformMatrix3fv(layer.uniforms.uSaturate, false, flatInto(scratch.saturate, saturateMatrix(1 + 0.7 * dawn)));
    gl.uniformMatrix3fv(layer.uniforms.uHue, false, flatInto(scratch.hue, hueRotateMatrix(-22 * dawn)));
    drawLayer(layers.mountain, rects.mountain, { lit: 1, sharp: true, opacity: 1 });
    if (!stage.classList.contains('is-drawn')) stage.classList.add('is-drawn');
  }

  const redraw = () => {
    dirty = true;
    requestFrame();
  };

  resize();
  draw({ scrollY: window.scrollY, viewportHeight: window.innerHeight, scrollHeight: document.documentElement.scrollHeight });
  dirty = false;
  canvas.classList.add('is-ready');
  root.dataset.sky = 'ready';
  root.dataset.skyPlace = place.zone;
  root.dataset.skyQuality = '0';
  showCaption(place, night);
  const scheduleMeteors = () => {
    meteors = reduceMotion ? [] : meteorSchedule(night, place, seedFor(`${night.start}|${place.zone}`));
    lastSkyMs = null;
  };
  setTimeout(scheduleMeteors, 0);

  // Draw when the page scrolls or something changed. While scrolling, and for a moment after,
  // every frame is timed so the quality governor can tell a device that can't keep up.
  let drawnAt = window.scrollY;
  let measuring = 0;
  let lastFrame = 0;
  let scrolledAt = 0;
  const quiet = async () => {
    while (performance.now() - scrolledAt < 250) await new Promise((resolve) => setTimeout(resolve, 100));
  };
  onScrollFrame({
    write: (view) => {
      const moved = !reduceMotion && view.scrollY !== drawnAt;
      if (moved) {
        measuring = view.time + 250;
        scrolledAt = performance.now();
      }
      if (view.time < measuring) {
        if (lastFrame) {
          const next = governor.frame(view.time - lastFrame);
          if (next !== level) {
            level = next;
            root.dataset.skyQuality = String(level);
            resize();
          }
        }
        lastFrame = view.time;
        requestFrame();
      } else {
        lastFrame = 0;
      }
      const skyChanged = moved || dirty;
      if (!skyChanged && !waves) return;
      // The water alone draws at most about 60 frames a second, and only while it keeps time.
      if (!skyChanged && view.time - wavesAt < 12) {
        requestFrame();
        return;
      }
      if (ripples?.running(view.time)) {
        if (!ripples.keepsTime(view.time)) stopRipples();
      } else {
        ripples?.rest();
      }
      wavesAt = view.time;
      drawnAt = view.scrollY;
      dirty = false;
      waves = false;
      draw(view, skyChanged);
    },
  });
  window.addEventListener('resize', () => {
    resize();
    if (ripples && !ripples.resize()) stopRipples();
    requestFrame();
  });

  // Ripples start once the canvas draws the mountain, where ripplesAllowed passed.
  async function startRipples() {
    const water = await import('./ripples.js');
    const programs = await compilePrograms(gl, {
      step: [water.RIPPLE_VERTEX, water.RIPPLE_FRAGMENT],
      lens: [water.RIPPLE_VERTEX, water.LENS_FRAGMENT],
    }).ready();
    const moved = () => {
      waves = true;
      requestFrame();
    };
    ripples = water.startRipples({ gl, canvas, programs, triangle, bindAttribute, level: () => level, redraw: moved, trail: params.has('sky-trail') });
    root.dataset.skyRipples = ripples ? 'on' : 'off';
  }

  function stopRipples() {
    ripples.stop();
    ripples = null;
    root.dataset.skyRipples = 'off';
    redraw();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || fixedNight || Date.now() < night.end + 1800000) return;
    night = nightWindow(Date.now(), place.lat, place.lon);
    sunrise = sunAzimuth(night.end);
    aim();
    showCaption(place, night);
    scheduleMeteors();
    redraw();
  });

  // The canvas takes over the mountain once it has faded in, in the same frame that hides
  // the images, so nothing flashes. If the textures can't load, the images stay.
  const faded = new Promise((resolve) => {
    if (reduceMotion || getComputedStyle(canvas).transitionDuration === '0s') return resolve();
    canvas.addEventListener('transitionend', () => resolve(), { once: true });
    setTimeout(resolve, 1200);
  });
  if (ridge && glow) {
    Promise.all([loadLayers(), faded])
      .then(() => {
        ownRidge = true;
        redraw();
        if (canRipple) return startRipples();
      })
      .catch(() => {});
  }

  decodeImage(stage.dataset.skyMoon, false)
    .then((source) => {
      moonMap = makeTexture(gl, source, { format: gl.RGB });
      source.close?.();
      redraw();
    })
    .catch(() => {});

  if (!saveData) {
    const big = gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096 && !mobile;
    decodeImage(big ? stage.dataset.skyMilkyway : stage.dataset.skyMilkywaySmall, false)
      .then((source) => uploadInStrips(gl, source, quiet))
      .then((texture) => {
        milkyWayMap = texture;
        redraw();
      })
      .catch(() => {});
  }
}

function countBrighterThan(magnitudes, limit) {
  let count = 0;
  while (count < magnitudes.length && magnitudes[count] <= limit) count += 1;
  return count;
}

function showCaption(place, night) {
  const caption = document.querySelector('[data-sky-caption]');
  if (!caption) return;
  const city = caption.querySelector('[data-sky-city]');
  const span = caption.querySelector('[data-sky-span]');
  if (city) city.textContent = place.city;
  if (span) {
    span.textContent =
      night.kind === 'polar-night'
        ? 'from nightfall at the top of the page to midday twilight at the bottom'
        : night.kind === 'midnight-sun'
          ? 'from the lowest Sun at the top of the page to the next sunrise light at the bottom'
          : 'from nightfall at the top of the page to sunrise at the bottom';
  }
  caption.hidden = false;
}
