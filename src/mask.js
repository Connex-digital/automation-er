// Code: mask  (mode: Run Once for All Items)
// Runs before anything is stored, sent to Claude, or posted to Slack.
// Only the fields listed in OUTPUT survive; the raw email body never leaves this node.

// ---------------------------------------------------------------------------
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

// Replace bracketed JSON-looking blocks longer than PAYLOAD_MIN with [PAYLOAD].
// A block that never closes (cut off at the end of the text) counts too.
function maskPayloads(s, counter) {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '{' || c === '[') {
      let depth = 0;
      let j = i;
      let inStr = false;
      for (; j < s.length; j++) {
        const d = s[j];
        if (inStr) {
          if (d === '\\') j++;
          else if (d === '"') inStr = false;
        } else if (d === '"') inStr = true;
        else if (d === '{' || d === '[') depth++;
        else if (d === '}' || d === ']') {
          depth--;
          if (depth === 0) break;
        }
      }
      const block = s.slice(i, j + 1);
      if (block.length > PAYLOAD_MIN && /["']\s*:/.test(block)) {
        out += '[PAYLOAD]';
        counter.n++;
        i = j + 1;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

function mask(s, counter) {
  let t = maskPayloads(String(s ?? ''), counter);
  for (const [re, rep] of RULES) {
    t = t.replace(re, (...args) => {
      counter.n++;
      return typeof rep === 'function' ? rep(...args) : rep;
    });
  }
  return t;
}

// Window of the masked error text around the first error marker. Truncation happens only after masking.
const ERROR_TEXT_MAX = 1500;
function errorWindow(t) {
  const hit = t.search(/error|failed|exception|status code|\b[45]\d\d\b|turned off|stopped|disabled/i);
  const start = hit > 200 ? hit - 200 : 0;
  return t.slice(start, start + ERROR_TEXT_MAX);
}

const OUTPUT = ['platform', 'workflow_name', 'subject', 'error_text', 'error_type_guess',
  'received_at', 'message_link', 'fingerprint'];
const MASKED = new Set(['workflow_name', 'subject', 'error_text']);

return $input.all().map(({ json }) => {
  const counter = { n: 0 };
  const out = {};
  for (const k of OUTPUT) out[k] = MASKED.has(k) ? mask(json[k], counter) : json[k];
  out.error_text = errorWindow(out.error_text);
  out.masked_count = counter.n;
  return out;
}).reduce((acc, item) => {
  // Identical alerts in the same poll collapse into one item with an occurrence count.
  const first = acc.find((a) => a.json.fingerprint === item.fingerprint);
  if (first) first.json.occurrences += 1;
  else acc.push({ json: { ...item, occurrences: 1 } });
  return acc;
}, []);
