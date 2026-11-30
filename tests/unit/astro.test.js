import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import {
  DEG,
  applyMatrix,
  horizontal,
  julianDate,
  localSiderealTime,
  moonIllumination,
  moonPosition,
  nightWindow,
  planetPositions,
  precessionMatrix,
  raDec,
  refraction,
  sunAltitude,
  sunPosition,
  unitVector,
} from '../../assets/js/astro.js';

// astronomy-engine's ES module build does not load in Node; its CommonJS build does.
const Astronomy = createRequire(import.meta.url)('astronomy-engine');

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Every 97 days from 2000 to 2050, so the samples drift through the seasons and the Moon's cycle.
const DATES = [];
for (let ms = Date.UTC(2000, 0, 1, 3); ms < Date.UTC(2050, 0, 1); ms += 97 * DAY) DATES.push(ms);

function separation(a, b) {
  const [u, v] = [unitVector(a.ra, a.dec), unitVector(b.ra, b.dec)];
  return Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])) / DEG;
}

// Apparent geocentric right ascension and declination of date, from astronomy-engine.
function reference(body, ms) {
  const time = Astronomy.MakeTime(new Date(ms));
  const vector = Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(time), Astronomy.GeoVector(body, time, true));
  const { ra, dec } = Astronomy.EquatorFromVector(vector);
  return { ra: ra * 15, dec };
}

const worst = (values) => Math.max(...values);
const clock = (ms, zone) => new Date(ms).toLocaleTimeString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' });

describe('Sun, Moon, and planet positions', () => {
  it('places the Sun within 0.05 degrees of astronomy-engine, 2000 to 2050', () => {
    const error = worst(DATES.map((ms) => separation(sunPosition(julianDate(ms)), reference('Sun', ms))));
    assert.ok(error < 0.05, `worst ${error.toFixed(4)} degrees`);
  });

  it('places the Moon within 0.1 degrees', () => {
    const error = worst(DATES.map((ms) => separation(moonPosition(julianDate(ms)), reference('Moon', ms))));
    assert.ok(error < 0.1, `worst ${error.toFixed(4)} degrees`);
  });

  it('places the naked-eye planets within 0.25 degrees', () => {
    for (const ms of DATES) {
      const time = Astronomy.MakeTime(new Date(ms));
      for (const planet of planetPositions(julianDate(ms))) {
        const body = planet.name[0].toUpperCase() + planet.name.slice(1);
        const { x, y, z } = Astronomy.GeoVector(body, time, true);
        const error = separation(raDec(planet.j2000), raDec([x, y, z]));
        assert.ok(error < 0.25, `${body} on ${new Date(ms).toISOString().slice(0, 10)} is ${error.toFixed(3)} degrees off`);
      }
    }
  });

  it('gives the planets their brightness', () => {
    // Saturn's rings are not modeled, and Mercury and Venus drift only as thin crescents
    // beside the Sun, where they are lost in twilight anyway.
    const allowed = { mercury: 0.8, venus: 0.6, mars: 0.1, jupiter: 0.1, saturn: 1.1 };
    for (const ms of DATES) {
      const time = Astronomy.MakeTime(new Date(ms));
      for (const planet of planetPositions(julianDate(ms))) {
        const body = planet.name[0].toUpperCase() + planet.name.slice(1);
        const error = Math.abs(planet.magnitude - Astronomy.Illumination(body, time).mag);
        assert.ok(error < allowed[planet.name], `${body} magnitude is ${error.toFixed(2)} off`);
      }
    }
  });

  it('lights the Moon to the right fraction', () => {
    const error = worst(
      DATES.map((ms) => {
        const jd = julianDate(ms);
        const lit = moonIllumination(sunPosition(jd), moonPosition(jd)).fraction;
        return Math.abs(lit - Astronomy.Illumination('Moon', Astronomy.MakeTime(new Date(ms))).phase_fraction);
      }),
    );
    assert.ok(error < 0.01, `worst ${error.toFixed(4)}`);
  });

  it('keeps Polaris within a degree of the observer’s latitude all night', () => {
    for (const ms of [Date.UTC(2026, 11, 1), Date.UTC(2040, 5, 15)]) {
      const jd = julianDate(ms);
      const polaris = raDec(applyMatrix(precessionMatrix(jd), unitVector(37.95456, 89.26411)));
      for (const lat of [10, 41.85, 64]) {
        for (let hour = 0; hour < 24; hour += 3) {
          const lst = localSiderealTime(jd + hour / 24, -87.65);
          const { alt } = horizontal(polaris.ra, polaris.dec, lst, lat);
          assert.ok(Math.abs(alt - lat) < 1, `Polaris at ${alt.toFixed(2)} degrees from latitude ${lat}`);
        }
      }
    }
  });

  it('bends light most at the horizon and not at all well below it', () => {
    assert.ok(Math.abs(refraction(0) - 0.48) < 0.03, `${refraction(0)}`);
    assert.ok(refraction(45) < 0.02);
    assert.equal(refraction(-2), 0);
  });
});

