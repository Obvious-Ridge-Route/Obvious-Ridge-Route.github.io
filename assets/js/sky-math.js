// Camera, projection, and lookups for the night sky. Pure functions shared by the renderer
// (sky.js) and the tests; the shaders in sky.js repeat skyTexCoord() and the projection.

import {
  DEG,
  julianDate,
  localSiderealTime,
  moonPosition,
  planetPositions,
  precessionMatrix,
  raDec,
  sunPosition,
  unitVector,
  wrap360,
} from './astro.js';

// The horizon runs along the bottom edge of every screen and the top edge is 75 degrees up,
// so the camera tilts up by half of that. A rectilinear view keeps the horizon straight.
export const VERTICAL_FOV = 75;
export const PITCH = VERTICAL_FOV / 2;
export const FALLBACK_PLACE = { zone: 'America/Chicago', lat: 41.85, lon: -87.65, city: 'Chicago' };

export const multiply = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
export const transpose = (m) => [0, 1, 2].map((i) => [m[0][i], m[1][i], m[2][i]]);
export const apply = (m, [x, y, z]) => [0, 1, 2].map((i) => m[i][0] * x + m[i][1] * y + m[i][2] * z);
export const smoothstep = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

// Equator of date to local east, north, up, for local sidereal time `lst` and latitude `lat`.
export function horizonMatrix(lst, lat) {
  const [st, ct, sp, cp] = [Math.sin(lst * DEG), Math.cos(lst * DEG), Math.sin(lat * DEG), Math.cos(lat * DEG)];
  return [
    [-st, ct, 0],
    [-sp * ct, -sp * st, cp],
    [cp * ct, cp * st, sp],
  ];
}

// Local east, north, up to camera right, up, and forward, looking toward `azimuth`
// (degrees from north through east) and tilted up by `pitch`.
export function cameraMatrix(azimuth, pitch = PITCH) {
  const [sa, ca, sp, cp] = [Math.sin(azimuth * DEG), Math.cos(azimuth * DEG), Math.sin(pitch * DEG), Math.cos(pitch * DEG)];
  return [
    [ca, -sa, 0],
    [-sa * sp, -ca * sp, cp],
    [sa * cp, ca * cp, sp],
  ];
}

// Face tonight's sunrise, turned so the Sun comes up behind the summit at screen position
// `summitX` (-1 to 1 across), with `tangents` from viewTangents(). The stars, the Moon, and
// the Sun then rise from behind the ridge as the page scrolls.
export function viewAzimuth(sunriseAzimuth, summitX, tangents, pitch = PITCH) {
  return wrap360(sunriseAzimuth - Math.atan(summitX * tangents[0] * Math.cos(pitch * DEG)) / DEG);
}

// The rotations for one moment and place, looking toward `azimuth`: J2000 directions (the
// star catalog and the Milky Way map) and directions of date (Sun, Moon) into camera space.
export function skyMatrices(ms, place, azimuth) {
  const jd = julianDate(ms);
  const lst = localSiderealTime(jd, place.lon);
  const horizon = horizonMatrix(lst, place.lat);
  const camera = cameraMatrix(azimuth);
  const dateToCamera = multiply(camera, horizon);
  const j2000ToCamera = multiply(dateToCamera, precessionMatrix(jd));
  const zenith = apply(camera, [0, 0, 1]);
  return { jd, lst, camera, horizon, dateToCamera, j2000ToCamera, zenith };
}

// Tangents of the half field of view across and up, for a screen of this aspect ratio.
export function viewTangents(aspect, vfov = VERTICAL_FOV) {
  const up = Math.tan((vfov / 2) * DEG);
  return [up * aspect, up];
}

// A camera-space direction on screen, from -1 to 1 across and up, or null behind the camera.
export function project([x, y, z], tangents) {
  if (z <= 1e-6) return null;
  return { x: x / z / tangents[0], y: y / z / tangents[1] };
}

