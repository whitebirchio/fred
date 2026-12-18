import { type NextRequest, NextResponse } from "next/server";
import { authMode } from "@/lib/auth/config";
import { finishSignIn } from "@/lib/auth/oidc";
import {
  OAUTH_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_S,
  clearedCookie,
  cookieOptions,
  sign,
} from "@/lib/auth/tokens";

export const dynamic = "force-dynamic";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function GET(request: NextRequest) {
  const auth = authMode();
  if (auth.mode !== "enforce") return new NextResponse("sign-in is not configured", { status: 503 });
  const { config } = auth;
  const nowS = Math.floor(Date.now() / 1000);
  const result = await finishSignIn(
    config,
    request.nextUrl.searchParams,
    request.cookies.get(OAUTH_COOKIE)?.value,
    nowS,
  );

  if (!result.ok) {
    // The reason is logged; the address that tried is not.
    console.log(JSON.stringify({ level: "info", message: "sign-in refused", status: result.status, reason: result.reason }));
    const res = new NextResponse(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fred</title><body style="font:16px system-ui;padding:2rem;max-width:30rem;margin:auto"><h1 style="font-size:1.2rem">Can't sign in</h1><p>${escape(result.reason)}</p><p><a href="/login">Back</a></p>`,
      { status: result.status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
    );
    res.cookies.set(OAUTH_COOKIE, "", clearedCookie());
    return res;
  }

  console.log(JSON.stringify({ level: "info", message: "signed in" }));
  const res = NextResponse.redirect(`${config.baseUrl}/`, 302);
  res.cookies.set(
    SESSION_COOKIE,
    await sign({ t: "session", email: result.email, exp: nowS + SESSION_TTL_S }, config.sessionKey),
    cookieOptions(SESSION_TTL_S),
  );
  res.cookies.set(OAUTH_COOKIE, "", clearedCookie());
  return res;
}
