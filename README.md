# Automation ER

An n8n workflow set that watches your Zapier, Make and n8n automations. When one fails, Claude reads the alert
email and posts a diagnosis card to Slack. When one silently stops running, a silence check posts a
"gone quiet" card. A daily digest sums up both. It suggests fixes; it never applies them.

## Why it's different

Most failure alerting covers only the loud failures. This covers both kinds:

- **Failed loudly:** the alert emails Zapier and Make already send get read by Claude. n8n doesn't send one, so
  setup step 4 shows how to add an Error Workflow that emails it. Instead of a raw error
  you get a category, the likely cause, 1-3 fix steps, an urgency and a confidence score. Repeats within 24 hours
  are counted, not re-posted.
- **Gone quiet:** automations that stop running. n8n workflows are checked through the n8n API's run history, which
  catches a workflow that stops but not one that keeps running "green" while doing nothing. To catch that, the
  automation sends a heartbeat from a step that only runs when real work happened: Zaps, Make scenarios, or an n8n
  workflow with a heartbeat step. No heartbeat or run within `expected_every_hours × grace` means one card per
  silence window.

## Suggests, never applies

Nothing in these workflows can change, re-run, switch off or reconnect anything in Zapier, Make or n8n. Silence
Watch uses the n8n API for reads only (listing workflows and their last successful run). Gmail access is read-only
in practice: no label, archive, mark-as-read or reply nodes. Every diagnosis card and every gone-quiet card ends
with *"Suggested fix only. Nothing was changed."* The fallback for alerts Claude couldn't parse ends with *"No
diagnosis. Nothing was changed."*, and the daily digest with *"Suggested fixes only. Nothing was changed."* A person reads the card and decides.

## What's in the box

| File | Workflow | Trigger |
|---|---|---|
| `workflows/automation-er.json` | **Automation ER**: diagnose alert emails | Gmail, every 5 min |
| `workflows/automation-er-daily-digest.json` | **Daily Digest**: "Failed loudly" + "Gone quiet" | 08:00 daily |
| `workflows/automation-er-self-monitor.json` | **Self Monitor**: tells you when Automation ER itself breaks | Error Trigger |
| `workflows/automation-er-heartbeat-receiver.json` | **Heartbeat Receiver**: records heartbeats | `POST /webhook/automation-er/heartbeat` |
| `workflows/automation-er-silence-watch.json` | **Silence Watch**: flags automations that went quiet | Hourly |

`src/` holds the Code node sources, and `test/` holds tests for them (`npm install && npm test`).

```mermaid
flowchart LR
  G[Gmail Trigger] --> N[Code: normalize] --> F[Add fingerprint] --> M[Code: mask]
  M --> R[Alerts in last 24h] --> J[Code: match recent] --> S{Seen in last 24h?}
  S -- yes --> B[Bump count]
  S -- no --> C[Claude: diagnose] --> P[Code: parse diagnosis] --> OK{Parsed?}
  OK -- yes --> K[Slack card] --> I[Record new alert]
  OK -- no --> X[Slack: raw masked alert]
  C -. error .-> X
```

```mermaid
flowchart LR
  H[Hourly] --> W[Watch rows] --> L[List n8n workflows] --> PK[Code: pick] --> E[Last successful run] --> EV[Code: evaluate]
  EV --> U[Save watch state]
  EV --> Q{Card needed?}
  Q -- gone quiet --> QC[Slack: gone quiet card]
  Q -- back --> BK[Slack: is back]
  HB[Heartbeat webhook] --> V[Validate] --> UP[Upsert last_seen] --> OK200[200 ok]
```

## Setup

1. **Import** the five JSON files: *Workflows → Import from file*.
2. **Credentials** (each node shows "add your own"):
   - **Gmail OAuth2**, for the Gmail Trigger. If you use Google Workspace, make the OAuth app **Internal**. Apps in
     External/Testing mode lose their refresh token every 7 days.
   - **Slack API**: a bot token with `chat:write` and `im:write`. For DMs, enable the app's Messages tab.
   - **Anthropic**: an API key.
   - **n8n API**: an API key from *Settings → n8n API*, with base URL `http://localhost:5678/api/v1` (or your instance URL).
   - **Header Auth** for the heartbeat webhook: header name `X-Heartbeat-Token`, and a long random value
     (`openssl rand -hex 24`).
