// Code: parse diagnosis  (Workflow A, mode: Run Once for Each Item)
// Reads Claude's reply, validates it against the schema in the system prompt, and builds the Slack card.
// parse_ok: false routes the masked alert to a plain Slack message instead, so nothing is dropped.

const ALERT_NODE = 'Code: match recent';
const TZ = 'America/Detroit';
const CATEGORIES = ['auth', 'duplicate_or_rerun', 'bad_input', 'rate_limit', 'config', 'platform_outage', 'unknown'];
const URGENCY = ['high', 'medium', 'low'];
const FOOTER = 'Suggested fix only. Nothing was changed.';

const alert = $(ALERT_NODE).item.json;
const raw = String($json.merged_response ?? ($json.content || []).map((c) => c.text || '').join(''));

let d = null;
try {
  const m = raw.replace(/```(?:json)?/gi, '').match(/\{[\s\S]*\}/);
  d = m ? JSON.parse(m[0]) : null;
} catch {
  d = null;
}
const fix = Array.isArray(d?.suggested_fix) ? d.suggested_fix.join('\n') : d?.suggested_fix;
const ok = d && CATEGORIES.includes(d.category) && URGENCY.includes(d.urgency)
  && typeof d.likely_cause === 'string' && d.likely_cause.trim() && typeof fix === 'string' && fix.trim();
if (!ok) return { json: { ...alert, parse_ok: false } };

const confidence = Math.min(1, Math.max(0, Number(d.confidence) || 0));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const received = DateTime.fromISO(String(alert.received_at)).setZone(TZ).toFormat("ccc LLL d, h:mm a 'ET'");
const context = [
  `Received ${received}`,
  alert.message_link ? `<${alert.message_link}|Open email>` : null,
  alert.occurrences > 1 ? `×${alert.occurrences} in this poll` : null,
  alert.masked_count ? `${alert.masked_count} values masked` : null,
  FOOTER,
].filter(Boolean).join(' · ');

const blocks = [
  { type: 'header', text: { type: 'plain_text', emoji: true, text: `:rotating_light: ${alert.platform} · ${alert.workflow_name}`.slice(0, 150) } },
  { type: 'section', fields: [
    { type: 'mrkdwn', text: `*Category*\n${d.category}` },
    { type: 'mrkdwn', text: `*Urgency*\n${d.urgency}` },
    { type: 'mrkdwn', text: `*Confidence*\n${Math.round(confidence * 100)}%` },
  ] },
  { type: 'section', text: { type: 'mrkdwn', text: `*Likely cause*\n${esc(d.likely_cause)}`.slice(0, 3000) } },
  { type: 'section', text: { type: 'mrkdwn', text: `*Suggested fix*\n${esc(fix)}`.slice(0, 3000) } },
  { type: 'context', elements: [{ type: 'mrkdwn', text: context }] },
];

return {
  json: {
    ...alert,
    parse_ok: true,
    category: d.category,
    likely_cause: d.likely_cause,
    suggested_fix: fix,
    urgency: d.urgency,
    confidence,
    slack_blocks: JSON.stringify({ blocks }),
  },
};
