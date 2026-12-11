// Code: match recent  (Workflow A, mode: Run Once for All Items)
// Joins each masked alert with automation_er_seen rows from the last 24h (read once per poll).
// seen_row_id set = already alerted in the window -> bump count, no Claude call, no Slack card.

const MASK_NODE = 'Code: mask';
const RECENT_NODE = 'Alerts in last 24h';

const recent = new Map();
for (const { json: r } of $(RECENT_NODE).all()) {
  if (!r.fingerprint) continue;
  const prev = recent.get(r.fingerprint);
  if (!prev || String(r.last_seen) > String(prev.last_seen)) recent.set(r.fingerprint, r);
}

return $(MASK_NODE).all().map(({ json: alert }) => {
  const row = recent.get(alert.fingerprint);
  return { json: { ...alert, seen_row_id: row ? row.id : null, seen_count: row ? Number(row.count) || 1 : 0 } };
});
