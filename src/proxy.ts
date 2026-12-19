import { type NextRequest, NextResponse } from "next/server";
import { PUBLIC_PATHS, authMode } from "@/lib/auth/config";
import { sessionEmail } from "@/lib/auth/oidc";
import { SESSION_COOKIE } from "@/lib/auth/tokens";

// ---------------------------------------------------------------------------
// The gate (docs/AUTH.md). Runs before every route except hashed build assets
// and the PWA's icons: page renders, server actions (a POST to the page's own
// path) and route handlers all pass through here.
//
// On Cloudflare this lived in worker.ts because OpenNext could not bundle
// Node-runtime Proxy for Workers. On AWS the app is Next's own standalone
// server, so it is an ordinary proxy.ts -- the same shape as Trader's.
// ---------------------------------------------------------------------------

function csp(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "form-action 'self' https://accounts.google.com",
    "base-uri 'none'",
    "object-src 'none'",
  ].join("; ");
}

const plain = (body: string, status: number) =>
  new NextResponse(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });

export async function proxy(request: NextRequest) {
  const auth = authMode();

  if (auth.mode === "misconfigured") {
    return plain(
      "Fred's sign-in is not configured.\n\n" +
        "Fred will not serve financial data it cannot attribute to an\n" +
        `allowed Google account. Missing or invalid: ${auth.problems.join(", ")}.\n\n` +
        "See docs/DEPLOY.md.",
      503,
    );
  }

  const path = request.nextUrl.pathname;
  if (auth.mode === "enforce" && !PUBLIC_PATHS.has(path)) {
    const email = await sessionEmail(
      auth.config,
      request.cookies.get(SESSION_COOKIE)?.value,
      Math.floor(Date.now() / 1000),
    );
    if (!email) {
      // A page navigation goes to the sign-in screen. Anything else (a server
      // action's fetch, a route handler) gets a plain 401 rather than a
      // redirect it can't follow usefully.
      const isNavigation =
        request.method === "GET" &&
        (request.headers.get("sec-fetch-mode") === "navigate" ||
          (request.headers.get("accept") ?? "").includes("text/html"));
      return isNavigation
        ? NextResponse.redirect(`${auth.config.baseUrl}/login`, 302)
        : plain("Not signed in.", 401);
    }
  }

  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const policy = csp(nonce, process.env.NODE_ENV === "development");
  const headers = new Headers(request.headers);
  // Next reads the nonce from the request's CSP header and stamps it on its
  // own scripts.
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  response.headers.set("cache-control", "no-store");
  response.headers.set("referrer-policy", "same-origin");
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  return response;
}

// Hashed build assets and the PWA's static files carry no data. Everything
// else -- including sw.js, so the service worker can't be fetched by a
// stranger -- needs a session. Image optimisation is off (next.config.ts).
export const config = {
  matcher: [
    "/((?!_next/static|favicon.ico|manifest.webmanifest|icon.svg|icon-192.png|icon-512.png|apple-touch-icon.png).*)",
  ],
};
