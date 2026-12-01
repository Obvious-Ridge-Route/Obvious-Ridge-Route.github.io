import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DEG, julianDate, moonPosition, planetPositions, sunPosition, unitVector } from '../../assets/js/astro.js';
import {
  FALLBACK_PLACE,
  apply,
  cameraMatrix,
  cityName,
  createEphemeris,
  createQualityGovernor,
  hueRotateMatrix,
  multiply,
  parseStars,
  project,
  resolvePlace,
  saturateMatrix,
  scrollToTime,
  sepiaMatrix,
  skyMatrices,
  skyTexCoord,
  starColor,
  transpose,
  viewAzimuth,
  viewTangents,
} from '../../assets/js/sky-math.js';
import { ROOT } from '../helpers.js';

const zones = JSON.parse(readFileSync(join(ROOT, 'assets/sky/zones.json'), 'utf8'));
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label ?? 'value'}: ${actual} is not within ${tolerance} of ${expected}`);

// East, north, up for a direction at this azimuth and altitude.
const local = (az, alt) => [Math.cos(alt * DEG) * Math.sin(az * DEG), Math.cos(alt * DEG) * Math.cos(az * DEG), Math.sin(alt * DEG)];

describe('scrolling through the night', () => {
  const night = { start: 1000, end: 5000 };

  it('maps the top of the page to full darkness and the bottom to sunrise', () => {
    assert.equal(scrollToTime(0, night), 1000);
    assert.equal(scrollToTime(0.5, night), 3000);
    assert.equal(scrollToTime(1, night), 5000);
  });

  it('holds at either end when the page overscrolls', () => {
    assert.equal(scrollToTime(-0.2, night), 1000);
    assert.equal(scrollToTime(1.3, night), 5000);
  });
});

describe('the visitor’s place', () => {
  it('uses the main city of their time zone', () => {
    assert.deepEqual(resolvePlace('America/Chicago', zones), { zone: 'America/Chicago', lat: 41.85, lon: -87.65, city: 'Chicago' });
    assert.equal(resolvePlace('Europe/London', zones).city, 'London');
    assert.ok(resolvePlace('Australia/Sydney', zones).lat < -33);
  });

  it('follows old zone names to the current ones', () => {
    assert.equal(resolvePlace('US/Central', zones).zone, 'America/Chicago');
    assert.equal(resolvePlace('Asia/Calcutta', zones).zone, 'Asia/Kolkata');
  });

  it('falls back to Chicago when the zone is unknown or the data is missing', () => {
    assert.deepEqual(resolvePlace('Mars/Olympus_Mons', zones), FALLBACK_PLACE);
    assert.deepEqual(resolvePlace('', zones), FALLBACK_PLACE);
    assert.deepEqual(resolvePlace('Europe/London', null), FALLBACK_PLACE);
  });

  it('writes city names the way people read them', () => {
    assert.equal(cityName('America/Argentina/Buenos_Aires'), 'Buenos Aires');
    assert.equal(cityName('America/New_York'), 'New York');
  });
});

describe('camera', () => {
  it('puts the horizon on the bottom edge and 75 degrees up at the top', () => {
    const tangents = viewTangents(16 / 10);
    const camera = cameraMatrix(150);
    near(project(apply(camera, local(150, 0)), tangents).y, -1, 1e-9, 'horizon ahead');
    near(project(apply(camera, local(175, 0)), tangents).y, -1, 1e-9, 'horizon to the side');
    near(project(apply(camera, local(150, 75)), tangents).y, 1, 1e-9, 'top edge');
    near(project(apply(camera, local(150, 0)), tangents).x, 0, 1e-9, 'straight ahead');
    assert.ok(project(apply(camera, local(200, 10)), tangents).x > 0, 'larger azimuths are to the right');
    assert.equal(project(apply(camera, local(330, 10)), tangents), null, 'behind the camera');
  });

  it('turns so tonight’s sunrise comes up behind the summit on any screen', () => {
    for (const aspect of [390 / 844, 820 / 1180, 1440 / 900, 2560 / 1080]) {
      for (const summitX of [0.24, 0.66, 0.77]) {
        for (const sunrise of [56, 119, 300]) {
          const tangents = viewTangents(aspect);
          const camera = cameraMatrix(viewAzimuth(sunrise, summitX, tangents));
          const point = project(apply(camera, local(sunrise, 0)), tangents);
          near(point.x, summitX, 1e-9, `x for aspect ${aspect.toFixed(2)}, sunrise ${sunrise}`);
          near(point.y, -1, 1e-9, 'on the horizon');
        }
      }
    }
  });

  it('turns J2000 directions into camera space with a pure rotation', () => {
    const { j2000ToCamera, zenith, camera } = skyMatrices(Date.UTC(2026, 10, 30, 23), { lat: 41.85, lon: -87.65 }, 120);
    const identity = multiply(j2000ToCamera, transpose(j2000ToCamera));
    for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) near(identity[i][j], i === j ? 1 : 0, 1e-9, `row ${i} col ${j}`);
    assert.deepEqual(zenith, apply(camera, [0, 0, 1]));
  });
});

describe('Milky Way map coordinates', () => {
  it('finds the galactic center and Deneb where NASA’s map has them', () => {
    const center = skyTexCoord(266.405, -28.936);
    near(center.u, 0.76, 0.001, 'galactic center u');
    near(center.v, 0.6608, 0.001, 'galactic center v');
    const deneb = skyTexCoord(310.358, 45.28);
    near(deneb.u, 0.6379, 0.001, 'Deneb u');
    near(deneb.v, 0.2484, 0.001, 'Deneb v');
  });

  it('wraps right ascension into one turn of the map', () => {
    for (const ra of [0, 0.01, 180, 359.99]) {
      const { u } = skyTexCoord(ra, 0);
      assert.ok(u >= 0 && u < 1, `u ${u} for ${ra}`);
    }
  });

  it('matches the formula in the data script and the shader', () => {
    const python = readFileSync(join(ROOT, 'scripts/build_sky_data.py'), 'utf8');
    const shader = readFileSync(join(ROOT, 'assets/js/sky.js'), 'utf8');
    assert.match(python, /x = \(\(0\.5 - ra \/ 360\) % 1\) \* width/);
    assert.match(shader, /return vec2\(fract\(0\.5 - ra \/ 360\.0\), \(90\.0 - dec\) \/ 180\.0\);/);
  });
});

describe('star catalog', () => {
  const buffer = readFileSync(join(ROOT, 'assets/sky/stars.bin'));
  const stars = parseStars(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));

  it('starts with Sirius, the brightest star, in the right place', () => {
    near(stars.magnitudes[0], -1.46, 0.05, 'Sirius magnitude');
    const sirius = unitVector(101.287, -16.716);
    const angle = Math.acos(Math.min(1, sirius[0] * stars.directions[0] + sirius[1] * stars.directions[1] + sirius[2] * stars.directions[2])) / DEG;
    assert.ok(angle < 0.02, `Sirius is ${angle.toFixed(4)} degrees off`);
  });

  it('lists stars from brightest to faintest with unit directions', () => {
    for (let i = 1; i < stars.count; i += 1) assert.ok(stars.magnitudes[i] >= stars.magnitudes[i - 1], `star ${i} is out of order`);
    for (let i = 0; i < stars.count; i += 997) {
      near(Math.hypot(stars.directions[i * 3], stars.directions[i * 3 + 1], stars.directions[i * 3 + 2]), 1, 1e-6, `star ${i}`);
    }
  });

  it('refuses a file in the wrong format', () => {
    assert.throws(() => parseStars(new ArrayBuffer(16)), /wrong format/);
  });
});

describe('mountain lighting matrices', () => {
  const identity = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const close = (a, b, label) => a.forEach((row, i) => row.forEach((value, j) => near(value, b[i][j], 1e-9, `${label} [${i}][${j}]`)));

  it('leaves colors alone at the neutral settings, as CSS does', () => {
    close(sepiaMatrix(0), identity, 'sepia(0)');
    close(saturateMatrix(1), identity, 'saturate(1)');
    close(hueRotateMatrix(0), identity, 'hue-rotate(0deg)');
    close(hueRotateMatrix(360), identity, 'hue-rotate(360deg)');
  });

  it('matches the Filter Effects spec at full strength', () => {
    assert.deepEqual(sepiaMatrix(1)[0], [0.393, 0.769, 0.189]);
    for (const row of saturateMatrix(0)) assert.deepEqual(row, [0.213, 0.715, 0.072]);
  });

  it('keeps grays gray through saturate and hue-rotate', () => {
    for (const m of [saturateMatrix(1.7), hueRotateMatrix(-22)]) {
      for (const row of m) near(row[0] + row[1] + row[2], 1, 1e-9, 'row sum');
    }
  });
});

describe('positions through the night', () => {
  const positions = createEphemeris();
  const separation = (a, b) => {
    const [u, v] = [unitVector(a.ra, a.dec), unitVector(b.ra, b.dec)];
    return Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])) / DEG;
  };

  it('stays within a thousandth of a degree of the full calculation', () => {
    for (let ms = Date.UTC(2026, 10, 30, 23); ms < Date.UTC(2026, 11, 1, 13); ms += 7 * 60000 + 13000) {
      const jd = julianDate(ms);
      const got = positions(ms);
      assert.ok(separation(got.sun, sunPosition(jd)) < 1e-3, 'Sun');
      assert.ok(separation(got.moon, moonPosition(jd)) < 1e-3, 'Moon');
      near(got.moon.parallax, moonPosition(jd).parallax, 1e-4, 'Moon parallax');
      planetPositions(jd).forEach((planet, i) => {
        const v = got.planets[i].j2000;
        const angle = Math.acos(Math.min(1, v[0] * planet.j2000[0] + v[1] * planet.j2000[1] + v[2] * planet.j2000[2])) / DEG;
        assert.ok(angle < 1e-3, planet.name);
        near(got.planets[i].magnitude, planet.magnitude, 1e-3, `${planet.name} magnitude`);
      });
    }
  });
});

describe('quality governor', () => {
  const feed = (governor, interval, frames) => {
    let level = governor.level;
    for (let i = 0; i < frames; i += 1) level = governor.frame(interval);
    return level;
  };

  it('keeps full quality on a device that holds the frame rate, even with the odd slow frame', () => {
    const governor = createQualityGovernor();
    for (let i = 0; i < 3000; i += 1) governor.frame(i % 10 === 0 ? 25 : 8.33);
    assert.equal(governor.level, 0);
  });

  it('lowers the cost one level at a time on a device that falls behind', () => {
    const governor = createQualityGovernor();
    feed(governor, 8.33, 120);
    assert.equal(feed(governor, 30, 60), 1);
    assert.equal(feed(governor, 30, 60), 2);
    assert.equal(feed(governor, 30, 600), 3);
  });

  it('counts a 60 Hz display at 60 frames a second as keeping up', () => {
    const governor = createQualityGovernor();
    assert.equal(feed(governor, 16.7, 2000), 0);
  });

  it('treats a steady 30 frames a second as falling behind', () => {
    const governor = createQualityGovernor();
    assert.equal(feed(governor, 33.4, 60), 1);
  });

  it('ignores pauses between scrolls', () => {
    const governor = createQualityGovernor();
    assert.equal(feed(governor, 400, 500), 0);
  });

  it('tries a higher quality again after a long run of on-time frames, waiting longer each time', () => {
    const governor = createQualityGovernor();
    feed(governor, 8.33, 120);
    feed(governor, 30, 60);
    assert.equal(governor.level, 1);
    assert.equal(feed(governor, 8.33, 479), 1);
    assert.equal(feed(governor, 8.33, 1), 0);
    feed(governor, 30, 60);
    assert.equal(governor.level, 1);
    assert.equal(feed(governor, 8.33, 959), 1, 'the second try waits twice as long');
    assert.equal(feed(governor, 8.33, 1), 0);
  });
});

describe('star colors', () => {
  it('runs from blue-white for hot stars to orange for cool ones, never past white', () => {
    const [hotR, , hotB] = starColor(-0.3);
    const [coolR, , coolB] = starColor(1.6);
    assert.ok(hotB > hotR, 'hot stars lean blue');
    assert.ok(coolR > coolB, 'cool stars lean orange');
    for (const bv of [-0.5, 0, 0.65, 1.2, 2.5]) for (const channel of starColor(bv)) assert.ok(channel >= 0 && channel <= 1);
  });
});
