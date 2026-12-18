// Proves Fred's sign-in refuses what it must: `npm run verify:auth`.
//
// Replaces verify_access.ts (the Cloudflare Access JWT checks). Auth code that
// has never rejected a bad token is untested code, and Google can't be stood
// up in a test, so the token endpoint is faked and every refusal path in
// src/lib/auth/ is driven directly: forged and expired cookies, a cookie of
// the wrong kind, a replayed or cross-browser callback, an ID token for
// another app, an unverified or unlisted email, and the fail-closed config.

import { authMode, parseAllowedEmails, type AuthConfig } from "../src/lib/auth/config";
import { finishSignIn, sessionEmail, startSignIn } from "../src/lib/auth/oidc";
import { sign, verify } from "../src/lib/auth/tokens";

type Check = { name: string; ok: boolean; detail?: string };
const checks: Check[] = [];
const check = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });

const KEY = "k".repeat(48);
const CLIENT_ID = "123-test.apps.googleusercontent.com";
const config: AuthConfig = {
  baseUrl: "https://fred.whitebirch.io",
  allowedEmails: new Set(["scott@example.com", "kate@example.com"]),
  googleClientId: CLIENT_ID,
  googleClientSecret: "s".repeat(24),
  sessionKey: KEY,
};
const NOW = 1_800_000_000;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** An unsigned ID token: Fred trusts claims because they come straight from
 *  Google's token endpoint over TLS, so the fake endpoint is the trust root. */
const idToken = (claims: Record<string, unknown>) => `${b64({ alg: "RS256" })}.${b64(claims)}.sig`;

function fakeGoogle(claims: Record<string, unknown> | null, status = 200, seen?: { body?: URLSearchParams }) {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    if (seen) seen.body = new URLSearchParams(String(init?.body));
    return new Response(JSON.stringify(claims ? { id_token: idToken(claims) } : {}), { status });
  }) as typeof fetch;
}

