// Positions of the Sun, Moon, planets, and stars for the night sky behind the ridge.
// Pure functions, accurate to a few hundredths of a degree for the Sun, about a tenth for
// the Moon, and a fraction of a degree for the planets between 1800 and 2050, which is far
// finer than a pixel at screen scale. Tested against astronomy-engine in tests/unit.
//
// Angles are degrees unless a name says otherwise. Right ascension and declination are
// referred to the mean equator and equinox of the date, except where marked J2000.

export const DEG = Math.PI / 180;
const J2000 = 2451545.0;
const OBLIQUITY_J2000 = 23.43928 * DEG;

const sin = (deg) => Math.sin(deg * DEG);
const cos = (deg) => Math.cos(deg * DEG);
export const wrap360 = (deg) => ((deg % 360) + 360) % 360;
const wrap180 = (deg) => wrap360(deg + 180) - 180;

export const julianDate = (ms) => ms / 86400000 + 2440587.5;
const centuries = (jd) => (jd - J2000) / 36525;

// Greenwich mean sidereal time (Meeus 12.4).
export function siderealTime(jd) {
  const t = centuries(jd);
  return wrap360(280.46061837 + 360.98564736629 * (jd - J2000) + 0.000387933 * t * t - (t * t * t) / 38710000);
}

// Rotation from J2000 to the mean equator of date (IAU 1976 precession, Meeus 21.2).
export function precessionMatrix(jd) {
  const t = centuries(jd);
  const arcsec = DEG / 3600;
  const zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t * t * t) * arcsec;
  const z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t * t * t) * arcsec;
  const theta = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t * t * t) * arcsec;
  const [cz, sz, cZ, sZ, ct, st] = [Math.cos(zeta), Math.sin(zeta), Math.cos(z), Math.sin(z), Math.cos(theta), Math.sin(theta)];
  return [
    [cz * ct * cZ - sz * sZ, -sz * ct * cZ - cz * sZ, -st * cZ],
    [cz * ct * sZ + sz * cZ, -sz * ct * sZ + cz * cZ, -st * sZ],
    [cz * st, -sz * st, ct],
  ];
}

export const unitVector = (ra, dec) => [cos(dec) * cos(ra), cos(dec) * sin(ra), sin(dec)];

export function raDec([x, y, z]) {
  const r = Math.hypot(x, y, z);
  return { ra: wrap360(Math.atan2(y, x) / DEG), dec: Math.asin(z / r) / DEG };
}

export const applyMatrix = (m, [x, y, z]) => [
  m[0][0] * x + m[0][1] * y + m[0][2] * z,
  m[1][0] * x + m[1][1] * y + m[1][2] * z,
  m[2][0] * x + m[2][1] * y + m[2][2] * z,
];

function nutation(t) {
  const omega = 125.04452 - 1934.136261 * t;
  const sunMean = 280.4665 + 36000.7698 * t;
  const moonMean = 218.3165 + 481267.8813 * t;
  const longitude = (-17.2 * sin(omega) - 1.32 * sin(2 * sunMean) - 0.23 * sin(2 * moonMean) + 0.21 * sin(2 * omega)) / 3600;
  const obliquity = 23.439291 - 0.0130042 * t + (9.2 * cos(omega) + 0.57 * cos(2 * sunMean) + 0.1 * cos(2 * moonMean) - 0.09 * cos(2 * omega)) / 3600;
  return { longitude, obliquity };
}

function eclipticToEquatorial(lambda, beta, epsilon) {
  const ra = Math.atan2(sin(lambda) * cos(epsilon) - Math.tan(beta * DEG) * sin(epsilon), cos(lambda)) / DEG;
  const dec = Math.asin(sin(beta) * cos(epsilon) + cos(beta) * sin(epsilon) * sin(lambda)) / DEG;
  return { ra: wrap360(ra), dec };
}

