import { NextResponse } from "next/server";
import { authMode } from "@/lib/auth/config";
import { SESSION_COOKIE, clearedCookie } from "@/lib/auth/tokens";

export const dynamic = "force-dynamic";

/** POST only, so a link or image elsewhere can't sign you out. */
export async function POST() {
  const auth = authMode();
  if (auth.mode !== "enforce") return new NextResponse("sign-in is not configured", { status: 503 });
  const res = NextResponse.redirect(`${auth.config.baseUrl}/login`, 303);
  res.cookies.set(SESSION_COOKIE, "", clearedCookie());
  return res;
}
