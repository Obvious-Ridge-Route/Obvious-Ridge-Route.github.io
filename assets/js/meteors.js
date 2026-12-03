// Meteors for the night sky: the major annual showers on their real nights and the sporadic
// background, as a schedule of moments that the scrolling sky passes. No DOM or WebGL here,
// so it runs in tests too. README "Night sky" describes how they are shown.

import { DEG, horizontal, julianDate, localSiderealTime, moonIllumination, moonPosition, sunPosition } from './astro.js';
import { smoothstep } from './sky-math.js';

// The International Meteor Organization's working list: activity window and peak in solar
// longitude (J2000, degrees), the radiant at the peak and its drift per degree of solar
// longitude, entry speed (km/s), population index r, and the peak zenithal hourly rate.
// b is the slope of the exponential activity profile, ZHR * 10^(-b * |λ - peak|).
export const SHOWERS = [
  { name: 'Quadrantids', from: 276, to: 291.5, peak: 283.15, ra: 230, dec: 49, dra: 0.8, ddec: -0.2, speed: 41, r: 2.1, zhr: 80, b: 2.5 },
  { name: 'Lyrids', from: 24.5, to: 40, peak: 32.32, ra: 271, dec: 34, dra: 1.1, ddec: 0, speed: 49, r: 2.1, zhr: 18, b: 0.22 },
  { name: 'Eta Aquariids', from: 29, to: 67, peak: 45.5, ra: 338, dec: -1, dra: 0.9, ddec: 0.4, speed: 66, r: 2.4, zhr: 50, b: 0.08 },
  { name: 'Southern Delta Aquariids', from: 110, to: 150, peak: 127, ra: 340, dec: -16, dra: 0.8, ddec: 0.2, speed: 41, r: 2.5, zhr: 25, b: 0.09 },
  { name: 'Perseids', from: 115, to: 151, peak: 140, ra: 48, dec: 58, dra: 1.4, ddec: 0.2, speed: 59, r: 2.2, zhr: 100, b: 0.25 },
  { name: 'Orionids', from: 189, to: 225, peak: 208, ra: 95, dec: 16, dra: 0.7, ddec: 0.1, speed: 66, r: 2.5, zhr: 20, b: 0.12 },
  { name: 'Leonids', from: 224, to: 248, peak: 235.27, ra: 152, dec: 22, dra: 0.7, ddec: -0.4, speed: 71, r: 2.5, zhr: 15, b: 0.55 },
  { name: 'Geminids', from: 252, to: 268, peak: 262.2, ra: 112, dec: 33, dra: 1.0, ddec: -0.15, speed: 35, r: 2.6, zhr: 150, b: 0.5 },
  { name: 'Ursids', from: 265, to: 274, peak: 270.7, ra: 217, dec: 76, dra: 0, ddec: 0, speed: 33, r: 3.0, zhr: 10, b: 0.6 },
];

// Under a dark sky about seven sporadic meteors an hour; a visitor sees about one in nine of
// them and one in twenty of a shower's, so an ordinary night shows about ten over the page
// and a strong shower several times that.
const SPORADIC_RATE = 7;
const SPORADIC_SHARE = 0.11;
const SHOWER_SHARE = 0.05;
const SPORADIC_R = 2.8;
const STEP_MS = 120000;
const SKY_STEP_MS = 600000;

// The Sun's longitude brought back to the J2000 equinox that shower peaks are listed in.
export function solarLongitude(jd) {
  return (sunPosition(jd).longitude - 1.397 * ((jd - 2451545) / 36525) + 360) % 360;
}

const signedDegrees = (a, b) => ((a - b + 540) % 360) - 180;

// A shower's zenithal hourly rate at a solar longitude: none outside its activity window.
export function showerRate(shower, lambda) {
  if (lambda < shower.from || lambda > shower.to) return 0;
  return shower.zhr * 10 ** (-shower.b * Math.abs(signedDegrees(lambda, shower.peak)));
}

export function radiant(shower, lambda) {
  const days = signedDegrees(lambda, shower.peak);
  return { ra: (shower.ra + shower.dra * days + 360) % 360, dec: shower.dec + shower.ddec * days };
}

