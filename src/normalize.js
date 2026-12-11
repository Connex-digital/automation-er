// Code: normalize  (mode: Run Once for All Items)
// One item per alert email -> { platform, workflow_name, subject, error_text, received_at,
// message_link, error_type_guess, fp_source }. The fingerprint itself is a SHA1 of fp_source,
// computed by the next (native Crypto) node. "Code: mask" masks the text, then truncates
// error_text to 1,500 chars. It truncates after masking so a cut-off payload or token can't slip through.

const TZ = 'America/Detroit';

function addr(from) {
  if (!from) return '';
  if (typeof from === 'string') return from;
  return from.value?.[0]?.address || from.text || '';
}

function platformOf(from, subject) {
  const s = `${from} ${subject}`.toLowerCase();
  if (s.includes('zapier')) return 'zapier';
  if (s.includes('make.com') || s.includes('integromat')) return 'make';
  if (/\bn8n\b/.test(s)) return 'n8n';
  return 'other';
}

function clean(name) {
  // Make strips punctuation from scenario names in subjects, leaving runs of spaces.
  return (name || '').replace(/\s+/g, ' ').replace(/^["“'\s]+|["”'\s.:]+$/g, '').slice(0, 200);
}

// First match wins. Patterns cover the alert subjects Zapier, Make and n8n send today.
const NAME_PATTERNS = {
  zapier: [
    /your\s+zap\s*[:\-]\s*(.+)$/i,                 // "We turned off your Zap: Name"
    /zap\s+["“](.+?)["”]/i,                        // Zap "Name" ...
    /your\s+(.+?)\s+zap\b/i,                       // "[ALERT] Possible error on your Name Zap"
    /fix ready for review\s*:\s*(.+?)(?:\s+zap)?\s*$/i, // "Fix ready for review: Name"
  ],
  make: [
    /scenario\s+["“]?(.+?)["”]?\s+(?:has been stopped|requires attention)/i,
    /(?:error|warnings)\s+in\s+(?:scenario\s+)?["“]?(.+?)["”]?(?:\s+scenario)?\s*$/i, // "Encountered error in Name scenario"
  ],
  n8n: [
    /workflow\s*[:\-]?\s*["“]?(.+?)["”]?\s+(?:has\s+)?(?:failed|errored|error)\b/i, // "n8n alert: Workflow Name failed"
    /n8n alert\s*:\s*(.+?)\s*(?:failed|error)/i,
  ],
};
const BODY_NAME = /^\s*(?:zap|scenario|workflow)(?:\s+name)?\s*[:\-]\s*(.+)$/im;

function workflowName(platform, subject, text) {
  for (const re of NAME_PATTERNS[platform] || []) {
    const m = subject.match(re);
    if (m) return clean(m[1]);
  }
  const b = text.match(BODY_NAME);
  return b ? clean(b[1]) : '(unknown)';
}

function errorText(text) {
  const body = text
    .split(/\n\s*(?:unsubscribe|manage (?:your )?notifications|you are receiving this)/i)[0]
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return body.slice(0, 20000); // hard cap only; "Code: mask" picks the 1,500-char window after masking
}

// Order matters: the first bucket that matches wins.
const BUCKETS = [
  ['auth', /\b40[13]\b|unauthori[sz]ed|forbidden|invalid_grant|token (?:has )?expired|expired token|re-?auth|reconnect|authenticat|permission denied|access_token/i],
  ['rate_limit', /\b429\b|rate.?limit|too many requests|quota|operations limit|task limit/i],
  ['not_found', /\b404\b|not found|does not exist|no longer exists|was deleted/i],
  ['timeout', /timed? ?out|etimedout|econnreset|\b50[34]\b|gateway/i],
  ['validation', /\b4(?:00|22)\b|bad request|invalid|required|validation|unprocessable|parse|syntaxerror|unexpected token/i],
];

function bucket(s) {
  for (const [name, re] of BUCKETS) if (re.test(s)) return name;
  return 'other';
}

return $input.all().map(({ json: m }) => {
  const from = addr(m.from ?? m.From);
  const subject = String(m.subject ?? m.Subject ?? '');
  const text = String(m.text ?? m.snippet ?? '');
  const platform = platformOf(from, subject);
  const workflow_name = workflowName(platform, subject, text);
  const error_text = errorText(text);
  const error_type_guess = bucket(`${subject}\n${error_text}`);
  const ts = m.date ? new Date(m.date) : m.internalDate ? new Date(Number(m.internalDate)) : new Date();
  return {
    json: {
      platform,
      workflow_name,
      subject,
      error_text,
      error_type_guess,
      received_at: DateTime.fromJSDate(ts).setZone(TZ).toISO(),
      message_link: m.id ? `https://mail.google.com/mail/u/0/#all/${m.id}` : '',
      fp_source: `${platform}|${workflow_name.toLowerCase()}|${error_type_guess}`,
    },
  };
});
