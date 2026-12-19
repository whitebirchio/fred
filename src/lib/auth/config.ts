// ---------------------------------------------------------------------------
// Sign-in configuration (docs/AUTH.md).
//
// Plain settings come from the Web Function's environment (infra/lib/web.ts).
// Secrets arrive in process.env too, loaded from SSM once per execution
// environment by src/instrumentation.ts before the server takes a request.
//
// Fails closed: a deployed build with anything missing serves nothing but a
// 503 naming what is wrong (never the values) -- the same stance the
// Cloudflare build took when its Access secrets were missing.
// ---------------------------------------------------------------------------

export type AuthConfig = {
  /** Public origin, e.g. https://fred.whitebirch.io. The Host the server sees
   *  is the Web Function's own, so every absolute URL is built from this. */
  baseUrl: string;
  /** Lower-cased Google accounts that may sign in (Scott and Kate). */
  allowedEmails: ReadonlySet<string>;
  googleClientId: string;
  googleClientSecret: string;
  sessionKey: string;
};

export type AuthMode =
  | { mode: "skip" }
  | { mode: "enforce"; config: AuthConfig }
  | { mode: "misconfigured"; problems: string[] };

/** Names read from SSM (src/instrumentation.ts) and granted by exact name in
 *  infra/lib/web.ts (WEB_PARAMETERS; infra/test checks the two match). */
export const SECRET_NAMES = [
  "DATABASE_URL",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "SESSION_KEY",
  "ALLOWED_EMAILS",
] as const;

export const MIN_SESSION_KEY_LENGTH = 32;

const EMAIL = /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/;

export function parseAllowedEmails(value: string | undefined): Set<string> | null {
  const emails = (value ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (emails.length === 0 || !emails.every((e) => EMAIL.test(e))) return null;
  return new Set(emails);
}

type Env = Record<string, string | undefined>;

/**
 * `skip`          -- `next dev` with sign-in not configured: zero-setup local
 *                    development against PGlite, as before.
 * `enforce`       -- everything set. Also usable under `next dev` to exercise
 *                    the real Google flow against http://localhost:3000.
 * `misconfigured` -- a production build (`next start`, the Web Function)
 *                    missing anything. Serves nothing.
 */
export function authMode(env: Env = process.env): AuthMode {
  const dev = env.NODE_ENV === "development";
  const problems: string[] = [];
  const need = (name: string, value: string | undefined, ok: (v: string) => boolean) => {
    const v = value?.trim();
    if (!v || !ok(v)) problems.push(name);
    return v ?? "";
  };

  const baseUrl = need(
    "APP_URL",
    env.APP_URL,
    (v) => /^https:\/\/[a-z0-9.-]+$/.test(v) || (dev && /^http:\/\/localhost(:\d+)?$/.test(v)),
  );
  const googleClientId = need("GOOGLE_CLIENT_ID", env.GOOGLE_CLIENT_ID, (v) =>
    v.endsWith(".apps.googleusercontent.com"),
  );
  const googleClientSecret = need(
    "GOOGLE_CLIENT_SECRET",
    env.GOOGLE_CLIENT_SECRET,
    (v) => v.length >= 20,
  );
  const sessionKey = need(
    "SESSION_KEY",
    env.SESSION_KEY,
    (v) => v.length >= MIN_SESSION_KEY_LENGTH,
  );
  const allowedEmails = parseAllowedEmails(env.ALLOWED_EMAILS);
  if (!allowedEmails) problems.push("ALLOWED_EMAILS");
  // Deployed (SECRETS_PATH set), the database URL arrives the same way as the
  // rest; name it here too rather than leaving it to the first query's error.
  if (env.SECRETS_PATH && !/^postgres(ql)?:\/\//.test(env.DATABASE_URL ?? "")) {
    problems.push("DATABASE_URL");
  }

  if (problems.length === 0) {
    return {
      mode: "enforce",
      config: {
        baseUrl,
        allowedEmails: allowedEmails!,
        googleClientId,
        googleClientSecret,
        sessionKey,
      },
    };
  }
  // In dev, an untouched setup means "no sign-in"; a half-finished one is
  // still reported, so a typo doesn't silently turn auth off.
  const touched = [
    env.APP_URL,
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    env.SESSION_KEY,
    env.ALLOWED_EMAILS,
  ].some((v) => v?.trim());
  if (dev && !touched) return { mode: "skip" };
  return { mode: "misconfigured", problems };
}

/** Paths reachable without a session: the sign-in round trip itself. */
export const PUBLIC_PATHS: ReadonlySet<string> = new Set([
  "/login",
  "/auth/start",
  "/auth/callback",
  "/auth/logout",
]);
