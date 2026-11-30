// The live night sky behind the ridge: real stars, the Milky Way, planets, the Moon, and the
// Sun for the visitor's time zone, from full darkness at the top of the page to sunrise at the
// bottom. Drawn with WebGL only when the page scrolls or resizes. README "Night sky" explains
// the data; any failure puts the photo back.

import {
  DEG,
  horizontal,
  julianDate,
  localSiderealTime,
  moonIllumination,
  moonPosition,
  nightWindow,
  planetPositions,
  refraction,
  sunPosition,
} from './astro.js';
import {
  apply,
  parseStars,
  project,
  resolvePlace,
  scrollToTime,
  skyMatrices,
  smoothstep,
  transpose,
  viewAzimuth,
  viewTangents,
} from './sky-math.js';

const root = document.documentElement;
const MOON_SCALE = 3; // drawn three times life size so it reads on screen; its position is exact
const MOON_RADIUS = 0.2725 * DEG; // mean angular radius, radians
const SUN_RADIUS = 0.2666 * DEG;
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
  if (uMilkyWay > 0.0) {
    vec3 glow = pow(texture2D(uMilkyWayMap, skyTexCoord(uCamToJ2000 * ray)).rgb, vec3(2.2));
    color += glow * uMilkyWay * smoothstep(-1.0, 22.0, altDeg);
  }

  // Never brighter than deep twilight, except right around the rising Sun, so text stays readable.
  float cap = 0.15 + 0.6 * dawn * exp(-sunAngle / 0.22);
  float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color *= min(1.0, cap / max(luminance, 1e-4));
  color += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(color, 1.0);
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
uniform vec3 uMoonDisc;
uniform vec3 uMoonLight;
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
  // Behind the Moon (its center and drawn radius on the camera plane in uMoonDisc, zero radius
  // when it is not drawn): hidden by its lit side, and faint through its dark side, so the
  // disc, drawn three times life size, never cuts a starless hole in the sky.
  float veil = 1.0;
  vec2 onMoon = (c.xy / c.z - uMoonDisc.xy) / max(uMoonDisc.z, 1e-6);
  float r2 = dot(onMoon, onMoon);
  if (uMoonDisc.z > 0.0 && r2 < 1.0) {
    float lit = smoothstep(-0.06, 0.1, dot(vec3(onMoon, sqrt(1.0 - r2)), uMoonLight));
    veil = 0.35 * (1.0 - lit);
    if (veil <= 0.0) { hide(); return; }
  }
  // More air to look through near the horizon dims and warms starlight.
  float airmass = 1.0 / (sin(alt) + 0.025);
  float mag = aMag + 0.22 * (airmass - 1.0);
  float flux = pow(10.0, -0.4 * (mag - uLimit));
  if (flux < 0.04) { hide(); return; }
  // Brightness on a log scale, as eyes and cameras see it: about 1 at the faintest
  // visible star and about 14 for Venus. Sizes are in device pixels.
  float b = log2(1.0 + flux);
  vCore = clamp(0.07 + 0.16 * b, 0.0, 1.0) * uScale * veil * smoothstep(0.04, 0.6, flux);
  vSigma = (0.44 + 0.08 * b) * uPixelRatio;
  vHalo = clamp((b - 4.0) * 0.045, 0.0, 0.4) * uScale * veil;
  vHaloSigma = (1.6 + 0.45 * b) * uPixelRatio;
  gl_PointSize = clamp(max(vSigma * 6.0, vHalo > 0.0 ? vHaloSigma * 5.0 : 0.0), 2.0, 64.0);
  vSize = gl_PointSize;
  vColor = mix(aColor, aColor * vec3(1.0, 0.8, 0.64), clamp((airmass - 2.0) / 12.0, 0.0, 0.7));
  gl_Position = vec4(c.x / c.z / uTan.x, c.y / c.z / uTan.y, 0.0, 1.0);
}`;

// Soft round points measured in screen pixels, so even the faintest star lights its center
// pixel, and falling to exactly zero at their edge, so nothing ever shows a square.
const STAR_FRAGMENT = `
precision mediump float;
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
// the sky. Its dark side shows the sky's own color with a little earthshine, brightest when
// the Moon is a thin crescent, and the star shader lets stars show faintly through it. In glow
// mode it draws a soft halo instead, for the Moon or the Sun, fading to zero before the quad's
// edge.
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

