// Code: pick n8n workflows  (Workflow E, mode: Run Once for All Items)
// Input: every workflow from the n8n node. Output: one item per n8n workflow to check.
// Watched = active workflows with a Schedule Trigger, plus anything already in automation_er_watch
// (so a workflow that gets deactivated keeps being checked and goes quiet).
// The Automation ER workflows are skipped, except "Automation ER" itself.

const WATCH_NODE = 'Watch rows';
const ER_PREFIX = 'Automation ER';
const PER_FIELD = { seconds: 1 / 3600, minutes: 1 / 60, hours: 1, days: 24, weeks: 168, months: 720 };

// Shortest interval of a Schedule Trigger, in hours. null = no schedule we can read (cron, webhooks...).
function scheduleHours(wf) {
  let best = null;
  for (const node of wf.nodes || []) {
    if (node.type !== 'n8n-nodes-base.scheduleTrigger' || node.disabled) continue;
    for (const r of node.parameters?.rule?.interval || [{}]) {
      const field = r.field || 'days';
      if (!(field in PER_FIELD)) continue;
      const n = Number(r[`${field}Interval`] ?? 1) || 1;
      const h = n * PER_FIELD[field];
      best = best === null ? h : Math.min(best, h);
    }
  }
  return best;
}

const watched = new Set(
  $(WATCH_NODE).all().map((i) => i.json.watch_key).filter((k) => typeof k === 'string' && k.startsWith('n8n:')),
);

const out = [];
for (const { json: wf } of $input.all()) {
  if (!wf.id) continue;
  const isA = wf.name === ER_PREFIX;
  if (wf.name?.startsWith(ER_PREFIX) && !isA) continue;
  const key = `n8n:${wf.id}`;
  const hours = scheduleHours(wf);
  if (!isA && !watched.has(key) && !(wf.active && hours !== null)) continue;
  out.push({
    json: {
      watch_key: key,
      workflow_id: wf.id,
      display_name: wf.name,
      active: !!wf.active,
      is_automation_er: isA,
      schedule_hours: isA ? 24 : hours,
    },
  });
}
// Always pass one item on, so the evaluate step still judges heartbeat rows when no n8n workflow is watched.
if (!out.length) out.push({ json: { skip: true } });
return out;
