// Server-only: importing `next/headers` already fails in a client component,
// so no extra guard dependency is needed.
import { cookies } from "next/headers";
import { authMode } from "./auth/config";
import { sessionEmail } from "./auth/oidc";
import { SESSION_COOKIE } from "./auth/tokens";

export type Session = {
  /** Verified Google email; null when signed out or when auth is skipped. */
  email: string | null;
  /** False in zero-setup local dev, where there is no sign-in at all. */
  enforced: boolean;
};

/**
 * Who is signed in. The proxy has already refused any request without a valid
 * session (src/proxy.ts); this re-reads the same signed cookie so pages can
 * show who it is. `email` is null only on the public sign-in pages.
 */
export async function currentSession(): Promise<Session> {
  const auth = authMode();
  if (auth.mode !== "enforce") return { email: null, enforced: false };
  const email = await sessionEmail(
    auth.config,
    (await cookies()).get(SESSION_COOKIE)?.value,
    Math.floor(Date.now() / 1000),
  );
  return { email, enforced: true };
}