// The Sun, apparent, with its distance in astronomical units (Meeus chapter 25).
export function sunPosition(jd) {
  const t = centuries(jd);
  const l0 = 280.46646 + 36000.76983 * t + 0.0003032 * t * t;
  const m = 357.52911 + 35999.05029 * t - 0.0001537 * t * t;
  const e = 0.016708634 - 0.000042037 * t - 0.0000001267 * t * t;
  const c = (1.914602 - 0.004817 * t - 0.000014 * t * t) * sin(m) + (0.019993 - 0.000101 * t) * sin(2 * m) + 0.000289 * sin(3 * m);
  const trueLongitude = l0 + c;
  const anomaly = m + c;
  const distance = (1.000001018 * (1 - e * e)) / (1 + e * cos(anomaly));
  const { longitude: dPsi, obliquity } = nutation(t);
  const lambda = trueLongitude - 0.00569 + dPsi;
  return { ...eclipticToEquatorial(lambda, 0, obliquity), distance, longitude: wrap360(lambda) };
}

// The Moon's main periodic terms (Meeus tables 47.A and 47.B, largest first).
// Columns: D, M, M', F, longitude (1e-6 degrees), distance (1e-3 km).
const MOON_LR = [
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111], [2, 0, 0, 0, 658314, -2955968],
  [0, 0, 2, 0, 213618, -569925], [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138], [2, 0, 1, 0, 53322, -170733],
  [2, -1, 0, 0, 45758, -204586], [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321], [0, 0, 1, 2, -12528, 0],
  [0, 0, 1, -2, 10980, 79661], [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208], [2, 1, 0, 0, -6766, 30824],
  [1, 0, -1, 0, -5163, -8379], [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831],
  [2, 0, 2, 0, 3994, -10445], [4, 0, 0, 0, 3861, -11650], [2, 0, -3, 0, 3665, 14403],
  [0, 1, -2, 0, -2689, -7003], [2, 0, -1, 2, -2602, 0], [2, -1, -2, 0, 2390, 10056],
  [1, 0, 1, 0, -2348, 6322], [2, -2, 0, 0, 2236, -9884],
];
// Columns: D, M, M', F, latitude (1e-6 degrees).
const MOON_B = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237],
  [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198],
  [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324],
  [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463], [2, -1, 0, 1, 2211],
  [2, -1, -1, -1, 2065], [0, 1, -1, -1, -1870], [4, 0, -1, -1, 1828], [0, 1, 0, 1, -1794],
  [0, 0, 0, 3, -1749], [0, 1, -1, 1, -1565], [1, 0, 0, 1, -1491], [0, 1, 1, 1, -1475],
  [0, 1, 1, -1, -1410], [0, 1, 0, -1, -1344], [1, 0, 0, -1, -1335], [0, 0, 3, 1, 1107],
  [4, 0, 0, -1, 1021], [4, 0, -1, 1, 833],
];

// The Moon, geocentric and apparent, with its distance in km (Meeus chapter 47).
export function moonPosition(jd) {
  const t = centuries(jd);
  const lp = 218.3164477 + 481267.88123421 * t - 0.0015786 * t * t + (t * t * t) / 538841;
  const d = 297.8501921 + 445267.1114034 * t - 0.0018819 * t * t + (t * t * t) / 545868;
  const m = 357.5291092 + 35999.0502909 * t - 0.0001536 * t * t;
  const mp = 134.9633964 + 477198.8675055 * t + 0.0087414 * t * t + (t * t * t) / 69699;
  const f = 93.272095 + 483202.0175233 * t - 0.0036539 * t * t - (t * t * t) / 3526000;
  const e = 1 - 0.002516 * t - 0.0000074 * t * t;
  const a1 = 119.75 + 131.849 * t;
  const a2 = 53.09 + 479264.29 * t;
  const a3 = 313.45 + 481266.484 * t;
  const eccentricity = (mTerm) => (mTerm === 0 ? 1 : Math.abs(mTerm) === 1 ? e : e * e);

  let sumL = 3958 * sin(a1) + 1962 * sin(lp - f) + 318 * sin(a2);
  let sumR = 0;
  for (const [cd, cm, cmp, cf, l, r] of MOON_LR) {
    const arg = cd * d + cm * m + cmp * mp + cf * f;
    sumL += l * eccentricity(cm) * sin(arg);
    sumR += r * eccentricity(cm) * cos(arg);
  }
  let sumB = -2235 * sin(lp) + 382 * sin(a3) + 175 * sin(a1 - f) + 175 * sin(a1 + f) + 127 * sin(lp - mp) - 115 * sin(lp + mp);
  for (const [cd, cm, cmp, cf, b] of MOON_B) {
    sumB += b * eccentricity(cm) * sin(cd * d + cm * m + cmp * mp + cf * f);
  }
  const { longitude: dPsi, obliquity } = nutation(t);
  const lambda = lp + sumL / 1e6 + dPsi;
  const beta = sumB / 1e6;
  const distance = 385000.56 + sumR / 1000;
  return { ...eclipticToEquatorial(lambda, beta, obliquity), distance, parallax: Math.asin(6378.14 / distance) / DEG };
}

