import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEG, horizontal, julianDate, localSiderealTime, nightWindow, sunAltitude } from '../../assets/js/astro.js';
import { SHOWERS, alongPath, crossedMeteors, meteorPath, meteorSchedule, radiant, seedFor, showerRate, solarLongitude } from '../../assets/js/meteors.js';

const CHICAGO = { lat: 41.85, lon: -87.65, zone: 'America/Chicago' };
const nightOf = (day, place = CHICAGO) => nightWindow(Date.parse(`${day}T12:00:00Z`) - (place.lon / 15) * 3600000, place.lat, place.lon);
const scheduleOf = (day, place = CHICAGO) => {
  const night = nightOf(day, place);
  return { night, events: meteorSchedule(night, place, seedFor(`${night.start}|${place.zone}`)) };
};
const geminids = SHOWERS.findIndex((shower) => shower.name === 'Geminids');
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angle = (a, b) => Math.acos(Math.min(1, dot(a, b))) / DEG;

describe('meteor showers', () => {
  it('lists the major showers with their peaks inside their activity windows', () => {
    assert.equal(SHOWERS.length, 9);
    for (const shower of SHOWERS) {
      assert.ok(shower.from < shower.peak && shower.peak < shower.to, shower.name);
      assert.equal(showerRate(shower, shower.peak), shower.zhr, `${shower.name} peaks at its listed rate`);
      assert.equal(showerRate(shower, shower.from - 1), 0, `${shower.name} is quiet outside its window`);
    }
  });

  it('peaks the Geminids on the night of December 13 to 14', () => {
    const lambda = solarLongitude(julianDate(Date.UTC(2026, 11, 14, 8)));
    assert.ok(Math.abs(lambda - SHOWERS[geminids].peak) < 0.4, `solar longitude ${lambda.toFixed(2)}`);
    assert.ok(showerRate(SHOWERS[geminids], lambda) > 100);
    assert.equal(showerRate(SHOWERS[geminids], solarLongitude(julianDate(Date.UTC(2026, 11, 1)))), 0, 'not yet active on December 1');
  });

  it('moves the radiant with the date', () => {
    const shower = SHOWERS[geminids];
    assert.deepEqual(radiant(shower, shower.peak), { ra: shower.ra, dec: shower.dec });
    assert.ok(radiant(shower, shower.peak + 2).ra > shower.ra);
  });
});

describe('meteor schedule', () => {
  it('is the same every time for the same night and place, and different on another night', () => {
    const a = scheduleOf('2026-12-13').events;
    const b = scheduleOf('2026-12-13').events;
    assert.deepEqual(a, b);
    assert.notDeepEqual(a.map((event) => event.ms), scheduleOf('2026-12-12').events.map((event) => event.ms));
  });

  it('shows about ten on an ordinary night and several times that at a strong shower', () => {
    const ordinary = scheduleOf('2026-03-10').events;
    assert.ok(ordinary.length >= 4 && ordinary.length <= 20, `${ordinary.length} on an ordinary night`);
    assert.ok(ordinary.every((event) => event.shower === -1), 'only sporadic meteors in March');
    const peak = scheduleOf('2026-12-13').events;
    assert.ok(peak.length >= 3 * ordinary.length, `${peak.length} on Geminid night`);
    assert.ok(peak.filter((event) => event.shower === geminids).length > peak.length / 2, 'most are Geminids');
  });

  it('follows the radiant: more Geminids once Gemini is high than while it rises', () => {
    const { night, events } = scheduleOf('2026-12-13');
    const share = (from, to) => events.filter((e) => e.shower === geminids && e.ms >= night.start + from * (night.end - night.start) && e.ms < night.start + to * (night.end - night.start)).length;
    const lst = localSiderealTime(julianDate(night.start), CHICAGO.lon);
    assert.ok(horizontal(112, 33, lst, CHICAGO.lat).alt < 30, 'Gemini is low at full darkness');
    assert.ok(share(0.4, 0.6) > share(0, 0.2), `${share(0, 0.2)} early, ${share(0.4, 0.6)} midway`);
  });

  it('thins under a full Moon and stops as dawn brightens', () => {
    const full = scheduleOf('2026-12-23').events;
    assert.ok(full.length < scheduleOf('2026-12-07').events.length, 'fewer under the full Moon than at the last quarter');
    for (const { events } of [scheduleOf('2026-12-13'), scheduleOf('2026-06-20')]) {
      for (const event of events) assert.ok(sunAltitude(event.ms, CHICAGO.lat, CHICAGO.lon) < -9.5, 'none once the Sun is within 10 degrees of the horizon');
    }
  });

  it('draws brighter meteors more rarely, from -3 to 4.5', () => {
    const events = [...scheduleOf('2026-12-13').events, ...scheduleOf('2026-08-12').events];
    assert.ok(events.every((event) => event.magnitude >= -3 && event.magnitude <= 4.5));
    assert.ok(events.filter((event) => event.magnitude < 1).length < events.filter((event) => event.magnitude >= 3).length);
    assert.ok(events.every((event) => event.duration > 0.3 && event.duration < 1.3), 'each burns for under a second or so');
  });
});

describe('meteor crossings and paths', () => {
  const events = [1000, 2000, 3000, 4000].map((ms, i) => ({ ms, magnitude: [3, 1, 4, 2][i] }));

  it('finds the moments a scroll passed, either way, brightest first', () => {
    assert.deepEqual(crossedMeteors(events, 1500, 3500, 5).map((e) => e.ms), [2000, 3000]);
    assert.deepEqual(crossedMeteors(events, 3500, 1500, 5).map((e) => e.ms), [2000, 3000], 'scrolling back too');
    assert.deepEqual(crossedMeteors(events, 0, 5000, 2).map((e) => e.ms), [2000, 4000], 'at most two, the brightest');
    assert.deepEqual(crossedMeteors(events, 2000, 2000, 5), [], 'nothing when the sky did not move');
  });

  it('sends shower meteors away from the radiant along a great circle', () => {
    const tangents = [1.23, 0.77];
    const radiantCamera = [0.2, 0.55, 0.81].map((v, _, a) => v / Math.hypot(...a));
    for (const [u, v] of [[0.3, 0.2], [-0.6, 0.5], [0.8, -0.1]]) {
      const path = meteorPath({ u, v, angle: 0, length: 15 * DEG }, tangents, radiantCamera);
      assert.ok(angle(path.end, radiantCamera) > angle(path.start, radiantCamera), 'it travels away from the radiant');
      const normal = [path.start[1] * path.end[2] - path.start[2] * path.end[1], path.start[2] * path.end[0] - path.start[0] * path.end[2], path.start[0] * path.end[1] - path.start[1] * path.end[0]];
      assert.ok(Math.abs(dot(normal, radiantCamera)) < 1e-9, 'on the great circle through the radiant');
    }
  });

  it('gives sporadic meteors their own length and direction, centered where they appear', () => {
    const path = meteorPath({ u: 0.1, v: 0.4, angle: 1.1, length: 12 * DEG }, [1, 1]);
    assert.ok(Math.abs(angle(path.start, path.end) - 12) < 1e-6);
    const middle = alongPath(path, 0.5);
    const center = [0.1, 0.4, 1].map((value, _, all) => value / Math.hypot(...all));
    assert.ok(angle(middle, center) < 1e-6);
  });
});
