import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "./lib/db";
import { authRequired, readSession, touchSession } from "./lib/authCore";
import { SESSION_COOKIE } from "./lib/authCookies";
import { isPublicPath, safeNext } from "./lib/authPaths";
import { BARE_HEADER } from "./lib/bare";

// The front door: every request needs a session once logins are on. Pages,
// actions and API routes check again for themselves (see lib/auth.ts).
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.delete(BARE_HEADER);
  if (isPublicPath(pathname)) {
    headers.set(BARE_HEADER, "1");
    return NextResponse.next({ request: { headers } });
  }

  const session = await readSession(prisma, request.cookies.get(SESSION_COOKIE)?.value);
  if (session) {
    await touchSession(prisma, session);
    return NextResponse.next({ request: { headers } });
  }
  if (!(await authRequired(prisma))) return NextResponse.next({ request: { headers } });

  if (request.headers.has("next-action")) {
    // A form sent after the session ended. Next's client follows this header, as
    // it does for redirect() in an action, and lands back on the page afterwards.
    return new NextResponse(null, {
      headers: {
        "x-action-redirect": `/login?next=${encodeURIComponent(safeNext(pathname + search))};push`,
        "content-type": "text/plain",
      },
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return NextResponse.json({ error: "You've been signed out. Sign in and try again." }, { status: 401 });
  }
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  if (pathname !== "/" && !pathname.startsWith("/api/")) login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

// The dashboard's icons are open because Next's image resizer fetches them without cookies.
export const config = {
  matcher: ["/((?!_next/static/|favicon.ico$|icons/[a-z]+\\.png$).*)"],
};
