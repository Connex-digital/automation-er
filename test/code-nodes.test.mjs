// Runs the n8n Code node sources in src/ against the synthetic alerts. `node --test test/`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const DateTime = { fromJSDate: (d) => ({ setZone: () => ({ toISO: () => d.toISOString() }) }) };
const runNode = (code, items) =>
  new Function('$input', 'DateTime', code)({ all: () => items.map((json) => ({ json })) }, DateTime).map((i) => i.json);

const alerts = JSON.parse(readFileSync(new URL('./fixtures/alerts.json', import.meta.url), 'utf8'));
const normalized = runNode(src('normalize.js'), alerts);
// stands in for the native Crypto node (SHA1 of fp_source -> fingerprint)
const fingerprinted = normalized.map((n) => ({ ...n, fingerprint: createHash('sha1').update(n.fp_source).digest('hex') }));
const masked = runNode(src('mask.js'), fingerprinted);

test('platform, workflow name and error bucket per alert', () => {
  assert.deepEqual(
    normalized.map((n) => [n.platform, n.workflow_name, n.error_type_guess]),
    [
      ['zapier', 'Sheets to CRM Sync', 'auth'],
      ['zapier', 'Invoice Paid to Slack', 'other'],
      ['make', 'Daily Leads Enrichment', 'rate_limit'],
      ['n8n', 'Form Webhook Intake', 'validation'],
      ['zapier', 'Sheets to CRM Sync', 'auth'],
      ['other', '(unknown)', 'timeout'],
      ['make', 'New Customer Onboarding', 'validation'],
    ],
  );
});

test('duplicate alert in the same poll collapses into one item with occurrences', () => {
  assert.equal(fingerprinted[0].fingerprint, fingerprinted[4].fingerprint);
  assert.equal(masked.length, 6);
  assert.equal(new Set(masked.map((m) => m.fingerprint)).size, 6);
  assert.deepEqual(masked.map((m) => m.occurrences), [2, 1, 1, 1, 1, 1]);
});

test('no PII or secret survives masking', () => {
  const pii = masked[5];
  const blob = JSON.stringify(masked);
  for (const leak of ['jane.doe@example.com', 'Jane Doe', '555-0142', '4242 4242', 'sk-ant-', 'xoxb-',
    '000123456789', 'secretvalue', 'abc123xyz', 'Bearer ', '246813579', '7654321']) {
    assert.ok(!blob.includes(leak), `leaked: ${leak}`);
  }
  for (const tag of ['[EMAIL]', '[PHONE]', '[NUMBER]', '[SECRET]', '[PAYLOAD]', '[URL]']) {
    assert.ok(pii.error_text.includes(tag), `missing ${tag}: ${pii.error_text}`);
  }
  assert.ok(pii.masked_count >= 8);
});

test('mask output drops raw fields and keeps useful error context', () => {
  assert.deepEqual(Object.keys(masked[0]).sort(), ['error_text', 'error_type_guess', 'fingerprint', 'masked_count',
    'message_link', 'occurrences', 'platform', 'received_at', 'subject', 'workflow_name'].sort());
  assert.match(masked[0].error_text, /invalid_grant/);
  assert.match(masked[2].error_text, /429/);
  assert.equal(masked[2].error_text.includes('https://us1.make.com/[URL]'), true);
});

test('PII in subject/workflow name and in long or cut-off JSON bodies is masked', () => {
  const rec = (i) => `{"id": ${i}, "email": "cust${i}@example.com", "phone": "313-555-01${String(i).padStart(2, '0')}", "name": "Customer Number${i}"}`;
  const bigJson = `{"records": [${Array.from({ length: 40 }, (_, i) => rec(i)).join(', ')}]}`; // >3 KB, closed
  const cutJson = bigJson.slice(0, 2500); // never closes
  const mk = (id, subject, body) => ({ id, from: { value: [{ address: 'noreply@make.com' }] }, subject, date: '2026-12-11T15:00:00Z', text: body });
  const items = [
    mk('a1', '🛑 Encountered error in Sync for jane.doe@example.com 313-555-0199', `Error: bad response\n${bigJson}\nend`),
    mk('a2', '🛑 Encountered error in Nightly Export', `Error: upstream died while sending\n${cutJson}`),
  ];
  const out = runNode(src('mask.js'), runNode(src('normalize.js'), items).map((n, i) => ({ ...n, fingerprint: `fp${i}` })));
  const blob = JSON.stringify(out);
  assert.ok(bigJson.length > 3000);
  for (const leak of ['jane.doe@example.com', '313-555-0199', '@example.com', 'Customer Number', '555-01']) {
    assert.ok(!blob.includes(leak), `leaked: ${leak}`);
  }
  assert.equal(out[0].workflow_name, 'Sync for [EMAIL] [PHONE]');
  assert.match(out[0].error_text, /\[PAYLOAD\]/);
  assert.match(out[1].error_text, /\[PAYLOAD\]/);
  assert.ok(out.every((o) => o.error_text.length <= 1500));
});

test('real-world subject shapes: Make "scenario" suffix and stripped punctuation, Zapier fix-ready', () => {
  const mk = (id, address, subject) => ({ id, from: { value: [{ address }] }, subject, date: '2026-12-11T15:00:00Z', text: 'Error: x' });
  const out = runNode(src('normalize.js'), [
    mk('r1', 'noreply@us1.make.com', '🛑 Encountered error in Weekly Report   Export  Sheets   Slack  scenario'),
    mk('r2', 'noreply@us1.make.com', '🛑 Encountered error in Order Sync:From Shop to Warehouse scenario'),
    mk('r3', 'notifications@mail.zapier.com', 'Fix ready for review: Invoice Reminder Digest'),
    mk('r4', 'alerts@mail.zapier.com', '[ALERT] Possible error on your New Signup in Forms - tag and route Zap'),
    mk('r5', 'alerts@example.com', 'n8n alert: Workflow Nightly Export failed'),
  ]);
  assert.deepEqual(out.map((o) => [o.platform, o.workflow_name]), [
    ['make', 'Weekly Report Export Sheets Slack'],
    ['make', 'Order Sync:From Shop to Warehouse'],
    ['zapier', 'Invoice Reminder Digest'],
    ['zapier', 'New Signup in Forms - tag and route'],
    ['n8n', 'Nightly Export'],
  ]);
});
