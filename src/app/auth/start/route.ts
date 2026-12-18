import { NextResponse } from "next/server";
import { authMode } from "@/lib/auth/config";
import { startSignIn } from "@/lib/auth/oidc";
import { OAUTH_COOKIE, OAUTH_TTL_S, cookieOptions } from "@/lib/auth/tokens";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = authMode();
  if (auth.mode !== "enforce") return new NextResponse("sign-in is not configured", { status: 503 });
  const { location, cookie } = await startSignIn(auth.config, Math.floor(Date.now() / 1000));
  const res = NextResponse.redirect(location, 302);
  res.cookies.set(OAUTH_COOKIE, cookie, cookieOptions(OAUTH_TTL_S));
  return res;
}
