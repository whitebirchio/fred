// Mint a Monarch Money API token by logging in programmatically, then write it
// straight into Fred's database -- no manual copy/paste, no secret commands.
// Monarch's token lifetime is undocumented and unreliable (reports range from
// months down to hours), so this is meant to be re-run often enough that a
// refresh is a non-event.
//
// WHY LOGGING IN LOCALLY STILL EXISTS: Monarch's web app authenticates with an
// httpOnly session cookie + CSRF token, so there is no bearer token to copy
// from the browser's Network tab. API clients instead POST credentials to
// /auth/login/ and get back a token usable as `Authorization: Token <token>`.
// This script does exactly that, prompting for your credentials locally --
// they are sent only to Monarch, never stored, printed, logged, or sent
// anywhere else. Only the resulting TOKEN (not your password) is stored.
//
// Usage: npm run monarch:refresh
// Writes { token, deviceUuid } to the app_config row the deployed app reads
// (src/lib/monarch-credentials.ts), using DATABASE_URL from .env -- the Neon
// owner connection your laptop already holds for db:push. Until the move to
// AWS this was an HTTP push through a Cloudflare Access service token; writing
// to the database directly needs no service credential and leaves the
// internet-facing app with no endpoint that accepts credentials at all
// (docs/SYNC.md). If the write fails, it falls back to printing the values.
//
// Monarch has no official API; if the login shape has drifted, this prints the
// raw server response so the payload below can be adjusted (see docs/SYNC.md).

import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';

const LOGIN_URL = 'https://api.monarch.com/auth/login/';

// A stdout wrapper that can suppress echo on demand — the standard technique
// Node CLI tools (npm, yarn, inquirer) use for password masking, since
// readline has no public "hide input" option. Unlike toggling
// stdin.setRawMode()/pause()/resume() by hand (an earlier version of this
// script did that), this never touches raw mode itself — readline keeps
// managing that consistently for the interface's entire lifetime. Toggling
// raw mode manually mid-script left readline desynced afterward, so the
// *next* rl.question() call (for the MFA code) silently never resolved and
// the process exited once the event loop drained, with zero visible output.
// This approach was verified over a real pty (via `expect`): password stays
// masked and the following MFA prompt fires correctly.
let muted = false;
const maskedStdout = new Writable({
  write(chunk, encoding, callback) {
    if (!muted) stdout.write(chunk);
    callback();
  },
});

// Masking only makes sense against a real terminal; forcing terminal-style
// handling onto piped/non-interactive input would fight readline's own
// detection, so fall back to plain visible input there.
const isInteractive = Boolean(stdin.isTTY);
const rl = createInterface({
  input: stdin,
  output: isInteractive ? maskedStdout : stdout,
  terminal: isInteractive,
});

async function secret(question) {
  if (!isInteractive) return rl.question(question);
  stdout.write(question);
  muted = true;
  let answer;
  try {
    answer = await rl.question('');
  } finally {
    muted = false;
  }
  stdout.write('\n');
  return answer;
}

const deviceUuid = randomUUID();

const headers = {
  'Content-Type': 'application/json',
  'device-uuid': deviceUuid,
  'Client-Platform': 'web',
  'monarch-client': 'monarch-core-web-app-graphql',
  Origin: 'https://app.monarch.com',
  Referer: 'https://app.monarch.com/',
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

async function attempt(body) {
  const res = await fetch(LOGIN_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  let json;
  try {
    json = await res.json();
  } catch {
    json = { error: `HTTP ${res.status}, non-JSON response` };
  }
  return { status: res.status, json };
}

function looksLikeMfa(status, json) {
  if (status === 403) return true;
  const blob = JSON.stringify(json ?? {}).toLowerCase();
  return (
    blob.includes('mfa') ||
    blob.includes('multi-factor') ||
    blob.includes('otp')
  );
}

// Must match src/lib/monarch-credentials.ts.
const CREDENTIALS_KEY = 'monarch_credentials';

function printManualFallback(token, deviceUuid) {
  stdout.write('\nFalling back to the manual path -- add these yourself:\n\n');
  stdout.write(`MONARCH_TOKEN=${token}\n`);
  stdout.write(`MONARCH_DEVICE_UUID=${deviceUuid}\n\n`);
  stdout.write(
    'Locally: put them in .env (the app falls back to them when the database\n' +
      'holds no token -- see docs/SYNC.md). The deployed app reads only the\n' +
      'database: fix DATABASE_URL in .env and re-run.\n',
  );
}

// Writes the token where the app reads it. Never throws -- any failure
// degrades to printing the raw values, so a broken write never strands you.
async function storeOrFallBack(token, deviceUuid) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    stdout.write(
      '\n✗ DATABASE_URL is not set in .env, so there is no database to write to.\n' +
        '  Set it to the Neon connection string (docs/DEPLOY.md step 1).\n',
    );
    printManualFallback(token, deviceUuid);
    return;
  }
  let host = '(unparseable URL)';
  try {
    host = new URL(url).host;
  } catch {}

  try {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(url);
    const value = { token, deviceUuid, refreshedAt: new Date().toISOString() };
    const rows = await sql`
      insert into app_config (key, value) values (${CREDENTIALS_KEY}, ${JSON.stringify(value)}::jsonb)
      on conflict (key) do update set value = excluded.value
      returning value->>'refreshedAt' as refreshed_at`;
    if (rows[0]?.refreshed_at !== value.refreshedAt) {
      throw new Error('the write did not read back');
    }
    stdout.write(`\n✓ Token refreshed and stored in ${host}.\n`);
    stdout.write('No further steps -- the next sync will use it.\n');
  } catch (err) {
    stdout.write(`\n✗ Could not store the token in ${host}: ${err.message}\n`);
    printManualFallback(token, deviceUuid);
  }
}

async function main() {
  const email = await rl.question('Monarch email: ');
  const password = await secret('Monarch password (hidden): ');

  const base = {
    username: email,
    password,
    trusted_device: true, // request a long-lived token
    supports_mfa: true,
    supports_email_otp: true,
    supports_recaptcha: true,
  };

  let { status, json } = await attempt(base);

  if (!json?.token && looksLikeMfa(status, json)) {
    stdout.write('\nMFA required.\n');
    const code = await rl.question(
      'Multi-factor code (authenticator app or emailed code): ',
    );
    ({ status, json } = await attempt({
      ...base,
      totp: code.trim(),
      email_otp: code.trim(),
    }));
  }

  rl.close();

  if (json?.token) {
    await storeOrFallBack(json.token, deviceUuid);
    process.exit(0);
  }

  stdout.write(
    `\n✗ Login did not return a token (HTTP ${status}). Raw response:\n`,
  );
  stdout.write(JSON.stringify(json, null, 2) + '\n\n');
  stdout.write(
    'If this shows a CAPTCHA/recaptcha requirement, use the monarchmoney-ts\n' +
      'or Python monarchmoney library instead (docs/SYNC.md); those handle it.\n',
  );
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
