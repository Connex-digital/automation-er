# n8n template library submission (draft, not submitted)

## Title (under 60 chars)
Diagnose Zapier, Make & n8n failures with Claude + Slack

## Short description
Reads the failure alert emails Zapier, Make and n8n send, masks personal data and secrets, and asks Claude for a
category, likely cause and 1-3 fix steps. Posts a Slack card and collapses repeats within 24 hours. A companion
silence check flags automations that stopped running, using heartbeats from Zapier and Make and run history for n8n.
A daily digest sums up both. It only suggests fixes; nothing is changed automatically.

## How it works
1. Gmail Trigger polls a read-only search for alert emails.
2. Code nodes normalize the email, fingerprint it, and mask emails, phones, card numbers, URLs, tokens and payloads.
3. A Data Table holds the last 24h. Repeats bump a counter; new failures go to Claude.
4. Claude returns JSON (category, cause, fix, urgency, confidence). A Slack Block Kit card is posted.
5. The Silence Watch, Heartbeat Receiver, Daily Digest and Self Monitor workflows are separate imports in the same repo.

## Set up steps
- Connect Gmail OAuth2, Slack (bot token with `chat:write`), and Anthropic credentials.
- Create the `automation_er_seen` Data Table (columns listed in the sticky note / README) and select it.
- Adjust the Gmail search query to your alert senders.
- Pick the Slack user or channel to post to.
- Optional: import the Self Monitor workflow and set it as this workflow's error workflow.

## Requirements
- n8n with Data Tables (1.113+); the Anthropic node; Gmail, Slack and Anthropic accounts.

## Category suggestions
AI · IT Ops · DevOps

## Notes for reviewers
- Nothing can change, re-run, switch off or reconnect anything in Zapier, Make or n8n; the n8n API is used for reads
  only, and no nodes write to Gmail. The workflows are advisory.
- Successful execution data is not saved, so raw email bodies don't sit in the execution log.
