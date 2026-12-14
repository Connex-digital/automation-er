// Workflow D/E/B Code node logic. `npm test`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DateTime, Settings } from 'luxon';

// n8n Code nodes run in the workflow timezone; pin one so results don't depend on this machine.
Settings.defaultZone = 'America/Detroit';
Settings.defaultLocale = 'en-US';

const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const wrap = (arr) => arr.map((json) => ({ json }));
// nodes: { 'Node name': [json, ...] } for $('Node name').all()
const run = (file, input, nodes = {}) =>
  new Function('$input', '$', 'DateTime', src(file))(
    { all: () => wrap(input) },
    (name) => ({ all: () => wrap(nodes[name] ?? []) }),
    DateTime,
  ).map((i) => i.json);

const hoursAgo = (h) => DateTime.now().minus({ hours: h }).toISO();
const hourly = (id, name, active) => ({
  id, name, active,
  nodes: [{ type: 'n8n-nodes-base.scheduleTrigger', parameters: { rule: { interval: [{ field: 'hours' }] } } }],
});

test('heartbeat validation', () => {
  const out = run('heartbeat-validate.js', [
    { body: { platform: 'Zapier', name: 'Daily Sync', every_hours: 24 } },
    { body: { platform: 'pipedream', name: 'x', every_hours: 1 } },
    { body: { platform: 'make', name: '', every_hours: 1 } },
    { body: { platform: 'make', name: 'x', every_hours: 'soon' } },
    { body: { platform: 'make', name: 'x', every_hours: 0 } },
    {},
  ]);
  assert.deepEqual(out[0], { valid: true, watch_key: 'zapier:daily sync', platform: 'zapier', display_name: 'Daily Sync', expected_every_hours: 24 });
  assert.deepEqual(out.slice(1).map((o) => o.valid), [false, false, false, false, false]);
});

test('heartbeat row: alert once, stay quiet, then back', () => {
  const row = { id: 1, watch_key: 'make:leads', platform: 'make', display_name: 'Leads', expected_every_hours: 1,
    grace_multiplier: 1.5, last_seen: hoursAgo(3), silent: false, source: 'heartbeat' };
  const first = run('silence-evaluate.js', [], { 'Watch rows': [row] });
  assert.equal(first.length, 1);
  assert.equal(first[0].action, 'alert');
  assert.equal(first[0].silent, true);
  assert.ok(!('id' in first[0]));

  const second = run('silence-evaluate.js', [], { 'Watch rows': [{ ...row, silent: true, silent_alerted_at: first[0].silent_alerted_at }] });
  assert.equal(second.length, 0, 'no second card in the same silence window');

  const back = run('silence-evaluate.js', [], { 'Watch rows': [{ ...row, silent: true, last_seen: hoursAgo(0.1) }] });
  assert.deepEqual(back.map((r) => [r.action, r.silent]), [['back', false]]);
});

test('within grace is not overdue', () => {
  const row = { watch_key: 'zapier:z', expected_every_hours: 2, grace_multiplier: 1.5, last_seen: hoursAgo(2.9), silent: false };
  assert.equal(run('silence-evaluate.js', [], { 'Watch rows': [row] }).length, 0);
});

test('n8n pick + evaluate: deactivated watched workflow goes quiet, ER workflows handled', () => {
  const workflows = [
    hourly('w1', 'Hourly Test', false),                // deactivated, already watched, backdated
    hourly('w2', 'Old Inactive', false),               // inactive, never watched -> skipped
    hourly('w3', 'New Hourly', true),                  // active, new -> starts being watched
    { id: 'a', name: 'Automation ER', active: true, nodes: [] },
    hourly('c', 'Automation ER - Self Monitor', true), // excluded
    { id: 'w4', name: 'Webhook only', active: true, nodes: [{ type: 'n8n-nodes-base.webhook', parameters: {} }] },
  ];
  const watchRows = [{ watch_key: 'n8n:w1', platform: 'n8n', source: 'n8n_api', display_name: 'Hourly Test',
    expected_every_hours: 1, grace_multiplier: 1.5, last_seen: hoursAgo(5), silent: false }];
  const picks = run('silence-pick.js', workflows, { 'Watch rows': watchRows });
  assert.deepEqual(picks.map((p) => p.watch_key), ['n8n:w1', 'n8n:w3', 'n8n:a']);

  // n8n node output: executions as items, in any order. w1's last success predates its row, w3 ran 10 min ago,
  // A has none, plus an unrelated workflow and an empty item from alwaysOutputData.
  const responses = [{ workflowId: 'w3', stoppedAt: hoursAgo(1 / 6) }, { workflowId: 'w1', stoppedAt: hoursAgo(6) },
    { workflowId: 'zzz', stoppedAt: hoursAgo(0.01) }, {}];
  const out = run('silence-evaluate.js', responses, { 'Watch rows': watchRows, 'Code: pick n8n workflows': picks });
  const by = Object.fromEntries(out.map((r) => [r.watch_key, r]));
  assert.equal(by['n8n:w1'].action, 'alert');
  assert.equal(by['n8n:w3'].action, 'update');
  assert.equal(by['n8n:w3'].expected_every_hours, 1);
  assert.equal(by['n8n:a'].action, 'update');
  assert.equal(by['n8n:a'].expected_every_hours, 24);
});

test('digest: empty and populated', () => {
  const empty = run('digest.js', [], { 'Seen last 24h': [{}], 'Watch rows': [{}] });
  assert.equal(empty[0].text, 'All quiet. No failures and nothing overdue in the last 24h.');

  const seen = [
    { fingerprint: 'a', platform: 'zapier', workflow_name: 'Sync', category: 'auth', count: 3, last_seen: hoursAgo(1) },
    { fingerprint: 'b', platform: 'make', workflow_name: 'Leads', category: 'rate_limit', count: 1, last_seen: hoursAgo(2) },
    { fingerprint: 'c', platform: 'make', workflow_name: 'Old', category: 'auth', count: 9, last_seen: hoursAgo(30) },
  ];
  const watch = [{ watch_key: 'make:x', platform: 'make', display_name: 'X', expected_every_hours: 1, silent: true, last_seen: hoursAgo(5) }];
  const { text } = run('digest.js', [], { 'Seen last 24h': seen, 'Watch rows': watch })[0];
  assert.match(text, /\*Failed loudly\* \(4 alerts\)/);
  assert.ok(text.indexOf('*auth* (3)') < text.indexOf('*rate_limit* (1)'));
  assert.ok(!text.includes('Old'));
  assert.match(text, /\*Gone quiet\* \(1\)\n• make · X: last seen/);
  assert.match(text, /Nothing was changed\./);
});

test('heartbeat rows are still judged when no n8n workflow is watched', () => {
  const picks = run('silence-pick.js', [{ id: 'x', name: 'Webhook only', active: true, nodes: [] }], { 'Watch rows': [] });
  assert.deepEqual(picks, [{ skip: true }]);
  const row = { watch_key: 'zapier:z', expected_every_hours: 1, last_seen: hoursAgo(4), silent: false };
  const out = run('silence-evaluate.js', [{ error: 'request failed' }], { 'Watch rows': [row], 'Code: pick n8n workflows': picks });
  assert.deepEqual(out.map((r) => [r.watch_key, r.action]), [['zapier:z', 'alert']]);
});
