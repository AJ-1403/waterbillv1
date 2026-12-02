const fs = require('node:fs');
const path = require('node:path');

// Support local .env files while allowing Vercel's configured Environment Variables
// to take precedence over file values.
for (const fileName of ['.env.local', '.env']) {
  const filePath = path.join(process.cwd(), fileName);
  if (!fs.existsSync(filePath)) continue;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*(?:export\s+)?(WATER_API_URL|TURNSTILE_SITE_KEY)\s*=\s*(.*?)\s*$/);
    if (!match || process.env[match[1]]) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

const apiUrl = String(process.env.WATER_API_URL || '').trim();
if (!apiUrl) {
  console.error('Build failed: set WATER_API_URL in Vercel Project Settings > Environment Variables.');
  process.exit(1);
}

let parsed;
try {
  parsed = new URL(apiUrl);
} catch (_) {
  console.error('Build failed: WATER_API_URL must be a valid URL.');
  process.exit(1);
}

if (parsed.protocol !== 'https:' || parsed.hostname !== 'script.google.com' ||
    !/^\/macros\/s\/[^/]+\/exec\/?$/.test(parsed.pathname)) {
  console.error('Build failed: WATER_API_URL must be an HTTPS Google Apps Script Web App /exec URL.');
  process.exit(1);
}

// Cloudflare Turnstile site key (public). Optional: when empty the widget is hidden.
// The matching secret key lives only in Apps Script Script Properties (TURNSTILE_SECRET), never here.
const turnstileSiteKey = String(process.env.TURNSTILE_SITE_KEY || '').trim();
if (turnstileSiteKey && !/^[0-9A-Za-z_-]{10,100}$/.test(turnstileSiteKey)) {
  console.error('Build failed: TURNSTILE_SITE_KEY has an unexpected format.');
  process.exit(1);
}

const output = '/* Generated at build time. Do not edit or commit this file. */\n' +
  'window.WATER_API_URL = ' + JSON.stringify(parsed.toString()) + ';\n' +
  'window.TURNSTILE_SITE_KEY = ' + JSON.stringify(turnstileSiteKey) + ';\n';
fs.writeFileSync(path.join(process.cwd(), 'env-config.js'), output, 'utf8');
console.log('Generated env-config.js from WATER_API_URL' + (turnstileSiteKey ? ' and TURNSTILE_SITE_KEY.' : ' (Turnstile disabled: TURNSTILE_SITE_KEY not set).'));
