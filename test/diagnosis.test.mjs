// Workflow A: dedupe join and Claude reply parsing. `npm test`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DateTime, Settings } from 'luxon';

// n8n Code nodes run in the workflow timezone; pin one so results don't depend on this machine.
Settings.defaultZone = 'America/Detroit';
Settings.defaultLocale = 'en-US';

const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const wrap = (arr) => arr.map((json) => ({ json }));

const alert = { platform: 'make', workflow_name: 'Leads <Sync>', fingerprint: 'f1', received_at: '2026-12-11T19:10:00.000Z',
  message_link: 'https://mail.google.com/mail/u/0/#all/abc', masked_count: 3, occurrences: 2, error_text: '429' };

const parse = (json) =>
  new Function('$json', '$', 'DateTime', src('parse-diagnosis.js'))(json, () => ({ item: { json: alert } }), DateTime).json;

test('match recent: repeat alerts get the newest row, new ones get null', () => {
  const recent = [
    { id: 1, fingerprint: 'f1', count: 2, last_seen: '2026-12-11T10:00:00.000Z' },
    { id: 7, fingerprint: 'f1', count: 5, last_seen: '2026-12-11T12:00:00.000Z' },
    {},
  ];
  const out = new Function('$', src('match-recent.js'))((name) => ({
    all: () => wrap(name === 'Alerts in last 24h' ? recent : [{ fingerprint: 'f1', occurrences: 1 }, { fingerprint: 'f2', occurrences: 1 }]),
  })).map((i) => i.json);
  assert.deepEqual(out.map((o) => [o.fingerprint, o.seen_row_id, o.seen_count]), [['f1', 7, 5], ['f2', null, 0]]);
});

test('parse: fenced JSON becomes a card with the no-action footer', () => {
  const reply = '```json\n{"category":"rate_limit","likely_cause":"HTTP module hit 429 & retried","suggested_fix":["Add a Sleep module","Lower the schedule"],"urgency":"medium","confidence":0.82}\n```';
  const out = parse({ merged_response: reply });
  assert.equal(out.parse_ok, true);
  assert.equal(out.suggested_fix, 'Add a Sleep module\nLower the schedule');
  const blocks = JSON.parse(out.slack_blocks).blocks;
  assert.equal(blocks[0].text.text, ':rotating_light: make · Leads <Sync>');
  assert.match(blocks[2].text.text, /429 &amp; retried/);
  assert.equal(blocks[1].fields[2].text, '*Confidence*\n82%');
  const ctx = blocks[4].elements[0].text;
  assert.ok(ctx.endsWith('Suggested fix only. Nothing was changed.'));
  assert.match(ctx, /Received Fri Dec 11, 2:10 PM EST/);
  assert.match(ctx, /×2 in this poll/);
});

test('parse: bad or off-schema replies fall back', () => {
  for (const reply of ['not json', '{"category":"weird","likely_cause":"x","suggested_fix":"y","urgency":"low"}',
    '{"category":"auth","likely_cause":"","suggested_fix":"y","urgency":"low"}']) {
    assert.equal(parse({ merged_response: reply }).parse_ok, false, reply);
  }
  assert.equal(parse({ content: [{ type: 'text', text: '{"category":"auth","likely_cause":"c","suggested_fix":"f","urgency":"high","confidence":3}' }] }).confidence, 1);
});
