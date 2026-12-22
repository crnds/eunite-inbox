import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMailto } from '../../public/js/mailto.js';
import { frameDocument } from '../../src/mail/render.js';

test('reads recipients, subject and body from a mailto link', () => {
  assert.deepEqual(parseMailto('MAILTO:a+b@abc.com?cc=c@abc.com,%20d@abc.com&Subject=Hi%20there&body=one%0D%0Atwo'), {
    to: ['a+b@abc.com'], cc: ['c@abc.com', 'd@abc.com'], bcc: [], subject: 'Hi there', body: 'one\ntwo',
  });
  assert.deepEqual(parseMailto('mailto:?to=a@abc.com&subject=x%0Ay').to, ['a@abc.com']);
  assert.equal(parseMailto('mailto:a@abc.com?subject=x%0Ay').subject, 'x y');
  assert.equal(parseMailto('mailto:a@abc.com?subject=100%').subject, '100%');
});

test('plain-text mail links email addresses, but not inside web addresses', () => {
  const { html } = frameDocument({ text: 'Write to <a.b+c@abc.co.th>. See http://x.com/?e=a@b.com or sue@abc.com.', attachments: [] });
  const links = [...html.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(links, ['mailto:a.b+c@abc.co.th', 'http://x.com/?e=a@b.com', 'mailto:sue@abc.com']);
  assert.match(html, /&#60;<a href="mailto:a\.b\+c@abc\.co\.th"[^>]*>a\.b\+c@abc\.co\.th<\/a>&#62;\./);
});
