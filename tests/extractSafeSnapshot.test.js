'use strict';

/*
 * Audit tests for the privacy boundary. These are the most important tests in
 * the repo: they assert the extraction code NEVER emits typed input values,
 * credential fields, or unmasked sensitive patterns.
 *
 * Run with:  npm test   (uses node:test + jsdom)
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');

const snapshotModule = require('../widget/extractSafeSnapshot.js');
const { extractSafeSnapshot, __internals } = snapshotModule;

function makeDoc(html, url) {
  const dom = new JSDOM(html, {
    url: url || 'https://bank.example.com/dashboard?token=SECRET123456&session=abc'
  });
  return { document: dom.window.document, window: dom.window };
}

// Return the whole snapshot serialized, so a leak anywhere is caught.
function serialize(snapshot) {
  return JSON.stringify(snapshot);
}

test('extracts allowlisted interactive elements with text and selectorHint', () => {
  const { document, window } = makeDoc(`
    <nav>
      <a id="nav-statements" href="/statements">Statements</a>
      <a id="nav-transfer" href="/transfer">Transfer Money</a>
    </nav>
    <button>Log out</button>
    <h1>My Bank Dashboard</h1>
  `);
  const snap = extractSafeSnapshot({ document, window });

  const texts = snap.elements.map((e) => e.text);
  assert.ok(texts.includes('Statements'));
  assert.ok(texts.includes('Transfer Money'));
  assert.ok(texts.includes('Log out'));
  assert.ok(texts.includes('My Bank Dashboard'));

  const statements = snap.elements.find((e) => e.text === 'Statements');
  assert.strictEqual(statements.selectorHint, '#nav-statements');
  assert.strictEqual(statements.tag, 'a');
  assert.strictEqual(statements.role, 'link');
});

test('URL is path only — query string and hash are stripped', () => {
  const { document, window } = makeDoc(
    '<h1>Hi</h1>',
    'https://bank.example.com/accounts/audits?token=abc123456&sid=9f'
  );
  const snap = extractSafeSnapshot({ document, window });
  assert.strictEqual(snap.url, '/accounts/audits');
  assert.ok(!serialize(snap).includes('token'));
  assert.ok(!serialize(snap).includes('abc123456'));
});

test('NEVER emits the typed value of a text input', () => {
  const { document, window } = makeDoc(`
    <form>
      <label>Username <input id="u" name="username" value="john.secret.doe"></label>
      <button>Submit</button>
    </form>
  `);
  const snap = extractSafeSnapshot({ document, window });
  const s = serialize(snap);
  assert.ok(!s.includes('john.secret.doe'), 'input value leaked into snapshot');
});

test('NEVER emits password / email / credential fields or their labels', () => {
  const { document, window } = makeDoc(`
    <form>
      <label id="lbl-pass">Password <input type="password" name="password" value="hunter2"></label>
      <label id="lbl-email">Email <input type="email" name="email" value="a@b.com"></label>
      <label id="lbl-ssn">SSN <input name="ssn" value="123-45-6789"></label>
      <label id="lbl-card">Card <input name="cardNumber" value="4111111111111111"></label>
      <button>Sign in</button>
    </form>
  `);
  const snap = extractSafeSnapshot({ document, window });
  const s = serialize(snap);

  assert.ok(!s.includes('hunter2'));
  assert.ok(!s.includes('a@b.com'));
  assert.ok(!s.includes('123-45-6789'));
  assert.ok(!s.includes('4111111111111111'));

  // The wrapping labels must be dropped because they contain sensitive fields.
  const texts = snap.elements.map((e) => e.text);
  assert.ok(!texts.some((t) => /password/i.test(t)));
  assert.ok(!texts.some((t) => /ssn/i.test(t)));

  // But the harmless submit button is still present.
  assert.ok(texts.includes('Sign in'));
});

test('masks 6+ digit runs, cards, emails and SSNs in visible text', () => {
  const { document, window } = makeDoc(`
    <button>Account 12345678 balance</button>
    <a href="/x">Card 4111 1111 1111 1111</a>
    <h2>Contact jane.doe@example.com</h2>
    <h3>SSN 123-45-6789 on file</h3>
  `);
  const snap = extractSafeSnapshot({ document, window });
  const s = serialize(snap);

  assert.ok(!s.includes('12345678'));
  assert.ok(!s.includes('4111'));
  assert.ok(!s.includes('jane.doe@example.com'));
  assert.ok(!s.includes('123-45-6789'));
  assert.ok(s.includes('[redacted]'));
});

test('skips hidden and aria-hidden elements', () => {
  const { document, window } = makeDoc(`
    <a href="/a" style="display:none">Hidden Link</a>
    <button aria-hidden="true">Aria Hidden</button>
    <a href="/b">Visible Link</a>
  `);
  const snap = extractSafeSnapshot({ document, window });
  const texts = snap.elements.map((e) => e.text);
  assert.ok(!texts.includes('Hidden Link'));
  assert.ok(!texts.includes('Aria Hidden'));
  assert.ok(texts.includes('Visible Link'));
});

test('prefers aria-label over text content', () => {
  const { document, window } = makeDoc(`
    <button aria-label="Close settings dialog"><span>×</span></button>
  `);
  const snap = extractSafeSnapshot({ document, window });
  assert.strictEqual(snap.elements[0].text, 'Close settings dialog');
});

test('does not read cookies, localStorage, or sessionStorage', () => {
  // The module source must never reference storage APIs.
  const fs = require('fs');
  const src = fs.readFileSync(
    require('path').join(__dirname, '..', 'widget', 'extractSafeSnapshot.js'),
    'utf8'
  );
  // Allow the words only inside the top comment banner; assert no API calls.
  assert.ok(!/document\.cookie/.test(src), 'reads document.cookie');
  assert.ok(!/localStorage\./.test(src), 'reads localStorage');
  assert.ok(!/sessionStorage\./.test(src), 'reads sessionStorage');
  assert.ok(!/\.innerHTML/.test(src), 'reads innerHTML');
});

test('respects the MAX_ELEMENTS cap and generates unique ids', () => {
  let links = '';
  for (let i = 0; i < 300; i++) links += `<a href="/x${i}">Link number ${i}</a>`;
  const { document, window } = makeDoc(links);
  const snap = extractSafeSnapshot({ document, window });
  assert.ok(snap.elements.length <= 150);
  const ids = new Set(snap.elements.map((e) => e.id));
  assert.strictEqual(ids.size, snap.elements.length, 'duplicate ids');
});

test('internal maskSensitive helper is idempotent and safe on empty input', () => {
  assert.strictEqual(__internals.maskSensitive(''), '');
  assert.strictEqual(__internals.maskSensitive(null), '');
  assert.strictEqual(
    __internals.maskSensitive('order 999999 shipped'),
    'order [redacted] shipped'
  );
});