function compile(gl, vertexSource, fragmentSource) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader error');
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link error');
  const uniforms = {};
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i += 1) {
    const { name } = gl.getActiveUniform(program, i);
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms, attribute: (name) => gl.getAttribLocation(program, name) };
}

const flat = (m) => new Float32Array([m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]]);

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

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${src}`));
    image.src = src;
  });
}

function texture(gl, image, { repeat = false } = {}) {
  const id = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, id);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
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
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'low-power' });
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
  const [zones, starData] = await Promise.all([
    fetch(stage.dataset.skyZones).then((response) => (response.ok ? response.json() : null)).catch(() => null),
    fetch(stage.dataset.skyStars).then((response) => {
      if (!response.ok) throw new Error('stars.bin did not load');
      return response.arrayBuffer();
    }),
  ]);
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

  const sky = compile(gl, SKY_VERTEX, SKY_FRAGMENT);
  const points = compile(gl, STAR_VERTEX, STAR_FRAGMENT);
  const disk = compile(gl, DISK_VERTEX, DISK_FRAGMENT);
  const triangle = buffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]));
  const quad = buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const starBuffers = { dir: buffer(gl, stars.directions), mag: buffer(gl, stars.magnitudes), color: buffer(gl, stars.colors) };
  const planetBuffers = {
    dir: buffer(gl, new Float32Array(15), gl.DYNAMIC_DRAW),
    mag: buffer(gl, new Float32Array(5), gl.DYNAMIC_DRAW),
    color: buffer(gl, new Float32Array(Object.values(PLANET_COLORS).flat())),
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

  function aim() {
    const box = ridgeBox.getBoundingClientRect();
    const peak = Number.parseFloat(getComputedStyle(ridgeBox).getPropertyValue('--ridge-peak-x')) || 0.5;
    const summitX = ((box.left + peak * box.width) / canvas.clientWidth) * 2 - 1;
    azimuth = viewAzimuth(sunrise, summitX, tangents);
  }

  function resize() {
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
    const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    tangents = viewTangents(width / height);
    aim();
  }

  function draw() {
    if (gl.isContextLost()) return;
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const progress = reduceMotion || scrollable <= 0 ? 0 : window.scrollY / scrollable;
    const ms = scrollToTime(progress, night);
    const m = skyMatrices(ms, place, azimuth);
    const jd = julianDate(ms);
    const lst = localSiderealTime(jd, place.lon);

    const sun = sunPosition(jd);
    const moon = moonPosition(jd);
    const sunSeen = seen(sun, 0);
    const moonSeen = seen(moon, moon.parallax);
    const phase = moonIllumination(sun, moon);
    const moonUp = smoothstep(-2, 12, moonSeen.alt);
    const moonSky = phase.fraction * smoothstep(0, 25, moonSeen.alt);
    const twilight = smoothstep(-18, -3, sunSeen.alt);
    const limit = (7.5 - 1.6 * moonSky) * (1 - twilight) - 0.6 * twilight;
    const moonShown = moonMap !== null && moonSeen.alt > -1 && phase.fraction > 0.01;
    const moonCenter = moonShown ? project(moonSeen.camera, tangents) : null;
    const moonRadius = Math.tan(MOON_RADIUS * MOON_SCALE) / Math.max(moonSeen.camera[2], 0.2);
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

    gl.disable(gl.BLEND);
    gl.useProgram(sky.program);
    bindAttribute(gl, sky.attribute('aPos'), triangle, 2);
    gl.uniform2fv(sky.uniforms.uTan, tangents);
    gl.uniformMatrix3fv(sky.uniforms.uCamToJ2000, false, flat(transpose(m.j2000ToCamera)));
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

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(points.program);
    gl.uniformMatrix3fv(points.uniforms.uToCamera, false, flat(m.j2000ToCamera));
    gl.uniform3fv(points.uniforms.uZenith, m.zenith);
    gl.uniform2fv(points.uniforms.uTan, tangents);
    gl.uniform1f(points.uniforms.uPixelRatio, pixelRatio);
    gl.uniform1f(points.uniforms.uLimit, limit);
    gl.uniform1f(points.uniforms.uScale, 1);
    gl.uniform3f(
      points.uniforms.uMoonDisc,
      moonCenter ? moonCenter.x * tangents[0] : 0,
      moonCenter ? moonCenter.y * tangents[1] : 0,
      moonCenter ? moonRadius : 0,
    );
    gl.uniform3fv(points.uniforms.uMoonLight, moonLight);
    bindAttribute(gl, points.attribute('aDir'), starBuffers.dir, 3);
    bindAttribute(gl, points.attribute('aMag'), starBuffers.mag, 1);
    bindAttribute(gl, points.attribute('aColor'), starBuffers.color, 3);
    gl.drawArrays(gl.POINTS, 0, starCount);

    const planets = planetPositions(jd);
    gl.bindBuffer(gl.ARRAY_BUFFER, planetBuffers.dir);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(planets.flatMap((planet) => planet.j2000)));
    gl.bindBuffer(gl.ARRAY_BUFFER, planetBuffers.mag);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(planets.map((planet) => planet.magnitude)));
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
    if (sunSeen.alt > -1) drawDisk(sunSeen.camera, SUN_RADIUS * MOON_SCALE, { glow: 1, color: [1.0, 0.96, 0.86] });

    if (moonShown) {
      const moonBrightness = (0.35 + 0.65 * phase.fraction) * (1 - 0.5 * twilight) * smoothstep(-1, 6, moonSeen.alt) + 0.25;
      drawDisk(moonSeen.camera, MOON_RADIUS * MOON_SCALE * 7, { glow: 0.18 * phase.fraction * moonUp, color: [0.62, 0.7, 0.86] });
      const pole = apply(m.dateToCamera, [0, 0, 1]);
      const north = screenDirection(moonSeen.camera, pole, tangents);
      gl.uniform3fv(disk.uniforms.uLight, moonLight);
      gl.uniform1f(disk.uniforms.uRotation, Math.atan2(north[0], north[1]));
      gl.uniform1f(disk.uniforms.uBrightness, Math.min(1, moonBrightness));
      gl.uniform1f(disk.uniforms.uEarthshine, 0.02 + 0.12 * (1 - phase.fraction) ** 2);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, moonMap);
      gl.uniform1i(disk.uniforms.uMoonMap, 1);
      const radiusPx = ((Math.tan(MOON_RADIUS * MOON_SCALE) / tangents[1]) * canvas.height) / 2;
      drawDisk(moonSeen.camera, MOON_RADIUS * MOON_SCALE, { edge: Math.min(0.5, 1.5 / Math.max(radiusPx, 1)) });
    }

    // The mountain is lit by the Moon, darkens under starlight, and catches alpenglow as the
    // Sun rises. It dims to under a third behind the page's text, which keeps muted text at
    // 4.5:1 over the brightest moonlit snow. Only the homepage hero leaves it clear of text.
    const behindText = clearHero ? smoothstep(0.35, 0.95, window.scrollY / window.innerHeight) : 1;
    const moonlight = phase.fraction * moonUp;
    const dawn = smoothstep(-8, 1, sunSeen.alt);
    const light = (0.8 + 0.2 * moonlight) * (1 - 0.7 * behindText) * (1 + 0.12 * dawn);
    if (ridge) ridge.style.filter = `brightness(${light.toFixed(3)}) sepia(${(0.32 * dawn).toFixed(3)}) saturate(${(1 + 0.7 * dawn).toFixed(3)}) hue-rotate(${(-22 * dawn).toFixed(1)}deg)`;
    if (glow) glow.style.opacity = ((0.7 + 0.3 * moonlight) * (1 - 0.6 * behindText) * (1 - 0.4 * dawn)).toFixed(3);
  }

  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  };

  resize();
  draw();
  canvas.classList.add('is-ready');
  root.dataset.sky = 'ready';
  root.dataset.skyPlace = place.zone;
  showCaption(place, night);

  if (!reduceMotion) window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', () => {
    resize();
    schedule();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || fixedNight || Date.now() < night.end + 1800000) return;
    night = nightWindow(Date.now(), place.lat, place.lon);
    sunrise = sunAzimuth(night.end);
    aim();
    showCaption(place, night);
    schedule();
  });

  loadImage(stage.dataset.skyMoon)
    .then((image) => {
      moonMap = texture(gl, image);
      schedule();
    })
    .catch(() => {});

  const saveData = navigator.connection?.saveData === true;
  if (!saveData) {
    const big = gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096 && !mobile;
    loadImage(big ? stage.dataset.skyMilkyway : stage.dataset.skyMilkywaySmall)
      .then((image) => {
        milkyWayMap = texture(gl, image, { repeat: true });
        schedule();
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
