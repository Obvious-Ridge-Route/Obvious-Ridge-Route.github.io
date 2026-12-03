import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { config, files, frontMatter, read, yaml } from '../helpers.js';

// The privacy notice says what the site does. These keep the site and the notice in step:
// change either, and update the other in the same change.
const scripts = files('assets/js', (path) => path.endsWith('.js'));
const notice = yaml('_data/privacy.yml').sections.flatMap((section) => section.paragraphs).join(' ');

describe('privacy notice', () => {
  it('matches the scripts: no cookies, browser storage, or beacons', () => {
    for (const path of scripts) {
      assert.doesNotMatch(read(path), /document\.cookie|localStorage|sessionStorage|indexedDB|sendBeacon/, `${path} would make the privacy notice untrue`);
    }
  });

  it('matches the scripts: nothing requested from another site', () => {
    for (const path of scripts) assert.doesNotMatch(read(path), /https?:\/\//, `${path} reaches another site; update _data/privacy.yml first`);
  });

  it('lists exactly the fields the contact form asks for', () => {
    const fields = [...read('_includes/contact-form.html').matchAll(/\bname="([^"]+)"/g)].map((match) => match[1]).sort();
    assert.deepEqual(fields, ['_gotcha', 'email', 'message', 'name', 'need'], 'a new form field needs a line in the privacy notice');
    for (const field of ['your name', 'your email address', 'what you need', 'your message']) assert.ok(notice.includes(field), `the notice should name ${field}`);
  });

  it('covers what the privacy laws ask a site like this to disclose', () => {
    assert.ok(notice.includes(config().email), 'who runs the site and how to reach them');
    for (const [what, pattern] of [
      ['the form service', /Formspree/],
      ['the host and its visitor logs', /GitHub Pages[\s\S]*IP address of every visitor/],
      ['where the data is handled', /United States/],
      ['the purpose and legal basis', /only to answer you[\s\S]*legitimate interest/],
      ['how long it is kept', /as long as we need/],
      ['how to see, correct, or delete it', /see, correct, or delete/],
      ['the right to complain', /data protection authority/],
      ['Do Not Track', /Do Not Track/],
      ['tracking by others over time and across sites', /over time or across other websites/],
      ['no sale or advertising use', /never add you to a mailing list, sell your details, share them for advertising/],
      ['children', /children under 13/],
      ['how changes are announced', /effective date/],
    ]) assert.match(notice, pattern, `the notice should cover ${what}`);
    const page = frontMatter('privacy.html');
    assert.equal(page.permalink, '/privacy');
    assert.ok(page.last_modified_at, 'the effective date comes from last_modified_at');
  });
});