describe('night window', () => {
  const CHICAGO = { lat: 41.85, lon: -87.65 };

  it('runs from full darkness to sunrise in Chicago, matching astronomy-engine within two minutes', () => {
    const observer = new Astronomy.Observer(CHICAGO.lat, CHICAGO.lon, 0);
    for (let month = 0; month < 12; month += 1) {
      const noon = Date.UTC(2026, month, 15, 18);
      const night = nightWindow(noon, CHICAGO.lat, CHICAGO.lon);
      const start = Astronomy.MakeTime(new Date(noon));
      const dark = Astronomy.SearchAltitude('Sun', observer, -1, start, 2, -18).date.getTime();
      const sunrise = Astronomy.SearchRiseSet('Sun', observer, +1, start, 2).date.getTime();
      assert.equal(night.kind, 'dark');
      assert.ok(Math.abs(night.start - dark) < 2 * MINUTE, `month ${month + 1}: darkness ${(night.start - dark) / 1000} s off`);
      assert.ok(Math.abs(night.end - sunrise) < 2 * MINUTE, `month ${month + 1}: sunrise ${(night.end - sunrise) / 1000} s off`);
    }
  });

  it('shows tonight in Chicago from 5:59 PM to 6:58 AM on 30 November 2026', () => {
    const night = nightWindow(Date.UTC(2026, 10, 30, 18), CHICAGO.lat, CHICAGO.lon);
    assert.equal(clock(night.start, 'America/Chicago'), '5:59 PM');
    assert.equal(clock(night.end, 'America/Chicago'), '6:58 AM');
  });

  it('is the night now ending before sunrise, and the coming night after it', () => {
    const early = Date.UTC(2026, 10, 30, 9); // 3 AM in Chicago
    const ending = nightWindow(early, CHICAGO.lat, CHICAGO.lon);
    assert.ok(ending.start < early && early < ending.end);
    const afternoon = Date.UTC(2026, 10, 30, 20); // 2 PM in Chicago
    const coming = nightWindow(afternoon, CHICAGO.lat, CHICAGO.lon);
    assert.ok(coming.start > afternoon && coming.end - coming.start < DAY);
  });

  it('starts at the darkest moment when the night never gets fully dark', () => {
    const night = nightWindow(Date.UTC(2026, 5, 21, 12), 51.5083, -0.1253);
    assert.equal(night.kind, 'bright');
    assert.equal(night.start, night.midnight);
    assert.ok(sunAltitude(night.midnight, 51.5083, -0.1253) > -18);
    assert.equal(clock(night.end, 'Europe/London'), '4:43 AM');
  });

  it('handles both hemispheres and the tropics', () => {
    for (const [name, lat, lon, ms] of [
      ['Sydney', -33.8667, 151.2167, Date.UTC(2026, 11, 21, 2)],
      ['Singapore', 1.2833, 103.85, Date.UTC(2026, 6, 1, 4)],
      ['Cape Town', -33.9167, 18.4167, Date.UTC(2026, 5, 21, 10)],
    ]) {
      const night = nightWindow(ms, lat, lon);
      assert.equal(night.kind, 'dark', name);
      assert.ok(night.start < night.end && night.end - night.start < 14 * HOUR, name);
      assert.ok(Math.abs(sunAltitude(night.end, lat, lon) + 0.833) < 0.05, `${name} ends at sunrise`);
    }
  });

  it('covers the midnight Sun and the polar night in Tromsø', () => {
    const [lat, lon] = [69.6496, 18.956];
    const summer = nightWindow(Date.UTC(2026, 5, 21, 10), lat, lon);
    assert.equal(summer.kind, 'midnight-sun');
    const winter = nightWindow(Date.UTC(2026, 11, 21, 10), lat, lon);
    assert.equal(winter.kind, 'polar-night');
    assert.ok(sunAltitude(winter.end, lat, lon) < -0.833, 'the Sun stays down');
    assert.ok(winter.end > winter.start && winter.end - winter.start < DAY);
  });
});
