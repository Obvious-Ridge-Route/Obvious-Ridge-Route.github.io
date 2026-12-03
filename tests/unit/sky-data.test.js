import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';
import { ROOT, exists, read, sizeOf, yaml } from '../helpers.js';

const KB = 1024;
const script = read('scripts/build_sky_data.py');
const constant = (name) => script.match(new RegExp(`^${name} = "?([^"\\s#]+)"?`, 'm'))?.[1];
const bytes = (path) => readFileSync(join(ROOT, path));

// Width, height, and alpha from a WebP file's header (lossy, lossless, or extended).
function webpInfo(path) {
  const data = bytes(path);
  assert.equal(data.toString('ascii', 0, 4), 'RIFF', `${path} is not a RIFF file`);
  assert.equal(data.toString('ascii', 8, 12), 'WEBP', `${path} is not a WebP`);
  const chunk = data.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: 1 + data.readUIntLE(24, 3), height: 1 + data.readUIntLE(27, 3), alpha: (data[20] & 0x10) !== 0 };
  }
  if (chunk === 'VP8L') {
    const bits = data.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff), alpha: ((bits >> 28) & 1) === 1 };
  }
  return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff, alpha: false };
}

describe('star catalog file', () => {
  const data = bytes('assets/sky/stars.bin');
  const count = data.readUInt32LE(8);

  it('has the header and record size the renderer reads', () => {
    assert.equal(data.toString('ascii', 0, 4), 'STAR');
    assert.equal(data[4], 1, 'format version');
    assert.equal(data.length, 12 + count * 6);
    assert.ok(count > 20000 && count < 30000, `${count} stars`);
  });

  it('stops at the magnitude limit in scripts/build_sky_data.py', () => {
    const limit = Number(constant('MAG_LIMIT'));
    const faintest = data[12 + (count - 1) * 6 + 4] / 25 - 2;
    assert.ok(faintest <= limit + 0.02, `faintest star is ${faintest}`);
  });
});

describe('time zone places', () => {
  const zones = JSON.parse(read('assets/sky/zones.json'));

  it('comes from the tzdata release named in the data script', () => {
    assert.equal(zones.version, constant('TZ_VERSION'));
  });

  it('covers zones on every inhabited continent, with old names linked to new ones', () => {
    assert.ok(Object.keys(zones.zones).length >= 400);
    for (const zone of ['America/Chicago', 'America/Sao_Paulo', 'Europe/London', 'Africa/Lagos', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland']) {
      assert.ok(zones.zones[zone], `missing ${zone}`);
    }
    assert.equal(zones.links['US/Central'], 'America/Chicago');
    assert.equal(zones.links['Asia/Calcutta'], 'Asia/Kolkata');
    for (const target of Object.values(zones.links)) assert.ok(zones.zones[target], `link to unknown zone ${target}`);
  });

  it('stores real coordinates', () => {
    for (const [zone, [lat, lon]] of Object.entries(zones.zones)) {
      assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, `${zone}: ${lat}, ${lon}`);
    }
  });
});

describe('sky and ridge images', () => {
  const ridge = yaml('_data/ridge.yml');

  it('has the sizes the renderer and layout expect', () => {
    assert.deepEqual(webpInfo('assets/sky/milkyway-4096.webp'), { width: 4096, height: 2048, alpha: false });
    assert.deepEqual(webpInfo('assets/sky/milkyway-2048.webp'), { width: 2048, height: 1024, alpha: false });
    const moon = webpInfo('assets/sky/moon.webp');
    assert.equal(moon.width, moon.height, 'the Moon is square');
  });

  it('cuts the Moon and the ridge out on transparent backgrounds', () => {
    for (const path of ['assets/sky/moon.webp', ridge.src.slice(1), ridge.src_small.slice(1), ridge.glow_src.slice(1)]) {
      assert.ok(webpInfo(path).alpha, `${path} needs a transparent background`);
    }
  });

  it('matches _data/ridge.yml, which scripts/cut_ridge.py writes', () => {
    assert.deepEqual(webpInfo(ridge.src.slice(1)), { width: ridge.width, height: ridge.height, alpha: true });
    assert.deepEqual(webpInfo(ridge.src_small.slice(1)), { width: ridge.width_small, height: ridge.height_small, alpha: true });
    assert.deepEqual(webpInfo(ridge.glow_src.slice(1)), { width: ridge.glow_width, height: ridge.glow_height, alpha: true });
    assert.ok(ridge.peak_x > 0.5 && ridge.peak_x < 0.9, 'the summit sits right of center, as in the photo');
    assert.ok(ridge.peak_y >= 0 && ridge.peak_y < 0.05, 'the summit touches the top of the layer');
  });
});

describe('sky download budgets', () => {
  const budgets = {
    'assets/sky/stars.bin': 160 * KB,
    'assets/sky/milkyway-4096.webp': 350 * KB,
    'assets/sky/milkyway-2048.webp': 120 * KB,
    'assets/sky/moon.webp': 40 * KB,
    'assets/images/ridge-layer.webp': 300 * KB,
    'assets/images/ridge-layer-small.webp': 120 * KB,
    'assets/images/ridge-glow.webp': 120 * KB,
  };

  it('keeps each file within its budget', () => {
    for (const [path, budget] of Object.entries(budgets)) {
      assert.ok(sizeOf(path) <= budget, `${path} is ${Math.round(sizeOf(path) / KB)} KB, over ${budget / KB} KB`);
    }
  });

  it('keeps the place lookup and the sky scripts small once compressed', () => {
    const gz = (path) => gzipSync(bytes(path), { level: 9 }).length;
    assert.ok(gz('assets/sky/zones.json') <= 10 * KB, 'zones.json');
    const scripts = ['assets/js/astro.js', 'assets/js/sky-math.js', 'assets/js/sky.js', 'assets/js/meteors.js'].reduce((total, path) => total + gz(path), 0);
    assert.ok(scripts <= 28 * KB, `sky scripts are ${(scripts / KB).toFixed(1)} KB compressed`);
  });

  it('loads the sky script only after the page, never in the first download', () => {
    const site = read('assets/js/site.js');
    assert.match(site, /import\('\.\/sky\.js'\)/);
    assert.doesNotMatch(site, /^import .*sky/m);
  });
});

describe('sky credits', () => {
  const credits = read('assets/sky/CREDITS.txt');

  it('credits NASA, the star catalog under its BSD license, and the time zone database', () => {
    assert.match(credits, /NASA\/Goddard Space Flight Center Scientific Visualization Studio/);
    assert.match(credits, /NASA's Scientific Visualization Studio\. Moon Phase and Libration, 2026/);
    assert.match(credits, /Copyright \(c\) 2015, Olaf Frohn/);
    assert.match(credits, /Redistribution and use in source and binary forms/);
    assert.match(credits, /THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"/);
    assert.match(credits, new RegExp(`release ${constant('TZ_VERSION')}`));
  });

  it('pins the star catalog to the commit the data script downloads', () => {
    assert.ok(credits.includes(constant('D3_COMMIT').slice(0, 7)));
    assert.ok(exists('scripts/sky-docker.sh'));
  });
});
