// ---------------------------------------------------------------------------
// Stateless HMAC-signed values for the session cookie and the OAuth round trip
// (docs/AUTH.md). The same scheme as Trader's dashboard (apps/dashboard/src/
// lib/session.ts in whitebirchio/trader): base64url(JSON) "." base64url(
// HMAC-SHA256). Each payload carries its kind and expiry, so one can never be
// replayed as the other. Rotating SESSION_KEY signs everyone out.
// ---------------------------------------------------------------------------

export const SESSION_COOKIE = "__Host-fred_session";
export const OAUTH_COOKIE = "__Host-fred_oauth";
/** A month, like the Cloudflare Access session it replaces: an installed PWA
 *  should prompt about a dozen times a year, not daily. */
export const SESSION_TTL_S = 30 * 24 * 60 * 60;
export const OAUTH_TTL_S = 10 * 60;

export type Signed =
  | { t: "session"; email: string; exp: number }
  | { t: "oauth"; state: string; nonce: string; verifier: string; exp: number };

const enc = new TextEncoder();
export const b64url = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString("base64url");

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Constant-time comparison, so a forged signature can't be found byte by byte. */
function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sign(payload: Signed, secret: string): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${b64url(await hmac(secret, body))}`;
}

export async function verify<T extends Signed["t"]>(
  token: string | undefined,
  secret: string,
  kind: T,
  nowS: number,
): Promise<Extract<Signed, { t: T }> | null> {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  if (!equal(token.slice(dot + 1), b64url(await hmac(secret, body)))) return null;
  let payload: Signed;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Signed;
  } catch {
    return null;
  }
  if (payload.t !== kind || typeof payload.exp !== "number" || payload.exp <= nowS) {
    return null;
  }
  return payload as Extract<Signed, { t: T }>;
}

export const randomToken = () =>
  b64url(crypto.getRandomValues(new Uint8Array(32)));

export async function s256(verifier: string): Promise<string> {
  return b64url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))),
  );
}

/** `__Host-` requires Secure, Path=/ and no Domain. Lax so Google's redirect
 *  back to /auth/callback carries the OAuth cookie. */
export const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});

/** Clearing a `__Host-` cookie must repeat Secure and Path=/, or the browser
 *  ignores the write and the cookie lives on. NextResponse's
 *  `cookies.delete()` omits Secure, so a sign-out built on it doesn't sign
 *  anyone out (found here; Trader's dashboard has the same call). */
export const clearedCookie = () => cookieOptions(0);