// Where a J2000 direction falls on NASA's Milky Way map, which is centered on 0h with right
// ascension increasing to the left: u across and v down, both 0 to 1.
// Keep in step with skyTexCoord() in the sky shader and sky_pixel() in scripts/build_sky_data.py.
export function skyTexCoord(ra, dec) {
  return { u: (((0.5 - ra / 360) % 1) + 1) % 1, v: (90 - dec) / 180 };
}

export const scrollToTime = (progress, night) => night.start + Math.min(1, Math.max(0, progress)) * (night.end - night.start);

export const cityName = (zone) => zone.split('/').pop().replaceAll('_', ' ');

// The visitor's place from their time zone's main city, or Chicago if it is unknown.
export function resolvePlace(zone, data) {
  if (!zone || !data?.zones) return FALLBACK_PLACE;
  const name = data.zones[zone] ? zone : data.links?.[zone];
  const coords = name && data.zones[name];
  if (!coords) return FALLBACK_PLACE;
  return { zone: name, lat: coords[0], lon: coords[1], city: cityName(name) };
}

// Star colors by B-V index, from blue-white to orange, interpolated.
const STAR_COLORS = [
  [-0.4, [0.63, 0.71, 1.0]], [-0.2, [0.7, 0.77, 1.0]], [0.0, [0.8, 0.85, 1.0]], [0.2, [0.9, 0.92, 1.0]],
  [0.4, [1.0, 0.98, 0.96]], [0.6, [1.0, 0.94, 0.86]], [0.8, [1.0, 0.89, 0.76]], [1.0, [1.0, 0.85, 0.68]],
  [1.2, [1.0, 0.8, 0.6]], [1.5, [1.0, 0.74, 0.5]], [2.0, [1.0, 0.65, 0.38]],
];
const TINT = 0.5; // photographs show stars nearly white, with only a hint of their color

export function starColor(bv) {
  let i = 0;
  while (i < STAR_COLORS.length - 2 && bv > STAR_COLORS[i + 1][0]) i += 1;
  const [b0, c0] = STAR_COLORS[i];
  const [b1, c1] = STAR_COLORS[i + 1];
  const t = Math.min(1, Math.max(0, (bv - b0) / (b1 - b0)));
  return c0.map((value, k) => 1 - TINT * (1 - (value + t * (c1[k] - value))));
}

// The CSS filter functions as 3x3 matrices on sRGB values (Filter Effects Level 1), so the
// canvas can light the mountain exactly as `filter: sepia() saturate() hue-rotate()` did.
export function sepiaMatrix(amount) {
  const s = 1 - Math.min(1, Math.max(0, amount));
  return [
    [0.393 + 0.607 * s, 0.769 - 0.769 * s, 0.189 - 0.189 * s],
    [0.349 - 0.349 * s, 0.686 + 0.314 * s, 0.168 - 0.168 * s],
    [0.272 - 0.272 * s, 0.534 - 0.534 * s, 0.131 + 0.869 * s],
  ];
}

export function saturateMatrix(amount) {
  const s = Math.max(0, amount);
  return [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
  ];
}

export function hueRotateMatrix(degrees) {
  const [c, s] = [Math.cos(degrees * DEG), Math.sin(degrees * DEG)];
  return [
    [0.213 + 0.787 * c - 0.213 * s, 0.715 - 0.715 * c - 0.715 * s, 0.072 - 0.072 * c + 0.928 * s],
    [0.213 - 0.213 * c + 0.143 * s, 0.715 + 0.285 * c + 0.14 * s, 0.072 - 0.072 * c - 0.283 * s],
    [0.213 - 0.213 * c - 0.787 * s, 0.715 - 0.715 * c + 0.715 * s, 0.072 + 0.928 * c + 0.072 * s],
  ];
}

