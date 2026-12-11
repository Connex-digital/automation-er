// Code: evaluate silence  (Workflow E, mode: Run Once for All Items)
// Input: executions from the n8n node "Last successful run" (Execution > Get Many, status=success, limit 1,
//        one call per picked workflow). Matched to watch rows by workflowId, so missing results are harmless.
// Output: rows to upsert into automation_er_watch, each with `action`:
//   'alert' -> just went quiet (post one card)   'back' -> recovered   'update' -> bookkeeping only
// Alert once per silence window: a row already marked silent is not alerted again.
// No Claude call here.

const WATCH_NODE = 'Watch rows';
const PICK_NODE = 'Code: pick n8n workflows';
const DEFAULT_GRACE = 1.5;

const now = DateTime.now();
const toDT = (v) => (v ? (v instanceof Date ? DateTime.fromJSDate(v) : DateTime.fromISO(String(v))) : null);

const rows = new Map();
for (const { json: r } of $(WATCH_NODE).all()) if (r.watch_key) rows.set(r.watch_key, { ...r });

// Latest successful run per workflow, from whatever executions came back.
const lastRun = new Map();
for (const { json: e } of $input.all()) {
  const t = toDT(e?.stoppedAt || e?.startedAt);
  if (!e?.workflowId || !t) continue;
  const prev = lastRun.get(String(e.workflowId));
  if (!prev || t > prev) lastRun.set(String(e.workflowId), t);
}

// 1. Fold n8n run history into the watch rows.
const changed = new Set();
for (const { json: p } of $(PICK_NODE).all()) {
  if (p.skip) continue;
  const row = rows.get(p.watch_key) || {
    watch_key: p.watch_key,
    platform: 'n8n',
    source: 'n8n_api',
    grace_multiplier: DEFAULT_GRACE,
    silent: false,
    last_seen: now.toISO(), // starts the clock when watching begins
  };
  row.display_name = p.display_name;
  row.expected_every_hours = row.expected_every_hours || p.schedule_hours;
  const lastExec = lastRun.get(String(p.workflow_id));
  if (p.is_automation_er) {
    // Automation ER polls Gmail and only creates executions when alerts arrive, so "no runs" is normal.
    // Treat it as alive while it is active; its own failures go to the Self Monitor error workflow.
    if (p.active) row.last_seen = now.toISO();
  } else if (lastExec && (!toDT(row.last_seen) || lastExec > toDT(row.last_seen))) {
    row.last_seen = lastExec.toISO();
  }
  rows.set(p.watch_key, row);
  changed.add(p.watch_key);
}

// 2. Judge every row (heartbeat and n8n_api).
const out = [];
for (const row of rows.values()) {
  const last = toDT(row.last_seen);
  const every = Number(row.expected_every_hours);
  if (!last || !(every > 0)) continue;
  const grace = Number(row.grace_multiplier) || DEFAULT_GRACE;
  const overdue = now.diff(last, 'hours').hours > every * grace;
  let action = changed.has(row.watch_key) ? 'update' : null;
  if (overdue && !row.silent) {
    action = 'alert';
    row.silent = true;
    row.silent_alerted_at = now.toISO();
  } else if (!overdue && row.silent) {
    action = 'back';
    row.silent = false;
  }
  if (!action) continue;
  const { id, createdAt, updatedAt, ...clean } = row;
  out.push({
    json: {
      ...clean,
      grace_multiplier: grace,
      action,
      last_seen_et: last.setZone('America/Detroit').toFormat("ccc LLL d, h:mm a 'ET'"),
    },
  });
}
return out;