3. **Data Tables**: create two tables with these columns, then select them in every Data table node.
   - `automation_er_seen`: `fingerprint` (string), `platform` (string), `workflow_name` (string), `category` (string),
     `first_seen` (date), `last_seen` (date), `count` (number), `last_fix` (string)
   - `automation_er_watch`: `watch_key` (string), `platform` (string), `display_name` (string),
     `expected_every_hours` (number), `grace_multiplier` (number), `last_seen` (date), `silent` (boolean),
     `silent_alerted_at` (date), `source` (string)
4. **Gmail query**: adapt it in the Gmail Trigger's search filter. The default:
   ```
   (from:mail.zapier.com OR (from:make.com subject:(error OR stopped OR "requires attention" OR failed OR warnings)) OR subject:"n8n alert") -subject:(invoice OR receipt OR statement OR "approaching your" OR "task limit" OR "operations limit")
   ```
   Gmail search ignores brackets and most punctuation, so keep the n8n subject phrase distinctive.
   n8n sends no failure email of its own. Give your n8n workflows an Error Workflow that emails
   `n8n alert: Workflow <name> failed`, with the error in the body, to this inbox.
5. **Slack destination**: set your user (DM) or a test channel in every Slack node.
6. **Error workflow**: in Automation ER, Daily Digest, Heartbeat Receiver and Silence Watch, set
   *Settings → Error workflow* to **Self Monitor**.
7. **Timezone**: every workflow ships set to `America/Detroit`. Change it under *Settings → Timezone* in each
   workflow; that one setting controls every time shown on the cards and in the digest (with the zone abbreviation,
   e.g. `EST`) and when the 08:00 digest runs.
8. **Activate** Heartbeat Receiver first, then the rest.

## Adding a heartbeat

Put the heartbeat step **after a filter that only passes when real work happened**, for example "row was created"
or "at least one record". A heartbeat at the very top would only prove the trigger fired.

Body (JSON): `{"platform": "zapier" | "make" | "n8n" | "other", "name": "<exact name>", "every_hours": <number>}`
Header: `X-Heartbeat-Token: <your token>`. URL: `https://YOUR_N8N_HOST/webhook/automation-er/heartbeat`.
A missing or wrong token is rejected (403), and a bad body gets a 400 explaining what's wrong.

- **Zapier**: add a **Webhooks by Zapier → POST** step after your Filter step. Set Payload Type to `json`, put the
  three fields under Data, and add the header under Headers.
- **Make**: add an **HTTP → Make a request** module after a filter on the route. Set Method to `POST`, Body type to
  `Raw`, Content type to `JSON (application/json)`, put the JSON above in the request content, and add the header
  under Headers.