// JPL approximate Keplerian elements, 1800 to 2050 (Standish, table 1): a (au), e, I,
// mean longitude L, longitude of perihelion, longitude of the node, then rates per century.
const PLANETS = {
  mercury: [[0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593], [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  venus: [[0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255], [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]],
  earth: [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0]],
  mars: [[1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
};

// Apparent magnitude: an absolute term plus a phase-angle curve (Meeus 41.1).
const MAGNITUDE = {
  mercury: (i) => -0.42 + 0.038 * i - 0.000273 * i * i + 0.000002 * i * i * i,
  venus: (i) => -4.4 + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i * i * i,
  mars: (i) => -1.52 + 0.016 * i,
  jupiter: (i) => -9.4 + 0.005 * i,
  saturn: () => -8.88,
};

function heliocentric(name, t) {
  const [base, rate] = PLANETS[name];
  const [a, e, inc, meanLong, periLong, node] = base.map((value, i) => value + rate[i] * t);
  const perihelion = periLong - node;
  const meanAnomaly = wrap180(meanLong - periLong) * DEG;
  let ecc = meanAnomaly + e * Math.sin(meanAnomaly);
  for (let i = 0; i < 6; i += 1) ecc -= (ecc - e * Math.sin(ecc) - meanAnomaly) / (1 - e * Math.cos(ecc));
  const xp = a * (Math.cos(ecc) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(ecc);
  const [co, so, cn, sn, ci, si] = [cos(perihelion), sin(perihelion), cos(node), sin(node), cos(inc), sin(inc)];
  const x = (co * cn - so * sn * ci) * xp + (-so * cn - co * sn * ci) * yp;
  const y = (co * sn + so * cn * ci) * xp + (-so * sn + co * cn * ci) * yp;
  const z = so * si * xp + co * si * yp;
  // J2000 ecliptic to J2000 equator.
  return [x, Math.cos(OBLIQUITY_J2000) * y - Math.sin(OBLIQUITY_J2000) * z, Math.sin(OBLIQUITY_J2000) * y + Math.cos(OBLIQUITY_J2000) * z];
}

export const PLANET_NAMES = ['mercury', 'venus', 'mars', 'jupiter', 'saturn'];

// Geocentric J2000 directions, magnitudes, and distances of the naked-eye planets.
export function planetPositions(jd) {
  const t = centuries(jd);
  const earth = heliocentric('earth', t);
  const sunDistance = Math.hypot(...earth);
  return PLANET_NAMES.map((name) => {
    const planet = heliocentric(name, t);
    const geo = planet.map((value, i) => value - earth[i]);
    const r = Math.hypot(...planet);
    const delta = Math.hypot(...geo);
    const phase = Math.acos(Math.max(-1, Math.min(1, (r * r + delta * delta - sunDistance * sunDistance) / (2 * r * delta)))) / DEG;
    return { name, j2000: geo.map((value) => value / delta), magnitude: MAGNITUDE[name](phase) + 5 * Math.log10(r * delta), distance: delta };
  });
}

// Altitude and azimuth (from north through east) for an observer.
export function horizontal(ra, dec, lst, lat) {
  const hourAngle = lst - ra;
  const alt = Math.asin(sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(hourAngle)) / DEG;
  const az = Math.atan2(-cos(dec) * sin(hourAngle), sin(dec) * cos(lat) - cos(dec) * sin(lat) * cos(hourAngle)) / DEG;
  return { alt, az: wrap360(az) };
}

// Atmospheric refraction to add to a true altitude (Saemundsson), in degrees.
export function refraction(alt) {
  if (alt < -1.5) return 0;
  const h = Math.max(alt, -1);
  return 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG) / 60;
}

export const localSiderealTime = (jd, lon) => wrap360(siderealTime(jd) + lon);

export function sunAltitude(ms, lat, lon) {
  const jd = julianDate(ms);
  const sun = sunPosition(jd);
  return horizontal(sun.ra, sun.dec, localSiderealTime(jd, lon), lat).alt;
}

// The Moon's lit fraction, and the angle between the Sun and the Earth seen from the Moon.
export function moonIllumination(sun, moon) {
  const s = unitVector(sun.ra, sun.dec);
  const m = unitVector(moon.ra, moon.dec);
  const elongation = Math.acos(Math.max(-1, Math.min(1, s[0] * m[0] + s[1] * m[1] + s[2] * m[2])));
  const sunKm = sun.distance * 149597870.7;
  const phaseAngle = Math.atan2(sunKm * Math.sin(elongation), moon.distance - sunKm * Math.cos(elongation));
  return { fraction: (1 + Math.cos(phaseAngle)) / 2, phaseAngle: phaseAngle / DEG };
}

// Night window ---------------------------------------------------------------------------

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
export const SUNRISE_ALTITUDE = -0.833; // the top of the Sun's disk on the horizon, with refraction
export const FULL_DARK = -18;

function crossing(f, t0, t1, target) {
  let [a, b] = [t0, t1];
  const rising = f(t1) > f(t0);
  for (let i = 0; i < 30 && b - a > 1000; i += 1) {
    const mid = (a + b) / 2;
    if (f(mid) > target === rising) b = mid;
    else a = mid;
  }
  return (a + b) / 2;
}

function extremum(f, t0, t1, lowest) {
  let [a, b] = [t0, t1];
  for (let i = 0; i < 60 && b - a > MINUTE; i += 1) {
    const m1 = a + (b - a) / 3;
    const m2 = b - (b - a) / 3;
    if (f(m1) < f(m2) === lowest) b = m2;
    else a = m1;
  }
  return (a + b) / 2;
}

// Tonight, as the page shows it: from full darkness (or the darkest moment, on nights
// that never get fully dark) to sunrise (or the Sun's highest point, where it doesn't
// rise). Before today's sunrise it is the night now ending; after it, the coming night.
export function nightWindow(nowMs, lat, lon) {
  const altitude = (ms) => sunAltitude(ms, lat, lon);
  const step = 20 * MINUTE;
  const samples = [];
  for (let ms = nowMs - 30 * HOUR; ms <= nowMs + 36 * HOUR; ms += step) samples.push([ms, altitude(ms)]);

  const minima = [];
  for (let i = 1; i < samples.length - 1; i += 1) {
    if (samples[i][1] <= samples[i - 1][1] && samples[i][1] < samples[i + 1][1]) {
      minima.push(extremum(altitude, samples[i - 1][0], samples[i + 1][0], true));
    }
  }
  const sunUp = altitude(nowMs) > SUNRISE_ALTITUDE;
  // The night whose darkest moment is nearest now, or the next one if the Sun is up.
  const midnight = sunUp
    ? minima.find((ms) => ms > nowMs) ?? minima[minima.length - 1]
    : minima.reduce((best, ms) => (Math.abs(ms - nowMs) < Math.abs(best - nowMs) ? ms : best), minima[0]);
  const lowest = altitude(midnight);

  let start = midnight;
  let kind = 'bright';
  if (lowest < FULL_DARK) {
    let t = midnight;
    while (altitude(t - step) < FULL_DARK && t > midnight - 16 * HOUR) t -= step;
    start = crossing(altitude, t - step, t, FULL_DARK);
    kind = 'dark';
  }
  if (lowest > SUNRISE_ALTITUDE) kind = 'midnight-sun';

  let end = null;
  for (let t = midnight; t < midnight + 20 * HOUR; t += step) {
    if (altitude(t) < SUNRISE_ALTITUDE && altitude(t + step) >= SUNRISE_ALTITUDE) {
      end = crossing(altitude, t, t + step, SUNRISE_ALTITUDE);
      break;
    }
  }
  if (end === null) {
    end = extremum(altitude, midnight + 2 * HOUR, midnight + 22 * HOUR, false);
    if (kind !== 'midnight-sun') kind = 'polar-night';
  }
  return { start, end, midnight, kind };
}
