// Code: build digest  (Workflow B, mode: Run Once for All Items)
// Reads the last 24h from automation_er_seen ("Failed loudly") and automation_er_watch ("Gone quiet").
// Both Data Table nodes have "Always Output Data" on, so an empty table yields one empty item.

const SEEN_NODE = 'Seen last 24h';
const WATCH_NODE = 'Watch rows';
const now = DateTime.now();
const within24h = (v) => v && now.diff(DateTime.fromISO(String(v)), 'hours').hours <= 24;

const seen = $(SEEN_NODE).all().map((i) => i.json).filter((r) => r.fingerprint && within24h(r.last_seen));
const quiet = $(WATCH_NODE).all().map((i) => i.json)
  .filter((r) => r.watch_key && (r.silent === true || within24h(r.silent_alerted_at)));

if (!seen.length && !quiet.length) {
  return [{ json: { text: 'All quiet. No failures and nothing overdue in the last 24h.' } }];
}

const lines = [];
lines.push(`*Failed loudly* (${seen.reduce((n, r) => n + (Number(r.count) || 1), 0)} alerts)`);
if (!seen.length) lines.push('_None._');
const byCat = {};
for (const r of seen) (byCat[r.category || 'unknown'] ||= []).push(r);
Object.entries(byCat)
  .map(([cat, rs]) => [cat, rs, rs.reduce((n, r) => n + (Number(r.count) || 1), 0)])
  .sort((a, b) => b[2] - a[2])
  .forEach(([cat, rs, total]) => {
    lines.push(`• *${cat}* (${total})`);
    rs.sort((a, b) => (Number(b.count) || 1) - (Number(a.count) || 1))
      .forEach((r) => lines.push(`    ◦ ${r.platform} · ${r.workflow_name} ×${Number(r.count) || 1}`));
  });

lines.push('', `*Gone quiet* (${quiet.length})`);
if (!quiet.length) lines.push('_None._');
for (const r of quiet) {
  const last = r.last_seen
    ? DateTime.fromISO(String(r.last_seen)).setZone('America/Detroit').toFormat("ccc h:mm a 'ET'")
    : 'never';
  lines.push(`• ${r.platform} · ${r.display_name}: last seen ${last}, expected every ${r.expected_every_hours}h${r.silent ? '' : ' (back now)'}`);
}
lines.push('', '_Suggested fixes only. Nothing was changed._');
return [{ json: { text: lines.join('\n') } }];