async function main() {
  // ---------------------------------------------------------------- tokens
  const session = await sign({ t: "session", email: "scott@example.com", exp: NOW + 60 }, KEY);
  check("valid session verifies", (await verify(session, KEY, "session", NOW))?.email === "scott@example.com");
  check("expired session refused", (await verify(session, KEY, "session", NOW + 61)) === null);
  check("wrong key refused", (await verify(session, "x".repeat(48), "session", NOW)) === null);
  const [body, mac] = session.split(".");
  const tampered = `${b64({ t: "session", email: "evil@example.com", exp: NOW + 60 })}.${mac}`;
  check("tampered payload refused", (await verify(tampered, KEY, "session", NOW)) === null);
  check("truncated signature refused", (await verify(`${body}.${mac.slice(0, -2)}`, KEY, "session", NOW)) === null);
  check("unsigned token refused", (await verify(body, KEY, "session", NOW)) === null);
  check("garbage refused", (await verify("not.a.token", KEY, "session", NOW)) === null);
  const oauth = await sign({ t: "oauth", state: "s", nonce: "n", verifier: "v", exp: NOW + 60 }, KEY);
  check("OAuth cookie can't be used as a session", (await verify(oauth, KEY, "session", NOW)) === null);

  // --------------------------------------------------------------- session
  check("allowed session → email", (await sessionEmail(config, session, NOW)) === "scott@example.com");
  const removed = await sign({ t: "session", email: "former@example.com", exp: NOW + 60 }, KEY);
  check("session for an address no longer allowed refused", (await sessionEmail(config, removed, NOW)) === null);
  check("no cookie refused", (await sessionEmail(config, undefined, NOW)) === null);

  // ------------------------------------------------------------ sign-in
  const start = await startSignIn(config, NOW);
  const url = new URL(start.location);
  const pending = (await verify(start.cookie, KEY, "oauth", NOW))!;
  check("start → Google with PKCE S256", url.origin === "https://accounts.google.com" && url.searchParams.get("code_challenge_method") === "S256");
  check("start → callback on the public origin", url.searchParams.get("redirect_uri") === "https://fred.whitebirch.io/auth/callback");
  check("start → state and nonce bound in the cookie", url.searchParams.get("state") === pending.state && url.searchParams.get("nonce") === pending.nonce);

  const good = { iss: "https://accounts.google.com", aud: CLIENT_ID, exp: NOW + 300, nonce: pending.nonce, email_verified: true, email: "Kate@Example.com" };
  const q = (extra: Record<string, string> = {}) => new URLSearchParams({ state: pending.state, code: "c", ...extra });
  const seen: { body?: URLSearchParams } = {};
  const ok = await finishSignIn(config, q(), start.cookie, NOW, fakeGoogle(good, 200, seen));
  check("allowed, verified account signs in (case-insensitive)", ok.ok && ok.email === "kate@example.com", JSON.stringify(ok));
  check("code exchange sends the PKCE verifier", seen.body?.get("code_verifier") === pending.verifier);

  const refuse = async (name: string, status: number, ...args: Parameters<typeof finishSignIn>) => {
    const r = await finishSignIn(...args);
    check(name, !r.ok && r.status === status, JSON.stringify(r));
  };
  await refuse("no OAuth cookie (callback from elsewhere)", 400, config, q(), undefined, NOW, fakeGoogle(good));
  await refuse("expired OAuth cookie", 400, config, q(), start.cookie, NOW + 11 * 60, fakeGoogle(good));
  await refuse("state mismatch", 400, config, q({ state: "other" }), start.cookie, NOW, fakeGoogle(good));
  await refuse("Google error passed through", 400, config, q({ error: "access_denied" }), start.cookie, NOW, fakeGoogle(good));
  await refuse("token endpoint refuses", 502, config, q(), start.cookie, NOW, fakeGoogle(good, 400));
  await refuse("no ID token", 502, config, q(), start.cookie, NOW, fakeGoogle(null));
  await refuse("wrong issuer", 403, config, q(), start.cookie, NOW, fakeGoogle({ ...good, iss: "https://evil.example" }));
  await refuse("ID token for another app", 403, config, q(), start.cookie, NOW, fakeGoogle({ ...good, aud: "other.apps.googleusercontent.com" }));
  await refuse("expired ID token", 403, config, q(), start.cookie, NOW, fakeGoogle({ ...good, exp: NOW }));
  await refuse("nonce mismatch (replayed ID token)", 403, config, q(), start.cookie, NOW, fakeGoogle({ ...good, nonce: "other" }));
  await refuse("unverified email", 403, config, q(), start.cookie, NOW, fakeGoogle({ ...good, email_verified: false }));
  await refuse("verified but not in the household", 403, config, q(), start.cookie, NOW, fakeGoogle({ ...good, email: "stranger@example.com" }));

  // ---------------------------------------------------------------- config
  const full = {
    APP_URL: "https://fred.whitebirch.io",
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: "s".repeat(24),
    SESSION_KEY: KEY,
    ALLOWED_EMAILS: "scott@example.com, kate@example.com",
  };
  check("production, fully set → enforce", authMode({ ...full, NODE_ENV: "production" }).mode === "enforce");
  const prodNone = authMode({ NODE_ENV: "production" });
  check("production, nothing set → misconfigured (fails closed)", prodNone.mode === "misconfigured");
  const shortKey = authMode({ ...full, NODE_ENV: "production", SESSION_KEY: "short" });
  check(
    "short session key → misconfigured, named",
    shortKey.mode === "misconfigured" && shortKey.problems.join() === "SESSION_KEY",
  );
  check("http APP_URL refused in production", authMode({ ...full, NODE_ENV: "production", APP_URL: "http://localhost:3000" }).mode === "misconfigured");
  check("dev, nothing set → skip (zero-setup PGlite)", authMode({ NODE_ENV: "development" }).mode === "skip");
  check("dev, half set → misconfigured, not silently off", authMode({ NODE_ENV: "development", SESSION_KEY: KEY }).mode === "misconfigured");
  check("dev, fully set on localhost → enforce", authMode({ ...full, NODE_ENV: "development", APP_URL: "http://localhost:3000" }).mode === "enforce");
  check("allowlist rejects a malformed entry", parseAllowedEmails("scott@example.com,not-an-email") === null);
  check("allowlist rejects empty", parseAllowedEmails(" , ") === null);

  // --------------------------------------------------------------- report
  for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.name}${c.ok || !c.detail ? "" : `  — ${c.detail}`}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