// A seed from text, and a small deterministic random number generator (mulberry32).
export function seedFor(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(mean, rand) {
  const limit = Math.exp(-mean);
  let count = 0;
  for (let product = rand(); product > limit; product *= rand()) count += 1;
  return count;
}

// How dark the sky is for meteors: none once the Sun is within 10 degrees of the horizon, and
// fewer under moonlight, which hides the faint ones (by the population index r).
function skyAt(ms, place) {
  const jd = julianDate(ms);
  const lst = localSiderealTime(jd, place.lon);
  const sun = sunPosition(jd);
  const moon = moonPosition(jd);
  const moonAlt = horizontal(moon.ra, moon.dec, lst, place.lat).alt;
  const moonSky = moonIllumination(sun, moon).fraction * smoothstep(0, 25, moonAlt);
  return { at: ms, dark: 1 - smoothstep(-18, -10, horizontal(sun.ra, sun.dec, lst, place.lat).alt), lost: 1.6 * moonSky };
}

// Magnitudes from -3 to 4.5, each magnitude r times as common as the one brighter.
function meteor(ms, showerIndex, rand) {
  const shower = SHOWERS[showerIndex];
  const r = shower?.r ?? SPORADIC_R;
  const [lo, hi] = [r ** -3, r ** 4.5];
  const magnitude = Math.log(lo + rand() * (hi - lo)) / Math.log(r);
  return {
    ms,
    shower: shower ? showerIndex : -1,
    u: (rand() * 2 - 1) * 0.85,
    v: rand() * 1.05 - 0.15,
    angle: rand() * 2 * Math.PI,
    length: (8 + rand() * 14) * DEG,
    magnitude,
    duration: 0.35 + 20 / (shower?.speed ?? 40) + (magnitude < 0 ? 0.2 : 0),
  };
}

// Every meteor of a night, sorted by time. `night` is { start, end } in ms and `place` has
// lat and lon. The same night and seed always give the same meteors.
export function meteorSchedule(night, place, seed) {
  const rand = random(seed);
  const events = [];
  let sky = null;
  for (let t = night.start; t < night.end; t += STEP_MS) {
    if (!sky || t - sky.at >= SKY_STEP_MS) sky = skyAt(t, place);
    if (sky.dark <= 0) continue;
    const jd = julianDate(t);
    const lst = localSiderealTime(jd, place.lon);
    const lambda = solarLongitude(jd);
    const lateness = (t - night.start) / (night.end - night.start);
    const rates = [[-1, SPORADIC_RATE * SPORADIC_SHARE * (0.75 + 0.5 * lateness) * SPORADIC_R ** -sky.lost]];
    SHOWERS.forEach((shower, index) => {
      const zhr = showerRate(shower, lambda);
      if (zhr <= 0) return;
      const { ra, dec } = radiant(shower, lambda);
      const alt = horizontal(ra, dec, lst, place.lat).alt;
      if (alt > 0) rates.push([index, zhr * Math.sin(alt * DEG) * SHOWER_SHARE * shower.r ** -sky.lost]);
    });
    for (const [index, perHour] of rates) {
      for (let n = poisson((perHour * sky.dark * STEP_MS) / 3600000, rand); n > 0; n -= 1) {
        events.push(meteor(t + rand() * STEP_MS, index, rand));
      }
    }
  }
  return events.sort((a, b) => a.ms - b.ms);
}

// The meteors whose moment lies between two sky times, in either direction, brightest first.
export function crossedMeteors(events, fromMs, toMs, max) {
  const [lo, hi] = fromMs < toMs ? [fromMs, toMs] : [toMs, fromMs];
  let first = 0;
  for (let last = events.length; first < last; ) {
    const mid = (first + last) >> 1;
    if (events[mid].ms <= lo) first = mid + 1;
    else last = mid;
  }
  const found = [];
  for (let i = first; i < events.length && events[i].ms <= hi; i += 1) found.push(events[i]);
  return found.sort((a, b) => a.magnitude - b.magnitude).slice(0, max);
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));

// A meteor's start and end as camera-space directions, centered where it appears on screen.
// A shower meteor travels away from its radiant along a great circle, shorter near the
// radiant as perspective makes it; a sporadic one crosses at its own angle.
export function meteorPath(event, tangents, radiantCamera = null) {
  const p = unit([event.u * tangents[0], event.v * tangents[1], 1]);
  let along;
  let half = event.length / 2;
  if (radiantCamera) {
    const cos = Math.min(1, Math.max(-1, dot(p, radiantCamera)));
    const theta = Math.acos(cos);
    if (theta < 2 * DEG) return null;
    const away = unit(add(p, scale(radiantCamera, -cos)));
    along = add(scale(radiantCamera, -Math.sin(theta)), scale(away, cos));
    half = Math.min(half * Math.max(0.3, Math.sin(theta)), theta * 0.8);
  } else {
    const side = unit(cross(p, [0, 1, 0]));
    const up = cross(side, p);
    along = add(scale(side, Math.cos(event.angle)), scale(up, Math.sin(event.angle)));
  }
  return {
    start: add(scale(p, Math.cos(half)), scale(along, -Math.sin(half))),
    end: add(scale(p, Math.cos(half)), scale(along, Math.sin(half))),
  };
}

// A direction part of the way along a meteor's path.
export function alongPath(path, t) {
  return unit(add(scale(path.start, 1 - t), scale(path.end, t)));
}