- **n8n**: active workflows with an interval-based Schedule Trigger need nothing: Silence Watch reads their last
  successful run. Workflows triggered by a webhook, email or a cron-mode schedule are skipped. To watch one, either
  add a row to `automation_er_watch` with `watch_key` = `n8n:<workflowId>`, `platform` = `n8n`, `display_name` =
  the workflow name, `expected_every_hours` = how often it should run, and `last_seen` = now (rows without a
  `last_seen` aren't judged until the workflow runs once); or add a heartbeat step after a filter, as for Zapier and
  Make. The heartbeat is the only way to catch an n8n workflow that runs green and does nothing. Once a workflow is
  watched, switching it off doesn't hide it: it goes quiet and gets flagged.

## Masking

"Code: mask" runs before anything is stored, sent to Claude, or posted to Slack. It masks the full text, then
truncates the error to 1,500 characters, so a cut-off payload or token can't slip through. Only the masked text
reaches Claude, the Data Tables, and Slack.

```js
// MASKING RULES. Order matters: earlier rules run first.
//   1. JSON/array dumps longer than ~300 chars      -> [PAYLOAD]  (balanced-bracket scan below)
//   2. URLs with a path or query                    -> scheme://host/[URL]
//   3. Secrets: sk-..., xox?-..., Bearer headers, JWTs,
//      32+ char hex, 32+ char mixed-case base64     -> [SECRET]
//   4. Email addresses                              -> [EMAIL]
//   5. Card-like numbers (13-19 digits, - or space) -> [NUMBER]
//   6. Phone numbers (NANP + international)         -> [PHONE]
//   7. Long digit runs (8+ digits, account IDs)     -> [NUMBER]
// Regex masking is best-effort. It will miss things it has no pattern for.
// ---------------------------------------------------------------------------
const PAYLOAD_MIN = 300;
const RULES = [
  [/\b(https?):\/\/([a-z0-9.-]+)(?::\d+)?[/?#][^\s<>"')\]]*/gi, (_, scheme, host) => `${scheme}://${host}/[URL]`],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, '[SECRET]'],
  [/\bsk-[A-Za-z0-9_-]{10,}/g, '[SECRET]'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '[SECRET]'],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[SECRET]'],
  [/\b[a-f0-9]{32,}\b/gi, '[SECRET]'],
  [/(?<![A-Za-z0-9+/_-])(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[A-Z])[A-Za-z0-9+/_-]{32,}={0,2}/g, '[SECRET]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]'],
  [/(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g, '[NUMBER]'],
  [/(?<![\d\w])(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?!\d)/g, '[PHONE]'],
  [/(?<![\d\w])(?:\+\d{1,3})?\d{10}(?!\d)/g, '[PHONE]'],
  [/(?<!\d)\d{8,}(?!\d)/g, '[NUMBER]'],
];
```

Turn off saving of successful executions for Automation ER (*Settings → Save successful production executions →
Do not save*; the shipped workflow already has this off). Otherwise the raw Gmail trigger output sits in the
execution log. Failed executions are still saved so you can debug them; they can contain the raw email.

## The Claude prompt

```
You triage automation failure alerts from Zapier, Make, and n8n for an automation
consultancy. Given one alert, return ONLY JSON:
{
  "category": "auth" | "duplicate_or_rerun" | "bad_input" | "rate_limit" | "config" | "platform_outage" | "unknown",
  "likely_cause": "<one sentence>",
  "suggested_fix": "<1-3 short imperative steps>",
  "urgency": "high" | "medium" | "low",
  "confidence": 0.0-1.0
}
Rules: be specific to the platform. Expired OAuth / refresh token problems are "auth".
Google OAuth apps in Testing mode lose refresh tokens every 7 days; mention it when
relevant. If the alert says the workflow was turned off, urgency is high. Never invent
details that are not in the alert; lower confidence instead.
Zapier alert emails usually leave out the actual error message. When the alert has no
error detail, say that the run history has the details and keep confidence at 0.4 or lower.
Your fix is a suggestion for a human to apply. Write it as steps a person takes, never as
an action you will take. Placeholders like [EMAIL] or [NUMBER] are masked data, so don't
guess what they were.
```

## Cost

One Claude call per **new** alert fingerprint per 24 hours. Repeats only bump a counter. At typical alert sizes
that's a few cents per alert or less. The silence check, the heartbeat receiver and the digest don't call Claude.

## What it doesn't catch

- Platforms or plans that don't email on failure, and alerts that go to a different inbox.
- Zapier alert emails usually leave out the actual error message (it's in the Zap's run history), so those
  diagnoses get lower confidence.
- Zaps and scenarios without a heartbeat step: their silence is invisible.
- n8n workflows that run successfully but do nothing, unless they send a heartbeat after a filter.
- n8n workflows triggered by webhook, email or cron that aren't in the watch table and don't send a heartbeat.
- Runs that succeed with wrong data.
- Regex masking can miss things it has no pattern for (names, street addresses in plain prose).
- Alert email formats change; workflow-name parsing is heuristic and falls back to `(unknown)`.
- If the Gmail Trigger is recreated or renamed, its poll cursor resets and recent alerts can be re-read.
  Repeats within 24 hours are still collapsed.

## License

MIT
