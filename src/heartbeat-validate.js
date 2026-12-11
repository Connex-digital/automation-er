// Code: validate heartbeat  (Workflow D, mode: Run Once for All Items)
// Body: { "platform": "zapier" | "make" | "n8n" | "other", "name": "...", "every_hours": 1 }
// Output: { valid, error?, watch_key, platform, display_name, expected_every_hours }

const PLATFORMS = new Set(['zapier', 'make', 'n8n', 'other']);

return $input.all().map(({ json }) => {
  const b = json.body && typeof json.body === 'object' ? json.body : {};
  const platform = String(b.platform ?? '').trim().toLowerCase();
  const name = String(b.name ?? '').trim();
  const every = Number(b.every_hours);
  let error = '';
  if (!PLATFORMS.has(platform)) error = 'platform must be one of zapier, make, n8n, other';
  else if (!name || name.length > 200) error = 'name is required (max 200 chars)';
  else if (!Number.isFinite(every) || every <= 0 || every > 24 * 31) error = 'every_hours must be a number > 0 and <= 744';
  return {
    json: error
      ? { valid: false, error }
      : {
          valid: true,
          watch_key: `${platform}:${name.toLowerCase()}`,
          platform,
          display_name: name,
          expected_every_hours: every,
        },
  };
});