// Sun, Moon, and planet positions on a two-minute grid across the night, interpolated in
// between, so a frame costs a few multiplications instead of the full series. The Moon moves
// about 0.02 degrees in one step, far below a pixel.
export function createEphemeris(stepMs = 120000) {
  const cache = new Map();
  const sample = (index) => {
    let entry = cache.get(index);
    if (!entry) {
      const jd = julianDate(index * stepMs);
      const sun = sunPosition(jd);
      const moon = moonPosition(jd);
      entry = { sun: unitVector(sun.ra, sun.dec), sunDistance: sun.distance, moon: unitVector(moon.ra, moon.dec), moonDistance: moon.distance, moonParallax: moon.parallax, planets: planetPositions(jd) };
      if (cache.size > 64) cache.clear();
      cache.set(index, entry);
    }
    return entry;
  };
  const blend = (a, b, t) => {
    const v = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const length = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / length, v[1] / length, v[2] / length];
  };
  const mix = (a, b, t) => a + (b - a) * t;
  return function positions(ms) {
    const index = Math.floor(ms / stepMs);
    const t = ms / stepMs - index;
    const [a, b] = [sample(index), sample(index + 1)];
    return {
      sun: { ...raDec(blend(a.sun, b.sun, t)), distance: mix(a.sunDistance, b.sunDistance, t) },
      moon: { ...raDec(blend(a.moon, b.moon, t)), distance: mix(a.moonDistance, b.moonDistance, t), parallax: mix(a.moonParallax, b.moonParallax, t) },
      planets: a.planets.map((planet, i) => ({ name: planet.name, j2000: blend(planet.j2000, b.planets[i].j2000, t), magnitude: mix(planet.magnitude, b.planets[i].magnitude, t) })),
    };
  };
}

// Lowers drawing cost only on devices that can't keep up. A frame is late when it takes over
// 1.6 times the display's frame time (at most 1/60 s). When three quarters of the last 60
// scrolling frames are late, the level rises: 0 draws everything at full resolution, 1 draws
// the twilight and Milky Way at half resolution, and 2 and 3 lower the pixel ratio. After 480
// on-time frames in a row it tries one level lower, and each later try waits twice as long,
// so it never flickers between levels.
export function createQualityGovernor({ maxLevel = 3, window: size = 60 } = {}) {
  let level = 0;
  let patience = 1;
  let onTime = 0;
  let lateCount = 0;
  const late = [];
  const intervals = [];
  const restart = () => {
    late.length = 0;
    lateCount = 0;
    onTime = 0;
  };
  return {
    get level() {
      return level;
    },
    frame(interval) {
      if (!(interval > 0) || interval > 100) return level;
      intervals.push(interval);
      if (intervals.length > 120) intervals.shift();
      const display = Math.min(1000 / 60, Math.min(...intervals));
      const isLate = interval > display * 1.6;
      late.push(isLate);
      lateCount += isLate ? 1 : 0;
      if (late.length > size) lateCount -= late.shift() ? 1 : 0;
      onTime = isLate ? 0 : onTime + 1;
      if (late.length === size && lateCount >= size * 0.75 && level < maxLevel) {
        level += 1;
        restart();
      } else if (level > 0 && onTime >= 480 * patience) {
        level -= 1;
        patience *= 2;
        restart();
      }
      return level;
    },
  };
}

// Ripples (ripples.js) need WebGL 2 and half-float render targets, and stay off for visitors
// who ask for less motion or less data.
export function ripplesAllowed({ webgl2, floatTargets, reduceMotion, saveData }) {
  return Boolean(webgl2 && floatTargets && !reduceMotion && !saveData);
}

// stars.bin from scripts/build_sky_data.py: J2000 unit vectors, magnitudes, and colors.
export function parseStars(buffer) {
  const bytes = new Uint8Array(buffer);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'STAR') throw new Error('stars.bin has the wrong format');
  const view = new DataView(buffer);
  const count = view.getUint32(8, true);
  const directions = new Float32Array(count * 3);
  const magnitudes = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const offset = 12 + i * 6;
    const ra = (view.getUint16(offset, true) / 65536) * 360 * DEG;
    const dec = (view.getInt16(offset + 2, true) / 32767) * 90 * DEG;
    directions.set([Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)], i * 3);
    magnitudes[i] = view.getUint8(offset + 4) / 25 - 2;
    colors.set(starColor(view.getUint8(offset + 5) / 100 - 0.5), i * 3);
  }
  return { count, directions, magnitudes, colors };
}
