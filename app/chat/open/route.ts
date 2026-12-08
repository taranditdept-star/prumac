import { NextResponse, type NextRequest } from "next/server";
import { getSession, roleDefaultPath } from "@/lib/auth/session";
import type { AppRole } from "@/types/domain";

/**
 * Push notifications open '/chat/open?c=<conversation>'. One URL works for every
 * recipient: we send each person to their own home page with ?chat=, and the
 * ChatWidget there opens that conversation full-screen.
 */
export async function GET(request: NextRequest) {
  const profile = await getSession();
  const url = request.nextUrl.clone();
  url.search = "";
  if (!profile) {
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  url.pathname = roleDefaultPath(profile.role as AppRole);
  const c = request.nextUrl.searchParams.get("c");
  if (c && /^[0-9a-f-]{36}$/i.test(c)) url.searchParams.set("chat", c);
  return NextResponse.redirect(url);
}
